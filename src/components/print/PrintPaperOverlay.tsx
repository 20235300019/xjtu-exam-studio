import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderDown,
  Loader2,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import {
  canNativeSharePdf,
  downloadBlobFile,
  formatPdfSize,
  generatePaperPdf,
  shareOrDownloadHtmlPaper,
  sharePdfFile,
  type GeneratedPdfResult,
  type PdfGenerationProgress,
} from '@/services/pdf-exporter';
import { detectPlatform } from '@/storage/platform';
import { useAppStore } from '@/stores/useAppStore';

type ExportPhase = 'generating' | 'ready' | 'downloaded' | 'error';

/**
 * 离线 PDF 直接生成与下载/保存弹窗：
 * - 不依赖 window.print() 打印弹窗，直接在本地离线生成多页 A4 真 .pdf 文件
 * - 电脑端：生成完成后自动触发浏览器直接下载 .pdf 到本地（若设为 Google Drive 同步目录则直接落盘）
 * - iPadOS（含主屏幕独立 PWA）：生成完成后提供原生系统分享面板一键存到 Google Drive / 「文件」 / GoodNotes，
 *   并同步提供直接下载 .pdf 链接，彻底避免 iPadOS 拦截打印与手势过期问题
 */
export function PrintPaperOverlay() {
  const printPaperOptions = useAppStore((s) => s.printPaperOptions);
  const setPrintPaperOptions = useAppStore((s) => s.setPrintPaperOptions);
  const showToast = useAppStore((s) => s.showToast);

  const [phase, setPhase] = useState<ExportPhase>('generating');
  const [progress, setProgress] = useState<PdfGenerationProgress>({
    current: 0,
    total: 1,
    label: '正在准备离线 PDF 引擎…',
  });
  const [pdfResult, setPdfResult] = useState<GeneratedPdfResult | null>(null);
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [retryToken, setRetryToken] = useState(0);

  const closeModal = useCallback(() => {
    setPrintPaperOptions(null);
  }, [setPrintPaperOptions]);

  // 释放历史 Blob URL，防止 iPad 内存泄漏
  useEffect(() => {
    if (!pdfResult) {
      setBlobUrl('');
      return;
    }
    const url = URL.createObjectURL(pdfResult.blob);
    setBlobUrl(url);
    return () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };
  }, [pdfResult]);

  // 监听 Escape 快捷键关闭
  useEffect(() => {
    if (!printPaperOptions) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [printPaperOptions, closeModal]);

  // 自动执行离线 PDF 生成与平台适配的保存动作
  useEffect(() => {
    if (!printPaperOptions) {
      setPdfResult(null);
      setErrorMsg('');
      setPhase('generating');
      return;
    }

    const controller = new AbortController();
    let active = true;

    setPhase('generating');
    setPdfResult(null);
    setErrorMsg('');
    setProgress({
      current: 0,
      total: Math.max(printPaperOptions.items.length + 1, 1),
      label: '正在加载离线 PDF 引擎…',
    });

    void (async () => {
      try {
        const result = await generatePaperPdf(printPaperOptions, {
          signal: controller.signal,
          onProgress: (p) => {
            if (active) setProgress(p);
          },
        });
        if (!active || controller.signal.aborted) return;

        setPdfResult(result);

        const { isIOS } = detectPlatform();
        const supportsShare = canNativeSharePdf(result);

        if (isIOS && supportsShare) {
          // iPadOS / iOS：优先尝试直接拉起系统分享面板（一键存 Google Drive / 文件 / GoodNotes）
          const shareRes = await sharePdfFile(result);
          if (!active) return;
          if (shareRes === 'shared') {
            showToast('已打开系统分享面板，可保存到 Google Drive / 文件 / GoodNotes', 'success');
            setPrintPaperOptions(null);
            return;
          }
          // 若渲染耗时导致 WebKit 用户手势过期（not_allowed）或用户取消，停留在就绪卡片一键点击即刻唤起
          setPhase('ready');
          return;
        }

        // 电脑端或其他桌面浏览器：直接触发本地 .pdf 下载
        downloadBlobFile(result.blob, result.fileName);
        setPhase('downloaded');
        showToast(`已生成并开始下载 PDF（共 ${result.pageCount} 页）`, 'success');
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'PDF 渲染失败，请重试';
        setErrorMsg(msg);
        setPhase('error');
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [printPaperOptions, retryToken, setPrintPaperOptions, showToast]);

  if (!printPaperOptions) return null;

  const { isIOS } = detectPlatform();
  const supportsShare = pdfResult ? canNativeSharePdf(pdfResult) : false;
  const pct =
    progress.total > 0
      ? Math.min(100, Math.max(6, Math.round((progress.current / progress.total) * 100)))
      : 10;

  const scopeLabel =
    printPaperOptions.exportScope === 'handwrite_only'
      ? `仅填空与大题 · ${printPaperOptions.items.length}/${printPaperOptions.totalCount ?? printPaperOptions.items.length} 题`
      : `共 ${printPaperOptions.items.length} 题`;

  const modeLabel = printPaperOptions.mode === 'solution' ? '含解析卷' : '纯净手写卷';

  // 在点击事件内同步触发 navigator.share，100% 保留 iPadOS 用户手势不报错
  const handleNativeSave = () => {
    if (!pdfResult) return;
    void sharePdfFile(pdfResult).then((res) => {
      if (res === 'shared') {
        showToast('已打开系统分享面板，可保存到 Google Drive / 文件 / GoodNotes', 'success');
        closeModal();
      } else if (res === 'unsupported' || res === 'not_allowed') {
        downloadBlobFile(pdfResult.blob, pdfResult.fileName);
        setPhase('downloaded');
        showToast('已触发本地 PDF 文件下载', 'success');
      }
    });
  };

  const handleDirectDownload = () => {
    if (!pdfResult) return;
    downloadBlobFile(pdfResult.blob, pdfResult.fileName);
    setPhase('downloaded');
    showToast(`已开始下载 ${pdfResult.fileName}`, 'success');
  };

  const handleFallbackHtml = () => {
    void shareOrDownloadHtmlPaper(printPaperOptions).then((res) => {
      if (res === 'cancelled') return;
      showToast('已导出离线 HTML 试卷', 'success');
    });
  };

  return (
    <div
      data-pdf-ignore="true"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && phase !== 'generating') {
          closeModal();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="离线 PDF 导出"
        className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl"
      >
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700">
                {modeLabel}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                {scopeLabel}
              </span>
            </div>
            <h3 className="mt-1.5 truncate text-sm font-bold text-slate-900">
              {printPaperOptions.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            aria-label="关闭"
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体内容 */}
        <div className="space-y-4 px-5 py-5">
          {phase === 'generating' && (
            <div className="space-y-3.5 py-2">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900">正在离线生成真 .pdf 文件…</div>
                  <div className="mt-0.5 truncate text-xs text-slate-500">{progress.label}</div>
                </div>
                <span className="font-mono text-xs font-bold text-blue-600">{pct}%</span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>

              <p className="text-[11px] leading-relaxed text-slate-500">
                按题自动分页排版（不截断公式与手写区），全程离线生成，无需经过打印弹窗。
              </p>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                >
                  取消生成
                </button>
              </div>
            </div>
          )}

          {(phase === 'ready' || phase === 'downloaded') && pdfResult && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-3.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-emerald-950">
                    {phase === 'downloaded' ? 'PDF 已生成并开始下载' : 'PDF 文件已生成，可立即保存'}
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-emerald-800/90">
                    {pdfResult.fileName}
                  </div>
                  <div className="mt-1 text-[11px] text-emerald-700">
                    A4 纵向 · 共 {pdfResult.pageCount} 页 · {formatPdfSize(pdfResult.sizeBytes)}
                  </div>
                </div>
              </div>

              {/* 核心保存/下载操作区 */}
              <div className="space-y-2.5">
                {supportsShare && (
                  <button
                    type="button"
                    onClick={handleNativeSave}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99]"
                  >
                    <FolderDown className="h-4 w-4" />
                    保存到 Google Drive / 文件 / GoodNotes
                  </button>
                )}

                {blobUrl ? (
                  <a
                    href={blobUrl}
                    download={pdfResult.fileName}
                    onClick={() => {
                      setPhase('downloaded');
                      showToast(`已触发下载 ${pdfResult.fileName}`, 'success');
                    }}
                    className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition active:scale-[0.99] ${
                      supportsShare
                        ? 'border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                        : 'bg-blue-600 py-3 text-sm text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    {phase === 'downloaded' ? '再次直接下载 .pdf 文件' : '直接下载 .pdf 文件'}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={handleDirectDownload}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                  >
                    <Download className="h-4 w-4" />
                    直接下载 .pdf 文件
                  </button>
                )}
              </div>

              {/* 简洁的 Google Drive 落盘说明 */}
              <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600">
                {isIOS ? (
                  <>
                    <strong className="text-slate-800">存入本地 Google Drive：</strong>
                    点击上方蓝色按钮 → 在系统面板选 <strong>「云端硬盘」</strong> 或{' '}
                    <strong>「存储到“文件”」→ Google 云端硬盘</strong>（也可直接打开 GoodNotes）。
                  </>
                ) : (
                  <>
                    <strong className="text-slate-800">直接落盘 Google Drive：</strong>
                    浏览器已直接下载 <code className="font-mono">.pdf</code> 文件；若将浏览器默认下载目录设为本机{' '}
                    <strong>Google Drive 同步文件夹</strong>，每次点击即可全自动同步。
                  </>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handleFallbackHtml}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition hover:text-slate-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  导出 HTML 备份
                </button>
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  完成
                </button>
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs leading-relaxed text-rose-800">
                <div className="font-bold text-rose-900">PDF 生成失败</div>
                <p className="mt-1">{errorMsg || '浏览器渲染画布时出现异常，请重试。'}</p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleFallbackHtml}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  改为导出离线 HTML
                </button>
                <button
                  type="button"
                  onClick={() => setRetryToken((t) => t + 1)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重试生成 PDF
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

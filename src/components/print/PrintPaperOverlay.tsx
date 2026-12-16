import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  FolderDown,
  Loader2,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import {
  getAndroidFileBridge,
  openAndroidSavedFile,
  saveBlobLocally,
  shareAndroidSavedFile,
  type SaveBlobResult,
} from '@/services/local-file-saver';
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
 * - Android / 鸿蒙 APK：自动分片写入手机公共 Download/西域刷题/ 目录，支持直接打开与系统分享
 * - iOS / iPadOS：提供原生系统分享面板一键存到「文件」/ 笔记应用 / 常用网盘
 * - 电脑端：生成完成后自动保存到本机下载文件夹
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
  const [androidSaveResult, setAndroidSaveResult] = useState<SaveBlobResult | null>(null);
  const [isSavingLocal, setIsSavingLocal] = useState(false);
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
      setAndroidSaveResult(null);
      setIsSavingLocal(false);
      setErrorMsg('');
      setPhase('generating');
      return;
    }

    const controller = new AbortController();
    let active = true;

    setPhase('generating');
    setPdfResult(null);
    setAndroidSaveResult(null);
    setIsSavingLocal(false);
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

        const hasAndroidBridge = getAndroidFileBridge() !== null;
        if (hasAndroidBridge) {
          setIsSavingLocal(true);
          const saveRes = await saveBlobLocally(result.blob, result.fileName, 'application/pdf');
          if (!active) return;
          setIsSavingLocal(false);
          setAndroidSaveResult(saveRes);
          if (saveRes.ok) {
            setPhase('downloaded');
            showToast(`已保存至 ${saveRes.displayPath}`, 'success');
          } else {
            setPhase('ready');
            showToast(`本地保存失败：${saveRes.error || '请重试'}`, 'error');
          }
          return;
        }

        const { isIOS } = detectPlatform();
        const supportsShare = canNativeSharePdf(result);

        if (isIOS && supportsShare) {
          // iPadOS / iOS：优先尝试直接拉起系统分享面板
          const shareRes = await sharePdfFile(result);
          if (!active) return;
          if (shareRes === 'shared') {
            showToast('已打开系统分享面板，可保存到「文件」或笔记应用', 'success');
            setPrintPaperOptions(null);
            return;
          }
          // 若渲染耗时导致 WebKit 用户手势过期或用户取消，停留在就绪卡片一键点击唤起
          setPhase('ready');
          return;
        }

        // 电脑端或其他桌面浏览器：直接触发本地 .pdf 下载
        await saveBlobLocally(result.blob, result.fileName, 'application/pdf');
        if (!active) return;
        setPhase('downloaded');
        showToast(`已生成并保存到本机下载文件夹（共 ${result.pageCount} 页）`, 'success');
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

  const hasAndroidBridge = getAndroidFileBridge() !== null;
  const { isIOS } = detectPlatform();
  const supportsShare = pdfResult ? canNativeSharePdf(pdfResult) : false;
  const pct =
    progress.total > 0
      ? Math.min(100, Math.max(6, Math.round((progress.current / progress.total) * 100)))
      : 10;

  const scopeLabel =
    printPaperOptions.exportScope === 'handwrite_only'
      ? `仅填空与大题 · ${printPaperOptions.items.length}/${printPaperOptions.totalCount ?? printPaperOptions.items.length} 题`
      : printPaperOptions.exportScope === 'custom'
        ? `自选 ${printPaperOptions.items.length}/${printPaperOptions.totalCount ?? printPaperOptions.items.length} 题`
        : `共 ${printPaperOptions.items.length} 题`;

  const modeLabel = printPaperOptions.mode === 'solution' ? '含解析卷' : '纯净手写卷';

  // iOS / iPadOS 在点击事件内同步触发 navigator.share，保留用户手势
  const handleNativeSave = () => {
    if (!pdfResult) return;
    void sharePdfFile(pdfResult).then((res) => {
      if (res === 'shared') {
        showToast('已打开系统分享面板，可保存到「文件」或笔记应用', 'success');
        closeModal();
      } else if (res === 'unsupported' || res === 'not_allowed') {
        downloadBlobFile(pdfResult.blob, pdfResult.fileName);
        setPhase('downloaded');
        showToast('已触发本地 PDF 文件下载', 'success');
      }
    });
  };

  const handleAndroidOpen = () => {
    if (!androidSaveResult?.uri) return;
    const res = openAndroidSavedFile(androidSaveResult.uri, 'application/pdf');
    if (!res.ok) {
      showToast(res.error || '未找到可打开 PDF 的应用', 'error');
    }
  };

  const handleAndroidShare = () => {
    if (!androidSaveResult?.uri || !pdfResult) return;
    const res = shareAndroidSavedFile(
      androidSaveResult.uri,
      'application/pdf',
      pdfResult.fileName,
    );
    if (!res.ok) {
      showToast(res.error || '调起系统分享失败', 'error');
    }
  };

  const handleAndroidResave = () => {
    if (!pdfResult || isSavingLocal) return;
    setIsSavingLocal(true);
    void saveBlobLocally(pdfResult.blob, pdfResult.fileName, 'application/pdf').then((res) => {
      setIsSavingLocal(false);
      setAndroidSaveResult(res);
      if (res.ok) {
        setPhase('downloaded');
        showToast(`已重新保存至 ${res.displayPath}`, 'success');
      } else {
        showToast(`保存失败：${res.error || '请重试'}`, 'error');
      }
    });
  };

  const handleDirectDownload = () => {
    if (!pdfResult) return;
    downloadBlobFile(pdfResult.blob, pdfResult.fileName);
    setPhase('downloaded');
    showToast(`已保存到本机下载文件夹：${pdfResult.fileName}`, 'success');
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
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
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
        className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                {modeLabel}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {scopeLabel}
              </span>
            </div>
            <h3 className="mt-1.5 truncate text-sm font-bold text-slate-900 dark:text-slate-100">
              {printPaperOptions.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            aria-label="关闭"
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体内容 */}
        <div className="space-y-4 px-5 py-5">
          {phase === 'generating' && (
            <div className="space-y-3.5 py-2">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    正在离线生成真 .pdf 文件…
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {progress.label}
                  </div>
                </div>
                <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                  {pct}%
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>

              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                按题自动分页排版（不截断公式与手写区），全程离线生成，无需经过打印弹窗。
              </p>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  取消生成
                </button>
              </div>
            </div>
          )}

          {(phase === 'ready' || phase === 'downloaded') && pdfResult && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-3.5 dark:border-emerald-800/60 dark:bg-emerald-950/40">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                    {hasAndroidBridge
                      ? androidSaveResult?.ok
                        ? `已保存到手机本地：${androidSaveResult.displayPath}`
                        : 'PDF 文件已生成，可保存到手机本地'
                      : phase === 'downloaded'
                        ? '已保存到本机下载文件夹'
                        : 'PDF 文件已生成，可立即保存'}
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-emerald-800/90 dark:text-emerald-300">
                    {androidSaveResult?.fileName || pdfResult.fileName}
                  </div>
                  <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                    A4 纵向 · 共 {pdfResult.pageCount} 页 · {formatPdfSize(pdfResult.sizeBytes)}
                  </div>
                  {hasAndroidBridge && androidSaveResult?.ok && (
                    <div className="mt-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                      打开手机「文件管理 → 下载 → 西域刷题」即可查看
                    </div>
                  )}
                </div>
              </div>

              {/* 核心保存/打开/分享操作区 */}
              {hasAndroidBridge ? (
                <div className="space-y-2.5">
                  {androidSaveResult?.ok && androidSaveResult.uri && (
                    <>
                      <button
                        type="button"
                        onClick={handleAndroidOpen}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99]"
                      >
                        <ExternalLink className="h-4 w-4" />
                        直接打开 PDF
                      </button>

                      <button
                        type="button"
                        onClick={handleAndroidShare}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-700 transition hover:bg-blue-100 active:scale-[0.99] dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
                      >
                        <Share2 className="h-4 w-4" />
                        分享 / 发送到其他应用
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={isSavingLocal}
                    onClick={handleAndroidResave}
                    className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition active:scale-[0.99] disabled:opacity-60 ${
                      androidSaveResult?.ok && androidSaveResult.uri
                        ? 'border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        : 'bg-blue-600 py-3 text-sm text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    {isSavingLocal ? '正在保存到手机本地…' : '重新保存到本地'}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {supportsShare && (
                    <button
                      type="button"
                      onClick={handleNativeSave}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99]"
                    >
                      <FolderDown className="h-4 w-4" />
                      保存到「文件」/ 笔记应用
                    </button>
                  )}

                  {blobUrl ? (
                    <a
                      href={blobUrl}
                      download={pdfResult.fileName}
                      onClick={() => {
                        setPhase('downloaded');
                        showToast(`已保存到本机下载文件夹：${pdfResult.fileName}`, 'success');
                      }}
                      className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition active:scale-[0.99] ${
                        supportsShare
                          ? 'border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                          : 'bg-blue-600 py-3 text-sm text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700'
                      }`}
                    >
                      <Download className="h-4 w-4" />
                      {phase === 'downloaded' ? '再次下载 .pdf 文件' : '下载 .pdf 文件'}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={handleDirectDownload}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                    >
                      <Download className="h-4 w-4" />
                      下载 .pdf 文件
                    </button>
                  )}
                </div>
              )}

              {/* 平台通用的本地保存提示 */}
              {!hasAndroidBridge && (
                <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                  {isIOS ? (
                    <>
                      <strong className="text-slate-800 dark:text-slate-100">保存提示：</strong>
                      点击上方按钮 → 在系统面板选择{' '}
                      <strong>「存储到“文件”」</strong>、<strong>GoodNotes</strong>、
                      <strong>Notability</strong> 或常用网盘即可保存。
                    </>
                  ) : (
                    <>
                      <strong className="text-slate-800 dark:text-slate-100">已保存到本机下载文件夹：</strong>
                      可在浏览器下载记录或系统「下载」目录中直接打开{' '}
                      <code className="font-mono">.pdf</code> 文件。
                    </>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handleFallbackHtml}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  <FileText className="h-3.5 w-3.5" />
                  导出 HTML 备份
                </button>
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
                >
                  完成
                </button>
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs leading-relaxed text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                <div className="font-bold text-rose-900 dark:text-rose-200">PDF 生成失败</div>
                <p className="mt-1">{errorMsg || '浏览器渲染画布时出现异常，请重试。'}</p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleFallbackHtml}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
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

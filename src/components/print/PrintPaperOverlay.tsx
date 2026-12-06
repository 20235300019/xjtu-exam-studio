import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Printer, Share2 } from 'lucide-react';
import {
  buildPaperFileName,
  buildPrintablePaperContentHtml,
  shareOrDownloadHtmlPaper,
} from '@/services/pdf-exporter';
import { detectPlatform } from '@/storage/platform';
import { useAppStore } from '@/stores/useAppStore';

/**
 * 顶层当前页专用 A4 矢量打印预览与导出容器：
 * - 正常文档流渲染（AppShell 使用 CSS hidden 保持挂载不丢状态），确保 @media print 与 iPadOS 整页截屏 PDF 均完整输出
 * - 工具栏「打印 / 存为 PDF」直接同步调用 window.print()，并附带原生系统分享/HTML 导出兜底
 */
export function PrintPaperOverlay() {
  const printPaperOptions = useAppStore((s) => s.printPaperOptions);
  const printBlockedHint = useAppStore((s) => s.printBlockedHint);
  const setPrintPaperOptions = useAppStore((s) => s.setPrintPaperOptions);
  const setPrintBlockedHint = useAppStore((s) => s.setPrintBlockedHint);
  const toast = useAppStore((s) => s.toast);
  const showToast = useAppStore((s) => s.showToast);

  const prevScrollYRef = useRef(0);
  const prevTitleRef = useRef('');

  const contentHtml = useMemo(() => {
    if (!printPaperOptions) return '';
    return buildPrintablePaperContentHtml(printPaperOptions);
  }, [printPaperOptions]);

  useEffect(() => {
    if (!printPaperOptions) return;

    prevScrollYRef.current = window.scrollY;
    prevTitleRef.current = document.title;
    document.title = buildPaperFileName(printPaperOptions);
    window.scrollTo(0, 0);

    const { isIOS, isStandalonePWA } = detectPlatform();
    const handleAfterPrint = () => {
      // 桌面端或普通 Safari 打印结束自动返回；iPadOS Standalone 下若用户刚完成打印也自动收起
      if (!isIOS || !isStandalonePWA) {
        setPrintPaperOptions(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPrintPaperOptions(null);
      }
    };

    window.addEventListener('afterprint', handleAfterPrint);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      window.removeEventListener('keydown', handleKeyDown);
      if (prevTitleRef.current) {
        document.title = prevTitleRef.current;
      }
      window.scrollTo(0, prevScrollYRef.current);
    };
  }, [printPaperOptions, setPrintPaperOptions]);

  if (!printPaperOptions) return null;

  const { isIOS, isStandalonePWA } = detectPlatform();
  const scopeLabel =
    printPaperOptions.exportScope === 'handwrite_only'
      ? `仅填空与大题 · ${printPaperOptions.items.length}/${printPaperOptions.totalCount ?? printPaperOptions.items.length} 题`
      : `共 ${printPaperOptions.items.length} 题`;

  const handleSyncPrint = () => {
    document.title = buildPaperFileName(printPaperOptions);
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      window.print();
    } catch {
      setPrintBlockedHint(true);
      showToast('当前环境拦截了系统打印弹窗，请点右侧「分享 / 导出 HTML」或整页截屏存 PDF', 'info');
      return;
    }
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    if (isIOS && isStandalonePWA && elapsed < 80) {
      setPrintBlockedHint(true);
      showToast('iPad 主屏幕独立 App 拦截了系统打印弹窗，可用左下角上滑整页截屏或点「分享 / 导出 HTML」', 'info');
    }
  };

  const handleShareOrDownload = async () => {
    const res = await shareOrDownloadHtmlPaper(printPaperOptions);
    if (res === 'shared') {
      showToast('已打开系统分享面板，可存到「文件」或用 Safari 打开打印', 'success');
    } else if (res === 'downloaded') {
      showToast('已导出离线 HTML 试卷，在「文件」或 Safari 中打开即可打印存 PDF', 'success');
    }
  };

  return (
    <div className="print-paper-overlay min-h-screen bg-slate-100 pb-10">
      {/* 顶部悬浮操作栏（打印时自动隐藏） */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 px-4 py-2.5 shadow-xs backdrop-blur-md">
        <div className="mx-auto flex max-w-[210mm] flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPrintPaperOptions(null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回刷题
            </button>
            <div className="min-w-0 truncate text-xs text-slate-500">
              <strong className="font-semibold text-slate-800">{printPaperOptions.paperId}</strong>
              <span className="mx-1.5">·</span>
              <span>{scopeLabel}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncPrint}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 active:scale-[0.98]"
            >
              <Printer className="h-3.5 w-3.5" />
              打印 / 存为 PDF
            </button>
            <button
              type="button"
              onClick={() => {
                void handleShareOrDownload();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 active:scale-[0.98]"
            >
              <Share2 className="h-3.5 w-3.5" />
              分享 / 导出 HTML
            </button>
          </div>
        </div>

        {(printBlockedHint || (isIOS && isStandalonePWA)) && (
          <div className="mx-auto mt-2 max-w-[210mm] rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
            <strong>iPad 独立 App 导出提示：</strong>
            iPadOS 主屏幕独立窗口会静默拦截网页 <code className="font-mono">window.print()</code>。推荐直接用{' '}
            <strong>Apple Pencil 从左下角上滑截屏 → 顶部切到「整页」→ 共享到 GoodNotes</strong>
            （原生矢量 PDF，公式超清），或点右上角 <strong>「分享 / 导出 HTML」</strong> 存到文件用 Safari 打印。
          </div>
        )}
      </header>

      {/* A4 纸张预览主体（屏幕与 @media print 共用完全一致的矢量排版） */}
      <div className="px-3 pt-5 sm:px-6 print:p-0">
        <article className="print-paper-sheet mx-auto max-w-[210mm] rounded-2xl border border-slate-200/80 bg-white p-6 shadow-md sm:p-10">
          <div
            className="print-paper-root"
            dangerouslySetInnerHTML={{ __html: contentHtml }}
          />
        </article>
      </div>

      {/* 预览模式下的轻量提示条（因主壳已隐藏，确保操作反馈可见） */}
      {toast && (
        <div className="no-print fixed right-4 bottom-6 z-50">
          <div
            className={`max-w-md rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-lg ${
              toast.tone === 'error'
                ? 'bg-rose-600'
                : toast.tone === 'success'
                  ? 'bg-emerald-600'
                  : 'bg-slate-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

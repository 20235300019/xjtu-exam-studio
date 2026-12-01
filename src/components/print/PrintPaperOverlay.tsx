import { useEffect, useMemo } from 'react';
import { buildPaperFileName, buildPrintablePaperContentHtml } from '@/services/pdf-exporter';
import { useAppStore } from '@/stores/useAppStore';

/**
 * 顶层当前页专用矢量打印容器（平时 hidden，仅在 @media print 下显示）
 * 适配 iPadOS Standalone PWA：当前窗口直接渲染 KaTeX 公式并触发 window.print()
 */
export function PrintPaperOverlay() {
  const printPaperOptions = useAppStore((s) => s.printPaperOptions);
  const setPrintPaperOptions = useAppStore((s) => s.setPrintPaperOptions);

  const contentHtml = useMemo(() => {
    if (!printPaperOptions) return '';
    return buildPrintablePaperContentHtml(printPaperOptions);
  }, [printPaperOptions]);

  useEffect(() => {
    if (!printPaperOptions) return;

    const prevTitle = document.title;
    document.title = buildPaperFileName(printPaperOptions);

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    const cleanup = () => {
      document.title = prevTitle;
      setPrintPaperOptions(null);
    };

    const handleAfterPrint = () => {
      cleanup();
    };

    window.addEventListener('afterprint', handleAfterPrint, { once: true });

    const triggerPrint = async () => {
      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
      } catch {
        // 忽略字体就绪检测异常，继续渲染打印
      }
      if (cancelled) return;

      raf1 = requestAnimationFrame(() => {
        if (cancelled) return;
        raf2 = requestAnimationFrame(() => {
          if (cancelled) return;
          window.print();
        });
      });
    };

    void triggerPrint();

    return () => {
      cancelled = true;
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      window.removeEventListener('afterprint', handleAfterPrint);
      document.title = prevTitle;
    };
  }, [printPaperOptions, setPrintPaperOptions]);

  if (!printPaperOptions) return null;

  return (
    <div
      className="print-paper-root hidden print:block bg-white text-slate-900"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: contentHtml }}
    />
  );
}

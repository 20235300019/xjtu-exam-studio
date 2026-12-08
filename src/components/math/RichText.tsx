import { useEffect, useMemo, useRef, useState } from 'react';
import { renderRichTextToHtml } from '@/core/rich-text';

interface RichTextProps {
  text: string;
  className?: string;
  markdown?: boolean;
  /** 长列表场景开启按可视区域懒渲染，避免一次性同步解析数百道题的 KaTeX 公式 */
  lazy?: boolean;
  /** 提前预渲染边界，默认上下各 320px，防止快速滚动出现白屏 */
  rootMargin?: string;
}

export function canUseIntersectionObserver(): boolean {
  return typeof window !== 'undefined' && typeof IntersectionObserver === 'function';
}

/** 同步渲染 Markdown 代码块 + 本地 KaTeX 数学公式，支持可选 IntersectionObserver 懒渲染 */
export function RichText({
  text,
  className = '',
  markdown = false,
  lazy = false,
  rootMargin = '320px 0px',
}: RichTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = useState(() => !lazy || !canUseIntersectionObserver());

  useEffect(() => {
    if (!lazy || shouldRender) return;
    if (!canUseIntersectionObserver()) {
      setShouldRender(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, shouldRender, rootMargin]);

  const html = useMemo(
    () => (shouldRender ? renderRichTextToHtml(text, { markdown }) : ''),
    [shouldRender, text, markdown],
  );

  if (!shouldRender) {
    return (
      <div
        ref={containerRef}
        className={`min-w-0 max-w-full overflow-x-clip leading-relaxed break-words whitespace-pre-wrap ${className}`}
      >
        {text}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`min-w-0 max-w-full overflow-x-clip leading-relaxed break-words ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

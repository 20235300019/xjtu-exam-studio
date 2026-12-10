import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { renderRichTextToHtml } from '@/core/rich-text';
import { resolveCourseAssetUrl } from '@/services/course-assets';
import { useAppStore } from '@/stores/useAppStore';

interface RichTextProps {
  text: string;
  className?: string;
  markdown?: boolean;
  /** 课程 ID，用于解析题干/解析中的课程包本地图片（assets/...）；未传时回退到当前激活课程 */
  courseId?: string;
  /** 长列表场景开启按可视区域懒渲染，避免一次性同步解析数百道题的 KaTeX 公式 */
  lazy?: boolean;
  /** 提前预渲染边界，默认上下各 320px，防止快速滚动出现白屏 */
  rootMargin?: string;
}

export function canUseIntersectionObserver(): boolean {
  return typeof window !== 'undefined' && typeof IntersectionObserver === 'function';
}

/** 同步渲染 Markdown 代码块 + 本地 KaTeX 数学公式 + 表格与课程包本地配图，支持可选 IntersectionObserver 懒渲染 */
export function RichText({
  text,
  className = '',
  markdown = false,
  courseId,
  lazy = false,
  rootMargin = '320px 0px',
}: RichTextProps) {
  const activeCourseId = useAppStore((s) => s.activeCourseId);
  const effectiveCourseId = courseId ?? activeCourseId;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = useState(() => !lazy || !canUseIntersectionObserver());
  const [previewImg, setPreviewImg] = useState<{ src: string; alt: string } | null>(null);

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

  // 异步解析渲染后的本地课程包图片（data-course-asset-src）并绑定错误降级
  useEffect(() => {
    if (!shouldRender) return;
    const root = containerRef.current;
    if (!root) return;

    let cancelled = false;
    const imgs = Array.from(
      root.querySelectorAll<HTMLImageElement>('img[data-course-asset-src]'),
    );

    for (const img of imgs) {
      const assetPath = img.getAttribute('data-course-asset-src') || '';
      if (!assetPath || !effectiveCourseId) {
        img.style.display = 'none';
        continue;
      }

      img.onerror = () => {
        img.style.display = 'none';
      };

      void resolveCourseAssetUrl(effectiveCourseId, assetPath).then((url) => {
        if (cancelled) return;
        if (url) {
          img.src = url;
          img.style.display = 'block';
        } else {
          img.style.display = 'none';
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [shouldRender, html, effectiveCourseId]);

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'IMG') {
      const img = target as HTMLImageElement;
      if (img.src) {
        e.stopPropagation();
        setPreviewImg({ src: img.src, alt: img.alt || '题目配图' });
      }
    }
  };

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
    <>
      <div
        ref={containerRef}
        onClick={handleContainerClick}
        className={`min-w-0 max-w-full overflow-x-clip leading-relaxed break-words ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {previewImg && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            e.stopPropagation();
            setPreviewImg(null);
          }}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
        >
          <button
            type="button"
            aria-label="关闭大图预览"
            onClick={(e) => {
              e.stopPropagation();
              setPreviewImg(null);
            }}
            className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={previewImg.src}
            alt={previewImg.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-2xl bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { isCourseAssetPath, resolveCourseAssetUrl } from '@/services/course-assets';

interface CourseAssetGalleryProps {
  courseId: string;
  paths?: string[] | null;
  className?: string;
}

/** 题目附带图集（images / asset_refs）渲染组件，支持点击放大预览与温和降级 */
export function CourseAssetGallery({
  courseId,
  paths,
  className = '',
}: CourseAssetGalleryProps) {
  const uniquePaths = useMemo(
    () =>
      Array.from(
        new Set(
          (paths ?? [])
            .map((p) => String(p || '').trim())
            .filter(Boolean),
        ),
      ),
    [paths],
  );

  const [resolvedMap, setResolvedMap] = useState<Record<string, string>>({});
  const [brokenPaths, setBrokenPaths] = useState<Record<string, boolean>>({});
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  useEffect(() => {
    if (uniquePaths.length === 0) return;
    let cancelled = false;

    for (const p of uniquePaths) {
      if (!isCourseAssetPath(p)) {
        setResolvedMap((prev) => ({ ...prev, [p]: p }));
        continue;
      }
      if (!courseId) continue;
      void resolveCourseAssetUrl(courseId, p).then((url) => {
        if (cancelled || !url) return;
        setResolvedMap((prev) => (prev[p] === url ? prev : { ...prev, [p]: url }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [courseId, uniquePaths]);

  const visibleItems = uniquePaths
    .map((p) => ({ path: p, src: resolvedMap[p] }))
    .filter((item): item is { path: string; src: string } => Boolean(item.src) && !brokenPaths[item.path]);

  if (visibleItems.length === 0) return null;

  return (
    <>
      <div className={`mt-2.5 flex flex-wrap gap-2.5 ${className}`}>
        {visibleItems.map((item, idx) => (
          <button
            key={item.path}
            type="button"
            onClick={() => setPreviewSrc(item.src)}
            className="group overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xs transition hover:border-blue-300 dark:border-slate-700 dark:bg-slate-900"
          >
            <img
              src={item.src}
              alt={`题目配图 ${idx + 1}`}
              onError={() => setBrokenPaths((prev) => ({ ...prev, [item.path]: true }))}
              className="max-h-64 max-w-full cursor-zoom-in rounded-lg object-contain transition group-hover:opacity-95"
            />
          </button>
        ))}
      </div>

      {previewSrc && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewSrc(null)}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
        >
          <button
            type="button"
            aria-label="关闭大图预览"
            onClick={() => setPreviewSrc(null)}
            className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={previewSrc}
            alt="题目配图大图预览"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-2xl bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
}

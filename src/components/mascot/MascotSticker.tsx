import { useEffect, useState } from 'react';

interface MascotStickerProps {
  src: string;
  alt: string;
  className?: string;
  /** 是否开启悬浮/点击微交互与气泡提示（用于顶部主卡探头挂件） */
  interactive?: boolean;
  /** 悬浮或点击后展示的角色台词气泡 */
  bubbleText?: string;
}

/**
 * 轻量贴纸组件：
 * - 默认禁止拖拽/选中穿透，若对应 PNG 暂未放入则静默隐藏
 * - 切换学科/素材时带极轻的淡入与微弹过渡（transition-all duration-200 + .mascot-enter）
 * - interactive=true 时支持悬浮/点击轻晃与气泡提示
 */
export function MascotSticker({
  src,
  alt,
  className = '',
  interactive = false,
  bubbleText,
}: MascotStickerProps) {
  const [failed, setFailed] = useState(false);
  const [showBubble, setShowBubble] = useState(false);

  useEffect(() => {
    setFailed(false);
    setShowBubble(false);
  }, [src]);

  if (failed) return null;

  const imgEl = (
    <img
      key={src}
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={`mascot-enter select-none transition-all duration-200 ${
        interactive
          ? 'cursor-pointer hover:-translate-y-0.5 hover:rotate-2 active:scale-95'
          : 'pointer-events-none'
      } ${className}`}
    />
  );

  if (!interactive) {
    return imgEl;
  }

  return (
    <div
      className="group relative inline-flex items-end"
      onMouseEnter={() => bubbleText && setShowBubble(true)}
      onMouseLeave={() => setShowBubble(false)}
    >
      {bubbleText && (
        <div
          role="status"
          className={`pointer-events-none absolute top-1 right-full mr-2 whitespace-nowrap rounded-full border border-slate-900/10 bg-white/95 px-3 py-1 text-[11px] font-medium text-slate-800 shadow-md backdrop-blur-md transition-all duration-200 ${
            showBubble ? 'translate-x-0 opacity-100' : 'translate-x-1 opacity-0'
          }`}
        >
          {bubbleText}
        </div>
      )}
      <button
        type="button"
        aria-label={alt}
        onClick={() => bubbleText && setShowBubble((v) => !v)}
        className="focus:outline-none"
      >
        {imgEl}
      </button>
    </div>
  );
}

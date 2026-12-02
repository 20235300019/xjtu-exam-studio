import { useEffect, useState } from 'react';

interface MascotStickerProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * 轻量贴纸组件：统一禁止拖拽/选中穿透，若 /public/mascot/ 下对应 PNG 暂未放入则静默隐藏
 */
export function MascotSticker({ src, alt, className = '' }: MascotStickerProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) return null;

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={`pointer-events-none select-none ${className}`}
    />
  );
}

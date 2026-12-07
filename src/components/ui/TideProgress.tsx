import { useEffect, useRef } from 'react';
import { hexToRgb, resolveCourseThemeTokens } from '@/core/theme';

export interface TideProgressProps {
  /** 百分比数值（0~100，纯受控只读） */
  value: number;
  /** 直径尺寸（px，默认 58） */
  size?: number;
  /** 深色墨水主色（hex，默认高数午夜靛 #1B234E） */
  color?: string;
  /** 无障碍标签 */
  label?: string;
  className?: string;
}

function safeHexToRgb(hex: string): [number, number, number] {
  return hexToRgb(hex);
}

/**
 * 零依赖高清 Canvas 潮汐水球进度组件：
 * - 双层错相正弦波 + 阻尼弹簧水位过渡
 * - ctx.clip() 跨水线文字反色（水面下纯白、水面上深墨 #18181B）
 * - iPad 省电优化：0%/100% 稳态停帧、离屏/后台自动暂停 rAF、兼容 reduced-motion
 */
export function TideProgress({
  value,
  size = 58,
  color = '#1B234E',
  label,
  className = '',
}: TideProgressProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const roundedPct = Math.round(clamped);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    target: clamped / 100,
    level: clamped / 100,
    velocity: 0,
    phase: 0,
    color,
    pctText: `${roundedPct}%`,
    isIntersecting: true,
    isDocVisible: typeof document !== 'undefined' ? !document.hidden : true,
    reducedMotion: false,
    rafId: 0 as number,
    lastTime: 0,
  });

  // 同步外部受控属性，不重建 Observer
  useEffect(() => {
    const st = stateRef.current;
    st.target = clamped / 100;
    st.color = color;
    st.pctText = `${roundedPct}%`;
  }, [clamped, color, roundedPct]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const st = stateRef.current;
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    st.reducedMotion = Boolean(motionQuery?.matches);

    const drawFrame = () => {
      const isDark = document.documentElement.classList.contains('dark');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelSize = Math.round(size * dpr);
      if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
        canvas.width = pixelSize;
        canvas.height = pixelSize;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const radius = size / 2;

      // 1. 圆形外裁切，保证抗锯齿贴合玻璃容器
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      const level = Math.max(0, Math.min(1, st.level));
      const waterY = size * (1 - level);
      const edgeFade = Math.min(level * 8, (1 - level) * 8, 1);
      const ampFront = st.reducedMotion ? 0 : 2.6 * Math.max(0, edgeFade);
      const ampBack = st.reducedMotion ? 0 : 2.0 * Math.max(0, edgeFade);

      const waveTokens = resolveCourseThemeTokens(st.color, isDark);
      const waveColor = isDark ? waveTokens.accent : st.color;
      const [r, g, b] = safeHexToRgb(waveColor);
      const buildWavePath = (amp: number, freq: number, phaseOffset: number) => {
        ctx.beginPath();
        if (level <= 0.001) {
          ctx.rect(0, size + 2, size, 1);
          return;
        }
        if (level >= 0.999) {
          ctx.rect(-1, -1, size + 2, size + 2);
          return;
        }
        ctx.moveTo(0, size);
        for (let x = 0; x <= size; x += 2) {
          const y = waterY + Math.sin((x / size) * Math.PI * freq + phaseOffset) * amp;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(size, size);
        ctx.closePath();
      };

      // 2. 后层波浪（同色 16% / 深色模式 24% 透明度）
      if (level > 0.001 && level < 0.999) {
        buildWavePath(ampBack, 2.1, st.phase * 0.78 + 1.85);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${isDark ? 0.24 : 0.16})`;
        ctx.fill();
      }

      // 3. 水面上文字（浅色模式深墨 #18181B，深色模式浅灰白 #F1F5F9）
      const fontSize = Math.max(11, Math.round(size * 0.235));
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isDark ? '#F1F5F9' : '#18181B';
      ctx.fillText(st.pctText, cx, cy + 0.5);

      // 4. 前层深色墨水主波 + ctx.clip() 跨水线纯白反色文字
      if (level > 0.001) {
        ctx.save();
        buildWavePath(ampFront, 2.3, st.phase);
        ctx.clip();

        ctx.fillStyle = waveColor;
        ctx.fillRect(0, 0, size, size);

        ctx.fillStyle = isDark ? waveTokens.accentContrast : '#FFFFFF';
        ctx.fillText(st.pctText, cx, cy + 0.5);
        ctx.restore();
      }

      ctx.restore();
    };

    const isSettledExtreme = () => {
      const atEdge = st.target <= 0.001 || st.target >= 0.999;
      return (
        atEdge &&
        Math.abs(st.target - st.level) < 0.0015 &&
        Math.abs(st.velocity) < 0.0015
      );
    };

    const stopLoop = () => {
      if (st.rafId) {
        cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
      st.lastTime = 0;
    };

    const tick = (now: number) => {
      st.rafId = 0;
      if (!st.isIntersecting || !st.isDocVisible) return;

      const dt = st.lastTime ? Math.min((now - st.lastTime) / 1000, 0.05) : 1 / 60;
      st.lastTime = now;

      if (st.reducedMotion) {
        st.level = st.target;
        st.velocity = 0;
        drawFrame();
        return;
      }

      // 阻尼弹簧水位过渡
      const diff = st.target - st.level;
      if (Math.abs(diff) >= 0.0008 || Math.abs(st.velocity) >= 0.0008) {
        const accel = diff * 92 - st.velocity * 14.5;
        st.velocity += accel * dt;
        st.level = Math.max(0, Math.min(1, st.level + st.velocity * dt));
      } else {
        st.level = st.target;
        st.velocity = 0;
      }

      st.phase = (st.phase + dt * 2.4) % (Math.PI * 20);
      drawFrame();

      if (isSettledExtreme()) {
        st.level = st.target;
        st.velocity = 0;
        drawFrame();
        return; // 0% 和 100% 到达稳态后静态绘 1 帧即停掉 rAF
      }

      st.rafId = requestAnimationFrame(tick);
    };

    const ensureRunning = () => {
      if (!st.isIntersecting || !st.isDocVisible) {
        stopLoop();
        return;
      }
      if (st.reducedMotion || isSettledExtreme()) {
        st.level = st.target;
        st.velocity = 0;
        drawFrame();
        stopLoop();
        return;
      }
      if (!st.rafId) {
        st.lastTime = 0;
        st.rafId = requestAnimationFrame(tick);
      }
    };

    // 初始绘制并启动调度
    ensureRunning();

    // 响应受控 value/color 变化（如切换学科或完成题目）
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              st.isIntersecting = entries.some((e) => e.isIntersecting);
              ensureRunning();
            },
            { threshold: 0.01 },
          )
        : null;
    observer?.observe(canvas);

    const onVisibilityChange = () => {
      st.isDocVisible = !document.hidden;
      ensureRunning();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const onMotionChange = (e: MediaQueryListEvent) => {
      st.reducedMotion = e.matches;
      ensureRunning();
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    // 监听主题切换（.dark class 变化）时立即重绘文字反色
    const themeObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            drawFrame();
          })
        : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      stopLoop();
      observer?.disconnect();
      themeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, [size, clamped, color]);

  return (
    <div
      role="progressbar"
      aria-label={label ?? `掌握进度 ${roundedPct}%`}
      aria-valuenow={roundedPct}
      aria-valuemin={0}
      aria-valuemax={100}
      style={{ width: size, height: size }}
      className={`relative shrink-0 overflow-hidden rounded-full border border-slate-900/10 bg-[#FAFBFD] shadow-[inset_0_2px_4px_rgba(255,255,255,0.9),inset_0_-2px_4px_rgba(15,23,42,0.08)] dark:border-white/15 dark:bg-slate-800/95 dark:shadow-[inset_0_2px_4px_rgba(255,255,255,0.08),inset_0_-2px_4px_rgba(0,0,0,0.45)] ${className}`}
    >
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        className="block h-full w-full"
      />
      {/* 极轻左上角水珠玻璃反光点 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1.5 left-2 h-2 w-3.5 -rotate-25 rounded-full bg-white/45 blur-[0.5px]"
      />
    </div>
  );
}

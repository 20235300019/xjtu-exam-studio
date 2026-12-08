import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

export interface PlanPickerOption {
  value: string;
  title: string;
  subtitle?: string;
  badge?: string;
}

export interface PlanPickerProps {
  /** 候选项列表（动态计算列数与高亮框宽度） */
  options: PlanPickerOption[];
  /** 当前选中项 value */
  value: string;
  /** 切换回调 */
  onChange: (value: string) => void;
  /** 原生 radio group 名称 */
  name?: string;
  /** 附加容器样式类 */
  className?: string;
}

/**
 * 轻量弹性单选卡片组（源自 UI Moments plan-picker）：
 * - 底层保留原生 fieldset + label + sr-only radio，天然支持键盘方向键与无障碍
 * - 动态列数，使用 --spring 滑动高亮框 + --ease 挤压回弹关键帧，首屏挂载无闪滑
 */
export function PlanPicker({
  options,
  value,
  onChange,
  name,
  className = '',
}: PlanPickerProps) {
  const autoName = useId();
  const radioName = name ?? autoName;
  const ringRef = useRef<HTMLDivElement | null>(null);
  const prevValueRef = useRef<string>(value);
  const [ready, setReady] = useState(false);

  const count = options.length;
  const activeIndex = options.findIndex((opt) => opt.value === value);

  // 首帧绘制后再开启位移 transition，避免初始挂载从第 0 格闪滑到当前项
  useEffect(() => {
    let rafId = 0;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        setReady(true);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    setReady(true);
    return undefined;
  }, []);

  // 每次切换选中项时触发轻量挤压关键帧（跳过首次挂载）
  useEffect(() => {
    if (prevValueRef.current === value) return;
    prevValueRef.current = value;

    const el = ringRef.current;
    if (!el || activeIndex < 0) return;
    el.classList.remove('plan-ring--squash');
    void el.offsetWidth;
    el.classList.add('plan-ring--squash');
  }, [value, activeIndex]);

  if (count === 0) return null;

  const gridStyle = {
    '--plan-count': count,
    '--plan-index': Math.max(0, activeIndex),
    '--plan-gap': '0.5rem',
    gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
    gap: 'var(--plan-gap)',
  } as CSSProperties;

  return (
    <fieldset className={`min-w-0 border-0 p-0 m-0 ${className}`}>
      <div className="relative grid [--plan-gap:0.375rem] sm:[--plan-gap:0.5rem]" style={gridStyle}>
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <label
              key={opt.value}
              className="group relative block min-w-0 cursor-pointer select-none"
            >
              <input
                type="radio"
                name={radioName}
                value={opt.value}
                checked={isSelected}
                onChange={() => onChange(opt.value)}
                className="peer sr-only"
              />
              <span
                className={`ui-motion-control flex h-full min-h-11 flex-col justify-center rounded-xl border px-2 py-1.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500/60 peer-focus-visible:ring-offset-1 sm:rounded-2xl sm:px-3 sm:py-2 sm:pr-8 ${
                  isSelected
                    ? 'border-transparent bg-white text-slate-900 shadow-xs'
                    : 'border-slate-200/90 bg-white/85 text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                  <span className="whitespace-nowrap text-[11px] font-bold sm:text-xs">{opt.title}</span>
                  {opt.badge && (
                    <span
                      className={`hidden shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold sm:inline-block ${
                        isSelected
                          ? 'bg-blue-50 text-blue-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                </span>
                {opt.subtitle && (
                  <span className="mt-0.5 truncate text-[10px] font-medium text-slate-500 sm:text-[11px]">
                    {opt.subtitle}
                  </span>
                )}
              </span>
            </label>
          );
        })}

        {activeIndex >= 0 && (
          <div
            ref={ringRef}
            aria-hidden="true"
            data-ready={ready ? 'true' : 'false'}
            className="plan-ring h-full rounded-xl border-2 border-blue-600 shadow-sm shadow-blue-600/10 sm:rounded-2xl"
          >
            <span className="hidden h-4.5 w-4.5 items-center justify-center rounded-full bg-blue-600 text-white shadow-2xs sm:absolute sm:top-2 sm:right-2 sm:flex">
              <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-2.5 w-2.5"
              >
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            </span>
          </div>
        )}
      </div>
    </fieldset>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

export type WeekStartDay = 'mon' | 'sun';

export interface WeekRangeInputProps {
  /** 当前选中的排班周次（如 11） */
  week: number;
  /** 允许选择的最小周次（如 11） */
  minWeek: number;
  /** 允许选择的最大周次（如 16） */
  maxWeek: number;
  /** 与 anchorWeekStart 对齐的基准周次（通常为当前自然周对应排班周） */
  anchorWeek: number;
  /** 基准周次的周起始日期（默认本周周一） */
  anchorWeekStart: Date;
  /** 每周起始日，默认周一 */
  weekStartsOn?: WeekStartDay;
  /** 周次切换回调 */
  onChange: (nextWeek: number) => void;
  className?: string;
}

const WEEKDAY_HEADERS_MON = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAY_HEADERS_SUN = ['日', '一', '二', '三', '四', '五', '六'];

export function stripTime(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** 获取当前东八区（Asia/Shanghai）的本地午夜 Date 对象，屏蔽设备/浏览器时区差异 */
export function getShanghaiToday(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
    return new Date(y, m - 1, d);
  }
  return stripTime(new Date());
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

export function getWeekStartDate(d: Date, weekStartsOn: WeekStartDay = 'mon'): Date {
  const base = stripTime(d);
  const dow = base.getDay(); // 0=Sun..6=Sat
  const offset = weekStartsOn === 'mon' ? (dow + 6) % 7 : dow;
  base.setDate(base.getDate() - offset);
  return base;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatMonthDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}/${day}`;
}

/**
 * 零依赖整周选择器：
 * - 紧凑白底圆角条：日历图标 +「第 N 周 · MM/DD – MM/DD」+ 左右切周箭头
 * - 点击日期段弹出周一为首（weekStartsOn="mon"）的单月悬浮日历，行首标 W11~W16，点击整周任意日期即选中并关闭
 */
export function WeekRangeInput({
  week,
  minWeek,
  maxWeek,
  anchorWeek,
  anchorWeekStart,
  weekStartsOn = 'mon',
  onChange,
  className = '',
}: WeekRangeInputProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const normalizedAnchorStart = useMemo(
    () => getWeekStartDate(anchorWeekStart, weekStartsOn),
    [anchorWeekStart, weekStartsOn],
  );

  const selectedStart = useMemo(
    () => addDays(normalizedAnchorStart, (week - anchorWeek) * 7),
    [normalizedAnchorStart, week, anchorWeek],
  );
  const selectedEnd = useMemo(() => addDays(selectedStart, 6), [selectedStart]);

  // 悬浮单月视图初始落在当前选中周的中点（周四）所在月份
  const [viewMonth, setViewMonth] = useState(() => {
    const mid = addDays(selectedStart, 3);
    return new Date(mid.getFullYear(), mid.getMonth(), 1);
  });

  const updatePopoverPos = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(308, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setPopoverPos({ top: rect.bottom + 8, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    const mid = addDays(selectedStart, 3);
    setViewMonth(new Date(mid.getFullYear(), mid.getMonth(), 1));
    updatePopoverPos();
  }, [open, selectedStart, updatePopoverPos]);

  // 点击外部、按 Esc 或窗口滚动/缩放时更新或关闭浮层
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updatePopoverPos);
    window.addEventListener('scroll', updatePopoverPos, true);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', updatePopoverPos);
      window.removeEventListener('scroll', updatePopoverPos, true);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, updatePopoverPos]);

  const calendarRows = useMemo(() => {
    const firstOfMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
    const lastOfMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0);
    const gridStart = getWeekStartDate(firstOfMonth, weekStartsOn);
    const gridEnd = addDays(getWeekStartDate(lastOfMonth, weekStartsOn), 6);

    const rows: Array<{
      weekNo: number;
      inRange: boolean;
      days: Date[];
    }> = [];

    let cursor = gridStart;
    while (cursor <= gridEnd) {
      const days: Date[] = [];
      for (let i = 0; i < 7; i++) {
        days.push(addDays(cursor, i));
      }
      const diffWeeks = Math.round(
        (cursor.getTime() - normalizedAnchorStart.getTime()) / (7 * 86_400_000),
      );
      const rowWeekNo = anchorWeek + diffWeeks;
      const inRange = rowWeekNo >= minWeek && rowWeekNo <= maxWeek;
      rows.push({ weekNo: rowWeekNo, inRange, days });
      cursor = addDays(cursor, 7);
    }
    return rows;
  }, [viewMonth, weekStartsOn, normalizedAnchorStart, anchorWeek, minWeek, maxWeek]);

  const today = useMemo(() => getShanghaiToday(), []);
  const headers = weekStartsOn === 'mon' ? WEEKDAY_HEADERS_MON : WEEKDAY_HEADERS_SUN;
  const canPrevWeek = week > minWeek;
  const canNextWeek = week < maxWeek;

  return (
    <div ref={rootRef} className={`relative inline-flex items-center ${className}`}>
      <div className="inline-flex items-center rounded-xl border border-white/60 bg-white/75 p-0.5 shadow-2xs backdrop-blur-md">
        <button
          type="button"
          disabled={!canPrevWeek}
          onClick={() => canPrevWeek && onChange(week - 1)}
          aria-label="上一周"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 transition hover:bg-white/80 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-slate-800 tabular-nums transition hover:bg-white/80 hover:text-slate-950"
        >
          <CalendarDays className="h-3.5 w-3.5 text-[#1E6B7B]" />
          <span>
            第 {week} 周 · {formatMonthDay(selectedStart)} – {formatMonthDay(selectedEnd)}
          </span>
        </button>

        <button
          type="button"
          disabled={!canNextWeek}
          onClick={() => canNextWeek && onChange(week + 1)}
          aria-label="下一周"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 transition hover:bg-white/80 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="选择排班周次"
            style={{ top: popoverPos.top, left: popoverPos.left }}
            className="fixed z-50 w-[308px] max-w-[calc(100vw-1rem)] rounded-2xl border border-white/60 bg-white/92 p-3 shadow-xl shadow-slate-900/15 backdrop-blur-2xl"
          >
          {/* 月份切换头 */}
          <div className="mb-2.5 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() =>
                setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
              }
              aria-label="上个月"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="text-xs font-bold text-slate-800 tabular-nums">
              {viewMonth.getFullYear()}年 {viewMonth.getMonth() + 1}月
            </div>
            <button
              type="button"
              onClick={() =>
                setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
              }
              aria-label="下个月"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* 周次列 + 周一~周日表头 */}
          <div className="grid grid-cols-[2.25rem_repeat(7,minmax(0,1fr))] items-center gap-y-1 text-center">
            <span className="text-[10px] font-medium text-slate-400">周次</span>
            {headers.map((h) => (
              <span key={h} className="py-1 text-[11px] font-medium text-slate-400">
                {h}
              </span>
            ))}
          </div>

          {/* 周行列表 */}
          <div className="mt-1 space-y-1">
            {calendarRows.map((row) => {
              const isSelectedRow = row.weekNo === week;
              return (
                <button
                  key={row.days[0].getTime()}
                  type="button"
                  disabled={!row.inRange}
                  onClick={() => {
                    if (!row.inRange) return;
                    onChange(row.weekNo);
                    setOpen(false);
                  }}
                  className={`grid w-full grid-cols-[2.25rem_repeat(7,minmax(0,1fr))] items-center rounded-xl py-1 text-center transition ${
                    isSelectedRow
                      ? 'bg-[#1E6B7B]/10 ring-1 ring-[#1E6B7B]/45'
                      : row.inRange
                        ? 'hover:bg-slate-100/80'
                        : 'cursor-not-allowed opacity-40'
                  }`}
                >
                  <span
                    className={`text-[10px] font-semibold tabular-nums ${
                      isSelectedRow
                        ? 'text-[#15525F]'
                        : row.inRange
                          ? 'text-slate-600'
                          : 'text-slate-400'
                    }`}
                  >
                    {row.weekNo >= 1 ? `W${row.weekNo}` : '—'}
                  </span>
                    {row.days.map((d) => {
                    const inMonth = d.getMonth() === viewMonth.getMonth();
                    const isToday = isSameDay(d, today);
                    return (
                      <span
                        key={d.getTime()}
                        className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs tabular-nums ${
                          isToday
                            ? 'bg-[#1E6B7B] font-bold text-white shadow-2xs'
                            : isSelectedRow
                              ? inMonth
                                ? 'font-semibold text-[#15525F]'
                                : 'font-medium text-[#1E6B7B]/80'
                              : inMonth
                                ? 'font-medium text-slate-700'
                                : 'text-slate-300'
                        }`}
                      >
                        {d.getDate()}
                      </span>
                    );
                  })}
                </button>
              );
            })}
          </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

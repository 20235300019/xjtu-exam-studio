import type { AttemptRecord } from '@/types';

export type ExamCountdownStatus = 'unset' | 'upcoming' | 'today' | 'past';

export interface ExamCountdownResult {
  status: ExamCountdownStatus;
  /** 距考试天数：upcoming 为正整数，today 为 0，past 为负整数，unset 为 null */
  daysLeft: number | null;
  examDate: string;
}

export interface DailyHeatmapCell {
  /** 本地日期 YYYY-MM-DD */
  date: string;
  /** 当日作答总题数 */
  totalCount: number;
  /** 当日一次做对（mastered）题数 */
  masteredCount: number;
  /** 当日掌握率（0~100 整数百分比） */
  masteryRate: number;
  /** 当日累计用时（秒） */
  totalSeconds: number;
  /** 热度等级 0~4 */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface DailyHeatmapResult {
  cells: DailyHeatmapCell[];
  /** 连续打卡天数（若今日未打卡但昨日已打卡，则保留截至昨日的连续天数） */
  currentStreak: number;
  /** 窗口内累计作答题数 */
  totalAttemptsInWindow: number;
  /** 窗口内累计用时（秒） */
  totalSecondsInWindow: number;
  /** 窗口内有作答记录的活跃天数 */
  activeDaysCount: number;
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** 校验并解析 YYYY-MM-DD 为 UTC 毫秒时间戳（避免夏令时与本地时区偏移） */
export function parseYmdToUtcMs(ymd: string | null | undefined): number | null {
  if (typeof ymd !== 'string') return null;
  const match = YMD_RE.exec(ymd.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const d = new Date(utcMs);

  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

/** 将 UTC 毫秒时间戳格式化为 YYYY-MM-DD */
function formatUtcMsToYmd(utcMs: number): string {
  const d = new Date(utcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 计算给定 YYYY-MM-DD 偏移 deltaDays 天后的日期字符串 */
export function addDaysYmd(ymd: string, deltaDays: number): string | null {
  const baseMs = parseYmdToUtcMs(ymd);
  if (baseMs === null) return null;
  return formatUtcMsToYmd(baseMs + deltaDays * MS_PER_DAY);
}

/** 根据当日作答题数计算 0~4 档热度等级 */
export function computeHeatmapLevel(totalCount: number): 0 | 1 | 2 | 3 | 4 {
  if (totalCount <= 0) return 0;
  if (totalCount <= 2) return 1;
  if (totalCount <= 5) return 2;
  if (totalCount <= 9) return 3;
  return 4;
}

/** 计算距考试天数与状态（纯函数） */
export function computeExamCountdown(
  examDate: string | null | undefined,
  todayStr: string,
): ExamCountdownResult {
  const normalizedExam = typeof examDate === 'string' ? examDate.trim() : '';
  const examMs = parseYmdToUtcMs(normalizedExam);
  const todayMs = parseYmdToUtcMs(todayStr);

  if (examMs === null || todayMs === null) {
    return {
      status: 'unset',
      daysLeft: null,
      examDate: '',
    };
  }

  const diffDays = Math.round((examMs - todayMs) / MS_PER_DAY);
  if (diffDays > 0) {
    return { status: 'upcoming', daysLeft: diffDays, examDate: normalizedExam };
  }
  if (diffDays === 0) {
    return { status: 'today', daysLeft: 0, examDate: normalizedExam };
  }
  return { status: 'past', daysLeft: diffDays, examDate: normalizedExam };
}

/** 按本地日期汇总近 N 天刷题热力图数据与连续打卡天数（纯函数） */
export function buildDailyHeatmap(
  attempts: readonly Pick<AttemptRecord, 'attempt_date' | 'result' | 'duration_seconds'>[],
  todayStr: string,
  days = 14,
): DailyHeatmapResult {
  const safeDays = Math.max(1, Math.floor(days));
  const todayMs = parseYmdToUtcMs(todayStr);
  if (todayMs === null) {
    return {
      cells: [],
      currentStreak: 0,
      totalAttemptsInWindow: 0,
      totalSecondsInWindow: 0,
      activeDaysCount: 0,
    };
  }

  const windowDates: string[] = [];
  const bucketMap = new Map<
    string,
    { totalCount: number; masteredCount: number; totalSeconds: number }
  >();

  for (let offset = -(safeDays - 1); offset <= 0; offset++) {
    const dateStr = formatUtcMsToYmd(todayMs + offset * MS_PER_DAY);
    windowDates.push(dateStr);
    bucketMap.set(dateStr, { totalCount: 0, masteredCount: 0, totalSeconds: 0 });
  }

  const activeDateSet = new Set<string>();
  for (const att of attempts) {
    const dateKey = typeof att.attempt_date === 'string' ? att.attempt_date.trim() : '';
    const dateMs = parseYmdToUtcMs(dateKey);
    if (dateMs === null) continue;

    if (dateMs <= todayMs) {
      activeDateSet.add(dateKey);
    }

    const bucket = bucketMap.get(dateKey);
    if (!bucket) continue;

    bucket.totalCount += 1;
    if (att.result === 'correct') {
      bucket.masteredCount += 1;
    }
    const sec =
      typeof att.duration_seconds === 'number' && Number.isFinite(att.duration_seconds)
        ? Math.max(0, Math.floor(att.duration_seconds))
        : 0;
    bucket.totalSeconds += sec;
  }

  let totalAttemptsInWindow = 0;
  let totalSecondsInWindow = 0;
  let activeDaysCount = 0;

  const cells: DailyHeatmapCell[] = windowDates.map((date) => {
    const bucket = bucketMap.get(date)!;
    const masteryRate =
      bucket.totalCount > 0 ? Math.round((bucket.masteredCount / bucket.totalCount) * 100) : 0;
    const level = computeHeatmapLevel(bucket.totalCount);

    totalAttemptsInWindow += bucket.totalCount;
    totalSecondsInWindow += bucket.totalSeconds;
    if (bucket.totalCount > 0) activeDaysCount += 1;

    return {
      date,
      totalCount: bucket.totalCount,
      masteredCount: bucket.masteredCount,
      masteryRate,
      totalSeconds: bucket.totalSeconds,
      level,
    };
  });

  // 计算连续打卡天数：今日有作答则从今日起算，否则若昨日有作答则从昨日起算
  let currentStreak = 0;
  let cursorMs = activeDateSet.has(todayStr) ? todayMs : todayMs - MS_PER_DAY;
  if (activeDateSet.has(formatUtcMsToYmd(cursorMs))) {
    for (let i = 0; i < 3650; i++) {
      const key = formatUtcMsToYmd(cursorMs);
      if (!activeDateSet.has(key)) break;
      currentStreak += 1;
      cursorMs -= MS_PER_DAY;
    }
  }

  return {
    cells,
    currentStreak,
    totalAttemptsInWindow,
    totalSecondsInWindow,
    activeDaysCount,
  };
}

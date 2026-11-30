import type { AttemptResult, ReviewScheduleRecord } from '@/types';

/** 给 YYYY-MM-DD 加上 N 天 */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * 轻量遗忘曲线复习间隔计算器（贴合高校 4~8 周期末冲刺节奏）
 * - wrong（不会）：1 天后立即复刷，连胜清零
 * - partial（卡顿）：2 天后复刷，连胜清零
 * - careless（粗心）：3 天后复刷，保持轻提醒
 * - correct（做对）：按 1 → 3 → 7 → 14 → 30 天拉长间隔
 */
export function computeNextReviewSchedule(
  questionId: string,
  courseId: string,
  result: AttemptResult,
  prev: ReviewScheduleRecord | undefined,
  today: string,
): ReviewScheduleRecord {
  let intervalDays = 1;
  let streak = 0;

  if (result === 'wrong') {
    intervalDays = 1;
    streak = 0;
  } else if (result === 'partial') {
    intervalDays = 2;
    streak = 0;
  } else if (result === 'careless') {
    intervalDays = 3;
    streak = Math.max(0, (prev?.streak ?? 0) - 1);
  } else {
    const nextStreak = (prev?.streak ?? 0) + 1;
    streak = nextStreak;
    const ladder = [3, 7, 14, 30];
    intervalDays = ladder[Math.min(nextStreak - 1, ladder.length - 1)];
  }

  return {
    question_id: questionId,
    course_id: courseId,
    due_date: addDays(today, intervalDays),
    interval_days: intervalDays,
    streak,
    updated_at: new Date().toISOString(),
  };
}

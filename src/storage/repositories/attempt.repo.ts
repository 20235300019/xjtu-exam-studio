import { db } from '../db';
import { createUuid, getLocalDateString, nowIso } from '../platform';
import { computeNextReviewSchedule } from '@/core/spaced-review';
import { scheduleSilentLocalSnapshot } from '@/services/auto-backup';
import type {
  AttemptRecord,
  AttemptResult,
  DeferredTaskRecord,
  FavoriteRecord,
  PlanStatus,
} from '@/types';

export interface RecordAttemptInput {
  question_id: string;
  course_id: string;
  plan_id?: string | null;
  result: AttemptResult;
  score_ratio?: number;
  error_tags?: string[];
  feedback?: string;
  user_answer_summary?: string;
  pdf_ref?: string;
  duration_seconds?: number;
}

/** 根据 4 档结果计算默认得分比（与旧系统完全一致） */
export function defaultScoreRatio(result: AttemptResult): number {
  switch (result) {
    case 'correct':
      return 1.0;
    case 'careless':
      return 0.75;
    case 'partial':
      return 0.55;
    case 'wrong':
      return 0.0;
  }
}

/** 写入单条作答记录，并同步更新轻量遗忘曲线复习队列 */
export async function recordAttempt(input: RecordAttemptInput): Promise<AttemptRecord> {
  const ts = nowIso();
  const today = getLocalDateString();
  const record: AttemptRecord = {
    id: createUuid(),
    question_id: input.question_id,
    course_id: input.course_id,
    plan_id: input.plan_id ?? null,
    attempt_date: today,
    result: input.result,
    score_ratio:
      typeof input.score_ratio === 'number' ? input.score_ratio : defaultScoreRatio(input.result),
    error_tags: input.error_tags ?? [],
    feedback: input.feedback ?? '',
    user_answer_summary: input.user_answer_summary ?? '',
    pdf_ref: input.pdf_ref ?? '',
    duration_seconds: input.duration_seconds,
    created_at: ts,
    updated_at: ts,
  };

  await db.transaction('rw', [db.attempts, db.review_schedules], async () => {
    await db.attempts.put(record);
    const prevSchedule = await db.review_schedules.get(record.question_id);
    const nextSchedule = computeNextReviewSchedule(
      record.question_id,
      record.course_id,
      record.result,
      prevSchedule,
      today,
    );
    await db.review_schedules.put(nextSchedule);
  });

  scheduleSilentLocalSnapshot();
  return record;
}

/** 批量录入作答记录并可选标记计划已批改 */
export async function recordAttemptBatch(
  inputs: RecordAttemptInput[],
  options?: { planId?: string; courseId?: string; markPlanGraded?: boolean },
): Promise<AttemptRecord[]> {
  const ts = nowIso();
  const today = getLocalDateString();
  const records: AttemptRecord[] = inputs.map((input) => ({
    id: createUuid(),
    question_id: input.question_id,
    course_id: input.course_id,
    plan_id: input.plan_id ?? options?.planId ?? null,
    attempt_date: today,
    result: input.result,
    score_ratio:
      typeof input.score_ratio === 'number' ? input.score_ratio : defaultScoreRatio(input.result),
    error_tags: input.error_tags ?? [],
    feedback: input.feedback ?? '',
    user_answer_summary: input.user_answer_summary ?? '',
    pdf_ref: input.pdf_ref ?? '',
    duration_seconds: input.duration_seconds,
    created_at: ts,
    updated_at: ts,
  }));

  await db.transaction('rw', [db.attempts, db.review_schedules, db.plan_progress], async () => {
    await db.attempts.bulkPut(records);
    for (const rec of records) {
      const prev = await db.review_schedules.get(rec.question_id);
      const next = computeNextReviewSchedule(rec.question_id, rec.course_id, rec.result, prev, today);
      await db.review_schedules.put(next);
    }
    if (options?.planId && options?.courseId && options?.markPlanGraded) {
      const prevPlan = await db.plan_progress.get(options.planId);
      await db.plan_progress.put({
        plan_id: options.planId,
        course_id: options.courseId,
        status: 'graded',
        dynamic_items: prevPlan?.dynamic_items,
        dynamic_notes: prevPlan?.dynamic_notes,
        guide_unlocked: prevPlan?.guide_unlocked,
        updated_at: ts,
      });
    }
  });

  if (records.length > 0) {
    scheduleSilentLocalSnapshot();
  }
  return records;
}

/** 切换题目收藏（采用 deleted_at 软删除，确保多端云同步不会把取消的收藏复活） */
export async function toggleFavorite(
  questionId: string,
  courseId: string,
  note = '',
): Promise<boolean> {
  const existing = await db.favorites.get(questionId);
  const ts = nowIso();
  if (existing && !existing.deleted_at) {
    await db.favorites.put({
      ...existing,
      deleted_at: ts,
      updated_at: ts,
    });
    return false;
  }
  const fav: FavoriteRecord = {
    question_id: questionId,
    course_id: courseId,
    note: note || existing?.note || '',
    created_at: existing?.created_at ?? ts,
    updated_at: ts,
    deleted_at: null,
  };
  await db.favorites.put(fav);
  return true;
}

/** 更新练习计划状态 */
export async function updatePlanStatus(
  planId: string,
  courseId: string,
  status: PlanStatus,
): Promise<void> {
  const prev = await db.plan_progress.get(planId);
  await db.plan_progress.put({
    plan_id: planId,
    course_id: courseId,
    status,
    dynamic_items: prev?.dynamic_items,
    dynamic_notes: prev?.dynamic_notes,
    guide_unlocked: prev?.guide_unlocked,
    updated_at: nowIso(),
  });
}

/** 获取某学科全部作答记录（按创建时间降序） */
export async function getCourseAttemptsDesc(courseId: string): Promise<AttemptRecord[]> {
  const list = await db.attempts.where('course_id').equals(courseId).toArray();
  return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** 将当日剩余未作答题目批量顺延到指定目标计划（默认周末查漏补缺） */
export async function deferRemainingPlanTasks(params: {
  courseId: string;
  fromDay: string;
  targetDay: string;
  questionIds: string[];
}): Promise<number> {
  const uniqueIds = [...new Set(params.questionIds)].filter(Boolean);
  if (uniqueIds.length === 0) return 0;

  const ts = nowIso();
  const records: DeferredTaskRecord[] = uniqueIds.map((qid) => ({
    question_id: qid,
    from_day: params.fromDay,
    target_day: params.targetDay,
    course_id: params.courseId,
    created_at: ts,
    updated_at: ts,
    deleted_at: null,
  }));

  await db.deferred_tasks.bulkPut(records);
  return records.length;
}

/** 批量调整顺延题目的目标归宿（如移入考前总复习池或分摊至下周计划） */
export async function reassignDeferredTasks(
  updates: Array<{ questionId: string; targetDay: string }>,
): Promise<number> {
  if (updates.length === 0) return 0;
  const ts = nowIso();
  let count = 0;
  await db.transaction('rw', [db.deferred_tasks], async () => {
    for (const u of updates) {
      const existing = await db.deferred_tasks.get(u.questionId);
      if (!existing || existing.deleted_at) continue;
      await db.deferred_tasks.put({
        ...existing,
        target_day: u.targetDay,
        updated_at: ts,
      });
      count++;
    }
  });
  return count;
}

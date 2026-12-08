import type {
  ChapterRecord,
  InstalledCourseRecord,
  PlanItem,
  QuestionRecord,
  StudyPlanRecord,
} from '@/types';
import { compareChapterNo } from './chapter-order';

export interface AutoStudyPlanOptions {
  /** 用户自定义章节顺序 */
  chapterOrder?: readonly number[] | null;
  /** 起始周次（默认 1） */
  startWeek?: number;
  /** 单日目标题量（默认 10，范围 4~20） */
  dailyTargetCount?: number;
  /** 每周平日练习天数（默认取 course.weekly_days，限制在 1~5） */
  weeklyDays?: number;
}

/** 生成确定性的课程序列前缀 */
function buildCoursePlanPrefix(courseId: string): string {
  const cleaned = courseId
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'COURSE';
}

/** 根据题单生成紧凑的章节覆盖描述 */
function formatChaptersCovered(
  items: PlanItem[],
  qMap: Map<string, QuestionRecord>,
  chapterTitleMap: Map<number, string>,
  chapterOrder?: readonly number[] | null,
): string {
  const chapterNos = [
    ...new Set(
      items
        .map((it) => qMap.get(it.question_id)?.chapter_no)
        .filter((no): no is number => typeof no === 'number'),
    ),
  ].sort((a, b) => compareChapterNo(a, b, chapterOrder));

  if (chapterNos.length === 0) return '综合练习';
  if (chapterNos.length === 1) {
    const no = chapterNos[0];
    const title = chapterTitleMap.get(no);
    return title ? `第 ${no} 章 · ${title}` : `第 ${no} 章`;
  }
  return chapterNos.map((no) => `第${no}章`).join('、');
}

/** 估算题单预计耗时（分钟） */
function estimatePlanMinutes(
  items: PlanItem[],
  qMap: Map<string, QuestionRecord>,
  fallbackMinutes: number,
): number {
  if (items.length === 0) return Math.max(15, fallbackMinutes || 30);
  const sum = items.reduce((acc, it) => {
    const q = qMap.get(it.question_id);
    return acc + (q?.estimated_minutes || 5);
  }, 0);
  return Math.max(10, Math.min(180, Math.round(sum)));
}

/**
 * 自动分周计划引擎：
 * 当课程在 db.study_plans 中没有任何预设分周计划但存在题目时，
 * 按章节顺序（尊重用户自定义 chapter_order）、难度梯度与考频，
 * 结合 course.weekly_days（默认每周 3 天周中 + 1 天周末查漏补缺），
 * 稳定生成确定性 ID 的 StudyPlanRecord[]（含 weekday_drill 与 weekend_review）。
 */
export function generateAutoStudyPlans(
  course: Pick<
    InstalledCourseRecord,
    'id' | 'name' | 'short_name' | 'weekly_days' | 'weekday_minutes' | 'weekend_minutes'
  >,
  chapters: ReadonlyArray<Pick<ChapterRecord, 'chapter_no' | 'title'>>,
  questions: ReadonlyArray<QuestionRecord>,
  options?: AutoStudyPlanOptions,
): StudyPlanRecord[] {
  if (!course?.id || questions.length === 0) return [];

  const startWeek = Math.max(1, Math.round(options?.startWeek ?? 1));
  const weekdayCount = Math.max(
    1,
    Math.min(5, Math.round(options?.weeklyDays ?? course.weekly_days ?? 3)),
  );
  const dailyTarget = Math.max(4, Math.min(20, Math.round(options?.dailyTargetCount ?? 10)));
  const chapterOrder = options?.chapterOrder;

  const sortedQuestions = [...questions].sort((a, b) => {
    const chCmp = compareChapterNo(a.chapter_no, b.chapter_no, chapterOrder);
    if (chCmp !== 0) return chCmp;

    const mockCmp = (a.is_mock_reserved ? 1 : 0) - (b.is_mock_reserved ? 1 : 0);
    if (mockCmp !== 0) return mockCmp;

    const diffCmp = (a.difficulty || 2) - (b.difficulty || 2);
    if (diffCmp !== 0) return diffCmp;

    const freqCmp = (b.frequency || 2) - (a.frequency || 2);
    if (freqCmp !== 0) return freqCmp;

    return a.id.localeCompare(b.id);
  });

  const qMap = new Map(sortedQuestions.map((q) => [q.id, q]));
  const chapterTitleMap = new Map(chapters.map((c) => [c.chapter_no, c.title]));
  const prefix = buildCoursePlanPrefix(course.id);
  const courseLabel = course.short_name || course.name;

  const plans: StudyPlanRecord[] = [];
  let cursor = 0;
  let weekOffset = 0;

  while (cursor < sortedQuestions.length) {
    const weekNo = startWeek + weekOffset;
    const remaining = sortedQuestions.length - cursor;

    // 为本周周末留出少量盲测题（当剩余题量 >= 4 时保留 1~3 题，保证周中有足够题目）
    const weekendReserve =
      remaining <= 2
        ? 0
        : remaining <= weekdayCount * 2
          ? 1
          : Math.min(3, Math.max(2, Math.floor(dailyTarget * 0.25)));

    const weekdayBudget = remaining - weekendReserve;
    // 若剩余题量不多，尽量均匀摊到本周末能覆盖的天数，避免最后一天只剩 1 题
    const effectiveDaysThisWeek =
      weekdayBudget <= dailyTarget
        ? 1
        : Math.min(weekdayCount, Math.ceil(weekdayBudget / dailyTarget));

    const perDayBase = Math.floor(weekdayBudget / effectiveDaysThisWeek);
    const perDayActual = Math.min(dailyTarget, Math.max(1, perDayBase));
    const extraCount =
      perDayActual < dailyTarget ? weekdayBudget - perDayActual * effectiveDaysThisWeek : 0;

    const weekChapters = new Set<number>();

    for (let d = 1; d <= effectiveDaysThisWeek && cursor < sortedQuestions.length - weekendReserve; d++) {
      const takeCount = Math.min(
        dailyTarget,
        perDayActual + (d <= extraCount ? 1 : 0),
        sortedQuestions.length - weekendReserve - cursor,
      );
      if (takeCount <= 0) break;

      const slice = sortedQuestions.slice(cursor, cursor + takeCount);
      cursor += slice.length;
      for (const q of slice) weekChapters.add(q.chapter_no);

      const items: PlanItem[] = slice.map((q) => ({
        question_id: q.id,
        section_tag: 'main',
      }));
      const daySlot = `D${d}`;
      const chaptersCovered = formatChaptersCovered(items, qMap, chapterTitleMap, chapterOrder);

      plans.push({
        id: `AUTO-${prefix}-W${weekNo}-${daySlot}`,
        course_id: course.id,
        week_no: weekNo,
        day_slot: daySlot,
        day_label: `第${weekNo}周 · Day ${d}`,
        title: `${courseLabel} 第${weekNo}周练习 ${d}（${chaptersCovered}）`,
        plan_type: 'weekday_drill',
        target_minutes: estimatePlanMinutes(items, qMap, course.weekday_minutes || 45),
        chapters_covered: chaptersCovered,
        notes: `自动按章节顺序与难度梯度编排，共 ${items.length} 题。`,
        items,
      });
    }

    // 本周周末查漏补缺（包含盲测留题 + 运行时自动聚合本周错题与顺延题）
    const weTake = Math.min(weekendReserve, sortedQuestions.length - cursor);
    const weSlice = weTake > 0 ? sortedQuestions.slice(cursor, cursor + weTake) : [];
    cursor += weSlice.length;
    for (const q of weSlice) weekChapters.add(q.chapter_no);

    const weItems: PlanItem[] = weSlice.map((q) => ({
      question_id: q.id,
      section_tag: 'blind_mix',
    }));
    const weChaptersCovered =
      weItems.length > 0
        ? formatChaptersCovered(weItems, qMap, chapterTitleMap, chapterOrder)
        : [...weekChapters]
            .sort((a, b) => compareChapterNo(a, b, chapterOrder))
            .map((no) => `第${no}章`)
            .join('、') || '本周综合';

    plans.push({
      id: `AUTO-${prefix}-W${weekNo}-WE`,
      course_id: course.id,
      week_no: weekNo,
      day_slot: 'WE',
      day_label: `第${weekNo}周 · 周末查漏补缺`,
      title: `${courseLabel} 第${weekNo}周 · 周末错题与盲测巩固`,
      plan_type: 'weekend_review',
      target_minutes: estimatePlanMinutes(weItems, qMap, course.weekend_minutes || 60),
      chapters_covered: weChaptersCovered,
      notes: '自动聚合本周周中错题、顺延未做题与混合盲测题。',
      items: weItems,
    });

    weekOffset++;
  }

  return plans;
}

import { computeExamCountdown } from './study-analytics';
import type {
  AttemptRecord,
  CourseStudyPrefs,
  DeferredTaskRecord,
  InstalledCourseRecord,
  PlanItem,
  QuestionRecord,
  ScheduleProfile,
  SectionTag,
  StudyPlanRecord,
} from '@/types';

export type EnergyTier = 'standard' | 'minimum' | 'custom';
export type ExportScope = 'handwrite_only' | 'all' | 'custom';

/** 客观测验题型枚举（仅导出填空与大题时排除） */
export const OBJECTIVE_QUESTION_TYPES = new Set<string>(['tf', 'choice', 'multi_choice']);

/** 判断题目是否属于非客观测验题型（填空、计算、证明、简答等手写题） */
export function isHandwriteQuestion(question: Pick<QuestionRecord, 'q_type'>): boolean {
  return !OBJECTIVE_QUESTION_TYPES.has(question.q_type);
}

/**
 * 解析打印机页码风格的题号范围表达式（1-based）
 * - 支持示例：`1, 3-5, 8~10`，兼容中文逗号 `，`、顿号 `、`、空格与 `-` / `~` / `—` 等范围符
 * - 支持倒序范围（如 `5-2` 自动规范化为 `2-5`）、自动去重并升序排列
 * - 越界或无法识别的片段会记录到 `invalidTokens` 供温和提示，不抛出异常
 */
export function parseQuestionRangeExpression(
  expr: string,
  maxIndex: number,
): { indexes: number[]; invalidTokens: string[] } {
  const max = Number.isFinite(maxIndex) ? Math.max(0, Math.floor(maxIndex)) : 0;
  const trimmed = String(expr || '').trim();
  if (!trimmed) {
    return { indexes: [], invalidTokens: [] };
  }

  // 先把范围符两侧的多余空白折叠掉，避免 "3 - 5" 被按空格拆碎
  const normalized = trimmed.replace(/\s*([-~—–－〜～]+)\s*/g, '$1');
  const rawTokens = normalized.split(/[\s,，、;；]+/).filter(Boolean);

  const selected = new Set<number>();
  const invalidTokens: string[] = [];

  for (const token of rawTokens) {
    if (/^\d+$/.test(token)) {
      const n = Number.parseInt(token, 10);
      if (n >= 1 && n <= max) {
        selected.add(n);
      } else {
        invalidTokens.push(token);
      }
      continue;
    }

    const rangeParts = token.split(/[-~—–－〜～]/);
    if (
      rangeParts.length === 2 &&
      /^\d+$/.test(rangeParts[0]) &&
      /^\d+$/.test(rangeParts[1])
    ) {
      const start = Number.parseInt(rangeParts[0], 10);
      const end = Number.parseInt(rangeParts[1], 10);
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);

      if (lo < 1 || hi > max) {
        invalidTokens.push(token);
      }

      const clampedLo = Math.max(1, lo);
      const clampedHi = Math.min(max, hi);
      for (let i = clampedLo; i <= clampedHi; i++) {
        selected.add(i);
      }
      continue;
    }

    invalidTokens.push(token);
  }

  return {
    indexes: Array.from(selected).sort((a, b) => a - b),
    invalidTokens,
  };
}

/**
 * 将 1-based 题号集合反向折叠为紧凑易读的范围字符串
 * 例如 `[1, 2, 3, 5, 8, 9, 10]` -> `"1-3, 5, 8-10"`
 */
export function formatQuestionRangeExpression(indexes: Iterable<number>): string {
  const sorted = Array.from(
    new Set(
      Array.from(indexes).filter((n) => Number.isInteger(n) && n >= 1),
    ),
  ).sort((a, b) => a - b);

  if (sorted.length === 0) return '';

  const parts: string[] = [];
  let rangeStart = sorted[0];
  let rangeEnd = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === rangeEnd + 1) {
      rangeEnd = cur;
    } else {
      parts.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);
      rangeStart = cur;
      rangeEnd = cur;
    }
  }
  parts.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);
  return parts.join(', ');
}

/** 按导出范围过滤题目并保留每道题在原套卷中的 1-based 原始题号 */
export function selectExportQuestionsWithOriginalIndex<T extends { question: QuestionRecord }>(
  items: T[],
  scope: ExportScope,
  customIndexes?: Iterable<number>,
): Array<{ entry: T; originalIndexNo: number }> {
  const indexed = items.map((entry, idx) => ({ entry, originalIndexNo: idx + 1 }));
  if (scope === 'all') return indexed;
  if (scope === 'custom') {
    const allowed = customIndexes instanceof Set ? customIndexes : new Set(customIndexes ?? []);
    return indexed.filter(({ originalIndexNo }) => allowed.has(originalIndexNo));
  }
  return indexed.filter(({ entry }) => isHandwriteQuestion(entry.question));
}

export interface ScheduledQuestionEntry {
  question: QuestionRecord;
  sectionTag: SectionTag;
  extraNote?: string;
  isDeferred?: boolean;
  deferredFromDay?: string;
  originBucket?: 'week_mistake' | 'deferred_in' | 'plan_default';
}

export interface CoursePressureStats {
  daysRemaining: number;
  unattemptedCount: number;
  deferredPendingCount: number;
  dailyAverage: number;
}

const WEAK_WEIGHT: Record<string, number> = {
  wrong: 3.0,
  partial: 1.8,
  careless: 1.0,
};

const SLOT_ORDER: Record<string, number> = {
  D1: 1,
  D2: 2,
  D3: 3,
  D4: 4,
  D5: 5,
  D6: 6,
  WE: 7,
  MOCK: 8,
};

/** 计算保底档单题保留优先级：兼顾错题清零、考频、基础拿分性价比与耗时控制 */
function computeMinimumTierScore<T extends { question: QuestionRecord; sectionTag?: SectionTag }>(
  entry: T,
): number {
  const q = entry.question;
  let score = 0;

  // 周末错题重做区最高优先级，保底也优先清零已暴露薄弱点
  if (entry.sectionTag === 'mistake_redo') {
    score += 30;
  }

  // 考频权重（1~5 星 -> 10~50 分）
  score += (q.frequency || 2) * 10;

  // 难度性价比：保底档优先保住基础(1)与中档核心(2)，优先舍弃偏难压轴(4)
  if (q.difficulty === 1) {
    score += 14;
  } else if (q.difficulty === 2) {
    score += 10;
  } else if (q.difficulty === 3) {
    score += 4;
  }

  // 期末真题微幅加权
  if (q.exam_type === 'final') {
    score += 3;
  }

  // 超长耗时题在保底档略降优先级，兼顾总耗时明显减负
  const minutes = q.estimated_minutes || 5;
  if (minutes > 8) {
    score -= Math.min(6, (minutes - 8) * 0.5);
  }

  return score;
}

/** 计算保底档目标题量：严格锚定在标准档的 60%~70% 区间（小体量保证严格少于标准档且至少 1 题） */
function resolveMinimumTierTargetCount(total: number, naturalCoreCount: number): number {
  if (total <= 1) return total;
  if (total === 2) return 1;

  const lower = Math.max(1, Math.ceil(total * 0.6));
  const upper = Math.min(total - 1, Math.floor(total * 0.7));

  if (lower <= upper) {
    // 若自然高频/基础题数量恰好落在 60%~70% 区间，直接采用；否则收敛到约 65% 目标值
    if (naturalCoreCount >= lower && naturalCoreCount <= upper) {
      return naturalCoreCount;
    }
    const target = Math.round(total * 0.65);
    return Math.min(upper, Math.max(lower, target));
  }

  // 极小整数（如 N=4 时 60%=2.4、70%=2.8 无整数解）：取最接近 65% 且严格小于全量的整数
  return Math.max(1, Math.min(total - 1, Math.round(total * 0.65)));
}

export interface CustomTierResult<T extends ScheduledQuestionEntry> {
  items: T[];
  truncatedCount: number;
  supplementedCount: number;
}

/** 解析当前课程是否开启「已学进度门控」并返回允许的章节集合（未开启返回 null = 全章节开放） */
export function resolveAllowedChapterSet(
  prefs?: Pick<CourseStudyPrefs, 'progress_gate_enabled' | 'learned_chapters'> | null,
): Set<number> | null {
  if (!prefs || !prefs.progress_gate_enabled) return null;
  return new Set(prefs.learned_chapters);
}

/** 按已学章节集合过滤题目列表（allowedChapters === null 时原样返回） */
export function filterQuestionsByLearnedChapters<T extends { chapter_no: number }>(
  questions: T[],
  allowedChapters: Set<number> | null | undefined,
): T[] {
  if (!allowedChapters) return questions;
  return questions.filter((q) => allowedChapters.has(q.chapter_no));
}

/** 按已学章节集合过滤排班条目列表（allowedChapters === null 时原样返回） */
export function filterEntriesByLearnedChapters<T extends { question: QuestionRecord }>(
  entries: T[],
  allowedChapters: Set<number> | null | undefined,
): T[] {
  if (!allowedChapters) return entries;
  return entries.filter((entry) => allowedChapters.has(entry.question.chapter_no));
}

/**
 * 两轮优先级精选通用内核：
 * 第一轮按知识点选出最高分代表题，第二轮按综合优先级补齐至 targetCount，并严格维持原题先后顺序。
 */
export function selectTopPriorityEntries<
  T extends { question: QuestionRecord; sectionTag?: SectionTag },
>(items: T[], targetCount: number): T[] {
  if (targetCount >= items.length) return items;
  if (targetCount <= 0) return [];

  const ranked = items.map((entry, originalIdx) => ({
    entry,
    originalIdx,
    score: computeMinimumTierScore(entry),
    kpKey: `${entry.question.chapter_no}::${entry.question.knowledge_point || entry.question.id}`,
  }));

  const sortByScoreDesc = (a: (typeof ranked)[number], b: (typeof ranked)[number]) =>
    b.score !== a.score ? b.score - a.score : a.originalIdx - b.originalIdx;

  // 第一轮：按知识点分组，每个知识点选出优先级最高的 1 道代表题，避免某考点被整体清空
  const bestByKp = new Map<string, (typeof ranked)[number]>();
  for (const item of ranked) {
    const existing = bestByKp.get(item.kpKey);
    if (!existing || sortByScoreDesc(item, existing) < 0) {
      bestByKp.set(item.kpKey, item);
    }
  }

  const pickedIdxSet = new Set<number>();
  const kpLeaders = [...bestByKp.values()].sort(sortByScoreDesc);
  for (const leader of kpLeaders) {
    if (pickedIdxSet.size >= targetCount) break;
    pickedIdxSet.add(leader.originalIdx);
  }

  // 第二轮：从剩余题目中按综合优先级补齐至目标题量
  if (pickedIdxSet.size < targetCount) {
    const rest = ranked.filter((r) => !pickedIdxSet.has(r.originalIdx)).sort(sortByScoreDesc);
    for (const item of rest) {
      if (pickedIdxSet.size >= targetCount) break;
      pickedIdxSet.add(item.originalIdx);
    }
  }

  // 严格保持原套卷先后顺序返回
  return items.filter((_, idx) => pickedIdxSet.has(idx));
}

/**
 * 电量档位过滤：
 * - standard / custom：先返回原数组（custom 档由 applyCustomQuestionCount 负责截断或补题）
 * - minimum（保底档）：将体量控制在标准档的 60%~70%，优先保证每个考点至少保留 1 道最高价值核心题，
 *   再按「错题重做 > 高考频 > 基础/中档性价比 > 耗时」补齐至目标题量，并严格维持原题顺序。
 */
export function filterItemsByEnergyTier<
  T extends { question: QuestionRecord; sectionTag?: SectionTag },
>(items: T[], tier: EnergyTier): T[] {
  if (tier !== 'minimum' || items.length <= 1) return items;

  const naturalCoreCount = items.filter(
    ({ question }) => (question.frequency || 0) >= 4 || question.difficulty === 1,
  ).length;
  const targetCount = resolveMinimumTierTargetCount(items.length, naturalCoreCount);
  return selectTopPriorityEntries(items, targetCount);
}

/**
 * 自定义题量档位引擎：
 * - targetCount <= baseItems.length：复用核心优先级算法截断至目标题量；
 * - targetCount > baseItems.length：保留全部原定题目，再从已学题库中按「未作答/错题 > 当前相关章节 > 高考频 > 性价比」补齐。
 */
export function applyCustomQuestionCount<T extends ScheduledQuestionEntry>(params: {
  baseItems: T[];
  targetCount: number;
  courseQuestions: QuestionRecord[];
  latestMap: Map<string, AttemptRecord>;
  allowedChapters?: Set<number> | null;
  preferredChapters?: Set<number>;
}): CustomTierResult<T> {
  const {
    baseItems,
    targetCount,
    courseQuestions,
    latestMap,
    allowedChapters,
    preferredChapters,
  } = params;
  const desired = Math.max(1, Math.min(60, Math.round(targetCount || 1)));

  if (desired <= baseItems.length) {
    const picked = selectTopPriorityEntries(baseItems, desired);
    return {
      items: picked,
      truncatedCount: Math.max(0, baseItems.length - picked.length),
      supplementedCount: 0,
    };
  }

  const existingIds = new Set(baseItems.map((item) => item.question.id));
  const need = desired - baseItems.length;

  const candidates = courseQuestions
    .filter((q) => {
      if (existingIds.has(q.id)) return false;
      if (allowedChapters && !allowedChapters.has(q.chapter_no)) return false;
      return true;
    })
    .map((q) => {
      const latest = latestMap.get(q.id);
      let score = !latest ? 50 : latest.result !== 'correct' ? 30 : 0;
      if (preferredChapters?.has(q.chapter_no)) {
        score += 25;
      }
      score += (q.frequency || 2) * 8;
      if (q.difficulty === 1) score += 12;
      else if (q.difficulty === 2) score += 8;
      else if (q.difficulty === 3) score += 4;
      return { q, score };
    })
    .sort((a, b) =>
      b.score !== a.score
        ? b.score - a.score
        : a.q.chapter_no !== b.q.chapter_no
          ? a.q.chapter_no - b.q.chapter_no
          : a.q.id.localeCompare(b.q.id),
    )
    .slice(0, need);

  const extraEntries = candidates.map(
    ({ q }) =>
      ({
        question: q,
        sectionTag: 'main',
        extraNote: '自定义补题',
        originBucket: 'plan_default',
      }) as T,
  );

  return {
    items: [...baseItems, ...extraEntries],
    truncatedCount: 0,
    supplementedCount: extraEntries.length,
  };
}

/** 根据题目列表累加预估耗时（分钟） */
export function estimateItemsMinutes(
  items: Array<{ question: QuestionRecord }>,
  standardFallbackMinutes?: number,
  isStandardFull = false,
): number {
  if (isStandardFull && typeof standardFallbackMinutes === 'number' && standardFallbackMinutes > 0) {
    return standardFallbackMinutes;
  }
  if (items.length === 0) return 0;
  const total = items.reduce((acc, it) => acc + (it.question.estimated_minutes || 5), 0);
  return Math.max(5, Math.round(total));
}

/** 查找某个任务顺延时的默认周末目标计划（优先同周 weekend_review，其次后续最近周末卷） */
export function resolveTargetWeekendPlanId(
  activePlan: StudyPlanRecord,
  coursePlans: StudyPlanRecord[],
): string {
  const sameWeekWeekend = coursePlans.find(
    (p) => p.week_no === activePlan.week_no && p.plan_type === 'weekend_review',
  );
  if (sameWeekWeekend) return sameWeekWeekend.id;

  const laterWeekend = [...coursePlans]
    .filter((p) => p.week_no > activePlan.week_no && p.plan_type === 'weekend_review')
    .sort((a, b) => a.week_no - b.week_no)[0];
  if (laterWeekend) return laterWeekend.id;

  return 'EXAM_POOL';
}

/** 将未作答的顺延题均匀分摊到下一周各天平日计划；若已无下周计划则返回 null */
export function buildNextWeekSpreadUpdates(params: {
  currentPlan: StudyPlanRecord;
  coursePlans: StudyPlanRecord[];
  questionIds: string[];
}): {
  nextWeekNo: number;
  updates: Array<{ questionId: string; targetDay: string }>;
  targetLabels: string[];
} | null {
  const uniqueIds = [...new Set(params.questionIds)].filter(Boolean);
  if (uniqueIds.length === 0) return null;

  const futureWeekdays = [...params.coursePlans]
    .filter((p) => p.week_no > params.currentPlan.week_no && p.plan_type === 'weekday_drill')
    .sort((a, b) =>
      a.week_no !== b.week_no
        ? a.week_no - b.week_no
        : (SLOT_ORDER[a.day_slot] ?? 9) - (SLOT_ORDER[b.day_slot] ?? 9),
    );

  if (futureWeekdays.length === 0) return null;

  const nextWeekNo = futureWeekdays[0].week_no;
  const targetDays = futureWeekdays.filter((p) => p.week_no === nextWeekNo);

  const updates = uniqueIds.map((qid, idx) => ({
    questionId: qid,
    targetDay: targetDays[idx % targetDays.length].id,
  }));

  return {
    nextWeekNo,
    updates,
    targetLabels: targetDays.map((d) => d.day_label || d.day_slot),
  };
}

/**
 * 周末查漏补缺聚合引擎：
 * 自动合并展示「本周错题/卡顿题」+「本周顺延过来的未做题」+ 周末原定盲测/补强题（按 question.id 去重）
 */
export function buildWeekendMergedList(params: {
  weekendPlan: StudyPlanRecord;
  coursePlans: StudyPlanRecord[];
  baseItems: PlanItem[];
  allQuestions: QuestionRecord[];
  attemptsDesc: AttemptRecord[];
  deferredTasks: DeferredTaskRecord[];
  allowedChapters?: Set<number> | null;
}): ScheduledQuestionEntry[] {
  const {
    weekendPlan,
    coursePlans,
    baseItems,
    allQuestions,
    attemptsDesc,
    deferredTasks,
    allowedChapters,
  } = params;
  const qMap = new Map(allQuestions.map((q) => [q.id, q]));

  const weekdayPlanIds = new Set(
    coursePlans
      .filter((p) => p.week_no === weekendPlan.week_no && p.plan_type === 'weekday_drill')
      .map((p) => p.id),
  );

  // 计算每道题的最新作答，以及是否本周周中发生过错题/卡顿
  const latestMap = new Map<string, AttemptRecord>();
  const weekMistakeWeight = new Map<string, number>();

  for (const att of attemptsDesc) {
    if (!latestMap.has(att.question_id)) {
      latestMap.set(att.question_id, att);
    }
    if (att.plan_id && weekdayPlanIds.has(att.plan_id)) {
      const w = WEAK_WEIGHT[att.result];
      if (w && !weekMistakeWeight.has(att.question_id)) {
        // 若最新作答已连续掌握则不强行塞入本周错题区；否则纳入本周错题/卡顿题
        const latest = latestMap.get(att.question_id);
        if (latest && latest.result !== 'correct') {
          weekMistakeWeight.set(att.question_id, w);
        }
      }
    }
  }

  const seen = new Set<string>();
  const result: ScheduledQuestionEntry[] = [];

  // 1. 本周周中错题/卡顿题 + baseItems 中的 mistake_redo
  const sortedWeekMistakeIds = [...weekMistakeWeight.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([qid]) => qid);

  for (const qid of sortedWeekMistakeIds) {
    const q = qMap.get(qid);
    if (!q || seen.has(qid)) continue;
    seen.add(qid);
    result.push({
      question: q,
      sectionTag: 'mistake_redo',
      originBucket: 'week_mistake',
    });
  }

  for (const it of baseItems) {
    if (it.section_tag !== 'mistake_redo') continue;
    const q = qMap.get(it.question_id);
    if (!q || seen.has(it.question_id)) continue;
    seen.add(it.question_id);
    result.push({
      question: q,
      sectionTag: 'mistake_redo',
      originBucket: 'week_mistake',
    });
  }

  // 2. 顺延至当前周末计划的题目
  const activeDeferred = deferredTasks.filter(
    (d) => !d.deleted_at && d.target_day === weekendPlan.id,
  );
  for (const dt of activeDeferred) {
    const q = qMap.get(dt.question_id);
    if (!q || seen.has(dt.question_id)) continue;
    seen.add(dt.question_id);
    result.push({
      question: q,
      sectionTag: 'main',
      isDeferred: true,
      deferredFromDay: dt.from_day,
      extraNote: `顺延自 ${dt.from_day}`,
      originBucket: 'deferred_in',
    });
  }

  // 3. 周末原定其它题单（variant / blind_mix / main）
  for (const it of baseItems) {
    const q = qMap.get(it.question_id);
    if (!q || seen.has(it.question_id)) continue;
    seen.add(it.question_id);
    result.push({
      question: q,
      sectionTag: it.section_tag,
      originBucket: 'plan_default',
    });
  }

  return filterEntriesByLearnedChapters(result, allowedChapters);
}

/** 平日计划：在原题单基础上附加被分摊到本天（target_day === activePlan.id）的顺延题 */
export function mergeWeekdayWithDeferred(params: {
  activePlan: StudyPlanRecord;
  baseItems: PlanItem[];
  allQuestions: QuestionRecord[];
  deferredTasks: DeferredTaskRecord[];
  allowedChapters?: Set<number> | null;
}): ScheduledQuestionEntry[] {
  const { activePlan, baseItems, allQuestions, deferredTasks, allowedChapters } = params;
  const qMap = new Map(allQuestions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  const result: ScheduledQuestionEntry[] = [];

  for (const it of baseItems) {
    const q = qMap.get(it.question_id);
    if (!q || seen.has(it.question_id)) continue;
    seen.add(it.question_id);
    result.push({
      question: q,
      sectionTag: it.section_tag,
      originBucket: 'plan_default',
    });
  }

  const incoming = deferredTasks.filter(
    (d) => !d.deleted_at && d.target_day === activePlan.id,
  );
  for (const dt of incoming) {
    const q = qMap.get(dt.question_id);
    if (!q || seen.has(dt.question_id)) continue;
    seen.add(dt.question_id);
    result.push({
      question: q,
      sectionTag: 'main',
      isDeferred: true,
      deferredFromDay: dt.from_day,
      extraNote: `顺延分摊自 ${dt.from_day}`,
      originBucket: 'deferred_in',
    });
  }

  return filterEntriesByLearnedChapters(result, allowedChapters);
}

function parseDaysRemainingFromWindow(params: {
  examDate?: string | null;
  examWindow?: string;
  plans: StudyPlanRecord[];
  scheduleProfile?: ScheduleProfile | null;
  currentWeekHint?: number;
  today: Date;
}): number {
  const { examDate, examWindow = '', plans, scheduleProfile, currentWeekHint, today } = params;

  // 0. 优先使用用户自定义的 examDate（YYYY-MM-DD），与 computeExamCountdown 保持同一口径
  if (examDate && examDate.trim()) {
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const countdown = computeExamCountdown(examDate, todayStr);
    if (countdown.status !== 'unset' && countdown.daysLeft !== null) {
      return Math.max(1, countdown.daysLeft);
    }
  }

  // 1. 其次识别 course.exam_window 中的显式 YYYY-MM-DD 日期
  const isoMatch = examWindow.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const target = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = Math.ceil((target.getTime() - todayStart.getTime()) / 86400000);
    return Math.max(1, diff);
  }

  // 2. 识别 M月D日 格式
  const cnDateMatch = examWindow.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
  if (cnDateMatch) {
    const month = Number(cnDateMatch[1]);
    const day = Number(cnDateMatch[2]);
    const year = month < today.getMonth() + 1 ? today.getFullYear() + 1 : today.getFullYear();
    const target = new Date(year, month - 1, day);
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = Math.ceil((target.getTime() - todayStart.getTime()) / 86400000);
    return Math.max(1, diff);
  }

  // 3. 从周数范围（如 "第17~18周"）或课程计划最大周次推算剩余天数
  const weekNums = [...examWindow.matchAll(/\d+/g)].map((m) => Number(m[0])).filter((n) => n >= 1 && n <= 30);
  const maxPlanWeek = plans.reduce((acc, p) => Math.max(acc, p.week_no), 0);
  const fallbackEndWeek = Math.max(maxPlanWeek + 1, (scheduleProfile?.end_week ?? 16) + 2);
  const targetExamWeek = weekNums.length > 0 ? Math.max(...weekNums) : fallbackEndWeek;

  const baseWeek = Math.max(
    1,
    currentWeekHint ?? scheduleProfile?.current_week ?? (plans[0]?.week_no || 11),
  );
  const remainingWeeks = Math.max(1, targetExamWeek - baseWeek);
  const isoWeekday = today.getDay() === 0 ? 7 : today.getDay();
  return Math.max(1, remainingWeeks * 7 - isoWeekday + 1);
}

/** 计算当前学科动态剩余压力指标（距考试剩 X 天 · 本科剩余未做 Y 题 · 当前日均 Z 题） */
export function computeCoursePressureStats(params: {
  course?: InstalledCourseRecord | null;
  examDate?: string | null;
  questions: QuestionRecord[];
  plans: StudyPlanRecord[];
  latestMap: Map<string, AttemptRecord>;
  deferredTasks: DeferredTaskRecord[];
  scheduleProfile?: ScheduleProfile | null;
  currentWeekHint?: number;
  today?: Date;
}): CoursePressureStats {
  const {
    course,
    examDate,
    questions,
    plans,
    latestMap,
    deferredTasks,
    scheduleProfile,
    currentWeekHint,
    today = new Date(),
  } = params;

  let unattemptedCount = 0;
  for (const q of questions) {
    if (!latestMap.has(q.id)) unattemptedCount++;
  }

  const pendingDeferredIds = new Set<string>();
  for (const dt of deferredTasks) {
    if (!dt.deleted_at && !latestMap.has(dt.question_id)) {
      pendingDeferredIds.add(dt.question_id);
    }
  }

  const daysRemaining = parseDaysRemainingFromWindow({
    examDate,
    examWindow: course?.exam_window,
    plans,
    scheduleProfile,
    currentWeekHint,
    today,
  });

  const dailyAverage =
    unattemptedCount === 0
      ? 0
      : Number((unattemptedCount / daysRemaining).toFixed(1));

  return {
    daysRemaining,
    unattemptedCount,
    deferredPendingCount: pendingDeferredIds.size,
    dailyAverage,
  };
}

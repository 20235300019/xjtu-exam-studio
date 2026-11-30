import type { AttemptRecord, PlanItem, QuestionRecord, StudyPlanRecord } from '@/types';

export interface WeekendRefreshOutput {
  items: PlanItem[];
  notes: string;
  mistakeRedoCount: number;
  variantCount: number;
  blindMixCount: number;
  weakKnowledgePoints: string[];
}

const RESULT_WEIGHT: Record<string, number> = {
  wrong: 3.0,
  partial: 1.8,
  careless: 1.0,
};

/**
 * 周末查漏补缺卷智能刷新算法（纯函数版）
 * 1. 收集本周周中错题（若本周暂无错题，则拉取本学科最近未攻克错题，最多 6 题）→ mistake_redo
 * 2. 针对薄弱考点挑选未做过的同考点补强题（最多 4 题）→ variant
 * 3. 保留周末卷原有的 blind_mix 混合盲测题
 */
export function computeWeekendRefresh(params: {
  weekendPlan: StudyPlanRecord;
  weekdayPlanIds: Set<string>;
  allQuestions: QuestionRecord[];
  attemptsDesc: AttemptRecord[];
}): WeekendRefreshOutput {
  const { weekendPlan, weekdayPlanIds, allQuestions, attemptsDesc } = params;
  const qMap = new Map(allQuestions.map((q) => [q.id, q]));

  // 1. 查找本周周中的错误/卡顿/粗心记录
  const weekWeak: Array<{ qid: string; kp: string; weight: number }> = [];
  const seenWeekQ = new Set<string>();
  for (const att of attemptsDesc) {
    if (!att.plan_id || !weekdayPlanIds.has(att.plan_id)) continue;
    const w = RESULT_WEIGHT[att.result];
    if (!w || seenWeekQ.has(att.question_id)) continue;
    const q = qMap.get(att.question_id);
    if (!q) continue;
    seenWeekQ.add(att.question_id);
    weekWeak.push({ qid: att.question_id, kp: q.knowledge_point, weight: w });
  }
  weekWeak.sort((a, b) => b.weight - a.weight);

  // 若本周尚无错题，兜底拉取本学科最新状态非 correct 的未攻克错题
  let redoList = weekWeak;
  if (redoList.length === 0) {
    const latestByQ = new Map<string, AttemptRecord>();
    for (const att of attemptsDesc) {
      if (!latestByQ.has(att.question_id)) latestByQ.set(att.question_id, att);
    }
    const fallback: Array<{ qid: string; kp: string; weight: number }> = [];
    for (const [qid, att] of latestByQ.entries()) {
      const w = RESULT_WEIGHT[att.result];
      if (!w) continue;
      const q = qMap.get(qid);
      if (!q) continue;
      fallback.push({ qid, kp: q.knowledge_point, weight: w });
    }
    fallback.sort((a, b) => b.weight - a.weight);
    redoList = fallback.slice(0, 6);
  }

  const redoIds = redoList.map((x) => x.qid);
  const redoSet = new Set(redoIds);

  const kpWeightMap = new Map<string, number>();
  for (const item of redoList) {
    kpWeightMap.set(item.kp, (kpWeightMap.get(item.kp) ?? 0) + item.weight);
  }
  const weakKps = [...kpWeightMap.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  const weakKpSet = new Set(weakKps);

  // 2. 挑选同考点未做过的新题作为变式补强
  const attemptedSet = new Set(attemptsDesc.map((a) => a.question_id));
  const existingPlanQSet = new Set(weekendPlan.items.map((it) => it.question_id));

  const variantIds = allQuestions
    .filter(
      (q) =>
        weakKpSet.has(q.knowledge_point) &&
        !attemptedSet.has(q.id) &&
        !existingPlanQSet.has(q.id) &&
        !redoSet.has(q.id),
    )
    .sort((a, b) => {
      if ((b.frequency || 1) !== (a.frequency || 1)) return (b.frequency || 1) - (a.frequency || 1);
      return (a.difficulty || 2) - (b.difficulty || 2);
    })
    .slice(0, 4)
    .map((q) => q.id);

  const variantSet = new Set(variantIds);

  // 3. 保留原有 blind_mix 盲测区
  const blindIds = weekendPlan.items
    .filter((it) => it.section_tag === 'blind_mix')
    .map((it) => it.question_id)
    .filter((id) => !redoSet.has(id) && !variantSet.has(id));

  const items: PlanItem[] = [
    ...redoIds.map((id) => ({ question_id: id, section_tag: 'mistake_redo' as const })),
    ...variantIds.map((id) => ({ question_id: id, section_tag: 'variant' as const })),
    ...blindIds.map((id) => ({ question_id: id, section_tag: 'blind_mix' as const })),
  ];

  const notes =
    redoIds.length > 0
      ? `已根据第${weekendPlan.week_no}周作答情况智能更新：收录 ${redoIds.length} 道错题重做 + ${variantIds.length} 道同型补强 + ${blindIds.length} 道隐藏考点盲测（重点关注：${weakKps.slice(0, 4).join('、')}）。`
      : weekendPlan.notes;

  return {
    items,
    notes,
    mistakeRedoCount: redoIds.length,
    variantCount: variantIds.length,
    blindMixCount: blindIds.length,
    weakKnowledgePoints: weakKps,
  };
}

import type { AttemptRecord, AttemptResult, QuestionRecord } from '@/types';

export type MistakeSeverity = 'none' | 'high' | 'medium' | 'consolidating' | 'low' | 'mastered';

export interface SeverityResult {
  severity: MistakeSeverity;
  weight: number;
  needs_correct: number;
  label: string;
}

/**
 * 差异化错题严重度与攻克门槛（与原系统 100% 对齐）
 * - 不会 (3.0)：高危，需连续做对 2 次才彻底攻克
 * - 卡顿/半对 (1.8)：中危，需对 1 次
 * - 巩固中 (1.2)：曾不会但最近仅连对 1 次，再对 1 次彻底攻克
 * - 计算粗心 (1.0)：轻度，需对 1 次
 */
export function computeMistakeSeverity(historyDesc: Pick<AttemptRecord, 'result'>[]): SeverityResult {
  if (!historyDesc || historyDesc.length === 0) {
    return { severity: 'none', weight: 0, needs_correct: 0, label: '未作答' };
  }
  const latest = historyDesc[0].result;
  if (latest === 'wrong') {
    return { severity: 'high', weight: 3.0, needs_correct: 2, label: '高危 · 思路不会' };
  }
  if (latest === 'partial') {
    return { severity: 'medium', weight: 1.8, needs_correct: 1, label: '中危 · 卡顿半对' };
  }
  if (latest === 'careless') {
    return { severity: 'low', weight: 1.0, needs_correct: 1, label: '轻度 · 计算粗心' };
  }
  const everWrong = historyDesc.some((h) => h.result === 'wrong');
  let consecutiveCorrect = 0;
  for (const h of historyDesc) {
    if (h.result === 'correct') consecutiveCorrect++;
    else break;
  }
  if (everWrong && consecutiveCorrect < 2) {
    return {
      severity: 'consolidating',
      weight: 1.2,
      needs_correct: 1,
      label: '巩固中（再对 1 次彻底攻克）',
    };
  }
  return { severity: 'mastered', weight: 0, needs_correct: 0, label: '已彻底攻克' };
}

export interface WeakKnowledgePointStat {
  knowledge_point: string;
  chapter_no: number;
  total: number;
  wrong_count: number;
  partial_count: number;
  careless_count: number;
  correct_count: number;
  issue_score: number;
  accuracy: number;
}

export interface TagCountItem {
  tag: string;
  count: number;
}

export interface WeakStatsSummary {
  weakKnowledgePoints: WeakKnowledgePointStat[];
  topErrorTags: TagCountItem[];
  reasonStats: Record<Exclude<AttemptResult, 'correct'>, TagCountItem[]>;
}

/** 聚合单科薄弱知识点与分类错因统计 */
export function computeWeakStats(
  questions: QuestionRecord[],
  attempts: AttemptRecord[],
): WeakStatsSummary {
  const qMap = new Map(questions.map((q) => [q.id, q]));
  const kpMap = new Map<string, Omit<WeakKnowledgePointStat, 'issue_score' | 'accuracy'>>();
  const tagMap = new Map<string, number>();
  const reasonByCat: Record<Exclude<AttemptResult, 'correct'>, Map<string, number>> = {
    wrong: new Map(),
    partial: new Map(),
    careless: new Map(),
  };

  for (const att of attempts) {
    const q = qMap.get(att.question_id);
    if (!q) continue;

    let stat = kpMap.get(q.knowledge_point);
    if (!stat) {
      stat = {
        knowledge_point: q.knowledge_point,
        chapter_no: q.chapter_no,
        total: 0,
        wrong_count: 0,
        partial_count: 0,
        careless_count: 0,
        correct_count: 0,
      };
      kpMap.set(q.knowledge_point, stat);
    }

    stat.total++;
    if (att.result === 'wrong') stat.wrong_count++;
    else if (att.result === 'partial') stat.partial_count++;
    else if (att.result === 'careless') stat.careless_count++;
    else stat.correct_count++;

    for (const tag of att.error_tags || []) {
      const clean = tag.trim();
      if (!clean) continue;
      tagMap.set(clean, (tagMap.get(clean) ?? 0) + 1);
      if (att.result !== 'correct') {
        const catMap = reasonByCat[att.result];
        catMap.set(clean, (catMap.get(clean) ?? 0) + 1);
      }
    }
  }

  const weakKnowledgePoints: WeakKnowledgePointStat[] = [...kpMap.values()]
    .map((item) => ({
      ...item,
      issue_score: Number(
        (item.wrong_count * 3.0 + item.partial_count * 1.8 + item.careless_count * 1.0).toFixed(1),
      ),
      accuracy: item.total > 0 ? Math.round((item.correct_count / item.total) * 100) : 0,
    }))
    .filter((item) => item.issue_score > 0)
    .sort((a, b) => b.issue_score - a.issue_score);

  const sortMap = (m: Map<string, number>): TagCountItem[] =>
    [...m.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

  return {
    weakKnowledgePoints,
    topErrorTags: sortMap(tagMap),
    reasonStats: {
      wrong: sortMap(reasonByCat.wrong),
      partial: sortMap(reasonByCat.partial),
      careless: sortMap(reasonByCat.careless),
    },
  };
}

/** 按 question_id 聚合每道题的最近一次作答 */
export function buildLatestAttemptMap(attemptsDesc: AttemptRecord[]): Map<string, AttemptRecord> {
  const map = new Map<string, AttemptRecord>();
  for (const att of attemptsDesc) {
    if (!map.has(att.question_id)) {
      map.set(att.question_id, att);
    }
  }
  return map;
}

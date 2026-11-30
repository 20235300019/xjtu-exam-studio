import type { AttemptRecord, QuestionRecord } from '@/types';

export interface SimilarQuestionMatch {
  question: QuestionRecord;
  match_reason: string;
  score: number;
}

/**
 * 同考点/同章类似题打分匹配引擎（看解析后二次检验是否真懂）
 * 优先顺序：同考点未做新题 > 同考点历史错题 > 同章同题型新题 > 同章拓展
 */
export function findSimilarQuestions(
  baseQuestion: QuestionRecord,
  allCourseQuestions: QuestionRecord[],
  latestAttemptMap: Map<string, AttemptRecord>,
  limit = 4,
): SimilarQuestionMatch[] {
  const candidates = allCourseQuestions.filter(
    (q) =>
      q.id !== baseQuestion.id &&
      (q.knowledge_point === baseQuestion.knowledge_point ||
        q.chapter_no === baseQuestion.chapter_no),
  );

  const scored: SimilarQuestionMatch[] = candidates.map((q) => {
    const att = latestAttemptMap.get(q.id) ?? null;
    const sameKp = q.knowledge_point === baseQuestion.knowledge_point;
    const sameType = q.q_type === baseQuestion.q_type;
    const diffGap = Math.abs((q.difficulty || 2) - (baseQuestion.difficulty || 2));

    let score = 0;
    let matchReason = '同章拓展检验';

    if (sameKp) {
      score += 100;
      matchReason = att ? '同考点 · 二刷检验' : '同考点 · 未做新题';
    } else if (sameType) {
      score += 40;
      matchReason = att ? '同章同题型 · 复习' : '同章同题型 · 新题';
    } else {
      score += 15;
    }

    if (!att) score += 35;
    else if (att.result !== 'correct') score += 20;

    if (sameType) score += 12;
    score -= diffGap * 5;
    score += (q.frequency || 1) * 2;

    return { question: q, match_reason: matchReason, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, Math.min(8, limit)));
}

import { compareChapterNo } from './chapter-order';
import type { AttemptRecord, QuestionRecord, QuestionType } from '@/types';

export const QUESTION_TYPE_ORDER: Record<QuestionType, number> = {
  tf: 1,
  choice: 2,
  multi_choice: 3,
  fill: 4,
  calc: 5,
  proof: 6,
};

export interface PaperBuildCriteria {
  chapters?: number[];
  allowedChapters?: number[] | null;
  chapterOrder?: number[] | null;
  difficulties?: number[];
  types?: QuestionType[];
  examType?: string;
  minFreq?: number;
  onlyUnattempted?: boolean;
  onlyFavorite?: boolean;
  onlyMistake?: boolean;
  count: number;
}

export interface PaperBuildResult {
  matchedTotal: number;
  questions: QuestionRecord[];
}

/**
 * 自由组卷核心引擎：优先未做过 + 高考频，按章节轮转均衡抽题，最终按 判→单→多→填→计→证 排布
 */
export function generateCustomPaper(
  allCourseQuestions: QuestionRecord[],
  latestAttemptMap: Map<string, AttemptRecord>,
  favoriteIds: Set<string>,
  criteria: PaperBuildCriteria,
  randomFn: () => number = Math.random,
): PaperBuildResult {
  let pool = allCourseQuestions.filter((q) => {
    if (
      criteria.allowedChapters !== undefined &&
      criteria.allowedChapters !== null &&
      !criteria.allowedChapters.includes(q.chapter_no)
    ) {
      return false;
    }
    if (criteria.chapters?.length && !criteria.chapters.includes(q.chapter_no)) return false;
    if (criteria.difficulties?.length && !criteria.difficulties.includes(q.difficulty)) return false;
    if (criteria.types?.length && !criteria.types.includes(q.q_type)) return false;
    if (criteria.examType && criteria.examType !== 'all' && q.exam_type !== criteria.examType) {
      return false;
    }
    if (criteria.minFreq && criteria.minFreq > 0 && (q.frequency || 1) < criteria.minFreq) {
      return false;
    }
    if (criteria.onlyFavorite && !favoriteIds.has(q.id)) return false;

    const latest = latestAttemptMap.get(q.id);
    if (criteria.onlyUnattempted && latest) return false;
    if (criteria.onlyMistake && (!latest || latest.result === 'correct')) return false;
    return true;
  });

  const matchedTotal = pool.length;
  const targetCount = Math.min(60, Math.max(1, criteria.count || 12));

  const scoredPool = pool
    .map((q) => {
      const latest = latestAttemptMap.get(q.id);
      const priority = !latest ? 50 : latest.result !== 'correct' ? 30 : 0;
      const rank = priority + (q.frequency || 1) * 4 + randomFn() * 8;
      return { q, rank };
    })
    .sort((a, b) => b.rank - a.rank);

  // 按章节分桶轮转抽取，保证各章覆盖均衡
  const byChap = new Map<number, QuestionRecord[]>();
  for (const item of scoredPool) {
    const list = byChap.get(item.q.chapter_no) ?? [];
    list.push(item.q);
    byChap.set(item.q.chapter_no, list);
  }

  const chapKeys = [...byChap.keys()].sort((a, b) =>
    compareChapterNo(a, b, criteria.chapterOrder),
  );
  const selected: QuestionRecord[] = [];
  let round = 0;

  while (selected.length < targetCount && chapKeys.length > 0) {
    let added = false;
    for (const ck of chapKeys) {
      const arr = byChap.get(ck);
      if (arr && arr[round]) {
        selected.push(arr[round]);
        added = true;
        if (selected.length >= targetCount) break;
      }
    }
    if (!added) break;
    round++;
  }

  selected.sort((a, b) => {
    const ta = QUESTION_TYPE_ORDER[a.q_type] ?? 9;
    const tb = QUESTION_TYPE_ORDER[b.q_type] ?? 9;
    if (ta !== tb) return ta - tb;
    if (a.chapter_no !== b.chapter_no) {
      return compareChapterNo(a.chapter_no, b.chapter_no, criteria.chapterOrder);
    }
    return (a.difficulty || 2) - (b.difficulty || 2);
  });

  return { matchedTotal, questions: selected };
}

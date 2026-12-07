import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  computeMistakeSeverity,
  isCustomChapterOrderActive,
  resolveAllowedChapterSet,
  sortChaptersByOrder,
} from '@/core';
import { db, getCourseStudyPrefs, loadV2Preferences } from '@/storage';
import {
  DEFAULT_V2_USER_PREFERENCES,
  type AttemptRecord,
  type ChapterRecord,
  type CourseStudyPrefs,
  type FavoriteRecord,
  type InstalledCourseRecord,
  type QuestionRecord,
  type V2UserPreferences,
} from '@/types';

export interface CourseMasteryStats {
  totalCount: number;
  doneCount: number;
  masteredCount: number;
  mistakeCount: number;
  finalTotal: number;
  finalDone: number;
  coveragePct: number;
}

export interface MistakeEntry {
  question: QuestionRecord;
  history: AttemptRecord[];
  severity: ReturnType<typeof computeMistakeSeverity>;
}

export interface UseCourseDataOptions {
  /** 是否计算按严重程度排序的错题列表（MistakesPage 开启） */
  includeMistakes?: boolean;
  /** 外部已查询到 course 时可传入以避免重复查询 */
  courseOverride?: InstalledCourseRecord | null;
}

export interface UseCourseDataResult {
  course: InstalledCourseRecord | undefined;
  chapters: ChapterRecord[];
  orderedChapters: ChapterRecord[];
  hasCustomOrder: boolean;
  questions: QuestionRecord[];
  questionMap: Map<string, QuestionRecord>;
  attemptsDesc: AttemptRecord[];
  latestMap: Map<string, AttemptRecord>;
  favorites: FavoriteRecord[];
  favSet: Set<string>;
  v2Preferences: V2UserPreferences;
  coursePrefs: CourseStudyPrefs;
  allowedChapterSet: Set<number> | null;
  stats: CourseMasteryStats;
  mistakes: MistakeEntry[];
}

/** 从按时间倒序的作答记录中提取每道题的最新作答映射 */
export function buildLatestAttemptMap(
  attemptsDesc: AttemptRecord[],
): Map<string, AttemptRecord> {
  const map = new Map<string, AttemptRecord>();
  for (const att of attemptsDesc) {
    if (!map.has(att.question_id)) {
      map.set(att.question_id, att);
    }
  }
  return map;
}

/** 聚合单科题库覆盖率、掌握数、错题数与期末题完成度 */
export function computeCourseMasteryStats(
  questions: QuestionRecord[],
  latestMap: Map<string, AttemptRecord>,
): CourseMasteryStats {
  let doneCount = 0;
  let masteredCount = 0;
  let mistakeCount = 0;
  let finalTotal = 0;
  let finalDone = 0;

  for (const q of questions) {
    const att = latestMap.get(q.id);
    if (q.exam_type === 'final') {
      finalTotal++;
      if (att) finalDone++;
    }
    if (att) {
      doneCount++;
      if (att.result === 'correct') masteredCount++;
      else mistakeCount++;
    }
  }

  return {
    totalCount: questions.length,
    doneCount,
    masteredCount,
    mistakeCount,
    finalTotal,
    finalDone,
    coveragePct: questions.length > 0 ? Math.round((doneCount / questions.length) * 100) : 0,
  };
}

/** 构建按错题严重度与历史作答次数排序的错题列表 */
export function buildMistakeEntries(
  questions: QuestionRecord[],
  attemptsDesc: AttemptRecord[],
  questionMap?: Map<string, QuestionRecord>,
): MistakeEntry[] {
  const qMap = questionMap ?? new Map(questions.map((q) => [q.id, q]));
  const historyMap = new Map<string, AttemptRecord[]>();

  for (const att of attemptsDesc) {
    const list = historyMap.get(att.question_id) ?? [];
    list.push(att);
    historyMap.set(att.question_id, list);
  }

  return [...historyMap.entries()]
    .filter(([, hist]) => hist.some((h) => h.result !== 'correct'))
    .map(([qid, hist]) => {
      const q = qMap.get(qid);
      if (!q) return null;
      const severity = computeMistakeSeverity(hist);
      return { question: q, history: hist, severity };
    })
    .filter((x): x is MistakeEntry => Boolean(x))
    .sort((a, b) => {
      if (b.severity.weight !== a.severity.weight) return b.severity.weight - a.severity.weight;
      return b.history.length - a.history.length;
    });
}

/**
 * 统一课程数据层 Hook：集中订阅单科章节、题目、作答历史、收藏与学习偏好，
 * 并通过 useMemo 缓存章节排序、最新作答映射、掌握度统计与错题权重，避免各页面重复拉库与重复聚合。
 */
export function useCourseData(
  courseId: string,
  options?: UseCourseDataOptions,
): UseCourseDataResult {
  const includeMistakes = options?.includeMistakes ?? false;
  const hasCourseOverride = options !== undefined && 'courseOverride' in options;

  const queriedCourse = useLiveQuery(
    () => (!hasCourseOverride && courseId ? db.courses.get(courseId) : undefined),
    [courseId, hasCourseOverride],
  );
  const course = hasCourseOverride ? (options.courseOverride ?? undefined) : queriedCourse;

  const chapters = useLiveQuery(
    () => (courseId ? db.chapters.where('course_id').equals(courseId).sortBy('chapter_no') : []),
    [courseId],
    [],
  );

  const questions = useLiveQuery(
    () => (courseId ? db.questions.where('course_id').equals(courseId).toArray() : []),
    [courseId],
    [],
  );

  const attemptsDesc = useLiveQuery(
    async () => {
      if (!courseId) return [];
      const list = await db.attempts.where('course_id').equals(courseId).toArray();
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [courseId],
    [],
  );

  const favorites = useLiveQuery(
    async () =>
      courseId
        ? (await db.favorites.where('course_id').equals(courseId).toArray()).filter(
            (f) => !f.deleted_at,
          )
        : [],
    [courseId],
    [],
  );

  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );

  const coursePrefs = useMemo(
    () => getCourseStudyPrefs(v2Preferences, courseId),
    [v2Preferences, courseId],
  );
  const allowedChapterSet = useMemo(
    () => resolveAllowedChapterSet(coursePrefs),
    [coursePrefs],
  );
  const orderedChapters = useMemo(
    () => sortChaptersByOrder(chapters, coursePrefs.chapter_order),
    [chapters, coursePrefs.chapter_order],
  );
  const hasCustomOrder = useMemo(
    () => isCustomChapterOrderActive(chapters, coursePrefs.chapter_order),
    [chapters, coursePrefs.chapter_order],
  );

  const favSet = useMemo(() => new Set(favorites.map((f) => f.question_id)), [favorites]);
  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const latestMap = useMemo(() => buildLatestAttemptMap(attemptsDesc), [attemptsDesc]);
  const stats = useMemo(
    () => computeCourseMasteryStats(questions, latestMap),
    [questions, latestMap],
  );
  const mistakes = useMemo(
    () => (includeMistakes ? buildMistakeEntries(questions, attemptsDesc, questionMap) : []),
    [includeMistakes, questions, attemptsDesc, questionMap],
  );

  return {
    course,
    chapters,
    orderedChapters,
    hasCustomOrder,
    questions,
    questionMap,
    attemptsDesc,
    latestMap,
    favorites,
    favSet,
    v2Preferences,
    coursePrefs,
    allowedChapterSet,
    stats,
    mistakes,
  };
}

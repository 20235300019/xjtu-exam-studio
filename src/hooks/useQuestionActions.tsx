import { lazy, Suspense, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { buildLatestAttemptMap, computeWeakStats, shouldOpenReasonModal } from '@/core';
import { ReasonCapsuleModal } from '@/components/modals/ReasonCapsuleModal';
import { SimilarQuestionsModal } from '@/components/modals/SimilarQuestionsModal';
import { db, loadAppSettings, recordAttempt, toggleFavorite } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { useBasketStore } from '@/stores/useBasketStore';
import {
  DEFAULT_APP_SETTINGS,
  type AttemptRecord,
  type AttemptResult,
  type ChapterRecord,
  type InstalledCourseRecord,
  type QuestionRecord,
} from '@/types';

const VariantGeneratorModal = lazy(() =>
  import('@/components/modals/VariantGeneratorModal').then((m) => ({
    default: m.VariantGeneratorModal,
  })),
);

const QuestionEditorModal = lazy(() =>
  import('@/components/modals/QuestionEditorModal').then((m) => ({
    default: m.QuestionEditorModal,
  })),
);

type ErrorResult = Exclude<AttemptResult, 'correct'>;

interface PendingReasonState {
  questionId: string;
  planId?: string | null;
  result: ErrorResult;
  durationSeconds?: number;
}

/**
 * 统一托管所有页面的「4 档作答入库（含错因胶囊弹窗） + 查类似题二次检验弹窗 + 收藏 + 试题篮」
 */
export function useQuestionActions(params: {
  course: InstalledCourseRecord | null | undefined;
  chapters?: ChapterRecord[];
  questions: QuestionRecord[];
  attemptsDesc: AttemptRecord[];
  favoriteIds: Set<string>;
}) {
  const { course, questions, attemptsDesc, favoriteIds } = params;
  const { showToast } = useAppStore();
  const { byCourse, toggleQuestion } = useBasketStore();

  const [pendingReason, setPendingReason] = useState<PendingReasonState | null>(null);
  const [similarBase, setSimilarBase] = useState<QuestionRecord | null>(null);
  const [variantBase, setVariantBase] = useState<QuestionRecord | null>(null);
  const [editorState, setEditorState] = useState<{
    open: boolean;
    question: QuestionRecord | null;
  }>({ open: false, question: null });
  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);

  const courseId = course?.id ?? '';
  const liveChapters = useLiveQuery(
    async () => {
      if (params.chapters) return params.chapters;
      if (!courseId) return [];
      return db.chapters.where('course_id').equals(courseId).sortBy('chapter_no');
    },
    [courseId, params.chapters],
    params.chapters ?? [],
  );
  const existingIds = useMemo(() => questions.map((q) => q.id), [questions]);

  const variantErrorTags = useMemo(() => {
    if (!variantBase) return [];
    const tagSet = new Set<string>();
    for (const att of attemptsDesc) {
      if (att.question_id !== variantBase.id || !Array.isArray(att.error_tags)) continue;
      for (const t of att.error_tags) {
        const clean = t.trim();
        if (clean) tagSet.add(clean);
      }
    }
    return Array.from(tagSet);
  }, [variantBase, attemptsDesc]);
  const latestMap = useMemo(() => buildLatestAttemptMap(attemptsDesc), [attemptsDesc]);
  const weakStats = useMemo(
    () => computeWeakStats(questions, attemptsDesc),
    [questions, attemptsDesc],
  );
  const basketSet = useMemo(() => new Set(byCourse[courseId] ?? []), [byCourse, courseId]);

  const handleRecordResult = async (
    questionId: string,
    result: AttemptResult,
    planId?: string | null,
    durationSeconds?: number,
  ): Promise<boolean> => {
    if (!courseId) return false;
    const safeDuration =
      typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds >= 0
        ? Math.round(durationSeconds)
        : undefined;

    if (
      result === 'correct' ||
      !shouldOpenReasonModal(result, appSettings.skip_careless_reason_modal)
    ) {
      await recordAttempt({
        question_id: questionId,
        course_id: courseId,
        plan_id: planId ?? null,
        result,
        duration_seconds: safeDuration,
      });
      if (result === 'correct') {
        showToast(`✓ 已掌握 ${questionId}，遗忘曲线复习间隔已拉长`, 'success');
      } else {
        showToast(`! 已记录粗心 ${questionId}（已跳过错因弹窗）`, 'success');
      }
      return true;
    }

    setPendingReason({ questionId, planId, result, durationSeconds: safeDuration });
    return false;
  };

  const handleToggleFavorite = async (questionId: string) => {
    if (!courseId) return;
    const fav = await toggleFavorite(questionId, courseId);
    showToast(fav ? `⭐ 已收藏 ${questionId}` : `已取消收藏 ${questionId}`);
  };

  const handleToggleBasket = (questionId: string) => {
    if (!courseId) return;
    const added = toggleQuestion(courseId, questionId);
    showToast(added ? `🧺 已加入试题篮 (${questionId})` : `已移出试题篮 (${questionId})`);
  };

  const modals = (
    <>
      <SimilarQuestionsModal
        baseQuestion={similarBase}
        allCourseQuestions={questions}
        latestAttemptMap={latestMap}
        favoriteIds={favoriteIds}
        basketIds={basketSet}
        onClose={() => setSimilarBase(null)}
        onRecordResult={(qid, res) => handleRecordResult(qid, res, null)}
        onToggleFavorite={handleToggleFavorite}
        onToggleBasket={handleToggleBasket}
      />

      {pendingReason && (
        <ReasonCapsuleModal
          open
          questionId={pendingReason.questionId}
          result={pendingReason.result}
          historyTags={weakStats.reasonStats[pendingReason.result].map((x) => x.tag)}
          coursePresets={course?.reason_presets}
          onClose={() => setPendingReason(null)}
          onSubmit={async ({ error_tags, feedback }) => {
            const target = pendingReason;
            setPendingReason(null);
            await recordAttempt({
              question_id: target.questionId,
              course_id: courseId,
              plan_id: target.planId ?? null,
              result: target.result,
              error_tags,
              feedback,
              duration_seconds: target.durationSeconds,
            });
            showToast(
              `已记录 ${target.questionId}${error_tags.length ? `（${error_tags.slice(0, 2).join('、')}）` : ''}`,
              'success',
            );
          }}
        />
      )}

      {variantBase && (
        <Suspense fallback={null}>
          <VariantGeneratorModal
            open
            course={course}
            baseQuestion={variantBase}
            existingIds={existingIds}
            errorTags={variantErrorTags}
            onClose={() => setVariantBase(null)}
          />
        </Suspense>
      )}

      {editorState.open && courseId && (
        <Suspense fallback={null}>
          <QuestionEditorModal
            open
            courseId={courseId}
            chapters={liveChapters}
            question={editorState.question}
            existingIds={existingIds}
            onClose={() => setEditorState({ open: false, question: null })}
          />
        </Suspense>
      )}
    </>
  );

  return {
    latestMap,
    weakStats,
    basketSet,
    hasOpenModal: Boolean(pendingReason || similarBase || variantBase || editorState.open),
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar: (q: QuestionRecord) => setSimilarBase(q),
    openVariantGenerator: (q: QuestionRecord) => setVariantBase(q),
    openQuestionEditor: (q: QuestionRecord | null) =>
      setEditorState({ open: true, question: q }),
    modals,
  };
}

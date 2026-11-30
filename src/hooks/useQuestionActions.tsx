import { useMemo, useState } from 'react';
import { buildLatestAttemptMap, computeWeakStats } from '@/core';
import { ReasonCapsuleModal } from '@/components/modals/ReasonCapsuleModal';
import { SimilarQuestionsModal } from '@/components/modals/SimilarQuestionsModal';
import { recordAttempt, toggleFavorite } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { useBasketStore } from '@/stores/useBasketStore';
import type {
  AttemptRecord,
  AttemptResult,
  InstalledCourseRecord,
  QuestionRecord,
} from '@/types';

type ErrorResult = Exclude<AttemptResult, 'correct'>;

interface PendingReasonState {
  questionId: string;
  planId?: string | null;
  result: ErrorResult;
}

/**
 * 统一托管所有页面的「4 档作答入库（含错因胶囊弹窗） + 查类似题二次检验弹窗 + 收藏 + 试题篮」
 */
export function useQuestionActions(params: {
  course: InstalledCourseRecord | null | undefined;
  questions: QuestionRecord[];
  attemptsDesc: AttemptRecord[];
  favoriteIds: Set<string>;
}) {
  const { course, questions, attemptsDesc, favoriteIds } = params;
  const { showToast } = useAppStore();
  const { byCourse, toggleQuestion } = useBasketStore();

  const [pendingReason, setPendingReason] = useState<PendingReasonState | null>(null);
  const [similarBase, setSimilarBase] = useState<QuestionRecord | null>(null);

  const courseId = course?.id ?? '';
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
  ) => {
    if (!courseId) return;
    if (result === 'correct') {
      await recordAttempt({
        question_id: questionId,
        course_id: courseId,
        plan_id: planId ?? null,
        result: 'correct',
      });
      showToast(`✓ 已掌握 ${questionId}，遗忘曲线复习间隔已拉长`, 'success');
      return;
    }
    setPendingReason({ questionId, planId, result });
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
            });
            showToast(
              `已记录 ${target.questionId}${error_tags.length ? `（${error_tags.slice(0, 2).join('、')}）` : ''}`,
              'success',
            );
          }}
        />
      )}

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
    </>
  );

  return {
    latestMap,
    weakStats,
    basketSet,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar: (q: QuestionRecord) => setSimilarBase(q),
    modals,
  };
}

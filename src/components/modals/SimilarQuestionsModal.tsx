import { useMemo } from 'react';
import { Sparkles, X } from 'lucide-react';
import { findSimilarQuestions } from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import type { AttemptRecord, AttemptResult, QuestionRecord } from '@/types';

interface SimilarQuestionsModalProps {
  baseQuestion: QuestionRecord | null;
  allCourseQuestions: QuestionRecord[];
  latestAttemptMap: Map<string, AttemptRecord>;
  favoriteIds: Set<string>;
  basketIds?: Set<string>;
  onClose: () => void;
  onRecordResult: (questionId: string, result: AttemptResult) => void;
  onToggleFavorite: (questionId: string) => void;
  onToggleBasket?: (questionId: string) => void;
}

export function SimilarQuestionsModal({
  baseQuestion,
  allCourseQuestions,
  latestAttemptMap,
  favoriteIds,
  basketIds,
  onClose,
  onRecordResult,
  onToggleFavorite,
  onToggleBasket,
}: SimilarQuestionsModalProps) {
  const matches = useMemo(() => {
    if (!baseQuestion) return [];
    return findSimilarQuestions(baseQuestion, allCourseQuestions, latestAttemptMap, 4);
  }, [baseQuestion, allCourseQuestions, latestAttemptMap]);

  if (!baseQuestion) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-2xl dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              同考点类似题 · 二次检验是否真懂
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              基准题 <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{baseQuestion.id}</span>
              （第{baseQuestion.chapter_no}章 · {baseQuestion.knowledge_point}）— 挑 1~2 道当场检验，真正搞懂不留死角！
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {matches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
              当前课程包中暂无同考点或同章节的其他相近题目。
            </div>
          ) : (
            matches.map((m, idx) => (
              <div key={m.question.id} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
                    🎯 {m.match_reason}
                  </span>
                </div>
                <QuestionCard
                  question={m.question}
                  indexNo={idx + 1}
                  latestAttempt={latestAttemptMap.get(m.question.id)}
                  isFavorite={favoriteIds.has(m.question.id)}
                  inBasket={basketIds?.has(m.question.id)}
                  hideSimilarBtn
                  onRecordResult={(res) => onRecordResult(m.question.id, res)}
                  onToggleFavorite={() => onToggleFavorite(m.question.id)}
                  onToggleBasket={
                    onToggleBasket ? () => onToggleBasket(m.question.id) : undefined
                  }
                />
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

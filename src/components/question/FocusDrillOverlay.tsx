import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  HelpCircle,
  Pause,
  PenTool,
  Sparkles,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import {
  createFocusTimer,
  evaluateMultiChoiceAnswer,
  formatDurationClock,
  getFocusTimerSeconds,
  isEditableEventTarget,
  pauseFocusTimer,
  resetFocusTimer,
  resolveFocusShortcutAction,
  resolveSwipeDirection,
  resumeFocusTimer,
  type FocusTimerState,
} from '@/core';
import { CourseAssetGallery } from '@/components/math/CourseAssetGallery';
import { RichText } from '@/components/math/RichText';
import { ScratchpadDrawer } from '@/components/question/ScratchpadDrawer';
import { loadAppSettings, saveAppSettings } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_APP_SETTINGS,
  type AttemptRecord,
  type AttemptResult,
  type QuestionRecord,
  type QuestionType,
} from '@/types';

const TYPE_LABELS: Record<QuestionType, string> = {
  tf: '判断题',
  choice: '选择题',
  multi_choice: '多选题',
  fill: '填空题',
  calc: '计算/解答',
  proof: '证明题',
};

const DIFF_META: Record<number, { text: string; cls: string }> = {
  1: {
    text: '基础',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  },
  2: {
    text: '中等',
    cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60',
  },
  3: {
    text: '提高',
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  },
  4: {
    text: '压轴',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
  },
};

const RESULT_META: Record<AttemptResult, { text: string; cls: string }> = {
  correct: {
    text: '✓ 已掌握',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  careless: {
    text: '! 计算粗心',
    cls: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300',
  },
  partial: {
    text: '◐ 半会',
    cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  },
  wrong: {
    text: '✕ 不会',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  },
};

export interface FocusDrillOverlayProps {
  open: boolean;
  title?: string;
  questions: QuestionRecord[];
  initialIndex?: number;
  latestAttemptMap: Map<string, AttemptRecord>;
  favoriteIds: Set<string>;
  hideMeta?: boolean;
  hasExternalModalOpen?: boolean;
  onClose: () => void;
  onRecordResult: (
    questionId: string,
    result: AttemptResult,
    durationSeconds: number,
  ) => Promise<boolean> | boolean;
  onToggleFavorite: (questionId: string) => void;
}

export function FocusDrillOverlay({
  open,
  title = '专注刷题模式',
  questions,
  initialIndex = 0,
  latestAttemptMap,
  favoriteIds,
  hideMeta = false,
  hasExternalModalOpen = false,
  onClose,
  onRecordResult,
  onToggleFavorite,
}: FocusDrillOverlayProps) {
  const { aiAskRequest, openAskAi, showToast } = useAppStore();
  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);

  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [showSolution, setShowSolution] = useState(false);
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [pickedOpt, setPickedOpt] = useState<string | null>(null);
  const [pickedMulti, setPickedMulti] = useState<string[]>([]);
  const [multiSubmitted, setMultiSubmitted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const timerRef = useRef<FocusTimerState>(createFocusTimer());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const pendingAdvanceRef = useRef<{ questionId: string; prevAttemptId?: string } | null>(null);

  const safeIndex = questions.length > 0 ? Math.min(currentIndex, questions.length - 1) : 0;
  const question = questions[safeIndex] ?? null;
  const isModalBlocking = hasExternalModalOpen || Boolean(aiAskRequest);

  // 打开时同步初始索引
  useEffect(() => {
    if (!open) return;
    const bounded = Math.max(0, Math.min(initialIndex, Math.max(0, questions.length - 1)));
    setCurrentIndex(bounded);
  }, [open, initialIndex, questions.length]);

  // 切题时重置单题计时器与临时作答状态
  useEffect(() => {
    if (!open || !question) return;
    const now = Date.now();
    timerRef.current = resetFocusTimer(now);
    if (isModalBlocking || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
      timerRef.current = pauseFocusTimer(timerRef.current, now);
    }
    setElapsedSeconds(0);
    setIsPaused(timerRef.current.isPaused);
    setShowSolution(false);
    setPickedOpt(null);
    setPickedMulti([]);
    setMultiSubmitted(false);
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [open, question?.id]);

  // 弹窗阻塞或页面切后台时暂停/恢复单题计时
  useEffect(() => {
    if (!open) return;
    const syncVisibilityAndModal = () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const now = Date.now();
      if (hidden || isModalBlocking) {
        timerRef.current = pauseFocusTimer(timerRef.current, now);
      } else {
        timerRef.current = resumeFocusTimer(timerRef.current, now);
      }
      setIsPaused(timerRef.current.isPaused);
      setElapsedSeconds(getFocusTimerSeconds(timerRef.current, now));
    };

    syncVisibilityAndModal();
    document.addEventListener('visibilitychange', syncVisibilityAndModal);
    return () => document.removeEventListener('visibilitychange', syncVisibilityAndModal);
  }, [open, isModalBlocking]);

  // 实时刷新计时器读数
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => {
      setElapsedSeconds(getFocusTimerSeconds(timerRef.current, Date.now()));
    }, 500);
    return () => window.clearInterval(id);
  }, [open]);

  const goPrev = useCallback(() => {
    setCurrentIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const goNext = useCallback(() => {
    setCurrentIndex((idx) => (idx < questions.length - 1 ? idx + 1 : idx));
  }, [questions.length]);

  // 错因弹窗提交完成后，若开启自动切题且本次确实写入了新记录，自动切下一题
  useEffect(() => {
    if (!open || isModalBlocking || !pendingAdvanceRef.current || !question) return;
    const pending = pendingAdvanceRef.current;
    pendingAdvanceRef.current = null;
    if (pending.questionId !== question.id) return;
    const currentAttemptId = latestAttemptMap.get(question.id)?.id;
    if (autoAdvance && currentAttemptId && currentAttemptId !== pending.prevAttemptId) {
      goNext();
    }
  }, [open, isModalBlocking, question, latestAttemptMap, autoAdvance, goNext]);

  const displayOptions = useMemo(() => {
    if (!question) return [];
    if (Array.isArray(question.options) && question.options.length > 0) {
      return question.options;
    }
    if (question.q_type === 'tf') {
      return ['A. 正确', 'B. 错误'];
    }
    return [];
  }, [question]);

  const handlePickOption = useCallback(
    (optText: string) => {
      if (!question) return;
      const letter = optText.trim().charAt(0).toUpperCase();
      if (question.q_type === 'multi_choice') {
        setPickedMulti((prev) =>
          prev.includes(letter) ? prev.filter((x) => x !== letter) : [...prev, letter].sort(),
        );
        setMultiSubmitted(false);
      } else {
        setPickedOpt(letter);
        setShowSolution(true);
      }
    },
    [question],
  );

  const handleGrade = useCallback(
    async (result: AttemptResult) => {
      if (!question) return;
      const duration = getFocusTimerSeconds(timerRef.current, Date.now());
      const prevAttemptId = latestAttemptMap.get(question.id)?.id;
      const recordedImmediately = await onRecordResult(question.id, result, duration);
      if (recordedImmediately) {
        if (autoAdvance) {
          if (safeIndex < questions.length - 1) {
            goNext();
          } else {
            showToast('已完成本组最后一题！', 'success');
          }
        }
      } else {
        pendingAdvanceRef.current = { questionId: question.id, prevAttemptId };
      }
    },
    [question, latestAttemptMap, onRecordResult, autoAdvance, safeIndex, questions.length, goNext, showToast],
  );

  // 桌面键盘快捷键监听
  useEffect(() => {
    if (!open || !question) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveFocusShortcutAction({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        hasOpenModal: isModalBlocking,
        isEditableTarget: isEditableEventTarget(e.target as HTMLElement | null),
        questionType: question.q_type,
        optionCount: displayOptions.length,
      });
      if (!action) return;

      if (action.type === 'toggle_solution') {
        e.preventDefault();
        setShowSolution((v) => !v);
      } else if (action.type === 'prev_question') {
        e.preventDefault();
        goPrev();
      } else if (action.type === 'next_question') {
        e.preventDefault();
        goNext();
      } else if (action.type === 'exit') {
        e.preventDefault();
        onClose();
      } else if (action.type === 'record_result') {
        e.preventDefault();
        void handleGrade(action.result);
      } else if (action.type === 'pick_option') {
        const opt = displayOptions[action.optionIndex];
        if (opt) {
          e.preventDefault();
          handlePickOption(opt);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    question,
    isModalBlocking,
    displayOptions,
    goPrev,
    goNext,
    onClose,
    handleGrade,
    handlePickOption,
  ]);

  if (!open || !question) return null;

  const diff = DIFF_META[question.difficulty] ?? DIFF_META[2];
  const latestAttempt = latestAttemptMap.get(question.id);
  const latestBadge = latestAttempt ? RESULT_META[latestAttempt.result] : null;
  const isFavorite = favoriteIds.has(question.id);
  const expectedAnswerLetter = question.answer.trim().charAt(0).toUpperCase();
  const isMultiChoice = question.q_type === 'multi_choice';
  const pickedIsCorrect =
    !isMultiChoice && pickedOpt !== null && expectedAnswerLetter === pickedOpt;
  const multiEval =
    isMultiChoice && multiSubmitted ? evaluateMultiChoiceAnswer(pickedMulti, question.answer) : null;
  const progressPercent = Math.round(((safeIndex + 1) / questions.length) * 100);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (showScratchpad || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || showScratchpad || e.changedTouches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const selectedText = window.getSelection?.()?.toString().trim();
    if (selectedText) {
      touchStartRef.current = null;
      return;
    }
    const t = e.changedTouches[0];
    const dir = resolveSwipeDirection(
      t.clientX - touchStartRef.current.x,
      t.clientY - touchStartRef.current.y,
    );
    touchStartRef.current = null;
    if (dir === 'prev') goPrev();
    if (dir === 'next') goNext();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="专注刷题模式"
      className="no-print fixed inset-0 z-[45] flex h-[100dvh] flex-col bg-[#F4F6F8] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-slate-900 dark:bg-slate-950 dark:text-slate-100"
    >
      {/* 顶部控制栏与进度条 */}
      <header className="relative shrink-0 border-b border-slate-200/80 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <X className="h-3.5 w-3.5" />
              <span>退出专注</span>
            </button>
            <span className="hidden truncate text-xs font-semibold text-slate-500 dark:text-slate-400 sm:inline sm:max-w-48">
              {title}
            </span>
            <span
              className="rounded-full px-2.5 py-1 font-mono text-xs font-bold"
              style={{
                backgroundColor: 'var(--course-accent-soft)',
                color: 'var(--course-accent-fg)',
              }}
            >
              {safeIndex + 1} / {questions.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span
              title="当前单题计时（切后台或弹窗时自动暂停，封顶 30 分钟）"
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {isPaused ? (
                <Pause className="h-3 w-3 text-amber-500" />
              ) : (
                <Clock className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>{formatDurationClock(elapsedSeconds)}</span>
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={appSettings.skip_careless_reason_modal}
              onClick={async () => {
                const next = !appSettings.skip_careless_reason_modal;
                await saveAppSettings({ skip_careless_reason_modal: next });
                showToast(
                  next ? '已开启「粗心跳过错因框」' : '已恢复「粗心弹出粗心错因框」',
                  'info',
                );
              }}
              style={
                appSettings.skip_careless_reason_modal
                  ? {
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }
                  : undefined
              }
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                appSettings.skip_careless_reason_modal
                  ? 'shadow-2xs'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              粗心跳过错因：{appSettings.skip_careless_reason_modal ? '开' : '关'}
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => setAutoAdvance(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-blue-600"
              />
              <span>打卡后自动切下一题</span>
            </label>
          </div>
        </div>

        {/* 细进度条 */}
        <div className="absolute right-0 bottom-0 left-0 h-0.5 bg-slate-200/70 dark:bg-slate-800">
          <div
            className="h-full transition-all duration-200"
            style={{
              width: `${progressPercent}%`,
              backgroundColor: 'var(--course-accent)',
            }}
          />
        </div>
      </header>

      {/* 中间滚动题面区 */}
      <main
        ref={scrollBodyRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6"
      >
        <div className="mx-auto max-w-3xl space-y-4">
          <article className="rounded-3xl bg-white p-5 shadow-[0_2px_16px_rgba(15,23,42,0.05)] dark:border dark:border-slate-800 dark:bg-slate-900 sm:p-7">
            {/* 题目标签 */}
            <div className="mb-3.5 flex flex-wrap items-center gap-2 text-xs">
              <span
                className="rounded-full px-2.5 py-0.5 font-medium"
                style={{
                  backgroundColor: 'var(--course-accent-soft)',
                  color: 'var(--course-accent-fg)',
                }}
              >
                {TYPE_LABELS[question.q_type] ?? question.q_type}
              </span>
              <span className={`rounded-full border px-2.5 py-0.5 font-medium ${diff.cls}`}>
                {diff.text}
              </span>
              {!hideMeta ? (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  第{question.chapter_no}章 · {question.knowledge_point}
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  盲测隐藏考点
                </span>
              )}
              {latestBadge && (
                <span className={`rounded-full px-2.5 py-0.5 font-semibold ${latestBadge.cls}`}>
                  {latestBadge.text}
                </span>
              )}
              <span className="ml-auto font-mono text-[11px] text-slate-400 dark:text-slate-500">
                #{question.id}
              </span>
            </div>

            {/* 题干与附带图集 */}
            <RichText
              text={question.stem}
              courseId={question.course_id}
              className="text-base leading-relaxed text-slate-900 dark:text-slate-100"
            />
            <CourseAssetGallery
              courseId={question.course_id}
              paths={[...(question.images ?? []), ...(question.asset_refs ?? [])]}
            />

            {/* 互动选项 */}
            {displayOptions.length > 0 && (
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {displayOptions.map((opt, idx) => {
                  const letter = opt.trim().charAt(0).toUpperCase();
                  const isPicked = isMultiChoice
                    ? pickedMulti.includes(letter)
                    : pickedOpt === letter;
                  const isCorrect = isMultiChoice
                    ? (multiSubmitted || showSolution) &&
                      Boolean(
                        (multiEval
                          ? multiEval.expectedLetters
                          : evaluateMultiChoiceAnswer([], question.answer).expectedLetters
                        ).includes(letter),
                      )
                    : showSolution && expectedAnswerLetter === letter;

                  let optStyle =
                    'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-blue-500/60 dark:hover:bg-slate-800';
                  if (isMultiChoice && !multiSubmitted && !showSolution && isPicked) {
                    optStyle =
                      'border-blue-500 bg-blue-50 text-blue-950 ring-1 ring-blue-300 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-100';
                  } else if (isCorrect) {
                    optStyle =
                      isMultiChoice && !isPicked
                        ? 'border-emerald-400 border-dashed bg-emerald-50/75 text-emerald-950 dark:border-emerald-500/70 dark:bg-emerald-950/40 dark:text-emerald-100'
                        : 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-100';
                  } else if (isPicked && !isCorrect) {
                    optStyle =
                      'border-rose-400 bg-rose-50 text-rose-950 dark:border-rose-500/70 dark:bg-rose-950/50 dark:text-rose-100';
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handlePickOption(opt)}
                      className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm transition active:scale-[0.99] ${optStyle}`}
                    >
                      {isMultiChoice && (
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition ${
                            isPicked
                              ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-400 dark:bg-blue-500'
                              : 'border-slate-300 bg-white text-transparent dark:border-slate-600 dark:bg-slate-900'
                          }`}
                        >
                          ✓
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <RichText text={opt} courseId={question.course_id} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 多选题确认提交按钮 */}
            {displayOptions.length > 0 && isMultiChoice && (
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={pickedMulti.length === 0}
                  onClick={() => {
                    setMultiSubmitted(true);
                    setShowSolution(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
                >
                  确认提交（已选 {pickedMulti.length} 项）
                </button>
                {pickedMulti.length > 0 && !multiSubmitted && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    当前已选：{pickedMulti.join('、')}
                  </span>
                )}
              </div>
            )}

            {/* 单选/判断即时核对条 */}
            {!isMultiChoice && pickedOpt && (
              <div
                className={`mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
                  pickedIsCorrect
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                <span className="font-semibold">
                  {pickedIsCorrect
                    ? `🎉 你选了 ${pickedOpt}，回答正确！`
                    : `你选了 ${pickedOpt}，标准答案为 ${expectedAnswerLetter}`}
                </span>
              </div>
            )}

            {/* 多选题提交后精确判定结果条 */}
            {isMultiChoice && multiSubmitted && multiEval && (
              <div
                className={`mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
                  multiEval.status === 'exact'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : multiEval.status === 'partial'
                      ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200'
                      : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                <span className="font-semibold">
                  {multiEval.status === 'exact'
                    ? `🎉 全对！你选了 ${multiEval.pickedText}，与标准答案完全一致。`
                    : multiEval.status === 'partial'
                      ? `△ 漏选！你选了 ${multiEval.pickedText}（漏选 ${multiEval.missedLetters.join('、')}），标准答案为 ${multiEval.expectedText}`
                      : `✕ 错选！你选了 ${multiEval.pickedText}，标准答案为 ${multiEval.expectedText}`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleGrade(
                      multiEval.status === 'exact'
                        ? 'correct'
                        : multiEval.status === 'partial'
                          ? 'partial'
                          : 'wrong',
                    )
                  }
                  className={`rounded-lg px-2.5 py-1 font-semibold text-white transition ${
                    multiEval.status === 'exact'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : multiEval.status === 'partial'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {multiEval.status === 'exact' ? '一键记为已掌握' : '记入错题并填错因'}
                </button>
              </div>
            )}

            {/* Apple Pencil 手写草稿板 */}
            {showScratchpad && <ScratchpadDrawer questionId={question.id} />}

            {/* 参考答案与解析 */}
            {showSolution && (
              <div className="mt-4 rounded-2xl bg-emerald-50/75 p-4 text-sm dark:border dark:border-emerald-900/50 dark:bg-emerald-950/35">
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="shrink-0 font-bold text-emerald-800 dark:text-emerald-300">
                      【参考答案】
                    </span>
                    <RichText
                      text={question.answer}
                      className="font-medium text-emerald-950 dark:text-emerald-100"
                    />
                  </div>
                  {!hideMeta && question.source_detail && (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      来源：{question.source_detail}
                    </span>
                  )}
                </div>
                {question.analysis && (
                  <div className="mt-2 border-t border-emerald-200/70 pt-2 dark:border-emerald-800/60">
                    <div className="mb-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                      【详细解析】
                    </div>
                    <RichText
                      text={question.analysis}
                      courseId={question.course_id}
                      className="text-slate-800 dark:text-slate-200"
                    />
                  </div>
                )}
              </div>
            )}
          </article>
        </div>
      </main>

      {/* 底部固定操作栏 */}
      <footer className="shrink-0 border-t border-slate-200/80 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
        <div className="mx-auto max-w-4xl space-y-2">
          {/* 辅助与切题工具行 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeIndex === 0}
                onClick={goPrev}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>上一题</span>
              </button>
              <button
                type="button"
                disabled={safeIndex >= questions.length - 1}
                onClick={goNext}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <span>下一题</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSolution((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {showSolution ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showSolution ? '收起解析' : '查看解析'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowScratchpad((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  showScratchpad
                    ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                <span>草稿板</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleFavorite(question.id)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  isFavorite
                    ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-amber-400 text-amber-500' : ''}`} />
                <span>{isFavorite ? '已收藏' : '收藏'}</span>
              </button>
              <button
                type="button"
                onClick={() => openAskAi({ question })}
                className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50/80 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>问 AI</span>
              </button>
            </div>
          </div>

          {/* 4 档大触控打卡按钮 */}
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => void handleGrade('correct')}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-emerald-200 bg-emerald-50 py-2.5 text-xs font-bold text-emerald-700 transition active:scale-[0.98] hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60 sm:text-sm"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>已掌握</span>
              <kbd className="hidden rounded bg-emerald-200/70 px-1.5 py-0.5 font-mono text-[10px] text-emerald-900 dark:bg-emerald-900 dark:text-emerald-200 md:inline">
                1
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => void handleGrade('careless')}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-yellow-200 bg-yellow-50 py-2.5 text-xs font-bold text-yellow-800 transition active:scale-[0.98] hover:bg-yellow-100 dark:border-yellow-800/60 dark:bg-yellow-950/50 dark:text-yellow-300 dark:hover:bg-yellow-900/60 sm:text-sm"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>粗心</span>
              <kbd className="hidden rounded bg-yellow-200/70 px-1.5 py-0.5 font-mono text-[10px] text-yellow-900 dark:bg-yellow-900 dark:text-yellow-200 md:inline">
                2
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => void handleGrade('partial')}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-orange-200 bg-orange-50 py-2.5 text-xs font-bold text-orange-800 transition active:scale-[0.98] hover:bg-orange-100 dark:border-orange-800/60 dark:bg-orange-950/50 dark:text-orange-300 dark:hover:bg-orange-900/60 sm:text-sm"
            >
              <HelpCircle className="h-4 w-4 shrink-0" />
              <span>半会</span>
              <kbd className="hidden rounded bg-orange-200/70 px-1.5 py-0.5 font-mono text-[10px] text-orange-900 dark:bg-orange-900 dark:text-orange-200 md:inline">
                3
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => void handleGrade('wrong')}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 py-2.5 text-xs font-bold text-rose-700 transition active:scale-[0.98] hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 sm:text-sm"
            >
              <XCircle className="h-4 w-4 shrink-0" />
              <span>不会</span>
              <kbd className="hidden rounded bg-rose-200/70 px-1.5 py-0.5 font-mono text-[10px] text-rose-900 dark:bg-rose-900 dark:text-rose-200 md:inline">
                4
              </kbd>
            </button>
          </div>

          {/* 桌面宽屏紧凑快捷键提示条 */}
          <div className="hidden items-center justify-center gap-3 text-[11px] text-slate-400 dark:text-slate-500 md:flex">
            <span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono dark:border-slate-700 dark:bg-slate-800">
                1-4
              </kbd>{' '}
              打卡
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono dark:border-slate-700 dark:bg-slate-800">
                A-D
              </kbd>{' '}
              选答案（判断支持 T/F）
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono dark:border-slate-700 dark:bg-slate-800">
                Space
              </kbd>{' '}
              展开/收起解析
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono dark:border-slate-700 dark:bg-slate-800">
                ← / →
              </kbd>{' '}
              上/下一题
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono dark:border-slate-700 dark:bg-slate-800">
                Esc
              </kbd>{' '}
              退出
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

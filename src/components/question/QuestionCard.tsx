import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  HelpCircle,
  MoreHorizontal,
  Pencil,
  PenTool,
  Search,
  ShoppingBasket,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import { CourseAssetGallery } from '@/components/math/CourseAssetGallery';
import { RichText } from '@/components/math/RichText';
import { ScratchpadDrawer } from '@/components/question/ScratchpadDrawer';
import { evaluateMultiChoiceAnswer, triggerContextualHintOnce } from '@/core';
import { db, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { AttemptRecord, AttemptResult, QuestionRecord, QuestionType } from '@/types';

const TYPE_LABELS: Record<QuestionType, string> = {
  tf: '判断题',
  choice: '选择题',
  multi_choice: '多选题',
  fill: '填空题',
  calc: '计算/解答',
  proof: '证明题',
};

const DIFF_META: Record<number, { text: string; cls: string }> = {
  1: { text: '基础', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60' },
  2: { text: '中等', cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60' },
  3: { text: '提高', cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60' },
  4: { text: '压轴', cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60' },
};

const RESULT_META: Record<AttemptResult, { text: string; cls: string }> = {
  correct: { text: '✓ 已掌握', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  careless: { text: '! 计算粗心', cls: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300' },
  partial: { text: '△ 卡顿半对', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300' },
  wrong: { text: '✕ 思路不会', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' },
};

interface QuestionCardProps {
  question: QuestionRecord;
  indexNo?: number;
  latestAttempt?: AttemptRecord | null;
  isFavorite?: boolean;
  inBasket?: boolean;
  hideMeta?: boolean;
  hideSimilarBtn?: boolean;
  /** 模拟考场闭卷模式：交卷前隐藏答案解析与打卡，仅记录考生选中选项 */
  examLocked?: boolean;
  defaultShowSolution?: boolean;
  /** 长列表模式下开启公式按可视区域懒渲染 */
  lazyMath?: boolean;
  onRecordResult: (result: AttemptResult) => void;
  onToggleFavorite: () => void;
  onToggleBasket?: () => void;
  onFindSimilar?: () => void;
  onGenerateVariant?: () => void;
  onEditQuestion?: () => void;
  onExamPickOption?: (letter: string) => void;
}

export function QuestionCard({
  question,
  indexNo,
  latestAttempt,
  isFavorite = false,
  inBasket = false,
  hideMeta = false,
  hideSimilarBtn = false,
  examLocked = false,
  defaultShowSolution = false,
  lazyMath = false,
  onRecordResult,
  onToggleFavorite,
  onToggleBasket,
  onFindSimilar,
  onGenerateVariant,
  onEditQuestion,
  onExamPickOption,
}: QuestionCardProps) {
  const { openAskAi, showToast } = useAppStore();
  const [showSolution, setShowSolution] = useState(defaultShowSolution);
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [qaExpanded, setQaExpanded] = useState(true);
  const [collapsedNoteIds, setCollapsedNoteIds] = useState<Record<string, boolean>>({});
  const [pickedOpt, setPickedOpt] = useState<string | null>(null);
  const [pickedMulti, setPickedMulti] = useState<string[]>([]);
  const [multiSubmitted, setMultiSubmitted] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const handleRecordResultWithHint = (result: AttemptResult) => {
    if (result === 'wrong' || result === 'partial') {
      triggerContextualHintOnce('mistake_auto_collected', showToast);
    }
    onRecordResult(result);
  };

  const qaNotes = useLiveQuery(
    async () => {
      if (examLocked) return [];
      const rows = (await db.qa_notes.where('question_id').equals(question.id).toArray()).filter(
        (n) => !n.deleted_at,
      );
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [question.id, examLocked],
    [],
  );

  useEffect(() => {
    setShowSolution(defaultShowSolution);
  }, [defaultShowSolution]);

  useEffect(() => {
    setPickedOpt(null);
    setPickedMulti([]);
    setMultiSubmitted(false);
  }, [question.id]);

  useEffect(() => {
    if (!showMoreMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showMoreMenu]);

  const diff = DIFF_META[question.difficulty] ?? DIFF_META[2];
  const latestBadge = latestAttempt ? RESULT_META[latestAttempt.result] : null;
  const hasOptions = Array.isArray(question.options) && question.options.length > 0;

  const isMultiChoice = question.q_type === 'multi_choice';
  const expectedAnswerLetter = question.answer.trim().charAt(0).toUpperCase();
  const pickedIsCorrect = !isMultiChoice && pickedOpt !== null && expectedAnswerLetter === pickedOpt;
  const multiEval =
    isMultiChoice && multiSubmitted ? evaluateMultiChoiceAnswer(pickedMulti, question.answer) : null;

  const stateCardCls = examLocked
    ? 'bg-white dark:bg-slate-900 dark:border dark:border-slate-800/80'
    : latestAttempt?.result === 'correct'
      ? 'border-l-4 border-emerald-400/60 bg-white/90 opacity-85 saturate-75 hover:opacity-100 hover:saturate-100 dark:bg-slate-900/90 dark:border-y dark:border-r dark:border-y-slate-800/80 dark:border-r-slate-800/80'
      : latestAttempt?.result === 'careless' || latestAttempt?.result === 'partial'
        ? 'border-l-4 border-amber-500 bg-white dark:bg-slate-900 dark:border-y dark:border-r dark:border-y-slate-800/80 dark:border-r-slate-800/80'
        : latestAttempt?.result === 'wrong'
          ? 'border-l-4 border-rose-500 bg-white dark:bg-slate-900 dark:border-y dark:border-r dark:border-y-slate-800/80 dark:border-r-slate-800/80'
          : 'bg-white dark:bg-slate-900 dark:border dark:border-slate-800/80';

  const handleOptionClick = (optText: string) => {
    const letter = optText.trim().charAt(0).toUpperCase();
    if (isMultiChoice) {
      setPickedMulti((prev) => {
        const next = prev.includes(letter)
          ? prev.filter((x) => x !== letter)
          : [...prev, letter].sort();
        if (examLocked) {
          onExamPickOption?.(next.join(''));
        }
        return next;
      });
      if (!examLocked && multiSubmitted) {
        setMultiSubmitted(false);
      }
      return;
    }
    setPickedOpt(letter);
    if (examLocked) {
      onExamPickOption?.(letter);
    } else {
      setShowSolution(true);
    }
  };

  return (
    <article
      data-question-id={question.id}
      className={`print-avoid-break scroll-mt-20 rounded-3xl p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] transition hover:shadow-[0_6px_22px_rgba(15,23,42,0.07)] sm:p-6 ${stateCardCls}`}
    >
      {/* 顶部标签栏（弱化内部编号与年份来源，高频操作收进大热区···菜单） */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        {typeof indexNo === 'number' && (
          <span className="text-sm font-bold" style={{ color: 'var(--course-accent-fg)' }}>
            第 {indexNo} 题
          </span>
        )}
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
        {question.frequency >= 4 && !hideMeta && !examLocked && (
          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
            {'★'.repeat(Math.min(5, question.frequency))} 高频
          </span>
        )}
        {!hideMeta && !examLocked ? (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            第{question.chapter_no}章 · {question.knowledge_point}
          </span>
        ) : (
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            {examLocked ? '模拟考场闭卷中' : '盲测隐藏考点'}
          </span>
        )}

        {latestBadge && !examLocked && (
          <span className={`rounded-full px-2.5 py-0.5 font-semibold ${latestBadge.cls}`}>
            {latestBadge.text}
          </span>
        )}

        <span className="font-mono text-[11px] text-slate-300 dark:text-slate-600">#{question.id}</span>

        <div ref={menuRef} className="no-print relative ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowScratchpad((v) => !v)}
            title="打开/收起 Apple Pencil 手写草稿板"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              showScratchpad
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                : 'text-slate-400 hover:bg-[#F4F6F8] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <PenTool className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            title="更多操作（收藏 / 查类似 / 试题篮）"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              showMoreMenu || isFavorite || inBasket
                ? 'bg-[#F4F6F8] text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                : 'text-slate-400 hover:bg-[#F4F6F8] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {showMoreMenu && (
            <div className="absolute top-10 right-0 z-20 w-40 rounded-2xl bg-white p-1.5 text-xs shadow-lg ring-1 ring-slate-900/5 dark:bg-slate-800 dark:ring-white/10">
              <button
                type="button"
                onClick={() => {
                  onToggleFavorite();
                  setShowMoreMenu(false);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-[#F4F6F8] dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-amber-400 text-amber-500' : 'text-slate-400'}`} />
                {isFavorite ? '取消收藏' : '收藏好题'}
              </button>
              {!hideSimilarBtn && !examLocked && onFindSimilar && (
                <button
                  type="button"
                  onClick={() => {
                    onFindSimilar();
                    setShowMoreMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-[#F4F6F8] dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Search className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                  查类似题
                </button>
              )}
              {onToggleBasket && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleBasket();
                    setShowMoreMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-[#F4F6F8] dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ShoppingBasket className={`h-3.5 w-3.5 ${inBasket ? 'text-violet-700 dark:text-violet-400' : 'text-slate-400'}`} />
                  {inBasket ? '移出试题篮' : '加入试题篮'}
                </button>
              )}
              {!examLocked && onGenerateVariant && (
                <button
                  type="button"
                  onClick={() => {
                    onGenerateVariant();
                    setShowMoreMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-[#F4F6F8] dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Wand2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  举一反三变式
                </button>
              )}
              {!examLocked && onEditQuestion && (
                <button
                  type="button"
                  onClick={() => {
                    onEditQuestion();
                    setShowMoreMenu(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-[#F4F6F8] dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Pencil className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  编辑题目
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 题干与附带图集 */}
      <RichText
        text={question.stem}
        courseId={question.course_id}
        lazy={lazyMath}
        className="text-[15px] text-slate-900 dark:text-slate-100"
      />
      <CourseAssetGallery
        courseId={question.course_id}
        paths={[...(question.images ?? []), ...(question.asset_refs ?? [])]}
      />

      {/* 选项（互动点选） */}
      {hasOptions && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {question.options!.map((opt, idx) => {
            const letter = opt.trim().charAt(0).toUpperCase();
            const isPicked = isMultiChoice ? pickedMulti.includes(letter) : pickedOpt === letter;
            const isCorrect = isMultiChoice
              ? !examLocked &&
                (multiSubmitted || showSolution) &&
                Boolean(
                  (multiEval
                    ? multiEval.expectedLetters
                    : evaluateMultiChoiceAnswer([], question.answer).expectedLetters
                  ).includes(letter),
                )
              : !examLocked && showSolution && expectedAnswerLetter === letter;

            let optStyle =
              'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-blue-500/60 dark:hover:bg-slate-800';
            if ((examLocked || (isMultiChoice && !multiSubmitted && !showSolution)) && isPicked) {
              optStyle =
                'border-blue-500 bg-blue-50 text-blue-950 ring-1 ring-blue-300 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-100 dark:ring-blue-500/40';
            } else if (isCorrect) {
              optStyle =
                isMultiChoice && !isPicked
                  ? 'border-emerald-400 border-dashed bg-emerald-50/75 text-emerald-950 dark:border-emerald-500/70 dark:bg-emerald-950/40 dark:text-emerald-100'
                  : 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-100';
            } else if (!examLocked && isPicked && !isCorrect) {
              optStyle =
                'border-rose-400 bg-rose-50 text-rose-950 dark:border-rose-500/70 dark:bg-rose-950/50 dark:text-rose-100';
            }

            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleOptionClick(opt)}
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${optStyle}`}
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
                  <RichText text={opt} courseId={question.course_id} lazy={lazyMath} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 多选题确认提交按钮 */}
      {!examLocked && hasOptions && isMultiChoice && (
        <div className="no-print mt-2.5 flex flex-wrap items-center gap-2.5">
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

      {/* 单选/判断题点选后一键确认结果条 */}
      {!examLocked && !isMultiChoice && pickedOpt && (
        <div
          className={`no-print mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
            pickedIsCorrect
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span className="font-semibold">
            {pickedIsCorrect
              ? `🎉 你选了 ${pickedOpt}，回答正确！`
              : `你选了 ${pickedOpt}，标准答案为 ${expectedAnswerLetter}`}
          </span>
          <button
            type="button"
            onClick={() => handleRecordResultWithHint(pickedIsCorrect ? 'correct' : 'wrong')}
            className={`rounded-lg px-2.5 py-1 font-semibold text-white transition ${
              pickedIsCorrect ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {pickedIsCorrect ? '一键记为已掌握' : '记入错题并填错因'}
          </button>
        </div>
      )}

      {/* 多选题提交后精确判定结果条（全对 / 漏选 / 错选） */}
      {!examLocked && isMultiChoice && multiSubmitted && multiEval && (
        <div
          className={`no-print mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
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
              handleRecordResultWithHint(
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

      {/* 最近一次错因标签与复盘备注回显 */}
      {!examLocked &&
        latestAttempt &&
        (latestAttempt.error_tags.length > 0 || latestAttempt.feedback) && (
          <div className="no-print mt-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border dark:border-slate-700/60 dark:bg-slate-800/70 dark:text-slate-300">
            <span className="font-semibold text-slate-500 dark:text-slate-400">上次复盘：</span>
            {latestAttempt.error_tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
              >
                #{tag}
              </span>
            ))}
            {latestAttempt.feedback && (
              <RichText
                text={latestAttempt.feedback}
                className="w-full leading-relaxed text-slate-700 dark:text-slate-200"
              />
            )}
          </div>
        )}

      {/* Apple Pencil 手写草稿板 */}
      {showScratchpad && <ScratchpadDrawer questionId={question.id} />}

      {/* 答案与解析区（折入年份来源，减少题干顶部噪音） */}
      {!examLocked && showSolution && (
        <div className="mt-4 rounded-2xl bg-emerald-50/70 p-4 text-sm dark:border dark:border-emerald-900/50 dark:bg-emerald-950/35">
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="shrink-0 font-bold text-emerald-800 dark:text-emerald-300">【参考答案】</span>
              <RichText text={question.answer} className="font-medium text-emerald-950 dark:text-emerald-100" />
            </div>
            {!hideMeta && question.source_detail && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500">来源：{question.source_detail}</span>
            )}
          </div>
          {question.analysis && (
            <div className="mt-2 border-t border-emerald-200/70 pt-2 dark:border-emerald-800/60">
              <div className="mb-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">【详细解析】</div>
              <RichText text={question.analysis} courseId={question.course_id} className="text-slate-800 dark:text-slate-200" />
            </div>
          )}
        </div>
      )}

      {/* 本题已归档的 AI 问答笔记（支持摘要扫视、正文展开及 Markdown/KaTeX 渲染） */}
      {!examLocked && qaNotes.length > 0 && (
        <div className="no-print mt-3 rounded-2xl border border-indigo-100 bg-indigo-50/45 px-3.5 py-2.5 text-xs dark:border-indigo-900/50 dark:bg-indigo-950/30">
          <button
            type="button"
            onClick={() => setQaExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 font-bold text-indigo-950 dark:text-indigo-200">
                <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                本题 AI 问答笔记（{qaNotes.length}）
              </span>
              {!qaExpanded && (qaNotes[0].summary || qaNotes[0].user_question) && (
                <span className="truncate rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-indigo-800 dark:bg-slate-800/90 dark:text-indigo-200">
                  💡 {qaNotes[0].summary || qaNotes[0].user_question}
                </span>
              )}
            </div>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-indigo-600 transition-transform duration-200 dark:text-indigo-400 ${
                qaExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          {qaExpanded && (
            <div className="mt-2.5 space-y-2.5 border-t border-indigo-100/80 pt-2.5 dark:border-indigo-900/50">
              {qaNotes.map((note) => {
                const bodyCollapsed = Boolean(collapsedNoteIds[note.id]);
                return (
                  <div
                    key={note.id}
                    className="space-y-1.5 rounded-xl bg-white/95 p-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)] dark:bg-slate-800/80"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                          {note.model_used || 'AI 助教'}
                        </span>
                        {note.pitfall_tag && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                            #{note.pitfall_tag}
                          </span>
                        )}
                        <span>{note.created_at.slice(0, 16).replace('T', ' ')}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedNoteIds((prev) => ({
                              ...prev,
                              [note.id]: !prev[note.id],
                            }))
                          }
                          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50"
                        >
                          {bodyCollapsed ? '展开解析' : '收起正文'}
                        </button>
                        <button
                          type="button"
                          title="删除该条 AI 笔记"
                          onClick={async () => {
                            const ts = nowIso();
                            await db.qa_notes.update(note.id, { deleted_at: ts, updated_at: ts });
                            showToast('已删除该条 AI 问答笔记');
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {note.summary && (
                      <div className="rounded-lg bg-indigo-50/70 px-2.5 py-1.5 text-xs font-bold text-indigo-950">
                        💡 {note.summary}
                      </div>
                    )}

                    {!bodyCollapsed && (
                      <>
                        {note.selected_text && (
                          <div className="border-l-2 border-indigo-300 bg-indigo-50/40 px-2 py-1 text-[11px] text-slate-600">
                            划选：{note.selected_text}
                          </div>
                        )}
                        <div className="font-semibold text-blue-950 dark:text-blue-200">问：{note.user_question}</div>
                        <RichText text={note.ai_answer} className="text-sm text-slate-800 dark:text-slate-200" />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 底部操作条 */}
      {!examLocked && (
        <div className="no-print mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowSolution((v) => {
                  const next = !v;
                  if (next) {
                    triggerContextualHintOnce('solution_select_ask_ai', showToast);
                  }
                  return next;
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {showSolution ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showSolution ? '收起解析' : '查看解析'}
            </button>
            {!hideSimilarBtn && onFindSimilar && (
              <button
                type="button"
                onClick={onFindSimilar}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/70 px-2.5 py-1.5 text-xs font-medium text-violet-700 transition hover:bg-violet-100 dark:border-violet-800/60 dark:bg-violet-950/40 dark:text-violet-300 dark:hover:bg-violet-900/50"
              >
                <Search className="h-3.5 w-3.5" />
                查类似题
              </button>
            )}
            {onGenerateVariant && (
              <button
                type="button"
                onClick={onGenerateVariant}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/50"
              >
                <Wand2 className="h-3.5 w-3.5" />
                举一反三
              </button>
            )}
            <button
              type="button"
              onClick={() => openAskAi({ question })}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-medium text-blue-700 transition hover:bg-blue-100 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              问 AI
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRecordResult('correct')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              已掌握
            </button>
            <button
              type="button"
              onClick={() => onRecordResult('careless')}
              className="inline-flex items-center gap-1 rounded-lg border border-yellow-200 bg-yellow-50 px-2.5 py-1.5 text-xs font-semibold text-yellow-800 transition hover:bg-yellow-100 dark:border-yellow-800/60 dark:bg-yellow-950/50 dark:text-yellow-300 dark:hover:bg-yellow-900/60"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              粗心
            </button>
            <button
              type="button"
              onClick={() => handleRecordResultWithHint('partial')}
              className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-800 transition hover:bg-orange-100 dark:border-orange-800/60 dark:bg-orange-950/50 dark:text-orange-300 dark:hover:bg-orange-900/60"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              卡顿
            </button>
            <button
              type="button"
              onClick={() => handleRecordResultWithHint('wrong')}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            >
              <XCircle className="h-3.5 w-3.5" />
              不会
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

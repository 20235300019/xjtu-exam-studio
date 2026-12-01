import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  PenTool,
  Search,
  ShoppingBasket,
  Sparkles,
  Star,
  XCircle,
} from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { ScratchpadDrawer } from '@/components/question/ScratchpadDrawer';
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
  1: { text: '基础', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  2: { text: '中等', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  3: { text: '提高', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  4: { text: '压轴', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

const RESULT_META: Record<AttemptResult, { text: string; cls: string }> = {
  correct: { text: '✓ 已掌握', cls: 'bg-emerald-100 text-emerald-800' },
  careless: { text: '! 计算粗心', cls: 'bg-yellow-100 text-yellow-800' },
  partial: { text: '△ 卡顿半对', cls: 'bg-orange-100 text-orange-800' },
  wrong: { text: '✕ 思路不会', cls: 'bg-rose-100 text-rose-800' },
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
  onRecordResult: (result: AttemptResult) => void;
  onToggleFavorite: () => void;
  onToggleBasket?: () => void;
  onFindSimilar?: () => void;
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
  onRecordResult,
  onToggleFavorite,
  onToggleBasket,
  onFindSimilar,
  onExamPickOption,
}: QuestionCardProps) {
  const { openAskAi } = useAppStore();
  const [showSolution, setShowSolution] = useState(defaultShowSolution);
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [pickedOpt, setPickedOpt] = useState<string | null>(null);

  useEffect(() => {
    setShowSolution(defaultShowSolution);
  }, [defaultShowSolution]);

  const diff = DIFF_META[question.difficulty] ?? DIFF_META[2];
  const latestBadge = latestAttempt ? RESULT_META[latestAttempt.result] : null;
  const hasOptions = Array.isArray(question.options) && question.options.length > 0;

  const expectedAnswerLetter = question.answer.trim().charAt(0).toUpperCase();
  const pickedIsCorrect = pickedOpt !== null && expectedAnswerLetter === pickedOpt;

  const handleOptionClick = (optText: string) => {
    const letter = optText.trim().charAt(0).toUpperCase();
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
      className="print-avoid-break rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] transition hover:shadow-[0_6px_22px_rgba(15,23,42,0.07)] sm:p-6"
    >
      {/* 顶部标签栏 */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        {typeof indexNo === 'number' && (
          <span className="text-sm font-bold text-blue-700">第 {indexNo} 题</span>
        )}
        <span className="rounded-md bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
          {TYPE_LABELS[question.q_type] ?? question.q_type}
        </span>
        <span className={`rounded-md border px-2 py-0.5 font-medium ${diff.cls}`}>
          {diff.text}
        </span>
        {question.frequency >= 4 && !hideMeta && !examLocked && (
          <span className="rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">
            {'★'.repeat(Math.min(5, question.frequency))} 高频
          </span>
        )}
        {!hideMeta && !examLocked ? (
          <>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
              第{question.chapter_no}章 · {question.knowledge_point}
            </span>
            {question.source_detail && (
              <span className="rounded-md bg-violet-50 px-2 py-0.5 text-violet-700">
                {question.source_detail}
              </span>
            )}
          </>
        ) : (
          <span className="rounded-md bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
            {examLocked ? '模拟考场闭卷中' : '盲测隐藏考点'}
          </span>
        )}

        {latestBadge && !examLocked && (
          <span className={`rounded-full px-2.5 py-0.5 font-semibold ${latestBadge.cls}`}>
            {latestBadge.text}
          </span>
        )}

        <div className="no-print ml-auto flex items-center gap-1">
          <span className="mr-1 font-mono text-[11px] text-slate-400">{question.id}</span>
          <button
            type="button"
            onClick={() => setShowScratchpad((v) => !v)}
            title="打开/收起 Apple Pencil 手写草稿板"
            className={`rounded-lg p-1.5 transition ${
              showScratchpad
                ? 'bg-blue-100 text-blue-700'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
            }`}
          >
            <PenTool className="h-4 w-4" />
          </button>
          {!hideSimilarBtn && !examLocked && onFindSimilar && (
            <button
              type="button"
              onClick={onFindSimilar}
              title="查找同考点类似题二次检验"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-violet-50 hover:text-violet-700"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFavorite}
            title={isFavorite ? '取消收藏' : '收藏好题'}
            className={`rounded-lg p-1.5 transition ${
              isFavorite
                ? 'bg-amber-50 text-amber-500'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
            }`}
          >
            <Star className={`h-4 w-4 ${isFavorite ? 'fill-amber-400' : ''}`} />
          </button>
          {onToggleBasket && (
            <button
              type="button"
              onClick={onToggleBasket}
              title={inBasket ? '移出试题篮' : '加入试题篮'}
              className={`rounded-lg p-1.5 transition ${
                inBasket
                  ? 'bg-violet-100 text-violet-700'
                  : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
              }`}
            >
              <ShoppingBasket className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* 题干 */}
      <RichText text={question.stem} className="text-[15px] text-slate-900" />

      {/* 选项（互动点选） */}
      {hasOptions && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {question.options!.map((opt, idx) => {
            const letter = opt.trim().charAt(0).toUpperCase();
            const isPicked = pickedOpt === letter;
            const isCorrect = !examLocked && showSolution && expectedAnswerLetter === letter;

            let optStyle =
              'border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-blue-50/40';
            if (examLocked && isPicked) {
              optStyle = 'border-blue-500 bg-blue-50 text-blue-950 ring-1 ring-blue-300';
            } else if (isCorrect) {
              optStyle = 'border-emerald-400 bg-emerald-50 text-emerald-950';
            } else if (!examLocked && isPicked && !isCorrect) {
              optStyle = 'border-rose-400 bg-rose-50 text-rose-950';
            }

            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleOptionClick(opt)}
                className={`rounded-lg border px-3 py-2 text-left text-sm transition ${optStyle}`}
              >
                <RichText text={opt} />
              </button>
            );
          })}
        </div>
      )}

      {/* 客观题点选后一键确认结果条 */}
      {!examLocked && pickedOpt && (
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
            onClick={() => onRecordResult(pickedIsCorrect ? 'correct' : 'wrong')}
            className={`rounded-lg px-2.5 py-1 font-semibold text-white transition ${
              pickedIsCorrect ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {pickedIsCorrect ? '一键记为已掌握' : '记入错题并填错因'}
          </button>
        </div>
      )}

      {/* 最近一次错因标签与复盘备注回显 */}
      {!examLocked &&
        latestAttempt &&
        (latestAttempt.error_tags.length > 0 || latestAttempt.feedback) && (
          <div className="no-print mt-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-500">上次复盘：</span>
            {latestAttempt.error_tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800"
              >
                #{tag}
              </span>
            ))}
            {latestAttempt.feedback && (
              <span className="text-slate-700">{latestAttempt.feedback}</span>
            )}
          </div>
        )}

      {/* Apple Pencil 手写草稿板 */}
      {showScratchpad && (
        <ScratchpadDrawer
          questionId={question.id}
          onDiagnoseWithAi={(png) =>
            openAskAi({ question, scratchpadImageBase64: png })
          }
        />
      )}

      {/* 答案与解析区 */}
      {!examLocked && showSolution && (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-sm">
          <div className="mb-1.5 flex items-baseline gap-2">
            <span className="shrink-0 font-bold text-emerald-800">【参考答案】</span>
            <RichText text={question.answer} className="font-medium text-emerald-950" />
          </div>
          {question.analysis && (
            <div className="mt-2 border-t border-emerald-200/70 pt-2">
              <div className="mb-1 text-xs font-bold text-emerald-800">【详细解析】</div>
              <RichText text={question.analysis} className="text-slate-800" />
            </div>
          )}
        </div>
      )}

      {/* 底部操作条 */}
      {!examLocked && (
        <div className="no-print mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSolution((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {showSolution ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showSolution ? '收起解析' : '查看解析'}
            </button>
            {!hideSimilarBtn && onFindSimilar && (
              <button
                type="button"
                onClick={onFindSimilar}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/70 px-2.5 py-1.5 text-xs font-medium text-violet-700 transition hover:bg-violet-100"
              >
                <Search className="h-3.5 w-3.5" />
                查类似题
              </button>
            )}
            <button
              type="button"
              onClick={() => openAskAi({ question })}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-medium text-blue-700 transition hover:bg-blue-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              问 AI
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRecordResult('correct')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              已掌握
            </button>
            <button
              type="button"
              onClick={() => onRecordResult('careless')}
              className="inline-flex items-center gap-1 rounded-lg border border-yellow-200 bg-yellow-50 px-2.5 py-1.5 text-xs font-semibold text-yellow-800 transition hover:bg-yellow-100"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              粗心
            </button>
            <button
              type="button"
              onClick={() => onRecordResult('partial')}
              className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-800 transition hover:bg-orange-100"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              卡顿
            </button>
            <button
              type="button"
              onClick={() => onRecordResult('wrong')}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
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

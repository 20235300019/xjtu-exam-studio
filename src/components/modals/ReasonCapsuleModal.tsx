import { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { DEFAULT_REASON_PRESETS, type AttemptResult, type ReasonPresets } from '@/types';

type ErrorResult = Exclude<AttemptResult, 'correct'>;

const REASON_META: Record<
  ErrorResult,
  { title: string; badgeCls: string; accentCls: string; tip: string }
> = {
  wrong: {
    title: '✕ 思路不会 — 记录薄弱原因（权重 3.0 · 高危）',
    badgeCls: 'text-rose-700',
    accentCls: 'border-rose-500 bg-rose-50 text-rose-800',
    tip: '系统将把本题列为高危错题，需连续做对 2 次才会彻底攻克，并安排明日遗忘曲线复刷。',
  },
  partial: {
    title: '△ 卡顿 / 半对 — 记录卡壳环节（权重 1.8 · 中危）',
    badgeCls: 'text-orange-700',
    accentCls: 'border-orange-500 bg-orange-50 text-orange-800',
    tip: '系统将在周末查漏补缺卷中优先推送同考点变式，帮你把半生不熟变熟练。',
  },
  careless: {
    title: '! 计算粗心 — 记录避坑提醒（权重 1.0 · 轻度）',
    badgeCls: 'text-amber-700',
    accentCls: 'border-amber-500 bg-amber-50 text-amber-800',
    tip: '系统会把你的粗心习惯归档进《考前避坑清单》，不挤占“思路不会”的高危权重。',
  },
};

export interface ReasonSubmitPayload {
  error_tags: string[];
  feedback: string;
}

interface ReasonCapsuleModalProps {
  open: boolean;
  questionId: string;
  result: ErrorResult;
  historyTags?: string[];
  coursePresets?: ReasonPresets;
  onClose: () => void;
  onSubmit: (payload: ReasonSubmitPayload) => void;
}

export function ReasonCapsuleModal({
  open,
  questionId,
  result,
  historyTags = [],
  coursePresets,
  onClose,
  onSubmit,
}: ReasonCapsuleModalProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [customReason, setCustomReason] = useState('');
  const [feedback, setFeedback] = useState('');

  const mergedTags = useMemo(() => {
    const courseList = coursePresets?.[result] ?? [];
    const defaultList = DEFAULT_REASON_PRESETS[result] ?? [];
    return [...new Set([...historyTags.slice(0, 6), ...courseList, ...defaultList])];
  }, [historyTags, coursePresets, result]);

  if (!open) return null;

  const meta = REASON_META[result];

  const toggleTag = (tag: string) => {
    setSelected((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleConfirm = (skip: boolean) => {
    if (skip) {
      onSubmit({ error_tags: [], feedback: '' });
      return;
    }
    const tags = [...selected];
    const extras = customReason
      .split(/[,，、;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of extras) {
      if (!tags.includes(part)) tags.push(part);
    }
    onSubmit({ error_tags: tags, feedback: feedback.trim() });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className={`text-sm font-bold ${meta.badgeCls}`}>{meta.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              题目：<span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{questionId}</span> ·{' '}
              {meta.tip}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              点选 1 个或多个具体原因（下次自动置顶你的高频错因）：
            </div>
            <div className="flex flex-wrap gap-2">
              {mergedTags.map((tag) => {
                const active = selected.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      active
                        ? meta.accentCls
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    {active && <Check className="h-3 w-3" />}
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <input
              type="text"
              value={customReason}
              onChange={(e) => setCustomReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm(false);
              }}
              placeholder="可选：补充自定义错因（多个用逗号隔开，如：特征向量忘单位化）..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            <input
              type="text"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm(false);
              }}
              placeholder="可选：给自己留一句考前复盘提醒（如：下次先看行和再展开）..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/80">
          <button
            type="button"
            onClick={() => handleConfirm(true)}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            跳过理由直接入库
          </button>
          <button
            type="button"
            onClick={() => handleConfirm(false)}
            style={{
              backgroundColor: 'var(--course-accent)',
              color: 'var(--course-accent-contrast)',
            }}
            className="rounded-xl px-4 py-2 text-xs font-semibold shadow-xs transition hover:opacity-90"
          >
            确认记录入库
          </button>
        </div>
      </div>
    </div>
  );
}

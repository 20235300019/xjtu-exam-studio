import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  FileCode2,
  FileDown,
  Printer,
  Square,
  X,
} from 'lucide-react';
import {
  formatQuestionRangeExpression,
  isHandwriteQuestion,
  parseQuestionRangeExpression,
  type ScheduledQuestionEntry,
} from '@/core/study-scheduler';
import type { AttemptRecord } from '@/types';

const TYPE_LABELS: Record<string, string> = {
  tf: '判断',
  choice: '单选',
  multi_choice: '多选',
  fill: '填空',
  calc: '计算',
  proof: '证明',
};

function buildPlainStemPreview(stem: string): string {
  return String(stem || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图]')
    .replace(/\$\$?/g, '')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CustomExportSelectModalProps {
  open: boolean;
  items: ScheduledQuestionEntry[];
  latestMap: Map<string, AttemptRecord>;
  initialSelectedIndexes: number[];
  onClose: () => void;
  onSaveOnly: (selectedIndexes: number[]) => void;
  onExport: (
    selectedIndexes: number[],
    mode: 'pure' | 'solution',
    asHtml?: boolean,
  ) => void;
}

/**
 * 打印机选页风格的「自定义导出选题」弹窗：
 * - 支持页码表达式输入（如 2-5, 8, 10）与下方勾选实时双向同步
 * - 支持一键快捷预设、题号答题卡圆块点选与题干缩略预览勾选
 * - 支持直接导出纯净手写 PDF / 含解析 PDF / HTML，或仅保存选题
 */
export function CustomExportSelectModal({
  open,
  items,
  latestMap,
  initialSelectedIndexes,
  onClose,
  onSaveOnly,
  onExport,
}: CustomExportSelectModalProps) {
  const [selectedSet, setSelectedSet] = useState<Set<number>>(new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [invalidTokens, setInvalidTokens] = useState<string[]>([]);

  // 打开弹窗时初始化勾选集合与页码表达式
  useEffect(() => {
    if (!open) return;
    const validInit = initialSelectedIndexes.filter(
      (n) => Number.isInteger(n) && n >= 1 && n <= items.length,
    );
    const nextSet = new Set(validInit);
    setSelectedSet(nextSet);
    setRangeInput(formatQuestionRangeExpression(nextSet));
    setInvalidTokens([]);
  }, [open, initialSelectedIndexes, items.length]);

  // Escape 关闭弹窗
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const presetIndexes = useMemo(() => {
    const unattempted: number[] = [];
    const mistakeOrStuck: number[] = [];
    const handwrite: number[] = [];
    const all: number[] = [];

    items.forEach((entry, idx) => {
      const no = idx + 1;
      all.push(no);
      const latest = latestMap.get(entry.question.id);
      if (!latest) {
        unattempted.push(no);
      } else if (latest.result !== 'correct') {
        mistakeOrStuck.push(no);
      }
      if (isHandwriteQuestion(entry.question)) {
        handwrite.push(no);
      }
    });

    return { unattempted, mistakeOrStuck, handwrite, all };
  }, [items, latestMap]);

  if (!open) return null;

  const totalCount = items.length;
  const selectedIndexes = Array.from(selectedSet).sort((a, b) => a - b);
  const selectedCount = selectedIndexes.length;

  const syncFromIndexes = (indexes: Iterable<number>) => {
    const nextSet = new Set(
      Array.from(indexes).filter((n) => Number.isInteger(n) && n >= 1 && n <= totalCount),
    );
    setSelectedSet(nextSet);
    setRangeInput(formatQuestionRangeExpression(nextSet));
    setInvalidTokens([]);
  };

  const handleToggleIndex = (no: number) => {
    const nextSet = new Set(selectedSet);
    if (nextSet.has(no)) {
      nextSet.delete(no);
    } else {
      nextSet.add(no);
    }
    syncFromIndexes(nextSet);
  };

  const handleRangeInputChange = (value: string) => {
    setRangeInput(value);
    const parsed = parseQuestionRangeExpression(value, totalCount);
    setSelectedSet(new Set(parsed.indexes));
    setInvalidTokens(parsed.invalidTokens);
  };

  return (
    <div
      data-pdf-ignore="true"
      className="no-print fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="自定义导出选题"
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200/90 bg-white shadow-2xl sm:rounded-3xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Printer className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                自定义导出选题
              </h3>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                像打印机选页一样勾选题目，导出时严格保留原卷题号
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 顶部页码输入 + 快捷预设区 */}
        <div className="space-y-2.5 border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5 dark:border-slate-800 dark:bg-slate-950/40">
          <div className="space-y-1.5">
            <label
              htmlFor="custom-export-range-input"
              className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
            >
              题号范围（支持逗号、顿号、空格与 - / ~ 连接）
            </label>
            <div className="relative flex items-center">
              <input
                id="custom-export-range-input"
                type="text"
                value={rangeInput}
                onChange={(e) => handleRangeInputChange(e.target.value)}
                placeholder="输入题号范围，例如：2-5, 8, 10"
                className="w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2 pr-16 text-xs font-medium text-slate-800 shadow-2xs outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-400"
              />
              {rangeInput && (
                <button
                  type="button"
                  onClick={() => syncFromIndexes([])}
                  className="absolute right-2 rounded-xl px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  清空
                </button>
              )}
            </div>
            {invalidTokens.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  已忽略无效或超界片段：{invalidTokens.join('、')}（有效范围 1~{totalCount}）
                </span>
              </div>
            )}
          </div>

          {/* 一键快捷预设胶囊 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => syncFromIndexes(presetIndexes.unattempted)}
              disabled={presetIndexes.unattempted.length === 0}
              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
            >
              仅未做 ({presetIndexes.unattempted.length})
            </button>
            <button
              type="button"
              onClick={() => syncFromIndexes(presetIndexes.mistakeOrStuck)}
              disabled={presetIndexes.mistakeOrStuck.length === 0}
              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-300 dark:hover:border-rose-700 dark:hover:bg-rose-950/50"
            >
              仅错题与卡顿 ({presetIndexes.mistakeOrStuck.length})
            </button>
            <button
              type="button"
              onClick={() => syncFromIndexes(presetIndexes.handwrite)}
              disabled={presetIndexes.handwrite.length === 0}
              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-300 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/50"
            >
              仅填空与大题 ({presetIndexes.handwrite.length})
            </button>
            <button
              type="button"
              onClick={() => syncFromIndexes(presetIndexes.all)}
              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              全选
            </button>
            <button
              type="button"
              onClick={() => syncFromIndexes([])}
              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              清空
            </button>
          </div>
        </div>

        {/* 双视图直观勾选区：上方题号圆块 + 下方题干缩略预览列表 */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 题号答题卡圆块 */}
          <div className="border-b border-slate-100 px-4 py-2.5 sm:px-5 dark:border-slate-800">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-400 dark:text-slate-500">
              <span>题号答题卡（点选/取消）</span>
              <span>共 {totalCount} 题</span>
            </div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto py-0.5">
              {items.map((entry, idx) => {
                const no = idx + 1;
                const checked = selectedSet.has(no);
                const latest = latestMap.get(entry.question.id);
                const isMistake = Boolean(latest && latest.result !== 'correct');
                return (
                  <button
                    key={entry.question.id}
                    type="button"
                    onClick={() => handleToggleIndex(no)}
                    aria-pressed={checked}
                    title={`第 ${no} 题 · ${TYPE_LABELS[entry.question.q_type] ?? entry.question.q_type}`}
                    className={`relative flex h-7 min-w-7 items-center justify-center rounded-xl px-1.5 text-xs font-bold transition ${
                      checked
                        ? 'bg-blue-600 text-white shadow-2xs ring-2 ring-blue-500/25'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    {no}
                    {isMistake && (
                      <span
                        className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ${
                          checked ? 'bg-amber-300' : 'bg-rose-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 题干缩略预览列表 */}
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3 sm:px-5">
            {items.map((entry, idx) => {
              const no = idx + 1;
              const q = entry.question;
              const checked = selectedSet.has(no);
              const latest = latestMap.get(q.id);
              const typeLabel = TYPE_LABELS[q.q_type] ?? q.q_type;
              const statusBadge = !latest
                ? {
                    text: '未做',
                    cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
                  }
                : latest.result === 'correct'
                  ? {
                      text: '已掌握',
                      cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
                    }
                  : {
                      text: latest.result === 'wrong' ? '错题' : '卡顿',
                      cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
                    };
              const previewText = buildPlainStemPreview(q.stem);

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => handleToggleIndex(no)}
                  className={`flex w-full items-start gap-2.5 rounded-2xl border px-3 py-2 text-left transition ${
                    checked
                      ? 'border-blue-300 bg-blue-50/70 dark:border-blue-800 dark:bg-blue-950/30'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="mt-0.5 shrink-0 text-blue-600 dark:text-blue-400">
                    {checked ? (
                      <CheckSquare className="h-4 w-4" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        第 {no} 题
                      </span>
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {typeLabel}
                      </span>
                      <span className={`rounded-md px-1.5 py-0.5 font-semibold ${statusBadge.cls}`}>
                        {statusBadge.text}
                      </span>
                      {q.knowledge_point && (
                        <span className="max-w-44 truncate rounded-md bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                          {q.knowledge_point}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                      {previewText || '（无题干文本）'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            已选{' '}
            <span className="font-bold text-blue-600 dark:text-blue-400">{selectedCount}</span> /{' '}
            {totalCount} 题
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => onSaveOnly(selectedIndexes)}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Check className="h-3.5 w-3.5" />
              仅保存选题
            </button>
            <button
              type="button"
              onClick={() => onExport(selectedIndexes, 'pure', true)}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
              HTML
            </button>
            <button
              type="button"
              onClick={() => onExport(selectedIndexes, 'solution', false)}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileDown className="h-3.5 w-3.5" />
              含解析 PDF
            </button>
            <button
              type="button"
              onClick={() => onExport(selectedIndexes, 'pure', false)}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileDown className="h-3.5 w-3.5" />
              导出纯净手写 PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

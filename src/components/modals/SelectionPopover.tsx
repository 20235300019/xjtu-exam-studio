import { useEffect, useState } from 'react';
import { ClipboardCopy, Sparkles } from 'lucide-react';
import { buildGeminiQaArchivePrompt, copyTextPreservingGesture } from '@/services/gemini-collab';
import { db } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { QuestionRecord } from '@/types';

interface PopoverPos {
  x: number;
  y: number;
  text: string;
  questionId: string | null;
}

interface SelectionPopoverProps {
  onAskAi: (payload: { selectedText: string; question: QuestionRecord | null }) => void;
}

/**
 * 全局划词「✨ 问 AI / 📋 复制上下文提问」浮动条
 * 兼容桌面端鼠标划词与 iPad Safari 长按选词
 */
export function SelectionPopover({ onAskAi }: SelectionPopoverProps) {
  const { activeCourseId, showToast } = useAppStore();
  const [pop, setPop] = useState<PopoverPos | null>(null);

  useEffect(() => {
    const updateSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setPop(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2 || text.length > 600) {
        setPop(null);
        return;
      }

      // 忽略输入框/弹窗内的划选
      const anchorEl =
        sel.anchorNode instanceof HTMLElement
          ? sel.anchorNode
          : sel.anchorNode?.parentElement ?? null;
      if (!anchorEl) return;
      if (anchorEl.closest('input, textarea, [role="dialog"], .selection-popover-root')) {
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const qCard = anchorEl.closest<HTMLElement>('[data-question-id]');
      const questionId = qCard?.dataset.questionId ?? null;

      setPop({
        x: Math.min(window.innerWidth - 150, Math.max(120, rect.left + rect.width / 2)),
        y: Math.max(58, rect.top - 10),
        text,
        questionId,
      });
    };

    const handleMouseUp = () => setTimeout(updateSelection, 30);
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setPop(null);
    };

    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('touchend', handleMouseUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('touchend', handleMouseUp);
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, []);

  if (!pop) return null;

  const resolveQuestion = async (): Promise<QuestionRecord | null> => {
    if (!pop.questionId) return null;
    return (await db.questions.get(pop.questionId)) ?? null;
  };

  const handleAskClick = async () => {
    const q = await resolveQuestion();
    const selectedText = pop.text;
    setPop(null);
    window.getSelection()?.removeAllRanges();
    onAskAi({ selectedText, question: q });
  };

  const handleCopyClick = async () => {
    const q = await resolveQuestion();
    const course = activeCourseId ? await db.courses.get(activeCourseId) : undefined;
    const text = buildGeminiQaArchivePrompt({
      courseName: course?.name ?? '',
      question: q,
      selectedText: pop.text,
    });
    const res = copyTextPreservingGesture(text);
    const asyncOk = res.asyncCopyPromise ? await res.asyncCopyPromise : false;
    if (res.syncCopied || asyncOk) {
      showToast('已复制划词上下文提问（含归档模板），可粘贴到 Gemini！', 'success');
    } else {
      showToast('请点击「✨ 问 AI」在弹窗内一键复制', 'info');
    }
    setPop(null);
  };

  return (
    <div
      className="selection-popover-root no-print fixed z-40 -translate-x-1/2 -translate-y-full"
      style={{ left: `${pop.x}px`, top: `${pop.y}px` }}
    >
      <div className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 p-1 text-xs text-white shadow-xl">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleAskClick}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-500"
        >
          <Sparkles className="h-3.5 w-3.5" />
          问 AI
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCopyClick}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-slate-200 hover:bg-slate-800"
        >
          <ClipboardCopy className="h-3.5 w-3.5" />
          复制上下文
        </button>
      </div>
    </div>
  );
}

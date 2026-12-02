import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { buildGeminiQaArchivePrompt } from '@/services/gemini-collab';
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
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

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
          className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
        >
          <Sparkles className="h-3.5 w-3.5" />
          问 AI
        </button>
        <CopyButton
          text={async () => {
            const q = await resolveQuestion();
            const course = activeCourseId ? await db.courses.get(activeCourseId) : undefined;
            return buildGeminiQaArchivePrompt({
              courseName: course?.name ?? '',
              question: q,
              selectedText: pop.text,
            });
          }}
          label="复制上下文"
          copiedLabel="已复制"
          onMouseDown={(e) => e.preventDefault()}
          onCopied={() => {
            showToast('已复制划词上下文提问（含归档模板），可粘贴到 Gemini！', 'success');
            if (closeTimerRef.current !== null) {
              window.clearTimeout(closeTimerRef.current);
            }
            closeTimerRef.current = window.setTimeout(() => {
              setPop(null);
            }, 650);
          }}
          onError={() => {
            showToast('请点击「✨ 问 AI」在弹窗内一键复制', 'info');
          }}
          className="rounded-lg px-2.5 data-[status=idle]:border-transparent data-[status=idle]:bg-slate-800 data-[status=idle]:text-slate-100 data-[status=idle]:hover:bg-slate-700 data-[status=idle]:hover:text-white"
        />
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { buildGeminiQaArchivePrompt } from '@/services/gemini-collab';
import { db } from '@/storage';
import { detectPlatform } from '@/storage/platform';
import { useAppStore } from '@/stores/useAppStore';
import type { QuestionRecord } from '@/types';

type PopoverPlacement = 'above' | 'below' | 'dock';

interface PopoverPos {
  x: number;
  y: number;
  placement: PopoverPlacement;
  text: string;
  questionId: string | null;
}

interface SelectionPopoverProps {
  onAskAi: (payload: { selectedText: string; question: QuestionRecord | null }) => void;
}

function isTouchOrIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (detectPlatform().isIOS) return true;
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches);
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
    let selectionDebounceTimer: number | null = null;
    let pointerTriggerTimer: number | null = null;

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

      if (sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const qCard = anchorEl.closest<HTMLElement>('[data-question-id]');
      const questionId = qCard?.dataset.questionId ?? null;

      const horizontalPad = Math.min(140, Math.floor(window.innerWidth * 0.35));
      const clampedX = Math.min(
        window.innerWidth - horizontalPad,
        Math.max(horizontalPad, rect.left + rect.width / 2),
      );

      if (isTouchOrIOSDevice()) {
        // 触屏 / iPadOS：系统原生菜单占据选区正上方，浮条优先避让到选区正下方；底部空间不足时降级到底部胶囊上方居中停靠
        const belowTop = rect.bottom + 18;
        const hasSpaceBelow = belowTop + 72 <= window.innerHeight - 90;
        setPop({
          x: clampedX,
          y: belowTop,
          placement: hasSpaceBelow ? 'below' : 'dock',
          text,
          questionId,
        });
      } else {
        setPop({
          x: clampedX,
          y: Math.max(58, rect.top - 10),
          placement: 'above',
          text,
          questionId,
        });
      }
    };

    const handlePointerUp = () => {
      if (pointerTriggerTimer !== null) {
        window.clearTimeout(pointerTriggerTimer);
      }
      pointerTriggerTimer = window.setTimeout(updateSelection, 30);
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        if (selectionDebounceTimer !== null) {
          window.clearTimeout(selectionDebounceTimer);
          selectionDebounceTimer = null;
        }
        setPop(null);
        return;
      }
      // iPad 拖动选区水滴手柄时防抖 120ms 平滑同步浮条位置
      if (selectionDebounceTimer !== null) {
        window.clearTimeout(selectionDebounceTimer);
      }
      selectionDebounceTimer = window.setTimeout(updateSelection, 120);
    };

    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('touchend', handlePointerUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      if (selectionDebounceTimer !== null) window.clearTimeout(selectionDebounceTimer);
      if (pointerTriggerTimer !== null) window.clearTimeout(pointerTriggerTimer);
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('touchend', handlePointerUp);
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

  const positionClass =
    pop.placement === 'dock'
      ? 'left-1/2 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] -translate-x-1/2'
      : pop.placement === 'below'
        ? '-translate-x-1/2'
        : '-translate-x-1/2 -translate-y-full';

  const positionStyle =
    pop.placement === 'dock' ? undefined : { left: `${pop.x}px`, top: `${pop.y}px` };

  return (
    <div
      className={`selection-popover-root no-print fixed z-40 transition-[top,left] duration-100 ${positionClass}`}
      style={positionStyle}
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

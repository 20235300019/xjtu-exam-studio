import type { AttemptResult, QuestionType } from '@/types';

/** 单题计时封顶时长（秒）：30 分钟，防止挂机或忘关页面污染统计 */
export const MAX_QUESTION_DURATION_SECONDS = 1800;

export interface FocusTimerState {
  accumulatedMs: number;
  startedAtMs: number | null;
  isPaused: boolean;
  maxSeconds: number;
}

/** 创建并立即启动单题计时器 */
export function createFocusTimer(
  nowMs = Date.now(),
  maxSeconds = MAX_QUESTION_DURATION_SECONDS,
): FocusTimerState {
  return {
    accumulatedMs: 0,
    startedAtMs: nowMs,
    isPaused: false,
    maxSeconds: Math.max(1, Math.floor(maxSeconds)),
  };
}

/** 暂停计时器（如页面切到后台 visibilityState === 'hidden' 或打开弹窗时） */
export function pauseFocusTimer(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  if (state.isPaused || state.startedAtMs === null) {
    return state.isPaused ? state : { ...state, isPaused: true, startedAtMs: null };
  }
  const delta = Math.max(0, nowMs - state.startedAtMs);
  const maxMs = state.maxSeconds * 1000;
  return {
    ...state,
    accumulatedMs: Math.min(maxMs, state.accumulatedMs + delta),
    startedAtMs: null,
    isPaused: true,
  };
}

/** 恢复计时器（回到前台时） */
export function resumeFocusTimer(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  if (!state.isPaused && state.startedAtMs !== null) {
    return state;
  }
  return {
    ...state,
    startedAtMs: nowMs,
    isPaused: false,
  };
}

/** 切题时重置计时器 */
export function resetFocusTimer(
  nowMs = Date.now(),
  maxSeconds = MAX_QUESTION_DURATION_SECONDS,
): FocusTimerState {
  return createFocusTimer(nowMs, maxSeconds);
}

/** 获取当前已用时长（秒，向下取整并受 maxSeconds 上限封顶） */
export function getFocusTimerSeconds(state: FocusTimerState, nowMs = Date.now()): number {
  const runningMs =
    !state.isPaused && state.startedAtMs !== null ? Math.max(0, nowMs - state.startedAtMs) : 0;
  const totalSeconds = Math.floor((state.accumulatedMs + runningMs) / 1000);
  return Math.max(0, Math.min(state.maxSeconds, totalSeconds));
}

/** 将秒数格式化为 MM:SS 时钟字符串 */
export function formatDurationClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 判定当前作答档位是否需要弹出错因胶囊弹窗
 * - correct：不弹窗直接入库
 * - careless：当开启 skipCarelessReasonModal 时跳过弹窗直接入库
 * - partial / wrong：始终弹窗记录错因
 */
export function shouldOpenReasonModal(
  result: AttemptResult,
  skipCarelessReasonModal: boolean,
): boolean {
  if (result === 'correct') return false;
  if (result === 'careless') return !skipCarelessReasonModal;
  return true;
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

/** 判断事件目标是否处于可编辑输入态（input / textarea / select / contenteditable） */
export function isEditableEventTarget(target: EditableTargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  const attr = target.getAttribute?.('contenteditable');
  return attr === '' || attr === 'true' || attr === 'plaintext-only';
}

export type FocusShortcutAction =
  | { type: 'record_result'; result: AttemptResult }
  | { type: 'pick_option'; optionIndex: number }
  | { type: 'toggle_solution' }
  | { type: 'prev_question' }
  | { type: 'next_question' }
  | { type: 'exit' };

export interface FocusShortcutInput {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  hasOpenModal?: boolean;
  isEditableTarget?: boolean;
  questionType?: QuestionType;
  optionCount?: number;
}

const OPTION_KEY_INDEX: Record<string, number> = {
  a: 0,
  b: 1,
  c: 2,
  d: 3,
};

/** 桌面专注模式键盘快捷键映射纯函数 */
export function resolveFocusShortcutAction(
  input: FocusShortcutInput,
): FocusShortcutAction | null {
  if (input.hasOpenModal || input.isEditableTarget) return null;
  if (input.ctrlKey || input.metaKey || input.altKey) return null;

  const key = input.key;
  if (key === 'Escape') return { type: 'exit' };
  if (key === 'ArrowLeft') return { type: 'prev_question' };
  if (key === 'ArrowRight') return { type: 'next_question' };
  if (key === ' ' || input.code === 'Space') return { type: 'toggle_solution' };

  if (key === '1') return { type: 'record_result', result: 'correct' };
  if (key === '2') return { type: 'record_result', result: 'careless' };
  if (key === '3') return { type: 'record_result', result: 'partial' };
  if (key === '4') return { type: 'record_result', result: 'wrong' };

  const lower = key.toLowerCase();
  const isOptionType =
    input.questionType === 'choice' ||
    input.questionType === 'multi_choice' ||
    input.questionType === 'tf';
  const count = input.optionCount ?? 0;

  if (isOptionType && count > 0) {
    if (lower in OPTION_KEY_INDEX) {
      const idx = OPTION_KEY_INDEX[lower];
      if (idx < count) return { type: 'pick_option', optionIndex: idx };
    }
    if (input.questionType === 'tf') {
      if (lower === 't' && count >= 1) return { type: 'pick_option', optionIndex: 0 };
      if (lower === 'f' && count >= 2) return { type: 'pick_option', optionIndex: 1 };
    }
  }

  return null;
}

/** 触控水平滑动切题判定（仅当水平位移足够大且显著大于垂直位移时触发） */
export function resolveSwipeDirection(
  dx: number,
  dy: number,
  minDistance = 56,
): 'prev' | 'next' | null {
  if (Math.abs(dx) < minDistance) return null;
  if (Math.abs(dx) <= Math.abs(dy) * 1.4) return null;
  return dx > 0 ? 'prev' : 'next';
}

/**
 * 轻量场景触发式单次微提示（基于 localStorage 记录已展示 key，每条全生命周期只触发 1 次）
 */

export type ContextualHintId = 'solution_select_ask_ai' | 'mistake_auto_collected';

export const CONTEXTUAL_HINT_STORAGE_PREFIX = 'xjtu_exam_contextual_hint_v1::';

export const CONTEXTUAL_HINTS: Record<ContextualHintId, string> = {
  solution_select_ask_ai: '💡 小技巧：长按或划选解析中的任意文字，可直接「问 AI」',
  mistake_auto_collected: '已自动收入错题本，周末查漏补缺卷会自动汇总重练',
};

export interface HintStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultHintStorage(): HintStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 忽略隐私模式或受限环境下的 localStorage 访问异常
  }
  return null;
}

/**
 * 尝试消费一次场景微提示：首次调用返回提示文案并记录已展示；后续调用返回 null。
 */
export function tryConsumeContextualHint(
  hintId: ContextualHintId,
  storage: HintStorageLike | null = getDefaultHintStorage(),
): string | null {
  const storageKey = `${CONTEXTUAL_HINT_STORAGE_PREFIX}${hintId}`;
  if (storage) {
    try {
      if (storage.getItem(storageKey)) {
        return null;
      }
      storage.setItem(storageKey, '1');
    } catch {
      return null;
    }
  } else {
    return null;
  }
  return CONTEXTUAL_HINTS[hintId] ?? null;
}

/**
 * 在适当时机通过温和 Toast 展示单次微提示。
 */
export function triggerContextualHintOnce(
  hintId: ContextualHintId,
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void,
  storage?: HintStorageLike | null,
): boolean {
  const message = tryConsumeContextualHint(hintId, storage);
  if (!message) return false;
  showToast(message, 'info');
  return true;
}

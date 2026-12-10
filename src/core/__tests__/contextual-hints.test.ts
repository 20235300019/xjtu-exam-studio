import { describe, expect, it, vi } from 'vitest';
import {
  CONTEXTUAL_HINTS,
  CONTEXTUAL_HINT_STORAGE_PREFIX,
  triggerContextualHintOnce,
  tryConsumeContextualHint,
  type HintStorageLike,
} from '../contextual-hints';

function createMemoryStorage(): HintStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('contextual-hints', () => {
  it('每条微提示在全生命周期内仅触发一次且互不干扰', () => {
    const storage = createMemoryStorage();

    expect(tryConsumeContextualHint('solution_select_ask_ai', storage)).toBe(
      CONTEXTUAL_HINTS.solution_select_ask_ai,
    );
    expect(tryConsumeContextualHint('solution_select_ask_ai', storage)).toBeNull();

    // 另一条提示仍可独立触发一次
    expect(tryConsumeContextualHint('mistake_auto_collected', storage)).toBe(
      CONTEXTUAL_HINTS.mistake_auto_collected,
    );
    expect(tryConsumeContextualHint('mistake_auto_collected', storage)).toBeNull();

    expect(storage.getItem(`${CONTEXTUAL_HINT_STORAGE_PREFIX}solution_select_ask_ai`)).toBe('1');
    expect(storage.getItem(`${CONTEXTUAL_HINT_STORAGE_PREFIX}mistake_auto_collected`)).toBe('1');
  });

  it('triggerContextualHintOnce 仅首次调用 showToast', () => {
    const storage = createMemoryStorage();
    const showToast = vi.fn();

    const first = triggerContextualHintOnce('solution_select_ask_ai', showToast, storage);
    const second = triggerContextualHintOnce('solution_select_ask_ai', showToast, storage);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(CONTEXTUAL_HINTS.solution_select_ask_ai, 'info');
  });

  it('storage 缺失或读写抛错时安全降级且不崩溃', () => {
    const showToast = vi.fn();
    expect(tryConsumeContextualHint('mistake_auto_collected', null)).toBeNull();
    expect(triggerContextualHintOnce('mistake_auto_collected', showToast, null)).toBe(false);

    const brokenStorage: HintStorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(tryConsumeContextualHint('solution_select_ask_ai', brokenStorage)).toBeNull();
    expect(triggerContextualHintOnce('solution_select_ask_ai', showToast, brokenStorage)).toBe(
      false,
    );
    expect(showToast).not.toHaveBeenCalled();
  });
});

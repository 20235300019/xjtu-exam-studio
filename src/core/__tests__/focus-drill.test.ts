import { describe, expect, it } from 'vitest';
import {
  createFocusTimer,
  formatDurationClock,
  getFocusTimerSeconds,
  isEditableEventTarget,
  MAX_QUESTION_DURATION_SECONDS,
  pauseFocusTimer,
  resetFocusTimer,
  resolveFocusShortcutAction,
  resolveSwipeDirection,
  resumeFocusTimer,
  shouldOpenReasonModal,
} from '@/core/focus-drill';

describe('focus-drill timer', () => {
  it('accumulates duration across pause/resume and resets cleanly', () => {
    let timer = createFocusTimer(1_000);
    expect(getFocusTimerSeconds(timer, 13_400)).toBe(12);

    timer = pauseFocusTimer(timer, 15_000);
    expect(timer.isPaused).toBe(true);
    // 暂停期间时间不再增长
    expect(getFocusTimerSeconds(timer, 60_000)).toBe(14);

    timer = resumeFocusTimer(timer, 60_000);
    expect(timer.isPaused).toBe(false);
    expect(getFocusTimerSeconds(timer, 66_200)).toBe(20);

    timer = resetFocusTimer(100_000);
    expect(getFocusTimerSeconds(timer, 100_800)).toBe(0);
    expect(getFocusTimerSeconds(timer, 103_100)).toBe(3);
  });

  it('caps single-question duration at MAX_QUESTION_DURATION_SECONDS (1800s)', () => {
    let timer = createFocusTimer(0);
    const farFuture = (MAX_QUESTION_DURATION_SECONDS + 500) * 1000;
    expect(getFocusTimerSeconds(timer, farFuture)).toBe(MAX_QUESTION_DURATION_SECONDS);

    timer = pauseFocusTimer(timer, farFuture);
    timer = resumeFocusTimer(timer, farFuture + 10_000);
    expect(getFocusTimerSeconds(timer, farFuture + 50_000)).toBe(MAX_QUESTION_DURATION_SECONDS);
  });

  it('formats duration as MM:SS', () => {
    expect(formatDurationClock(0)).toBe('00:00');
    expect(formatDurationClock(9)).toBe('00:09');
    expect(formatDurationClock(125)).toBe('02:05');
    expect(formatDurationClock(1800)).toBe('30:00');
  });
});

describe('shouldOpenReasonModal', () => {
  it('skips modal for correct always and for careless only when enabled', () => {
    expect(shouldOpenReasonModal('correct', false)).toBe(false);
    expect(shouldOpenReasonModal('correct', true)).toBe(false);

    expect(shouldOpenReasonModal('careless', false)).toBe(true);
    expect(shouldOpenReasonModal('careless', true)).toBe(false);

    expect(shouldOpenReasonModal('partial', true)).toBe(true);
    expect(shouldOpenReasonModal('wrong', true)).toBe(true);
  });
});

describe('focus-drill keyboard shortcuts', () => {
  it('maps 1-4, Space, ArrowLeft/Right, and Escape', () => {
    expect(resolveFocusShortcutAction({ key: '1' })).toEqual({
      type: 'record_result',
      result: 'correct',
    });
    expect(resolveFocusShortcutAction({ key: '2' })).toEqual({
      type: 'record_result',
      result: 'careless',
    });
    expect(resolveFocusShortcutAction({ key: '3' })).toEqual({
      type: 'record_result',
      result: 'partial',
    });
    expect(resolveFocusShortcutAction({ key: '4' })).toEqual({
      type: 'record_result',
      result: 'wrong',
    });
    expect(resolveFocusShortcutAction({ key: ' ', code: 'Space' })).toEqual({
      type: 'toggle_solution',
    });
    expect(resolveFocusShortcutAction({ key: 'ArrowLeft' })).toEqual({ type: 'prev_question' });
    expect(resolveFocusShortcutAction({ key: 'ArrowRight' })).toEqual({ type: 'next_question' });
    expect(resolveFocusShortcutAction({ key: 'Escape' })).toEqual({ type: 'exit' });
  });

  it('maps A-D for choice/multi_choice and A/B/T/F for tf questions', () => {
    expect(
      resolveFocusShortcutAction({ key: 'a', questionType: 'choice', optionCount: 4 }),
    ).toEqual({ type: 'pick_option', optionIndex: 0 });
    expect(
      resolveFocusShortcutAction({ key: 'D', questionType: 'multi_choice', optionCount: 4 }),
    ).toEqual({ type: 'pick_option', optionIndex: 3 });
    expect(
      resolveFocusShortcutAction({ key: 'd', questionType: 'choice', optionCount: 2 }),
    ).toBeNull();
    expect(resolveFocusShortcutAction({ key: 't', questionType: 'tf', optionCount: 2 })).toEqual({
      type: 'pick_option',
      optionIndex: 0,
    });
    expect(resolveFocusShortcutAction({ key: 'F', questionType: 'tf', optionCount: 2 })).toEqual({
      type: 'pick_option',
      optionIndex: 1,
    });
    expect(resolveFocusShortcutAction({ key: 'a', questionType: 'calc', optionCount: 0 })).toBeNull();
  });

  it('ignores shortcuts when modal is open, target is editable, or modifier key is held', () => {
    expect(resolveFocusShortcutAction({ key: '1', hasOpenModal: true })).toBeNull();
    expect(resolveFocusShortcutAction({ key: 'Escape', isEditableTarget: true })).toBeNull();
    expect(resolveFocusShortcutAction({ key: '1', ctrlKey: true })).toBeNull();
    expect(resolveFocusShortcutAction({ key: 'ArrowRight', metaKey: true })).toBeNull();
    expect(resolveFocusShortcutAction({ key: 'a', altKey: true, questionType: 'choice', optionCount: 4 })).toBeNull();

    expect(isEditableEventTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON' })).toBe(false);
  });
});

describe('resolveSwipeDirection', () => {
  it('detects horizontal swipes only when displacement and ratio exceed thresholds', () => {
    expect(resolveSwipeDirection(-80, 10)).toBe('next');
    expect(resolveSwipeDirection(90, -15)).toBe('prev');
    expect(resolveSwipeDirection(30, 0)).toBeNull();
    expect(resolveSwipeDirection(80, 75)).toBeNull();
  });
});

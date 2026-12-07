import { describe, expect, it } from 'vitest';
import { canUseIntersectionObserver } from '@/components/math/RichText';
import {
  buildLatestAttemptMap,
  buildMistakeEntries,
  computeCourseMasteryStats,
} from '@/hooks/useCourseData';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import type { AttemptRecord, QuestionRecord } from '@/types';

const makeAttempt = (
  id: string,
  questionId: string,
  result: AttemptRecord['result'],
  createdAt: string,
): AttemptRecord => ({
  id,
  device_id: 'dev-test',
  course_id: 'demo-math',
  question_id: questionId,
  mode: 'online_quiz',
  result,
  error_tags: [],
  feedback: '',
  created_at: createdAt,
});

describe('useCourseData 数据聚合与懒渲染降级单测', () => {
  const questions: QuestionRecord[] = DEMO_COURSE_PACK.questions.slice(0, 3).map((q, idx) => ({
    ...q,
    course_id: 'demo-math',
    exam_type: idx === 0 ? 'final' : 'midterm',
  }));

  it('buildLatestAttemptMap 仅保留每道题按时间倒序的第一条作答记录', () => {
    const attemptsDesc = [
      makeAttempt('a2', questions[0].id, 'correct', '2026-12-07T10:00:00Z'),
      makeAttempt('a1', questions[0].id, 'wrong', '2026-12-06T10:00:00Z'),
      makeAttempt('b1', questions[1].id, 'partial', '2026-12-07T09:00:00Z'),
    ];
    const latest = buildLatestAttemptMap(attemptsDesc);
    expect(latest.size).toBe(2);
    expect(latest.get(questions[0].id)?.id).toBe('a2');
    expect(latest.get(questions[0].id)?.result).toBe('correct');
    expect(latest.get(questions[1].id)?.result).toBe('partial');
  });

  it('computeCourseMasteryStats 准确计算覆盖率、掌握数、错题数与期末题完成度', () => {
    const attemptsDesc = [
      makeAttempt('a2', questions[0].id, 'correct', '2026-12-07T10:00:00Z'),
      makeAttempt('b1', questions[1].id, 'wrong', '2026-12-07T09:00:00Z'),
    ];
    const latestMap = buildLatestAttemptMap(attemptsDesc);
    const stats = computeCourseMasteryStats(questions, latestMap);

    expect(stats).toEqual({
      totalCount: 3,
      doneCount: 2,
      masteredCount: 1,
      mistakeCount: 1,
      finalTotal: 1,
      finalDone: 1,
      coveragePct: 67,
    });
  });

  it('buildMistakeEntries 过滤纯全对题目并按严重度权重降序排列', () => {
    const attemptsDesc = [
      // q0: 曾错一次但最新已对 -> 仍进入错题本（权重较低）
      makeAttempt('a2', questions[0].id, 'correct', '2026-12-07T10:00:00Z'),
      makeAttempt('a1', questions[0].id, 'careless', '2026-12-06T10:00:00Z'),
      // q1: 连续两次 wrong -> 高危错题
      makeAttempt('b2', questions[1].id, 'wrong', '2026-12-07T11:00:00Z'),
      makeAttempt('b1', questions[1].id, 'wrong', '2026-12-06T11:00:00Z'),
      // q2: 一次即对 -> 不进入错题本
      makeAttempt('c1', questions[2].id, 'correct', '2026-12-07T12:00:00Z'),
    ];

    const entries = buildMistakeEntries(questions, attemptsDesc);
    expect(entries).toHaveLength(2);
    expect(entries[0].question.id).toBe(questions[1].id);
    expect(entries[1].question.id).toBe(questions[0].id);
  });

  it('canUseIntersectionObserver 在无浏览器 DOM 环境下安全返回 false 以触发即时渲染降级', () => {
    expect(canUseIntersectionObserver()).toBe(false);
  });
});

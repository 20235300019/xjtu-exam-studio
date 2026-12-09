import { describe, expect, it } from 'vitest';
import { generateAutoStudyPlans, resolvePlanSelection } from '../index';
import type { ChapterRecord, CourseRecord, QuestionRecord, StudyPlanRecord } from '../../types';

function makePlan(id: string, courseId: string, weekNo: number, daySlot = 'D1'): StudyPlanRecord {
  return {
    id,
    course_id: courseId,
    week_no: weekNo,
    day_slot: daySlot as StudyPlanRecord['day_slot'],
    plan_type: 'weekday',
    title: `W${weekNo} ${daySlot}`,
    est_minutes: 30,
    items: [],
  };
}

describe('resolvePlanSelection', () => {
  it('跨周跳转时保持目标 planId 并同步对应周次', () => {
    const plans = [
      makePlan('CA-W11-D1', 'calc', 11, 'D1'),
      makePlan('CA-W13-D2', 'calc', 13, 'D2'),
    ];
    const res = resolvePlanSelection({
      isReady: true,
      plans,
      selectedPlanId: 'CA-W13-D2',
    });
    expect(res).toEqual({
      shouldUpdateSelection: false,
      nextSelectedPlanId: 'CA-W13-D2',
      nextSelectedWeek: 13,
    });
  });

  it('异步加载中 (isReady=false) 不覆写 selectedPlanId', () => {
    const res = resolvePlanSelection({
      isReady: false,
      plans: [],
      selectedPlanId: 'CA-W13-D2',
    });
    expect(res).toEqual({
      shouldUpdateSelection: false,
      nextSelectedPlanId: 'CA-W13-D2',
      nextSelectedWeek: null,
    });
  });

  it('跨学科跳转旧课数据残留 (isReady=false) 时不覆写新课 selectedPlanId', () => {
    const staleOldCoursePlans = [
      makePlan('CA-W11-D1', 'calc', 11, 'D1'),
      makePlan('CA-W11-D2', 'calc', 11, 'D2'),
    ];
    const res = resolvePlanSelection({
      isReady: false,
      plans: staleOldCoursePlans,
      selectedPlanId: 'LA-W13-D2',
    });
    expect(res).toEqual({
      shouldUpdateSelection: false,
      nextSelectedPlanId: 'LA-W13-D2',
      nextSelectedWeek: null,
    });
  });

  it('数据就绪且 selectedPlanId 为空或不属当前课时回退到 plans[0]', () => {
    const plans = [
      makePlan('LA-W11-D1', 'linear', 11, 'D1'),
      makePlan('LA-W11-D2', 'linear', 11, 'D2'),
    ];
    const resEmpty = resolvePlanSelection({
      isReady: true,
      plans,
      selectedPlanId: null,
    });
    expect(resEmpty).toEqual({
      shouldUpdateSelection: true,
      nextSelectedPlanId: 'LA-W11-D1',
      nextSelectedWeek: 11,
    });

    const resMismatch = resolvePlanSelection({
      isReady: true,
      plans,
      selectedPlanId: 'CA-W13-D2',
    });
    expect(resMismatch).toEqual({
      shouldUpdateSelection: true,
      nextSelectedPlanId: 'LA-W11-D1',
      nextSelectedWeek: 11,
    });
  });

  it('带 startWeek 的自动分周计划可精准匹配目标周任务', () => {
    const course: CourseRecord = {
      id: 'prob',
      name: '概率论与数理统计',
      short_code: 'PR',
      color: '#2563eb',
    };
    const chapters: ChapterRecord[] = [
      { id: 'c1', course_id: 'prob', title: '随机事件与概率', order_no: 1 },
      { id: 'c2', course_id: 'prob', title: '随机变量及其分布', order_no: 2 },
    ];
    const questions: QuestionRecord[] = Array.from({ length: 18 }, (_, i) => ({
      id: `q-${i + 1}`,
      course_id: 'prob',
      chapter_id: i < 9 ? 'c1' : 'c2',
      title: `第${i + 1}题`,
      source_type: 'exercise',
      difficulty: 2,
    }));

    const autoPlans = generateAutoStudyPlans(course, chapters, questions, {
      startWeek: 11,
    });
    expect(autoPlans.length).toBeGreaterThan(0);
    expect(autoPlans[0].week_no).toBe(11);

    const target = autoPlans.find((p) => p.week_no > 11) ?? autoPlans[autoPlans.length - 1];
    const res = resolvePlanSelection({
      isReady: true,
      plans: autoPlans,
      selectedPlanId: target.id,
    });
    expect(res.shouldUpdateSelection).toBe(false);
    expect(res.nextSelectedPlanId).toBe(target.id);
    expect(res.nextSelectedWeek).toBe(target.week_no);
  });
});

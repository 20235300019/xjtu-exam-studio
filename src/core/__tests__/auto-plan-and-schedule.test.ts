import { describe, expect, it } from 'vitest';
import {
  buildAiTimetablePrompt,
  generateAutoStudyPlans,
  generateSmartScheduleFromCourses,
  parseAiScheduleJson,
  parseIcsTimetable,
} from '@/core';
import type { ChapterRecord, InstalledCourseRecord, QuestionRecord } from '@/types';

const makeCourse = (overrides: Partial<InstalledCourseRecord> = {}): InstalledCourseRecord => ({
  id: 'calc3',
  code: 'MATH101',
  name: '高等数学 III',
  short_name: '高数 III',
  color: '#1B234E',
  default_mode: 'hybrid',
  weekly_days: 3,
  weekday_minutes: 45,
  weekend_minutes: 60,
  exam_window: '第17周',
  schedule_note: '',
  aliases: ['高数', '高等数学'],
  pack_id: 'calc3-pack',
  version: '1.0.0',
  author: 'Test',
  description: '',
  installed_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeQuestion = (
  id: string,
  chapterNo: number,
  difficulty = 2,
  frequency = 3,
): QuestionRecord => ({
  id,
  course_id: 'calc3',
  chapter_no: chapterNo,
  knowledge_point: `考点-${chapterNo}`,
  q_type: 'calc',
  source_year: '2024',
  source_detail: '期末',
  exam_type: 'final',
  frequency,
  similar_sources: '',
  difficulty,
  estimated_minutes: 6,
  stem: `题目 ${id}`,
  options: null,
  answer: '略',
  analysis: '略',
  is_mock_reserved: false,
  tags: [],
});

const makeChapters = (): ChapterRecord[] => [
  {
    key: 'calc3::1',
    course_id: 'calc3',
    chapter_no: 1,
    title: '极限与连续',
    subtitle: '',
    exam_weight: 4,
    planned_weeks: '',
    key_points_summary: '',
  },
  {
    key: 'calc3::2',
    course_id: 'calc3',
    chapter_no: 2,
    title: '一元微分学',
    subtitle: '',
    exam_weight: 5,
    planned_weeks: '',
    key_points_summary: '',
  },
  {
    key: 'calc3::3',
    course_id: 'calc3',
    chapter_no: 3,
    title: '积分学',
    subtitle: '',
    exam_weight: 5,
    planned_weeks: '',
    key_points_summary: '',
  },
];

describe('自动分周计划引擎 generateAutoStudyPlans', () => {
  it('题库为空时返回空数组', () => {
    expect(generateAutoStudyPlans(makeCourse(), makeChapters(), [])).toEqual([]);
  });

  it('按章节顺序、难度梯度与 weekly_days 稳定生成确定性计划并覆盖全部题目', () => {
    const questions: QuestionRecord[] = [];
    for (let i = 1; i <= 35; i++) {
      const ch = i <= 12 ? 1 : i <= 24 ? 2 : 3;
      const diff = (i % 4) + 1;
      const freq = 5 - (i % 3);
      questions.push(makeQuestion(`Q-${String(i).padStart(2, '0')}`, ch, diff, freq));
    }

    const plansA = generateAutoStudyPlans(makeCourse(), makeChapters(), questions);
    const plansB = generateAutoStudyPlans(makeCourse(), makeChapters(), questions);

    expect(plansA.length).toBeGreaterThan(0);
    expect(plansA.map((p) => p.id)).toEqual(plansB.map((p) => p.id));

    const weekdays = plansA.filter((p) => p.plan_type === 'weekday_drill');
    const weekends = plansA.filter((p) => p.plan_type === 'weekend_review');
    expect(weekdays.length).toBeGreaterThanOrEqual(3);
    expect(weekends.length).toBeGreaterThanOrEqual(1);

    // 验证全部 35 道题都被完整分配且无重复
    const allAssignedIds = plansA.flatMap((p) => p.items.map((it) => it.question_id));
    expect(new Set(allAssignedIds).size).toBe(35);
    expect(allAssignedIds.length).toBe(35);

    // 第1周第1天应优先从第1章基础题开始
    const firstDayQIds = plansA[0].items.map((it) => it.question_id);
    const qMap = new Map(questions.map((q) => [q.id, q]));
    expect(firstDayQIds.every((id) => qMap.get(id)?.chapter_no === 1)).toBe(true);
    expect(qMap.get(firstDayQIds[0])?.difficulty).toBe(1);
  });

  it('尊重用户自定义的 chapter_order 顺序', () => {
    const questions = [
      makeQuestion('C1-1', 1, 1, 3),
      makeQuestion('C1-2', 1, 2, 3),
      makeQuestion('C2-1', 2, 1, 3),
      makeQuestion('C3-1', 3, 1, 5),
      makeQuestion('C3-2', 3, 2, 4),
    ];

    const plans = generateAutoStudyPlans(makeCourse(), makeChapters(), questions, {
      chapterOrder: [3, 2, 1],
      dailyTargetCount: 4,
    });
    expect(plans[0].items[0].question_id).toBe('C3-1');
  });
});

describe('周排班生成与课表导入解析 schedule-builder', () => {
  it('generateSmartScheduleFromCourses 生成 7 天排班并精准对齐 D1..Dk 与 WE', () => {
    const courses = [
      makeCourse({ id: 'calc3', short_name: '高数', weekly_days: 3 }),
      makeCourse({ id: 'chem', short_name: '大化', weekly_days: 2 }),
    ];

    const profile = generateSmartScheduleFromCourses(courses, {
      enableEvenOdd: true,
      intensity: 'balanced',
      busyDays: [{ dayIndex: 1, busyScore: 4, course_summary: '全天满课', free_window: '睡前 25 分钟' }],
    });

    expect(profile.odd_days).toHaveLength(7);
    expect(profile.even_days).toHaveLength(7);

    const allSlots = profile.odd_days.flatMap((d) => d.slots);
    expect(allSlots.filter((s) => s.course_id === 'calc3' && s.day_slot.startsWith('D'))).toHaveLength(3);
    expect(allSlots.filter((s) => s.course_id === 'calc3' && s.day_slot === 'WE')).toHaveLength(1);
    expect(allSlots.filter((s) => s.course_id === 'chem' && s.day_slot.startsWith('D'))).toHaveLength(2);
    expect(allSlots.filter((s) => s.course_id === 'chem' && s.day_slot === 'WE')).toHaveLength(1);

    // 周一满课应保留课表摘要并尽量少排任务
    expect(profile.odd_days[0].course_summary).toBe('全天满课');
  });

  it('parseIcsTimetable 能解析标准 .ics 课表并计算每日空档', () => {
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'SUMMARY:高等数学(A)',
      'DTSTART;TZID=Asia/Shanghai:20260907T080000',
      'DTEND;TZID=Asia/Shanghai:20260907T094000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:大学化学',
      'DTSTART;TZID=Asia/Shanghai:20260908T140000',
      'DTEND;TZID=Asia/Shanghai:20260908T154000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const res = parseIcsTimetable(sampleIcs);
    expect(res.eventCount).toBe(2);
    // 周一(0)与周三(2)都有高等数学
    expect(res.days[0].courses).toHaveLength(1);
    expect(res.days[0].courses[0].summary).toBe('高等数学(A)');
    expect(res.days[2].courses).toHaveLength(1);
    expect(res.days[1].courses[0].summary).toBe('大学化学');
    // 周末无课
    expect(res.days[5].busyLevel).toBe('free');
    expect(res.days[5].free_window).toContain('充裕');
  });

  it('parseAiScheduleJson 容错解析代码块、尾逗号并按课程别名映射 course_id', () => {
    const courses = [makeCourse({ id: 'calc3', short_name: '高数 III', aliases: ['高数'] })];
    const prompt = buildAiTimetablePrompt(courses);
    expect(prompt).toContain('calc3');

    const rawAiResponse = [
      '好的，已为你生成排班：',
      '```json',
      '{',
      '  "name": "AI课表排班",',
      '  "start_week": 1,',
      '  "end_week": 16,',
      '  "current_week": 1,',
      '  "odd_days": [',
      '    {',
      '      "day": "周一",',
      '      "course_summary": "上午有课",',
      '      "free_window": "晚间 19:00-21:00",',
      '      "total_minutes": 45,',
      '      "slots": [',
      '        { "course_id": "高数", "day_slot": "D1", "label": "高数 · Day 1", },',
      '      ],',
      '    },',
      '  ],',
      '}',
      '```',
    ].join('\n');

    const parsed = parseAiScheduleJson(rawAiResponse, courses);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.profile.name).toBe('AI课表排班');
      expect(parsed.profile.odd_days[0].slots[0].course_id).toBe('calc3');
    }

    const bad = parseAiScheduleJson('not a json', courses);
    expect(bad.ok).toBe(false);
  });
});

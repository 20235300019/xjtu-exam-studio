import { describe, expect, it } from 'vitest';
import {
  computeCoursePressureStats,
  evaluateMultiChoiceAnswer,
  extractChoiceLetters,
  renderRichTextToHtml,
} from '@/core';
import type { InstalledCourseRecord, QuestionRecord } from '@/types';

describe('v2.1.7 核心功能单测（多选判分 / Markdown 表格与配图 / 考试日期同步）', () => {
  it('多选题答案提取支持多种分隔格式并忽略顺序与大小写', () => {
    expect(extractChoiceLetters('BCE')).toEqual(['B', 'C', 'E']);
    expect(extractChoiceLetters('B、C、E')).toEqual(['B', 'C', 'E']);
    expect(extractChoiceLetters('B, C, E')).toEqual(['B', 'C', 'E']);
    expect(extractChoiceLetters('e c b')).toEqual(['B', 'C', 'E']);
  });

  it('多选题判分精确区分全对（exact）、漏选（partial）与错选（wrong）', () => {
    const exact = evaluateMultiChoiceAnswer(['E', 'B', 'C'], 'B、C、E');
    expect(exact.status).toBe('exact');
    expect(exact.pickedText).toBe('BCE');
    expect(exact.expectedText).toBe('BCE');
    expect(exact.missedLetters).toEqual([]);
    expect(exact.wrongLetters).toEqual([]);

    const partial = evaluateMultiChoiceAnswer(['B', 'C'], 'B, C, E');
    expect(partial.status).toBe('partial');
    expect(partial.missedLetters).toEqual(['E']);
    expect(partial.wrongLetters).toEqual([]);

    const wrong = evaluateMultiChoiceAnswer(['A', 'B'], 'BCE');
    expect(wrong.status).toBe('wrong');
    expect(wrong.wrongLetters).toEqual(['A']);
    expect(wrong.missedLetters).toEqual(['C', 'E']);
  });

  it('富文本渲染支持 Markdown 表格及单元格内 KaTeX 公式与加粗', () => {
    const md = [
      '结论对比如下：',
      '| 指标 | 公式 | 说明 |',
      '| :--- | :---: | ---: |',
      '| **行列式** | $|2A| = 2^n |A|$ | 重点 |',
      '| 特征值 | $\\lambda_1 + \\lambda_2$ | 迹 |',
    ].join('\n');

    const htmlDefault = renderRichTextToHtml(md);
    expect(htmlDefault).toContain('<table');
    expect(htmlDefault).toContain('<thead');
    expect(htmlDefault).toContain('<tbody');
    expect(htmlDefault).toContain('overflow-x-auto');
    expect(htmlDefault).toContain('<strong');
    expect(htmlDefault).toContain('katex');

    const htmlMarkdown = renderRichTextToHtml(md, { markdown: true });
    expect(htmlMarkdown).toContain('<table');
    expect(htmlMarkdown).toContain('katex');
  });

  it('富文本渲染支持课程包本地图片与外部图片语法', () => {
    const html = renderRichTextToHtml('如图：\n![示意图](./assets/fig1.png)');
    expect(html).toContain('data-course-asset-src="assets/fig1.png"');
    expect(html).toContain('alt="示意图"');
  });

  it('computeCoursePressureStats 优先使用用户自定义的 examDate 并实时重算日均题量', () => {
    const course: InstalledCourseRecord = {
      id: 'calc-1',
      pack_id: 'calc-pack',
      code: 'MATH101',
      name: '高等数学',
      short_name: '高数',
      version: '1.0.0',
      author: 'XJTU',
      description: '',
      color: '#1d4ed8',
      default_mode: 'standard',
      weekly_days: 5,
      weekday_minutes: 45,
      weekend_minutes: 90,
      exam_window: '2026-07-01',
      schedule_note: '',
      aliases: [],
      installed_at: '2026-01-01T00:00:00Z',
    };

    const questions: QuestionRecord[] = Array.from({ length: 20 }, (_, i) => ({
      id: `Q-${i + 1}`,
      course_id: 'calc-1',
      chapter_no: 1,
      knowledge_point: '极限',
      q_type: 'calc',
      source_year: '',
      source_detail: '',
      exam_type: 'final',
      frequency: 3,
      similar_sources: '',
      difficulty: 2,
      estimated_minutes: 5,
      stem: `题干 ${i + 1}`,
      options: null,
      answer: '1',
      analysis: '',
      is_mock_reserved: false,
      tags: [],
      images: [],
      asset_refs: [],
    }));

    const today = new Date(2026, 5, 1); // 2026-06-01

    // 1. 指定 examDate = 2026-06-11 -> 距今 10 天，日均 20 / 10 = 2.0
    const customStats = computeCoursePressureStats({
      course,
      examDate: '2026-06-11',
      questions,
      plans: [],
      latestMap: new Map(),
      deferredTasks: [],
      today,
    });
    expect(customStats.daysRemaining).toBe(10);
    expect(customStats.dailyAverage).toBe(2);

    // 2. examDate 为当天或已过期时，daysRemaining 至少为 1 防除零
    const sameDayStats = computeCoursePressureStats({
      course,
      examDate: '2026-06-01',
      questions,
      plans: [],
      latestMap: new Map(),
      deferredTasks: [],
      today,
    });
    expect(sameDayStats.daysRemaining).toBe(1);
    expect(sameDayStats.dailyAverage).toBe(20);

    // 3. 未设置 examDate 时，回落到 course.exam_window (2026-07-01 -> 30 天)
    const fallbackStats = computeCoursePressureStats({
      course,
      examDate: null,
      questions,
      plans: [],
      latestMap: new Map(),
      deferredTasks: [],
      today,
    });
    expect(fallbackStats.daysRemaining).toBe(30);
  });
});

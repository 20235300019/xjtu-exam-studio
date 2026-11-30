import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  computeMistakeSeverity,
  computeNextReviewSchedule,
  detectPlanFromFilename,
  findSimilarQuestions,
  generateCustomPaper,
  renderRichTextToHtml,
} from '@/core';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import { buildCopyableContextPrompt } from '@/services/ai-client';
import { formatBytes } from '@/services/materials-client';
import {
  BackupBundleSchema,
  CoursePackBundleSchema,
  type InstalledCourseRecord,
  type QuestionRecord,
  type StudyPlanRecord,
} from '@/types';

describe('核心算法与课程包规范单测', () => {
  it('内置演示包严格通过 .examhub Zod Schema 校验', () => {
    const parsed = CoursePackBundleSchema.parse(DEMO_COURSE_PACK);
    expect(parsed.questions).toHaveLength(5);
    expect(parsed.daily_guides).toHaveLength(1);
  });

  it('差异化错题严重度：不会需连对 2 次才彻底攻克', () => {
    expect(computeMistakeSeverity([{ result: 'wrong' }]).weight).toBe(3.0);
    expect(computeMistakeSeverity([{ result: 'partial' }]).weight).toBe(1.8);
    expect(computeMistakeSeverity([{ result: 'careless' }]).weight).toBe(1.0);
    // 曾不会，最新连对 1 次 -> 巩固中 (1.2)
    expect(
      computeMistakeSeverity([{ result: 'correct' }, { result: 'wrong' }]).severity,
    ).toBe('consolidating');
    // 曾不会，最新连对 2 次 -> 已彻底攻克 (0)
    expect(
      computeMistakeSeverity([{ result: 'correct' }, { result: 'correct' }, { result: 'wrong' }])
        .severity,
    ).toBe('mastered');
  });

  it('遗忘曲线复习排期：不会次日复刷，连续做对按 3->7->14 天递增', () => {
    const s1 = computeNextReviewSchedule('Q1', 'c1', 'wrong', undefined, '2026-11-30');
    expect(s1.due_date).toBe('2026-12-01');
    expect(s1.streak).toBe(0);

    const s2 = computeNextReviewSchedule('Q1', 'c1', 'correct', s1, '2026-12-01');
    expect(s2.interval_days).toBe(3);
    expect(s2.streak).toBe(1);

    const s3 = computeNextReviewSchedule('Q1', 'c1', 'correct', s2, '2026-12-04');
    expect(s3.interval_days).toBe(7);
    expect(s3.streak).toBe(2);
  });

  it('自由组卷引擎按章节均衡抽题且按 判->选->填->计->证 排布', () => {
    const qs: QuestionRecord[] = DEMO_COURSE_PACK.questions.map((q) => ({
      ...q,
      course_id: 'demo-math',
    }));
    const res = generateCustomPaper(qs, new Map(), new Set(), { count: 4 }, () => 0.5);
    expect(res.questions).toHaveLength(4);
    // 第1题应为判断题或选择题，早于计算/证明题
    expect(['tf', 'choice']).toContain(res.questions[0].q_type);
  });

  it('类似题匹配优先返回同章/同考点题目', () => {
    const qs: QuestionRecord[] = DEMO_COURSE_PACK.questions.map((q) => ({
      ...q,
      course_id: 'demo-math',
    }));
    const matches = findSimilarQuestions(qs[0], qs, new Map(), 3);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].question.chapter_no).toBe(1);
  });

  it('手写 PDF 文件名智能匹配支持精确编号与课程包别名', () => {
    const courses: InstalledCourseRecord[] = [
      {
        ...DEMO_COURSE_PACK.manifest.course,
        pack_id: 'demo',
        version: '1.0.0',
        author: 'test',
        description: '',
        installed_at: '',
        updated_at: '',
      },
    ];
    const plans: StudyPlanRecord[] = DEMO_COURSE_PACK.plans.map((p) => ({
      ...p,
      course_id: 'demo-math',
    }));
    const exact = detectPlanFromFilename('DEMO-W1-D1_手写卷.pdf', courses, plans);
    expect(exact.matched).toBe(true);
    expect(exact.method).toBe('exact_id');
    expect(exact.plan?.id).toBe('DEMO-W1-D1');
  });

  it('KaTeX 富文本渲染引擎可同步渲染行内与块级公式', () => {
    const html = renderRichTextToHtml('行列式 $|2A| = 2^n|A|$ 与 $$\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$$');
    expect(html).toContain('katex');
    expect(html).not.toContain('@@MB_');
  });

  it('旧库导出的 4 科 .examhub 与 .examhub-backup 全部通过 Zod 严格校验（若本地已生成）', () => {
    const outDir = path.resolve(process.cwd(), 'tools/migrate-legacy-db/output');
    if (!fs.existsSync(outDir)) return;
    const files = fs.readdirSync(outDir);
    let totalQuestions = 0;
    let packCount = 0;
    let backupCount = 0;

    for (const f of files) {
      const buf = new Uint8Array(fs.readFileSync(path.join(outDir, f)));
      const entries = unzipSync(buf);
      const read = (name: string) =>
        entries[name] ? JSON.parse(strFromU8(entries[name])) : undefined;

      if (f.endsWith('.examhub')) {
        const parsed = CoursePackBundleSchema.parse({
          manifest: read('manifest.json'),
          chapters: read('chapters.json'),
          questions: read('questions.json'),
          knowledge_cards: read('knowledge_cards.json') ?? [],
          plans: read('plans.json') ?? [],
          daily_guides: read('daily_guides.json') ?? [],
          reason_presets: read('reason_presets.json'),
        });
        totalQuestions += parsed.questions.length;
        packCount++;
      } else if (f.endsWith('.examhub-backup')) {
        const parsed = BackupBundleSchema.parse({
          meta: read('meta.json'),
          attempts: read('attempts.json') ?? [],
          favorites: read('favorites.json') ?? [],
          qa_notes: read('qa_notes.json') ?? [],
          custom_papers: read('custom_papers.json') ?? [],
          plan_progress: read('plan_progress.json') ?? [],
          review_schedules: read('review_schedules.json') ?? [],
          schedule_profile: read('schedule_profile.json') ?? null,
        });
        expect(parsed.attempts.length).toBeGreaterThan(0);
        expect(parsed.schedule_profile?.odd_days.length).toBeGreaterThan(0);
        backupCount++;
      }
    }

    expect(packCount).toBe(4);
    expect(backupCount).toBe(1);
    expect(totalQuestions).toBe(1081);
  });

  it('AI 划词上下文提示词构造与字节格式化正常工作', () => {
    const prompt = buildCopyableContextPrompt({
      courseName: '线性代数',
      question: { ...DEMO_COURSE_PACK.questions[0], course_id: 'demo-math' },
      selectedText: '|2A| = 2^2|A|',
      userPrompt: '为什么是 2 的平方？',
    });
    expect(prompt).toContain('线性代数');
    expect(prompt).toContain('DEMO-C1-01');
    expect(prompt).toContain('|2A| = 2^2|A|');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });
});

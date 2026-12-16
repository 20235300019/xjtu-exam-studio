import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  aggregateCourseKnowledgeSections,
  applyCustomQuestionCount,
  buildCardNoteId,
  buildChapterCalibrationPrompt,
  buildCourseKnowledgeMarkdown,
  buildCourseMarkdownFileName,
  buildKnowledgeDraftPrompt,
  buildNextWeekSpreadUpdates,
  buildWeekendMergedList,
  cleanPastedMarkdownDraft,
  compareChapterNo,
  computeCoursePressureStats,
  computeMistakeSeverity,
  computeNextReviewSchedule,
  convertCardToInitialMarkdown,
  detectPlanFromFilename,
  filterItemsByEnergyTier,
  filterQuestionsByLearnedChapters,
  findSimilarQuestions,
  formatQuestionRangeExpression,
  generateCustomPaper,
  isCustomChapterOrderActive,
  matchTocTextToChapterOrder,
  mergeKnowledgeNotesStores,
  moveChapterInOrder,
  normalizeChapterOrder,
  parseAiChapterOrderResponse,
  parseQuestionRangeExpression,
  renderRichTextToHtml,
  reorderChapterList,
  resolveAllowedChapterSet,
  resolveTargetWeekendPlanId,
  selectExportQuestionsWithOriginalIndex,
  selectRepresentativeQuestionsForKnowledge,
  sortChaptersByOrder,
} from '@/core';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import { buildCopyableContextPrompt } from '@/services/gemini-collab';
import { formatBytes } from '@/services/materials-client';
import {
  BackupBundleSchema,
  CoursePackBundleSchema,
  KnowledgeNotesStoreSchema,
  type AttemptRecord,
  type ChapterRecord,
  type InstalledCourseRecord,
  type KnowledgeCardRecord,
  type PersonalKnowledgeNote,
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

  it('每日电量档位过滤、顺延调度、周末合并与压力计算正常工作', () => {
    const qs: QuestionRecord[] = DEMO_COURSE_PACK.questions.map((q) => ({
      ...q,
      course_id: 'demo-math',
    }));
    const entries = qs.map((question) => ({ question, sectionTag: 'main' as const }));
    const minEntries = filterItemsByEnergyTier(entries, 'minimum');
    expect(minEntries).toHaveLength(3); // 5 题的 60% -> 3 题

    // 验证即使全卷均为 4~5 星高频题，保底档体量也严格落在标准档的 60%~70% 区间且优先覆盖不同考点
    for (const total of [5, 8, 10, 12, 14, 15, 20]) {
      const mockAllHighFreq = Array.from({ length: total }, (_, idx) => ({
        question: {
          ...qs[idx % qs.length],
          id: `HF-${idx + 1}`,
          chapter_no: 3,
          knowledge_point: `考点${(idx % 4) + 1}`,
          frequency: idx % 3 === 0 ? 5 : 4,
          difficulty: (idx % 4) + 1,
          estimated_minutes: idx % 4 === 3 ? 15 : 5,
        },
        sectionTag: 'main' as const,
      }));
      const picked = filterItemsByEnergyTier(mockAllHighFreq, 'minimum');
      const ratio = picked.length / total;
      expect(ratio).toBeGreaterThanOrEqual(0.6);
      expect(ratio).toBeLessThanOrEqual(0.7);
      // 至少覆盖全部 4 个知识点（total >= 5 时保底题量 >= 3，total >= 8 时 >= 5 必覆盖全部 4 考点）
      if (total >= 8) {
        const coveredKps = new Set(picked.map((p) => p.question.knowledge_point));
        expect(coveredKps.size).toBe(4);
      }
      // 保持原题顺序
      const pickedOrder = picked.map((p) => Number(p.question.id.replace('HF-', '')));
      expect(pickedOrder).toEqual([...pickedOrder].sort((a, b) => a - b));
    }

    const w1d1: StudyPlanRecord = {
      id: 'DEMO-W1-D1',
      course_id: 'demo-math',
      week_no: 1,
      day_slot: 'D1',
      day_label: '第1周 · Day 1',
      title: '第1天练习',
      plan_type: 'weekday_drill',
      target_minutes: 30,
      chapters_covered: '第1章',
      notes: '',
      items: qs.slice(0, 3).map((q) => ({ question_id: q.id, section_tag: 'main' })),
    };
    const w1we: StudyPlanRecord = {
      ...w1d1,
      id: 'DEMO-W1-WE',
      day_slot: 'WE',
      day_label: '第1周 · 周末',
      plan_type: 'weekend_review',
      items: [{ question_id: qs[4].id, section_tag: 'blind_mix' }],
    };
    const w2d1: StudyPlanRecord = {
      ...w1d1,
      id: 'DEMO-W2-D1',
      week_no: 2,
      day_slot: 'D1',
      day_label: '第2周 · Day 1',
    };
    const w2d2: StudyPlanRecord = {
      ...w1d1,
      id: 'DEMO-W2-D2',
      week_no: 2,
      day_slot: 'D2',
      day_label: '第2周 · Day 2',
    };
    const plans = [w1d1, w1we, w2d1, w2d2];

    expect(resolveTargetWeekendPlanId(w1d1, plans)).toBe('DEMO-W1-WE');

    const merged = buildWeekendMergedList({
      weekendPlan: w1we,
      coursePlans: plans,
      baseItems: w1we.items,
      allQuestions: qs,
      attemptsDesc: [
        {
          id: 'att-1',
          question_id: qs[0].id,
          course_id: 'demo-math',
          plan_id: 'DEMO-W1-D1',
          attempt_date: '2026-12-01',
          result: 'partial',
          score_ratio: 0.55,
          error_tags: [],
          feedback: '',
          user_answer_summary: '',
          pdf_ref: '',
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-01T10:00:00Z',
        },
      ],
      deferredTasks: [
        {
          question_id: qs[1].id,
          from_day: 'DEMO-W1-D1',
          target_day: 'DEMO-W1-WE',
          course_id: 'demo-math',
          created_at: '2026-12-01T10:05:00Z',
          updated_at: '2026-12-01T10:05:00Z',
          deleted_at: null,
        },
      ],
    });
    expect(merged.map((m) => m.question.id)).toEqual([qs[0].id, qs[1].id, qs[4].id]);
    expect(merged[0].originBucket).toBe('week_mistake');
    expect(merged[1].originBucket).toBe('deferred_in');

    const spread = buildNextWeekSpreadUpdates({
      currentPlan: w1we,
      coursePlans: plans,
      questionIds: [qs[1].id, qs[2].id, qs[3].id],
    });
    expect(spread?.nextWeekNo).toBe(2);
    expect(spread?.updates.map((u) => u.targetDay)).toEqual([
      'DEMO-W2-D1',
      'DEMO-W2-D2',
      'DEMO-W2-D1',
    ]);

    const pressure = computeCoursePressureStats({
      questions: qs,
      plans,
      latestMap: new Map(),
      deferredTasks: [
        {
          question_id: qs[1].id,
          from_day: 'DEMO-W1-D1',
          target_day: 'DEMO-W1-WE',
          course_id: 'demo-math',
          created_at: '',
          updated_at: '',
          deleted_at: null,
        },
      ],
      today: new Date('2026-12-01T12:00:00Z'),
    });
    expect(pressure.unattemptedCount).toBe(5);
    expect(pressure.deferredPendingCount).toBe(1);
    expect(pressure.daysRemaining).toBeGreaterThan(0);

    const parsedBackup = BackupBundleSchema.parse({
      meta: { device_id: 'dev-1', exported_at: '2026-12-01T12:00:00Z' },
      deferred_tasks: [{ question_id: 'Q1', from_day: 'W1-D1', target_day: 'W1-WE' }],
    });
    expect(parsedBackup.deferred_tasks).toHaveLength(1);
  });

  it('v2 已学进度门控过滤、自定义档截断/补题与备份偏好合并正常工作', () => {
    const baseQs: QuestionRecord[] = DEMO_COURSE_PACK.questions.map((q, idx) => ({
      ...q,
      id: `V2-Q${idx + 1}`,
      course_id: 'demo-math',
      chapter_no: idx + 1,
      knowledge_point: `考点${idx + 1}`,
    }));

    // 1. 门控关闭 -> 返回 null，不过滤任何章节
    expect(
      resolveAllowedChapterSet({ progress_gate_enabled: false, learned_chapters: [1] }),
    ).toBeNull();
    expect(filterQuestionsByLearnedChapters(baseQs, null)).toHaveLength(5);

    // 2. 门控开启 -> 仅保留已学章节 [1, 3]
    const allowed = resolveAllowedChapterSet({
      progress_gate_enabled: true,
      learned_chapters: [1, 3],
    });
    expect(allowed).not.toBeNull();
    const gatedQs = filterQuestionsByLearnedChapters(baseQs, allowed);
    expect(gatedQs.map((q) => q.chapter_no)).toEqual([1, 3]);

    // 3. 自由组卷受 allowedChapters 约束
    const paperRes = generateCustomPaper(baseQs, new Map(), new Set(), {
      allowedChapters: [1, 3],
      count: 10,
    });
    expect(paperRes.questions.every((q) => q.chapter_no === 1 || q.chapter_no === 3)).toBe(true);

    // 4. 自定义档截断（3 题 -> 2 题，保持原先后顺序）
    const baseEntries = baseQs.slice(0, 3).map((question) => ({
      question,
      sectionTag: 'main' as const,
      originBucket: 'plan_default' as const,
    }));
    const truncated = applyCustomQuestionCount({
      baseItems: baseEntries,
      targetCount: 2,
      courseQuestions: baseQs,
      latestMap: new Map(),
    });
    expect(truncated.items).toHaveLength(2);
    expect(truncated.truncatedCount).toBe(1);
    expect(truncated.supplementedCount).toBe(0);

    // 5. 自定义档补题（目标 4 题，且受已学门控 [1,2,3,4] 约束，不补第 5 章）
    const supplemented = applyCustomQuestionCount({
      baseItems: baseEntries.slice(0, 2),
      targetCount: 4,
      courseQuestions: baseQs,
      latestMap: new Map(),
      allowedChapters: new Set([1, 2, 3, 4]),
      preferredChapters: new Set([3]),
    });
    expect(supplemented.items).toHaveLength(4);
    expect(supplemented.supplementedCount).toBe(2);
    expect(supplemented.items.some((item) => item.question.chapter_no === 5)).toBe(false);
    expect(supplemented.items[2].extraNote).toBe('自定义补题');

    // 6. BackupBundle 携带 settings_safe.v2_preferences 校验通过
    const parsedV2Backup = BackupBundleSchema.parse({
      meta: { device_id: 'dev-v2', exported_at: '2026-12-06T12:00:00Z' },
      settings_safe: {
        v2_preferences: {
          course_prefs: {
            'demo-math': {
              progress_gate_enabled: true,
              learned_chapters: [1, 2],
              custom_tier_count: 15,
              chapter_order: [],
              updated_at: '2026-12-06T12:00:00Z',
            },
          },
          updated_at: '2026-12-06T12:00:00Z',
        },
      },
    });
    expect(parsedV2Backup.settings_safe?.v2_preferences).toBeDefined();
  });

  it('章节顺序校准：规范化、移动、拖拽、目录文本模糊匹配与 AI 回复解析正常工作', () => {
    const mockChapters = [
      {
        chapter_no: 1,
        title: '行列式',
        subtitle: '二阶三阶行列式与克拉默法则',
        key_points_summary: '行列式性质、展开定理',
      },
      {
        chapter_no: 2,
        title: '矩阵及其运算',
        subtitle: '逆矩阵、初等变换与矩阵的秩',
        key_points_summary: '矩阵乘法、伴随矩阵',
      },
      {
        chapter_no: 3,
        title: '向量组的线性相关性',
        subtitle: '线性表示、极大无关组与向量空间',
        key_points_summary: '线性无关判定',
      },
      {
        chapter_no: 4,
        title: '线性方程组',
        subtitle: '齐次与非齐次方程组解的结构',
        key_points_summary: '基础解系、通解',
      },
    ];

    // 1. 规范化：过滤无效/重复章节号，未列出的自动按升序追加到末尾
    expect(normalizeChapterOrder(mockChapters, [])).toEqual([1, 2, 3, 4]);
    expect(normalizeChapterOrder(mockChapters, [3, 1, 99, 3])).toEqual([3, 1, 2, 4]);
    expect(isCustomChapterOrderActive(mockChapters, [1, 2, 3, 4])).toBe(false);
    expect(isCustomChapterOrderActive(mockChapters, [3, 1, 2, 4])).toBe(true);

    // 2. 排序、上移/下移与拖拽重排
    const sorted = sortChaptersByOrder(mockChapters, [4, 2, 1, 3]);
    expect(sorted.map((c) => c.chapter_no)).toEqual([4, 2, 1, 3]);
    expect(compareChapterNo(4, 1, [4, 2, 1, 3])).toBeLessThan(0);
    expect(moveChapterInOrder([1, 2, 3, 4], 3, 'up')).toEqual([1, 3, 2, 4]);
    expect(moveChapterInOrder([1, 2, 3, 4], 1, 'up')).toEqual([1, 2, 3, 4]);
    expect(reorderChapterList([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3]);

    // 3. 教材目录文本模糊匹配（含页码、英文/第X章前缀、二级小节干扰行）
    const tocText = [
      '目录',
      '第1章 矩阵及其运算 ........ 1',
      '1.1 矩阵的概念 2',
      '1.2 逆矩阵与初等变换 15',
      '第2章 线性方程组 ........ 48',
      '第3章 行列式 ........ 76',
      '第4章 向量组的线性相关性 ........ 102',
    ].join('\n');
    const matched = matchTocTextToChapterOrder(tocText, mockChapters);
    expect(matched.matchedCount).toBe(4);
    expect(matched.suggestedOrder).toEqual([2, 4, 1, 3]);

    // 4. AI 校准提示词与多格式容错解析
    const prompt = buildChapterCalibrationPrompt({
      courseName: '线性代数',
      chapters: mockChapters,
      attachedFileName: '新版教材目录.png',
    });
    expect(prompt).toContain('chapter_no: 2 | 标题: 矩阵及其运算');
    expect(prompt).toContain('新版教材目录.png');

    const jsonRes = parseAiChapterOrderResponse(
      '根据你的新版教材目录：\n```json\n{"chapter_order":[2,4,1,3],"note":"先讲矩阵再讲行列式"}\n```',
      mockChapters,
    );
    expect(jsonRes.mode).toBe('json');
    expect(jsonRes.order).toEqual([2, 4, 1, 3]);
    expect(jsonRes.note).toBe('先讲矩阵再讲行列式');

    const arrRes = parseAiChapterOrderResponse('[4, 3, 2, 1]', mockChapters);
    expect(arrRes.mode).toBe('json');
    expect(arrRes.order).toEqual([4, 3, 2, 1]);

    const listRes = parseAiChapterOrderResponse('3 -> 2 -> 4 -> 1', mockChapters);
    expect(listRes.mode).toBe('number_list');
    expect(listRes.order).toEqual([3, 2, 4, 1]);

    const textFallbackRes = parseAiChapterOrderResponse(tocText, mockChapters);
    expect(textFallbackRes.mode).toBe('text_match');
    expect(textFallbackRes.order).toEqual([2, 4, 1, 3]);

    expect(() => parseAiChapterOrderResponse('   ', mockChapters)).toThrow();

    // 5. 自由组卷按自定义 chapterOrder 排布同题型章节顺序
    const sameTypeQs: QuestionRecord[] = [1, 2, 3].map((chNo) => ({
      ...DEMO_COURSE_PACK.questions[0],
      id: `ORD-Q-${chNo}`,
      course_id: 'demo-math',
      chapter_no: chNo,
      q_type: 'calc',
    }));
    const orderedPaper = generateCustomPaper(
      sameTypeQs,
      new Map(),
      new Set(),
      { count: 3, chapterOrder: [3, 1, 2] },
      () => 0.5,
    );
    expect(orderedPaper.questions.map((q) => q.chapter_no)).toEqual([3, 1, 2]);
  });

  it('个人知识点 Markdown 笔记重构、限题提炼提示词、无冲突合并与 .md 导出正常工作', () => {
    // 1. RichText markdown 模式渲染标题/列表/引用/分隔线与 KaTeX，且默认模式保持原输出
    const mdSample = [
      '## 核心公式',
      '- 结论：$|kA| = k^n |A|$',
      '1. 第一步提取公因子',
      '> 注意阶数 $n$',
      '---',
      '正文换行',
    ].join('\n');
    const defaultHtml = renderRichTextToHtml(mdSample);
    expect(defaultHtml).not.toContain('<h3');
    expect(defaultHtml).toContain('<br/>');

    const mdHtml = renderRichTextToHtml(mdSample, { markdown: true });
    expect(mdHtml).toContain('<h3');
    expect(mdHtml).toContain('<ul');
    expect(mdHtml).toContain('<ol');
    expect(mdHtml).toContain('<blockquote');
    expect(mdHtml).toContain('<hr');
    expect(mdHtml).toContain('katex');

    // 2. 清理外部 AI 贴回的最外层 ```markdown 围栏，同时保留内部嵌套代码块
    const wrappedMd = [
      '```markdown',
      '## 指针与数组',
      '行内公式 $O(n)$',
      '```c',
      'int *p = a;',
      '```',
      '```',
    ].join('\n');
    const cleanedMd = cleanPastedMarkdownDraft(wrappedMd);
    expect(cleanedMd.startsWith('## 指针与数组')).toBe(true);
    expect(cleanedMd).toContain('```c\nint *p = a;\n```');
    expect(cleanedMd.endsWith('```')).toBe(true);

    // 单独的代码块不应被误剥离
    const singleCodeBlock = '```c\nint x = 1;\n```';
    expect(cleanPastedMarkdownDraft(singleCodeBlock)).toBe(singleCodeBlock);

    // 3. 聚合课程章节与小节（按自定义 chapterOrder 排序并含错题统计）
    const mockChapters: ChapterRecord[] = [
      {
        key: 'c::1',
        course_id: 'c',
        chapter_no: 1,
        title: '行列式',
        subtitle: '',
        exam_weight: 3,
        planned_weeks: '',
        key_points_summary: '',
      },
      {
        key: 'c::2',
        course_id: 'c',
        chapter_no: 2,
        title: '矩阵',
        subtitle: '',
        exam_weight: 4,
        planned_weeks: '',
        key_points_summary: '',
      },
    ];
    const mockQuestions: QuestionRecord[] = [
      {
        ...DEMO_COURSE_PACK.questions[0],
        id: 'Q-1',
        course_id: 'c',
        chapter_no: 1,
        knowledge_point: '行列式性质',
        q_type: 'choice',
        frequency: 2,
        analysis: '短解析',
      },
      {
        ...DEMO_COURSE_PACK.questions[0],
        id: 'Q-2',
        course_id: 'c',
        chapter_no: 1,
        knowledge_point: '行列式性质',
        q_type: 'calc',
        frequency: 5,
        analysis: '这是一个非常详细的完整解析，包含每一步行列式性质化简和初等行变换说明。',
      },
      {
        ...DEMO_COURSE_PACK.questions[0],
        id: 'Q-3',
        course_id: 'c',
        chapter_no: 1,
        knowledge_point: '行列式性质',
        q_type: 'proof',
        frequency: 4,
        analysis: '详细证明步骤说明与数学归纳法推导。',
      },
      {
        ...DEMO_COURSE_PACK.questions[0],
        id: 'Q-4',
        course_id: 'c',
        chapter_no: 2,
        knowledge_point: '逆矩阵',
        q_type: 'calc',
        frequency: 5,
        analysis: '伴随矩阵求逆法与初等变换法对照。',
      },
    ];
    const mockCards: KnowledgeCardRecord[] = [
      {
        id: 'CARD-1',
        course_id: 'c',
        chapter_no: 1,
        knowledge_point: '行列式性质',
        title: '行列式性质速查',
        core_formulas: '$|kA| = k^n |A|$',
        pitfalls: '漏写 $n$ 次方',
        templates: '先提公因子再化上三角',
      },
      {
        id: 'CARD-2',
        course_id: 'c',
        chapter_no: 2,
        knowledge_point: '逆矩阵',
        title: '逆矩阵速查',
        core_formulas: '$A^{-1} = \\frac{1}{|A|}A^*$',
        pitfalls: '伴随矩阵要转置',
        templates: '$(A|E) \\to (E|A^{-1})$',
      },
    ];
    const mockAttemptsDesc: AttemptRecord[] = [
      {
        id: 'att-q1',
        question_id: 'Q-1',
        course_id: 'c',
        plan_id: null,
        attempt_date: '2026-12-05',
        result: 'wrong',
        score_ratio: 0,
        error_tags: ['性质混淆'],
        feedback: '',
        user_answer_summary: '',
        pdf_ref: '',
        created_at: '2026-12-05T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
      },
    ];
    const card1Note: PersonalKnowledgeNote = {
      id: buildCardNoteId('c', 'CARD-1'),
      course_id: 'c',
      chapter_no: 1,
      knowledge_point: '行列式性质',
      card_id: 'CARD-1',
      title: '我的行列式重构笔记',
      content: '## 个人精简口诀\n\n每行提一次 $k$，总共提 $k^n$。',
      source: 'ai_draft',
      created_at: '2026-12-06T08:00:00Z',
      updated_at: '2026-12-06T08:00:00Z',
      deleted_at: null,
    };

    const aggregated = aggregateCourseKnowledgeSections({
      chapters: mockChapters,
      questions: mockQuestions,
      cards: mockCards,
      personalNotes: [card1Note],
      attemptsDesc: mockAttemptsDesc,
      chapterOrder: [2, 1],
    });
    expect(aggregated.map((c) => c.chapter_no)).toEqual([2, 1]);
    expect(aggregated[1].mistake_questions).toBe(1);
    expect(aggregated[1].sections[0].has_personal_note).toBe(true);

    // 4. 按小节限题提取代表性真题（严格限制 1~15 题、优先错题与高频完整解析、兼顾多样性）
    const manySameSection: QuestionRecord[] = Array.from({ length: 20 }, (_, i) => ({
      ...mockQuestions[1],
      id: `MANY-${i + 1}`,
      q_type: i % 3 === 0 ? 'choice' : i % 3 === 1 ? 'fill' : 'calc',
      frequency: (i % 5) + 1,
    }));
    manySameSection[18] = {
      ...manySameSection[18],
      id: 'Q-MISTAKE-TARGET',
      frequency: 2,
    };
    const pickedLimit = selectRepresentativeQuestionsForKnowledge({
      questions: manySameSection,
      chapterNo: 1,
      knowledgePoint: '行列式性质',
      maxCount: 25, // 超出上限应被限制为 15
      attemptsDesc: [
        {
          ...mockAttemptsDesc[0],
          question_id: 'Q-MISTAKE-TARGET',
        },
      ],
    });
    expect(pickedLimit.cappedMax).toBe(15);
    expect(pickedLimit.selected).toHaveLength(15);
    expect(pickedLimit.selected[0].id).toBe('Q-MISTAKE-TARGET');
    expect(pickedLimit.mistakeIncludedCount).toBe(1);

    // 5. 提示词拼装包含目标小节、真题原解析与 KaTeX 约束
    const draftPrompt = buildKnowledgeDraftPrompt({
      courseName: '线性代数',
      chapterNo: 1,
      chapterTitle: '行列式',
      knowledgePoint: '行列式性质',
      questions: pickedLimit.selected.slice(0, 3),
      existingCard: mockCards[0],
      extraInstruction: '压缩为一页速记版',
    });
    expect(draftPrompt).toContain('第 1 章 · 行列式 / 小节考点：行列式性质');
    expect(draftPrompt).toContain('Q-MISTAKE-TARGET');
    expect(draftPrompt).toContain('压缩为一页速记版');
    expect(draftPrompt).toContain('原核心公式');

    // 6. 个人笔记存储按 updated_at 无冲突合并并保留 deleted_at 软删除墓碑
    const localStore = KnowledgeNotesStoreSchema.parse({
      notes: {
        [card1Note.id]: card1Note,
        'kpn-custom': {
          id: 'kpn-custom',
          course_id: 'c',
          chapter_no: 2,
          knowledge_point: '逆矩阵',
          card_id: null,
          title: '自定义小节笔记',
          content: '旧版内容',
          source: 'manual',
          created_at: '2026-12-06T07:00:00Z',
          updated_at: '2026-12-06T07:00:00Z',
          deleted_at: null,
        },
      },
      updated_at: '2026-12-06T08:00:00Z',
    });
    const remoteStore = KnowledgeNotesStoreSchema.parse({
      notes: {
        [card1Note.id]: {
          ...card1Note,
          updated_at: '2026-12-06T09:00:00Z',
          deleted_at: '2026-12-06T09:00:00Z', // 远端较新且软删除
        },
        'kpn-custom': {
          id: 'kpn-custom',
          course_id: 'c',
          chapter_no: 2,
          knowledge_point: '逆矩阵',
          card_id: null,
          title: '自定义小节笔记',
          content: '新版内容',
          source: 'manual',
          created_at: '2026-12-06T07:00:00Z',
          updated_at: '2026-12-06T06:00:00Z', // 远端较旧，不应覆盖本地
          deleted_at: null,
        },
      },
      updated_at: '2026-12-06T09:00:00Z',
    });
    const { merged, mergedCount } = mergeKnowledgeNotesStores(localStore, remoteStore);
    expect(mergedCount).toBe(1);
    expect(merged.notes[card1Note.id].deleted_at).toBe('2026-12-06T09:00:00Z');
    expect(merged.notes['kpn-custom'].content).toBe('旧版内容');

    // 7. 课程 Markdown 导出按 chapterOrder 排序并支持仅导出个人笔记
    expect(convertCardToInitialMarkdown(mockCards[0])).toContain('## 核心公式与定理');
    expect(buildCourseMarkdownFileName('线性代数', '2026-12-06')).toBe(
      '线性代数_知识点笔记_2026-12-06.md',
    );
    const fullMd = buildCourseKnowledgeMarkdown({
      courseName: '线性代数',
      chapters: mockChapters,
      cards: mockCards,
      personalNotes: [card1Note],
      chapterOrder: [2, 1],
      includeOriginalCards: true,
      exportedAt: '2026-12-06T12:00:00Z',
    });
    expect(fullMd.indexOf('## 第 2 章 · 矩阵')).toBeLessThan(fullMd.indexOf('## 第 1 章 · 行列式'));
    expect(fullMd).toContain('我的行列式重构笔记');
    expect(fullMd).toContain('逆矩阵速查');

    const onlyPersonalMd = buildCourseKnowledgeMarkdown({
      courseName: '线性代数',
      chapters: mockChapters,
      cards: mockCards,
      personalNotes: [card1Note],
      chapterOrder: [2, 1],
      includeOriginalCards: false,
    });
    expect(onlyPersonalMd).toContain('我的行列式重构笔记');
    expect(onlyPersonalMd).not.toContain('逆矩阵速查');
  });

  it('自定义导出选题：支持打印机页码解析、反向折叠格式化与严格保留原卷题号', () => {
    // 1. 中英文分隔符、空格、连续范围（- / ~ / —）、倒序范围与去重
    const res1 = parseQuestionRangeExpression('1， 3-5、 8~10 5 12—11', 12);
    expect(res1.indexes).toEqual([1, 3, 4, 5, 8, 9, 10, 11, 12]);
    expect(res1.invalidTokens).toEqual([]);

    // 2. 越界与非法片段温和容错
    const res2 = parseQuestionRangeExpression('0, 2-4, 9-15, abc, 3 - 2', 10);
    expect(res2.indexes).toEqual([2, 3, 4, 9, 10]);
    expect(res2.invalidTokens).toEqual(['0', '9-15', 'abc']);

    // 3. 空输入与 maxIndex=0
    expect(parseQuestionRangeExpression('   ', 10)).toEqual({ indexes: [], invalidTokens: [] });
    expect(parseQuestionRangeExpression('1-3', 0)).toEqual({
      indexes: [],
      invalidTokens: ['1-3'],
    });

    // 4. 反向折叠为紧凑易读字符串
    expect(formatQuestionRangeExpression([10, 1, 2, 3, 5, 8, 9, 5])).toBe('1-3, 5, 8-10');
    expect(formatQuestionRangeExpression([])).toBe('');

    // 5. selectExportQuestionsWithOriginalIndex('custom') 严格保留 1-based 原卷题号
    const mockItems = DEMO_COURSE_PACK.questions.map((q) => ({
      question: { ...q, course_id: 'demo-math' },
    }));
    const customSelected = selectExportQuestionsWithOriginalIndex(
      mockItems,
      'custom',
      new Set([2, 4, 5]),
    );
    expect(customSelected.map((x) => x.originalIndexNo)).toEqual([2, 4, 5]);
    expect(customSelected.map((x) => x.entry.question.id)).toEqual([
      mockItems[1].question.id,
      mockItems[3].question.id,
      mockItems[4].question.id,
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { selectExportQuestionsWithOriginalIndex } from '@/core';
import {
  buildShortcutUrl,
  migrateLegacyAiSettings,
  resolveAiLaunchTarget,
} from '@/services/ai-launcher';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import {
  buildGeminiCollabGradingPrompt,
  buildGeminiQaArchivePrompt,
  DEFAULT_AI_ASK_PROMPT,
  extractGradingPayload,
  hasQaArchiveBlock,
  parseQaArchiveText,
  resolveAiAskPrompt,
} from '@/services/gemini-collab';
import {
  buildPaperFileName,
  buildPrintablePaperContentHtml,
} from '@/services/pdf-exporter';
import { DEFAULT_APP_SETTINGS, type QuestionRecord, type StudyPlanRecord } from '@/types';

describe('本机 Gemini App 协同批改辅助模块单测', () => {
  const questions: QuestionRecord[] = DEMO_COURSE_PACK.questions.slice(0, 2).map((q) => ({
    ...q,
    course_id: 'demo-math',
  }));

  const plan: StudyPlanRecord = {
    ...DEMO_COURSE_PACK.plans[0],
    course_id: 'demo-math',
  };

  it('新用户默认配置中包含国内免梯子 DeepSeek 跳转地址', () => {
    expect(DEFAULT_APP_SETTINGS.gemini_app_url).toBe('https://chat.deepseek.com/');
    expect(DEFAULT_APP_SETTINGS.ai_target_label).toBe('DeepSeek');
  });

  it('预生成指令文本包含卷子 ID、学科、筛选后题目答案及四档 JSON 格式要求', () => {
    const prompt = buildGeminiCollabGradingPrompt({
      courseId: 'demo-math',
      courseName: '高等数学（演示）',
      plan,
      questions,
      energyTier: 'minimum',
    });

    expect(prompt).toContain(plan.id);
    expect(prompt).toContain('高等数学（演示）');
    expect(prompt).toContain('保底档核心筛选');
    expect(prompt).toContain(questions[0].id);
    expect(prompt).toContain(questions[1].id);
    expect(prompt).toContain(questions[0].answer);
    expect(prompt).toContain('"correct"');
    expect(prompt).toContain('"careless"');
    expect(prompt).toContain('"partial"');
    expect(prompt).toContain('"wrong"');
  });

  it('容错提取整段回复中的 ```json ... ``` 代码块并修复未双写转义的 LaTeX 反斜杠', () => {
    const rawReply = [
      '好的，我已对照你上传的 GoodNotes 手写答卷逐题批改完成，整体思路不错！',
      '',
      '```json',
      '{',
      '  "plan_id": "DEMO-W1-D1",',
      '  "summary": "第1题掌握扎实，第2题积分符号失误。",',
      '  "records": [',
      '    {',
      '      "question_id": "DEMO-C1-01",',
      '      "result": "correct",',
      '      "score_ratio": 1.0,',
      '      "error_tags": [],',
      '      "user_answer_summary": "直接算出 |2A|=8",',
      '      "feedback": "推导正确，注意 $\\frac{1}{2}$ 写得非常规范。",',
      '    },',
      '    {',
      '      "question_id": "DEMO-C1-02",',
      '      "result": "careless",',
      '      "error_tags": ["正负号漏写"],',
      '      "user_answer_summary": "算出 -e^x",',
      '      "feedback": "求导公式 $\\int e^x dx$ 符号看反了一处。",',
      '    }',
      '  ],',
      '}',
      '```',
      '',
      '如有需要可以继续追问我具体哪一步！',
    ].join('\n');

    const parsed = extractGradingPayload(rawReply);
    expect(parsed.planId).toBe('DEMO-W1-D1');
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].result).toBe('correct');
    expect(parsed.records[1].result).toBe('careless');
    expect(parsed.records[1].error_tags).toEqual(['正负号漏写']);
  });

  it('容错提取无代码块包裹的纯 JSON 数组以及前后附带文字的对象', () => {
    const arrayReply = `下面是结果（共 [2] 题）：
[
  { "question_id": "DEMO-C1-01", "result": "partial", "error_tags": ["步骤卡壳"] },
  { "question_id": "DEMO-C1-02", "result": "unanswered" }
]
以上为全部内容。`;

    const parsed = extractGradingPayload(arrayReply);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].result).toBe('partial');
    expect(parsed.records[1].result).toBe('unanswered');
  });

  it('容错修复常见非标准单反斜杠 LaTeX 转义（如 \\alpha / \\sin）', () => {
    const badEscapeReply = String.raw`{"records":[{"question_id":"Q1","result":"wrong","feedback":"注意 $\sin x$ 与 $\alpha$ 的展开，而不是 \theta"}]}`;

    const parsed = extractGradingPayload(badEscapeReply);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].question_id).toBe('Q1');
    expect(parsed.records[0].result).toBe('wrong');
    expect(parsed.records[0].feedback).toContain('\\sin x');
    expect(parsed.records[0].feedback).toContain('\\alpha');
  });

  it('划词/单题追问在输入框留空时自动提供智能默认追问', () => {
    expect(resolveAiAskPrompt('')).toBe(DEFAULT_AI_ASK_PROMPT);
    expect(resolveAiAskPrompt('   ')).toBe(DEFAULT_AI_ASK_PROMPT);
    expect(resolveAiAskPrompt('', { selectedText: 'det(2A)=2^n det(A)' })).toContain('划选');
    expect(resolveAiAskPrompt('为什么这里可以换元？')).toBe('为什么这里可以换元？');
  });

  it('追问提示词模板自动预填当前题号并包含 [XJTU_QA_ARCHIVE] 归档格式约束', () => {
    const prompt = buildGeminiQaArchivePrompt({
      courseName: '线性代数',
      question: questions[0],
      selectedText: '|2A| = 2^2|A|',
      userPrompt: '为什么提出系数要乘 n 次方？',
    });

    expect(prompt).toContain(`question_id: ${questions[0].id}`);
    expect(prompt).toContain('[XJTU_QA_ARCHIVE]');
    expect(prompt).toContain('[/XJTU_QA_ARCHIVE]');
    expect(prompt).toContain('pitfall_tag:');
  });

  it('智能解析 [XJTU_QA_ARCHIVE] 归档块并兼容整段对话与纯文本兜底', () => {
    const fullReply = [
      '好的，我来分步帮你讲透这道题！',
      '### 1. 详细解答',
      '行列式每行提公因子 $k$ 都会乘出一次 $k$。',
      '',
      '```text',
      '[XJTU_QA_ARCHIVE]',
      'question_id: DEMO-C1-01',
      'question: 为什么数乘矩阵行列式要乘 2^n？',
      'summary: n阶矩阵数乘提取公因子，行列式外提 k^n',
      'pitfall_tag: 漏写阶数n次方',
      '---',
      '对于 $n$ 阶方阵 $A$，每行都有公因子 $k$，因此：',
      '$$|kA| = k^n |A|$$',
      '[/XJTU_QA_ARCHIVE]',
      '```',
    ].join('\n');

    expect(hasQaArchiveBlock(fullReply)).toBe(true);
    const parsed = parseQaArchiveText(fullReply, { questionId: 'FALLBACK-ID' });
    expect(parsed.isStructured).toBe(true);
    expect(parsed.questionId).toBe('DEMO-C1-01');
    expect(parsed.question).toBe('为什么数乘矩阵行列式要乘 2^n？');
    expect(parsed.summary).toBe('n阶矩阵数乘提取公因子，行列式外提 k^n');
    expect(parsed.pitfallTag).toBe('漏写阶数n次方');
    expect(parsed.answer).toContain('$$|kA| = k^n |A|$$');

    // 空标签/占位“无”应过滤为空字符串
    const noTagReply = `[XJTU_QA_ARCHIVE]
question_id: DEMO-C1-01
question: 常规概念确认
summary: 线性无关等价于齐次方程只有零解
pitfall_tag: 无
---
详细解析正文
[/XJTU_QA_ARCHIVE]`;
    expect(parseQaArchiveText(noTagReply).pitfallTag).toBe('');

    // 无标记纯文本自动降级为普通笔记，不报错
    const plainReply = '纯文本回复：直接利用分部积分即可完成。';
    expect(hasQaArchiveBlock(plainReply)).toBe(false);
    const fallbackParsed = parseQaArchiveText(plainReply, {
      questionId: 'DEMO-C1-02',
      promptText: '怎么积分？',
    });
    expect(fallbackParsed.isStructured).toBe(false);
    expect(fallbackParsed.questionId).toBe('DEMO-C1-02');
    expect(fallbackParsed.question).toBe('怎么积分？');
    expect(fallbackParsed.answer).toBe(plainReply);
  });

  it('仅导出填空与大题时排除选择/多选/判断题，并严格保留原题号、ID 与提示词防错位提示', () => {
    const allDemoQs: QuestionRecord[] = DEMO_COURSE_PACK.questions.map((q) => ({
      ...q,
      course_id: 'demo-math',
    }));
    const multiChoiceSample: QuestionRecord = {
      ...allDemoQs[0],
      id: 'DEMO-MC-99',
      q_type: 'multi_choice',
    };
    const mixedItems = [allDemoQs[0], allDemoQs[1], multiChoiceSample, ...allDemoQs.slice(2)].map(
      (q) => ({ question: q }),
    );

    // 原始 6 题中，第 1(choice)、2(tf)、3(multi_choice) 应排除，仅留第 4(fill)、5(calc)、6(proof)
    const handwriteSelected = selectExportQuestionsWithOriginalIndex(mixedItems, 'handwrite_only');
    expect(handwriteSelected).toHaveLength(3);
    expect(handwriteSelected.map((x) => x.originalIndexNo)).toEqual([4, 5, 6]);
    expect(handwriteSelected.map((x) => x.entry.question.q_type)).toEqual([
      'fill',
      'calc',
      'proof',
    ]);

    const printOpts = {
      paperId: 'DEMO-W1-D1',
      title: '演示测试卷',
      mode: 'pure' as const,
      exportScope: 'handwrite_only' as const,
      totalCount: mixedItems.length,
      items: handwriteSelected.map(({ entry, originalIndexNo }) => ({
        question: entry.question,
        originalIndexNo,
      })),
    };

    const html = buildPrintablePaperContentHtml(printOpts);
    expect(html).toContain('仅含填空与大题（共 3 题 / 原卷共 6 题）');
    expect(html).toContain('第 4 题');
    expect(html).toContain('第 5 题');
    expect(html).toContain('第 6 题');
    expect(html).not.toContain('第 1 题');
    expect(html).toContain(handwriteSelected[0].entry.question.id);
    expect(buildPaperFileName(printOpts)).toContain('_仅填空与大题');

    const handwritePrompt = buildGeminiCollabGradingPrompt({
      courseId: 'demo-math',
      courseName: '高等数学（演示）',
      plan,
      questions: mixedItems.map((m) => m.question),
      exportScope: 'handwrite_only',
    });
    expect(handwritePrompt).toContain('仅含填空与大题导出（手写 3 题 / 原卷共 6 题');
    expect(handwritePrompt).toContain('凡是卷面上有作答痕迹的题目（包括选择题），请全部输出到 `records` 中');
    expect(handwritePrompt).toContain('卷面空白未做的题目请直接跳过或将 `result` 标为 `unanswered`');
    // 即使在 handwrite_only 模式下，批改提示词仍包含全部客观题 ID、题干与标准答案供 AI 批改回填
    expect(handwritePrompt).toContain(allDemoQs[0].id);
    expect(handwritePrompt).toContain(allDemoQs[1].id);
    expect(handwritePrompt).toContain(multiChoiceSample.id);
    expect(handwritePrompt).toContain(allDemoQs[0].answer);
  });

  it('开放式 AI 跳转目标解析与旧版 gemini_app_url 无缝迁移正常工作', () => {
    // 1. 网页模式（含自定义与预设）
    const webTarget = resolveAiLaunchTarget({
      ai_launch_mode: 'web',
      gemini_app_url: 'https://chat.deepseek.com/',
      ai_target_label: 'DeepSeek',
    });
    expect(webTarget.mode).toBe('web');
    expect(webTarget.label).toBe('DeepSeek');
    expect(webTarget.url).toBe('https://chat.deepseek.com/');
    expect(webTarget.isExternalApp).toBe(false);

    // 2. iOS / iPadOS 快捷指令模式自动 URI 编码
    expect(buildShortcutUrl('打开 豆包')).toBe('shortcuts://run-shortcut?name=%E6%89%93%E5%BC%80%20%E8%B1%86%E5%8C%85');
    const shortcutTarget = resolveAiLaunchTarget({
      ai_launch_mode: 'ios_shortcut',
      ai_shortcut_name: '打开 Kimi',
      ai_target_label: '',
    });
    expect(shortcutTarget.mode).toBe('ios_shortcut');
    expect(shortcutTarget.url).toBe('shortcuts://run-shortcut?name=%E6%89%93%E5%BC%80%20Kimi');
    expect(shortcutTarget.label).toBe('打开 Kimi');
    expect(shortcutTarget.isExternalApp).toBe(true);

    // 3. 安卓 / 鸿蒙本机 Scheme / Intent URI
    const nativeTarget = resolveAiLaunchTarget({
      ai_launch_mode: 'native_scheme',
      ai_native_uri: 'deepseek://',
      ai_target_label: '',
    });
    expect(nativeTarget.mode).toBe('native_scheme');
    expect(nativeTarget.url).toBe('deepseek://');
    expect(nativeTarget.label).toBe('DeepSeek');
    expect(nativeTarget.isExternalApp).toBe(true);

    // 4. 旧版配置仅含 gemini_app_url 时的自动迁移
    const legacyShortcut = migrateLegacyAiSettings({
      gemini_app_url: 'shortcuts://run-shortcut?name=%E6%89%93%E5%BC%80%20Gemini',
    });
    expect(legacyShortcut.ai_launch_mode).toBe('ios_shortcut');
    expect(legacyShortcut.ai_shortcut_name).toBe('打开 Gemini');

    const legacyWeb = migrateLegacyAiSettings({
      gemini_app_url: 'https://chatgpt.com/',
    });
    expect(legacyWeb.ai_launch_mode).toBe('web');
    expect(legacyWeb.ai_target_label).toBe('ChatGPT');

    const legacyScheme = migrateLegacyAiSettings({
      gemini_app_url: 'doubao://chat',
    });
    expect(legacyScheme.ai_launch_mode).toBe('native_scheme');
    expect(legacyScheme.ai_native_uri).toBe('doubao://chat');
    expect(legacyScheme.ai_target_label).toBe('豆包');

    // 5. 老用户已保存的 Gemini 配置不被新默认值覆盖
    const existingGemini = migrateLegacyAiSettings({
      gemini_app_url: 'https://gemini.google.com/app',
      ai_launch_mode: 'web',
      ai_target_label: 'Gemini',
    });
    expect(existingGemini.gemini_app_url).toBe('https://gemini.google.com/app');
    expect(existingGemini.ai_target_label).toBe('Gemini');
  });
});

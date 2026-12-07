import { describe, expect, it } from 'vitest';
import { validateBasicKatexSyntax } from '@/core/rich-text';
import { bumpPackVersion } from '@/services/pack-io';
import {
  buildVariantPrompt,
  parseVariantQuestionsJson,
} from '@/services/variant-generator';
import type { QuestionRecord } from '@/types';

const BASE_QUESTION: QuestionRecord = {
  id: 'CALC-CH2-01',
  course_id: 'calc_1',
  chapter_no: 2,
  knowledge_point: '洛必达法则',
  q_type: 'calc',
  source_year: '2024',
  source_detail: '2024 期末真题',
  exam_type: 'final',
  frequency: 4,
  similar_sources: '',
  difficulty: 3,
  estimated_minutes: 8,
  stem: '求极限 $\\lim_{x \\to 0} \\frac{\\sin x - x}{x^3}$。',
  options: null,
  answer: '$-\\frac{1}{6}$',
  analysis: '连续使用洛必达法则或泰勒展开即可。',
  is_mock_reserved: false,
  tags: ['高频'],
};

describe('buildVariantPrompt', () => {
  it('构造包含考点、错因标签、数量限制与 KaTeX 约束的提示词', () => {
    const prompt = buildVariantPrompt(
      { id: 'calc_1', name: '高等数学(I)' },
      BASE_QUESTION,
      { count: 2, errorTags: ['未先验0/0型', '泰勒展开阶数不够'] },
    );

    expect(prompt).toContain('高等数学(I)');
    expect(prompt).toContain('2 道「举一反三」变式练习题');
    expect(prompt).toContain('洛必达法则');
    expect(prompt).toContain('未先验0/0型、泰勒展开阶数不够');
    expect(prompt).toContain('严禁使用 `\\ce{}`');
    expect(prompt).toContain('"tags": ["AI变式", "举一反三"]');
  });

  it('自动将期望题数限制在 1~3 区间', () => {
    const minPrompt = buildVariantPrompt({ name: '高数' }, BASE_QUESTION, { count: 0 });
    const maxPrompt = buildVariantPrompt({ name: '高数' }, BASE_QUESTION, { count: 8 });
    expect(minPrompt).toContain('设计 1 道「举一反三」');
    expect(maxPrompt).toContain('设计 3 道「举一反三」');
  });
});

describe('parseVariantQuestionsJson', () => {
  it('支持 ```json 代码块与未双写反斜杠的 LaTeX 容错解析并补全标签', () => {
    const raw = `好的，为你生成以下变式题：
\`\`\`json
[
  {
    "stem": "求极限 $\\lim_{x \\to 0} \\frac{\\tan x - x}{x^3}$。",
    "answer": "$\\frac{1}{3}$",
    "analysis": "泰勒展开 $\\tan x = x + \\frac{1}{3}x^3 + o(x^3)$。",
    "tags": ["泰勒展开"]
  }
]
\`\`\`
希望对你有帮助！`;

    const res = parseVariantQuestionsJson(raw, BASE_QUESTION, [BASE_QUESTION.id]);
    expect(res.questions).toHaveLength(1);
    expect(res.questions[0].id).toBe('CALC-CH2-01-VAR-1');
    expect(res.questions[0].chapter_no).toBe(2);
    expect(res.questions[0].knowledge_point).toBe('洛必达法则');
    expect(res.questions[0].tags).toEqual(
      expect.arrayContaining(['泰勒展开', 'AI变式', '举一反三']),
    );
  });

  it('兼容单对象与 { questions: [...] } 包装格式', () => {
    const singleRaw = JSON.stringify({
      id: 'CUSTOM-VAR-A',
      stem: '计算极限 $\\lim_{x\\to 0}\\frac{e^x-1-x}{x^2}$',
      answer: '$\\frac{1}{2}$',
    });
    const singleRes = parseVariantQuestionsJson(singleRaw, BASE_QUESTION);
    expect(singleRes.questions).toHaveLength(1);
    expect(singleRes.questions[0].id).toBe('CUSTOM-VAR-A');

    const wrappedRaw = JSON.stringify({
      questions: [
        { stem: '变式一：$x^2=1$ 求 $x$', answer: '$\\pm 1$' },
        { stem: '变式二：$x^2=4$ 求 $x$', answer: '$\\pm 2$' },
      ],
    });
    const wrappedRes = parseVariantQuestionsJson(wrappedRaw, BASE_QUESTION);
    expect(wrappedRes.questions).toHaveLength(2);
    expect(wrappedRes.questions[0].id).toBe('CALC-CH2-01-VAR-1');
    expect(wrappedRes.questions[1].id).toBe('CALC-CH2-01-VAR-2');
  });

  it('检测到 ID 冲突时自动重命名为不冲突的 -VAR-N', () => {
    const raw = JSON.stringify([
      { id: 'CALC-CH2-01', stem: '冲突原题 ID 的变式一', answer: '1' },
      { id: 'CALC-CH2-01-VAR-1', stem: '与已存在 VAR-1 冲突的变式二', answer: '2' },
    ]);
    const res = parseVariantQuestionsJson(raw, BASE_QUESTION, [
      'CALC-CH2-01',
      'CALC-CH2-01-VAR-1',
    ]);
    expect(res.questions.map((q) => q.id)).toEqual([
      'CALC-CH2-01-VAR-2',
      'CALC-CH2-01-VAR-3',
    ]);
    expect(res.renamedIds).toEqual([
      { original: 'CALC-CH2-01', resolved: 'CALC-CH2-01-VAR-2' },
      { original: 'CALC-CH2-01-VAR-1', resolved: 'CALC-CH2-01-VAR-3' },
    ]);
  });

  it('严格拦截缺失字段、非法题型与越界难度', () => {
    expect(() =>
      parseVariantQuestionsJson(JSON.stringify([{ answer: '1' }]), BASE_QUESTION),
    ).toThrow(/stem/);

    expect(() =>
      parseVariantQuestionsJson(
        JSON.stringify([{ stem: '题干', q_type: 'essay' }]),
        BASE_QUESTION,
      ),
    ).toThrow(/q_type/);

    expect(() =>
      parseVariantQuestionsJson(
        JSON.stringify([{ stem: '题干', difficulty: 9 }]),
        BASE_QUESTION,
      ),
    ).toThrow(/difficulty/);
  });

  it('拦截含 \\ce{} 或未闭合 $ 的 KaTeX 语法错误', () => {
    expect(() =>
      parseVariantQuestionsJson(
        JSON.stringify([{ stem: '反应 $\\ce{H2 + O2 -> H2O}$', answer: '1' }]),
        BASE_QUESTION,
      ),
    ).toThrow(/\\ce\{\}/);

    expect(() =>
      parseVariantQuestionsJson(
        JSON.stringify([{ stem: '未闭合公式 $x^2 + 1', answer: '1' }]),
        BASE_QUESTION,
      ),
    ).toThrow(/未闭合/);

    expect(validateBasicKatexSyntax('正常转义 \\$100 与公式 $x+1$')).toEqual([]);
  });
});

describe('bumpPackVersion', () => {
  it('正确递增末位数字段并兼容非纯数字后缀与边界输入', () => {
    expect(bumpPackVersion('2026.12.2')).toBe('2026.12.3');
    expect(bumpPackVersion('1.0.9')).toBe('1.0.10');
    expect(bumpPackVersion('2026.12.2-beta')).toBe('2026.12.3-beta');
    expect(bumpPackVersion('v1.2')).toBe('v1.3');
    expect(bumpPackVersion('draft')).toBe('draft.1');
    expect(bumpPackVersion('')).toBe('1.0.1');
  });
});

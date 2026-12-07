import { validateBasicKatexSyntax } from '@/core/rich-text';
import { db, nowIso } from '@/storage';
import {
  QuestionInputSchema,
  type InstalledCourseRecord,
  type QuestionInput,
  type QuestionRecord,
} from '@/types';

export interface BuildVariantPromptOptions {
  /** 期望生成的变式题数量（自动限制在 1~3 之间，默认 2） */
  count?: number;
  /** 该题历史错因标签（用于针对性强化易错点） */
  errorTags?: string[];
  /** 额外补充要求（可选） */
  extraInstruction?: string;
}

export interface ParseVariantResult {
  questions: QuestionInput[];
  renamedIds: Array<{ original: string; resolved: string }>;
}

const DEFAULT_VARIANT_TAGS = ['AI变式', '举一反三'] as const;

/**
 * 构造 AI 错题「举一反三」变式出题提示词。
 * 要求 AI 严格输出符合 QuestionInputSchema 的 JSON 数组，使用标准 KaTeX 且禁止 \ce{}。
 */
export function buildVariantPrompt(
  course: Pick<InstalledCourseRecord, 'name'> & Partial<Pick<InstalledCourseRecord, 'id'>>,
  question: QuestionRecord,
  options: BuildVariantPromptOptions = {},
): string {
  const count = Math.max(1, Math.min(3, Math.round(options.count ?? 2)));
  const cleanTags = Array.from(
    new Set((options.errorTags ?? []).map((t) => t.trim()).filter(Boolean)),
  );
  const courseName = course.name?.trim() || '当前课程';

  const lines: string[] = [
    `你是一位严谨的西安交通大学（XJTU）《${courseName}》课程命题助教。`,
    `请根据下方【原错题】的核心考点与学生历史易错点，为我设计 ${count} 道「举一反三」变式练习题。`,
    '',
    '【变式命题要求】',
    `1. 必须生成 ${count} 道题，保持与原题相同的核心考点（${question.knowledge_point}），通过更换数值、条件表述、设问角度或反例构造来检验是否真正掌握，严禁仅做同义词替换或照抄原题。`,
    cleanTags.length > 0
      ? `2. 重点针对学生历史错因「${cleanTags.join('、')}」设计易错陷阱与解析提醒。`
      : '2. 在解析中重点点明考场常见失分点与关键切入思路。',
    '3. 公式规范：所有数学/物理/化学公式必须使用标准 KaTeX 语法（行内 `$...$`，独立 `$$...$$`），严禁使用 `\\ce{}`（请改用 `\\mathrm{}`、`\\rightarrow` 等标准 LaTeX）。',
    '4. 请务必只输出一个 ```json ... ``` 代码块，内容为 JSON 数组（纯合法 JSON；字符串内反斜杠请双写如 `\\\\frac`、`\\\\int`）：',
    '',
    '```json',
    '[',
    '  {',
    `    "id": "${question.id}-VAR-1",`,
    `    "chapter_no": ${question.chapter_no},`,
    `    "knowledge_point": "${question.knowledge_point}",`,
    `    "q_type": "${question.q_type}",`,
    `    "difficulty": ${question.difficulty},`,
    '    "stem": "变式题完整题干（支持标准 KaTeX）",',
    question.q_type === 'choice' || question.q_type === 'multi_choice' || question.q_type === 'tf'
      ? '    "options": ["A. 选项一", "B. 选项二", "C. 选项三", "D. 选项四"],'
      : '    "options": null,',
    '    "answer": "标准答案（选择题写选项字母如 A 或 AB）",',
    '    "analysis": "分步详细解析与避坑提醒（标准 KaTeX，禁止 \\\\ce{}）",',
    '    "tags": ["AI变式", "举一反三"]',
    '  }',
    ']',
    '```',
    '',
    '【原错题信息】',
    `- 原题 ID：${question.id}`,
    `- 章节与考点：第 ${question.chapter_no} 章 · ${question.knowledge_point}`,
    `- 题型：${question.q_type} · 难度：${question.difficulty}/4`,
    cleanTags.length > 0 ? `- 历史错因标签：${cleanTags.join('、')}` : '',
    `- 原题干：\n${question.stem}`,
    Array.isArray(question.options) && question.options.length > 0
      ? `- 原选项：\n${question.options.join('\n')}`
      : '',
    question.answer ? `- 原参考答案：${question.answer}` : '',
    question.analysis ? `- 原解析：\n${question.analysis}` : '',
  ];

  if (options.extraInstruction?.trim()) {
    lines.push('', `【补充要求】\n${options.extraInstruction.trim()}`);
  }

  return lines.filter((item) => item !== '').join('\n');
}

/** 修复 LLM 在 JSON 字符串内常见未双写转义的 LaTeX 反斜杠及尾部多余逗号 */
function repairCommonLlmJson(candidate: string): string {
  let repaired = '';
  let inString = false;
  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate[i];
    if (!inString) {
      if (ch === '"') inString = true;
      repaired += ch;
      continue;
    }
    if (ch === '"') {
      inString = false;
      repaired += ch;
      continue;
    }
    if (ch === '\\') {
      const next = candidate[i + 1];
      if (!next) {
        repaired += '\\\\';
        continue;
      }
      if ('"\\/bfnrt'.includes(next)) {
        repaired += ch + next;
        i++;
        continue;
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}/.test(candidate.slice(i + 2, i + 6))) {
        repaired += ch + candidate.slice(i + 1, i + 6);
        i += 5;
        continue;
      }
      repaired += '\\\\';
      continue;
    }
    repaired += ch;
  }
  return repaired.replace(/,\s*([}\]])/g, '$1');
}

function tryParseJsonCandidate(candidate: string): unknown | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(repairCommonLlmJson(trimmed));
    } catch {
      return null;
    }
  }
}

/** 扫描混杂自然语言文本中最外层平衡的 `{...}` 或 `[...]` JSON 片段 */
function findBalancedJsonSlices(text: string): string[] {
  const slices: string[] = [];
  for (let start = 0; start < text.length; start++) {
    const openCh = text[start];
    if (openCh !== '{' && openCh !== '[') continue;

    const stack: string[] = [openCh === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start + 1; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        stack.push('}');
      } else if (ch === '[') {
        stack.push(']');
      } else if (ch === '}' || ch === ']') {
        if (stack[stack.length - 1] === ch) {
          stack.pop();
          if (stack.length === 0) {
            end = i;
            break;
          }
        } else {
          break;
        }
      }
    }

    if (end > start) {
      slices.push(text.slice(start, end + 1));
      start = end;
    }
  }
  return slices;
}

function extractRawQuestionList(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.questions)) return obj.questions;
    if (Array.isArray(obj.variants)) return obj.variants;
    if (Array.isArray(obj.items)) return obj.items;
    if (Array.isArray(obj.data)) return obj.data;
    if ('stem' in obj || 'knowledge_point' in obj || 'q_type' in obj) {
      return [obj];
    }
  }
  return null;
}

function allocateUniqueVariantId(
  preferredId: string | undefined,
  baseId: string,
  usedIds: Set<string>,
): { id: string; wasRenamed: boolean } {
  const cleanPref = (preferredId ?? '').trim();
  if (cleanPref && !usedIds.has(cleanPref)) {
    usedIds.add(cleanPref);
    return { id: cleanPref, wasRenamed: false };
  }

  let seq = 1;
  while (usedIds.has(`${baseId}-VAR-${seq}`)) {
    seq++;
  }
  const resolved = `${baseId}-VAR-${seq}`;
  usedIds.add(resolved);
  return { id: resolved, wasRenamed: Boolean(cleanPref) && cleanPref !== resolved };
}

function checkQuestionKatexFields(q: QuestionInput, index: number): void {
  const fields: Array<{ label: string; value: string }> = [
    { label: '题干', value: q.stem },
    { label: '答案', value: q.answer },
    { label: '解析', value: q.analysis },
  ];
  if (Array.isArray(q.options)) {
    q.options.forEach((opt, optIdx) => {
      fields.push({ label: `选项 ${optIdx + 1}`, value: opt });
    });
  }

  for (const field of fields) {
    const issues = validateBasicKatexSyntax(field.value);
    if (issues.length > 0) {
      throw new Error(`第 ${index + 1} 题「${field.label}」KaTeX 语法检查未通过：${issues[0]}`);
    }
  }
}

/**
 * 容错解析 AI 返回的变式题目文本：
 * - 自动提取 ```json 代码块，兼容纯 JSON、单对象、数组及 { questions: [...] }
 * - 补全默认字段与 ['AI变式', '举一反三'] 标签
 * - 检测 ID 冲突并自动重命名为 `${baseQuestion.id}-VAR-N`
 * - 使用 QuestionInputSchema 严格校验并检查基础 KaTeX 语法
 */
export function parseVariantQuestionsJson(
  rawText: string,
  baseQuestion: QuestionRecord,
  existingIds: Iterable<string> = [],
): ParseVariantResult {
  const text = rawText.trim();
  if (!text) {
    throw new Error('请先粘贴 AI 返回的变式题目 JSON 内容');
  }

  let rawList: unknown[] | null = null;

  // 1. 优先全文直接解析
  const direct = tryParseJsonCandidate(text);
  if (direct !== null) {
    rawList = extractRawQuestionList(direct);
  }

  // 2. 提取 Markdown ```json ... ``` 或 ``` ... ``` 代码块
  if (!rawList) {
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(text)) !== null) {
      const candidate = tryParseJsonCandidate(match[1]);
      if (candidate !== null) {
        const list = extractRawQuestionList(candidate);
        if (list) {
          rawList = list;
          break;
        }
      }
    }
  }

  // 3. 扫描最外层平衡 JSON 对象或数组
  if (!rawList) {
    const slices = findBalancedJsonSlices(text);
    for (const slice of slices) {
      const candidate = tryParseJsonCandidate(slice);
      if (candidate !== null) {
        const list = extractRawQuestionList(candidate);
        if (list) {
          rawList = list;
          break;
        }
      }
    }
  }

  if (!rawList) {
    throw new Error('未能从文本中识别出有效的变式题目 JSON，请确认完整复制了 AI 的输出');
  }
  if (rawList.length === 0) {
    throw new Error('AI 返回的变式题目列表为空');
  }

  const usedIds = new Set<string>(existingIds);
  usedIds.add(baseQuestion.id);

  const questions: QuestionInput[] = [];
  const renamedIds: Array<{ original: string; resolved: string }> = [];

  for (let i = 0; i < rawList.length; i++) {
    const rawItem = rawList[i];
    if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
      throw new Error(`第 ${i + 1} 条数据不是合法的题目对象`);
    }

    const obj = rawItem as Record<string, unknown>;
    const preferredId = typeof obj.id === 'string' ? obj.id : undefined;
    const { id: resolvedId, wasRenamed } = allocateUniqueVariantId(
      preferredId,
      baseQuestion.id,
      usedIds,
    );
    if (wasRenamed && preferredId) {
      renamedIds.push({ original: preferredId.trim(), resolved: resolvedId });
    }

    const rawTags = Array.isArray(obj.tags)
      ? obj.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];
    const mergedTags = Array.from(new Set([...rawTags, ...DEFAULT_VARIANT_TAGS]));

    const normalizedOptions =
      obj.options === undefined
        ? null
        : Array.isArray(obj.options)
          ? obj.options.map((o) => String(o))
          : obj.options;

    const candidate = {
      id: resolvedId,
      chapter_no: obj.chapter_no ?? baseQuestion.chapter_no,
      knowledge_point: obj.knowledge_point ?? baseQuestion.knowledge_point,
      q_type: obj.q_type ?? baseQuestion.q_type,
      source_year: obj.source_year ?? '',
      source_detail: obj.source_detail ?? `AI举一反三变式（原题 ${baseQuestion.id}）`,
      exam_type: obj.exam_type ?? baseQuestion.exam_type,
      frequency: obj.frequency ?? baseQuestion.frequency,
      similar_sources: obj.similar_sources ?? baseQuestion.id,
      difficulty: obj.difficulty ?? baseQuestion.difficulty,
      estimated_minutes: obj.estimated_minutes ?? baseQuestion.estimated_minutes,
      stem: obj.stem,
      options: normalizedOptions,
      answer: obj.answer ?? '',
      analysis: obj.analysis ?? '',
      is_mock_reserved: obj.is_mock_reserved ?? false,
      tags: mergedTags,
    };

    const parsed = QuestionInputSchema.safeParse(candidate);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldPath = firstIssue?.path.join('.') || '未知字段';
      throw new Error(
        `第 ${i + 1} 题字段校验失败（${fieldPath}）：${firstIssue?.message ?? '格式不合法'}`,
      );
    }

    checkQuestionKatexFields(parsed.data, i);
    questions.push(parsed.data);
  }

  return { questions, renamedIds };
}

/**
 * 将校验后的变式题目批量写入 db.questions 并刷新课程 updated_at（绝不影响现有作答记录）。
 */
export async function saveVariantQuestionsToCourse(
  courseId: string,
  questions: QuestionInput[],
): Promise<{ savedCount: number; ids: string[] }> {
  if (!courseId) throw new Error('缺少目标课程 ID');
  if (!questions.length) throw new Error('没有可入库的变式题目');

  const records: QuestionRecord[] = questions.map((q) => ({
    ...q,
    course_id: courseId,
  }));

  const ts = nowIso();
  await db.transaction('rw', db.questions, db.courses, async () => {
    await db.questions.bulkPut(records);
    await db.courses.update(courseId, { updated_at: ts });
  });

  return {
    savedCount: records.length,
    ids: records.map((r) => r.id),
  };
}

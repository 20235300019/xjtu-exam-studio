import { isHandwriteQuestion, type EnergyTier, type ExportScope } from '@/core/study-scheduler';
import { computeWeekendRefresh } from '@/core/weekend-refresher';
import {
  createUuid,
  db,
  getCourseAttemptsDesc,
  nowIso,
  recordAttemptBatch,
  type RecordAttemptInput,
} from '@/storage';
import {
  DEFAULT_APP_SETTINGS,
  type AttemptResult,
  type QuestionRecord,
  type StudyPlanRecord,
} from '@/types';

export interface ParsedGradingRecord {
  question_id: string;
  plan_id?: string;
  result: AttemptResult | 'unanswered';
  score_ratio?: number;
  error_tags: string[];
  user_answer_summary: string;
  feedback: string;
}

export interface ParsedGradingPayload {
  planId?: string;
  courseId?: string;
  summary: string;
  pdfRef?: string;
  markPlanGraded?: boolean;
  records: ParsedGradingRecord[];
}

export interface ImportGradingOptions {
  defaultCourseId?: string;
  defaultPlanId?: string;
  refreshWeekend?: boolean;
  markPlanGraded?: boolean;
}

export interface ImportGradingResult {
  totalImported: number;
  skippedUnanswered: number;
  unmatchedIds: string[];
  counts: {
    correct: number;
    careless: number;
    partial: number;
    wrong: number;
  };
  summary: string;
  targetPlanIds: string[];
  refreshedWeeks: number[];
  message: string;
}

const VALID_RESULTS = new Set<AttemptResult>(['correct', 'careless', 'partial', 'wrong']);
const UNANSWERED_RESULTS = new Set(['unanswered', 'blank', 'skip', 'skipped']);

export const DEFAULT_AI_ASK_PROMPT = '请结合本题考点，分步讲透解题思路与易错点';
export const PENDING_AI_ASK_STORAGE_KEY = 'xjtu_exam_pending_ai_ask_v1';
export const PENDING_AI_ASK_EVENT = 'xjtu-pending-ai-ask-changed';

export interface PendingAiAskDraft {
  courseId: string;
  courseName: string;
  questionId: string | null;
  questionTitle: string;
  selectedText: string;
  promptText: string;
  createdAt: string;
}

/** 解析用户追问输入；若为空则自动回落到智能默认追问 */
export function resolveAiAskPrompt(
  rawPrompt: string,
  options?: { selectedText?: string },
): string {
  const trimmed = rawPrompt.trim();
  if (trimmed) return trimmed;
  if (options?.selectedText?.trim()) {
    return '请结合本题考点，详细讲透我划选的这一步为什么成立，以及解题思路与易错点。';
  }
  return DEFAULT_AI_ASK_PROMPT;
}

/** 构造包含题目上下文与用户追问的完整提示词文本 */
export function buildCopyableContextPrompt(params: {
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  userPrompt?: string;
}): string {
  const parts: string[] = [`我正在复习西交《${params.courseName || '期末课程'}》，请帮我详细解答：`];
  const q = params.question;
  if (q) {
    parts.push(
      `【题目】(${q.id} · 第${q.chapter_no}章 · ${q.knowledge_point}${q.source_detail ? ` · ${q.source_detail}` : ''})\n${q.stem}`,
    );
    if (Array.isArray(q.options) && q.options.length > 0) {
      parts.push(`【选项】\n${q.options.join('\n')}`);
    }
    if (q.answer) parts.push(`【参考答案】${q.answer}`);
    if (q.analysis) parts.push(`【原解析】\n${q.analysis}`);
  }
  if (params.selectedText?.trim()) {
    parts.push(`【我划选卡住的片段】\n「${params.selectedText.trim()}」`);
  }
  parts.push(
    `【我的追问】\n${(params.userPrompt || DEFAULT_AI_ASK_PROMPT).trim()}`,
  );
  return parts.join('\n\n');
}

export function loadPendingAiAskDraft(): PendingAiAskDraft | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_AI_ASK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAiAskDraft>;
    if (!parsed || typeof parsed !== 'object' || !parsed.promptText) return null;
    return {
      courseId: String(parsed.courseId || ''),
      courseName: String(parsed.courseName || '期末复习'),
      questionId: parsed.questionId ? String(parsed.questionId) : null,
      questionTitle: String(parsed.questionTitle || parsed.questionId || 'AI 追问'),
      selectedText: String(parsed.selectedText || ''),
      promptText: String(parsed.promptText),
      createdAt: String(parsed.createdAt || ''),
    };
  } catch {
    return null;
  }
}

export function savePendingAiAskDraft(draft: PendingAiAskDraft): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(PENDING_AI_ASK_STORAGE_KEY, JSON.stringify(draft));
    window.dispatchEvent(new Event(PENDING_AI_ASK_EVENT));
  } catch {
    // 忽略隐私模式下 sessionStorage 异常
  }
}

export function clearPendingAiAskDraft(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(PENDING_AI_ASK_STORAGE_KEY);
    window.dispatchEvent(new Event(PENDING_AI_ASK_EVENT));
  } catch {
    // 忽略异常
  }
}

/** 预生成本机 Gemini App 协同批改完整指令文本（可在切换试卷/档位/导出范围时同步在内存中拼装） */
export function buildGeminiCollabGradingPrompt(params: {
  courseId: string;
  courseName: string;
  plan: StudyPlanRecord;
  questions: QuestionRecord[];
  energyTier?: EnergyTier;
  exportScope?: ExportScope;
}): string {
  const {
    courseId,
    courseName,
    plan,
    questions,
    energyTier = 'standard',
    exportScope = 'all',
  } = params;
  const tierLabel =
    energyTier === 'minimum'
      ? '保底档核心筛选'
      : energyTier === 'custom'
        ? '自定义档'
        : '标准档全量';
  const isHandwriteOnly = exportScope === 'handwrite_only';
  const handwriteCount = isHandwriteOnly
    ? questions.filter((q) => isHandwriteQuestion(q)).length
    : questions.length;
  const scopeLabel = isHandwriteOnly
    ? `仅含填空与大题导出（手写 ${handwriteCount} 题 / 原卷共 ${questions.length} 题，已附全部题单供批改回填）`
    : exportScope === 'custom'
      ? '自定义选题导出（已附全部题单供批改回填）'
      : '全部题目';

  const qListText =
    questions.length > 0
      ? questions
          .map((q, idx) => {
            const scopeNote =
              isHandwriteOnly && !isHandwriteQuestion(q)
                ? ' | 客观题（卷面有作答则批改入库）'
                : '';
            return [
              `【第 ${idx + 1} 题 | question_id: ${q.id} | 题型: ${q.q_type} | 考点: ${q.knowledge_point}${scopeNote}】`,
              `题干：${q.stem}`,
              Array.isArray(q.options) && q.options.length > 0
                ? `选项：${q.options.join(' / ')}`
                : '',
              `标准答案：${q.answer || '（无单一固定文本答案，请结合参考解析核验）'}`,
              q.analysis ? `参考解析：${q.analysis}` : '',
            ]
              .filter(Boolean)
              .join('\n');
          })
          .join('\n\n---\n\n')
      : '（当前筛选下暂无题目，请先在应用内切回「标准档」后重新复制指令）';

  return [
    `你是一位严谨细致的西安交通大学（XJTU）《${courseName}》课程阅卷助教。`,
    '请结合我同时发送给你的 GoodNotes 手写答卷 PDF / 解题照片（含推导过程、涂改痕迹与最终答案），对照下方【本卷题目与标准答案】逐题批改。',
    '',
    '【当前试卷信息】',
    `- 学科：${courseName}（course_id: ${courseId}）`,
    `- 卷子 / 任务 ID：${plan.id}（${plan.title} · ${tierLabel} · ${scopeLabel}）`,
    plan.chapters_covered ? `- 涵盖章节：${plan.chapters_covered}` : '',
    '- ⚠️ 批改范围与作答判定规则：学生可能只手写了填空和大题，也可能连同选择题/判断题一起作答。凡是卷面上有作答痕迹的题目（包括选择题），请全部输出到 `records` 中；卷面空白未做的题目请直接跳过或将 `result` 标为 `unanswered`。',
    isHandwriteOnly
      ? '- 当前导出范围为「仅含填空与大题」模式，但下方仍附上了本卷全部题目的 `question_id`、题干与标准答案，方便你对卷面上出现的任意题型（含选择/多选/判断题）一并批改回填，切勿遗漏。'
      : '',
    '',
    '【四档批改评级标准（result 字段严格四选一）】',
    '- "correct"（已掌握，score_ratio 建议 1.0）：最终结论正确，且核心推导步骤无实质性错误；',
    '- "careless"（粗心，score_ratio 建议 0.75）：思路与方法正确，但正负号漏写、算术展开失误、抄错数字、漏写单位/常数 C 等非知识性失误；',
    '- "partial"（卡顿，score_ratio 建议 0.55）：大方向或切入点正确，但中途卡壳、公式记忆不熟、分类讨论漏情况或未写完整；',
    '- "wrong"（不会，score_ratio 建议 0.0）：核心概念/方法错误、完全偏题或不会做（若卷面该题完全空白未作答且希望跳过录入，可标为 "unanswered"）。',
    '',
    '【严格 JSON 输出格式要求】',
    '请务必只输出一个 ```json ... ``` 代码块（纯合法 JSON；公式中的反斜杠请双写如 \\\\frac、\\\\int，避免破坏 JSON 转义）：',
    '```json',
    '{',
    `  "plan_id": "${plan.id}",`,
    `  "course_id": "${courseId}",`,
    '  "summary": "整卷总体评价与提分建议（1~2句简体中文）",',
    '  "records": [',
    '    {',
    '      "question_id": "必须严格原样填写下方每题的 question_id",',
    '      "result": "correct | careless | partial | wrong",',
    '      "score_ratio": 1.0,',
    '      "error_tags": ["简短错因标签，如：正负号漏写（全对时填 []）"],',
    '      "user_answer_summary": "简述学生手写了什么（如结论或卡壳处）",',
    '      "feedback": "具体中文批改点评与考场避坑提醒（行内公式用 $...$，禁止 \\\\ce{}）"',
    '    }',
    '  ]',
    '}',
    '```',
    '',
    '【本卷完整题目与标准答案】',
    qListText,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

/** 隐藏 textarea + execCommand('copy') 同步复制，保障 iPadOS Safari 手势不丢失 */
export function trySyncExecCommandCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText =
      'position:fixed;top:0;left:-9999px;width:2em;height:2em;padding:0;border:none;outline:none;box-shadow:none;background:transparent;opacity:0;';
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * 同步触发复制（优先调用 navigator.clipboard.writeText，同时执行隐藏 textarea 同步兜底），
 * 全程不使用 await，避免 iPadOS Safari 在跳转前丢失用户点击手势。
 */
export function copyTextPreservingGesture(text: string): {
  syncCopied: boolean;
  asyncCopyPromise: Promise<boolean> | null;
} {
  let asyncCopyPromise: Promise<boolean> | null = null;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      asyncCopyPromise = navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
    } catch {
      asyncCopyPromise = null;
    }
  }
  const syncCopied = trySyncExecCommandCopy(text);
  return { syncCopied, asyncCopyPromise };
}

/** 同步打开 Gemini 地址（兼容 https:// 网页与 shortcuts:// 等自定义 URL Scheme） */
export function openExternalGeminiUrl(rawUrl?: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const target = (rawUrl || '').trim() || DEFAULT_APP_SETTINGS.gemini_app_url;
  const isHttp = /^https?:\/\//i.test(target);
  if (!isHttp) {
    // 自定义协议（如 shortcuts://run-shortcut?name=...）直接触发协议跳转
    window.location.href = target;
    return;
  }

  const a = document.createElement('a');
  a.href = target;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** 修复 LLM 在 JSON 字符串里常见未双写转义的 LaTeX 反斜杠（如 \frac、\int）及尾部多余逗号 */
function repairCommonLlmJson(candidate: string): string {
  // 1. 修复字符串内非法反斜杠转义：\x（x 不是 " \ / b f n r t u）-> \\x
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

  // 2. 移除对象/数组结尾多余逗号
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

/** 从混杂自然语言文本中扫描平衡的最外层 JSON 对象 `{...}` 或数组 `[...]` 片段 */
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

function isLikelyGradingRoot(val: unknown): boolean {
  if (Array.isArray(val)) {
    return (
      val.length > 0 &&
      val.every(
        (item) =>
          typeof item === 'object' &&
          item !== null &&
          ('question_id' in item || 'id' in item || 'result' in item),
      )
    );
  }
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>;
    return Array.isArray(obj.records) || Array.isArray(obj.results) || Array.isArray(obj.items);
  }
  return false;
}

/** 容错提取并解析 Gemini 回复中的批改 JSON（兼容整段聊天文本、```json 代码块、对象或数组） */
export function extractGradingPayload(rawText: string): ParsedGradingPayload {
  const text = rawText.trim();
  if (!text) {
    throw new Error('请先粘贴 Gemini 的批改回复内容');
  }

  let parsedRoot: unknown = null;

  // 1. 优先尝试全文直解析
  const direct = tryParseJsonCandidate(text);
  if (direct !== null && isLikelyGradingRoot(direct)) {
    parsedRoot = direct;
  }

  // 2. 提取 Markdown 代码块 ```json ... ``` 或 ``` ... ```
  if (parsedRoot === null) {
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(text)) !== null) {
      const candidate = tryParseJsonCandidate(match[1]);
      if (candidate !== null && isLikelyGradingRoot(candidate)) {
        parsedRoot = candidate;
        break;
      }
    }
  }

  // 3. 扫描最外层平衡 JSON 对象或数组
  if (parsedRoot === null) {
    const slices = findBalancedJsonSlices(text);
    for (const slice of slices) {
      const candidate = tryParseJsonCandidate(slice);
      if (candidate !== null && isLikelyGradingRoot(candidate)) {
        parsedRoot = candidate;
        break;
      }
    }
  }

  if (parsedRoot === null) {
    throw new Error(
      '未能从文本中识别出有效的批改 JSON（需包含 records 数组或题目批改对象数组）。请确认完整复制了 Gemini 的回复。',
    );
  }

  let rawRecords: unknown[] = [];
  let rootObj: Record<string, unknown> = {};
  if (Array.isArray(parsedRoot)) {
    rawRecords = parsedRoot;
  } else {
    rootObj = parsedRoot as Record<string, unknown>;
    if (Array.isArray(rootObj.records)) rawRecords = rootObj.records;
    else if (Array.isArray(rootObj.results)) rawRecords = rootObj.results;
    else if (Array.isArray(rootObj.items)) rawRecords = rootObj.items;
  }

  if (rawRecords.length === 0) {
    throw new Error('批改 JSON 中缺少非空的 records 数组');
  }

  const records: ParsedGradingRecord[] = rawRecords
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((r) => {
      const rawRes = String(r.result ?? 'wrong').trim().toLowerCase();
      let result: ParsedGradingRecord['result'];
      if (UNANSWERED_RESULTS.has(rawRes)) {
        result = 'unanswered';
      } else if (VALID_RESULTS.has(rawRes as AttemptResult)) {
        result = rawRes as AttemptResult;
      } else {
        result = 'wrong';
      }

      const scoreRatio =
        typeof r.score_ratio === 'number' && !Number.isNaN(r.score_ratio)
          ? Math.max(0, Math.min(1, r.score_ratio))
          : undefined;

      const errorTags = Array.isArray(r.error_tags)
        ? r.error_tags.map((t) => String(t).trim()).filter(Boolean)
        : [];

      return {
        question_id: String(r.question_id ?? r.id ?? '').trim(),
        plan_id: r.plan_id ? String(r.plan_id).trim() : undefined,
        result,
        score_ratio: scoreRatio,
        error_tags: errorTags,
        user_answer_summary: String(r.user_answer_summary ?? '').trim(),
        feedback: String(r.feedback ?? '').trim(),
      };
    })
    .filter((r) => Boolean(r.question_id));

  if (records.length === 0) {
    throw new Error('批改记录缺少有效的 question_id');
  }

  return {
    planId: rootObj.plan_id ? String(rootObj.plan_id).trim() : undefined,
    courseId:
      rootObj.course_id || rootObj.subject_id
        ? String(rootObj.course_id || rootObj.subject_id).trim()
        : undefined,
    summary: String(rootObj.summary ?? '').trim(),
    pdfRef: rootObj.pdf_ref ? String(rootObj.pdf_ref).trim() : undefined,
    markPlanGraded:
      typeof rootObj.mark_plan_graded === 'boolean' ? rootObj.mark_plan_graded : undefined,
    records,
  };
}

export interface ManualGradeEntry {
  questionId: string;
  result: AttemptResult;
  errorTags?: string[];
}

/** 统一批量提交批改/自评记录：写入 Dexie、更新遗忘曲线与计划状态，并按需刷新周末查漏补缺卷 */
async function commitGradingRecords(params: {
  inputs: RecordAttemptInput[];
  primaryPlanId?: string;
  primaryCourseId: string;
  defaultPlanId?: string;
  markPlanGraded: boolean;
  refreshWeekend: boolean;
  summary: string;
  counts: { correct: number; careless: number; partial: number; wrong: number };
  skippedUnanswered?: number;
  unmatchedIds?: string[];
  allPlans?: StudyPlanRecord[];
}): Promise<ImportGradingResult> {
  const {
    inputs,
    primaryPlanId,
    primaryCourseId,
    defaultPlanId,
    markPlanGraded,
    refreshWeekend,
    summary,
    counts,
    skippedUnanswered = 0,
    unmatchedIds = [],
  } = params;
  const allPlans = params.allPlans ?? (await db.study_plans.toArray());
  const planById = new Map(allPlans.map((p) => [p.id, p]));

  await recordAttemptBatch(inputs, {
    planId: primaryPlanId,
    courseId: primaryCourseId,
    markPlanGraded,
  });

  // 若一次导入跨多个 plan_id，补齐其余关联计划的已批改状态
  const targetPlanIds = [
    ...new Set(inputs.map((i) => i.plan_id).filter((id): id is string => Boolean(id))),
  ];
  if (markPlanGraded) {
    const ts = nowIso();
    for (const pid of targetPlanIds) {
      if (pid === primaryPlanId) continue;
      const planMeta = planById.get(pid);
      if (!planMeta) continue;
      const prevPlan = await db.plan_progress.get(pid);
      await db.plan_progress.put({
        plan_id: pid,
        course_id: planMeta.course_id,
        status: 'graded',
        dynamic_items: prevPlan?.dynamic_items,
        dynamic_notes: prevPlan?.dynamic_notes,
        guide_unlocked: prevPlan?.guide_unlocked,
        updated_at: ts,
      });
    }
  }

  // 若在练习页当前计划下存在未确认的 PDF 提交，一并标记为已核对入库
  if (defaultPlanId) {
    const subs = await db.submissions.where('plan_id').equals(defaultPlanId).toArray();
    const ts = nowIso();
    for (const sub of subs) {
      if (sub.status !== 'confirmed') {
        await db.submissions.update(sub.id, {
          status: 'confirmed',
          updated_at: ts,
        });
      }
    }
  }

  // 同步智能刷新对应周次的周末查漏补缺卷
  const refreshedWeeks: number[] = [];
  if (refreshWeekend) {
    const weekTargets = new Map<string, { courseId: string; weekNo: number }>();
    for (const pid of targetPlanIds) {
      const p = planById.get(pid);
      if (p && p.plan_type !== 'weekend_review') {
        weekTargets.set(`${p.course_id}::${p.week_no}`, {
          courseId: p.course_id,
          weekNo: p.week_no,
        });
      }
    }

    for (const { courseId, weekNo } of weekTargets.values()) {
      const weekendPlan = allPlans.find(
        (p) => p.course_id === courseId && p.week_no === weekNo && p.plan_type === 'weekend_review',
      );
      if (!weekendPlan || weekendPlan.id === defaultPlanId) continue;

      const weekdayPlanIds = new Set(
        allPlans
          .filter((p) => p.course_id === courseId && p.week_no === weekNo && p.plan_type === 'weekday_drill')
          .map((p) => p.id),
      );
      const [courseQuestions, attemptsDesc, prevProgress] = await Promise.all([
        db.questions.where('course_id').equals(courseId).toArray(),
        getCourseAttemptsDesc(courseId),
        db.plan_progress.get(weekendPlan.id),
      ]);
      const refreshed = computeWeekendRefresh({
        weekendPlan,
        weekdayPlanIds,
        allQuestions: courseQuestions,
        attemptsDesc,
      });
      await db.plan_progress.put({
        plan_id: weekendPlan.id,
        course_id: courseId,
        status: prevProgress?.status ?? 'todo',
        dynamic_items: refreshed.items,
        dynamic_notes: refreshed.notes,
        guide_unlocked: prevProgress?.guide_unlocked,
        updated_at: nowIso(),
      });
      refreshedWeeks.push(weekNo);
    }
  }

  const message = `已入库 ${inputs.length} 题：已掌握 ${counts.correct} · 粗心 ${counts.careless} · 卡顿 ${counts.partial} · 不会 ${counts.wrong}`;

  return {
    totalImported: inputs.length,
    skippedUnanswered,
    unmatchedIds,
    counts,
    summary,
    targetPlanIds,
    refreshedWeeks,
    message,
  };
}

/** 解析批改回复并统一写入 Dexie.js（attempts / review_schedules / plan_progress / 周末刷新） */
export async function importGeminiGradingJson(
  rawText: string,
  options: ImportGradingOptions = {},
): Promise<ImportGradingResult> {
  const payload = extractGradingPayload(rawText);
  const [allQuestions, allPlans] = await Promise.all([
    db.questions.toArray(),
    db.study_plans.toArray(),
  ]);

  const qById = new Map<string, QuestionRecord>();
  const qByLowerId = new Map<string, QuestionRecord>();
  for (const q of allQuestions) {
    qById.set(q.id, q);
    qByLowerId.set(q.id.toLowerCase(), q);
  }

  const unmatchedIds: string[] = [];
  let skippedUnanswered = 0;
  const inputs: RecordAttemptInput[] = [];
  const counts = { correct: 0, careless: 0, partial: 0, wrong: 0 };

  for (const rec of payload.records) {
    if (rec.result === 'unanswered') {
      skippedUnanswered++;
      continue;
    }

    const matchedQ = qById.get(rec.question_id) ?? qByLowerId.get(rec.question_id.toLowerCase());
    const canonicalQid = matchedQ?.id ?? rec.question_id;
    const courseId = matchedQ?.course_id || payload.courseId || options.defaultCourseId || '';
    if (!courseId) {
      unmatchedIds.push(rec.question_id);
      continue;
    }

    const resolvedPlanId = rec.plan_id || payload.planId || options.defaultPlanId || null;
    const result = rec.result;
    counts[result]++;

    inputs.push({
      question_id: canonicalQid,
      course_id: courseId,
      plan_id: resolvedPlanId,
      result,
      score_ratio: rec.score_ratio,
      error_tags: rec.error_tags,
      feedback: rec.feedback,
      user_answer_summary: rec.user_answer_summary,
      pdf_ref: payload.pdfRef || '',
    });
  }

  if (inputs.length === 0) {
    if (skippedUnanswered > 0 && unmatchedIds.length === 0) {
      throw new Error(`解析到 ${skippedUnanswered} 道空白跳过题目，没有可写入的有效作答记录`);
    }
    throw new Error('未能匹配到本地题库中的题目 ID，请检查当前课程包是否已导入');
  }

  const shouldMarkGraded = options.markPlanGraded ?? payload.markPlanGraded ?? true;
  const primaryPlanId = payload.planId || options.defaultPlanId || inputs[0].plan_id || undefined;
  const primaryCourseId = inputs[0].course_id;

  return commitGradingRecords({
    inputs,
    primaryPlanId,
    primaryCourseId,
    defaultPlanId: options.defaultPlanId,
    markPlanGraded: shouldMarkGraded,
    refreshWeekend: options.refreshWeekend !== false,
    summary: payload.summary,
    counts,
    skippedUnanswered,
    unmatchedIds,
    allPlans,
  });
}

/** 快速手动四档自评批量入库（AI 批改 JSON 解析失败或免贴 JSON 时的保底入口） */
export async function submitManualGradingRecords(params: {
  courseId: string;
  planId: string;
  entries: ManualGradeEntry[];
  refreshWeekend?: boolean;
  markPlanGraded?: boolean;
}): Promise<ImportGradingResult> {
  const { courseId, planId, entries } = params;
  if (!entries || entries.length === 0) {
    throw new Error('请至少为 1 道题目选择四档掌握程度');
  }

  const counts = { correct: 0, careless: 0, partial: 0, wrong: 0 };
  const inputs: RecordAttemptInput[] = entries.map((entry) => {
    counts[entry.result]++;
    return {
      question_id: entry.questionId,
      course_id: courseId,
      plan_id: planId,
      result: entry.result,
      error_tags: entry.errorTags ?? [],
      feedback: '手动四档自评录入',
      user_answer_summary: '',
      pdf_ref: '',
    };
  });

  return commitGradingRecords({
    inputs,
    primaryPlanId: planId,
    primaryCourseId: courseId,
    defaultPlanId: planId,
    markPlanGraded: params.markPlanGraded ?? true,
    refreshWeekend: params.refreshWeekend !== false,
    summary: '手动四档自评批量入库',
    counts,
  });
}

export interface ParsedQaArchive {
  isStructured: boolean;
  questionId: string | null;
  question: string;
  summary: string;
  pitfallTag: string;
  answer: string;
}

export interface ArchiveQaOptions {
  courseId?: string;
  fallbackQuestionId?: string | null;
  fallbackQuestionText?: string;
  selectedText?: string;
  modelLabel?: string;
  syncPitfallTag?: boolean;
}

export interface ArchiveQaResult {
  id: string;
  courseId: string;
  questionId: string | null;
  questionText: string;
  summary: string;
  pitfallTag: string;
  pitfallSyncedToAttempt: boolean;
  aiAnswer: string;
  isStructured: boolean;
}

const QA_ARCHIVE_BLOCK_RE = /\[XJTU_QA_ARCHIVE\]\s*([\s\S]*?)\s*\[\/XJTU_QA_ARCHIVE\]/gi;
const EMPTY_TAG_VALUES = new Set([
  '',
  '无',
  '无。',
  '暂无',
  '空',
  '留空',
  '无明显易错点',
  'none',
  'null',
  'n/a',
  '-',
]);

/** 构造包含 `[XJTU_QA_ARCHIVE]` 一键归档输出模板的追问提示词 */
export function buildGeminiQaArchivePrompt(params: {
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  userPrompt?: string;
}): string {
  const baseContext = buildCopyableContextPrompt(params);
  const qidText = params.question?.id || 'GENERAL';

  return [
    baseContext,
    [
      '请按以下两部分回复：',
      '1. **详细解答**：直接、清晰地回答我的追问，分步讲透思路与关键推导（数学/化学公式使用标准 `$...$` 和 `$$...$$`）。',
      '2. **可一键复制的归档块**：在回复最末尾单独输出一个 `text` 代码块，严格使用以下格式（不要省略起止标记，正文直接写标准 Markdown 和 LaTeX，无需对反斜杠转义，去掉寒暄客套话）：',
      '```text',
      '[XJTU_QA_ARCHIVE]',
      `question_id: ${qidText}`,
      'question: <用一句话概括我的追问>',
      'summary: <一句话核心结论或考场秒杀口诀，供卡片折叠时快速扫视>',
      'pitfall_tag: <若涉及明确易错点，提炼1条10字以内极简避坑标签；没有则留空>',
      '---',
      '<精炼整理后的完整解答笔记，支持 Markdown 与 LaTeX>',
      '[/XJTU_QA_ARCHIVE]',
      '```',
    ].join('\n'),
  ].join('\n\n');
}

/** 检测文本中是否包含 `[XJTU_QA_ARCHIVE]` 归档块 */
export function hasQaArchiveBlock(rawText: string): boolean {
  return /\[XJTU_QA_ARCHIVE\][\s\S]*?\[\/XJTU_QA_ARCHIVE\]/i.test(rawText);
}

function cleanArchiveMetaValue(val: string): string {
  const trimmed = val.trim();
  if (/^<.*>$/.test(trimmed)) return '';
  return trimmed;
}

/** 智能解析 `[XJTU_QA_ARCHIVE]` 归档块；若不含起止标记则自动降级为纯文本普通 AI 笔记 */
export function parseQaArchiveText(
  rawText: string,
  fallback?: { questionId?: string | null; promptText?: string },
): ParsedQaArchive {
  const text = rawText.trim();
  if (!text) {
    throw new Error('请先粘贴或输入 Gemini 的回答内容');
  }

  const matches = [...text.matchAll(QA_ARCHIVE_BLOCK_RE)].map((m) => m[1] ?? '');
  const nonTemplateMatches = matches.filter(
    (block) => !block.includes('<用一句话概括我的追问>') && !block.includes('<精炼整理后的完整解答笔记'),
  );
  const chosenBlock =
    nonTemplateMatches.length > 0
      ? nonTemplateMatches[nonTemplateMatches.length - 1]
      : matches.length > 0
        ? matches[matches.length - 1]
        : null;

  if (chosenBlock === null) {
    return {
      isStructured: false,
      questionId: fallback?.questionId ?? null,
      question: fallback?.promptText?.trim() || '手动归档疑难笔记',
      summary: '',
      pitfallTag: '',
      answer: text,
    };
  }

  const sepMatch = chosenBlock.match(/\r?\n[ \t]*---[ \t]*\r?\n/);
  const headerRaw =
    sepMatch && typeof sepMatch.index === 'number'
      ? chosenBlock.slice(0, sepMatch.index)
      : chosenBlock;
  const bodyRaw =
    sepMatch && typeof sepMatch.index === 'number'
      ? chosenBlock.slice(sepMatch.index + sepMatch[0].length).trim()
      : '';

  let extractedQid = '';
  let extractedQuestion = '';
  let extractedSummary = '';
  let extractedPitfall = '';
  const nonHeaderLines: string[] = [];

  for (const line of headerRaw.split(/\r?\n/)) {
    const kv = line.match(/^\s*(question_id|question|summary|pitfall_tag)\s*[:：]\s*(.*)$/i);
    if (!kv) {
      if (line.trim()) nonHeaderLines.push(line);
      continue;
    }
    const key = kv[1].toLowerCase();
    const val = cleanArchiveMetaValue(kv[2]);
    if (key === 'question_id') extractedQid = val;
    else if (key === 'question') extractedQuestion = val;
    else if (key === 'summary') extractedSummary = val;
    else if (key === 'pitfall_tag') extractedPitfall = val;
  }

  const normalizedQid =
    extractedQid && !['general', '无', '空', '留空', 'none', 'null'].includes(extractedQid.toLowerCase())
      ? extractedQid
      : null;

  const rawTag = extractedPitfall.replace(/^#+/, '').trim();
  const normalizedTag = EMPTY_TAG_VALUES.has(rawTag.toLowerCase()) ? '' : rawTag;

  const finalBody =
    bodyRaw || nonHeaderLines.join('\n').trim() || extractedSummary || text;

  return {
    isStructured: true,
    questionId: normalizedQid ?? fallback?.questionId ?? null,
    question: extractedQuestion || fallback?.promptText?.trim() || 'AI 疑难问答笔记',
    summary: extractedSummary,
    pitfallTag: normalizedTag,
    answer: finalBody,
  };
}

/** 统一解析并归档 AI 问答笔记（支持 `[XJTU_QA_ARCHIVE]` 结构化块与纯文本兜底，支持避坑标签防污染同步） */
export async function archiveQaFromText(
  rawText: string,
  options: ArchiveQaOptions = {},
): Promise<ArchiveQaResult> {
  const parsed = parseQaArchiveText(rawText, {
    questionId: options.fallbackQuestionId ?? null,
    promptText: options.fallbackQuestionText,
  });

  // 优先匹配提取出的 question_id，未命中则兜底关联当前弹窗题目
  let matchedQuestion: QuestionRecord | undefined;
  if (parsed.questionId) {
    matchedQuestion = await db.questions.get(parsed.questionId);
    if (!matchedQuestion) {
      const targetLower = parsed.questionId.toLowerCase();
      const allQs = await db.questions.toArray();
      matchedQuestion = allQs.find((q) => q.id.toLowerCase() === targetLower);
    }
  }
  if (!matchedQuestion && options.fallbackQuestionId) {
    matchedQuestion = await db.questions.get(options.fallbackQuestionId);
  }

  const targetQuestionId = matchedQuestion?.id ?? options.fallbackQuestionId ?? null;
  const targetCourseId = matchedQuestion?.course_id || options.courseId || 'general';

  const shouldSyncPitfall = options.syncPitfallTag !== false && Boolean(parsed.pitfallTag);
  const appliedPitfallTag = shouldSyncPitfall ? parsed.pitfallTag : '';

  const ts = nowIso();
  const id = createUuid();
  await db.qa_notes.put({
    id,
    course_id: targetCourseId,
    question_id: targetQuestionId,
    selected_text: (options.selectedText || '').trim(),
    user_question: parsed.question,
    summary: parsed.summary || undefined,
    pitfall_tag: appliedPitfallTag || undefined,
    ai_answer: parsed.answer,
    model_used: options.modelLabel || (parsed.isStructured ? 'Gemini App 协同' : 'Gemini App 协同'),
    created_at: ts,
    updated_at: ts,
    deleted_at: null,
  });

  let pitfallSyncedToAttempt = false;
  if (appliedPitfallTag && targetQuestionId) {
    const qAttempts = await db.attempts.where('question_id').equals(targetQuestionId).toArray();
    qAttempts.sort((a, b) => b.created_at.localeCompare(a.created_at));
    const latest = qAttempts[0];
    if (latest) {
      const existingTags = Array.isArray(latest.error_tags) ? latest.error_tags : [];
      if (!existingTags.includes(appliedPitfallTag)) {
        await db.attempts.update(latest.id, {
          error_tags: [...existingTags, appliedPitfallTag],
          updated_at: ts,
        });
      }
      pitfallSyncedToAttempt = true;
    }
  }

  clearPendingAiAskDraft();

  return {
    id,
    courseId: targetCourseId,
    questionId: targetQuestionId,
    questionText: parsed.question,
    summary: parsed.summary,
    pitfallTag: appliedPitfallTag,
    pitfallSyncedToAttempt,
    aiAnswer: parsed.answer,
    isStructured: parsed.isStructured,
  };
}

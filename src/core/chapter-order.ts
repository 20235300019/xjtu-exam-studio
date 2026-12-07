import type { ChapterRecord } from '@/types';

export interface TocMatchItem {
  chapter_no: number;
  title: string;
  matchedLine: string | null;
  tocIndex: number | null;
  score: number;
}

export interface TocMatchResult {
  suggestedOrder: number[];
  matchedCount: number;
  totalChapters: number;
  details: TocMatchItem[];
  unmatchedChapters: number[];
}

export interface ParsedAiChapterOrderResult {
  order: number[];
  matchedCount: number;
  note: string;
  mode: 'json' | 'number_list' | 'text_match';
}

/** 规范化章节顺序列表：去重、剔除无效章节号，并将未列出章节按默认升序追加到末尾 */
export function normalizeChapterOrder(
  chapters: ReadonlyArray<{ chapter_no: number }>,
  customOrder?: readonly number[] | null,
): number[] {
  const defaultNos = [...new Set(chapters.map((c) => c.chapter_no))].sort((a, b) => a - b);
  if (!customOrder || customOrder.length === 0) {
    return defaultNos;
  }

  const validSet = new Set(defaultNos);
  const seen = new Set<number>();
  const normalized: number[] = [];

  for (const no of customOrder) {
    if (typeof no === 'number' && Number.isInteger(no) && validSet.has(no) && !seen.has(no)) {
      seen.add(no);
      normalized.push(no);
    }
  }

  for (const no of defaultNos) {
    if (!seen.has(no)) {
      seen.add(no);
      normalized.push(no);
    }
  }

  return normalized;
}

/** 判断当前课程是否启用了不同于课程包默认升序的自定义章节顺序 */
export function isCustomChapterOrderActive(
  chapters: ReadonlyArray<{ chapter_no: number }>,
  customOrder?: readonly number[] | null,
): boolean {
  if (!customOrder || customOrder.length === 0) return false;
  const defaultNos = [...new Set(chapters.map((c) => c.chapter_no))].sort((a, b) => a - b);
  const normalized = normalizeChapterOrder(chapters, customOrder);
  if (normalized.length !== defaultNos.length) return false;
  return normalized.some((no, idx) => no !== defaultNos[idx]);
}

/** 创建 chapter_no -> 排序索引 的查找表 */
export function createChapterRankMap(customOrder?: readonly number[] | null): Map<number, number> {
  const map = new Map<number, number>();
  if (!customOrder || customOrder.length === 0) return map;
  customOrder.forEach((no, idx) => {
    if (!map.has(no)) map.set(no, idx);
  });
  return map;
}

/** 比较两个章节号的显示顺序（按 customOrder 优先，缺失者按数字升序） */
export function compareChapterNo(
  a: number,
  b: number,
  customOrder?: readonly number[] | null,
): number {
  if (!customOrder || customOrder.length === 0) {
    return a - b;
  }
  const rankMap = createChapterRankMap(customOrder);
  const ra = rankMap.get(a);
  const rb = rankMap.get(b);
  if (ra !== undefined && rb !== undefined) return ra - rb;
  if (ra !== undefined) return -1;
  if (rb !== undefined) return 1;
  return a - b;
}

/** 按校准后的章节顺序稳定排序章节（或含 chapter_no 的条目） */
export function sortChaptersByOrder<T extends { chapter_no: number }>(
  items: readonly T[],
  customOrder?: readonly number[] | null,
): T[] {
  if (!customOrder || customOrder.length === 0) {
    return [...items].sort((a, b) => a.chapter_no - b.chapter_no);
  }
  const rankMap = createChapterRankMap(customOrder);
  return [...items].sort((a, b) => {
    const ra = rankMap.get(a.chapter_no);
    const rb = rankMap.get(b.chapter_no);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.chapter_no - b.chapter_no;
  });
}

/** 将指定章节在当前顺序列表中上移或下移一位 */
export function moveChapterInOrder(
  currentOrder: readonly number[],
  chapterNo: number,
  direction: 'up' | 'down',
): number[] {
  const idx = currentOrder.indexOf(chapterNo);
  if (idx === -1) return [...currentOrder];
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= currentOrder.length) {
    return [...currentOrder];
  }
  const next = [...currentOrder];
  const [item] = next.splice(idx, 1);
  next.splice(targetIdx, 0, item);
  return next;
}

/** 将列表中 fromIndex 的元素拖拽移动到 toIndex */
export function reorderChapterList(
  currentOrder: readonly number[],
  fromIndex: number,
  toIndex: number,
): number[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= currentOrder.length ||
    toIndex >= currentOrder.length ||
    fromIndex === toIndex
  ) {
    return [...currentOrder];
  }
  const next = [...currentOrder];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/** 从粘帖的教材目录文本中清洗提取有效目录行，保留原始相对顺序 */
export function extractTocEntriesFromText(rawText: string): string[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const cleanedAll: string[] = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;

    // 去除 Markdown 标题前缀与无序列表符号
    line = line.replace(/^#{1,6}\s+/, '').replace(/^[-*•·]+\s+/, '').trim();
    // 去除页码尾缀（点线/省略号/制表符+页码、或空格+末尾独立页码）
    line = line
      .replace(/[\s.·…—_-]{2,}\s*\d{1,4}\s*$/, '')
      .replace(/\t+\d{1,4}\s*$/, '')
      .replace(/\s+\d{1,4}\s*$/, '')
      .trim();

    if (!line) continue;
    // 跳过纯数字行或“目录”表头行
    if (/^\d+$/.test(line)) continue;
    if (/^(目录|目\s*录|contents|table of contents)$/i.test(line)) continue;

    cleanedAll.push(line);
  }

  // 优先过滤二级及以上小节行（如 1.1 / §2.3 / 2.1.1），避免大量小节干扰章级标题匹配
  const topLevelOnly = cleanedAll.filter(
    (line) => !/^(?:§\s*)?\d+\.\d+(?:\.\d+)*(?:\s|$)/.test(line),
  );
  return topLevelOnly.length > 0 ? topLevelOnly : cleanedAll;
}

function normalizeTitleForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/第\s*[零一二三四五六七八九十百0-9]+\s*[章篇单元讲]/g, '')
    .replace(/\bchapter\s*\d+\b/gi, '')
    .replace(/^\d+[\s.、:：-]+/, '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .trim();
}

function buildCharBigrams(str: string): string[] {
  if (str.length <= 1) return str ? [str] : [];
  const res: string[] = [];
  for (let i = 0; i < str.length - 1; i++) {
    res.push(str.slice(i, i + 2));
  }
  return res;
}

function computeNormalizedSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeTitleForMatch(aRaw);
  const b = normalizeTitleForMatch(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;

  // 子串包含给予保底高分
  let score = 0;
  if (a.includes(b) || b.includes(a)) {
    const shorter = Math.min(a.length, b.length);
    const longer = Math.max(a.length, b.length);
    score = Math.max(score, 0.55 + 0.4 * (shorter / longer));
  }

  // 2-gram Dice 系数
  const bgA = buildCharBigrams(a);
  const bgB = buildCharBigrams(b);
  if (bgA.length > 0 && bgB.length > 0) {
    const countB = new Map<string, number>();
    for (const g of bgB) countB.set(g, (countB.get(g) ?? 0) + 1);
    let hit = 0;
    for (const g of bgA) {
      const rem = countB.get(g) ?? 0;
      if (rem > 0) {
        hit++;
        countB.set(g, rem - 1);
      }
    }
    const dice = (2 * hit) / (bgA.length + bgB.length);
    score = Math.max(score, dice);
  }

  // 单字重合覆盖率兜底（兼顾短标题与同义词片段）
  const setA = new Set(a.split(''));
  const setB = new Set(b.split(''));
  let charHit = 0;
  for (const ch of setA) {
    if (setB.has(ch)) charHit++;
  }
  const minLen = Math.min(setA.size, setB.size);
  if (minLen > 0) {
    const charOverlap = charHit / minLen;
    score = Math.max(score, charOverlap * 0.72);
  }

  return Math.min(1, Number(score.toFixed(4)));
}

/** 基于纯文本教材目录本地模糊匹配章节标题，生成建议章节顺序 */
export function matchTocTextToChapterOrder(
  rawText: string,
  chapters: ReadonlyArray<
    Pick<ChapterRecord, 'chapter_no' | 'title' | 'subtitle' | 'key_points_summary'>
  >,
): TocMatchResult {
  const defaultOrder = normalizeChapterOrder(chapters);
  const tocLines = extractTocEntriesFromText(rawText);

  if (tocLines.length === 0 || chapters.length === 0) {
    return {
      suggestedOrder: defaultOrder,
      matchedCount: 0,
      totalChapters: defaultOrder.length,
      details: defaultOrder.map((no) => {
        const ch = chapters.find((c) => c.chapter_no === no);
        return {
          chapter_no: no,
          title: ch?.title ?? `第${no}章`,
          matchedLine: null,
          tocIndex: null,
          score: 0,
        };
      }),
      unmatchedChapters: defaultOrder,
    };
  }

  interface CandidateEdge {
    tocIndex: number;
    chapter_no: number;
    score: number;
  }

  const candidates: CandidateEdge[] = [];
  for (let tocIndex = 0; tocIndex < tocLines.length; tocIndex++) {
    const line = tocLines[tocIndex];
    for (const ch of chapters) {
      const titleScore = computeNormalizedSimilarity(line, ch.title);
      const subScore = ch.subtitle ? computeNormalizedSimilarity(line, ch.subtitle) * 0.55 : 0;
      const kpScore = ch.key_points_summary
        ? computeNormalizedSimilarity(line, ch.key_points_summary) * 0.35
        : 0;
      const best = Math.max(titleScore, subScore, kpScore);
      if (best >= 0.25) {
        candidates.push({ tocIndex, chapter_no: ch.chapter_no, score: best });
      }
    }
  }

  // 分数优先贪心一对一配对；同分时保留更靠前的目录行与更小的章节号
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.tocIndex !== b.tocIndex) return a.tocIndex - b.tocIndex;
    return a.chapter_no - b.chapter_no;
  });

  const usedToc = new Set<number>();
  const matchedByChapter = new Map<number, { tocIndex: number; line: string; score: number }>();

  for (const edge of candidates) {
    if (usedToc.has(edge.tocIndex) || matchedByChapter.has(edge.chapter_no)) continue;
    usedToc.add(edge.tocIndex);
    matchedByChapter.set(edge.chapter_no, {
      tocIndex: edge.tocIndex,
      line: tocLines[edge.tocIndex],
      score: edge.score,
    });
  }

  const matchedChapters = [...matchedByChapter.entries()]
    .sort((a, b) => a[1].tocIndex - b[1].tocIndex)
    .map(([no]) => no);

  const unmatchedChapters = defaultOrder.filter((no) => !matchedByChapter.has(no));
  const suggestedOrder = [...matchedChapters, ...unmatchedChapters];

  const details: TocMatchItem[] = suggestedOrder.map((no) => {
    const ch = chapters.find((c) => c.chapter_no === no);
    const m = matchedByChapter.get(no);
    return {
      chapter_no: no,
      title: ch?.title ?? `第${no}章`,
      matchedLine: m?.line ?? null,
      tocIndex: m?.tocIndex ?? null,
      score: m?.score ?? 0,
    };
  });

  return {
    suggestedOrder,
    matchedCount: matchedChapters.length,
    totalChapters: defaultOrder.length,
    details,
    unmatchedChapters,
  };
}

/** 构造跳外部 AI 进行教材目录对齐的提示词 */
export function buildChapterCalibrationPrompt(params: {
  courseName: string;
  chapters: ReadonlyArray<Pick<ChapterRecord, 'chapter_no' | 'title' | 'subtitle'>>;
  extraTocText?: string;
  attachedFileName?: string;
}): string {
  const chapterLines = [...chaptersSortDefault(params.chapters)]
    .map(
      (c) =>
        `- chapter_no: ${c.chapter_no} | 标题: ${c.title}${c.subtitle ? `（${c.subtitle}）` : ''}`,
    )
    .join('\n');

  const parts: string[] = [
    `我正在校准西交《${params.courseName || '期末课程'}》的教材章节顺序，请帮我根据我提供的教材目录（图片/PDF 或文本），将下方【课程包现有章节】按我教材的真实授课顺序重新排序。`,
    '',
    '【课程包现有章节清单（chapter_no 必须严格从以下编号选取）】',
    chapterLines || '（暂无章节）',
  ];

  if (params.attachedFileName?.trim()) {
    parts.push('', `【我将随本消息附上教材目录文件】${params.attachedFileName.trim()}`);
  }
  if (params.extraTocText?.trim()) {
    parts.push('', '【我粘贴的教材目录文本】', params.extraTocText.trim());
  }

  parts.push(
    '',
    '【输出格式要求】',
    '请对比教材目录顺序与上面每个 chapter_no 对应的知识点主题（注意不同版次教材的章号可能错位，请以主题内容为准），只输出一个 ```json 代码块，格式如下：',
    '```json',
    '{',
    '  "chapter_order": [1, 3, 2],',
    '  "note": "一句话简述本次调整说明"',
    '}',
    '```',
  );

  return parts.join('\n');
}

function chaptersSortDefault<T extends { chapter_no: number }>(chapters: ReadonlyArray<T>): T[] {
  return [...chapters].sort((a, b) => a.chapter_no - b.chapter_no);
}

function extractBalancedJsonCandidates(text: string): string[] {
  const slices: string[] = [];
  for (let start = 0; start < text.length; start++) {
    const open = text[start];
    if (open !== '{' && open !== '[') continue;
    const stack: string[] = [open === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start + 1; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') stack.push('}');
      else if (ch === '[') stack.push(']');
      else if (ch === '}' || ch === ']') {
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

function parseJsonLoose(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

function extractValidNumberOrder(
  arr: unknown[],
  validSet: Set<number>,
): { valid: number[]; count: number } {
  const seen = new Set<number>();
  const valid: number[] = [];
  for (const item of arr) {
    const num =
      typeof item === 'number'
        ? item
        : typeof item === 'string' && /^\d+$/.test(item.trim())
          ? Number(item.trim())
          : NaN;
    if (Number.isInteger(num) && validSet.has(num) && !seen.has(num)) {
      seen.add(num);
      valid.push(num);
    }
  }
  return { valid, count: valid.length };
}

/** 容错解析 AI 返回的章节顺序 JSON / 编号列表 / 目录文本 */
export function parseAiChapterOrderResponse(
  rawText: string,
  chapters: ReadonlyArray<
    Pick<ChapterRecord, 'chapter_no' | 'title' | 'subtitle' | 'key_points_summary'>
  >,
): ParsedAiChapterOrderResult {
  const text = rawText.trim();
  if (!text) {
    throw new Error('请先粘贴教材目录文本或 AI 返回的章节顺序结果');
  }
  if (chapters.length === 0) {
    throw new Error('当前课程暂无章节信息，无法校准顺序');
  }

  const validSet = new Set(chapters.map((c) => c.chapter_no));

  // 1. 优先尝试 JSON 提取（全文 / ```json 代码块 / 平衡括号片段）
  const jsonCandidates: string[] = [text];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRe.exec(text)) !== null) {
    jsonCandidates.push(fenceMatch[1]);
  }
  jsonCandidates.push(...extractBalancedJsonCandidates(text));

  for (const candidate of jsonCandidates) {
    const parsed = parseJsonLoose(candidate);
    if (!parsed) continue;
    let rawArray: unknown[] | null = null;
    let note = '';
    if (Array.isArray(parsed)) {
      rawArray = parsed;
    } else if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.chapter_order)) rawArray = obj.chapter_order;
      else if (Array.isArray(obj.order)) rawArray = obj.order;
      else if (Array.isArray(obj.chapters)) rawArray = obj.chapters;
      if (typeof obj.note === 'string') note = obj.note.trim();
    }
    if (rawArray) {
      const { valid, count } = extractValidNumberOrder(rawArray, validSet);
      if (count > 0) {
        return {
          order: normalizeChapterOrder(chapters, valid),
          matchedCount: count,
          note,
          mode: 'json',
        };
      }
    }
  }

  // 2. 解析纯数字/箭头/编号列表（如 "3, 1, 2"、"3 -> 1 -> 2"、纯 "第3章" 列表或 "chapter_no: 3"）
  const numberTokens: number[] = [];
  const hasExplicitChapterNoField = /chapter_no\s*[:：]/i.test(text);
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const isPureInlineNumberList =
    /^\s*(?:第?\s*\d+\s*章?[\s,，、→>-]+)+第?\s*\d+\s*章?\s*$/m.test(text);
  const isPureMultiLineNumberList =
    nonEmptyLines.length >= 2 &&
    nonEmptyLines.every((line) => /^(?:[-*]\s*)?(?:第\s*)?\d+(?:\s*章)?$/.test(line));

  if (hasExplicitChapterNoField) {
    const fieldRe = /chapter_no\s*[:：]\s*(\d+)/gi;
    let m: RegExpExecArray | null;
    while ((m = fieldRe.exec(text)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && validSet.has(n) && !numberTokens.includes(n)) {
        numberTokens.push(n);
      }
    }
  } else if (isPureInlineNumberList || isPureMultiLineNumberList) {
    const tokenRe = /(?:第\s*)?(\d+)(?:\s*章)?/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(text)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && validSet.has(n) && !numberTokens.includes(n)) {
        numberTokens.push(n);
      }
    }
  }

  const minRequired = chapters.length === 1 ? 1 : 2;
  if (numberTokens.length >= minRequired) {
    return {
      order: normalizeChapterOrder(chapters, numberTokens),
      matchedCount: numberTokens.length,
      note: '已从编号列表提取章节顺序',
      mode: 'number_list',
    };
  }

  // 3. 回退到本地目录文本模糊匹配
  const tocMatch = matchTocTextToChapterOrder(text, chapters);
  if (tocMatch.matchedCount > 0) {
    return {
      order: tocMatch.suggestedOrder,
      matchedCount: tocMatch.matchedCount,
      note: '已按教材目录文本标题模糊匹配顺序',
      mode: 'text_match',
    };
  }

  throw new Error(
    '未能识别出有效的章节顺序 JSON（如 {"chapter_order": [1,3,2]}）、编号列表或匹配的教材目录标题',
  );
}

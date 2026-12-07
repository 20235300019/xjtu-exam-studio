import { compareChapterNo } from './chapter-order';
import { computeMistakeSeverity } from './mistake-engine';
import type {
  AttemptRecord,
  ChapterRecord,
  KnowledgeCardRecord,
  KnowledgeNotesStore,
  PersonalKnowledgeNote,
  QuestionRecord,
  QuestionType,
} from '@/types';

export interface KnowledgeSectionOption {
  knowledge_point: string;
  question_count: number;
  mistake_count: number;
  card_count: number;
  has_personal_note: boolean;
}

export interface KnowledgeChapterOption {
  chapter_no: number;
  chapter_title: string;
  total_questions: number;
  mistake_questions: number;
  sections: KnowledgeSectionOption[];
}

export interface SelectKnowledgeQuestionsResult {
  selected: QuestionRecord[];
  totalMatched: number;
  mistakeIncludedCount: number;
  cappedMax: number;
}

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  tf: '判断题',
  choice: '选择题',
  multi_choice: '多选题',
  fill: '填空题',
  calc: '计算/解答题',
  proof: '证明题',
};

const QUESTION_TYPE_ORDER: Record<QuestionType, number> = {
  tf: 0,
  choice: 1,
  multi_choice: 2,
  fill: 3,
  calc: 4,
  proof: 5,
};

/** 构造内置速查卡对应的稳定个人笔记 ID，保证跨端按卡无冲突合并与软删除 */
export function buildCardNoteId(courseId: string, cardId: string): string {
  return `card::${courseId}::${cardId}`;
}

/** 将课程包内置速查卡转换为规范的初始 Markdown + LaTeX 笔记草稿 */
export function convertCardToInitialMarkdown(card: KnowledgeCardRecord): string {
  const sections: string[] = [];
  if (card.core_formulas?.trim()) {
    sections.push(`## 核心公式与定理\n\n${card.core_formulas.trim()}`);
  }
  if (card.pitfalls?.trim()) {
    sections.push(`## 高频易错坑点\n\n${card.pitfalls.trim()}`);
  }
  if (card.templates?.trim()) {
    sections.push(`## 标准解题套路\n\n${card.templates.trim()}`);
  }
  if (sections.length === 0) {
    return `## ${card.title}\n\n- 知识点：${card.knowledge_point}\n`;
  }
  return sections.join('\n\n');
}

/**
 * 清理从外部 AI 复制贴回的 Markdown 草稿：
 * 去除首尾空白；若整段文本被单一最外层 ```markdown / ```md / ``` 围栏包裹，自动剥离外层围栏，
 * 同时严格保留正文内部嵌套的代码块（如 C/Python 示例）。
 */
export function cleanPastedMarkdownDraft(raw: string): string {
  const trimmed = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!trimmed) return '';

  const lines = trimmed.split('\n');
  if (lines.length < 3) return trimmed;

  const firstMatch = lines[0].trim().match(/^(`{3,})(markdown|md)?\s*$/i);
  const lastMatch = lines[lines.length - 1].trim().match(/^(`{3,})\s*$/);
  if (!firstMatch || !lastMatch) return trimmed;

  const openTicks = firstMatch[1];
  const langTag = (firstMatch[2] || '').toLowerCase();
  const closeTicks = lastMatch[1];
  if (closeTicks.length < openTicks.length) return trimmed;

  const innerLines = lines.slice(1, -1);

  // 4+ 反引号外层围栏：检查中间是否提前闭合了同级或更长的纯围栏
  if (openTicks.length >= 4) {
    let inSubFence = false;
    let prematureClose = false;
    for (const line of innerLines) {
      const m = line.trim().match(/^(`{3,})(.*)$/);
      if (!m) continue;
      if (!inSubFence) {
        if (m[1].length >= openTicks.length && !m[2].trim()) {
          prematureClose = true;
          break;
        }
        inSubFence = true;
      } else if (!m[2].trim()) {
        inSubFence = false;
      }
    }
    if (!prematureClose) {
      return innerLines.join('\n').trim();
    }
    return trimmed;
  }

  // 3 个反引号且明确声明了 markdown / md：验证内部子代码块配对完整后剥离外层
  if (langTag === 'markdown' || langTag === 'md') {
    let inInnerBlock = false;
    let validInner = true;
    for (const line of innerLines) {
      const t = line.trim();
      if (!t.startsWith('```')) continue;
      const after = t.slice(3).trim();
      if (!inInnerBlock) {
        if (after) {
          inInnerBlock = true;
        } else {
          // 中间出现孤立闭合 ``` 说明外层在中间已结束
          validInner = false;
          break;
        }
      } else if (!after) {
        inInnerBlock = false;
      }
    }
    if (validInner && !inInnerBlock) {
      return innerLines.join('\n').trim();
    }
    return trimmed;
  }

  // 无语言标签的 ``` ... ```：仅当中间不含任何 ``` 围栏时剥离，避免误伤普通代码示例
  const hasInnerFence = innerLines.some((line) => line.trim().startsWith('```'));
  if (!hasInnerFence) {
    return innerLines.join('\n').trim();
  }
  return trimmed;
}

/** 按 updated_at 无冲突合并两份个人知识点笔记存储（保留 deleted_at 软删除墓碑） */
export function mergeKnowledgeNotesStores(
  local: KnowledgeNotesStore,
  remote: KnowledgeNotesStore,
): { merged: KnowledgeNotesStore; mergedCount: number } {
  const mergedNotes: Record<string, PersonalKnowledgeNote> = { ...(local.notes ?? {}) };
  let mergedCount = 0;

  for (const [id, remoteNote] of Object.entries(remote.notes ?? {})) {
    const localNote = mergedNotes[id];
    if (!localNote) {
      mergedNotes[id] = remoteNote;
      mergedCount++;
      continue;
    }
    if (remoteNote.updated_at > localNote.updated_at) {
      mergedNotes[id] = remoteNote;
      mergedCount++;
    } else if (
      remoteNote.updated_at === localNote.updated_at &&
      (remoteNote.deleted_at !== localNote.deleted_at ||
        remoteNote.content !== localNote.content ||
        remoteNote.title !== localNote.title)
    ) {
      mergedNotes[id] = remoteNote;
      mergedCount++;
    }
  }

  const latestStoreUpdated =
    (remote.updated_at || '') > (local.updated_at || '')
      ? remote.updated_at
      : local.updated_at || '';

  return {
    merged: {
      notes: mergedNotes,
      updated_at: latestStoreUpdated,
    },
    mergedCount,
  };
}

/** 基于题目列表与最新作答历史计算每题错题严重度 */
function buildQuestionSeverityMap(
  questions: readonly QuestionRecord[],
  attemptsDesc: readonly AttemptRecord[] = [],
): Map<string, ReturnType<typeof computeMistakeSeverity>> {
  const attemptsByQ = new Map<string, AttemptRecord[]>();
  for (const att of attemptsDesc) {
    const arr = attemptsByQ.get(att.question_id);
    if (arr) arr.push(att);
    else attemptsByQ.set(att.question_id, [att]);
  }
  const map = new Map<string, ReturnType<typeof computeMistakeSeverity>>();
  for (const q of questions) {
    map.set(q.id, computeMistakeSeverity(attemptsByQ.get(q.id) ?? []));
  }
  return map;
}

/**
 * 聚合当前课程的章节与小节/知识点清单（按自定义 chapter_order 排序）
 * 自动融合 chapters、questions.knowledge_point、knowledge_cards 与活跃个人笔记
 */
export function aggregateCourseKnowledgeSections(params: {
  chapters: readonly ChapterRecord[];
  questions: readonly QuestionRecord[];
  cards: readonly KnowledgeCardRecord[];
  personalNotes?: readonly PersonalKnowledgeNote[];
  attemptsDesc?: readonly AttemptRecord[];
  chapterOrder?: readonly number[] | null;
}): KnowledgeChapterOption[] {
  const {
    chapters,
    questions,
    cards,
    personalNotes = [],
    attemptsDesc = [],
    chapterOrder,
  } = params;

  const chTitleMap = new Map<number, string>();
  const chapterNos = new Set<number>();
  for (const ch of chapters) {
    chapterNos.add(ch.chapter_no);
    chTitleMap.set(ch.chapter_no, ch.title);
  }
  for (const q of questions) chapterNos.add(q.chapter_no);
  for (const c of cards) chapterNos.add(c.chapter_no);
  for (const n of personalNotes) {
    if (!n.deleted_at) chapterNos.add(n.chapter_no);
  }

  const severityMap = buildQuestionSeverityMap(questions, attemptsDesc);
  const sortedNos = [...chapterNos].sort((a, b) => compareChapterNo(a, b, chapterOrder));

  return sortedNos.map((chapterNo) => {
    const chQuestions = questions.filter((q) => q.chapter_no === chapterNo);
    const chCards = cards.filter((c) => c.chapter_no === chapterNo);
    const chNotes = personalNotes.filter((n) => n.chapter_no === chapterNo && !n.deleted_at);

    const sectionMap = new Map<string, KnowledgeSectionOption>();
    const ensureSection = (kpRaw: string): KnowledgeSectionOption => {
      const kp = kpRaw.trim();
      let sec = sectionMap.get(kp);
      if (!sec) {
        sec = {
          knowledge_point: kp,
          question_count: 0,
          mistake_count: 0,
          card_count: 0,
          has_personal_note: false,
        };
        sectionMap.set(kp, sec);
      }
      return sec;
    };

    let mistakeQuestions = 0;
    for (const q of chQuestions) {
      const sev = severityMap.get(q.id);
      const isMistake = Boolean(sev && sev.weight > 0);
      if (isMistake) mistakeQuestions++;
      const kp = (q.knowledge_point || '').trim();
      if (!kp) continue;
      const sec = ensureSection(kp);
      sec.question_count++;
      if (isMistake) sec.mistake_count++;
    }

    for (const c of chCards) {
      const kp = (c.knowledge_point || '').trim();
      if (!kp) continue;
      const sec = ensureSection(kp);
      sec.card_count++;
    }

    for (const n of chNotes) {
      const kp = (n.knowledge_point || '').trim();
      if (!kp) continue;
      const sec = ensureSection(kp);
      sec.has_personal_note = true;
    }

    const sections = [...sectionMap.values()].sort((a, b) => {
      if (b.mistake_count !== a.mistake_count) return b.mistake_count - a.mistake_count;
      if (b.question_count !== a.question_count) return b.question_count - a.question_count;
      return a.knowledge_point.localeCompare(b.knowledge_point, 'zh-CN');
    });

    return {
      chapter_no: chapterNo,
      chapter_title: chTitleMap.get(chapterNo) ?? '',
      total_questions: chQuestions.length,
      mistake_questions: mistakeQuestions,
      sections,
    };
  });
}

function getMistakePriorityBonus(sev?: ReturnType<typeof computeMistakeSeverity>): number {
  if (!sev) return 2;
  switch (sev.severity) {
    case 'high':
      return 30;
    case 'medium':
      return 18;
    case 'consolidating':
      return 12;
    case 'low':
      return 10;
    case 'none':
      return 2;
    case 'mastered':
      return 0;
  }
}

/**
 * 按章节 / 小节限题提取代表性真题（上限严格限制在 1~15 题，默认 6 题）
 * 优先覆盖错题与薄弱题、高频真题、带完整解析的题目，并兼顾考点与题型多样性
 */
export function selectRepresentativeQuestionsForKnowledge(params: {
  questions: readonly QuestionRecord[];
  chapterNo: number;
  knowledgePoint?: string;
  maxCount?: number;
  attemptsDesc?: readonly AttemptRecord[];
}): SelectKnowledgeQuestionsResult {
  const {
    questions,
    chapterNo,
    knowledgePoint = '',
    maxCount = 6,
    attemptsDesc = [],
  } = params;

  const cappedMax = Math.max(1, Math.min(15, Math.round(Number(maxCount) || 6)));
  const targetKp = knowledgePoint.trim();

  const candidates = questions.filter(
    (q) => q.chapter_no === chapterNo && (!targetKp || q.knowledge_point.trim() === targetKp),
  );

  if (candidates.length === 0) {
    return {
      selected: [],
      totalMatched: 0,
      mistakeIncludedCount: 0,
      cappedMax,
    };
  }

  const severityMap = buildQuestionSeverityMap(candidates, attemptsDesc);

  interface ScoredCandidate {
    question: QuestionRecord;
    score: number;
    isMistake: boolean;
    analysisLen: number;
    diversityKey: string;
  }

  const scored: ScoredCandidate[] = candidates.map((q) => {
    const sev = severityMap.get(q.id);
    const mistakeBonus = getMistakePriorityBonus(sev);
    const freqBonus = (q.frequency || 0) * 4;
    const analysisLen = (q.analysis || '').trim().length;
    const analysisBonus = analysisLen >= 30 ? 6 : analysisLen > 0 ? 2 : 0;
    return {
      question: q,
      score: mistakeBonus + freqBonus + analysisBonus,
      isMistake: Boolean(sev && sev.weight > 0),
      analysisLen,
      diversityKey: targetKp ? q.q_type : q.knowledge_point.trim() || q.q_type,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.question.frequency !== a.question.frequency) {
      return b.question.frequency - a.question.frequency;
    }
    if (b.analysisLen !== a.analysisLen) return b.analysisLen - a.analysisLen;
    return a.question.id.localeCompare(b.question.id);
  });

  const pickedIds = new Set<string>();
  const picked: ScoredCandidate[] = [];

  // 第一阶段：按小节（整章时）或题型（单小节时）先各自取 1 道最高分题，保障覆盖面
  const seenGroup = new Set<string>();
  for (const item of scored) {
    if (picked.length >= cappedMax) break;
    if (seenGroup.has(item.diversityKey)) continue;
    seenGroup.add(item.diversityKey);
    pickedIds.add(item.question.id);
    picked.push(item);
  }

  // 第二阶段：按综合优先分降序补足至 cappedMax
  for (const item of scored) {
    if (picked.length >= cappedMax) break;
    if (pickedIds.has(item.question.id)) continue;
    pickedIds.add(item.question.id);
    picked.push(item);
  }

  // 最终按「错题优先 → 题型顺序 → 高频优先」整理输出顺序，便于 AI 归纳考点与套路
  picked.sort((a, b) => {
    if (a.isMistake !== b.isMistake) return a.isMistake ? -1 : 1;
    const typeDiff =
      (QUESTION_TYPE_ORDER[a.question.q_type] ?? 9) -
      (QUESTION_TYPE_ORDER[b.question.q_type] ?? 9);
    if (typeDiff !== 0) return typeDiff;
    if (b.question.frequency !== a.question.frequency) {
      return b.question.frequency - a.question.frequency;
    }
    return a.question.id.localeCompare(b.question.id);
  });

  return {
    selected: picked.map((p) => p.question),
    totalMatched: candidates.length,
    mistakeIncludedCount: picked.filter((p) => p.isMistake).length,
    cappedMax,
  };
}

function truncateText(text: string, maxLen: number): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}\n...（原文本过长已截断）`;
}

/**
 * 拼装「按小节限题提取真题与解析 → 外部 AI 生成知识点草稿」结构化提示词
 */
export function buildKnowledgeDraftPrompt(params: {
  courseName: string;
  chapterNo: number;
  chapterTitle?: string;
  knowledgePoint?: string;
  questions: readonly QuestionRecord[];
  existingCard?: KnowledgeCardRecord | null;
  existingNoteContent?: string;
  extraInstruction?: string;
}): string {
  const {
    courseName,
    chapterNo,
    chapterTitle = '',
    knowledgePoint = '',
    questions,
    existingCard,
    existingNoteContent = '',
    extraInstruction = '',
  } = params;

  const chapterDisplay = chapterTitle ? `第 ${chapterNo} 章 · ${chapterTitle}` : `第 ${chapterNo} 章`;
  const scopeDisplay = knowledgePoint.trim()
    ? `${chapterDisplay} / 小节考点：${knowledgePoint.trim()}`
    : `${chapterDisplay}（整章综合）`;

  const lines: string[] = [
    `你是一位擅长凝练考点的西安交通大学（XJTU）《${courseName || '期末复习'}》课程助教。`,
    `请根据下方精选真题的题干、参考答案与原解析，为我整理一份可直接存入个人复习卡片的【${scopeDisplay}】个人知识点笔记草稿。`,
    '',
    '【输出格式与 KaTeX 排版要求】',
    '1. 直接输出纯 Markdown 正文，不要在最外层包裹 ```markdown ... ``` 代码块。',
    '2. 数学公式请严格使用 KaTeX 兼容语法：行内公式用 $...$，独立公式块用 $$...$$（禁止使用 \\ce{} 等非默认扩展宏）。',
    '3. 推荐按以下二级标题结构精炼输出（紧扣考场实战，避免空话）：',
    '   ## 核心概念与必背公式',
    '   ## 题型识别与标准解题套路',
    '   ## 高频易错点与避坑清单',
    '   ## 代表真题速览与结论记忆',
    '4. 语言简洁清晰，适合考前 5 分钟快速复盘。',
  ];

  if (existingCard) {
    lines.push(
      '',
      '【课程包原速查卡参考（可在此基础上重组精炼）】',
      `原卡片标题：${existingCard.title}`,
      existingCard.core_formulas ? `原核心公式：\n${truncateText(existingCard.core_formulas, 800)}` : '',
      existingCard.pitfalls ? `原易错点：\n${truncateText(existingCard.pitfalls, 600)}` : '',
      existingCard.templates ? `原解题套路：\n${truncateText(existingCard.templates, 600)}` : '',
    );
  }

  if (existingNoteContent.trim()) {
    lines.push(
      '',
      '【我现有的个人笔记片段（请结合真题升级补充）】',
      truncateText(existingNoteContent, 1200),
    );
  }

  if (extraInstruction.trim()) {
    lines.push('', `【我的额外要求】\n${extraInstruction.trim()}`);
  }

  lines.push('', `【精选真题与原解析（共 ${questions.length} 题）】`);

  if (questions.length === 0) {
    lines.push('（当前范围暂无匹配真题，请结合课程大纲直接梳理该章节/小节的核心公式、典型套路与易错点。）');
  } else {
    questions.forEach((q, idx) => {
      const qParts: string[] = [
        `### 真题 ${idx + 1}（${q.id} · ${QUESTION_TYPE_LABELS[q.q_type] || q.q_type} · 考频 ${q.frequency}/5${q.source_detail ? ` · ${q.source_detail}` : ''}）`,
        `考点：${q.knowledge_point}`,
        `题干：${q.stem.trim()}`,
      ];
      if (Array.isArray(q.options) && q.options.length > 0) {
        qParts.push(`选项：\n${q.options.join('\n')}`);
      }
      if (q.answer?.trim()) {
        qParts.push(`参考答案：${q.answer.trim()}`);
      }
      if (q.analysis?.trim()) {
        qParts.push(`原解析：\n${truncateText(q.analysis, 2500)}`);
      }
      lines.push(qParts.join('\n'));
      if (idx < questions.length - 1) lines.push('---');
    });
  }

  return lines.filter((line) => line !== undefined && line !== null).join('\n');
}

/** 生成本地导出 .md 文件的安全文件名 */
export function buildCourseMarkdownFileName(courseName: string, dateStr?: string): string {
  const safeName = (courseName || '课程知识点')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  const stamp = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  return `${safeName}_知识点笔记_${stamp}.md`;
}

/**
 * 导出当前课程整理好的知识点 Markdown 文档（按自定义章节顺序排列）
 * - 默认：已有个人重构笔记的速查卡输出个人笔记，其余输出原卡，并附带全部自定义/小节个人笔记
 * - 当 includeOriginalCards 为 false 时：仅导出个人笔记
 */
export function buildCourseKnowledgeMarkdown(params: {
  courseName: string;
  chapters: readonly ChapterRecord[];
  cards: readonly KnowledgeCardRecord[];
  personalNotes: readonly PersonalKnowledgeNote[];
  chapterOrder?: readonly number[] | null;
  includeOriginalCards?: boolean;
  exportedAt?: string;
}): string {
  const {
    courseName,
    chapters,
    cards,
    personalNotes,
    chapterOrder,
    includeOriginalCards = true,
    exportedAt,
  } = params;

  const activeNotes = personalNotes.filter((n) => !n.deleted_at);
  const noteByCardId = new Map<string, PersonalKnowledgeNote>();
  const customNotes: PersonalKnowledgeNote[] = [];

  for (const note of activeNotes) {
    if (note.card_id) {
      noteByCardId.set(note.card_id, note);
    } else {
      customNotes.push(note);
    }
  }

  const chTitleMap = new Map(chapters.map((c) => [c.chapter_no, c.title]));
  const chapterNos = new Set<number>();
  for (const n of activeNotes) chapterNos.add(n.chapter_no);
  if (includeOriginalCards) {
    for (const c of cards) chapterNos.add(c.chapter_no);
  }

  const sortedNos = [...chapterNos].sort((a, b) => compareChapterNo(a, b, chapterOrder));
  const dateLabel = (exportedAt || new Date().toISOString()).slice(0, 10);

  const out: string[] = [
    `# ${courseName || '课程'} · 个人知识点笔记整理`,
    '',
    `> 导出日期：${dateLabel} ｜ 个人重构/新建笔记：${activeNotes.length} 篇`,
  ];

  let exportedSections = 0;

  for (const chNo of sortedNos) {
    const chTitle = chTitleMap.get(chNo) ?? '';
    const chHeading = chTitle ? `## 第 ${chNo} 章 · ${chTitle}` : `## 第 ${chNo} 章`;
    const chBlocks: string[] = [];

    const chCards = cards
      .filter((c) => c.chapter_no === chNo)
      .sort((a, b) => a.id.localeCompare(b.id));

    for (const card of chCards) {
      const personal = noteByCardId.get(card.id);
      if (personal) {
        chBlocks.push(
          [
            `### ${personal.title}`,
            personal.knowledge_point ? `> 所属考点：${personal.knowledge_point} · 个人重构笔记` : '> 个人重构笔记',
            '',
            personal.content.trim(),
          ]
            .filter(Boolean)
            .join('\n'),
        );
      } else if (includeOriginalCards) {
        chBlocks.push(
          [
            `### ${card.title}`,
            card.knowledge_point ? `> 所属考点：${card.knowledge_point} · 原速查卡` : '> 原速查卡',
            '',
            convertCardToInitialMarkdown(card),
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
    }

    const chCustom = customNotes
      .filter((n) => n.chapter_no === chNo)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    for (const note of chCustom) {
      chBlocks.push(
        [
          `### ${note.title}`,
          note.knowledge_point
            ? `> 小节/考点：${note.knowledge_point} · ${note.source === 'ai_draft' ? 'AI 提炼草稿' : '个人笔记'}`
            : `> ${note.source === 'ai_draft' ? 'AI 提炼草稿' : '个人笔记'}`,
          '',
          note.content.trim(),
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }

    if (chBlocks.length > 0) {
      out.push('', chHeading, '', chBlocks.join('\n\n---\n\n'));
      exportedSections += chBlocks.length;
    }
  }

  if (exportedSections === 0) {
    out.push('', '_当前课程暂无可导出的知识点笔记内容。_');
  }

  return `${out.join('\n').trim()}\n`;
}

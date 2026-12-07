import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileText,
  Lightbulb,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AiKnowledgeDraftPanel } from '@/components/knowledge/AiKnowledgeDraftPanel';
import { KnowledgeNoteEditor } from '@/components/knowledge/KnowledgeNoteEditor';
import { RichText } from '@/components/math/RichText';
import { downloadBlobFile } from '@/services/pdf-exporter';
import {
  aggregateCourseKnowledgeSections,
  buildCardNoteId,
  buildCourseKnowledgeMarkdown,
  buildCourseMarkdownFileName,
  compareChapterNo,
  convertCardToInitialMarkdown,
  sortChaptersByOrder,
} from '@/core';
import {
  db,
  getCourseAttemptsDesc,
  getCourseStudyPrefs,
  loadCoursePersonalKnowledgeNotes,
  loadV2Preferences,
  nowIso,
  restorePersonalKnowledgeNote,
  softDeletePersonalKnowledgeNote,
  upsertPersonalKnowledgeNote,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_V2_USER_PREFERENCES,
  type KnowledgeCardRecord,
  type PersonalKnowledgeNote,
} from '@/types';

type CardFilterMode = 'all' | 'personal' | 'original';

export function KnowledgeHubPage() {
  const { activeCourseId, showToast, openAskAi } = useAppStore();
  const [tab, setTab] = useState<'cards' | 'qa'>('cards');
  const [qaQuery, setQaQuery] = useState('');

  // 知识点卡片 & 个人笔记重构状态
  const [cardQuery, setCardQuery] = useState('');
  const [filterMode, setFilterMode] = useState<CardFilterMode>('all');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [compareOriginalIds, setCompareOriginalIds] = useState<Set<string>>(new Set());
  const [editingTarget, setEditingTarget] = useState<
    | { kind: 'new'; chapterNo: number }
    | { kind: 'card'; card: KnowledgeCardRecord; existingNote?: PersonalKnowledgeNote }
    | { kind: 'note'; note: PersonalKnowledgeNote }
    | null
  >(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showDeletedDrawer, setShowDeletedDrawer] = useState(false);
  const [aiDraftPanelOpen, setAiDraftPanelOpen] = useState(false);
  const [aiDraftPreset, setAiDraftPreset] = useState<{
    chapterNo?: number;
    knowledgePoint?: string;
  }>({});
  const aiPanelAnchorRef = useRef<HTMLDivElement | null>(null);

  const activeCourse = useLiveQuery(
    () => (activeCourseId ? db.courses.get(activeCourseId) : undefined),
    [activeCourseId],
  );
  const chapters = useLiveQuery(
    () => (activeCourseId ? db.chapters.where('course_id').equals(activeCourseId).sortBy('chapter_no') : []),
    [activeCourseId],
    [],
  );
  const cards = useLiveQuery(
    () => (activeCourseId ? db.knowledge_cards.where('course_id').equals(activeCourseId).sortBy('chapter_no') : []),
    [activeCourseId],
    [],
  );
  const questions = useLiveQuery(
    () => (activeCourseId ? db.questions.where('course_id').equals(activeCourseId).toArray() : []),
    [activeCourseId],
    [],
  );
  const attemptsDesc = useLiveQuery(
    () => (activeCourseId ? getCourseAttemptsDesc(activeCourseId) : []),
    [activeCourseId],
    [],
  );
  const personalNotesAll = useLiveQuery(
    () =>
      activeCourseId
        ? loadCoursePersonalKnowledgeNotes(activeCourseId, { includeDeleted: true })
        : [],
    [activeCourseId],
    [],
  );
  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );
  const coursePrefs = getCourseStudyPrefs(v2Preferences, activeCourseId);

  // 切换课程时重置本页临时交互状态，防止跨课程误编辑
  useEffect(() => {
    setCardQuery('');
    setFilterMode('all');
    setCollapsedIds(new Set());
    setCompareOriginalIds(new Set());
    setEditingTarget(null);
    setShowExportMenu(false);
    setShowDeletedDrawer(false);
    setAiDraftPanelOpen(false);
    setAiDraftPreset({});
  }, [activeCourseId]);

  const orderedChapters = useMemo(
    () => sortChaptersByOrder(chapters, coursePrefs.chapter_order),
    [chapters, coursePrefs.chapter_order],
  );

  const activePersonalNotes = useMemo(
    () => personalNotesAll.filter((n) => !n.deleted_at),
    [personalNotesAll],
  );
  const deletedPersonalNotes = useMemo(
    () => personalNotesAll.filter((n) => Boolean(n.deleted_at)),
    [personalNotesAll],
  );

  const activeNoteByCardId = useMemo(() => {
    const map = new Map<string, PersonalKnowledgeNote>();
    for (const n of activePersonalNotes) {
      if (n.card_id) map.set(n.card_id, n);
    }
    return map;
  }, [activePersonalNotes]);

  const deletedNoteByCardId = useMemo(() => {
    const map = new Map<string, PersonalKnowledgeNote>();
    for (const n of deletedPersonalNotes) {
      if (n.card_id && !map.has(n.card_id)) map.set(n.card_id, n);
    }
    return map;
  }, [deletedPersonalNotes]);

  const customActiveNotes = useMemo(
    () => activePersonalNotes.filter((n) => !n.card_id),
    [activePersonalNotes],
  );

  // 各章小节/知识点自动补全建议
  const sectionSuggestionsByChapter = useMemo(() => {
    const aggregated = aggregateCourseKnowledgeSections({
      chapters,
      questions,
      cards,
      personalNotes: activePersonalNotes,
      attemptsDesc,
      chapterOrder: coursePrefs.chapter_order,
    });
    const map = new Map<number, string[]>();
    for (const ch of aggregated) {
      map.set(
        ch.chapter_no,
        ch.sections.map((s) => s.knowledge_point).filter(Boolean),
      );
    }
    return map;
  }, [chapters, questions, cards, activePersonalNotes, attemptsDesc, coursePrefs.chapter_order]);

  const groupedSections = useMemo(() => {
    const chTitleMap = new Map(chapters.map((c) => [c.chapter_no, c.title]));
    const kw = cardQuery.trim().toLowerCase();

    const matchesCardItem = (card: KnowledgeCardRecord, note?: PersonalKnowledgeNote): boolean => {
      if (filterMode === 'personal' && !note) return false;
      if (filterMode === 'original' && Boolean(note)) return false;
      if (!kw) return true;
      const haystack = note
        ? `${note.title} ${note.knowledge_point} ${note.content} ${card.title} ${card.core_formulas}`
        : `${card.title} ${card.knowledge_point} ${card.core_formulas} ${card.pitfalls} ${card.templates}`;
      return haystack.toLowerCase().includes(kw);
    };

    const matchesCustomNote = (note: PersonalKnowledgeNote): boolean => {
      if (filterMode === 'original') return false;
      if (!kw) return true;
      return `${note.title} ${note.knowledge_point} ${note.content}`.toLowerCase().includes(kw);
    };

    const chapterNos = new Set<number>();
    for (const c of cards) chapterNos.add(c.chapter_no);
    for (const n of customActiveNotes) chapterNos.add(n.chapter_no);

    const sortedNos = [...chapterNos].sort((a, b) =>
      compareChapterNo(a, b, coursePrefs.chapter_order),
    );

    const groups: Array<{
      chapterNo: number;
      chapterTitle: string;
      cardEntries: Array<{ card: KnowledgeCardRecord; note?: PersonalKnowledgeNote }>;
      customNotes: PersonalKnowledgeNote[];
    }> = [];

    for (const chNo of sortedNos) {
      const chCards = cards
        .filter((c) => c.chapter_no === chNo)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((card) => ({ card, note: activeNoteByCardId.get(card.id) }))
        .filter(({ card, note }) => matchesCardItem(card, note));

      const chCustom = customActiveNotes
        .filter((n) => n.chapter_no === chNo)
        .filter(matchesCustomNote)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));

      if (chCards.length === 0 && chCustom.length === 0) continue;

      groups.push({
        chapterNo: chNo,
        chapterTitle: chTitleMap.get(chNo) ?? '',
        cardEntries: chCards,
        customNotes: chCustom,
      });
    }

    return groups;
  }, [
    chapters,
    cards,
    customActiveNotes,
    activeNoteByCardId,
    cardQuery,
    filterMode,
    coursePrefs.chapter_order,
  ]);

  const allVisibleCollapsibleIds = useMemo(() => {
    const ids: string[] = [];
    for (const g of groupedSections) {
      for (const { card } of g.cardEntries) ids.push(`card:${card.id}`);
      for (const n of g.customNotes) ids.push(`note:${n.id}`);
    }
    return ids;
  }, [groupedSections]);

  const allCollapsed =
    allVisibleCollapsibleIds.length > 0 &&
    allVisibleCollapsibleIds.every((id) => collapsedIds.has(id));

  const toggleCollapsed = (itemKey: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemKey)) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
  };

  const toggleCompareOriginal = (cardId: string) => {
    setCompareOriginalIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  };

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set());
    } else {
      setCollapsedIds(new Set(allVisibleCollapsibleIds));
    }
  };

  const handleExportMarkdown = (includeOriginalCards: boolean) => {
    if (!activeCourseId) return;
    const courseName = activeCourse?.name || '课程知识点';
    const md = buildCourseKnowledgeMarkdown({
      courseName,
      chapters,
      cards,
      personalNotes: activePersonalNotes,
      chapterOrder: coursePrefs.chapter_order,
      includeOriginalCards,
    });
    const filename = buildCourseMarkdownFileName(courseName);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    downloadBlobFile(blob, filename);
    setShowExportMenu(false);
    showToast(
      `已导出${includeOriginalCards ? '全部知识点（个人笔记优先）' : '个人重构笔记'}：${filename}`,
      'success',
    );
  };

  const qaNotes = useLiveQuery(
    async () => {
      if (!activeCourseId) return [];
      const rows = (await db.qa_notes.where('course_id').equals(activeCourseId).toArray()).filter(
        (n) => !n.deleted_at,
      );
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [activeCourseId],
    [],
  );

  const filteredNotes = qaQuery.trim()
    ? qaNotes.filter((n) =>
        `${n.user_question} ${n.ai_answer} ${n.question_id || ''}`
          .toLowerCase()
          .includes(qaQuery.trim().toLowerCase()),
      )
    : qaNotes;

  const defaultChapterNo = orderedChapters[0]?.chapter_no ?? cards[0]?.chapter_no ?? 1;

  const openAiDraftFor = (chapterNo?: number, knowledgePoint = '') => {
    setAiDraftPreset({ chapterNo, knowledgePoint });
    setAiDraftPanelOpen(true);
    window.requestAnimationFrame(() => {
      aiPanelAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 rounded-3xl bg-white p-2.5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <button
          type="button"
          onClick={() => setTab('cards')}
          style={
            tab === 'cards'
              ? {
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }
              : undefined
          }
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            tab === 'cards' ? 'shadow-xs' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Lightbulb className="h-3.5 w-3.5" />
          知识点速查卡片 ({cards.length + customActiveNotes.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('qa')}
          style={
            tab === 'qa'
              ? {
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }
              : undefined
          }
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            tab === 'qa' ? 'shadow-xs' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI 疑难问答笔记 ({qaNotes.length})
        </button>
      </div>

      {tab === 'cards' ? (
        <div className="space-y-5">
          {/* 顶部工具条：搜索、筛选、新建个人笔记、导出 .md、折叠全部 */}
          <div className="space-y-3 rounded-3xl bg-white p-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={cardQuery}
                  onChange={(e) => setCardQuery(e.target.value)}
                  placeholder="搜索章节、小节考点、公式或个人笔记..."
                  className="w-56 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900 sm:w-64"
                />
                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                  {(
                    [
                      { id: 'all', label: `全部 (${cards.length + customActiveNotes.length})` },
                      { id: 'personal', label: `个人笔记 (${activePersonalNotes.length})` },
                      {
                        id: 'original',
                        label: `原速查卡 (${Math.max(0, cards.length - activeNoteByCardId.size)})`,
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFilterMode(opt.id)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        filterMode === opt.id
                          ? 'bg-white text-blue-700 shadow-2xs dark:bg-slate-900 dark:text-blue-300'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (aiDraftPanelOpen) {
                      setAiDraftPanelOpen(false);
                    } else {
                      openAiDraftFor(defaultChapterNo, '');
                    }
                  }}
                  disabled={!activeCourseId}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    aiDraftPanelOpen
                      ? 'bg-indigo-600 text-white'
                      : 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs hover:from-indigo-700 hover:to-blue-700'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {aiDraftPanelOpen ? '收起 AI 草稿工作台' : '真题提炼 AI 草稿'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingTarget({ kind: 'new', chapterNo: defaultChapterNo })
                  }
                  disabled={!activeCourseId}
                  className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建个人笔记
                </button>

                <div className="relative">
                  <button
                    type="button"
                    disabled={!activeCourseId || (cards.length === 0 && activePersonalNotes.length === 0)}
                    onClick={() => setShowExportMenu((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出 .md
                    <ChevronDown className="h-3 w-3 text-slate-400" />
                  </button>
                  {showExportMenu && (
                    <div className="absolute right-0 z-20 mt-1.5 w-60 rounded-2xl border border-slate-200 bg-white p-1.5 text-xs shadow-lg">
                      <button
                        type="button"
                        onClick={() => handleExportMarkdown(true)}
                        className="flex w-full flex-col items-start rounded-xl px-3 py-2 text-left hover:bg-blue-50"
                      >
                        <span className="font-semibold text-slate-900">
                          导出完整课程笔记（推荐）
                        </span>
                        <span className="text-[11px] text-slate-500">
                          已重构卡片输出个人笔记，其余附原速查卡
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={activePersonalNotes.length === 0}
                        onClick={() => handleExportMarkdown(false)}
                        className="flex w-full flex-col items-start rounded-xl px-3 py-2 text-left hover:bg-blue-50 disabled:opacity-45"
                      >
                        <span className="font-semibold text-slate-900">
                          仅导出个人 Markdown 笔记
                        </span>
                        <span className="text-[11px] text-slate-500">
                          仅包含自己编辑与 AI 提炼保存的 {activePersonalNotes.length} 篇笔记
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {allVisibleCollapsibleIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleCollapseAll}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    {allCollapsed ? '全部展开' : '全部折叠'}
                  </button>
                )}
              </div>
            </div>

            {editingTarget?.kind === 'new' && activeCourseId && (
              <div className="border-t border-slate-100 pt-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-blue-900">
                  <FileText className="h-3.5 w-3.5" />
                  新建个人 Markdown + LaTeX 知识点笔记
                </div>
                <KnowledgeNoteEditor
                  initialTitle=""
                  initialContent=""
                  initialChapterNo={editingTarget.chapterNo}
                  initialKnowledgePoint=""
                  chapters={orderedChapters}
                  sectionSuggestionsByChapter={sectionSuggestionsByChapter}
                  submitLabel="保存新建笔记"
                  onCancel={() => setEditingTarget(null)}
                  onSave={async (payload) => {
                    await upsertPersonalKnowledgeNote({
                      courseId: activeCourseId,
                      chapterNo: payload.chapterNo,
                      knowledgePoint: payload.knowledgePoint,
                      title: payload.title,
                      content: payload.content,
                      source: 'manual',
                    });
                    setEditingTarget(null);
                    showToast('已保存个人知识点笔记', 'success');
                  }}
                />
              </div>
            )}
          </div>

          <div ref={aiPanelAnchorRef} className="scroll-mt-4">
            {aiDraftPanelOpen && activeCourseId && (
              <AiKnowledgeDraftPanel
                courseId={activeCourseId}
                courseName={activeCourse?.name || '期末复习'}
                chapters={chapters}
                questions={questions}
                cards={cards}
                personalNotes={activePersonalNotes}
                attemptsDesc={attemptsDesc}
                chapterOrder={coursePrefs.chapter_order}
                initialChapterNo={aiDraftPreset.chapterNo}
                initialKnowledgePoint={aiDraftPreset.knowledgePoint ?? ''}
                onSaved={(saved) => {
                  setAiDraftPanelOpen(false);
                  showToast(`已保存 AI 提炼笔记「${saved.title}」`, 'success');
                }}
                onClose={() => setAiDraftPanelOpen(false)}
              />
            )}
          </div>

          {/* 章节卡片列表 */}
          {groupedSections.map((group) => (
            <section key={group.chapterNo} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  第 {group.chapterNo} 章
                  {group.chapterTitle ? ` · ${group.chapterTitle}` : ''}
                </h2>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-500 shadow-2xs dark:bg-slate-800 dark:text-slate-400">
                    {group.cardEntries.length} 张速查卡
                    {group.customNotes.length > 0 ? ` + ${group.customNotes.length} 篇个人笔记` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAiDraftFor(group.chapterNo, '')}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800/60 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                  >
                    <Sparkles className="h-3 w-3" />
                    AI 提炼本章
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingTarget({ kind: 'new', chapterNo: group.chapterNo })
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800/60 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950/40"
                  >
                    <Plus className="h-3 w-3" />
                    本章笔记
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {group.cardEntries.map(({ card, note }) => {
                  const collapseKey = `card:${card.id}`;
                  const isCollapsed = collapsedIds.has(collapseKey);
                  const isEditingThisCard =
                    editingTarget?.kind === 'card' && editingTarget.card.id === card.id;
                  const showOriginalCompare = compareOriginalIds.has(card.id);
                  const deletedCardNote = !note ? deletedNoteByCardId.get(card.id) : undefined;

                  return (
                    <article
                      key={card.id}
                      className={`space-y-3 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none ${
                        isEditingThisCard ? 'lg:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="rounded-md px-2 py-0.5 text-xs font-semibold"
                              style={{
                                backgroundColor: 'var(--course-accent-soft)',
                                color: 'var(--course-accent-fg)',
                              }}
                            >
                              第 {card.chapter_no} 章 ·{' '}
                              {note?.knowledge_point || card.knowledge_point}
                            </span>
                            {note && (
                              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                个人笔记
                              </span>
                            )}
                            {note?.source === 'ai_draft' && (
                              <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">
                                AI 草稿
                              </span>
                            )}
                          </div>
                          <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-slate-100">
                            {note ? note.title : card.title}
                          </h3>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1">
                          <button
                            type="button"
                            title="按本小节提取真题跳 AI 提炼草稿"
                            onClick={() =>
                              openAiDraftFor(
                                card.chapter_no,
                                note?.knowledge_point || card.knowledge_point,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Sparkles className="h-3 w-3" />
                            AI 提炼
                          </button>
                          {note ? (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleCompareOriginal(card.id)}
                                title="对照课程包原速查卡"
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                                  showOriginalCompare
                                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                {showOriginalCompare ? (
                                  <EyeOff className="h-3 w-3" />
                                ) : (
                                  <Eye className="h-3 w-3" />
                                )}
                                对照原卡
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingTarget({
                                    kind: 'card',
                                    card,
                                    existingNote: note,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                              >
                                <Pencil className="h-3 w-3" />
                                编辑
                              </button>
                              <button
                                type="button"
                                title="删除个人笔记并恢复显示原速查卡"
                                onClick={async () => {
                                  await softDeletePersonalKnowledgeNote(note.id);
                                  showToast('已软删除个人笔记，并恢复显示原速查卡', 'info');
                                }}
                                className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setEditingTarget({ kind: 'card', card })}
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                            >
                              <Pencil className="h-3 w-3" />
                              重构为个人笔记
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleCollapsed(collapseKey)}
                            aria-label={isCollapsed ? '展开卡片' : '折叠卡片'}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isEditingThisCard && activeCourseId ? (
                        <KnowledgeNoteEditor
                          initialTitle={note ? note.title : card.title}
                          initialContent={
                            note ? note.content : convertCardToInitialMarkdown(card)
                          }
                          initialChapterNo={card.chapter_no}
                          initialKnowledgePoint={
                            note?.knowledge_point || card.knowledge_point
                          }
                          chapters={orderedChapters}
                          sectionSuggestionsByChapter={sectionSuggestionsByChapter}
                          lockedToCard={card}
                          submitLabel="保存重构笔记"
                          onCancel={() => setEditingTarget(null)}
                          onSave={async (payload) => {
                            await upsertPersonalKnowledgeNote({
                              id: buildCardNoteId(activeCourseId, card.id),
                              courseId: activeCourseId,
                              chapterNo: card.chapter_no,
                              knowledgePoint: payload.knowledgePoint,
                              cardId: card.id,
                              title: payload.title,
                              content: payload.content,
                              source: note?.source ?? 'manual',
                            });
                            setEditingTarget(null);
                            showToast('已保存重构后的个人知识点笔记', 'success');
                          }}
                        />
                      ) : !isCollapsed ? (
                        note ? (
                          <div className="space-y-3">
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3.5 text-sm dark:border-slate-800 dark:bg-slate-800/60">
                              <RichText
                                text={note.content}
                                markdown
                                className="text-slate-800 dark:text-slate-200"
                              />
                            </div>
                            {showOriginalCompare && (
                              <div className="space-y-2 rounded-2xl border border-dashed border-amber-200 bg-amber-50/40 p-3.5 text-xs dark:border-amber-800/60 dark:bg-amber-950/30">
                                <div className="font-bold text-amber-900 dark:text-amber-200">
                                  原速查卡对照：{card.title}
                                </div>
                                {card.core_formulas && (
                                  <div className="rounded-xl bg-white/80 p-2.5 text-sm dark:bg-slate-900/80 dark:text-slate-200">
                                    <div className="mb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                      核心公式与定理
                                    </div>
                                    <RichText text={card.core_formulas} />
                                  </div>
                                )}
                                {card.pitfalls && (
                                  <div className="rounded-xl bg-white/80 p-2.5 text-sm">
                                    <div className="mb-1 text-[11px] font-bold text-amber-800">
                                      高频易错坑点
                                    </div>
                                    <RichText text={card.pitfalls} className="text-amber-950" />
                                  </div>
                                )}
                                {card.templates && (
                                  <div className="rounded-xl bg-white/80 p-2.5 text-sm">
                                    <div className="mb-1 text-[11px] font-bold text-emerald-800">
                                      标准解题套路
                                    </div>
                                    <RichText text={card.templates} className="text-emerald-950" />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            {card.core_formulas && (
                              <div className="rounded-xl bg-slate-50 p-3 text-sm">
                                <div className="mb-1 text-xs font-bold text-slate-500">
                                  核心公式与定理
                                </div>
                                <RichText text={card.core_formulas} />
                              </div>
                            )}
                            {card.pitfalls && (
                              <div className="rounded-xl bg-amber-50/70 p-3 text-sm">
                                <div className="mb-1 text-xs font-bold text-amber-800">
                                  高频易错坑点
                                </div>
                                <RichText text={card.pitfalls} className="text-amber-950" />
                              </div>
                            )}
                            {card.templates && (
                              <div className="rounded-xl bg-emerald-50/70 p-3 text-sm">
                                <div className="mb-1 text-xs font-bold text-emerald-800">
                                  标准解题套路
                                </div>
                                <RichText text={card.templates} className="text-emerald-950" />
                              </div>
                            )}
                            {deletedCardNote && (
                              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                                <span>曾有个人重构笔记「{deletedCardNote.title}」</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await restorePersonalKnowledgeNote(deletedCardNote.id);
                                    showToast('已恢复个人重构笔记', 'success');
                                  }}
                                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  恢复上次笔记
                                </button>
                              </div>
                            )}
                          </>
                        )
                      ) : null}
                    </article>
                  );
                })}

                {group.customNotes.map((note) => {
                  const collapseKey = `note:${note.id}`;
                  const isCollapsed = collapsedIds.has(collapseKey);
                  const isEditingThisNote =
                    editingTarget?.kind === 'note' && editingTarget.note.id === note.id;

                  return (
                    <article
                      key={note.id}
                      className={`space-y-3 rounded-3xl border border-emerald-100 bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] ${
                        isEditingThisNote ? 'lg:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                              第 {note.chapter_no} 章
                              {note.knowledge_point ? ` · ${note.knowledge_point}` : ' · 综合笔记'}
                            </span>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                              自定义笔记
                            </span>
                            {note.source === 'ai_draft' && (
                              <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                                AI 草稿
                              </span>
                            )}
                          </div>
                          <h3 className="mt-2 text-base font-bold text-slate-900">{note.title}</h3>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            title="按本小节提取真题跳 AI 提炼草稿"
                            onClick={() =>
                              openAiDraftFor(note.chapter_no, note.knowledge_point)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Sparkles className="h-3 w-3" />
                            AI 提炼
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTarget({ kind: 'note', note })}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                          >
                            <Pencil className="h-3 w-3" />
                            编辑
                          </button>
                          <button
                            type="button"
                            title="删除该个人笔记"
                            onClick={async () => {
                              await softDeletePersonalKnowledgeNote(note.id);
                              showToast('已删除该条个人知识点笔记（可在底部回收区恢复）', 'info');
                            }}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCollapsed(collapseKey)}
                            aria-label={isCollapsed ? '展开笔记' : '折叠笔记'}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isEditingThisNote && activeCourseId ? (
                        <KnowledgeNoteEditor
                          initialTitle={note.title}
                          initialContent={note.content}
                          initialChapterNo={note.chapter_no}
                          initialKnowledgePoint={note.knowledge_point}
                          chapters={orderedChapters}
                          sectionSuggestionsByChapter={sectionSuggestionsByChapter}
                          submitLabel="保存修改"
                          onCancel={() => setEditingTarget(null)}
                          onSave={async (payload) => {
                            await upsertPersonalKnowledgeNote({
                              id: note.id,
                              courseId: activeCourseId,
                              chapterNo: payload.chapterNo,
                              knowledgePoint: payload.knowledgePoint,
                              cardId: null,
                              title: payload.title,
                              content: payload.content,
                              source: note.source,
                            });
                            setEditingTarget(null);
                            showToast('已更新个人知识点笔记', 'success');
                          }}
                        />
                      ) : (
                        !isCollapsed && (
                          <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3.5 text-sm">
                            <RichText text={note.content} markdown className="text-slate-800" />
                          </div>
                        )
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}

          {groupedSections.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              {cards.length === 0 && activePersonalNotes.length === 0
                ? '当前课程暂无内置速查卡片，点击上方「新建个人笔记」即可开始整理自己的 Markdown + LaTeX 知识点卡片。'
                : '当前筛选条件下没有匹配的速查卡片或个人笔记。'}
            </div>
          )}

          {/* 已软删除笔记恢复区 */}
          {deletedPersonalNotes.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white/80 p-3.5 text-xs">
              <button
                type="button"
                onClick={() => setShowDeletedDrawer((v) => !v)}
                className="flex w-full items-center justify-between font-semibold text-slate-600 hover:text-slate-900"
              >
                <span>
                  已删除的个人笔记（{deletedPersonalNotes.length} 条，支持一键恢复与云同步保护）
                </span>
                {showDeletedDrawer ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
              {showDeletedDrawer && (
                <div className="mt-3 space-y-2">
                  {deletedPersonalNotes.map((dn) => (
                    <div
                      key={dn.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-800">
                          第 {dn.chapter_no} 章 · {dn.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {dn.knowledge_point || '整章综合'} · 删除于{' '}
                          {(dn.deleted_at || '').slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await restorePersonalKnowledgeNote(dn.id);
                          showToast(`已恢复「${dn.title}」`, 'success');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复笔记
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-3xl bg-white p-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
            <input
              type="text"
              value={qaQuery}
              onChange={(e) => setQaQuery(e.target.value)}
              placeholder="搜索已归档的 AI 问答笔记..."
              className="w-full max-w-sm rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => openAskAi({})}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              向 AI 助教自由提问
            </button>
          </div>

          {filteredNotes.map((note) => (
            <article
              key={note.id}
              className="space-y-3 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex items-center gap-2">
                  {note.question_id && (
                    <span className="rounded bg-violet-50 px-2 py-0.5 font-mono font-semibold text-violet-700">
                      {note.question_id}
                    </span>
                  )}
                  {note.pitfall_tag && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                      #{note.pitfall_tag}
                    </span>
                  )}
                  <span>{note.model_used || 'AI 助教'}</span>
                  <span>· {note.created_at.slice(0, 16).replace('T', ' ')}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const ts = nowIso();
                    await db.qa_notes.update(note.id, { deleted_at: ts, updated_at: ts });
                    showToast('已删除该条问答笔记');
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {note.selected_text && (
                <blockquote className="border-l-2 border-indigo-300 bg-indigo-50/40 px-3 py-1.5 text-xs text-slate-600">
                  划选片段：{note.selected_text}
                </blockquote>
              )}
              {note.summary && (
                <div className="rounded-xl bg-indigo-50/80 px-3 py-2 text-xs font-bold text-indigo-950">
                  💡 {note.summary}
                </div>
              )}
              <div className="rounded-xl bg-blue-50/70 p-3 text-sm font-semibold text-blue-950">
                问：{note.user_question}
              </div>
              <RichText text={note.ai_answer} className="text-sm text-slate-800" />
            </article>
          ))}

          {filteredNotes.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              当前课程暂无 AI 疑难问答笔记。导入旧库 `.examhub-backup` 后可立即查看你历史保存的笔记。
            </div>
          )}
        </div>
      )}
    </div>
  );
}

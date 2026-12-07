import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Eye,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { CopyButton } from '@/components/ui/CopyButton';
import {
  aggregateCourseKnowledgeSections,
  buildCardNoteId,
  buildKnowledgeDraftPrompt,
  cleanPastedMarkdownDraft,
  computeMistakeSeverity,
  selectRepresentativeQuestionsForKnowledge,
} from '@/core';
import { launchAiTarget, resolveAiLaunchTarget } from '@/services/ai-launcher';
import { copyTextPreservingGesture } from '@/services/gemini-collab';
import { loadAppSettings, saveAiDraftToPersonalNote } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_APP_SETTINGS,
  type AttemptRecord,
  type ChapterRecord,
  type KnowledgeCardRecord,
  type PersonalKnowledgeNote,
  type QuestionRecord,
  type QuestionType,
} from '@/types';

const QUICK_COUNTS = [3, 5, 8, 12, 15] as const;

const Q_TYPE_SHORT: Record<QuestionType, string> = {
  tf: '判断',
  choice: '单选',
  multi_choice: '多选',
  fill: '填空',
  calc: '解答',
  proof: '证明',
};

export interface AiKnowledgeDraftPanelProps {
  courseId: string;
  courseName: string;
  chapters: readonly ChapterRecord[];
  questions: readonly QuestionRecord[];
  cards: readonly KnowledgeCardRecord[];
  personalNotes: readonly PersonalKnowledgeNote[];
  attemptsDesc: readonly AttemptRecord[];
  chapterOrder?: readonly number[];
  initialChapterNo?: number;
  initialKnowledgePoint?: string;
  onSaved: (note: PersonalKnowledgeNote) => void;
  onClose: () => void;
}

export function AiKnowledgeDraftPanel({
  courseId,
  courseName,
  chapters,
  questions,
  cards,
  personalNotes,
  attemptsDesc,
  chapterOrder,
  initialChapterNo,
  initialKnowledgePoint = '',
  onSaved,
  onClose,
}: AiKnowledgeDraftPanelProps) {
  const { showToast } = useAppStore();
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // 提前常驻内存，保障点击跳转时同步读取配置、不丢失 iPadOS Safari 手势
  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);
  const aiTarget = useMemo(() => resolveAiLaunchTarget(appSettings), [appSettings]);

  const chapterOptions = useMemo(
    () =>
      aggregateCourseKnowledgeSections({
        chapters,
        questions,
        cards,
        personalNotes,
        attemptsDesc,
        chapterOrder,
      }),
    [chapters, questions, cards, personalNotes, attemptsDesc, chapterOrder],
  );

  const [selectedChapterNo, setSelectedChapterNo] = useState<number>(
    () => initialChapterNo ?? chapterOptions[0]?.chapter_no ?? 1,
  );
  const [selectedKnowledgePoint, setSelectedKnowledgePoint] = useState<string>(
    initialKnowledgePoint,
  );
  const [maxCount, setMaxCount] = useState<number>(6);
  const [extraInstruction, setExtraInstruction] = useState<string>('');
  const [showSelectedPreview, setShowSelectedPreview] = useState<boolean>(false);

  const [copyFallbackText, setCopyFallbackText] = useState<string>('');
  const [readingClip, setReadingClip] = useState<boolean>(false);
  const [rawDraft, setRawDraft] = useState<string>('');
  const [showMarkdownPreview, setShowMarkdownPreview] = useState<boolean>(true);
  const [saveMode, setSaveMode] = useState<'replace' | 'append' | 'new'>('replace');
  const [bindExistingCard, setBindExistingCard] = useState<boolean>(true);
  const [noteTitle, setNoteTitle] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // 外部点击快捷按钮切换章节/小节时同步选中态
  useEffect(() => {
    if (initialChapterNo !== undefined) {
      setSelectedChapterNo(initialChapterNo);
    } else if (
      chapterOptions.length > 0 &&
      !chapterOptions.some((c) => c.chapter_no === selectedChapterNo)
    ) {
      setSelectedChapterNo(chapterOptions[0].chapter_no);
    }
  }, [initialChapterNo, chapterOptions, selectedChapterNo]);

  useEffect(() => {
    setSelectedKnowledgePoint(initialKnowledgePoint);
  }, [initialKnowledgePoint]);

  const currentChapterOption = useMemo(
    () => chapterOptions.find((c) => c.chapter_no === selectedChapterNo) ?? chapterOptions[0],
    [chapterOptions, selectedChapterNo],
  );

  const effectiveChapterNo = currentChapterOption?.chapter_no ?? selectedChapterNo;
  const effectiveChapterTitle = currentChapterOption?.chapter_title ?? '';
  const effectiveSections = currentChapterOption?.sections ?? [];

  // 若切换了章节导致原小节不存在，则自动回到整章综合
  useEffect(() => {
    if (
      selectedKnowledgePoint &&
      !effectiveSections.some((s) => s.knowledge_point === selectedKnowledgePoint)
    ) {
      setSelectedKnowledgePoint('');
    }
  }, [effectiveSections, selectedKnowledgePoint]);

  const matchedCard = useMemo(() => {
    const chCards = cards.filter((c) => c.chapter_no === effectiveChapterNo);
    if (chCards.length === 0) return null;
    if (selectedKnowledgePoint.trim()) {
      return (
        chCards.find((c) => c.knowledge_point.trim() === selectedKnowledgePoint.trim()) ?? null
      );
    }
    return chCards.length === 1 ? chCards[0] : null;
  }, [cards, effectiveChapterNo, selectedKnowledgePoint]);

  const matchedExistingNote = useMemo(() => {
    const active = personalNotes.filter((n) => !n.deleted_at);
    if (matchedCard) {
      const cardNote = active.find((n) => n.card_id === matchedCard.id);
      if (cardNote) return cardNote;
    }
    const targetKp = selectedKnowledgePoint.trim();
    return (
      active.find(
        (n) =>
          n.chapter_no === effectiveChapterNo && n.knowledge_point.trim() === targetKp,
      ) ?? null
    );
  }, [personalNotes, matchedCard, effectiveChapterNo, selectedKnowledgePoint]);

  // 根据选定范围自动初始化默认标题与保存模式
  useEffect(() => {
    if (matchedExistingNote) {
      setNoteTitle(matchedExistingNote.title);
      setSaveMode((prev) => (prev === 'new' ? 'replace' : prev));
    } else if (matchedCard) {
      setNoteTitle(matchedCard.title);
      setBindExistingCard(true);
      setSaveMode('replace');
    } else {
      const chPart = effectiveChapterTitle
        ? `第 ${effectiveChapterNo} 章 · ${effectiveChapterTitle}`
        : `第 ${effectiveChapterNo} 章`;
      setNoteTitle(
        selectedKnowledgePoint.trim()
          ? `${selectedKnowledgePoint.trim()}（精炼笔记）`
          : `${chPart} · 核心知识点汇总`,
      );
      setSaveMode('new');
    }
  }, [
    matchedExistingNote,
    matchedCard,
    effectiveChapterNo,
    effectiveChapterTitle,
    selectedKnowledgePoint,
  ]);

  const mistakeIdSet = useMemo(() => {
    const byQ = new Map<string, AttemptRecord[]>();
    for (const att of attemptsDesc) {
      const arr = byQ.get(att.question_id);
      if (arr) arr.push(att);
      else byQ.set(att.question_id, [att]);
    }
    const set = new Set<string>();
    for (const [qid, list] of byQ.entries()) {
      if (computeMistakeSeverity(list).weight > 0) set.add(qid);
    }
    return set;
  }, [attemptsDesc]);

  const extractedResult = useMemo(
    () =>
      selectRepresentativeQuestionsForKnowledge({
        questions,
        chapterNo: effectiveChapterNo,
        knowledgePoint: selectedKnowledgePoint,
        maxCount,
        attemptsDesc,
      }),
    [questions, effectiveChapterNo, selectedKnowledgePoint, maxCount, attemptsDesc],
  );

  const draftPrompt = useMemo(
    () =>
      buildKnowledgeDraftPrompt({
        courseName,
        chapterNo: effectiveChapterNo,
        chapterTitle: effectiveChapterTitle,
        knowledgePoint: selectedKnowledgePoint,
        questions: extractedResult.selected,
        existingCard: matchedCard,
        existingNoteContent: matchedExistingNote?.content ?? '',
        extraInstruction,
      }),
    [
      courseName,
      effectiveChapterNo,
      effectiveChapterTitle,
      selectedKnowledgePoint,
      extractedResult.selected,
      matchedCard,
      matchedExistingNote,
      extraInstruction,
    ],
  );

  const cleanedDraft = useMemo(() => cleanPastedMarkdownDraft(rawDraft), [rawDraft]);
  const fenceStripped = Boolean(
    rawDraft.trim() && cleanedDraft && cleanedDraft !== rawDraft.trim(),
  );

  /** 同步复制并跳转 AI（绝不使用 await，保护 iPadOS Safari 点击手势） */
  const handleCopyAndJumpAi = () => {
    const copyRes = copyTextPreservingGesture(draftPrompt);
    launchAiTarget(appSettings, {
      onFallbackHint: (msg) => showToast(msg, 'info'),
    });

    if (copyRes.syncCopied) {
      showToast(
        `已复制 ${extractedResult.selected.length} 题知识点提炼提示词并打开 ${aiTarget.label}！`,
        'success',
      );
    } else if (copyRes.asyncCopyPromise) {
      copyRes.asyncCopyPromise.then((ok) => {
        if (ok) {
          showToast(
            `已复制提示词并打开 ${aiTarget.label}，生成后切回粘贴草稿即可！`,
            'success',
          );
        } else {
          setCopyFallbackText(draftPrompt);
        }
      });
    } else {
      setCopyFallbackText(draftPrompt);
    }
  };

  const handleReadClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      showToast('当前浏览器不支持直读剪贴板，请长按下方文本框「粘贴」', 'info');
      draftTextareaRef.current?.focus();
      return;
    }
    setReadingClip(true);
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        showToast(`剪贴板为空，请先在 ${aiTarget.label} 中复制生成的草稿`, 'error');
        draftTextareaRef.current?.focus();
        return;
      }
      setRawDraft(clipText);
      showToast('已读取剪贴板中的 AI 草稿，请核对预览后保存', 'success');
    } catch {
      showToast('剪贴板读取受限，请直接长按下方文本框「粘贴」', 'info');
      draftTextareaRef.current?.focus();
    } finally {
      setReadingClip(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!cleanedDraft) {
      showToast('请先粘贴 AI 生成的知识点草稿内容', 'error');
      return;
    }
    const finalTitle = noteTitle.trim() || 'AI 提炼知识点笔记';
    setSaving(true);
    try {
      let targetMode = saveMode;
      let targetNoteId: string | null = null;
      let targetCardId: string | null = null;

      if (matchedExistingNote && saveMode !== 'new') {
        targetNoteId = matchedExistingNote.id;
        targetCardId = matchedExistingNote.card_id;
      } else if (!matchedExistingNote && matchedCard && bindExistingCard && saveMode !== 'new') {
        targetMode = 'replace';
        targetNoteId = buildCardNoteId(courseId, matchedCard.id);
        targetCardId = matchedCard.id;
      } else {
        targetMode = 'new';
      }

      const saved = await saveAiDraftToPersonalNote({
        courseId,
        chapterNo: effectiveChapterNo,
        knowledgePoint: selectedKnowledgePoint,
        title: finalTitle,
        draftContent: cleanedDraft,
        mode: targetMode,
        targetNoteId,
        cardId: targetCardId,
      });

      setRawDraft('');
      onSaved(saved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4 rounded-3xl border border-indigo-200/80 bg-gradient-to-b from-indigo-50/40 to-white p-5 shadow-[0_4px_20px_rgba(37,99,235,0.06)]">
      {/* 头部标题 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            按小节限题提取真题解析 → 跳 {aiTarget.label} 生成知识点草稿
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            从当前课程题库精准截取代表性真题与错题（上限 1~15 题），一键跳外部 AI 归纳后贴回即可预览并保存为个人笔记。
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 步骤 1：选择目标章节、小节与限题数量 */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              1. 选择目标章节
            </label>
            <select
              value={effectiveChapterNo}
              onChange={(e) => {
                setSelectedChapterNo(Number(e.target.value));
                setSelectedKnowledgePoint('');
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              {chapterOptions.length === 0 ? (
                <option value={effectiveChapterNo}>第 {effectiveChapterNo} 章</option>
              ) : (
                chapterOptions.map((ch) => (
                  <option key={ch.chapter_no} value={ch.chapter_no}>
                    第 {ch.chapter_no} 章{ch.chapter_title ? ` · ${ch.chapter_title}` : ''}（
                    {ch.total_questions} 题）
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-4">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              2. 选择小节 / 知识点
            </label>
            <select
              value={selectedKnowledgePoint}
              onChange={(e) => setSelectedKnowledgePoint(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              <option value="">
                整章综合（覆盖本章各小节 · {currentChapterOption?.total_questions ?? 0} 题）
              </option>
              {effectiveSections.map((sec) => (
                <option key={sec.knowledge_point} value={sec.knowledge_point}>
                  {sec.knowledge_point}（{sec.question_count} 题
                  {sec.mistake_count > 0 ? ` · ${sec.mistake_count} 错题` : ''}）
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 lg:col-span-4">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
              <span>3. 提取真题上限</span>
              <span className="font-mono text-indigo-700">最多 {maxCount} 题</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="range"
                min={1}
                max={15}
                value={maxCount}
                onChange={(e) => setMaxCount(Number(e.target.value))}
                className="h-2 min-w-28 flex-1 cursor-pointer accent-indigo-600"
              />
              <div className="flex shrink-0 items-center gap-1">
                {QUICK_COUNTS.map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setMaxCount(cnt)}
                    className={`rounded-lg px-1.5 py-0.5 text-[11px] font-semibold ${
                      maxCount === cnt
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cnt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 抽题结果摘要 + 可展开真题清单预览 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
          <div className="text-slate-700">
            当前范围共匹配{' '}
            <strong className="text-slate-900">{extractedResult.totalMatched}</strong> 题，本次精选{' '}
            <strong className="text-indigo-700">{extractedResult.selected.length}</strong> 题
            {extractedResult.mistakeIncludedCount > 0 && (
              <span className="ml-1.5 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                含 {extractedResult.mistakeIncludedCount} 道个人错题/薄弱题
              </span>
            )}
          </div>
          {extractedResult.selected.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSelectedPreview((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline"
            >
              {showSelectedPreview ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              {showSelectedPreview ? '收起精选真题' : '查看本次精选真题'}
            </button>
          )}
        </div>

        {showSelectedPreview && extractedResult.selected.length > 0 && (
          <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px]">
            {extractedResult.selected.map((q, idx) => (
              <div
                key={q.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="font-mono font-bold text-slate-400">#{idx + 1}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                    {Q_TYPE_SHORT[q.q_type] || q.q_type}
                  </span>
                  <span className="font-mono text-slate-500">{q.id}</span>
                  <span className="truncate text-slate-700">{q.knowledge_point}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {mistakeIdSet.has(q.id) && (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                      错题优先
                    </span>
                  )}
                  <span className="text-slate-400">考频 {q.frequency}/5</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 补充指令 + 同步跳转 */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={extraInstruction}
            onChange={(e) => setExtraInstruction(e.target.value)}
            placeholder="可选补充要求（如：重点总结判别条件、压缩成一页考前速记版、对比容易混淆的定理）..."
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-blue-500 focus:bg-white focus:outline-none sm:min-w-56"
          />
          <CopyButton
            text={draftPrompt}
            label="仅复制提示词"
            copiedLabel="已复制提示词"
            onCopied={() => showToast('已复制知识点提炼提示词！', 'success')}
            onError={() => {
              setCopyFallbackText(draftPrompt);
              showToast('剪贴板写入受限，请手动全选复制', 'info');
            }}
          />
          <button
            type="button"
            onClick={handleCopyAndJumpAi}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.98]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            📋 复制真题提示词并跳转 {aiTarget.label}
          </button>
        </div>

        {copyFallbackText && (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
            <div className="font-semibold text-amber-900">
              剪贴板写入受限，请手动复制下方提示词：
            </div>
            <textarea
              ref={fallbackTextareaRef}
              readOnly
              rows={4}
              value={copyFallbackText}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border border-amber-200 bg-white p-2 font-mono text-[11px] text-slate-700"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCopyFallbackText('')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-600"
              >
                关闭
              </button>
              <CopyButton
                text={copyFallbackText}
                label="立即复制全部"
                copiedLabel="已复制全部"
                onMouseDown={() => {
                  if (fallbackTextareaRef.current) {
                    fallbackTextareaRef.current.focus();
                    fallbackTextareaRef.current.select();
                    fallbackTextareaRef.current.setSelectionRange(0, copyFallbackText.length);
                  }
                }}
                onCopied={() => {
                  setCopyFallbackText('');
                  showToast('已复制全部提示词！', 'success');
                }}
                onError={() => showToast('请长按上方文本框全选复制', 'info')}
              />
            </div>
          </div>
        )}
      </div>

      {/* 步骤 2：贴回 AI 草稿 + KaTeX 预览 + 保存到个人笔记 */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-900">
              📥 贴回 {aiTarget.label} 生成的 Markdown 草稿并保存
            </span>
            {fenceStripped && (
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                已自动剥离最外层代码块围栏
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={readingClip}
              onClick={handleReadClipboard}
              className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {readingClip ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ClipboardCheck className="h-3.5 w-3.5" />
              )}
              一键读取剪贴板
            </button>
            {cleanedDraft && (
              <button
                type="button"
                onClick={() => setShowMarkdownPreview((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Eye className="h-3.5 w-3.5" />
                {showMarkdownPreview ? '收起 KaTeX 预览' : '预览 KaTeX 渲染'}
              </button>
            )}
          </div>
        </div>

        <textarea
          ref={draftTextareaRef}
          rows={6}
          value={rawDraft}
          onChange={(e) => setRawDraft(e.target.value)}
          placeholder={`将 ${aiTarget.label} 回复的 Markdown + KaTeX 知识点草稿粘贴到这里...`}
          className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
        />

        {showMarkdownPreview && cleanedDraft && (
          <div className="max-h-72 overflow-y-auto rounded-2xl border border-indigo-100 bg-indigo-50/20 p-4">
            <div className="mb-1.5 text-[11px] font-semibold text-indigo-700">
              Markdown + KaTeX 渲染预览：
            </div>
            <RichText text={cleanedDraft} markdown className="text-sm text-slate-800" />
          </div>
        )}

        {/* 保存目标与策略 */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-5">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              保存笔记标题
            </label>
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="lg:col-span-4">
            {matchedExistingNote ? (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-600">
                  已检测到同考点笔记「{matchedExistingNote.title}」
                </div>
                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'replace', label: '覆盖保存' },
                      { id: 'append', label: '追加到末尾' },
                      { id: 'new', label: '另存新笔记' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSaveMode(m.id)}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        saveMode === m.id
                          ? 'bg-white text-blue-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : matchedCard ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={bindExistingCard}
                  onChange={(e) => setBindExistingCard(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>替换重构原速查卡「{matchedCard.title}」</span>
              </label>
            ) : (
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                将作为第 {effectiveChapterNo} 章
                {selectedKnowledgePoint ? `「${selectedKnowledgePoint}」` : '综合'}个人笔记保存
              </div>
            )}
          </div>

          <div className="flex justify-end lg:col-span-3">
            <button
              type="button"
              disabled={!cleanedDraft || saving}
              onClick={() => void handleSaveDraft()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50 lg:w-auto"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {saving ? '保存中...' : '保存为个人知识点笔记'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

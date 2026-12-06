import { useId, useMemo, useRef, useState } from 'react';
import { Columns2, Eye, FileDown, Pencil, Save, X } from 'lucide-react';
import { convertCardToInitialMarkdown } from '@/core';
import { RichText } from '@/components/math/RichText';
import type { ChapterRecord, KnowledgeCardRecord } from '@/types';

export interface KnowledgeNoteEditorSavePayload {
  title: string;
  chapterNo: number;
  knowledgePoint: string;
  content: string;
}

export interface KnowledgeNoteEditorProps {
  initialTitle: string;
  initialContent: string;
  initialChapterNo: number;
  initialKnowledgePoint: string;
  chapters: readonly ChapterRecord[];
  sectionSuggestionsByChapter: ReadonlyMap<number, readonly string[]>;
  lockedToCard?: KnowledgeCardRecord | null;
  submitLabel?: string;
  onSave: (payload: KnowledgeNoteEditorSavePayload) => void | Promise<void>;
  onCancel: () => void;
}

const SNIPPET_BUTTONS = [
  { label: '## 小节', snippet: '\n## 小节标题\n' },
  { label: '$行内公式$', snippet: '$公式$' },
  { label: '$$块级公式$$', snippet: '\n$$\n公式\n$$\n' },
  { label: '- 要点', snippet: '\n- 要点内容' },
  { label: '> 避坑提示', snippet: '\n> 避坑提示：' },
];

export function KnowledgeNoteEditor({
  initialTitle,
  initialContent,
  initialChapterNo,
  initialKnowledgePoint,
  chapters,
  sectionSuggestionsByChapter,
  lockedToCard = null,
  submitLabel = '保存个人笔记',
  onSave,
  onCancel,
}: KnowledgeNoteEditorProps) {
  const datalistId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [title, setTitle] = useState(initialTitle);
  const [chapterNo, setChapterNo] = useState(initialChapterNo);
  const [knowledgePoint, setKnowledgePoint] = useState(initialKnowledgePoint);
  const [content, setContent] = useState(initialContent);
  const [viewMode, setViewMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const chapterOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const ch of chapters) map.set(ch.chapter_no, ch.title);
    if (!map.has(chapterNo)) {
      map.set(chapterNo, '');
    }
    return [...map.entries()].map(([no, t]) => ({ chapter_no: no, title: t }));
  }, [chapters, chapterNo]);

  const sectionSuggestions = useMemo(
    () => sectionSuggestionsByChapter.get(chapterNo) ?? [],
    [sectionSuggestionsByChapter, chapterNo],
  );

  const insertSnippet = (snippet: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      setContent((prev) => `${prev}${snippet}`);
      return;
    }
    const start = ta.selectionStart ?? content.length;
    const end = ta.selectionEnd ?? content.length;
    const next = `${content.slice(0, start)}${snippet}${content.slice(end)}`;
    setContent(next);
    window.requestAnimationFrame(() => {
      ta.focus();
      const cursor = start + snippet.length;
      ta.setSelectionRange(cursor, cursor);
    });
  };

  const handleImportFromCard = () => {
    if (!lockedToCard) return;
    if (content.trim()) {
      const ok = window.confirm('当前编辑区已有正文，确定用原速查卡内容覆盖重新导入吗？');
      if (!ok) return;
    }
    setContent(convertCardToInitialMarkdown(lockedToCard));
    if (!title.trim()) setTitle(lockedToCard.title);
    if (!knowledgePoint.trim()) setKnowledgePoint(lockedToCard.knowledge_point);
  };

  const handleSubmit = async () => {
    if (!title.trim()) {
      setError('请填写知识点笔记标题');
      return;
    }
    if (!content.trim()) {
      setError('请填写 Markdown + LaTeX 笔记内容');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSave({
        title: title.trim(),
        chapterNo,
        knowledgePoint: knowledgePoint.trim(),
        content: content.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-blue-200/80 bg-slate-50/70 p-4">
      {/* 标题与章节/小节定位 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <label className="mb-1 block text-[11px] font-semibold text-slate-600">笔记标题</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：分部积分与常见替换套路"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div className="sm:col-span-3">
          <label className="mb-1 block text-[11px] font-semibold text-slate-600">所属章节</label>
          <select
            value={chapterNo}
            disabled={Boolean(lockedToCard)}
            onChange={(e) => setChapterNo(Number(e.target.value))}
            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
          >
            {chapterOptions.map((ch) => (
              <option key={ch.chapter_no} value={ch.chapter_no}>
                第 {ch.chapter_no} 章{ch.title ? ` · ${ch.title}` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-4">
          <label className="mb-1 block text-[11px] font-semibold text-slate-600">
            小节 / 考点标签（留空表示整章笔记）
          </label>
          <input
            type="text"
            list={datalistId}
            value={knowledgePoint}
            onChange={(e) => setKnowledgePoint(e.target.value)}
            placeholder="输入或选择小节考点..."
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          />
          <datalist id={datalistId}>
            {sectionSuggestions.map((sec) => (
              <option key={sec} value={sec} />
            ))}
          </datalist>
        </div>
      </div>

      {/* 工具栏：快捷语法插入 + 视图模式切换 + 原卡导入 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {SNIPPET_BUTTONS.map((btn) => (
            <button
              key={btn.label}
              type="button"
              onClick={() => insertSnippet(btn.snippet)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
            >
              {btn.label}
            </button>
          ))}
          {lockedToCard && (
            <button
              type="button"
              onClick={handleImportFromCard}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
            >
              <FileDown className="h-3 w-3" />
              从原卡导入初稿
            </button>
          )}
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setViewMode('edit')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
              viewMode === 'edit' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Pencil className="h-3 w-3" />
            仅编辑
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
              viewMode === 'split' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Columns2 className="h-3 w-3" />
            双栏对照
          </button>
          <button
            type="button"
            onClick={() => setViewMode('preview')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
              viewMode === 'preview' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Eye className="h-3 w-3" />
            仅预览
          </button>
        </div>
      </div>

      {/* 编辑与实时 KaTeX 预览区 */}
      <div
        className={`grid gap-3 ${
          viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {viewMode !== 'preview' && (
          <textarea
            ref={textareaRef}
            rows={10}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="支持标准 Markdown 标题（##）、列表（- / 1.）、引用（>）、代码块以及 LaTeX 公式（$...$ 与 $$...$$）..."
            className="w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-blue-500 focus:outline-none"
          />
        )}
        {viewMode !== 'edit' && (
          <div className="max-h-72 min-h-[12rem] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3.5 text-sm">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
              实时 Markdown + KaTeX 渲染预览
            </div>
            {content.trim() ? (
              <RichText text={content} markdown className="text-sm text-slate-800" />
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                在左侧输入内容后可实时查看公式与排版效果
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* 底部提交栏 */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
        >
          <X className="h-3.5 w-3.5" />
          取消
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSubmit()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : submitLabel}
        </button>
      </div>
    </div>
  );
}

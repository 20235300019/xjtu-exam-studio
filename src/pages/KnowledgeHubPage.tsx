import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Lightbulb, Sparkles, Trash2 } from 'lucide-react';
import { compareChapterNo } from '@/core';
import { RichText } from '@/components/math/RichText';
import { db, getCourseStudyPrefs, loadV2Preferences, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { DEFAULT_V2_USER_PREFERENCES, type KnowledgeCardRecord } from '@/types';

export function KnowledgeHubPage() {
  const { activeCourseId, showToast, openAskAi } = useAppStore();
  const [tab, setTab] = useState<'cards' | 'qa'>('cards');
  const [qaQuery, setQaQuery] = useState('');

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
  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );
  const coursePrefs = getCourseStudyPrefs(v2Preferences, activeCourseId);

  const groupedCardSections = useMemo(() => {
    const chTitleMap = new Map(chapters.map((c) => [c.chapter_no, c.title]));
    const sorted = [...cards].sort((a, b) => {
      if (a.chapter_no !== b.chapter_no) {
        return compareChapterNo(a.chapter_no, b.chapter_no, coursePrefs.chapter_order);
      }
      return a.id.localeCompare(b.id);
    });

    const groups: Array<{ chapterNo: number; chapterTitle: string; items: KnowledgeCardRecord[] }> = [];
    const groupByNo = new Map<number, (typeof groups)[number]>();
    for (const card of sorted) {
      let g = groupByNo.get(card.chapter_no);
      if (!g) {
        g = {
          chapterNo: card.chapter_no,
          chapterTitle: chTitleMap.get(card.chapter_no) ?? '',
          items: [],
        };
        groupByNo.set(card.chapter_no, g);
        groups.push(g);
      }
      g.items.push(card);
    }
    return groups;
  }, [cards, chapters, coursePrefs.chapter_order]);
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

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 rounded-3xl bg-white p-2.5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <button
          type="button"
          onClick={() => setTab('cards')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            tab === 'cards' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Lightbulb className="h-3.5 w-3.5" />
          知识点速查卡片 ({cards.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('qa')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            tab === 'qa' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI 疑难问答笔记 ({qaNotes.length})
        </button>
      </div>

      {tab === 'cards' ? (
        <div className="space-y-6">
          {groupedCardSections.map((group) => (
            <section key={group.chapterNo} className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-bold text-slate-800">
                  第 {group.chapterNo} 章
                  {group.chapterTitle ? ` · ${group.chapterTitle}` : ''}
                </h2>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-500 shadow-2xs">
                  {group.items.length} 张速查卡
                </span>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {group.items.map((c) => (
                  <article
                    key={c.id}
                    className="space-y-3 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]"
                  >
                    <div>
                      <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
                        第 {c.chapter_no} 章 · {c.knowledge_point}
                      </span>
                      <h3 className="mt-2 text-base font-bold text-slate-900">{c.title}</h3>
                    </div>
                    {c.core_formulas && (
                      <div className="rounded-xl bg-slate-50 p-3 text-sm">
                        <div className="mb-1 text-xs font-bold text-slate-500">核心公式与定理</div>
                        <RichText text={c.core_formulas} />
                      </div>
                    )}
                    {c.pitfalls && (
                      <div className="rounded-xl bg-amber-50/70 p-3 text-sm">
                        <div className="mb-1 text-xs font-bold text-amber-800">高频易错坑点</div>
                        <RichText text={c.pitfalls} className="text-amber-950" />
                      </div>
                    )}
                    {c.templates && (
                      <div className="rounded-xl bg-emerald-50/70 p-3 text-sm">
                        <div className="mb-1 text-xs font-bold text-emerald-800">标准解题套路</div>
                        <RichText text={c.templates} className="text-emerald-950" />
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
          {cards.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              当前课程暂无速查卡片。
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

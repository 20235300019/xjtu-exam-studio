import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Printer, ShieldAlert, Target } from 'lucide-react';
import { computeMistakeSeverity, type MistakeSeverity } from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { openOfflinePrintPaper } from '@/services/pdf-exporter';
import { db } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { AttemptRecord } from '@/types';

const SEVERITY_TABS: Array<{ id: 'all' | MistakeSeverity; label: string }> = [
  { id: 'all', label: '全部错题' },
  { id: 'high', label: '🔴 高危·不会' },
  { id: 'medium', label: '🟠 中危·卡顿' },
  { id: 'consolidating', label: '🔵 巩固中' },
  { id: 'low', label: '🟡 轻度·粗心' },
  { id: 'mastered', label: '🟢 已彻底攻克' },
];

export function MistakesPage() {
  const { activeCourseId, showToast } = useAppStore();
  const [sevFilter, setSevFilter] = useState<'all' | MistakeSeverity>('all');

  const course = useLiveQuery(
    () => (activeCourseId ? db.courses.get(activeCourseId) : undefined),
    [activeCourseId],
  );
  const questions = useLiveQuery(
    () => (activeCourseId ? db.questions.where('course_id').equals(activeCourseId).toArray() : []),
    [activeCourseId],
    [],
  );
  const attemptsDesc = useLiveQuery(
    async () => {
      if (!activeCourseId) return [];
      const list = await db.attempts.where('course_id').equals(activeCourseId).toArray();
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [activeCourseId],
    [],
  );
  const favorites = useLiveQuery(
    async () =>
      activeCourseId
        ? (await db.favorites.where('course_id').equals(activeCourseId).toArray()).filter(
            (f) => !f.deleted_at,
          )
        : [],
    [activeCourseId],
    [],
  );

  const favSet = useMemo(() => new Set(favorites.map((f) => f.question_id)), [favorites]);

  const {
    latestMap,
    weakStats,
    basketSet,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    modals,
  } = useQuestionActions({ course, questions, attemptsDesc, favoriteIds: favSet });

  const allMistakes = useMemo(() => {
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const historyMap = new Map<string, AttemptRecord[]>();

    for (const att of attemptsDesc) {
      const list = historyMap.get(att.question_id) ?? [];
      list.push(att);
      historyMap.set(att.question_id, list);
    }

    return [...historyMap.entries()]
      .filter(([, hist]) => hist.some((h) => h.result !== 'correct'))
      .map(([qid, hist]) => {
        const q = qMap.get(qid);
        if (!q) return null;
        const severity = computeMistakeSeverity(hist);
        return { question: q, history: hist, severity };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => {
        if (b.severity.weight !== a.severity.weight) return b.severity.weight - a.severity.weight;
        return b.history.length - a.history.length;
      });
  }, [questions, attemptsDesc]);

  const visibleMistakes = useMemo(() => {
    if (sevFilter === 'all') return allMistakes;
    return allMistakes.filter((m) => m.severity.severity === sevFilter);
  }, [allMistakes, sevFilter]);

  const handleExportReviewHandbook = (mode: 'pure' | 'solution') => {
    const activeItems = allMistakes.filter((m) => m.severity.severity !== 'mastered');
    const sourceList = activeItems.length > 0 ? activeItems : allMistakes;
    if (sourceList.length === 0) {
      showToast('当前暂无错题可导出', 'error');
      return;
    }
    openOfflinePrintPaper({
      course,
      paperId: `${course?.id?.toUpperCase() || 'REVIEW'}-MISTAKES`,
      title: `${course?.name || ''} · 考前绝密错题复盘手册`,
      chaptersCovered: '按差异化错题权重排序',
      notes: '本手册自动汇总你的未攻克错题与高频错因《考前避坑清单》，考前集中过一遍最高效！',
      mode,
      blindHideMeta: false,
      pitfallSummary: [
        { category: '🔴 思路不会高频原因', tags: weakStats.reasonStats.wrong },
        { category: '🟠 卡顿半对高频环节', tags: weakStats.reasonStats.partial },
        { category: '🟡 计算粗心高频坑点', tags: weakStats.reasonStats.careless },
      ],
      items: sourceList.map((m) => ({
        question: m.question,
        sectionTag: 'mistake_redo',
        extraNote: m.severity.label,
      })),
    });
  };

  if (!activeCourseId) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        请先导入课程包或载入演示包。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* 薄弱考点权重诊断 + 一键导出考前复盘 PDF */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-rose-600" />
              <h2 className="text-base font-bold text-slate-900">差异化权重错题本 & 薄弱诊断</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              不会 (3.0，需连对 2 次彻底攻克) &gt; 卡顿 (1.8) &gt; 巩固中 (1.2) &gt; 粗心 (1.0)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportReviewHandbook('pure')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <Printer className="h-3.5 w-3.5" />
              导出错题重做卷 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportReviewHandbook('solution')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Printer className="h-3.5 w-3.5" />
              导出《考前复盘手册》
            </button>
          </div>
        </div>

        {weakStats.weakKnowledgePoints.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {weakStats.weakKnowledgePoints.slice(0, 10).map((kp) => (
              <div
                key={kp.knowledge_point}
                className="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-rose-900">
                  第{kp.chapter_no}章 · {kp.knowledge_point}
                </span>
                <span className="ml-2 font-mono font-bold text-rose-600">
                  权重 {kp.issue_score}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">
            目前还没有错题记录。
          </div>
        )}
      </section>

      {/* 分类错因归档《考前避坑清单》 */}
      {(weakStats.reasonStats.wrong.length > 0 ||
        weakStats.reasonStats.partial.length > 0 ||
        weakStats.reasonStats.careless.length > 0) && (
        <section className="rounded-3xl bg-amber-50/75 p-6 shadow-[0_2px_14px_rgba(245,158,11,0.07)]">
          <div className="flex items-center gap-2 text-amber-900">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            <h3 className="text-sm font-bold">考前避坑清单（分类错因归档）</h3>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            {[
              { title: '🔴 思路不会', list: weakStats.reasonStats.wrong, cls: 'bg-rose-100 text-rose-800' },
              { title: '🟠 卡顿半对', list: weakStats.reasonStats.partial, cls: 'bg-orange-100 text-orange-800' },
              { title: '🟡 计算粗心', list: weakStats.reasonStats.careless, cls: 'bg-yellow-100 text-yellow-800' },
            ].map((grp) => (
              <div key={grp.title} className="rounded-xl bg-white/90 p-3">
                <div className="mb-2 text-xs font-bold text-slate-700">{grp.title}</div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.list.length > 0 ? (
                    grp.list.map((it) => (
                      <span
                        key={it.tag}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${grp.cls}`}
                      >
                        {it.tag} ×{it.count}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">暂无记录</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 严重度分层筛选条 */}
      <div className="flex flex-wrap items-center gap-2">
        {SEVERITY_TABS.map((t) => {
          const cnt =
            t.id === 'all'
              ? allMistakes.length
              : allMistakes.filter((m) => m.severity.severity === t.id).length;
          const active = sevFilter === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSevFilter(t.id)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t.label} ({cnt})
            </button>
          );
        })}
      </div>

      {/* 错题列表 */}
      <div className="space-y-4">
        {visibleMistakes.map(({ question, history, severity }, idx) => (
          <div key={question.id} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-slate-900 px-2.5 py-0.5 font-semibold text-white">
                {severity.label}
              </span>
              <span className="text-slate-500">
                权重 {severity.weight.toFixed(1)} · 历史作答 {history.length} 次
              </span>
              <span className="ml-auto flex items-center gap-1 text-[11px] text-slate-500">
                <AlertCircle className="h-3 w-3" />
                轨迹：
                {history
                  .slice(0, 5)
                  .reverse()
                  .map((h) =>
                    h.result === 'correct'
                      ? '✓'
                      : h.result === 'careless'
                        ? '!'
                        : h.result === 'partial'
                          ? '△'
                          : '✕',
                  )
                  .join(' → ')}
              </span>
            </div>
            <QuestionCard
              question={question}
              indexNo={idx + 1}
              latestAttempt={latestMap.get(question.id)}
              isFavorite={favSet.has(question.id)}
              inBasket={basketSet.has(question.id)}
              onRecordResult={(res) => handleRecordResult(question.id, res, null)}
              onToggleFavorite={() => handleToggleFavorite(question.id)}
              onToggleBasket={() => handleToggleBasket(question.id)}
              onFindSimilar={() => openSimilar(question)}
            />
          </div>
        ))}
        {visibleMistakes.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            该分层下暂无错题。
          </div>
        )}
      </div>

      {modals}
    </div>
  );
}

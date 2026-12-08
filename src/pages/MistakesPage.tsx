import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, FileDown, Focus, ShieldAlert, Target, X } from 'lucide-react';
import { compareChapterNo, type MistakeSeverity } from '@/core';
import { MascotSticker } from '@/components/mascot/MascotSticker';
import { QuestionCard } from '@/components/question/QuestionCard';
import { TagPicker } from '@/components/ui/TagPicker';
import { useCourseData } from '@/hooks/useCourseData';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { openOfflinePrintPaper } from '@/services/pdf-exporter';
import { db, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

const FocusDrillOverlay = lazy(() =>
  import('@/components/question/FocusDrillOverlay').then((m) => ({
    default: m.FocusDrillOverlay,
  })),
);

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
  const [weakExpanded, setWeakExpanded] = useState(false);
  const [pitfallExpanded, setPitfallExpanded] = useState(false);
  const [selectedKp, setSelectedKp] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [focusOpen, setFocusOpen] = useState(false);

  useEffect(() => {
    setSelectedTags([]);
    setSelectedKp(null);
  }, [activeCourseId]);

  const {
    course,
    chapters,
    questions,
    attemptsDesc,
    favSet,
    coursePrefs,
    mistakes: allMistakes,
  } = useCourseData(activeCourseId, { includeMistakes: true });

  const {
    latestMap,
    weakStats,
    basketSet,
    hasOpenModal,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    openVariantGenerator,
    openQuestionEditor,
    modals,
  } = useQuestionActions({ course, chapters, questions, attemptsDesc, favoriteIds: favSet });

  const { filterTagOptions, chapterLabelToNo } = useMemo(() => {
    const chTitleMap = new Map(chapters.map((c) => [c.chapter_no, c.title]));
    const chapterNos = Array.from(new Set(allMistakes.map((m) => m.question.chapter_no))).sort(
      (a, b) => compareChapterNo(a, b, coursePrefs.chapter_order),
    );
    const chMap = new Map<string, number>();
    const chapterOptions = chapterNos.map((no) => {
      const title = chTitleMap.get(no);
      const label = title ? `第${no}章 · ${title}` : `第${no}章`;
      chMap.set(label, no);
      return label;
    });

    const reasonSet = new Set<string>();
    for (const m of allMistakes) {
      for (const att of m.history) {
        if (!Array.isArray(att.error_tags)) continue;
        for (const t of att.error_tags) {
          const clean = t.trim();
          if (clean) reasonSet.add(`#${clean}`);
        }
      }
    }

    return {
      filterTagOptions: [...chapterOptions, ...Array.from(reasonSet)],
      chapterLabelToNo: chMap,
    };
  }, [chapters, allMistakes, coursePrefs.chapter_order]);

  const visibleMistakes = useMemo(() => {
    const selectedChapters = new Set<number>();
    const selectedReasons = new Set<string>();

    for (const tag of selectedTags) {
      const chNo = chapterLabelToNo.get(tag);
      if (typeof chNo === 'number') {
        selectedChapters.add(chNo);
      } else {
        selectedReasons.add(tag.startsWith('#') ? tag.slice(1) : tag);
      }
    }

    return allMistakes.filter((m) => {
      if (sevFilter !== 'all' && m.severity.severity !== sevFilter) return false;
      if (selectedKp && m.question.knowledge_point !== selectedKp) return false;
      if (selectedChapters.size > 0 && !selectedChapters.has(m.question.chapter_no)) return false;
      if (selectedReasons.size > 0) {
        const hasMatchedReason = m.history.some(
          (h) =>
            Array.isArray(h.error_tags) &&
            h.error_tags.some((t) => selectedReasons.has(t.trim())),
        );
        if (!hasMatchedReason) return false;
      }
      return true;
    });
  }, [allMistakes, sevFilter, selectedKp, selectedTags, chapterLabelToNo]);

  const handleDeleteErrorTag = async (tagToRemove: string) => {
    if (!activeCourseId) return;
    if (!window.confirm(`确定从当前学科作答记录中移除错因标签「#${tagToRemove}」吗？`)) return;
    const rows = await db.attempts.where('course_id').equals(activeCourseId).toArray();
    const ts = nowIso();
    const updated = rows
      .filter((r) => Array.isArray(r.error_tags) && r.error_tags.includes(tagToRemove))
      .map((r) => ({
        ...r,
        error_tags: r.error_tags.filter((t) => t !== tagToRemove),
        updated_at: ts,
      }));
    if (updated.length > 0) {
      await db.attempts.bulkPut(updated);
      showToast(`已清理 ${updated.length} 条记录中的「#${tagToRemove}」`, 'success');
    }
  };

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
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none">
        请先导入课程包或载入演示包。
      </div>
    );
  }

  const weakKps = weakStats.weakKnowledgePoints;
  const displayedWeakKps = weakExpanded ? weakKps : weakKps.slice(0, 3);
  const wrongTagTotal = weakStats.reasonStats.wrong.reduce((s, t) => s + t.count, 0);
  const partialTagTotal = weakStats.reasonStats.partial.reduce((s, t) => s + t.count, 0);
  const carelessTagTotal = weakStats.reasonStats.careless.reduce((s, t) => s + t.count, 0);

  return (
    <div className="space-y-5">
      {/* 薄弱考点权重诊断（默认收起仅保留前 3 高权重胶囊）+ 右上角 /mascot/mistakes-peek.png */}
      <section className="relative mt-2 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <MascotSticker
          src={`${import.meta.env.BASE_URL}mascot/mistakes-peek.png`}
          alt="错题诊断挂件"
          className="absolute -top-6 right-5 z-10 w-14 object-contain sm:w-16"
        />

        <div className="flex flex-wrap items-start justify-between gap-3 pr-14 sm:pr-16">
          <div>
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">差异化权重错题本 &amp; 薄弱诊断</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              不会 (3.0，需连对 2 次彻底攻克) &gt; 卡顿 (1.8) &gt; 巩固中 (1.2) &gt; 粗心 (1.0)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {visibleMistakes.length > 0 && (
              <button
                type="button"
                onClick={() => setFocusOpen(true)}
                style={{
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-2xs transition hover:opacity-90"
              >
                <Focus className="h-3.5 w-3.5" />
                进入专注刷题 ({visibleMistakes.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExportReviewHandbook('pure')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/50"
            >
              <FileDown className="h-3.5 w-3.5" />
              导出错题重做卷 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportReviewHandbook('solution')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
            >
              <FileDown className="h-3.5 w-3.5" />
              导出《考前复盘手册》
            </button>
          </div>
        </div>

        {weakKps.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {displayedWeakKps.map((kp) => {
                const active = selectedKp === kp.knowledge_point;
                return (
                  <button
                    key={kp.knowledge_point}
                    type="button"
                    onClick={() =>
                      setSelectedKp((cur) =>
                        cur === kp.knowledge_point ? null : kp.knowledge_point,
                      )
                    }
                    className={`rounded-xl px-3 py-1.5 text-xs transition ${
                      active
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'border border-rose-200 bg-rose-50/70 text-rose-900 hover:bg-rose-100'
                    }`}
                  >
                    <span className="font-semibold">
                      第{kp.chapter_no}章 · {kp.knowledge_point}
                    </span>
                    <span
                      className={`ml-2 font-mono font-bold ${
                        active ? 'text-rose-100' : 'text-rose-600'
                      }`}
                    >
                      权重 {kp.issue_score}
                    </span>
                  </button>
                );
              })}
              {selectedKp && (
                <button
                  type="button"
                  onClick={() => setSelectedKp(null)}
                  className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                >
                  清除考点筛选 ×
                </button>
              )}
            </div>

            {weakKps.length > 3 && (
              <button
                type="button"
                onClick={() => setWeakExpanded((v) => !v)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F4F6F8] px-3 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70"
              >
                <span>{weakExpanded ? '收起' : `展开全部 (${weakKps.length})`}</span>
                {weakExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 rounded-2xl bg-[#F4F6F8] p-4 text-xs text-slate-500 dark:bg-slate-800/70 dark:text-slate-400">
            目前还没有错题记录。
          </div>
        )}
      </section>

      {/* 分类错因归档《考前避坑清单》（默认折叠为单行紧凑状态条，展开支持单条标签清理） */}
      {(wrongTagTotal > 0 || partialTagTotal > 0 || carelessTagTotal > 0) && (
        <section className="rounded-3xl bg-amber-50/75 px-5 py-3.5 shadow-[0_2px_14px_rgba(245,158,11,0.07)] dark:border dark:border-amber-800/50 dark:bg-amber-950/30 dark:shadow-none">
          <button
            type="button"
            onClick={() => setPitfallExpanded((v) => !v)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs text-amber-950 dark:text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="font-bold">考前避坑清单</span>
              <span className="text-amber-800/90 dark:text-amber-300/80">
                · 思路不会 {wrongTagTotal} · 卡顿半对 {partialTagTotal} · 计算粗心 {carelessTagTotal}
              </span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/85 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-slate-900/80 dark:text-amber-200">
              <span>{pitfallExpanded ? '收起' : '展开'}</span>
              {pitfallExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          </button>

          {pitfallExpanded && (
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-amber-200/60 pt-3 dark:border-amber-800/50 md:grid-cols-3">
              {[
                { title: '🔴 思路不会', list: weakStats.reasonStats.wrong, cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' },
                { title: '🟠 卡顿半对', list: weakStats.reasonStats.partial, cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300' },
                { title: '🟡 计算粗心', list: weakStats.reasonStats.careless, cls: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300' },
              ].map((grp) => (
                <div key={grp.title} className="rounded-2xl bg-white/90 p-3 dark:bg-slate-900/80">
                  <div className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-200">{grp.title}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {grp.list.length > 0 ? (
                      grp.list.map((it) => (
                        <span
                          key={it.tag}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${grp.cls}`}
                        >
                          <span>
                            {it.tag} ×{it.count}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteErrorTag(it.tag)}
                            title={`移除标签 #${it.tag}`}
                            className="rounded-full p-0.5 opacity-60 transition hover:bg-black/10 hover:opacity-100"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">暂无记录</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 章节 / 错因标签筛选栏（iPad 竖屏下默认单行可折叠，不挤压下方错题阅读区） */}
      {filterTagOptions.length > 0 && (
        <TagPicker
          options={filterTagOptions}
          selected={selectedTags}
          onChange={setSelectedTags}
          placeholder="按章节或 #错因标签 筛选错题（支持多选）..."
          collapsible
        />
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
              style={
                active
                  ? {
                      backgroundColor: 'var(--course-accent)',
                      borderColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }
                  : undefined
              }
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'shadow-2xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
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
              <span className="rounded-full bg-slate-900 px-2.5 py-0.5 font-semibold text-white dark:bg-slate-700">
                {severity.label}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                权重 {severity.weight.toFixed(1)} · 历史作答 {history.length} 次
              </span>
              <span className="ml-auto flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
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
              lazyMath
              latestAttempt={latestMap.get(question.id)}
              isFavorite={favSet.has(question.id)}
              inBasket={basketSet.has(question.id)}
              onRecordResult={(res) => handleRecordResult(question.id, res, null)}
              onToggleFavorite={() => handleToggleFavorite(question.id)}
              onToggleBasket={() => handleToggleBasket(question.id)}
              onFindSimilar={() => openSimilar(question)}
              onGenerateVariant={() => openVariantGenerator(question)}
              onEditQuestion={() => openQuestionEditor(question)}
            />
          </div>
        ))}
        {visibleMistakes.length === 0 && (
          <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none">
            <MascotSticker
              src={`${import.meta.env.BASE_URL}mascot/mistakes-clear.png`}
              alt="待攻克错题清零"
              className="mx-auto mb-3 w-28 object-contain"
            />
            <p className="font-semibold text-slate-700 dark:text-slate-200">当前待攻克错题已清零，状态太棒了！</p>
            <p className="mt-1 text-xs text-slate-400">
              {selectedKp || selectedTags.length > 0
                ? '可清除考点或标签筛选后查看其余错题'
                : '保持节奏，继续巩固高频考点吧～'}
            </p>
          </div>
        )}
      </div>

      {focusOpen && visibleMistakes.length > 0 && (
        <Suspense fallback={null}>
          <FocusDrillOverlay
            open={focusOpen}
            title="错题专注复盘"
            questions={visibleMistakes.map((m) => m.question)}
            latestAttemptMap={latestMap}
            favoriteIds={favSet}
            hasExternalModalOpen={hasOpenModal}
            onClose={() => setFocusOpen(false)}
            onRecordResult={(qid, res, duration) => handleRecordResult(qid, res, null, duration)}
            onToggleFavorite={handleToggleFavorite}
          />
        </Suspense>
      )}

      {modals}
    </div>
  );
}

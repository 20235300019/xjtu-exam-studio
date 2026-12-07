import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { BookOpen, Focus, Plus, Search, ShoppingBasket, SlidersHorizontal } from 'lucide-react';
import { compareChapterNo } from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import { useCourseData } from '@/hooks/useCourseData';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { useAppStore } from '@/stores/useAppStore';
import { useBasketStore } from '@/stores/useBasketStore';

const PaperBuilderPage = lazy(() =>
  import('@/pages/PaperBuilderPage').then((m) => ({ default: m.PaperBuilderPage })),
);
const FocusDrillOverlay = lazy(() =>
  import('@/components/question/FocusDrillOverlay').then((m) => ({
    default: m.FocusDrillOverlay,
  })),
);

const PAGE_SIZE = 30;

export function QuestionBankPage({ initialTab = 'bank' }: { initialTab?: 'bank' | 'builder' }) {
  const { activeCourseId } = useAppStore();
  const { byCourse, clearCourse } = useBasketStore();
  const [subTab, setSubTab] = useState<'bank' | 'builder'>(initialTab);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  const [chapter, setChapter] = useState('all');
  const [qType, setQType] = useState('all');
  const [examType, setExamType] = useState('all');
  const [difficulty, setDifficulty] = useState('all');
  const [mastery, setMastery] = useState('all');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [includeUnlearned, setIncludeUnlearned] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [focusOpen, setFocusOpen] = useState(false);

  // 切换筛选条件或学科时重置分页
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [
    activeCourseId,
    chapter,
    qType,
    examType,
    difficulty,
    mastery,
    favoriteOnly,
    includeUnlearned,
    keyword,
  ]);

  useEffect(() => {
    setIncludeUnlearned(false);
  }, [activeCourseId]);

  const {
    course,
    chapters,
    orderedChapters,
    questions,
    attemptsDesc,
    favSet,
    coursePrefs,
    allowedChapterSet: savedAllowedSet,
  } = useCourseData(activeCourseId);

  const basketList = byCourse[activeCourseId] ?? [];
  const activeAllowedSet = includeUnlearned ? null : savedAllowedSet;
  const visibleChapters = useMemo(
    () =>
      activeAllowedSet
        ? orderedChapters.filter((c) => activeAllowedSet.has(c.chapter_no))
        : orderedChapters,
    [orderedChapters, activeAllowedSet],
  );

  const {
    latestMap,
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

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const typeRank: Record<string, number> = {
      tf: 1,
      choice: 2,
      multi_choice: 3,
      fill: 4,
      calc: 5,
      proof: 6,
    };

    return questions
      .filter((q) => {
        if (activeAllowedSet && !activeAllowedSet.has(q.chapter_no)) return false;
        if (chapter !== 'all' && String(q.chapter_no) !== chapter) return false;
        if (qType !== 'all' && q.q_type !== qType) return false;
        if (examType !== 'all' && q.exam_type !== examType) return false;
        if (difficulty !== 'all' && String(q.difficulty) !== difficulty) return false;
        if (favoriteOnly && !favSet.has(q.id)) return false;

        if (mastery !== 'all') {
          const latest = latestMap.get(q.id);
          if (mastery === 'unattempted' && latest) return false;
          if (mastery === 'correct' && latest?.result !== 'correct') return false;
          if (mastery === 'issue' && (!latest || latest.result === 'correct')) return false;
        }

        if (kw) {
          const hay = `${q.id} ${q.knowledge_point} ${q.source_detail} ${q.stem}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.chapter_no !== b.chapter_no) {
          return compareChapterNo(a.chapter_no, b.chapter_no, coursePrefs.chapter_order);
        }
        const tr = (typeRank[a.q_type] ?? 9) - (typeRank[b.q_type] ?? 9);
        if (tr !== 0) return tr;
        return a.difficulty - b.difficulty;
      });
  }, [
    questions,
    chapter,
    qType,
    examType,
    difficulty,
    mastery,
    favoriteOnly,
    keyword,
    favSet,
    latestMap,
    activeAllowedSet,
    coursePrefs.chapter_order,
  ]);

  if (!activeCourseId) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none">
        请先导入课程包或载入演示包。
      </div>
    );
  }

  const visibleList = filtered.slice(0, visibleLimit);

  return (
    <div className="space-y-4">
      {/* 顶部合并切换：分类真题库 / 自由组卷 & 模考 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full bg-white p-1 shadow-[0_2px_12px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800 dark:bg-slate-900 dark:shadow-none">
          <button
            type="button"
            onClick={() => setSubTab('bank')}
            style={
              subTab === 'bank'
                ? {
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              subTab === 'bank'
                ? 'shadow-xs'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            分类真题库
          </button>
          <button
            type="button"
            onClick={() => setSubTab('builder')}
            style={
              subTab === 'builder'
                ? {
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              subTab === 'builder'
                ? 'shadow-xs'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            自由组卷 &amp; 模考
            {basketList.length > 0 && (
              <span className="rounded-full bg-violet-500 px-1.5 py-0.2 text-[10px] text-white">
                {basketList.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === 'builder' ? (
        <Suspense
          fallback={
            <div className="rounded-3xl bg-white p-8 text-center text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
              正在加载组卷台...
            </div>
          }
        >
          <PaperBuilderPage />
        </Suspense>
      ) : (
        <>
          {/* 试题篮浮条 */}
          {basketList.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-3xl bg-violet-50/90 px-4 py-3 text-sm text-violet-900 shadow-[0_2px_12px_rgba(109,40,217,0.06)] dark:border dark:border-violet-800/60 dark:bg-violet-950/40 dark:text-violet-200 dark:shadow-none">
              <span className="inline-flex items-center gap-2 font-semibold">
                <ShoppingBasket className="h-4 w-4 text-violet-700 dark:text-violet-400" />
                试题篮已选 {basketList.length} 题
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSubTab('builder')}
                  className="rounded-xl bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-800"
                >
                  去自由组卷生成 PDF
                </button>
                <button
                  type="button"
                  onClick={() => clearCourse(activeCourseId)}
                  className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300"
                >
                  清空
                </button>
              </div>
            </div>
          )}

      {/* 已学进度门控提示条 */}
      {savedAllowedSet && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200/80 bg-blue-50/85 px-4 py-2.5 text-xs text-blue-950 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-200">
          <span>
            {includeUnlearned
              ? `当前已临时放开未学章节（题库共 ${chapters.length} 章）`
              : `已学进度门控已开启：仅展示已学 ${savedAllowedSet.size}/${chapters.length} 章题目`}
          </span>
          <button
            type="button"
            onClick={() => {
              setIncludeUnlearned((v) => !v);
              setChapter('all');
            }}
            className="rounded-xl border border-blue-300 bg-white px-3 py-1 font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-700 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950"
          >
            {includeUnlearned ? '仅看已学章节' : '临时查看全部章节'}
          </button>
        </div>
      )}

      {/* 筛选栏 */}
      <div className="grid grid-cols-2 gap-2.5 rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none md:grid-cols-7">
        <div className="relative col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索题干 / 考点 / 出处 / ID..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
          />
        </div>

        <select
          value={chapter}
          onChange={(e) => setChapter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">全部章节</option>
          {visibleChapters.map((c) => (
            <option key={c.key} value={String(c.chapter_no)}>
              第{c.chapter_no}章 · {c.title}
            </option>
          ))}
        </select>

        <select
          value={qType}
          onChange={(e) => setQType(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">全部题型</option>
          <option value="tf">判断题</option>
          <option value="choice">选择题</option>
          <option value="fill">填空题</option>
          <option value="calc">计算/解答</option>
          <option value="proof">证明题</option>
        </select>

        <select
          value={examType}
          onChange={(e) => setExamType(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">期中+期末</option>
          <option value="final">仅期末真题</option>
          <option value="midterm">仅期中真题</option>
        </select>

        <select
          value={difficulty}
          onChange={(e) => setDifficulty(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">全部难度</option>
          <option value="1">1 · 基础</option>
          <option value="2">2 · 中等</option>
          <option value="3">3 · 提高</option>
          <option value="4">4 · 压轴</option>
        </select>

        <select
          value={mastery}
          onChange={(e) => setMastery(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">全部状态</option>
          <option value="unattempted">未作答</option>
          <option value="issue">有错题/卡顿</option>
          <option value="correct">已掌握</option>
        </select>

        <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500 dark:text-slate-400 md:col-span-7">
          <span>
            匹配 <b>{filtered.length}</b> / {questions.length} 题（当前展示 {visibleList.length} 题）
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={favoriteOnly}
                onChange={(e) => setFavoriteOnly(e.target.checked)}
                className="rounded border-slate-300"
              />
              仅看 ⭐ 收藏好题
            </label>
            <button
              type="button"
              onClick={() => openQuestionEditor(null)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              新建题目
            </button>
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() => setFocusOpen(true)}
                style={{
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold shadow-2xs transition hover:opacity-90"
              >
                <Focus className="h-3.5 w-3.5" />
                进入专注刷题 ({filtered.length})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 题目卡片 */}
      <div className="space-y-4">
        {visibleList.map((q, idx) => (
          <QuestionCard
            key={q.id}
            question={q}
            indexNo={idx + 1}
            lazyMath
            latestAttempt={latestMap.get(q.id)}
            isFavorite={favSet.has(q.id)}
            inBasket={basketSet.has(q.id)}
            onRecordResult={(res) => handleRecordResult(q.id, res, null)}
            onToggleFavorite={() => handleToggleFavorite(q.id)}
            onToggleBasket={() => handleToggleBasket(q.id)}
            onFindSimilar={() => openSimilar(q)}
            onGenerateVariant={() => openVariantGenerator(q)}
            onEditQuestion={() => openQuestionEditor(q)}
          />
        ))}

        {visibleList.length < filtered.length && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}
              className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              加载更多（剩余 {filtered.length - visibleList.length} 题）
            </button>
          </div>
        )}

        {filtered.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            当前筛选条件下没有匹配的题目。
          </div>
        )}
      </div>

      {focusOpen && filtered.length > 0 && (
        <Suspense fallback={null}>
          <FocusDrillOverlay
            open={focusOpen}
            title="题库专注刷题"
            questions={filtered}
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
        </>
      )}
    </div>
  );
}

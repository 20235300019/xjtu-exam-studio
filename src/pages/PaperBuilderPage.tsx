import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Clock,
  FileDown,
  Play,
  Save,
  Shuffle,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import {
  compareChapterNo,
  generateCustomPaper,
  resolveAllowedChapterSet,
  sortChaptersByOrder,
} from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { downloadStandaloneHtmlPaper, openOfflinePrintPaper } from '@/services/pdf-exporter';
import {
  createUuid,
  db,
  getCourseStudyPrefs,
  loadV2Preferences,
  nowIso,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { useBasketStore } from '@/stores/useBasketStore';
import {
  DEFAULT_V2_USER_PREFERENCES,
  type CustomPaperRecord,
  type QuestionRecord,
  type QuestionType,
} from '@/types';

const TYPE_OPTIONS: Array<{ id: QuestionType; label: string }> = [
  { id: 'tf', label: '判断题' },
  { id: 'choice', label: '选择题' },
  { id: 'fill', label: '填空题' },
  { id: 'calc', label: '计算/解答' },
  { id: 'proof', label: '证明题' },
];

const DIFF_OPTIONS = [
  { id: 1, label: '1 · 基础' },
  { id: 2, label: '2 · 中等' },
  { id: 3, label: '3 · 提高' },
  { id: 4, label: '4 · 压轴' },
];

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PaperBuilderPage() {
  const { activeCourseId, showToast } = useAppStore();
  const { byCourse, clearCourse } = useBasketStore();

  const [selectedChapters, setSelectedChapters] = useState<number[]>([]);
  const [selectedDifficulties, setSelectedDifficulties] = useState<number[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>([]);
  const [examType, setExamType] = useState<string>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'unattempted' | 'mistake' | 'favorite'>('all');
  const [minFreq, setMinFreq] = useState<number>(0);
  const [count, setCount] = useState<number>(12);
  const [paperTitle, setPaperTitle] = useState<string>('');
  const [generated, setGenerated] = useState<QuestionRecord[]>([]);
  const [ignoreGate, setIgnoreGate] = useState(false);

  useEffect(() => {
    setIgnoreGate(false);
    setSelectedChapters([]);
  }, [activeCourseId]);

  // 模拟考场计时器状态
  const [examRunning, setExamRunning] = useState(false);
  const [examSubmitted, setExamSubmitted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [examAnswers, setExamAnswers] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!examRunning) return;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [examRunning]);

  const course = useLiveQuery(
    () => (activeCourseId ? db.courses.get(activeCourseId) : undefined),
    [activeCourseId],
  );
  const chapters = useLiveQuery(
    () => (activeCourseId ? db.chapters.where('course_id').equals(activeCourseId).sortBy('chapter_no') : []),
    [activeCourseId],
    [],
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
  const savedPapers = useLiveQuery(
    async () => {
      if (!activeCourseId) return [];
      const rows = (await db.custom_papers.where('course_id').equals(activeCourseId).toArray()).filter(
        (p) => !p.deleted_at,
      );
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [activeCourseId],
    [],
  );

  const favSet = useMemo(() => new Set(favorites.map((f) => f.question_id)), [favorites]);
  const basketIds = byCourse[activeCourseId] ?? [];
  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );
  const coursePrefs = getCourseStudyPrefs(v2Preferences, activeCourseId);
  const savedAllowedSet = resolveAllowedChapterSet(coursePrefs);
  const activeAllowedSet = ignoreGate ? null : savedAllowedSet;
  const orderedChapters = useMemo(
    () => sortChaptersByOrder(chapters, coursePrefs.chapter_order),
    [chapters, coursePrefs.chapter_order],
  );

  const {
    latestMap,
    basketSet,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    modals,
  } = useQuestionActions({ course, questions, attemptsDesc, favoriteIds: favSet });

  const toggleItem = <T,>(list: T[], val: T, setter: (v: T[]) => void) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const handleGenerate = () => {
    if (activeAllowedSet && activeAllowedSet.size === 0) {
      showToast('已学进度门控已开启但尚未勾选任何章节，请先在总览/设置勾选已学章节或临时放开门控', 'error');
      return;
    }
    const res = generateCustomPaper(questions, latestMap, favSet, {
      chapters: selectedChapters,
      allowedChapters: activeAllowedSet ? [...activeAllowedSet] : null,
      chapterOrder: coursePrefs.chapter_order,
      difficulties: selectedDifficulties,
      types: selectedTypes,
      examType,
      minFreq,
      onlyUnattempted: filterMode === 'unattempted',
      onlyMistake: filterMode === 'mistake',
      onlyFavorite: filterMode === 'favorite',
      count,
    });
    setGenerated(res.questions);
    setExamRunning(false);
    setExamSubmitted(false);
    setElapsedSec(0);
    setExamAnswers({});
    showToast(`已从 ${res.matchedTotal} 道匹配池中均衡抽取 ${res.questions.length} 题`, 'success');
  };

  const handleLoadBasket = () => {
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const picked = basketIds.map((id) => qMap.get(id)).filter((q): q is QuestionRecord => Boolean(q));
    setGenerated(picked);
    setExamRunning(false);
    setExamSubmitted(false);
    showToast(`已载入试题篮 ${picked.length} 题`, 'success');
  };

  const handleSavePaper = async () => {
    if (!activeCourseId || generated.length === 0) return;
    const ts = nowIso();
    const id = `CP-${createUuid().slice(0, 6).toUpperCase()}`;
    const title = paperTitle.trim() || `${course?.short_name || ''}专项自组卷（${generated.length}题）`;
    const record: CustomPaperRecord = {
      id,
      course_id: activeCourseId,
      title,
      question_ids: generated.map((q) => q.id),
      meta: { count: generated.length },
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    };
    await db.custom_papers.put(record);
    setPaperTitle(title);
    showToast(`已保存历史试卷《${title}》`, 'success');
  };

  const handleLoadSavedPaper = (paper: CustomPaperRecord) => {
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const list = paper.question_ids
      .map((id) => qMap.get(id))
      .filter((q): q is QuestionRecord => Boolean(q));
    setGenerated(list);
    setPaperTitle(paper.title);
    setExamRunning(false);
    setExamSubmitted(false);
    showToast(`已载入历史自组卷《${paper.title}》`);
  };

  const handleDeleteSavedPaper = async (id: string) => {
    const ts = nowIso();
    await db.custom_papers.update(id, { deleted_at: ts, updated_at: ts });
    showToast('已删除该历史自组卷');
  };

  const handleExportPdf = (mode: 'pure' | 'solution', asHtml = false) => {
    if (generated.length === 0) return;
    const chSet = [...new Set(generated.map((q) => q.chapter_no))].sort((a, b) =>
      compareChapterNo(a, b, coursePrefs.chapter_order),
    );
    const totalMin = generated.reduce((acc, q) => acc + (q.estimated_minutes || 5), 0);
    const opts = {
      course,
      paperId: 'CUSTOM',
      title: paperTitle.trim() || `${course?.short_name || ''}自由组卷（${generated.length}题）`,
      chaptersCovered: chSet.map((c) => `第${c}章`).join('、'),
      targetMinutes: Math.max(15, Math.min(180, totalMin)),
      notes: '自由组卷专项练习 · 离线矢量排版',
      mode,
      blindHideMeta: false,
      items: generated.map((q) => ({ question: q, sectionTag: 'main' as const })),
    };
    if (asHtml) {
      downloadStandaloneHtmlPaper(opts);
      showToast('已下载独立离线 HTML 试卷', 'success');
    } else {
      openOfflinePrintPaper(opts);
    }
  };

  // 交卷客观题得分统计
  const objectiveStats = useMemo(() => {
    const objQs = generated.filter((q) => Array.isArray(q.options) && q.options.length > 0);
    let correct = 0;
    for (const q of objQs) {
      const picked = examAnswers[q.id];
      const expected = q.answer.trim().charAt(0).toUpperCase();
      if (picked && picked === expected) correct++;
    }
    return { total: objQs.length, correct };
  }, [generated, examAnswers]);

  if (!activeCourseId) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        请先导入课程包或载入演示包。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* 组卷条件面板 */}
      <section className="no-print space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">自由组卷 & 模拟考场</h2>
          </div>
          {basketIds.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadBasket}
                className="rounded-xl border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100"
              >
                🧺 导入试题篮 ({basketIds.length} 题)
              </button>
              <button
                type="button"
                onClick={() => clearCourse(activeCourseId)}
                className="text-xs text-slate-500 hover:text-rose-600"
              >
                清空篮子
              </button>
            </div>
          )}
        </div>

        {/* 1. 章节多选 */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-600">
            <span>
              选择章节（{activeAllowedSet ? '不选默认覆盖全部已学章节' : '不选默认全书覆盖'}）：
            </span>
            {savedAllowedSet && (
              <button
                type="button"
                onClick={() => {
                  setIgnoreGate((v) => !v);
                  setSelectedChapters([]);
                }}
                className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                {ignoreGate
                  ? '已临时放开未学章节（点击恢复门控）'
                  : `已学门控生效（${savedAllowedSet.size}/${chapters.length} 章）· 临时忽略`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {orderedChapters.map((ch) => {
              const isLocked = Boolean(activeAllowedSet && !activeAllowedSet.has(ch.chapter_no));
              const active = !isLocked && selectedChapters.includes(ch.chapter_no);
              return (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => {
                    if (isLocked) {
                      showToast(
                        '该章尚未勾选为已学（受进度门控过滤），可在总览页勾选或点击右上角临时忽略',
                        'info',
                      );
                      return;
                    }
                    toggleItem(selectedChapters, ch.chapter_no, setSelectedChapters);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    isLocked
                      ? 'cursor-not-allowed border-dashed border-slate-200 bg-slate-50/60 text-slate-400'
                      : active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  第{ch.chapter_no}章 · {ch.title}
                  {isLocked && <span className="ml-1 text-[10px] text-slate-400">(未学)</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 难度与题型 */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-semibold text-slate-600">难度档位（可多选）：</div>
            <div className="flex flex-wrap gap-1.5">
              {DIFF_OPTIONS.map((d) => {
                const active = selectedDifficulties.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleItem(selectedDifficulties, d.id, setSelectedDifficulties)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-semibold text-slate-600">题型筛选（可多选）：</div>
            <div className="flex flex-wrap gap-1.5">
              {TYPE_OPTIONS.map((t) => {
                const active = selectedTypes.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleItem(selectedTypes, t.id, setSelectedTypes)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 3. 来源、范围、题量与卷名 */}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <select
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-medium"
          >
            <option value="all">抽题范围：全部题目</option>
            <option value="unattempted">仅抽未做新题</option>
            <option value="mistake">仅抽历史错题</option>
            <option value="favorite">仅抽 ⭐ 收藏好题</option>
          </select>

          <select
            value={examType}
            onChange={(e) => setExamType(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-medium"
          >
            <option value="all">期中 + 期末</option>
            <option value="final">仅期末真题</option>
            <option value="midterm">仅期中真题</option>
          </select>

          <select
            value={minFreq}
            onChange={(e) => setMinFreq(Number(e.target.value))}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-medium"
          >
            <option value={0}>不限考频</option>
            <option value={3}>★★★ 以上常考</option>
            <option value={4}>★★★★ 以上高频</option>
          </select>

          <label className="flex items-center gap-1.5 font-medium text-slate-700">
            题量
            <input
              type="number"
              min={1}
              max={60}
              value={count}
              onChange={(e) => setCount(Number(e.target.value) || 12)}
              className="w-16 rounded-xl border border-slate-200 px-2 py-1.5 text-center"
            />
          </label>

          <input
            type="text"
            value={paperTitle}
            onChange={(e) => setPaperTitle(e.target.value)}
            placeholder="自定义试卷标题（可选）"
            className="min-w-44 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 focus:border-blue-500 focus:bg-white focus:outline-none"
          />

          <button
            type="button"
            onClick={handleGenerate}
            disabled={!questions.length}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
          >
            <Shuffle className="h-3.5 w-3.5" />
            智能均衡组卷
          </button>
        </div>
      </section>

      {/* 已生成试卷操作栏 + 模拟考场计时器 */}
      {generated.length > 0 && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-blue-900">当前试卷共 {generated.length} 题</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 font-mono font-bold text-slate-800 shadow-2xs">
              <Clock className="h-3.5 w-3.5 text-blue-600" />
              {formatTimer(elapsedSec)}
            </span>
            {!examRunning ? (
              <button
                type="button"
                onClick={() => {
                  setExamRunning(true);
                  setExamSubmitted(false);
                  setElapsedSec(0);
                  setExamAnswers({});
                  showToast('模拟考场闭卷计时已开始！答案与考点已锁定');
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
              >
                <Play className="h-3.5 w-3.5" />
                开启闭卷模拟计时
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setExamRunning(false);
                  setExamSubmitted(true);
                  showToast(`模拟交卷完成，用时 ${formatTimer(elapsedSec)}`, 'success');
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5" />
                结束并交卷对答案
              </button>
            )}
            {examSubmitted && objectiveStats.total > 0 && (
              <span className="rounded-lg bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                客观题命中：{objectiveStats.correct} / {objectiveStats.total}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSavePaper}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Save className="h-3.5 w-3.5" />
              保存试卷
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure')}
              className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-white px-3 py-1.5 font-semibold text-blue-700 hover:bg-blue-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              纯净手写 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('solution')}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 font-semibold text-emerald-700 hover:bg-emerald-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              含解析 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure', true)}
              title="下载独立离线 HTML 卷（不依赖弹窗）"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-600 hover:bg-slate-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              HTML
            </button>
          </div>
        </div>
      )}

      {/* 历史自组卷列表 */}
      {savedPapers.length > 0 && (
        <section className="no-print rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="mb-2.5 text-xs font-bold text-slate-700">
            历史保存的自组卷（{savedPapers.length} 份）
          </div>
          <div className="flex flex-wrap gap-2">
            {savedPapers.map((p) => (
              <div
                key={p.id}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => handleLoadSavedPaper(p)}
                  className="font-semibold text-slate-800 hover:text-blue-700"
                >
                  {p.title} ({p.question_ids.length}题)
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSavedPaper(p.id)}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 试卷题目区 */}
      <div className="space-y-4">
        {generated.map((q, idx) => (
          <QuestionCard
            key={q.id}
            question={q}
            indexNo={idx + 1}
            latestAttempt={latestMap.get(q.id)}
            isFavorite={favSet.has(q.id)}
            inBasket={basketSet.has(q.id)}
            examLocked={examRunning}
            defaultShowSolution={examSubmitted}
            onExamPickOption={(letter) => setExamAnswers((prev) => ({ ...prev, [q.id]: letter }))}
            onRecordResult={(res) => handleRecordResult(q.id, res, null)}
            onToggleFavorite={() => handleToggleFavorite(q.id)}
            onToggleBasket={() => handleToggleBasket(q.id)}
            onFindSimilar={() => openSimilar(q)}
          />
        ))}
      </div>

      {modals}
    </div>
  );
}

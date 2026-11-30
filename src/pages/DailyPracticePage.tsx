import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookMarked,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  EyeOff,
  FileDown,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { computeWeekendRefresh } from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import { RichText } from '@/components/math/RichText';
import { SubmissionGraderPanel } from '@/components/submissions/SubmissionGraderPanel';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { downloadStandaloneHtmlPaper, openOfflinePrintPaper } from '@/services/pdf-exporter';
import { db, nowIso, updatePlanStatus } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { PlanStatus, QuestionRecord, SectionTag } from '@/types';

const STATUS_META: Record<PlanStatus, { label: string; cls: string }> = {
  todo: { label: '待练习', cls: 'bg-slate-100 text-slate-600' },
  submitted: { label: '已交PDF', cls: 'bg-blue-100 text-blue-700' },
  graded: { label: '已批改入库', cls: 'bg-emerald-100 text-emerald-700' },
};

const SECTION_BANNER: Record<SectionTag, string> = {
  mistake_redo: '一、本周错题重做（精准排雷）',
  variant: '二、薄弱知识点同型补强',
  blind_mix: '三、混合盲测区（默认隐藏章节考点，模拟考场）',
  main: '精选真题练习',
  mock: '模拟套卷试题',
};

export function DailyPracticePage() {
  const { activeCourseId, selectedPlanId, setSelectedPlanId, showToast } = useAppStore();

  const course = useLiveQuery(
    () => (activeCourseId ? db.courses.get(activeCourseId) : undefined),
    [activeCourseId],
  );
  const plans = useLiveQuery(
    async () => {
      if (!activeCourseId) return [];
      const rows = await db.study_plans.where('course_id').equals(activeCourseId).toArray();
      const slotRank: Record<string, number> = { D1: 1, D2: 2, D3: 3, D4: 4, WE: 5, MOCK: 6 };
      return rows.sort((a, b) =>
        a.week_no !== b.week_no
          ? a.week_no - b.week_no
          : (slotRank[a.day_slot] ?? 9) - (slotRank[b.day_slot] ?? 9),
      );
    },
    [activeCourseId],
    [],
  );
  const allProgress = useLiveQuery(
    () => (activeCourseId ? db.plan_progress.where('course_id').equals(activeCourseId).toArray() : []),
    [activeCourseId],
    [],
  );

  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [blindHideMeta, setBlindHideMeta] = useState(true);
  const [guideExpanded, setGuideExpanded] = useState(true);

  const weekNumbers = useMemo(
    () => [...new Set(plans.map((p) => p.week_no))].sort((a, b) => a - b),
    [plans],
  );

  // 确保选中有效计划与对应周次
  useEffect(() => {
    if (plans.length === 0) return;
    const found = plans.find((p) => p.id === selectedPlanId);
    if (found) {
      setSelectedWeek(found.week_no);
    } else {
      setSelectedPlanId(plans[0].id);
      setSelectedWeek(plans[0].week_no);
    }
  }, [plans, selectedPlanId, setSelectedPlanId]);

  const currentWeek = selectedWeek ?? weekNumbers[0] ?? 1;
  const weekPlans = useMemo(
    () => plans.filter((p) => p.week_no === currentWeek),
    [plans, currentWeek],
  );
  const activePlan = plans.find((p) => p.id === selectedPlanId) ?? weekPlans[0] ?? plans[0] ?? null;

  const progressMap = useMemo(
    () => new Map(allProgress.map((p) => [p.plan_id, p])),
    [allProgress],
  );
  const progress = activePlan ? progressMap.get(activePlan.id) : undefined;

  const dailyGuide = useLiveQuery(
    () => (activePlan ? db.daily_guides.get(activePlan.id) : undefined),
    [activePlan?.id],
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
    basketSet,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    modals,
  } = useQuestionActions({ course, questions, attemptsDesc, favoriteIds: favSet });

  if (!activeCourseId || !activePlan) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        当前课程暂无预设分周计划。你可以先在「课程包 &amp; 设置」导入课程包，或去「分类真题库」自由刷题。
      </div>
    );
  }

  const qMap = new Map(questions.map((q) => [q.id, q]));
  const effectiveItems = progress?.dynamic_items ?? activePlan.items;
  const effectiveNotes = progress?.dynamic_notes ?? activePlan.notes;
  const planStatus: PlanStatus = progress?.status ?? 'todo';
  const guideUnlocked = Boolean(progress?.guide_unlocked);

  const resolvedList = effectiveItems
    .map((it) => {
      const q = qMap.get(it.question_id);
      return q ? { question: q, sectionTag: it.section_tag } : null;
    })
    .filter((x): x is { question: QuestionRecord; sectionTag: SectionTag } => Boolean(x));

  const hasMultiSections = new Set(resolvedList.map((r) => r.sectionTag)).size > 1;

  const handleRefreshWeekend = async () => {
    if (activePlan.plan_type !== 'weekend_review') return;
    const weekdayPlanIds = new Set(
      plans
        .filter((p) => p.week_no === activePlan.week_no && p.plan_type === 'weekday_drill')
        .map((p) => p.id),
    );
    const refreshed = computeWeekendRefresh({
      weekendPlan: activePlan,
      weekdayPlanIds,
      allQuestions: questions,
      attemptsDesc,
    });
    await db.plan_progress.put({
      plan_id: activePlan.id,
      course_id: activeCourseId,
      status: planStatus,
      dynamic_items: refreshed.items,
      dynamic_notes: refreshed.notes,
      guide_unlocked: progress?.guide_unlocked,
      updated_at: nowIso(),
    });
    showToast(
      `周末卷已刷新：错题重做 ${refreshed.mistakeRedoCount} 题 + 补强 ${refreshed.variantCount} 题 + 盲测 ${refreshed.blindMixCount} 题`,
      'success',
    );
  };

  const handleUnlockGuide = async () => {
    await db.plan_progress.put({
      plan_id: activePlan.id,
      course_id: activeCourseId,
      status: planStatus,
      dynamic_items: progress?.dynamic_items,
      dynamic_notes: progress?.dynamic_notes,
      guide_unlocked: true,
      updated_at: nowIso(),
    });
    setGuideExpanded(false);
    showToast('已完成刷前精讲打卡，开始刷题！', 'success');
  };

  const handleExportPdf = (mode: 'pure' | 'solution', asHtml = false) => {
    const opts = {
      course,
      paperId: activePlan.id,
      title: activePlan.title,
      chaptersCovered: activePlan.chapters_covered,
      targetMinutes: activePlan.target_minutes,
      notes: effectiveNotes,
      mode,
      blindHideMeta,
      items: resolvedList,
    };
    if (asHtml) {
      downloadStandaloneHtmlPaper(opts);
      showToast('已下载独立离线 HTML 练习卷', 'success');
    } else {
      openOfflinePrintPaper(opts);
    }
  };

  let lastRenderedSec: SectionTag | null = null;

  return (
    <div className="space-y-5">
      {/* 按周分组切换 + 当周任务列表 */}
      <div className="no-print space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
        {weekNumbers.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-2.5">
            <span className="mr-1 text-xs font-semibold text-slate-500">选择周次：</span>
            {weekNumbers.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => {
                  setSelectedWeek(w);
                  const firstOfWeek = plans.find((p) => p.week_no === w);
                  if (firstOfWeek) setSelectedPlanId(firstOfWeek.id);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  currentWeek === w
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                第 {w} 周
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {weekPlans.map((p) => {
            const active = p.id === activePlan.id;
            const st = progressMap.get(p.id)?.status ?? 'todo';
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPlanId(p.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                }`}
              >
                {st === 'graded' && <span>✓</span>}
                <span>{p.day_label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 练习头部说明与导出栏 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-blue-700">{activePlan.id}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_META[planStatus].cls}`}>
                {STATUS_META[planStatus].label}
              </span>
              <span className="text-xs text-slate-500">
                {activePlan.chapters_covered} · {resolvedList.length} 题 · 建议 {activePlan.target_minutes} 分钟
              </span>
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-slate-900">{activePlan.title}</h2>
            {effectiveNotes && (
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{effectiveNotes}</p>
            )}
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            {activePlan.plan_type === 'weekend_review' && (
              <button
                type="button"
                onClick={handleRefreshWeekend}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                智能刷新周末卷
              </button>
            )}
            <button
              type="button"
              onClick={() => setBlindHideMeta((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                blindHideMeta
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              {blindHideMeta ? '盲测隐藏考点：开' : '盲测隐藏考点：关'}
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50"
            >
              <Printer className="h-3.5 w-3.5" />
              纯净手写 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('solution')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
            >
              <Printer className="h-3.5 w-3.5" />
              含解析 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure', true)}
              title="下载离线单文件 HTML 练习卷"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              HTML
            </button>
            <select
              value={planStatus}
              onChange={(e) =>
                updatePlanStatus(activePlan.id, activeCourseId, e.target.value as PlanStatus)
              }
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="todo">状态：待练习</option>
              <option value="submitted">状态：已交PDF</option>
              <option value="graded">状态：已批改入库</option>
            </select>
          </div>
        </div>
      </div>

      {/* GoodNotes 手写 PDF 上传交卷 & Gemini 逐题批改 */}
      {course && (
        <SubmissionGraderPanel
          course={course}
          plan={activePlan}
          questions={resolvedList.map((r) => r.question)}
        />
      )}

      {/* 泛化的「先看再刷」前置知识点讲义（支持折叠与打卡） */}
      {dailyGuide && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-indigo-900">
              <BookMarked className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold">
                先看再刷 · {dailyGuide.title}（约 {dailyGuide.read_minutes} 分钟）
              </h3>
              {guideUnlocked && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  ✓ 已读完打卡
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setGuideExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700"
            >
              {guideExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> 收起讲义
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> 展开讲义
                </>
              )}
            </button>
          </div>

          {guideExpanded && (
            <div className="mt-3 space-y-3">
              {dailyGuide.sections.map((sec, idx) => (
                <div key={idx} className="rounded-xl bg-white/90 p-3.5 text-sm shadow-2xs">
                  {(sec.heading || sec.title) && (
                    <div className="mb-1 font-semibold text-slate-900">
                      <RichText text={sec.heading || sec.title || ''} />
                    </div>
                  )}
                  {(sec.body || sec.content) && (
                    <RichText text={sec.body || sec.content || ''} className="text-slate-700" />
                  )}
                </div>
              ))}
              {dailyGuide.checklist.length > 0 && (
                <div className="rounded-xl border border-indigo-200/80 bg-white p-3.5 text-xs">
                  <div className="mb-1.5 font-bold text-indigo-900">刷前速记口诀核对：</div>
                  <ul className="space-y-1 text-slate-700">
                    {dailyGuide.checklist.map((item, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-indigo-600">•</span>
                        <RichText text={item} />
                      </li>
                    ))}
                  </ul>
                  {!guideUnlocked && (
                    <button
                      type="button"
                      onClick={handleUnlockGuide}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      我已看完讲义，收起并开始刷题
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 题目列表 */}
      <div className="space-y-4">
        {resolvedList.map(({ question: q, sectionTag }, idx) => {
          const showBanner = hasMultiSections && sectionTag !== lastRenderedSec;
          lastRenderedSec = sectionTag;
          const isBlind = sectionTag === 'blind_mix' && blindHideMeta;

          return (
            <div key={`${activePlan.id}-${q.id}`} className="space-y-3">
              {showBanner && (
                <div className="rounded-xl border-l-4 border-blue-600 bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-800">
                  {SECTION_BANNER[sectionTag] || sectionTag}
                </div>
              )}
              <QuestionCard
                question={q}
                indexNo={idx + 1}
                latestAttempt={latestMap.get(q.id)}
                isFavorite={favSet.has(q.id)}
                inBasket={basketSet.has(q.id)}
                hideMeta={isBlind}
                onRecordResult={(res) => handleRecordResult(q.id, res, activePlan.id)}
                onToggleFavorite={() => handleToggleFavorite(q.id)}
                onToggleBasket={() => handleToggleBasket(q.id)}
                onFindSimilar={() => openSimilar(q)}
              />
            </div>
          );
        })}
      </div>

      {modals}
    </div>
  );
}

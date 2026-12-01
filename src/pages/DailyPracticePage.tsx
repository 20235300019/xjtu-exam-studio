import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BatteryCharging,
  BookMarked,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  EyeOff,
  FileDown,
  Forward,
  Layers,
  Printer,
  RefreshCw,
} from 'lucide-react';
import {
  buildNextWeekSpreadUpdates,
  buildWeekendMergedList,
  computeCoursePressureStats,
  computeWeekendRefresh,
  estimateItemsMinutes,
  filterItemsByEnergyTier,
  mergeWeekdayWithDeferred,
  resolveTargetWeekendPlanId,
  type EnergyTier,
  type ScheduledQuestionEntry,
} from '@/core';
import { QuestionCard } from '@/components/question/QuestionCard';
import { RichText } from '@/components/math/RichText';
import { SubmissionGraderPanel } from '@/components/submissions/SubmissionGraderPanel';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { downloadStandaloneHtmlPaper, openOfflinePrintPaper } from '@/services/pdf-exporter';
import {
  db,
  deferRemainingPlanTasks,
  loadScheduleProfile,
  nowIso,
  reassignDeferredTasks,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { PlanStatus, SectionTag } from '@/types';

const HERO_STATUS_META: Record<PlanStatus, { label: string; cls: string }> = {
  todo: { label: '待练习', cls: 'bg-white/15 text-white/90' },
  submitted: { label: '已交PDF', cls: 'bg-sky-400/20 text-sky-100 ring-1 ring-sky-300/30' },
  graded: { label: '已批改入库', cls: 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-300/30' },
};

function getHeroGradientByCourse(courseId: string, shortName = ''): string {
  const key = `${courseId} ${shortName}`.toLowerCase();
  if (key.includes('calc') || key.includes('高数')) {
    return 'from-slate-900 via-[#172554] to-[#1e1b4b]';
  }
  if (key.includes('chem') || key.includes('大化') || key.includes('化学')) {
    return 'from-slate-900 via-[#134e4a] to-[#064e3b]';
  }
  if (key.includes('linalg') || key.includes('线代')) {
    return 'from-slate-900 via-[#312e81] to-[#3b0764]';
  }
  if (key.includes('cs') || key.includes('机') || key.includes('c语言')) {
    return 'from-slate-900 via-[#164e63] to-[#0c4a6e]';
  }
  return 'from-slate-900 via-slate-800 to-indigo-950';
}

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
  const [energyTier, setEnergyTier] = useState<EnergyTier>('standard');
  const [showExamPoolDrawer, setShowExamPoolDrawer] = useState(false);

  const courseDeferredTasks = useLiveQuery(
    async () =>
      activeCourseId
        ? (await db.deferred_tasks.where('course_id').equals(activeCourseId).toArray()).filter(
            (d) => !d.deleted_at,
          )
        : [],
    [activeCourseId],
    [],
  );
  const scheduleProfile = useLiveQuery(() => loadScheduleProfile(), [], null);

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
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        当前课程暂无预设分周计划。你可以先在「课程包 &amp; 设置」导入课程包，或去「分类真题库」自由刷题。
      </div>
    );
  }

  const qMap = new Map(questions.map((q) => [q.id, q]));
  const effectiveItems = progress?.dynamic_items ?? activePlan.items;
  const effectiveNotes = progress?.dynamic_notes ?? activePlan.notes;
  const planStatus: PlanStatus = progress?.status ?? 'todo';
  const guideUnlocked = Boolean(progress?.guide_unlocked);

  // 本天发出的有效顺延记录（用于显示「已结单（顺延 X 题）」）
  const deferredFromHere = courseDeferredTasks.filter((d) => d.from_day === activePlan.id);
  const isDeferredClosed = deferredFromHere.length > 0 && planStatus !== 'graded';

  // 根据计划类型聚合当日题单（周末卷自动合并「本周错题/卡顿题」+「本周顺延未做题」）
  const baseResolvedList: ScheduledQuestionEntry[] =
    activePlan.plan_type === 'weekend_review'
      ? buildWeekendMergedList({
          weekendPlan: activePlan,
          coursePlans: plans,
          baseItems: effectiveItems,
          allQuestions: questions,
          attemptsDesc,
          deferredTasks: courseDeferredTasks,
        })
      : mergeWeekdayWithDeferred({
          activePlan,
          baseItems: effectiveItems,
          allQuestions: questions,
          deferredTasks: courseDeferredTasks,
        });

  // 电量档位即时过滤（保底档：高频 4~5 星或基础题）
  const visibleList = filterItemsByEnergyTier(baseResolvedList, energyTier);
  const minimumCount = filterItemsByEnergyTier(baseResolvedList, 'minimum').length;
  const estimatedMinutes = estimateItemsMinutes(
    visibleList,
    activePlan.target_minutes,
    energyTier === 'standard' && visibleList.length === activePlan.items.length,
  );

  // 周末顺延池中尚未作答的题目，以及已移入考前总复习池（EXAM_POOL）的未做题目
  const weekendDeferredEntries = baseResolvedList.filter((r) => r.originBucket === 'deferred_in');
  const weekendDeferredPendingIds = weekendDeferredEntries
    .filter((r) => !latestMap.has(r.question.id))
    .map((r) => r.question.id);

  const examPoolEntries: ScheduledQuestionEntry[] = courseDeferredTasks
    .filter((d) => d.target_day === 'EXAM_POOL' && !latestMap.has(d.question_id))
    .map((d) => {
      const q = qMap.get(d.question_id);
      return q
        ? {
            question: q,
            sectionTag: 'main' as const,
            isDeferred: true,
            deferredFromDay: d.from_day,
            extraNote: `总池 · 原自 ${d.from_day}`,
          }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const pressure = computeCoursePressureStats({
    course,
    questions,
    plans,
    latestMap,
    deferredTasks: courseDeferredTasks,
    scheduleProfile,
    currentWeekHint: currentWeek,
  });

  // 用于列表区段横幅识别（兼顾周末顺延区与普通区段）
  const getBannerKey = (entry: ScheduledQuestionEntry): string => {
    if (activePlan.plan_type === 'weekend_review') {
      if (entry.originBucket === 'deferred_in') return 'weekend_deferred';
      if (entry.originBucket === 'week_mistake') return 'mistake_redo';
    } else if (entry.originBucket === 'deferred_in') {
      return 'weekday_deferred';
    }
    return entry.sectionTag;
  };

  const getBannerLabel = (key: string): string => {
    if (key === 'weekend_deferred') return '二、本周顺延过来的未做题（周末缓冲池）';
    if (key === 'weekday_deferred') return '顺延分摊补做题（来自前期任务）';
    return SECTION_BANNER[key as SectionTag] || key;
  };

  const hasMultiSections =
    new Set(visibleList.map((r) => getBannerKey(r))).size > 1 ||
    (activePlan.plan_type === 'weekend_review' && visibleList.length > 0);

  const handleDeferRemaining = async () => {
    const remainingIds = baseResolvedList
      .filter((r) => !latestMap.has(r.question.id))
      .map((r) => r.question.id);

    if (remainingIds.length === 0) {
      showToast('今日题目已全部作答，无需顺延 🎉', 'success');
      return;
    }

    const targetDay = resolveTargetWeekendPlanId(activePlan, plans);
    const savedCount = await deferRemainingPlanTasks({
      courseId: activeCourseId,
      fromDay: activePlan.id,
      targetDay,
      questionIds: remainingIds,
    });
    const targetPlan = plans.find((p) => p.id === targetDay);
    showToast(
      targetPlan
        ? `已结单！剩余 ${savedCount} 题已顺延至「${targetPlan.day_label}」缓冲池`
        : `已结单！剩余 ${savedCount} 题已转入考前总复习池`,
      'success',
    );
  };

  const handleMoveDeferredToExamPool = async () => {
    if (weekendDeferredPendingIds.length === 0) {
      showToast('当前缓冲池内的顺延题均已作答，无需转移', 'info');
      return;
    }
    const moved = await reassignDeferredTasks(
      weekendDeferredPendingIds.map((qid) => ({ questionId: qid, targetDay: 'EXAM_POOL' })),
    );
    showToast(`已将 ${moved} 道未做顺延题移入「考前总复习池」`, 'success');
  };

  const handleSpreadDeferredToNextWeek = async () => {
    if (weekendDeferredPendingIds.length === 0) {
      showToast('当前缓冲池内的顺延题均已作答，无需分摊', 'info');
      return;
    }
    const spread = buildNextWeekSpreadUpdates({
      currentPlan: activePlan,
      coursePlans: plans,
      questionIds: weekendDeferredPendingIds,
    });
    if (!spread) {
      showToast('后面已无下周平日计划，可点击「移入考前总复习池」兜底', 'info');
      return;
    }
    const moved = await reassignDeferredTasks(spread.updates);
    showToast(
      `已将 ${moved} 题均匀分摊至第 ${spread.nextWeekNo} 周（${spread.targetLabels.join('、')}）`,
      'success',
    );
  };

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
    if (visibleList.length === 0) {
      showToast('当前档位筛选结果为空，请先切回「标准档」再导出', 'error');
      return;
    }
    const tierNote =
      energyTier === 'minimum'
        ? `【保底档核心筛选：共 ${visibleList.length}/${baseResolvedList.length} 题，约 ${estimatedMinutes} 分钟】`
        : '';
    const opts = {
      course,
      paperId: activePlan.id,
      title: activePlan.title,
      chaptersCovered: activePlan.chapters_covered,
      targetMinutes: estimatedMinutes,
      notes: [tierNote, effectiveNotes].filter(Boolean).join(' '),
      mode,
      blindHideMeta,
      items: visibleList.map((r) => ({
        question: r.question,
        sectionTag: r.sectionTag,
        extraNote: r.extraNote,
      })),
    };
    if (asHtml) {
      downloadStandaloneHtmlPaper(opts);
      showToast('已下载独立离线 HTML 练习卷', 'success');
    } else {
      openOfflinePrintPaper(opts);
    }
  };

  let lastRenderedBannerKey: string | null = null;
  const heroGradient = getHeroGradientByCourse(activeCourseId, course?.short_name);

  return (
    <div className="space-y-5">
      {/* 按周分组切换 + 动态剩余压力提示 + 当周任务列表 */}
      <div className="no-print space-y-3 rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50/80 px-3 py-1 font-medium text-blue-700">
            距考试剩 <strong>{pressure.daysRemaining}</strong> 天 · 本科剩余未做{' '}
            <strong>{pressure.unattemptedCount}</strong> 题（当前日均{' '}
            <strong>{pressure.dailyAverage}</strong> 题
            {pressure.deferredPendingCount > 0 ? ` · 含顺延待补 ${pressure.deferredPendingCount} 题` : ''}）
          </span>
          {examPoolEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowExamPoolDrawer((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              <Layers className="h-3 w-3" />
              考前总复习池 ({examPoolEntries.length} 题)
            </button>
          )}
        </div>

        {weekNumbers.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pb-1">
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
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  currentWeek === w
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/80'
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
            const deferredCnt = courseDeferredTasks.filter((d) => d.from_day === p.id).length;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPlanId(p.id)}
                className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                    : 'bg-[#F4F6F8] text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {st === 'graded' && <span>✓</span>}
                <span>{p.day_label}</span>
                {deferredCnt > 0 && st !== 'graded' && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    顺延{deferredCnt}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 可折叠的考前总复习池抽屉（收纳从周末移入的兜底题目） */}
      {showExamPoolDrawer && examPoolEntries.length > 0 && (
        <section className="no-print space-y-3 rounded-3xl bg-gradient-to-br from-indigo-50/80 to-blue-50/40 p-5 shadow-[0_2px_14px_rgba(79,70,229,0.06)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-indigo-900">
              🎯 考前总复习池（已归集 {examPoolEntries.length} 道未做顺延题，考前集中攻克）
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  openOfflinePrintPaper({
                    course,
                    paperId: `${activeCourseId.toUpperCase()}-EXAM-POOL`,
                    title: `${course?.short_name || ''} 考前总复习池顺延补做卷`,
                    chaptersCovered: '跨周顺延未做题汇总',
                    notes: '汇集各周移入考前总复习池的未做题目，建议考前冲刺阶段集中清零。',
                    mode: 'pure',
                    blindHideMeta: false,
                    items: examPoolEntries.map((e) => ({
                      question: e.question,
                      sectionTag: e.sectionTag,
                      extraNote: e.extraNote,
                    })),
                  })
                }
                className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-2xs hover:bg-indigo-50"
              >
                <Printer className="h-3 w-3" /> 导出复习池 PDF
              </button>
              <button
                type="button"
                onClick={() => setShowExamPoolDrawer(false)}
                className="text-xs font-semibold text-indigo-700 hover:underline"
              >
                收起
              </button>
            </div>
          </div>
          <div className="space-y-3">
            {examPoolEntries.map(({ question: q }, idx) => (
              <QuestionCard
                key={`pool-${q.id}`}
                question={q}
                indexNo={idx + 1}
                latestAttempt={latestMap.get(q.id)}
                isFavorite={favSet.has(q.id)}
                inBasket={basketSet.has(q.id)}
                onRecordResult={(res) => handleRecordResult(q.id, res, 'EXAM_POOL')}
                onToggleFavorite={() => handleToggleFavorite(q.id)}
                onToggleBasket={() => handleToggleBasket(q.id)}
                onFindSimilar={() => openSimilar(q)}
              />
            ))}
          </div>
        </section>
      )}

      {/* 每日章节头图化 Hero 卡片（学科低饱和深色微渐变 + 电量档位 + 一键顺延/导出） */}
      <div
        className={`rounded-3xl bg-gradient-to-br ${heroGradient} p-6 text-white shadow-[0_12px_32px_rgba(15,23,42,0.18)] sm:p-7`}
      >
        {/* 电量档位切换条 */}
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/85">
              <BatteryCharging className="h-4 w-4 text-emerald-300" />
              电量档位
            </span>
            <div className="inline-flex rounded-full bg-white/10 p-1 backdrop-blur-sm">
              <button
                type="button"
                onClick={() => setEnergyTier('standard')}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  energyTier === 'standard'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                标准档（全量 {baseResolvedList.length} 题）
              </button>
              <button
                type="button"
                onClick={() => setEnergyTier('minimum')}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  energyTier === 'minimum'
                    ? 'bg-emerald-400 text-slate-950 shadow-xs'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                保底档（核心 {minimumCount} 题）
              </button>
            </div>
          </div>

          <span className="text-xs font-medium text-white/80">
            {energyTier === 'minimum'
              ? `共 ${visibleList.length}/${baseResolvedList.length} 题 · 约 ${estimatedMinutes} 分钟 · 覆盖本章核心拿分点`
              : `全量 ${visibleList.length} 题 · 预计 ${estimatedMinutes} 分钟`}
          </span>
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-white">
                {activePlan.id}
              </span>
              {isDeferredClosed ? (
                <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/35">
                  已结单（顺延 {deferredFromHere.length} 题）
                </span>
              ) : (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${HERO_STATUS_META[planStatus].cls}`}
                >
                  {HERO_STATUS_META[planStatus].label}
                </span>
              )}
              <span className="text-xs text-white/75">
                {activePlan.chapters_covered} · {visibleList.length} 题 · 约 {estimatedMinutes} 分钟
              </span>
            </div>
            <h2 className="mt-2.5 text-xl font-bold tracking-tight text-white sm:text-2xl">
              {activePlan.title}
            </h2>
            {effectiveNotes && (
              <p className="mt-2 max-w-3xl text-xs leading-relaxed text-white/80">
                {effectiveNotes}
              </p>
            )}
          </div>

          <div className="no-print flex flex-wrap items-center gap-2 pt-1">
            {activePlan.plan_type === 'weekday_drill' && (
              <button
                type="button"
                onClick={handleDeferRemaining}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-400/20 px-3.5 py-2 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/30 transition hover:bg-amber-400/30"
              >
                <Forward className="h-3.5 w-3.5" />
                今日到此为止，剩余顺延
              </button>
            )}
            {activePlan.plan_type === 'weekend_review' && (
              <button
                type="button"
                onClick={handleRefreshWeekend}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-400/20 px-3.5 py-2 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/30 transition hover:bg-amber-400/30"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                智能刷新周末卷
              </button>
            )}
            <button
              type="button"
              onClick={() => setBlindHideMeta((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold transition ${
                blindHideMeta
                  ? 'bg-white/20 text-white ring-1 ring-white/25'
                  : 'bg-white/10 text-white/75 hover:bg-white/15'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              {blindHideMeta ? '盲测隐藏考点：开' : '盲测隐藏考点：关'}
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure')}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-white px-4 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-blue-50"
            >
              <Printer className="h-3.5 w-3.5 text-blue-600" />
              纯净手写 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('solution')}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-400/20 px-3.5 py-2 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/30 transition hover:bg-emerald-400/30"
            >
              <Printer className="h-3.5 w-3.5" />
              含解析 PDF
            </button>
            <button
              type="button"
              onClick={() => handleExportPdf('pure', true)}
              title="下载离线单文件 HTML 练习卷"
              className="inline-flex items-center gap-1 rounded-2xl bg-white/10 px-3 py-2 text-xs font-medium text-white/85 transition hover:bg-white/20"
            >
              <FileDown className="h-3.5 w-3.5" />
              HTML
            </button>
            <select
              value={planStatus}
              onChange={(e) =>
                updatePlanStatus(activePlan.id, activeCourseId, e.target.value as PlanStatus)
              }
              className="rounded-2xl bg-white/15 px-3 py-2 text-xs font-semibold text-white ring-1 ring-white/20 focus:outline-none [&>option]:text-slate-900"
            >
              <option value="todo">状态：待练习</option>
              <option value="submitted">状态：已交PDF</option>
              <option value="graded">状态：已批改入库</option>
            </select>
          </div>
        </div>
      </div>

      {/* 周末查漏补缺：顺延缓冲池兜底调度栏 */}
      {activePlan.plan_type === 'weekend_review' && weekendDeferredEntries.length > 0 && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-amber-50/85 px-5 py-4 text-xs shadow-[0_2px_14px_rgba(245,158,11,0.07)]">
          <div className="text-amber-900">
            <span className="font-bold">📥 周中顺延缓冲池：</span>
            本周顺延过来 <strong>{weekendDeferredEntries.length}</strong> 题（其中{' '}
            <strong>{weekendDeferredPendingIds.length}</strong> 题尚未作答）。若周末做不完可随时转移：
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSpreadDeferredToNextWeek}
              disabled={weekendDeferredPendingIds.length === 0}
              className="inline-flex items-center gap-1 rounded-2xl bg-white px-3.5 py-2 font-semibold text-amber-800 shadow-2xs transition hover:bg-amber-100 disabled:opacity-50"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              分摊到下周
            </button>
            <button
              type="button"
              onClick={handleMoveDeferredToExamPool}
              disabled={weekendDeferredPendingIds.length === 0}
              className="inline-flex items-center gap-1 rounded-2xl bg-white px-3.5 py-2 font-semibold text-indigo-700 shadow-2xs transition hover:bg-indigo-50 disabled:opacity-50"
            >
              <Layers className="h-3.5 w-3.5" />
              移入考前总复习池
            </button>
          </div>
        </div>
      )}

      {/* GoodNotes 手写 PDF 上传交卷 & Gemini 逐题批改 */}
      {course && (
        <SubmissionGraderPanel
          course={course}
          plan={activePlan}
          questions={visibleList.map((r) => r.question)}
        />
      )}

      {/* 泛化的「先看再刷」前置知识点讲义（支持折叠与打卡） */}
      {dailyGuide && (
        <div className="rounded-3xl bg-indigo-50/75 p-6 shadow-[0_2px_14px_rgba(79,70,229,0.05)]">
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

      {/* 题目列表（随电量档位与周末合并/顺延缓冲池实时更新） */}
      {visibleList.length === 0 ? (
        <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          {energyTier === 'minimum' ? (
            <div className="space-y-3">
              <p>当前「保底档」未匹配到 4~5 星高频或基础题。</p>
              <button
                type="button"
                onClick={() => setEnergyTier('standard')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                切回标准档查看全部 {baseResolvedList.length} 题
              </button>
            </div>
          ) : (
            <p>本任务暂无题目。</p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {visibleList.map((entry, idx) => {
            const { question: q, sectionTag } = entry;
            const bannerKey = getBannerKey(entry);
            const showBanner = hasMultiSections && bannerKey !== lastRenderedBannerKey;
            lastRenderedBannerKey = bannerKey;
            const isBlind = sectionTag === 'blind_mix' && blindHideMeta;

            return (
              <div key={`${activePlan.id}-${q.id}`} className="space-y-3">
                {showBanner && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-l-4 border-blue-600 bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-800">
                    <span>{getBannerLabel(bannerKey)}</span>
                    {bannerKey === 'weekend_deferred' && (
                      <span className="font-medium text-amber-700">
                        共 {weekendDeferredEntries.length} 题（未做 {weekendDeferredPendingIds.length} 题）
                      </span>
                    )}
                  </div>
                )}
                {entry.isDeferred && entry.deferredFromDay && (
                  <div className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                    ↩ 顺延自 {entry.deferredFromDay}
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
      )}

      {modals}
    </div>
  );
}

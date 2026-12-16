import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookMarked,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  EyeOff,
  FileDown,
  Focus,
  Forward,
  Layers,
  MoreHorizontal,
  RefreshCw,
} from 'lucide-react';
import {
  applyCustomQuestionCount,
  buildNextWeekSpreadUpdates,
  buildWeekendMergedList,
  computeCoursePressureStats,
  computeWeekendRefresh,
  estimateItemsMinutes,
  filterItemsByEnergyTier,
  filterQuestionsByLearnedChapters,
  generateAutoStudyPlans,
  mergeWeekdayWithDeferred,
  resolveAllowedChapterSet,
  resolvePlanSelection,
  resolveTargetWeekendPlanId,
  selectExportQuestionsWithOriginalIndex,
  type EnergyTier,
  type ExportScope,
  type ScheduledQuestionEntry,
} from '@/core';
import { MascotSticker } from '@/components/mascot/MascotSticker';
import { getCourseMascot } from '@/components/mascot/mascot-config';
import { CustomExportSelectModal } from '@/components/print/CustomExportSelectModal';
import { QuestionCard } from '@/components/question/QuestionCard';
import { RichText } from '@/components/math/RichText';
import { SubmissionGraderPanel } from '@/components/submissions/SubmissionGraderPanel';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import {
  clearPendingAiAskDraft,
  loadPendingAiAskDraft,
  PENDING_AI_ASK_EVENT,
  type PendingAiAskDraft,
} from '@/services/gemini-collab';
import {
  openOfflinePrintPaper,
  shareOrDownloadHtmlPaper,
  type PrintablePaperOptions,
} from '@/services/pdf-exporter';
import {
  db,
  deferRemainingPlanTasks,
  getCourseStudyPrefs,
  loadScheduleProfile,
  loadV2Preferences,
  nowIso,
  reassignDeferredTasks,
  updateCourseStudyPrefs,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_V2_USER_PREFERENCES,
  type PlanStatus,
  type SectionTag,
} from '@/types';

const FocusDrillOverlay = lazy(() =>
  import('@/components/question/FocusDrillOverlay').then((m) => ({
    default: m.FocusDrillOverlay,
  })),
);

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
  const { activeCourseId, selectedPlanId, setSelectedPlanId, setActiveView, openAskAi, showToast } =
    useAppStore();
  const [pendingAiDraft, setPendingAiDraft] = useState<PendingAiAskDraft | null>(() =>
    loadPendingAiAskDraft(),
  );

  useEffect(() => {
    const syncDraft = () => setPendingAiDraft(loadPendingAiAskDraft());
    window.addEventListener(PENDING_AI_ASK_EVENT, syncDraft);
    window.addEventListener('storage', syncDraft);
    return () => {
      window.removeEventListener(PENDING_AI_ASK_EVENT, syncDraft);
      window.removeEventListener('storage', syncDraft);
    };
  }, []);

  const courseBundle = useLiveQuery(
    async () => {
      if (!activeCourseId) return null;
      const [course, chapters, questions, rawPlans] = await Promise.all([
        db.courses.get(activeCourseId),
        db.chapters.where('course_id').equals(activeCourseId).toArray(),
        db.questions.where('course_id').equals(activeCourseId).toArray(),
        db.study_plans.where('course_id').equals(activeCourseId).toArray(),
      ]);
      const slotRank: Record<string, number> = {
        D1: 1,
        D2: 2,
        D3: 3,
        D4: 4,
        D5: 5,
        D6: 6,
        WE: 7,
        MOCK: 8,
      };
      const dbPlans = rawPlans.sort((a, b) =>
        a.week_no !== b.week_no
          ? a.week_no - b.week_no
          : (slotRank[a.day_slot] ?? 9) - (slotRank[b.day_slot] ?? 9),
      );
      return {
        courseId: activeCourseId,
        course,
        chapters,
        questions,
        dbPlans,
      };
    },
    [activeCourseId],
  );
  const allProgress = useLiveQuery(
    () => (activeCourseId ? db.plan_progress.where('course_id').equals(activeCourseId).toArray() : []),
    [activeCourseId],
    [],
  );

  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [blindHideMeta, setBlindHideMeta] = useState(false);
  const [guideExpanded, setGuideExpanded] = useState(true);
  const [energyTier, setEnergyTier] = useState<EnergyTier>('standard');
  const [customCount, setCustomCount] = useState<number>(10);
  const [ignoreGate, setIgnoreGate] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'review' | 'unattempted'>('all');
  const [weekDrawerOpen, setWeekDrawerOpen] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScope>('handwrite_only');
  const [customExportIndexes, setCustomExportIndexes] = useState<number[]>([]);
  const [customExportModalOpen, setCustomExportModalOpen] = useState(false);
  const [dismissedCheerPlanId, setDismissedCheerPlanId] = useState<string | null>(null);
  const [showExamPoolDrawer, setShowExamPoolDrawer] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [heroMoreOpen, setHeroMoreOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const heroMoreRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!heroMoreOpen && !exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (heroMoreOpen && heroMoreRef.current && !heroMoreRef.current.contains(target)) {
        setHeroMoreOpen(false);
      }
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [heroMoreOpen, exportMenuOpen]);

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
  const scheduleProfile = useLiveQuery(() => loadScheduleProfile(), [], undefined);
  const isCourseDataReady =
    Boolean(activeCourseId) &&
    courseBundle !== undefined &&
    courseBundle !== null &&
    courseBundle.courseId === activeCourseId;
  const isScheduleReady = scheduleProfile !== undefined;
  const isPlanDataReady = isCourseDataReady && isScheduleReady;

  const course = isCourseDataReady ? courseBundle.course : undefined;
  const chapters = isCourseDataReady ? courseBundle.chapters : [];
  const questions = isCourseDataReady ? courseBundle.questions : [];
  const dbPlans = isCourseDataReady ? courseBundle.dbPlans : [];
  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );
  const coursePrefs = getCourseStudyPrefs(v2Preferences, activeCourseId);
  const savedAllowedSet = resolveAllowedChapterSet(coursePrefs);
  const effectiveAllowedSet = ignoreGate ? null : savedAllowedSet;

  useEffect(() => {
    setCustomCount(coursePrefs.custom_tier_count);
  }, [activeCourseId, coursePrefs.custom_tier_count]);

  useEffect(() => {
    setIgnoreGate(false);
  }, [activeCourseId, selectedPlanId]);

  const autoPlans = useMemo(() => {
    if (!isPlanDataReady || dbPlans.length > 0 || !course || questions.length === 0) return [];
    return generateAutoStudyPlans(course, chapters, questions, {
      chapterOrder: coursePrefs.chapter_order,
      startWeek: scheduleProfile?.start_week ?? 1,
    });
  }, [
    isPlanDataReady,
    dbPlans.length,
    course,
    chapters,
    questions,
    coursePrefs.chapter_order,
    scheduleProfile?.start_week,
  ]);

  const plans = dbPlans.length > 0 ? dbPlans : autoPlans;
  const isAutoGeneratedPlans = dbPlans.length === 0 && autoPlans.length > 0;

  const weekNumbers = useMemo(
    () => [...new Set(plans.map((p) => p.week_no))].sort((a, b) => a - b),
    [plans],
  );

  // 确保选中有效计划与对应周次（加载未就绪或跨课数据未对齐前严禁覆写 selectedPlanId）
  useEffect(() => {
    const resolution = resolvePlanSelection({
      isReady: isPlanDataReady,
      plans,
      selectedPlanId,
    });
    if (resolution.shouldUpdateSelection && resolution.nextSelectedPlanId) {
      setSelectedPlanId(resolution.nextSelectedPlanId);
    }
    if (resolution.nextSelectedWeek !== null) {
      setSelectedWeek(resolution.nextSelectedWeek);
    }
  }, [isPlanDataReady, plans, selectedPlanId, setSelectedPlanId]);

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

  // 切换任务时：周末查漏补缺默认开启盲测隐藏考点，周中练习默认展示考点与来源；同时重置快筛
  useEffect(() => {
    setBlindHideMeta(activePlan?.plan_type === 'weekend_review');
    setStatusFilter('all');
  }, [activePlan?.id, activePlan?.plan_type]);

  // 切换课程、任务、题量档位或动态题单时，重置自定义导出勾选集合并安全回落到仅填空与大题
  useEffect(() => {
    setCustomExportIndexes([]);
    setCustomExportModalOpen(false);
    setExportScope((prev) => (prev === 'custom' ? 'handwrite_only' : prev));
  }, [activeCourseId, activePlan?.id, energyTier, customCount, ignoreGate, progress?.dynamic_items]);

  const dailyGuide = useLiveQuery(
    () => (activePlan ? db.daily_guides.get(activePlan.id) : undefined),
    [activePlan?.id],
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
    hasOpenModal,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    modals,
  } = useQuestionActions({ course, questions, attemptsDesc, favoriteIds: favSet });

  if (activeCourseId && !isPlanDataReady) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-400 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        正在加载当前课程学习计划...
      </div>
    );
  }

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

  // 根据计划类型聚合当日题单（周末卷自动合并「本周错题/卡顿题」+「本周顺延未做题」，并统一应用已学进度门控）
  const unfilteredList: ScheduledQuestionEntry[] =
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

  const baseResolvedList: ScheduledQuestionEntry[] = effectiveAllowedSet
    ? unfilteredList.filter((entry) => effectiveAllowedSet.has(entry.question.chapter_no))
    : unfilteredList;
  const gateFilteredOutCount = Math.max(0, unfilteredList.length - baseResolvedList.length);

  const preferredChapters = new Set(baseResolvedList.map((r) => r.question.chapter_no));
  const customTierResult =
    energyTier === 'custom'
      ? applyCustomQuestionCount({
          baseItems: baseResolvedList,
          targetCount: customCount,
          courseQuestions: questions,
          latestMap,
          allowedChapters: effectiveAllowedSet,
          preferredChapters,
        })
      : null;

  // 电量档位即时过滤（保底档：60%~70% 核心题；自定义档：按目标题量截断或从已学题库补齐）
  const visibleList =
    energyTier === 'custom' && customTierResult
      ? customTierResult.items
      : filterItemsByEnergyTier(baseResolvedList, energyTier);
  const minimumCount = filterItemsByEnergyTier(baseResolvedList, 'minimum').length;
  const estimatedMinutes = estimateItemsMinutes(
    visibleList,
    activePlan.target_minutes,
    energyTier === 'standard' && visibleList.length === activePlan.items.length,
  );

  const handleCustomCountChange = (nextRaw: number) => {
    const clamped = Math.max(1, Math.min(60, Math.round(nextRaw || 1)));
    setCustomCount(clamped);
    if (activeCourseId) {
      void updateCourseStudyPrefs(activeCourseId, { custom_tier_count: clamped });
    }
  };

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

  const gatedQuestions = filterQuestionsByLearnedChapters(questions, effectiveAllowedSet);
  const pressure = computeCoursePressureStats({
    course,
    examDate: coursePrefs.exam_date,
    questions: gatedQuestions,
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

  const handleExportPdf = (
    mode: 'pure' | 'solution',
    asHtml = false,
    overrideCustomIndexes?: number[],
  ) => {
    if (visibleList.length === 0) {
      showToast('当前档位筛选结果为空，请先切回「标准档」再导出', 'error');
      return;
    }
    const effectiveScope: ExportScope = overrideCustomIndexes ? 'custom' : exportScope;
    const effectiveCustomIndexes = overrideCustomIndexes ?? customExportIndexes;
    const selectedItems = selectExportQuestionsWithOriginalIndex(
      visibleList,
      effectiveScope,
      effectiveCustomIndexes,
    );
    if (selectedItems.length === 0) {
      showToast(
        effectiveScope === 'custom'
          ? '请至少勾选 1 道题目后再导出'
          : '本套练习暂无填空或大题，可切换为「全部题目」导出',
        'info',
      );
      return;
    }
    const tierNote =
      energyTier === 'minimum'
        ? `【保底档核心筛选：共 ${visibleList.length}/${baseResolvedList.length} 题，约 ${estimatedMinutes} 分钟】`
        : energyTier === 'custom'
          ? `【自定义档：共 ${visibleList.length} 题（目标 ${customCount} 题），约 ${estimatedMinutes} 分钟】`
          : '';
    const exportMinutes =
      effectiveScope === 'handwrite_only' || effectiveScope === 'custom'
        ? estimateItemsMinutes(selectedItems.map(({ entry }) => entry))
        : estimatedMinutes;
    const opts: PrintablePaperOptions = {
      course,
      paperId: activePlan.id,
      title: activePlan.title,
      chaptersCovered: activePlan.chapters_covered,
      targetMinutes: exportMinutes,
      notes: [tierNote, effectiveNotes].filter(Boolean).join(' '),
      mode,
      exportScope: effectiveScope,
      totalCount: visibleList.length,
      blindHideMeta,
      items: selectedItems.map(({ entry, originalIndexNo }) => ({
        question: entry.question,
        sectionTag: entry.sectionTag,
        extraNote: entry.extraNote,
        originalIndexNo,
      })),
    };
    if (asHtml) {
      void shareOrDownloadHtmlPaper(opts).then((res) => {
        if (res === 'cancelled') return;
        showToast(
          effectiveScope === 'handwrite_only'
            ? `已导出仅含填空与大题的离线 HTML 练习卷（${selectedItems.length}/${visibleList.length} 题）`
            : effectiveScope === 'custom'
              ? `已导出自选 ${selectedItems.length} 题的离线 HTML 练习卷`
              : '已导出独立离线 HTML 练习卷',
          'success',
        );
      });
    } else {
      openOfflinePrintPaper(opts);
    }
  };

  const initialCustomSelection =
    customExportIndexes.length > 0
      ? customExportIndexes
      : exportScope === 'all'
        ? visibleList.map((_, idx) => idx + 1)
        : selectExportQuestionsWithOriginalIndex(visibleList, 'handwrite_only').map(
            (x) => x.originalIndexNo,
          );

  let lastRenderedBannerKey: string | null = null;
  const heroGradient = getHeroGradientByCourse(activeCourseId, course?.short_name);
  const mascot = getCourseMascot(course);

  const handleContinuePendingAiDraft = async () => {
    if (!pendingAiDraft) return;
    const matchedQ = pendingAiDraft.questionId
      ? (qMap.get(pendingAiDraft.questionId) ?? (await db.questions.get(pendingAiDraft.questionId)))
      : null;
    openAskAi({
      question: matchedQ ?? null,
      selectedText: pendingAiDraft.selectedText,
      initialPrompt: pendingAiDraft.promptText,
      autoOpenPaste: true,
    });
  };

  return (
    <div className="space-y-5">
      {/* iPad 内存回收重载后的「待归档 AI 追问」轻量恢复条 */}
      {pendingAiDraft && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/90 px-4 py-2.5 text-xs text-indigo-950 shadow-[0_2px_10px_rgba(79,70,229,0.08)]">
          <span className="font-medium">
            有 1 条来自{' '}
            <strong className="font-mono text-indigo-800">
              [{pendingAiDraft.questionId || pendingAiDraft.questionTitle}]
            </strong>{' '}
            的 AI 追问待归档
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleContinuePendingAiDraft}
              className="rounded-xl bg-indigo-600 px-3 py-1.5 font-semibold text-white shadow-2xs transition hover:bg-indigo-700"
            >
              继续粘贴归档
            </button>
            <button
              type="button"
              onClick={() => clearPendingAiAskDraft()}
              className="rounded-xl border border-indigo-200 bg-white px-3 py-1.5 font-medium text-slate-600 transition hover:bg-slate-50"
            >
              忽略
            </button>
          </div>
        </div>
      )}

      {/* 压缩上半屏：周次与 Day 收进单行可折叠条（默认仅显示当前周/Day 与剩余压力，点击展开切换） */}
      <div className="no-print rounded-3xl bg-white px-4 py-3 shadow-[0_2px_14px_rgba(15,23,42,0.04)] sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWeekDrawerOpen((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
          >
            <span className="shrink-0 rounded-full bg-blue-600 px-3 py-1 font-semibold text-white">
              {activePlan.day_label}
            </span>
            <span className="truncate text-slate-500">
              距考试剩 <strong className="text-slate-700">{pressure.daysRemaining}</strong> 天 · 本科剩余未做{' '}
              <strong className="text-slate-700">{pressure.unattemptedCount}</strong> 题（日均{' '}
              <strong className="text-slate-700">{pressure.dailyAverage}</strong> 题
              {pressure.deferredPendingCount > 0 ? ` · 含顺延 ${pressure.deferredPendingCount} 题` : ''}）
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {examPoolEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowExamPoolDrawer((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
              >
                <Layers className="h-3 w-3" />
                总复习池 ({examPoolEntries.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setWeekDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full bg-[#F4F6F8] px-3 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70"
            >
              <span>{weekDrawerOpen ? '收起' : '切换任务'}</span>
              {weekDrawerOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {weekDrawerOpen && (
          <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
            {weekNumbers.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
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
                    onClick={() => {
                      setSelectedPlanId(p.id);
                      setWeekDrawerOpen(false);
                    }}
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
        )}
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
                <FileDown className="h-3 w-3" /> 导出复习池 PDF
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

      {/* 每日章节头图化 Hero 卡片（学科低饱和深色微渐变 + 右上角按学科切换探头挂件） */}
      <div className="pt-8 sm:pt-10">
        <div
          className={`relative rounded-3xl bg-gradient-to-br ${heroGradient} p-4 text-white shadow-[0_12px_32px_rgba(15,23,42,0.18)] sm:p-6`}
        >
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
            <div className="absolute -top-16 -right-12 h-56 w-56 rounded-full bg-white/5 blur-3xl" />
          </div>

          <div className="absolute -top-[56px] right-5 z-20 sm:-top-[66px] sm:right-7">
            <MascotSticker
              src={mascot.src.peek}
              alt={`${mascot.name}探头挂件`}
              interactive
              bubbleText={mascot.lines.dailyPeekHover}
              className="h-[68px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(15,23,42,0.24)] sm:h-[80px]"
            />
          </div>

          <div className="relative z-10 flex flex-col gap-3">
            {/* 顶部状态行 + 右上角「···」更多菜单 */}
            <div className="flex items-start justify-between gap-2 sm:pr-24">
              <div className="flex flex-wrap items-center gap-2">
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
                <span className="text-xs text-white/80">
                  {activePlan.chapters_covered} · {visibleList.length} 题 · 约 {estimatedMinutes} 分钟
                </span>
              </div>

              <div ref={heroMoreRef} className="no-print relative shrink-0">
                <button
                  type="button"
                  onClick={() => setHeroMoreOpen((v) => !v)}
                  aria-label="更多任务设置"
                  title="更多任务设置"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white/90 ring-1 ring-white/20 transition hover:bg-white/25"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {heroMoreOpen && (
                  <div className="absolute top-10 right-0 z-30 w-56 space-y-1.5 rounded-2xl bg-white p-2 text-xs text-slate-700 shadow-xl ring-1 ring-slate-900/10 dark:bg-slate-800 dark:text-slate-200 dark:ring-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        setBlindHideMeta((v) => !v);
                        setHeroMoreOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-medium transition hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      <span className="inline-flex items-center gap-2">
                        <EyeOff className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                        盲测隐藏考点
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          blindHideMeta
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {blindHideMeta ? '开' : '关'}
                      </span>
                    </button>

                    <div className="border-t border-slate-100 pt-1.5 dark:border-slate-700">
                      <div className="px-3 py-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                        手动切换任务状态
                      </div>
                      {(
                        [
                          ['todo', '待练习'],
                          ['submitted', '已交 PDF'],
                          ['graded', '已批改入库'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            updatePlanStatus(activePlan.id, activeCourseId, val as PlanStatus);
                            setHeroMoreOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left font-medium transition hover:bg-slate-100 dark:hover:bg-slate-700 ${
                            planStatus === val ? 'text-blue-600 dark:text-blue-400' : ''
                          }`}
                        >
                          <span>{label}</span>
                          {planStatus === val && <span className="text-[10px] font-bold">当前</span>}
                        </button>
                      ))}
                    </div>

                    {isAutoGeneratedPlans && (
                      <div className="border-t border-slate-100 pt-1.5 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={async () => {
                            if (autoPlans.length === 0) return;
                            await db.study_plans.bulkPut(autoPlans);
                            setHeroMoreOpen(false);
                            showToast(`已固化保存 ${autoPlans.length} 个分周计划到本地`, 'success');
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" />
                          固化保存动态计划
                        </button>
                      </div>
                    )}

                    {activePlan.plan_type === 'weekday_drill' && (
                      <div className="border-t border-slate-100 pt-1.5 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => {
                            setHeroMoreOpen(false);
                            void handleDeferRemaining();
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold text-amber-700 transition hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/50"
                        >
                          <Forward className="h-3.5 w-3.5" />
                          今日到此为止，剩余顺延
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 标题 */}
            <h2 className="text-lg font-bold tracking-tight text-white sm:text-2xl">
              {activePlan.title}
            </h2>

            {/* 标题下方紧凑分段胶囊：全量 X 题 | 核心 X 题 | 自定义 */}
            <div className="no-print space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="电量档位"
                  className="inline-flex items-center rounded-full bg-white/10 p-0.5 ring-1 ring-white/20"
                >
                  {(
                    [
                      { value: 'standard', label: `全量 ${baseResolvedList.length} 题` },
                      { value: 'minimum', label: `核心 ${minimumCount} 题` },
                      { value: 'custom', label: '自定义' },
                    ] as const
                  ).map((opt) => {
                    const active = energyTier === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setEnergyTier(opt.value)}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {energyTier === 'custom' && customTierResult && (
                  <span className="text-[11px] text-white/75">
                    {customTierResult.truncatedCount
                      ? `已精选核心 ${visibleList.length} 题`
                      : customTierResult.supplementedCount
                        ? `已学题库补齐 +${customTierResult.supplementedCount} 题`
                        : `当前 ${visibleList.length} 题`}
                  </span>
                )}
              </div>

              {energyTier === 'custom' && (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white backdrop-blur-md">
                  <span className="font-semibold text-white/90">题量：</span>
                  <div className="inline-flex items-center overflow-hidden rounded-xl border border-white/20 bg-slate-950/35">
                    <button
                      type="button"
                      onClick={() => handleCustomCountChange(customCount - 1)}
                      className="px-2.5 py-1 font-bold text-white/85 hover:bg-white/15"
                      aria-label="减少题量"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={customCount}
                      onChange={(e) => handleCustomCountChange(Number(e.target.value) || 1)}
                      className="w-11 bg-transparent py-1 text-center font-mono text-xs font-bold text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleCustomCountChange(customCount + 1)}
                      className="px-2.5 py-1 font-bold text-white/85 hover:bg-white/15"
                      aria-label="增加题量"
                    >
                      +
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {[5, 10, 15, 20].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleCustomCountChange(preset)}
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold transition ${
                          customCount === preset
                            ? 'bg-white text-slate-900'
                            : 'bg-white/15 text-white/85 hover:bg-white/25'
                        }`}
                      >
                        {preset}题
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 导出区 5 合 1 + 智能刷新周末卷 */}
            <div className="no-print flex flex-wrap items-center gap-2 pt-0.5">
              <div className="relative inline-flex items-center" ref={exportMenuRef}>
                <button
                  type="button"
                  onClick={() => handleExportPdf('pure')}
                  className="inline-flex items-center gap-1.5 rounded-l-2xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-blue-50"
                >
                  <FileDown className="h-3.5 w-3.5 text-blue-600" />
                  <span>导出手写卷 PDF</span>
                  {exportScope === 'custom' && customExportIndexes.length > 0 && (
                    <span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
                      {customExportIndexes.length}题
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-r-2xl border-l border-slate-200 bg-white/95 px-2.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-blue-50"
                >
                  <span>更多导出</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${exportMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {exportMenuOpen && (
                  <div className="absolute top-11 left-0 z-30 w-56 space-y-1.5 rounded-2xl bg-white p-2 text-xs text-slate-700 shadow-xl ring-1 ring-slate-900/10 dark:bg-slate-800 dark:text-slate-200 dark:ring-white/10">
                    <div className="px-2.5 pt-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                      导出题目范围
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-1">
                      <button
                        type="button"
                        onClick={() => setExportScope('handwrite_only')}
                        className={`rounded-xl px-2 py-1.5 text-[11px] font-semibold transition ${
                          exportScope === 'handwrite_only'
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        仅填空与大题
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportScope('all')}
                        className={`rounded-xl px-2 py-1.5 text-[11px] font-semibold transition ${
                          exportScope === 'all'
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        全部题目
                      </button>
                    </div>
                    <div className="px-1">
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          setCustomExportModalOpen(true);
                        }}
                        className={`flex w-full items-center justify-center rounded-xl px-2 py-1.5 text-[11px] font-semibold transition ${
                          exportScope === 'custom' && customExportIndexes.length > 0
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
                        }`}
                      >
                        {exportScope === 'custom' && customExportIndexes.length > 0
                          ? `自定义（已选 ${customExportIndexes.length} 题）· 修改`
                          : '自定义选题…'}
                      </button>
                    </div>
                    <div className="border-t border-slate-100 pt-1.5 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          void handleExportPdf('solution');
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        导出含解析 PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          void handleExportPdf('pure', true);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <FileDown className="h-3.5 w-3.5 text-slate-500" />
                        导出离线 HTML
                      </button>
                    </div>
                  </div>
                )}
              </div>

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
            </div>
          </div>
        </div>
      </div>

      {/* 已学进度门控提示条（仅当门控开启且过滤了题目或用户临时忽略时展示） */}
      {savedAllowedSet && (gateFilteredOutCount > 0 || ignoreGate) && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200/80 bg-blue-50/85 px-4 py-2.5 text-xs text-blue-950">
          <span>
            {ignoreGate
              ? `已临时忽略「已学进度门控」，当前显示本任务全部 ${unfilteredList.length} 题。`
              : `已学进度门控生效中（已勾选 ${savedAllowedSet.size} 章）：已自动过滤 ${gateFilteredOutCount} 道未学章节题。`}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIgnoreGate((v) => !v)}
              className="rounded-xl border border-blue-300 bg-white px-3 py-1 font-semibold text-blue-700 hover:bg-blue-100"
            >
              {ignoreGate ? '恢复门控过滤' : '本卷临时查看全部'}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className="rounded-xl bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-700"
            >
              管理已学章节
            </button>
          </div>
        </div>
      )}

      {/* 保底档或已顺延结单后的温和提示卡片 */}
      {(energyTier === 'minimum' || isDeferredClosed) && (
        <div className="no-print flex items-center gap-3.5 rounded-3xl bg-amber-50/75 px-5 py-3.5 shadow-[0_2px_12px_rgba(245,158,11,0.06)]">
          <MascotSticker
            src={mascot.src.tired}
            alt={`${mascot.name}温和休息提示`}
            className="h-14 w-auto shrink-0 object-contain"
          />
          <div className="min-w-0 flex-1 text-xs leading-relaxed text-amber-950">
            <div className="font-bold">
              {isDeferredClosed
                ? mascot.lines.dailyDeferredTitle(deferredFromHere.length)
                : mascot.lines.dailyMinimumTitle}
            </div>
            <p className="mt-0.5 text-amber-800/90">
              {isDeferredClosed
                ? mascot.lines.dailyDeferredBody
                : `当前聚焦 ${visibleList.length}/${baseResolvedList.length} 道核心题（约 ${estimatedMinutes} 分钟），${mascot.lines.dailyMinimumHint}。`}
            </p>
          </div>
        </div>
      )}

      {/* 周末查漏补缺：顺延缓冲池兜底调度栏 */}
      {activePlan.plan_type === 'weekend_review' && weekendDeferredEntries.length > 0 && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-amber-50/85 px-5 py-4 text-xs shadow-[0_2px_14px_rgba(245,158,11,0.07)] dark:border dark:border-amber-800/50 dark:bg-amber-950/30 dark:shadow-none">
          <div className="text-amber-900 dark:text-amber-200">
            <span className="font-bold">📥 周中顺延缓冲池：</span>
            本周顺延过来 <strong>{weekendDeferredEntries.length}</strong> 题（其中{' '}
            <strong>{weekendDeferredPendingIds.length}</strong> 题尚未作答）。若周末做不完可随时转移：
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSpreadDeferredToNextWeek}
              disabled={weekendDeferredPendingIds.length === 0}
              className="inline-flex items-center gap-1 rounded-2xl bg-white px-3.5 py-2 font-semibold text-amber-800 shadow-2xs transition hover:bg-amber-100 disabled:opacity-50 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-slate-800"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              分摊到下周
            </button>
            <button
              type="button"
              onClick={handleMoveDeferredToExamPool}
              disabled={weekendDeferredPendingIds.length === 0}
              className="inline-flex items-center gap-1 rounded-2xl bg-white px-3.5 py-2 font-semibold text-indigo-700 shadow-2xs transition hover:bg-indigo-50 disabled:opacity-50 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-slate-800"
            >
              <Layers className="h-3.5 w-3.5" />
              移入考前总复习池
            </button>
          </div>
        </div>
      )}

      {/* GoodNotes 手写 PDF 上传交卷 & Gemini 协同/API 批改 */}
      {course && (
        <SubmissionGraderPanel
          course={course}
          plan={activePlan}
          questions={visibleList.map((r) => r.question)}
          energyTier={energyTier}
          exportScope={exportScope}
          planStatus={planStatus}
        />
      )}

      {/* 泛化的「先看再刷」前置知识点讲义（支持折叠与打卡） */}
      {dailyGuide && (
        <div className="rounded-3xl bg-indigo-50/75 p-6 shadow-[0_2px_14px_rgba(79,70,229,0.05)] dark:border dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-200">
              <BookMarked className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-bold">
                先看再刷 · {dailyGuide.title}（约 {dailyGuide.read_minutes} 分钟）
              </h3>
              {guideUnlocked && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  ✓ 已读完打卡
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setGuideExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300"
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
                <div key={idx} className="rounded-xl bg-white/90 p-3.5 text-sm shadow-2xs dark:bg-slate-900/80">
                  {(sec.heading || sec.title) && (
                    <div className="mb-1 font-semibold text-slate-900 dark:text-slate-100">
                      <RichText text={sec.heading || sec.title || ''} />
                    </div>
                  )}
                  {(sec.body || sec.content) && (
                    <RichText text={sec.body || sec.content || ''} className="text-slate-700 dark:text-slate-300" />
                  )}
                </div>
              ))}
              {dailyGuide.checklist.length > 0 && (
                <div className="rounded-xl border border-indigo-200/80 bg-white p-3.5 text-xs dark:border-indigo-800/60 dark:bg-slate-900/80">
                  <div className="mb-1.5 font-bold text-indigo-900 dark:text-indigo-200">刷前速记口诀核对：</div>
                  <ul className="space-y-1 text-slate-700 dark:text-slate-300">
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

      {/* 批改后快速复盘工具栏 + 题目列表（随电量档位与周末合并/顺延缓冲池实时更新） */}
      {visibleList.length === 0 ? (
        <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none">
          {energyTier === 'minimum' ? (
            <div className="space-y-3">
              <p>当前「保底档」暂无可展示题目。</p>
              <button
                type="button"
                onClick={() => setEnergyTier('standard')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                切回标准档查看全部 {baseResolvedList.length} 题
              </button>
            </div>
          ) : savedAllowedSet && gateFilteredOutCount > 0 ? (
            <div className="space-y-3">
              <p>
                本任务原有 {unfilteredList.length} 题，但均属于当前未勾选的章节（已学进度门控过滤）。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setIgnoreGate(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  本卷临时查看全部 {unfilteredList.length} 题
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('overview')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  去总览勾选已学章节
                </button>
              </div>
            </div>
          ) : (
            <p>本任务暂无题目。</p>
          )}
        </div>
      ) : (
        (() => {
          const indexedList = visibleList.map((entry, idx) => ({ entry, indexNo: idx + 1 }));
          const reviewCount = indexedList.filter(({ entry }) => {
            const res = latestMap.get(entry.question.id)?.result;
            return res === 'wrong' || res === 'partial' || res === 'careless';
          }).length;
          const unattemptedCount = indexedList.filter(
            ({ entry }) => !latestMap.has(entry.question.id),
          ).length;

          const filteredList = indexedList.filter(({ entry }) => {
            const res = latestMap.get(entry.question.id)?.result;
            if (statusFilter === 'review') {
              return res === 'wrong' || res === 'partial' || res === 'careless';
            }
            if (statusFilter === 'unattempted') {
              return !res;
            }
            return true;
          });

          const scrollToQuestion = (questionId: string) => {
            const doScroll = () => {
              const el = document.querySelector(`[data-question-id="${CSS.escape(questionId)}"]`);
              el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            };
            if (!filteredList.some(({ entry }) => entry.question.id === questionId)) {
              setStatusFilter('all');
              requestAnimationFrame(() => requestAnimationFrame(doScroll));
            } else {
              doScroll();
            }
          };

          return (
            <div className="space-y-4">
              {/* 紧凑快筛栏 + 迷你题号跳板 */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2.5 rounded-3xl bg-white px-4 py-3 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    style={
                      statusFilter === 'all'
                        ? {
                            backgroundColor: 'var(--course-accent)',
                            color: 'var(--course-accent-contrast)',
                          }
                        : undefined
                    }
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      statusFilter === 'all'
                        ? 'shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    全部 ({indexedList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('review')}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      statusFilter === 'review'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/50'
                    }`}
                  >
                    仅看错题与卡顿 ({reviewCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('unattempted')}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      statusFilter === 'unattempted'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    未做 ({unattemptedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFocusOpen(true)}
                    style={{
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold shadow-xs transition hover:opacity-90"
                  >
                    <Focus className="h-3.5 w-3.5" />
                    进入专注刷题
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5" aria-label="迷你题号跳板">
                  {indexedList.map(({ entry, indexNo }) => {
                    const res = latestMap.get(entry.question.id)?.result;
                    let dotCls = 'bg-slate-200 text-slate-600 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600';
                    let titleSuffix = '未做';
                    if (res === 'correct') {
                      dotCls = 'bg-emerald-500 text-white hover:bg-emerald-600';
                      titleSuffix = '已掌握';
                    } else if (res === 'careless' || res === 'partial') {
                      dotCls = 'bg-amber-500 text-white hover:bg-amber-600';
                      titleSuffix = res === 'careless' ? '粗心' : '卡顿';
                    } else if (res === 'wrong') {
                      dotCls = 'bg-rose-500 text-white hover:bg-rose-600';
                      titleSuffix = '不会';
                    }
                    return (
                      <button
                        key={entry.question.id}
                        type="button"
                        onClick={() => scrollToQuestion(entry.question.id)}
                        title={`第 ${indexNo} 题 · ${titleSuffix}`}
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold transition active:scale-95 ${dotCls}`}
                      >
                        {indexNo}
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredList.length === 0 ? (
                <div className="rounded-3xl bg-white p-8 text-center text-sm text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none">
                  {statusFilter === 'review' && (
                    <MascotSticker
                      src={mascot.src.puzzle}
                      alt={`${mascot.name}暂无错题与卡顿`}
                      className="mx-auto mb-3 h-24 w-auto object-contain"
                    />
                  )}
                  <p>
                    {statusFilter === 'review'
                      ? mascot.lines.dailyEmptyReview
                      : '当前筛选下暂无未做题目，已全部作答。'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    查看全部题目
                  </button>
                </div>
              ) : (
                filteredList.map(({ entry, indexNo }) => {
                  const { question: q } = entry;
                  const bannerKey = getBannerKey(entry);
                  const showBanner = hasMultiSections && bannerKey !== lastRenderedBannerKey;
                  lastRenderedBannerKey = bannerKey;
                  const isBlind = blindHideMeta;

                  return (
                    <div key={`${activePlan.id}-${q.id}`} className="space-y-3">
                      {showBanner && (
                        <div
                          style={{ borderLeftColor: 'var(--course-accent)' }}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-l-4 bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-800 dark:bg-slate-800/90 dark:text-slate-100"
                        >
                          <span>{getBannerLabel(bannerKey)}</span>
                          {bannerKey === 'weekend_deferred' && (
                            <span className="font-medium text-amber-700 dark:text-amber-300">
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
                        indexNo={indexNo}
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
                })
              )}
              {/* 题目列表底部：周中练习顺延入口 */}
              {activePlan.plan_type === 'weekday_drill' && indexedList.length > 0 && (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/70 px-4 py-3 text-xs dark:border-amber-800/50 dark:bg-amber-950/30">
                  <span className="text-amber-900 dark:text-amber-200">
                    写累了或时间不够？可将剩余未掌握题目自动顺延到本周查漏补缺。
                  </span>
                  <button
                    type="button"
                    onClick={handleDeferRemaining}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 font-semibold text-white shadow-xs transition hover:bg-amber-600"
                  >
                    <Forward className="h-3.5 w-3.5" />
                    今日到此为止，剩余顺延
                  </button>
                </div>
              )}

              {/* 当日任务全部清零掌握时的鼓励弹窗 */}
              {indexedList.length > 0 &&
                unattemptedCount === 0 &&
                reviewCount === 0 &&
                dismissedCheerPlanId !== activePlan.id && (
                  <div className="no-print flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-emerald-50/90 via-teal-50/75 to-sky-50/80 p-5 shadow-[0_4px_20px_rgba(16,185,129,0.08)]">
                    <div className="flex items-center gap-3.5">
                      <MascotSticker
                        src={mascot.src.cheer}
                        alt={`${mascot.name}当日任务全部清零`}
                        className="h-16 w-auto shrink-0 object-contain"
                      />
                      <div>
                        <div className="text-sm font-bold text-emerald-950">
                          {mascot.lines.dailyCheerTitle(indexedList.length)}
                        </div>
                        <p className="mt-0.5 text-xs text-emerald-800">
                          {mascot.lines.dailyCheerBody}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDismissedCheerPlanId(activePlan.id)}
                      className="rounded-2xl bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 shadow-2xs transition hover:bg-emerald-100"
                    >
                      收起鼓励
                    </button>
                  </div>
                )}
            </div>
          );
        })()
      )}

      {focusOpen && visibleList.length > 0 && (
        <Suspense fallback={null}>
          <FocusDrillOverlay
            open={focusOpen}
            title={activePlan.title}
            questions={(statusFilter === 'all'
              ? visibleList
              : visibleList.filter((entry) => {
                  const res = latestMap.get(entry.question.id)?.result;
                  if (statusFilter === 'review') {
                    return res === 'wrong' || res === 'partial' || res === 'careless';
                  }
                  return !res;
                })
            ).map((entry) => entry.question)}
            latestAttemptMap={latestMap}
            favoriteIds={favSet}
            hideMeta={blindHideMeta}
            hasExternalModalOpen={hasOpenModal}
            onClose={() => setFocusOpen(false)}
            onRecordResult={(qid, res, duration) =>
              handleRecordResult(qid, res, activePlan.id, duration)
            }
            onToggleFavorite={handleToggleFavorite}
          />
        </Suspense>
      )}

      <CustomExportSelectModal
        open={customExportModalOpen}
        items={visibleList}
        latestMap={latestMap}
        initialSelectedIndexes={initialCustomSelection}
        onClose={() => setCustomExportModalOpen(false)}
        onSaveOnly={(indexes) => {
          setCustomExportIndexes(indexes);
          setExportScope('custom');
          setCustomExportModalOpen(false);
          showToast(`已保存自定义选题（共 ${indexes.length} 题），可直接点击导出`, 'success');
        }}
        onExport={(indexes, mode, asHtml) => {
          setCustomExportIndexes(indexes);
          setExportScope('custom');
          setCustomExportModalOpen(false);
          handleExportPdf(mode, Boolean(asHtml), indexes);
        }}
      />

      {modals}
    </div>
  );
}

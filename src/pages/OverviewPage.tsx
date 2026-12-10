import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDownUp,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileUp,
  Flame,
  Info,
  PackagePlus,
  SlidersHorizontal,
  Sparkles,
  Target,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildDailyHeatmap,
  computeCoursePressureStats,
  computeExamCountdown,
  filterQuestionsByLearnedChapters,
  generateAutoStudyPlans,
} from '@/core';
import { MascotSticker } from '@/components/mascot/MascotSticker';
import { getCourseMascot } from '@/components/mascot/mascot-config';
import { QuestionCard } from '@/components/question/QuestionCard';
import { ChapterOrderCalibrator } from '@/components/settings/ChapterOrderCalibrator';
import { CourseCatalogCenter } from '@/components/settings/CourseCatalogCenter';
import { TideProgress } from '@/components/ui/TideProgress';
import {
  WeekRangeInput,
  addDays,
  getShanghaiToday,
  getWeekStartDate,
  isSameDay,
} from '@/components/ui/WeekRangeInput';
import { useCourseData } from '@/hooks/useCourseData';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import { parseCoursePackFile } from '@/services/pack-io';
import {
  db,
  getCourseStudyPrefs,
  getLocalDateString,
  installCoursePack,
  loadAppSettings,
  loadScheduleProfile,
  loadV2Preferences,
  saveAppSettings,
  updateCourseStudyPrefs,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type InstalledCourseRecord,
  type ScheduleDaySchema,
  type ScheduleProfile,
  type StudyPlanRecord,
} from '@/types';
import type { ScheduleEditorTab } from '@/components/schedule/ScheduleEditorModal';
import type { z } from 'zod';

const ScheduleEditorModal = lazy(() =>
  import('@/components/schedule/ScheduleEditorModal').then((m) => ({
    default: m.ScheduleEditorModal,
  })),
);

type ScheduleDay = z.infer<typeof ScheduleDaySchema>;

interface CourseVisualTheme {
  heroGradient: string;
  heroShadow: string;
  heroBlobClass: string;
  tideInk: string;
  accentHex: string;
}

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

function getCourseVisualTheme(
  course: Pick<InstalledCourseRecord, 'id' | 'short_name' | 'name'> | null | undefined,
): CourseVisualTheme {
  const key = `${course?.id ?? ''} ${course?.short_name ?? ''} ${course?.name ?? ''}`.toLowerCase();
  if (key.includes('chem') || key.includes('大化') || key.includes('化学')) {
    return {
      heroGradient: 'bg-gradient-to-br from-[#0B3B2E]/76 via-[#115743]/70 to-[#166E55]/66',
      heroShadow:
        'shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.65),inset_0_-1.5px_2px_rgba(0,0,0,0.18),0_14px_30px_-10px_rgba(16,110,85,0.38)]',
      heroBlobClass: 'bg-gradient-to-tr from-emerald-400/80 to-teal-300/75',
      tideInk: '#0F4638',
      accentHex: '#0F4638',
    };
  }
  if (key.includes('cs') || key.includes('大机基') || key.includes('机') || key.includes('c语言')) {
    return {
      heroGradient: 'bg-gradient-to-br from-[#163147]/76 via-[#1F4563]/70 to-[#285B78]/66',
      heroShadow:
        'shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.65),inset_0_-1.5px_2px_rgba(0,0,0,0.18),0_14px_30px_-10px_rgba(25,75,115,0.36)]',
      heroBlobClass: 'bg-gradient-to-tr from-cyan-400/80 to-sky-400/75',
      tideInk: '#1E4054',
      accentHex: '#1E4054',
    };
  }
  if (key.includes('linalg') || key.includes('线代')) {
    return {
      heroGradient: 'bg-gradient-to-br from-[#271B45]/76 via-[#392666]/70 to-[#4E3185]/66',
      heroShadow:
        'shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.65),inset_0_-1.5px_2px_rgba(0,0,0,0.18),0_14px_30px_-10px_rgba(78,49,133,0.36)]',
      heroBlobClass: 'bg-gradient-to-tr from-violet-400/80 to-fuchsia-400/70',
      tideInk: '#352054',
      accentHex: '#352054',
    };
  }
  // 默认及高数 III（午夜靛玻璃）
  return {
    heroGradient: 'bg-gradient-to-br from-[#14203E]/76 via-[#1E2E63]/70 to-[#2B2B78]/66',
    heroShadow:
      'shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.65),inset_0_-1.5px_2px_rgba(0,0,0,0.18),0_14px_30px_-10px_rgba(36,48,118,0.38)]',
    heroBlobClass: 'bg-gradient-to-tr from-blue-500/80 to-indigo-400/75',
    tideInk: '#1B234E',
    accentHex: '#1B234E',
  };
}

/** 学期单双周固定锚点：2026 年 11 月 30 日（周一）为第 12 周（W12）起始日 */
const SCHEDULE_ANCHOR_WEEK = 12;
const SCHEDULE_ANCHOR_MONDAY = new Date(2026, 10, 30);

function getSlotSubjectColor(
  courseId: string,
  courseMap: Map<string, InstalledCourseRecord>,
): string {
  const course = courseMap.get(courseId);
  const key = `${courseId} ${course?.short_name ?? ''} ${course?.name ?? ''}`.toLowerCase();
  if (key.includes('calc') || key.includes('高数')) return '#1B234E';
  if (key.includes('chem') || key.includes('大化') || key.includes('化学')) return '#0F4638';
  if (key.includes('cs') || key.includes('大机基') || key.includes('机')) return '#1E4054';
  if (key.includes('linalg') || key.includes('线代')) return '#352054';
  return course?.color || '#2563EB';
}

/** 根据固定周次锚点与东八区今日日期推算当前所在排班周次 */
function computeCalendarScheduleWeek(
  todayShanghai: Date,
  profile: ScheduleProfile | null | undefined,
): number {
  const diffWeeks = Math.floor(
    (getWeekStartDate(todayShanghai, 'mon').getTime() - SCHEDULE_ANCHOR_MONDAY.getTime()) /
      (7 * 86_400_000),
  );
  const rawWeek = SCHEDULE_ANCHOR_WEEK + diffWeeks;
  const minW = profile?.start_week ?? 1;
  const maxW = profile?.end_week ?? rawWeek;
  return Math.min(maxW, Math.max(minW, rawWeek));
}

const WEEKDAY_TOKENS: Record<number, string[]> = {
  0: ['周日', '周天', '星期日', '星期天', '周末', 'Sun'],
  1: ['周一', '星期一', 'Mon'],
  2: ['周二', '星期二', 'Tue'],
  3: ['周三', '星期三', 'Wed'],
  4: ['周四', '星期四', 'Thu'],
  5: ['周五', '星期五', 'Fri'],
  6: ['周六', '星期六', '周末', 'Sat'],
};

const WEEKDAY_STRIP_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function matchScheduleDayByWeekday(days: ScheduleDay[], jsDay: number): ScheduleDay | undefined {
  const tokens = WEEKDAY_TOKENS[jsDay] ?? [];
  return (
    days.find((d) => tokens.some((t) => d.day.includes(t))) ??
    (jsDay === 0 || jsDay === 6 ? days.find((d) => d.day.includes('周末')) : undefined)
  );
}

function formatStudyDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0 分钟';
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const mins = Math.round(totalSeconds / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = (totalSeconds / 3600).toFixed(1);
  return `${hours} 小时`;
}

const HEATMAP_LEVEL_OPACITY: Record<0 | 1 | 2 | 3 | 4, number> = {
  0: 0,
  1: 0.28,
  2: 0.52,
  3: 0.76,
  4: 1,
};

const SCHEDULE_ONBOARDING_SKIPPED_KEY = 'xjtu_exam_schedule_onboarding_skipped';

function OnboardingStepBar({ currentStep }: { currentStep: 1 | 2 }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
      <div
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${
          currentStep === 1
            ? 'bg-blue-600 text-white shadow-2xs'
            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
        }`}
      >
        {currentStep > 1 ? (
          <CheckCircle2 className="h-3.5 w-3.5" />
        ) : (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white/20 text-[11px]">
            1
          </span>
        )}
        <span>① 选择本学期课程</span>
      </div>
      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
      <div
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${
          currentStep === 2
            ? 'text-white shadow-2xs'
            : 'border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-400'
        }`}
        style={
          currentStep === 2
            ? {
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }
            : undefined
        }
      >
        <span
          className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[11px] ${
            currentStep === 2 ? 'bg-white/20' : 'bg-slate-200/80 dark:bg-slate-700'
          }`}
        >
          2
        </span>
        <span>② 安排每周复习排班</span>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const { activeCourseId, setActiveCourseId, setActiveView, jumpToPlan, showToast } = useAppStore();
  const [showDueDrawer, setShowDueDrawer] = useState(false);
  const [showCourseInfo, setShowCourseInfo] = useState(false);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [scheduleEditorOpen, setScheduleEditorOpen] = useState(false);
  const [scheduleEditorTab, setScheduleEditorTab] = useState<ScheduleEditorTab>('free');
  const [scheduleWeek, setScheduleWeek] = useState<number | null>(null);
  const [focusedDayKey, setFocusedDayKey] = useState<string | null>(null);
  const [expandedSummaryDays, setExpandedSummaryDays] = useState<Record<string, boolean>>({});
  const [editingExamDate, setEditingExamDate] = useState(false);
  const [heatmapScope, setHeatmapScope] = useState<'course' | 'all'>('course');
  const [selectedHeatmapDate, setSelectedHeatmapDate] = useState<string | null>(null);
  const [hoveredHeatmapDate, setHoveredHeatmapDate] = useState<string | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [importingLocal, setImportingLocal] = useState(false);
  const [scheduleOnboardingSkipped, setScheduleOnboardingSkipped] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SCHEDULE_ONBOARDING_SKIPPED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const localPackInputRef = useRef<HTMLInputElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    loadAppSettings().then(setAppSettings);
  }, []);

  const courses = useLiveQuery(() => db.courses.toArray(), [], []);
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? courses[0] ?? null;
  const cid = activeCourse?.id ?? '';

  const {
    chapters,
    orderedChapters,
    hasCustomOrder,
    questions,
    attemptsDesc,
    favorites,
    favSet,
    coursePrefs,
    allowedChapterSet,
    stats,
  } = useCourseData(cid, { courseOverride: activeCourse });

  const dueReviews = useLiveQuery(
    async () => {
      if (!cid) return [];
      const today = getLocalDateString();
      const rows = await db.review_schedules.where('course_id').equals(cid).toArray();
      return rows
        .filter((r) => r.due_date <= today)
        .sort((a, b) => a.due_date.localeCompare(b.due_date));
    },
    [cid],
    [],
  );
  const allPlans = useLiveQuery(() => db.study_plans.toArray(), [], []);
  const allPlanProgress = useLiveQuery(() => db.plan_progress.toArray(), [], []);
  const allAttempts = useLiveQuery(() => db.attempts.toArray(), [], []);
  const courseDeferredTasks = useLiveQuery(
    async () =>
      cid
        ? (await db.deferred_tasks.where('course_id').equals(cid).toArray()).filter(
            (d) => !d.deleted_at,
          )
        : [],
    [cid],
    [],
  );
  const scheduleProfile = useLiveQuery(() => loadScheduleProfile(), [], undefined);
  const autoPlansForMissingCourses = useLiveQuery(async () => {
    if (courses.length === 0) return [];
    const planCourseIds = new Set(allPlans.map((p) => p.course_id));
    const missingCourses = courses.filter((c) => !planCourseIds.has(c.id));
    if (missingCourses.length === 0) return [];
    const v2Prefs = await loadV2Preferences();
    const result: StudyPlanRecord[] = [];
    for (const c of missingCourses) {
      const [cChapters, cQuestions] = await Promise.all([
        db.chapters.where('course_id').equals(c.id).toArray(),
        db.questions.where('course_id').equals(c.id).toArray(),
      ]);
      if (cQuestions.length > 0) {
        const prefs = getCourseStudyPrefs(v2Prefs, c.id);
        result.push(
          ...generateAutoStudyPlans(c, cChapters, cQuestions, {
            chapterOrder: prefs.chapter_order,
            startWeek: scheduleProfile?.start_week ?? 1,
          }),
        );
      }
    }
    return result;
  }, [courses, allPlans, scheduleProfile?.start_week], []);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const {
    latestMap,
    basketSet,
    handleRecordResult,
    handleToggleFavorite,
    handleToggleBasket,
    openSimilar,
    modals,
  } = useQuestionActions({
    course: activeCourse,
    questions,
    attemptsDesc,
    favoriteIds: favSet,
  });

  const todayYmd = getLocalDateString();
  const examCountdown = useMemo(
    () => computeExamCountdown(coursePrefs.exam_date, todayYmd),
    [coursePrefs.exam_date, todayYmd],
  );
  const heatmapAttempts = heatmapScope === 'course' ? attemptsDesc : allAttempts;
  const heatmap = useMemo(
    () => buildDailyHeatmap(heatmapAttempts, todayYmd, 14),
    [heatmapAttempts, todayYmd],
  );
  const effectiveAllPlans = useMemo(
    () => [...allPlans, ...autoPlansForMissingCourses],
    [allPlans, autoPlansForMissingCourses],
  );

  const handleSkipScheduleOnboarding = () => {
    try {
      window.localStorage.setItem(SCHEDULE_ONBOARDING_SKIPPED_KEY, '1');
    } catch {
      // 忽略本地存储异常
    }
    setScheduleOnboardingSkipped(true);
  };

  const handleLoadDemo = async () => {
    const res = await installCoursePack(DEMO_COURSE_PACK);
    setActiveCourseId(res.courseId);
    showToast(`已载入演示课程包（${res.counts.questions} 道示例题）`, 'success');
  };

  const handleLocalPackFilesChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImportingLocal(true);
    let totalQ = 0;
    let count = 0;
    let firstCourseId = '';
    try {
      for (const file of Array.from(files)) {
        const parsed = await parseCoursePackFile(file);
        const res = await installCoursePack(parsed.bundle, parsed.assets);
        if (!firstCourseId) firstCourseId = res.courseId;
        totalQ += res.counts.questions;
        count++;
      }
      if (firstCourseId) setActiveCourseId(firstCourseId);
      showToast(`已成功导入 ${count} 个课程包（共 ${totalQ} 题）`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入课程包失败', 'error');
    } finally {
      setImportingLocal(false);
      if (localPackInputRef.current) localPackInputRef.current.value = '';
    }
  };

  if (courses.length === 0) {
    return (
      <div className="mx-auto max-w-5xl space-y-5 py-4 sm:py-6">
        {/* 欢迎引导头部 + 两步引导进度条 */}
        <section className="rounded-3xl bg-white p-6 shadow-[0_2px_16px_rgba(15,23,42,0.05)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none sm:p-7">
          <div className="mb-4">
            <OnboardingStepBar currentStep={1} />
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <Sparkles className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 sm:text-xl">
                  Step 1 · 挑选本学期课程即可开刷
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400 sm:text-sm">
                  软件采用「空壳程序 + 课程包按需安装 + 本地 IndexedDB 离线刷题」架构。先从下方选课中心勾选本学期课程并安装，随后即可进入「Step 2 · 安排每周复习排班」。
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 直接内嵌展开状态的选课中心（零复制粘贴门槛） */}
        <CourseCatalogCenter
          catalogUrl={appSettings.catalog_url}
          proxyUrl={appSettings.materials_proxy_url}
          installedCourses={courses}
          hideCollapseToggle
          onSaveCatalogUrl={async (nextUrl) => {
            const saved = await saveAppSettings({ catalog_url: nextUrl });
            setAppSettings(saved);
          }}
          onBatchInstalled={(firstCourseId) => {
            if (firstCourseId) {
              setActiveCourseId(firstCourseId);
            }
          }}
          showToast={showToast}
        />

        {/* 离线兜底入口：本地导入 .examhub 与 5 题体验包 */}
        <section className="rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900 dark:shadow-none sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                断网环境或已有本地文件？
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                无需网络即可直接导入本地 <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">.examhub</code> 课程包，或先载入 5 题离线体验包；如需恢复进度可前往「
                <button
                  type="button"
                  onClick={() => setActiveView('library')}
                  className="font-semibold text-blue-600 underline-offset-2 hover:underline dark:text-blue-400"
                >
                  设置与备份
                </button>
                」导入备份。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={localPackInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleLocalPackFilesChange(e.target.files)}
              />
              <button
                type="button"
                disabled={importingLocal}
                onClick={() => localPackInputRef.current?.click()}
                className="inline-flex min-h-10 touch-manipulation items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Upload className="h-3.5 w-3.5" />
                {importingLocal ? '导入中...' : '导入本地 .examhub 文件'}
              </button>
              <button
                type="button"
                disabled={importingLocal}
                onClick={handleLoadDemo}
                className="inline-flex min-h-10 touch-manipulation items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <PackagePlus className="h-3.5 w-3.5 text-amber-500" />
                载入 5 题体验包
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (scheduleProfile === null && !scheduleOnboardingSkipped) {
    return (
      <div className="mx-auto max-w-4xl space-y-5 py-4 sm:py-6">
        <section className="rounded-3xl bg-white p-6 shadow-[0_2px_16px_rgba(15,23,42,0.05)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none sm:p-7">
          <div className="mb-4">
            <OnboardingStepBar currentStep={2} />
          </div>
          <div className="flex items-start gap-4">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'var(--course-accent-soft)',
                color: 'var(--course-accent-fg)',
              }}
            >
              <CalendarDays className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 sm:text-xl">
                Step 2 · 安排你的每周复习排班
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400 sm:text-sm">
                已安装 {courses.length} 门课程（当前学科：{activeCourse?.name ?? courses[0]?.name}）。选择一种方式生成每周复习计划，或先跳过直接进入总览刷题。
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setScheduleEditorTab('smart');
                    setScheduleEditorOpen(true);
                  }}
                  style={{
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }}
                  className="inline-flex min-h-10 touch-manipulation items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90"
                >
                  <Wand2 className="h-4 w-4" />
                  一键智能排班
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScheduleEditorTab('import');
                    setScheduleEditorOpen(true);
                  }}
                  className="inline-flex min-h-10 touch-manipulation items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <FileUp className="h-4 w-4" />
                  导入课表（.ics / AI 截图）
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScheduleEditorTab('free');
                    setScheduleEditorOpen(true);
                  }}
                  className="inline-flex min-h-10 touch-manipulation items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  自由排课
                </button>
              </div>

              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleSkipScheduleOnboarding}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  <span>暂不排班，先直接刷题</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {scheduleEditorOpen && (
          <Suspense fallback={null}>
            <ScheduleEditorModal
              open={scheduleEditorOpen}
              initialTab={scheduleEditorTab}
              initialProfile={scheduleProfile ?? null}
              courses={courses}
              onClose={() => setScheduleEditorOpen(false)}
              onSaved={() => {
                setScheduleWeek(null);
                setFocusedDayKey(null);
              }}
              showToast={showToast}
            />
          </Suspense>
        )}
      </div>
    );
  }

  const { doneCount, masteredCount, mistakeCount, finalTotal, finalDone, coveragePct } = stats;
  const effectiveQuestions = filterQuestionsByLearnedChapters(questions, allowedChapterSet);
  const dbCoursePlans = allPlans.filter((p) => p.course_id === cid);
  const coursePlans =
    dbCoursePlans.length > 0
      ? dbCoursePlans
      : activeCourse && questions.length > 0
        ? generateAutoStudyPlans(activeCourse, chapters, questions, {
            chapterOrder: coursePrefs.chapter_order,
            startWeek: scheduleProfile?.start_week ?? 1,
          })
        : [];
  const pressure = computeCoursePressureStats({
    course: activeCourse,
    examDate: coursePrefs.exam_date,
    questions: effectiveQuestions,
    plans: coursePlans,
    latestMap,
    deferredTasks: courseDeferredTasks,
    scheduleProfile,
  });
  const qMap = new Map(questions.map((q) => [q.id, q]));
  const dueQuestions = dueReviews
    .map((r) => qMap.get(r.question_id))
    .filter((q): q is NonNullable<typeof q> => Boolean(q));

  // 周排班与计划进度映射（兼容预设分周计划与自动生成的分周计划）
  const planLookup = new Map<string, string>();
  for (const p of effectiveAllPlans) {
    planLookup.set(`${p.course_id}::W${p.week_no}::${p.day_slot}`, p.id);
  }
  const progressMap = new Map(allPlanProgress.map((pp) => [pp.plan_id, pp.status]));

  const courseTheme = getCourseVisualTheme(activeCourse);
  const heroGradient = getHeroGradientByCourse(activeCourseId, activeCourse?.short_name);
  const mascot = getCourseMascot(activeCourse);
  const activeHeatmapDate = hoveredHeatmapDate ?? selectedHeatmapDate ?? todayYmd;
  const activeHeatmapCell =
    heatmap.cells.find((c) => c.date === activeHeatmapDate) ??
    heatmap.cells[heatmap.cells.length - 1] ??
    null;

  const todayDate = getShanghaiToday();
  const calendarWeek = computeCalendarScheduleWeek(todayDate, scheduleProfile);
  const currentScheduleWeek = scheduleWeek ?? calendarWeek;
  const isOddWeek = currentScheduleWeek % 2 === 1;
  const activeScheduleDays = scheduleProfile
    ? isOddWeek || !scheduleProfile.even_days?.length
      ? scheduleProfile.odd_days
      : scheduleProfile.even_days
    : [];

  const selectedWeekMonday = addDays(
    SCHEDULE_ANCHOR_MONDAY,
    (currentScheduleWeek - SCHEDULE_ANCHOR_WEEK) * 7,
  );
  const selectedWeekMonth = addDays(selectedWeekMonday, 3).getMonth() + 1;
  const stripDates = WEEKDAY_STRIP_LABELS.map((label, idx) => {
    const date = addDays(selectedWeekMonday, idx);
    const jsDay = date.getDay();
    const matchedDay = matchScheduleDayByWeekday(activeScheduleDays, jsDay);
    return {
      label,
      date,
      jsDay,
      isToday: isSameDay(date, todayDate),
      targetDayKey: matchedDay?.day ?? null,
    };
  });
  const todayTokens = WEEKDAY_TOKENS[todayDate.getDay()] ?? [];

  const handleSelectStripDay = (targetDayKey: string | null) => {
    if (!targetDayKey) return;
    setFocusedDayKey(targetDayKey);
    cardRefs.current[targetDayKey]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <div className="space-y-6">
      {/* 一、顶部 Bento 布局：深色低饱和学科 Hero + 清爽纯白四宫格数据卡 */}
      <section className="grid grid-cols-1 gap-4 pt-6 sm:pt-8 md:grid-cols-12">
        {/* 左上学科主卡（5 列）：复用每日练习同款深色低饱和渐变 + 右上角探头吉祥物 */}
        <div
          className={`relative md:col-span-5 flex flex-col justify-between rounded-3xl bg-gradient-to-br ${heroGradient} p-5 text-white shadow-[0_12px_32px_rgba(15,23,42,0.18)] sm:p-6`}
        >
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
            <div className="absolute -top-16 -right-12 h-56 w-56 rounded-full bg-white/5 blur-3xl" />
          </div>

          <div className="absolute -top-[44px] right-4 z-20 sm:-top-[54px] sm:right-5">
            <MascotSticker
              src={mascot.src.peek}
              alt={`${mascot.name}探头挂件`}
              interactive
              className="h-[62px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(15,23,42,0.28)] sm:h-[74px]"
            />
          </div>

          <div className="relative z-10 flex h-full flex-col justify-between gap-5">
            <div>
              {/* 顶部高对比度元数据胶囊 */}
              <div className="flex flex-wrap items-center gap-2 pr-14">
                <span className="inline-flex items-center rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white/95 ring-1 ring-white/15">
                  v{activeCourse?.version}
                </span>
                <span className="inline-flex items-center rounded-full bg-white/12 px-2.5 py-0.5 text-[11px] font-medium text-white/95 ring-1 ring-white/15 tabular-nums">
                  距考试剩 {pressure.daysRemaining} 天
                </span>
                <button
                  type="button"
                  onClick={() => setShowCourseInfo((v) => !v)}
                  title="查看课程排课与覆盖说明"
                  aria-expanded={showCourseInfo}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/12 text-white/90 ring-1 ring-white/15 transition hover:bg-white/20"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </div>

              <h2 className="mt-3.5 text-xl font-bold tracking-tight text-white">
                {activeCourse?.name}
              </h2>

              <p className="mt-2 text-xs leading-relaxed text-slate-300 tabular-nums">
                本科剩余未做 <strong className="font-semibold text-white">{pressure.unattemptedCount}</strong> 题 ·
                当前日均 <strong className="font-semibold text-white">{pressure.dailyAverage}</strong> 题
                {pressure.deferredPendingCount > 0 ? ` · 含顺延待补 ${pressure.deferredPendingCount} 题` : ''}
                {allowedChapterSet ? ' · 已学门控' : ''}
              </p>

              {showCourseInfo && (
                <div className="mt-3 rounded-xl border border-white/15 bg-black/25 p-3 text-xs leading-relaxed text-slate-200 backdrop-blur-xs">
                  <div className="font-semibold text-white">{activeCourse?.exam_window}</div>
                  <div className="mt-0.5 tabular-nums">
                    期末真题覆盖 {finalDone}/{finalTotal} 题
                  </div>
                  <div className="mt-0.5 text-slate-300">
                    {activeCourse?.schedule_note || '本地 IndexedDB 离线持久化'}
                  </div>
                </div>
              )}
            </div>

            {/* 底部 CTA */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setActiveView('daily')}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-slate-100 active:scale-[0.98]"
              >
                开始今日练习
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveView('mistakes')}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/20 tabular-nums"
              >
                复盘错题 ({mistakeCount})
              </button>
            </div>
          </div>
        </div>

        {/* 右上 2×2 四格指标卡（7 列）：清爽纯白卡片 + 彩色图标徽章 */}
        <div className="md:col-span-7 grid grid-cols-2 gap-3.5">
          {/* 1. 题库覆盖进度 */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-900 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">题库覆盖进度</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
                  <BookOpen className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-slate-900 tabular-nums dark:text-white">
                {doneCount}{' '}
                <span className="text-sm font-normal text-slate-400 dark:text-slate-500">/ {questions.length}</span>
              </div>
            </div>
            <div className="mt-3.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-sky-500 transition-all"
                  style={{ width: `${coveragePct}%` }}
                />
              </div>
            </div>
          </div>

          {/* 2. 已掌握题数 */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-900 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">已掌握题数</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-slate-900 tabular-nums dark:text-white">
                {masteredCount}
              </div>
            </div>
            <div className="mt-3">
              <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums dark:bg-emerald-950/50 dark:text-emerald-300">
                收藏好题：{favorites.length} 题
              </span>
            </div>
          </div>

          {/* 3. 待攻克错题 */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-900 sm:p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">待攻克错题</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
                  <Target className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-slate-900 tabular-nums dark:text-white">
                {mistakeCount}
              </div>
            </div>
            <div className="mt-3 text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400">
              累计作答：{attemptsDesc.length} 次
            </div>
          </div>

          {/* 4. 今日到期复习 */}
          <button
            type="button"
            onClick={() => setShowDueDrawer((v) => !v)}
            className="flex flex-col justify-between rounded-3xl border border-slate-100 bg-white p-4 text-left shadow-[0_2px_14px_rgba(15,23,42,0.04)] transition hover:border-amber-200 hover:shadow-[0_6px_22px_rgba(15,23,42,0.07)] active:scale-[0.99] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-800/70 sm:p-5"
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">今日到期复习</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
                  <Flame className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-slate-900 tabular-nums dark:text-white">
                {dueQuestions.length}
              </div>
            </div>
            <div className="mt-3 text-xs font-semibold text-amber-600 dark:text-amber-400">
              {dueQuestions.length > 0
                ? showDueDrawer
                  ? '点击收起复习队列'
                  : '点击立即开刷 →'
                : '今日复习已清零 🎉'}
            </div>
          </button>
        </div>
      </section>

      {/* 遗忘曲线「今日到期复习」展开区 */}
      {showDueDrawer && dueQuestions.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/40 p-5 dark:border-amber-800/60 dark:bg-amber-950/30">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-900 dark:text-amber-200">
              <Flame className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              遗忘曲线到期队列（共 {dueQuestions.length} 题，打卡后自动安排下次间隔）
            </h3>
            <button
              type="button"
              onClick={() => setShowDueDrawer(false)}
              className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-300"
            >
              收起
            </button>
          </div>
          <div className="space-y-3">
            {dueQuestions.slice(0, 10).map((q, idx) => (
              <QuestionCard
                key={q.id}
                question={q}
                indexNo={idx + 1}
                latestAttempt={latestMap.get(q.id)}
                isFavorite={favSet.has(q.id)}
                inBasket={basketSet.has(q.id)}
                onRecordResult={(res) => handleRecordResult(q.id, res, null)}
                onToggleFavorite={() => handleToggleFavorite(q.id)}
                onToggleBasket={() => handleToggleBasket(q.id)}
                onFindSimilar={() => openSimilar(q)}
              />
            ))}
          </div>
        </section>
      )}

      {/* 1.5 考试倒计时 + 近 14 天刷题热力图 */}
      <section className="grid grid-cols-1 gap-4 rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none sm:p-6 lg:grid-cols-12">
        {/* 左侧：课程考试倒计时（4 列） */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/50 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <CalendarDays className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
                考试倒计时
              </span>
              <button
                type="button"
                onClick={() => setEditingExamDate((v) => !v)}
                className="min-h-7 touch-manipulation rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {editingExamDate ? '完成' : examCountdown.status === 'unset' ? '设置日期' : '修改日期'}
              </button>
            </div>

            {!editingExamDate ? (
              <button
                type="button"
                onClick={() => setEditingExamDate(true)}
                className="mt-3 w-full touch-manipulation text-left transition hover:opacity-85"
              >
                {examCountdown.status === 'upcoming' && (
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400">距期末还有</span>
                    <span
                      className="text-3xl font-extrabold tabular-nums"
                      style={{ color: 'var(--course-accent-fg)' }}
                    >
                      {examCountdown.daysLeft}
                    </span>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">天</span>
                  </div>
                )}
                {examCountdown.status === 'today' && (
                  <div
                    className="text-xl font-extrabold"
                    style={{ color: 'var(--course-accent-fg)' }}
                  >
                    今天考试 · 沉着应考！
                  </div>
                )}
                {examCountdown.status === 'past' && (
                  <div className="text-base font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                    考试已过去 {Math.abs(examCountdown.daysLeft ?? 0)} 天
                  </div>
                )}
                {examCountdown.status === 'unset' && (
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    点击设置本课考试日期
                  </div>
                )}
              </button>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={coursePrefs.exam_date}
                  onChange={async (e) => {
                    if (!cid) return;
                    const nextDate = e.target.value;
                    await updateCourseStudyPrefs(cid, { exam_date: nextDate });
                    showToast(
                      nextDate ? `已设定考试日期：${nextDate}` : '已清除考试日期',
                      'success',
                    );
                  }}
                  className="min-h-9 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                {coursePrefs.exam_date && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!cid) return;
                      await updateCourseStudyPrefs(cid, { exam_date: '' });
                      setEditingExamDate(false);
                      showToast('已清除当前课程考试日期', 'info');
                    }}
                    className="min-h-9 touch-manipulation rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  >
                    清除
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 text-[11px] text-slate-500 dark:border-slate-700/70 dark:text-slate-400">
            <span className="truncate">
              {examCountdown.examDate
                ? `目标日：${examCountdown.examDate}`
                : activeCourse?.exam_window || '可随 .examhub-backup 同步'}
            </span>
            {examCountdown.examDate && activeCourse?.exam_window && (
              <span className="truncate text-slate-400 dark:text-slate-500">
                {activeCourse.exam_window}
              </span>
            )}
          </div>
        </div>

        {/* 右侧：近 14 天刷题热力图（8 列） */}
        <div className="flex flex-col justify-between gap-3 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                近 14 天刷题热力图
              </h3>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
                style={{
                  backgroundColor: 'var(--course-accent-soft)',
                  color: 'var(--course-accent-fg)',
                }}
              >
                <Flame className="h-3 w-3" />
                连续打卡 {heatmap.currentStreak} 天
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                近 14 天共 {heatmap.totalAttemptsInWindow} 题 ·{' '}
                {formatStudyDuration(heatmap.totalSecondsInWindow)}
              </span>
            </div>

            <div className="inline-flex rounded-full bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'course', label: '当前课程' },
                  { id: 'all', label: '全部课程' },
                ] as const
              ).map((opt) => {
                const active = heatmapScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setHeatmapScope(opt.id)}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--course-accent)',
                            color: 'var(--course-accent-contrast)',
                          }
                        : undefined
                    }
                    className={`min-h-7 touch-manipulation rounded-full px-3 py-0.5 text-[11px] font-semibold transition ${
                      active
                        ? 'shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 14 天日期色块网格（移动端 7x2，桌面端 14x1） */}
          <div className="grid grid-cols-7 gap-2 sm:grid-cols-14">
            {heatmap.cells.map((cell) => {
              const isSelected = activeHeatmapCell?.date === cell.date;
              const isToday = cell.date === todayYmd;
              const opacity = HEATMAP_LEVEL_OPACITY[cell.level];
              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => setSelectedHeatmapDate(cell.date)}
                  onMouseEnter={() => setHoveredHeatmapDate(cell.date)}
                  onMouseLeave={() => setHoveredHeatmapDate(null)}
                  title={`${cell.date} · ${cell.totalCount} 题 · 掌握率 ${cell.masteryRate}%`}
                  aria-label={`${cell.date} 作答 ${cell.totalCount} 题`}
                  className={`group flex flex-col items-center gap-1 rounded-xl p-1 touch-manipulation transition ${
                    isSelected
                      ? 'ring-2 ring-slate-400/70 dark:ring-slate-500'
                      : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div
                    style={
                      cell.level > 0
                        ? { backgroundColor: 'var(--course-accent)', opacity }
                        : undefined
                    }
                    className={`h-7 w-full rounded-lg border transition ${
                      cell.level === 0
                        ? 'border-slate-200/80 bg-slate-100 dark:border-slate-700/70 dark:bg-slate-800'
                        : 'border-transparent'
                    } ${isToday ? 'ring-1 ring-offset-1 ring-slate-400 dark:ring-offset-slate-900' : ''}`}
                  />
                  <span
                    className={`text-[10px] tabular-nums ${
                      isToday
                        ? 'font-bold text-slate-900 dark:text-slate-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {cell.date.slice(8)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 选中/悬浮日期明细 + 图例 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
            {activeHeatmapCell ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 tabular-nums dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {activeHeatmapCell.date}
                  {activeHeatmapCell.date === todayYmd ? '（今日）' : ''}
                </span>
                <span>
                  作答 <strong className="text-slate-900 dark:text-white">{activeHeatmapCell.totalCount}</strong> 题
                </span>
                <span>
                  掌握率 <strong className="text-slate-900 dark:text-white">{activeHeatmapCell.masteryRate}%</strong>
                </span>
                <span>
                  用时 <strong className="text-slate-900 dark:text-white">{formatStudyDuration(activeHeatmapCell.totalSeconds)}</strong>
                </span>
              </div>
            ) : (
              <span className="text-slate-400 dark:text-slate-500">点击或悬浮日期格查看当日明细</span>
            )}

            <div className="flex items-center gap-1 text-[10px] text-slate-400 dark:text-slate-500">
              <span>少</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  style={
                    lvl > 0
                      ? { backgroundColor: 'var(--course-accent)', opacity: HEATMAP_LEVEL_OPACITY[lvl] }
                      : undefined
                  }
                  className={`inline-block h-2.5 w-2.5 rounded-xs ${
                    lvl === 0 ? 'bg-slate-200 dark:bg-slate-800' : ''
                  }`}
                />
              ))}
              <span>多</span>
            </div>
          </div>
        </div>
      </section>

      {/* 二、日程区：常驻周排班（未配置时显示引导卡，已配置时显示 7 天日期条 + 双列日程卡 + 编辑入口） */}
      {scheduleProfile && activeScheduleDays.length > 0 ? (
        <section className="rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none sm:p-6">
          {/* 头部栏 */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <CalendarDays className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
                <span>
                  第 {currentScheduleWeek} 周 · {selectedWeekMonth}月
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {isOddWeek ? '单周' : '双周'}
                </span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {scheduleProfile.name} · 点左侧复选框一键打卡画横线，点任务名直跳当日练习卷。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setScheduleEditorTab('free');
                  setScheduleEditorOpen(true);
                }}
                className="inline-flex min-h-8 touch-manipulation items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                自由排课 / 导入课表
              </button>

              <WeekRangeInput
                week={currentScheduleWeek}
                minWeek={scheduleProfile.start_week}
                maxWeek={scheduleProfile.end_week}
                anchorWeek={SCHEDULE_ANCHOR_WEEK}
                anchorWeekStart={SCHEDULE_ANCHOR_MONDAY}
                weekStartsOn="mon"
                onChange={(w) => {
                  setScheduleWeek(w);
                  setFocusedDayKey(null);
                }}
              />
            </div>
          </div>

          {/* 顶部 7 天横向日期条 */}
          <div className="grid grid-cols-7 divide-x divide-slate-200/70 overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/40 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/40">
            {stripDates.map((item) => {
              const isFocused = item.targetDayKey !== null && focusedDayKey === item.targetDayKey;
              return (
                <button
                  key={item.label}
                  type="button"
                  disabled={!item.targetDayKey}
                  onClick={() => handleSelectStripDay(item.targetDayKey)}
                  className={`flex flex-col items-center justify-center gap-1 py-2.5 text-center transition ${
                    item.isToday
                      ? 'bg-blue-50/70 dark:bg-blue-950/40'
                      : isFocused
                        ? 'bg-slate-100/90 dark:bg-slate-800'
                        : 'hover:bg-white/90 dark:hover:bg-slate-800/70'
                  } disabled:cursor-default disabled:opacity-60`}
                >
                  <span
                    className={`text-[11px] font-medium ${
                      item.isToday ? 'font-semibold text-blue-700 dark:text-blue-300' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.label}
                  </span>
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-full text-xs tabular-nums transition ${
                      item.isToday
                        ? 'border-[1.5px] border-blue-600 bg-blue-50/90 font-bold text-blue-700 shadow-2xs dark:border-blue-400 dark:bg-blue-950/70 dark:text-blue-200'
                        : isFocused
                          ? 'bg-slate-900 font-semibold text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'font-semibold text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {item.date.getDate()}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 下方双列日程卡片网格 */}
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {activeScheduleDays.map((dayItem) => {
              const isToday =
                currentScheduleWeek === calendarWeek &&
                todayTokens.some((token) => dayItem.day.includes(token));
              const isFocused = focusedDayKey === dayItem.day;

              return (
                <div
                  key={dayItem.day}
                  ref={(el) => {
                    cardRefs.current[dayItem.day] = el;
                  }}
                  style={isToday ? { borderColor: 'var(--course-accent)' } : undefined}
                  className={`rounded-2xl p-4 transition ${
                    isToday
                      ? 'border-[1.5px] bg-blue-50/35 shadow-[0_4px_16px_-6px_rgba(37,99,235,0.16)] dark:bg-blue-950/25 dark:shadow-none'
                      : isFocused
                        ? 'border-[1.5px] border-blue-400/80 bg-blue-50/20 shadow-xs dark:bg-blue-950/20'
                        : 'border border-slate-200/80 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-800/50'
                  }`}
                >
                  {/* 卡顶：左对齐星期与空档摘要，右对齐预计耗时 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{dayItem.day}</span>
                        {isToday && (
                          <span
                            style={{
                              backgroundColor: 'var(--course-accent)',
                              color: 'var(--course-accent-contrast)',
                            }}
                            className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                          >
                            今日
                          </span>
                        )}
                      </div>
                      {dayItem.free_window && (
                        <div className="mt-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                          {dayItem.free_window}
                        </div>
                      )}
                      {dayItem.course_summary && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSummaryDays((prev) => ({
                              ...prev,
                              [dayItem.day]: !prev[dayItem.day],
                            }))
                          }
                          title="点击展开或收起完整课表文字"
                          className={`mt-0.5 block w-full text-left text-[11px] text-slate-500 transition hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 ${
                            expandedSummaryDays[dayItem.day] ? '' : 'line-clamp-1'
                          }`}
                        >
                          {dayItem.course_summary}
                        </button>
                      )}
                    </div>

                    <span className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                      约 {dayItem.total_minutes} 分钟
                    </span>
                  </div>

                  {/* 横向条状任务项 */}
                  <div className="mt-3 space-y-1.5">
                    {dayItem.slots.map((slot, idx) => {
                      const pid = planLookup.get(
                        `${slot.course_id}::W${currentScheduleWeek}::${slot.day_slot}`,
                      );
                      const status = pid ? progressMap.get(pid) ?? 'todo' : 'todo';
                      const isDone = status === 'graded';
                      const subjectColor = getSlotSubjectColor(slot.course_id, courseMap);

                      return (
                        <div
                          key={idx}
                          className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${
                            isDone
                              ? 'border-emerald-200 bg-emerald-50/60 text-slate-400 line-through dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-slate-500'
                              : 'border-slate-200/90 bg-white text-slate-800 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:border-slate-600'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            style={{ backgroundColor: subjectColor }}
                            className="w-1 self-stretch rounded-full opacity-85"
                          />
                          <input
                            type="checkbox"
                            checked={isDone}
                            disabled={!pid}
                            style={{ accentColor: subjectColor }}
                            onChange={async () => {
                              if (!pid) return;
                              await updatePlanStatus(
                                pid,
                                slot.course_id,
                                isDone ? 'todo' : 'graded',
                              );
                              showToast(
                                isDone ? `已取消 ${pid} 打卡` : `✅ 已打卡完成 ${pid}`,
                                'success',
                              );
                            }}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-slate-300"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (pid) jumpToPlan(slot.course_id, pid);
                              else showToast('请先导入对应学科课程包', 'error');
                            }}
                            className="min-w-0 flex-1 truncate text-left font-medium hover:text-blue-700"
                          >
                            {slot.label}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="rounded-3xl border border-dashed border-slate-200/90 bg-white/90 p-5 shadow-[0_2px_14px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900 dark:shadow-none sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <CalendarDays className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
                我的周排班
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                尚未设置周排班。可基于已装课程一键智能排班、导入高校 .ics / AI 截图课表，或自由编排每日任务。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setScheduleEditorTab('smart');
                  setScheduleEditorOpen(true);
                }}
                style={{
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }}
                className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-2xs transition hover:opacity-90"
              >
                <Wand2 className="h-3.5 w-3.5" />
                一键智能排班
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleEditorTab('import');
                  setScheduleEditorOpen(true);
                }}
                className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FileUp className="h-3.5 w-3.5" />
                导入课表
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleEditorTab('free');
                  setScheduleEditorOpen(true);
                }}
                className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                自由排课
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 三、章节目录：双列卡片 + 深色墨水质感 TideProgress + 已学进度门控 & 顺序校准快捷入口 */}
      <section className="rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">章节目录与掌握进度</h3>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              <Clock className="h-3.5 w-3.5" /> 共 {orderedChapters.length} 章
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOrderModal(true)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                hasCustomOrder
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              <ArrowDownUp className="h-3 w-3" />
              {hasCustomOrder ? '已校准章节顺序' : '校准章节顺序'}
            </button>

            <button
              type="button"
              onClick={async () => {
                if (!cid) return;
                const nextEnabled = !coursePrefs.progress_gate_enabled;
                let nextLearned = coursePrefs.learned_chapters;
                if (nextEnabled && nextLearned.length === 0 && orderedChapters.length > 0) {
                  const attemptedChapters = [
                    ...new Set(
                      questions
                        .filter((q) => latestMap.has(q.id))
                        .map((q) => q.chapter_no),
                    ),
                  ].sort((a, b) => a - b);
                  nextLearned =
                    attemptedChapters.length > 0
                      ? attemptedChapters
                      : orderedChapters
                          .slice(0, Math.max(1, Math.ceil(orderedChapters.length / 2)))
                          .map((c) => c.chapter_no);
                }
                await updateCourseStudyPrefs(cid, {
                  progress_gate_enabled: nextEnabled,
                  learned_chapters: nextLearned,
                });
                showToast(
                  nextEnabled
                    ? `已开启「已学进度门控」，点击下方章节可随时调整（已学 ${nextLearned.length} 章）`
                    : '已关闭进度门控，恢复全章节开放',
                  'success',
                );
              }}
              style={
                coursePrefs.progress_gate_enabled
                  ? {
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                coursePrefs.progress_gate_enabled
                  ? 'shadow-2xs'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {coursePrefs.progress_gate_enabled
                ? `已学门控：开（${coursePrefs.learned_chapters.length}/${orderedChapters.length} 章）`
                : '已学门控：关（全开放）'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {orderedChapters.map((ch) => {
            const chQs = questions.filter((q) => q.chapter_no === ch.chapter_no);
            const chMastered = chQs.filter(
              (q) => latestMap.get(q.id)?.result === 'correct',
            ).length;
            const chIssue = chQs.filter((q) => {
              const r = latestMap.get(q.id)?.result;
              return r && r !== 'correct';
            }).length;
            const pct = chQs.length > 0 ? Math.round((chMastered / chQs.length) * 100) : 0;
            const summaryText = ch.key_points_summary || ch.subtitle;
            const gateOn = coursePrefs.progress_gate_enabled;
            const isLearned = !gateOn || coursePrefs.learned_chapters.includes(ch.chapter_no);

            return (
              <div
                key={ch.key}
                className={`flex items-center gap-3.5 rounded-2xl border p-3.5 transition ${
                  isLearned
                    ? 'border-slate-200/80 bg-slate-50/55 hover:border-slate-300/80 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-slate-700 dark:hover:bg-slate-800'
                    : 'border-dashed border-slate-200 bg-slate-50/35 opacity-55 hover:opacity-85 dark:border-slate-800 dark:bg-slate-800/25'
                }`}
              >
                <TideProgress
                  value={pct}
                  size={58}
                  color={activeCourse?.color || courseTheme.tideInk}
                  label={`第 ${ch.chapter_no} 章掌握进度 ${pct}%`}
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      第 {ch.chapter_no} 章 · {ch.title}
                    </div>
                    {gateOn && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!cid) return;
                          const next = isLearned
                            ? coursePrefs.learned_chapters.filter((n) => n !== ch.chapter_no)
                            : [...coursePrefs.learned_chapters, ch.chapter_no].sort((a, b) => a - b);
                          void updateCourseStudyPrefs(cid, { learned_chapters: next });
                        }}
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                          isLearned
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'border border-slate-300 bg-white text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                        }`}
                      >
                        {isLearned ? '已学 ✓' : '未学·已过滤'}
                      </button>
                    )}
                  </div>
                  {summaryText && (
                    <div className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                      {summaryText}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-slate-600 tabular-nums dark:text-slate-300">
                      已掌握 {chMastered} / {chQs.length} 题
                    </span>
                    {chIssue > 0 && (
                      <span className="rounded-full border border-rose-200/70 bg-rose-50/90 px-2 py-0.5 text-[11px] font-medium text-rose-700 tabular-nums dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300">
                        错题 {chIssue}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 章节顺序校准轻量弹窗 */}
      {showOrderModal && activeCourse && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowOrderModal(false);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  校准章节顺序 · {activeCourse.name}
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  适配不同版次教材章节顺序，修改后立即保存并同步至全站题库、组卷与速查卡。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <ChapterOrderCalibrator
                courseId={cid}
                courseName={activeCourse.name}
                chapters={chapters}
                chapterOrder={coursePrefs.chapter_order}
                compact
              />
            </div>
          </div>
        </div>
      )}

      {scheduleEditorOpen && (
        <Suspense fallback={null}>
          <ScheduleEditorModal
            open={scheduleEditorOpen}
            initialTab={scheduleEditorTab}
            initialProfile={scheduleProfile ?? null}
            courses={courses}
            onClose={() => setScheduleEditorOpen(false)}
            onSaved={() => {
              setScheduleWeek(null);
              setFocusedDayKey(null);
            }}
            showToast={showToast}
          />
        </Suspense>
      )}

      {modals}
    </div>
  );
}

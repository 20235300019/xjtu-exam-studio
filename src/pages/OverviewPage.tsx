import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  Flame,
  Info,
  PackagePlus,
  Sparkles,
  Target,
} from 'lucide-react';
import { computeCoursePressureStats } from '@/core';
import { MascotSticker } from '@/components/mascot/MascotSticker';
import { getCourseMascot } from '@/components/mascot/mascot-config';
import { QuestionCard } from '@/components/question/QuestionCard';
import { TideProgress } from '@/components/ui/TideProgress';
import {
  WeekRangeInput,
  addDays,
  getShanghaiToday,
  getWeekStartDate,
  isSameDay,
} from '@/components/ui/WeekRangeInput';
import { useQuestionActions } from '@/hooks/useQuestionActions';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import {
  db,
  getLocalDateString,
  installCoursePack,
  loadScheduleProfile,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { InstalledCourseRecord, ScheduleDaySchema, ScheduleProfile } from '@/types';
import type { z } from 'zod';

type ScheduleDay = z.infer<typeof ScheduleDaySchema>;

interface CourseVisualTheme {
  heroBgClass: string;
  accentHex: string;
}

const LAKE_TODAY_COLOR = '#1E6B7B';
const TIDE_LAKE_COLOR = '#1B6B73';

const GLASS_ICON_BADGE =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white/18 text-white backdrop-blur-md';

function getCourseVisualTheme(
  course: Pick<InstalledCourseRecord, 'id' | 'short_name' | 'name'> | null | undefined,
): CourseVisualTheme {
  const key = `${course?.id ?? ''} ${course?.short_name ?? ''} ${course?.name ?? ''}`.toLowerCase();
  if (key.includes('chem') || key.includes('大化') || key.includes('化学')) {
    return {
      heroBgClass: 'bg-[#16423E]/42',
      accentHex: LAKE_TODAY_COLOR,
    };
  }
  if (key.includes('cs') || key.includes('大机基') || key.includes('机') || key.includes('c语言')) {
    return {
      heroBgClass: 'bg-[#1A3F52]/42',
      accentHex: LAKE_TODAY_COLOR,
    };
  }
  if (key.includes('linalg') || key.includes('线代')) {
    return {
      heroBgClass: 'bg-[#302D4F]/42',
      accentHex: LAKE_TODAY_COLOR,
    };
  }
  // 默认及高数 III：冰川深青蓝玻璃
  return {
    heroBgClass: 'bg-[#1B3A4B]/42',
    accentHex: LAKE_TODAY_COLOR,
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

export function OverviewPage() {
  const { activeCourseId, setActiveCourseId, setActiveView, jumpToPlan, showToast } = useAppStore();
  const [showDueDrawer, setShowDueDrawer] = useState(false);
  const [showCourseInfo, setShowCourseInfo] = useState(false);
  const [scheduleWeek, setScheduleWeek] = useState<number | null>(null);
  const [focusedDayKey, setFocusedDayKey] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const courses = useLiveQuery(() => db.courses.toArray(), [], []);
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? courses[0] ?? null;
  const cid = activeCourse?.id ?? '';

  const chapters = useLiveQuery(
    () => (cid ? db.chapters.where('course_id').equals(cid).sortBy('chapter_no') : []),
    [cid],
    [],
  );
  const questions = useLiveQuery(
    () => (cid ? db.questions.where('course_id').equals(cid).toArray() : []),
    [cid],
    [],
  );
  const attemptsDesc = useLiveQuery(
    async () => {
      if (!cid) return [];
      const list = await db.attempts.where('course_id').equals(cid).toArray();
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [cid],
    [],
  );
  const favorites = useLiveQuery(
    async () =>
      cid
        ? (await db.favorites.where('course_id').equals(cid).toArray()).filter((f) => !f.deleted_at)
        : [],
    [cid],
    [],
  );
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
  const scheduleProfile = useLiveQuery(() => loadScheduleProfile(), [], null);

  const favSet = useMemo(() => new Set(favorites.map((f) => f.question_id)), [favorites]);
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

  const handleLoadDemo = async () => {
    const res = await installCoursePack(DEMO_COURSE_PACK);
    setActiveCourseId(res.courseId);
    showToast(`已载入演示课程包（${res.counts.questions} 道示例题）`, 'success');
  };

  if (courses.length === 0) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="rounded-3xl bg-white p-8 text-center shadow-[0_2px_16px_rgba(15,23,42,0.05)]">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <Sparkles className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">欢迎使用 XJTU Exam Studio</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            本软件采用「空壳软件 + 课程包导入 + 本地离线库」架构，不内置任何版权题库。
            <br />
            你可以直接导入你的 <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.examhub</code>{' '}
            课程包与 <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.examhub-backup</code>{' '}
            进度包，或先一键体验 5 题演示包。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setActiveView('library')}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700"
            >
              <PackagePlus className="h-4 w-4" />
              导入 .examhub 课程包
            </button>
            <button
              type="button"
              onClick={handleLoadDemo}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Sparkles className="h-4 w-4 text-amber-500" />
              先试玩 5 题离线演示包
            </button>
          </div>
        </div>
      </div>
    );
  }

  let doneCount = 0;
  let masteredCount = 0;
  let mistakeCount = 0;
  let finalTotal = 0;
  let finalDone = 0;

  for (const q of questions) {
    const att = latestMap.get(q.id);
    if (q.exam_type === 'final') {
      finalTotal++;
      if (att) finalDone++;
    }
    if (att) {
      doneCount++;
      if (att.result === 'correct') masteredCount++;
      else mistakeCount++;
    }
  }

  const coveragePct = questions.length > 0 ? Math.round((doneCount / questions.length) * 100) : 0;
  const coursePlans = allPlans.filter((p) => p.course_id === cid);
  const pressure = computeCoursePressureStats({
    course: activeCourse,
    questions,
    plans: coursePlans,
    latestMap,
    deferredTasks: courseDeferredTasks,
    scheduleProfile,
  });
  const qMap = new Map(questions.map((q) => [q.id, q]));
  const dueQuestions = dueReviews
    .map((r) => qMap.get(r.question_id))
    .filter((q): q is NonNullable<typeof q> => Boolean(q));

  // 周排班与计划进度映射
  const planLookup = new Map<string, string>();
  for (const p of allPlans) {
    planLookup.set(`${p.course_id}::W${p.week_no}::${p.day_slot}`, p.id);
  }
  const progressMap = new Map(allPlanProgress.map((pp) => [pp.plan_id, pp.status]));

  const courseTheme = getCourseVisualTheme(activeCourse);
  const mascot = getCourseMascot(activeCourse);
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
    <div className="relative isolate space-y-6">
      {/* 一、全局自然风景固定背景（独立 <img> 标签避免 iPad Safari 拉伸 Bug，100% 清晰锐利） */}
      <div
        aria-hidden="true"
        className="no-print pointer-events-none fixed inset-0 -z-20 overflow-hidden"
      >
        <img
          src="/bg-scenery.jpg"
          alt=""
          draggable={false}
          className="h-full w-full select-none object-cover object-[50%_48%]"
        />
      </div>
      <div
        aria-hidden="true"
        className="no-print pointer-events-none fixed inset-0 -z-10 bg-gradient-to-b from-slate-900/20 via-transparent to-slate-900/25"
      />

      {/* 二、顶部 Bento 布局：贴合冰川雪峰与湖面色泽的液态玻璃卡片 */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* 左上学科主卡（5 列 · 冰川深青蓝低饱和玻璃） */}
        <div
          className={`liquid-glass relative overflow-hidden rounded-2xl md:col-span-5 flex flex-col justify-between p-5 sm:p-6 ${courseTheme.heroBgClass}`}
        >
          <div className="relative z-10 flex h-full flex-col justify-between gap-5">
            <div>
              {/* 顶部高透磨砂元数据胶囊 */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full border border-white/20 bg-white/14 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white/90 backdrop-blur-md">
                  v{activeCourse?.version}
                </span>
                <span className="inline-flex items-center rounded-full border border-white/20 bg-white/14 px-2.5 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-md tabular-nums">
                  距考试剩 {pressure.daysRemaining} 天
                </span>
                <button
                  type="button"
                  onClick={() => setShowCourseInfo((v) => !v)}
                  title="查看课程排课与覆盖说明"
                  aria-expanded={showCourseInfo}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/20 bg-white/14 text-white/90 backdrop-blur-md transition hover:bg-white/22"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </div>

              <h2 className="mt-3.5 text-xl font-bold tracking-tight text-white">
                {activeCourse?.name}
              </h2>

              <p className="mt-2 text-xs leading-relaxed text-white/75 tabular-nums">
                本科剩余未做 <strong className="font-semibold text-white">{pressure.unattemptedCount}</strong> 题 ·
                当前日均 <strong className="font-semibold text-white">{pressure.dailyAverage}</strong> 题
                {pressure.deferredPendingCount > 0 ? ` · 含顺延待补 ${pressure.deferredPendingCount} 题` : ''}
              </p>

              {showCourseInfo && (
                <div className="mt-3 rounded-xl border border-white/20 bg-slate-950/45 p-3 text-xs leading-relaxed text-white/85 backdrop-blur-md">
                  <div className="font-semibold text-white">{activeCourse?.exam_window}</div>
                  <div className="mt-0.5 tabular-nums">
                    期末真题覆盖 {finalDone}/{finalTotal} 题
                  </div>
                  <div className="mt-0.5 text-white/70">
                    {activeCourse?.schedule_note || '本地 IndexedDB 离线持久化'}
                  </div>
                </div>
              )}
            </div>

            {/* 底部 CTA + 大屏轻挂件 */}
            <div className="flex items-end justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveView('daily')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-4 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-white active:scale-[0.98]"
                >
                  开始今日练习
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('mistakes')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/14 px-4 py-2 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-white/22 tabular-nums"
                >
                  复盘错题 ({mistakeCount})
                </button>
              </div>

              <MascotSticker
                src={mascot.src.puzzle}
                alt={`${mascot.name}总览挂件`}
                className="hidden w-20 shrink-0 object-contain opacity-95 xl:block"
              />
            </div>
          </div>
        </div>

        {/* 右上 2×2 四格指标卡（7 列 · 风景取色液态玻璃） */}
        <div className="md:col-span-7 grid grid-cols-2 gap-3.5">
          {/* 1. 题库覆盖进度（雪山冷蓝玻璃） */}
          <div className="liquid-glass relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#24435C]/38 p-4 sm:p-5">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/85">题库覆盖进度</span>
                <span className={GLASS_ICON_BADGE}>
                  <BookOpen className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-white tabular-nums">
                {doneCount}{' '}
                <span className="text-sm font-normal text-white/70">/ {questions.length}</span>
              </div>
            </div>
            <div className="relative z-10 mt-3.5">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/22">
                <div
                  className="h-full rounded-full bg-sky-200/95 transition-all"
                  style={{ width: `${coveragePct}%` }}
                />
              </div>
            </div>
          </div>

          {/* 2. 已掌握题数（松石湖绿玻璃） */}
          <div className="liquid-glass relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#165054]/40 p-4 sm:p-5">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/85">已掌握题数</span>
                <span className={GLASS_ICON_BADGE}>
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-white tabular-nums">
                {masteredCount}
              </div>
            </div>
            <div className="relative z-10 mt-3">
              <span className="inline-flex items-center rounded-full border border-white/25 bg-white/16 px-2.5 py-0.5 text-[11px] font-medium text-teal-50 tabular-nums">
                收藏好题：{favorites.length} 题
              </span>
            </div>
          </div>

          {/* 3. 待攻克错题（暮色岩棕红玻璃） */}
          <div className="liquid-glass relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#5A323A]/42 p-4 sm:p-5">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/85">待攻克错题</span>
                <span className={GLASS_ICON_BADGE}>
                  <Target className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-white tabular-nums">
                {mistakeCount}
              </div>
            </div>
            <div className="relative z-10 mt-3 text-xs text-rose-100/90 tabular-nums">
              累计作答：{attemptsDesc.length} 次
            </div>
          </div>

          {/* 4. 今日到期复习（暖阳沙金玻璃） */}
          <button
            type="button"
            onClick={() => setShowDueDrawer((v) => !v)}
            className="liquid-glass relative flex flex-col justify-between overflow-hidden rounded-2xl bg-[#5E4B2C]/40 p-4 text-left transition hover:brightness-110 active:scale-[0.99] sm:p-5"
          >
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/85">今日到期复习</span>
                <span className={GLASS_ICON_BADGE}>
                  <Flame className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 text-3xl font-bold text-white tabular-nums">
                {dueQuestions.length}
              </div>
            </div>
            <div className="relative z-10 mt-3 text-xs font-medium text-amber-100">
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
        <section className="liquid-glass relative space-y-3 overflow-hidden rounded-2xl bg-amber-50/75 p-5">
          <div className="relative z-10 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
              <Flame className="h-4 w-4 text-amber-700" />
              遗忘曲线到期队列（共 {dueQuestions.length} 题，打卡后自动安排下次间隔）
            </h3>
            <button
              type="button"
              onClick={() => setShowDueDrawer(false)}
              className="text-xs font-semibold text-amber-800 hover:underline"
            >
              收起
            </button>
          </div>
          <div className="relative z-10 space-y-3">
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

      {/* 三、日程区：高透白液态玻璃容器 + 7 天日期条 + 双列日程卡 */}
      {scheduleProfile && activeScheduleDays.length > 0 && (
        <section className="liquid-glass relative overflow-hidden rounded-2xl bg-white/52 p-5 sm:p-6">
          <div className="relative z-10">
            {/* 头部栏 */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <CalendarDays className="h-4 w-4 text-[#1E6B7B]" />
                  <span>
                    第 {currentScheduleWeek} 周 · {selectedWeekMonth}月
                  </span>
                  <span className="rounded-full border border-white/55 bg-white/60 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    {isOddWeek ? '单周' : '双周'}
                  </span>
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  {scheduleProfile.name} · 点左侧复选框一键打卡画横线，点任务名直跳当日练习卷。
                </p>
              </div>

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

            {/* 顶部 7 天横向日期条 */}
            <div className="grid grid-cols-7 divide-x divide-white/50 overflow-hidden rounded-2xl border border-white/50 bg-white/45">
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
                        ? 'bg-[#1E6B7B]/12'
                        : isFocused
                          ? 'bg-white/65'
                          : 'hover:bg-white/60'
                    } disabled:cursor-default disabled:opacity-60`}
                  >
                    <span
                      className={`text-[11px] font-medium ${
                        item.isToday ? 'font-semibold text-[#15525F]' : 'text-slate-600'
                      }`}
                    >
                      {item.label}
                    </span>
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-xs tabular-nums transition ${
                        item.isToday
                          ? 'border-[1.5px] border-[#1E6B7B] bg-[#1E6B7B]/15 font-bold text-[#15525F] shadow-2xs'
                          : isFocused
                            ? 'bg-slate-900 font-semibold text-white'
                            : 'font-semibold text-slate-900'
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
                    className={`rounded-2xl p-4 transition ${
                      isToday
                        ? 'border-[1.5px] border-[#1E6B7B] bg-[#1E6B7B]/10 shadow-[0_6px_18px_-6px_rgba(30,107,123,0.22)]'
                        : isFocused
                          ? 'border-[1.5px] border-[#1E6B7B]/70 bg-white/60 shadow-xs'
                          : 'border border-white/50 bg-white/45'
                    }`}
                  >
                    {/* 卡顶：左对齐星期与空档摘要，右对齐预计耗时 */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">{dayItem.day}</span>
                          {isToday && (
                            <span className="rounded-full bg-[#1E6B7B] px-2 py-0.5 text-[10px] font-bold text-white">
                              今日
                            </span>
                          )}
                        </div>
                        {dayItem.free_window ? (
                          <div className="mt-0.5 text-[11px] font-semibold text-[#15525F]">
                            {dayItem.free_window}
                          </div>
                        ) : (
                          dayItem.course_summary && (
                            <div className="mt-0.5 text-[11px] text-slate-600">
                              {dayItem.course_summary}
                            </div>
                          )
                        )}
                        {dayItem.free_window && dayItem.course_summary && (
                          <div className="mt-0.5 text-[11px] text-slate-600">
                            {dayItem.course_summary}
                          </div>
                        )}
                      </div>

                      <span className="shrink-0 rounded-full border border-white/60 bg-white/60 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums">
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
                                ? 'border-emerald-200/80 bg-emerald-50/75 text-slate-500 line-through'
                                : 'border-white/60 bg-white/65 text-slate-900 hover:bg-white/80'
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
                              className="min-w-0 flex-1 truncate text-left font-medium hover:text-[#1E6B7B]"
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
          </div>
        </section>
      )}

      {/* 四、章节目录：高透白液态玻璃容器 + 双列卡片 + 深松石青 TideProgress */}
      <section className="liquid-glass relative overflow-hidden rounded-2xl bg-white/52 p-5 sm:p-6">
        <div className="relative z-10">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">章节目录与掌握进度</h3>
            <span className="inline-flex items-center gap-1 text-xs text-slate-600 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-[#1E6B7B]" /> 共 {chapters.length} 章
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {chapters.map((ch) => {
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

              return (
                <div
                  key={ch.key}
                  className="flex items-center gap-3.5 rounded-2xl border border-white/50 bg-white/45 p-3.5 transition hover:bg-white/60"
                >
                  <TideProgress
                    value={pct}
                    size={58}
                    color={TIDE_LAKE_COLOR}
                    label={`第 ${ch.chapter_no} 章掌握进度 ${pct}%`}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-slate-900">
                      第 {ch.chapter_no} 章 · {ch.title}
                    </div>
                    {summaryText && (
                      <div className="mt-0.5 line-clamp-1 text-xs text-slate-600">
                        {summaryText}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-slate-700 tabular-nums">
                        已掌握 {chMastered} / {chQs.length} 题
                      </span>
                      {chIssue > 0 && (
                        <span className="rounded-full border border-rose-200/80 bg-rose-50/90 px-2 py-0.5 text-[11px] font-medium text-rose-700 tabular-nums">
                          错题 {chIssue}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {modals}
    </div>
  );
}

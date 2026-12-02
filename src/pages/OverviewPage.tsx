import { useMemo, useState } from 'react';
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
import { QuestionCard } from '@/components/question/QuestionCard';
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
import type { ScheduleProfile } from '@/types';

/** 根据排班记录时间推算当前自然日历对应的周次 */
function computeCalendarScheduleWeek(profile: ScheduleProfile | null | undefined): number {
  if (!profile) return 1;
  const baseWeek = profile.current_week || profile.start_week || 1;
  if (!profile.updated_at) return baseWeek;
  const baseDate = new Date(profile.updated_at);
  if (Number.isNaN(baseDate.getTime())) return baseWeek;

  const getMondayMs = (d: Date) => {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = (copy.getDay() + 6) % 7;
    copy.setDate(copy.getDate() - day);
    return copy.getTime();
  };
  const diffWeeks = Math.round(
    (getMondayMs(new Date()) - getMondayMs(baseDate)) / (7 * 86_400_000),
  );
  const estimated = baseWeek + Math.max(0, diffWeeks);
  return Math.min(profile.end_week || estimated, Math.max(profile.start_week || 1, estimated));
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

export function OverviewPage() {
  const { activeCourseId, setActiveCourseId, setActiveView, jumpToPlan, showToast } = useAppStore();
  const [showDueDrawer, setShowDueDrawer] = useState(false);
  const [showCourseInfo, setShowCourseInfo] = useState(false);
  const [scheduleWeek, setScheduleWeek] = useState<number | null>(null);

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
      return rows.filter((r) => r.due_date <= today).sort((a, b) => a.due_date.localeCompare(b.due_date));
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
            课程包与 <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.examhub-backup</code> 进度包，或先一键体验 5 题演示包。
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

  const calendarWeek = computeCalendarScheduleWeek(scheduleProfile);
  const currentScheduleWeek = scheduleWeek ?? calendarWeek;
  const isOddWeek = currentScheduleWeek % 2 === 1;
  const activeScheduleDays = scheduleProfile
    ? isOddWeek || !scheduleProfile.even_days?.length
      ? scheduleProfile.odd_days
      : scheduleProfile.even_days
    : [];
  const todayTokens = WEEKDAY_TOKENS[new Date().getDay()] ?? [];

  return (
    <div className="space-y-6">
      {/* 顶部课程概览卡片（瘦身信息 + 右侧平衡挂件 /mascot/overview.png） */}
      <div className="relative flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-block h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: activeCourse?.color || '#2563eb' }}
              />
              <h2 className="text-lg font-bold text-slate-900">{activeCourse?.name}</h2>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
                v{activeCourse?.version}
              </span>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowCourseInfo((v) => !v)}
                  title="查看课程排课与覆盖说明"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition hover:bg-blue-50 hover:text-blue-600"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                {showCourseInfo && (
                  <div className="absolute top-8 left-0 z-20 w-72 rounded-2xl bg-white p-3 text-xs leading-relaxed text-slate-600 shadow-lg ring-1 ring-slate-900/5">
                    <div className="font-semibold text-slate-800">{activeCourse?.exam_window}</div>
                    <div className="mt-0.5">
                      期末真题覆盖 {finalDone}/{finalTotal} 题
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      {activeCourse?.schedule_note || '本地 IndexedDB 离线持久化'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <p className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-full bg-blue-50/80 px-3 py-1 text-xs font-medium text-blue-700">
              <span>
                距考试剩 <strong>{pressure.daysRemaining}</strong> 天 · 本科剩余未做{' '}
                <strong>{pressure.unattemptedCount}</strong> 题（当前日均{' '}
                <strong>{pressure.dailyAverage}</strong> 题
                {pressure.deferredPendingCount > 0 ? ` · 含顺延待补 ${pressure.deferredPendingCount} 题` : ''}）
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveView('daily')}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700"
            >
              开始今日练习
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveView('mistakes')}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#F4F6F8] px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-200/70"
            >
              复盘错题 ({mistakeCount})
            </button>
          </div>
        </div>

        <MascotSticker
          src="/mascot/overview.png"
          alt="总览挂件"
          className="hidden shrink-0 self-end object-contain sm:block sm:w-28 md:w-32"
        />
      </div>

      {/* 4 宫格关键指标 */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <div className="rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>题库覆盖进度</span>
            <BookOpen className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {doneCount}{' '}
            <span className="text-sm font-normal text-slate-400">/ {questions.length}</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-blue-600" style={{ width: `${coveragePct}%` }} />
          </div>
        </div>

        <div className="rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>已掌握题数</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">{masteredCount}</div>
          <div className="mt-1 text-xs text-slate-500">收藏好题：{favorites.length} 题</div>
        </div>

        <div className="rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>待攻克错题</span>
            <Target className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-600">{mistakeCount}</div>
          <div className="mt-1 text-xs text-slate-500">累计作答：{attemptsDesc.length} 次</div>
        </div>

        <button
          type="button"
          onClick={() => setShowDueDrawer((v) => !v)}
          className="rounded-3xl bg-gradient-to-br from-amber-50/90 to-orange-50/50 p-5 text-left shadow-[0_2px_14px_rgba(245,158,11,0.08)] transition hover:shadow-[0_6px_20px_rgba(245,158,11,0.12)]"
        >
          <div className="flex items-center justify-between text-xs text-amber-800">
            <span>今日到期复习</span>
            <Flame className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-600">{dueQuestions.length}</div>
          <div className="mt-1 text-xs font-medium text-amber-700">
            {dueQuestions.length > 0
              ? showDueDrawer
                ? '点击收起复习队列'
                : '点击立即开刷 →'
              : '今日复习已清零 🎉'}
          </div>
        </button>
      </div>

      {/* 遗忘曲线「今日到期复习」展开区 */}
      {showDueDrawer && dueQuestions.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/40 p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
              <Flame className="h-4 w-4 text-amber-600" />
              遗忘曲线到期队列（共 {dueQuestions.length} 题，打卡后自动安排下次间隔）
            </h3>
            <button
              type="button"
              onClick={() => setShowDueDrawer(false)}
              className="text-xs font-semibold text-amber-700 hover:underline"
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

      {/* 个人单双周排班打卡视图（导入排班档案后自动展示） */}
      {scheduleProfile && activeScheduleDays.length > 0 && (
        <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <CalendarDays className="h-4 w-4 text-blue-600" />
                {scheduleProfile.name} · 第 {currentScheduleWeek} 周（{isOddWeek ? '单周' : '双周'}）
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                点左侧复选框直接打卡画横线，点任务名称直跳当日练习卷。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {Array.from(
                { length: Math.max(1, scheduleProfile.end_week - scheduleProfile.start_week + 1) },
                (_, i) => scheduleProfile.start_week + i,
              ).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setScheduleWeek(w)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    currentScheduleWeek === w
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  W{w}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {activeScheduleDays.map((dayItem) => {
              const isToday =
                currentScheduleWeek === calendarWeek &&
                todayTokens.some((token) => dayItem.day.includes(token));
              return (
                <div
                  key={dayItem.day}
                  className={`rounded-2xl p-3.5 transition ${
                    isToday
                      ? 'bg-blue-50/30 ring-2 ring-blue-500/40'
                      : 'border border-slate-200/80 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900">{dayItem.day}</span>
                      {isToday && (
                        <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          今日
                        </span>
                      )}
                    </div>
                    <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500">
                      约 {dayItem.total_minutes} 分钟
                    </span>
                  </div>
                {dayItem.course_summary && (
                  <div className="mt-1 text-[11px] text-slate-500">{dayItem.course_summary}</div>
                )}
                {dayItem.free_window && (
                  <div className="mt-0.5 text-[11px] font-medium text-blue-700">
                    空档：{dayItem.free_window}
                  </div>
                )}

                <div className="mt-2.5 space-y-1.5">
                  {dayItem.slots.map((slot, idx) => {
                    const pid = planLookup.get(
                      `${slot.course_id}::W${currentScheduleWeek}::${slot.day_slot}`,
                    );
                    const status = pid ? progressMap.get(pid) ?? 'todo' : 'todo';
                    const isDone = status === 'graded';

                    return (
                      <div
                        key={idx}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                          isDone
                            ? 'border-emerald-200 bg-emerald-50/60 text-slate-400 line-through'
                            : 'border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isDone}
                          disabled={!pid}
                          onChange={async () => {
                            if (!pid) return;
                            await updatePlanStatus(
                              pid,
                              slot.course_id,
                              isDone ? 'todo' : 'graded',
                            );
                            showToast(isDone ? `已取消 ${pid} 打卡` : `✅ 已打卡完成 ${pid}`, 'success');
                          }}
                          className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (pid) jumpToPlan(slot.course_id, pid);
                            else showToast('请先导入对应学科课程包', 'error');
                          }}
                          className="flex-1 text-left font-medium hover:text-blue-700"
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
      )}

      {/* 章节进度清单 */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">章节目录与掌握进度</h3>
          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
            <Clock className="h-3.5 w-3.5" /> 共 {chapters.length} 章
          </span>
        </div>

        <div className="space-y-3">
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

            return (
              <div
                key={ch.key}
                className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      第 {ch.chapter_no} 章 · {ch.title}
                    </div>
                    {ch.subtitle && <div className="text-xs text-slate-500">{ch.subtitle}</div>}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-slate-600">
                      共 {chQs.length} 题
                    </span>
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                      已掌握 {chMastered}
                    </span>
                    {chIssue > 0 && (
                      <span className="rounded-md bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                        错题 {chIssue}
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {modals}
    </div>
  );
}

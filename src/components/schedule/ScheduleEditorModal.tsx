import { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileUp,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildAiTimetablePrompt,
  generateSmartScheduleFromCourses,
  parseAiScheduleJson,
  parseIcsTimetable,
  WEEKDAY_NAMES,
  type IcsTimetableResult,
  type ScheduleIntensity,
} from '@/core';
import { launchAiTarget } from '@/services/ai-launcher';
import { loadAppSettings, nowIso, saveScheduleProfile } from '@/storage';
import type {
  InstalledCourseRecord,
  ScheduleDaySchema,
  ScheduleProfile,
  ScheduleSlotSchema,
} from '@/types';
import type { z } from 'zod';

type ScheduleDay = z.infer<typeof ScheduleDaySchema>;
type ScheduleSlot = z.infer<typeof ScheduleSlotSchema>;

export type ScheduleEditorTab = 'free' | 'import' | 'smart';

interface ScheduleEditorModalProps {
  open: boolean;
  initialTab?: ScheduleEditorTab;
  initialProfile: ScheduleProfile | null;
  courses: InstalledCourseRecord[];
  onClose: () => void;
  onSaved: (profile: ScheduleProfile) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const DAY_SLOT_OPTIONS = ['D1', 'D2', 'D3', 'D4', 'D5', 'WE', 'MOCK'] as const;

function createEmptyWeekDays(): ScheduleDay[] {
  return WEEKDAY_NAMES.map((day, idx) => ({
    day,
    course_summary: '',
    free_window: idx >= 5 ? '周末整块复习时间' : '晚间 / 空课时段',
    total_minutes: 0,
    slots: [],
  }));
}

function normalizeDraftProfile(
  profile: ScheduleProfile | null,
  courses: InstalledCourseRecord[],
): ScheduleProfile {
  if (profile && profile.odd_days.length > 0) {
    return {
      ...profile,
      odd_days: profile.odd_days.map((d) => ({
        ...d,
        slots: d.slots.map((s) => ({ ...s })),
      })),
      even_days: profile.even_days?.map((d) => ({
        ...d,
        slots: d.slots.map((s) => ({ ...s })),
      })),
    };
  }
  return {
    name: courses.length > 0 ? `我的周排班（${courses.length} 门课）` : '我的周排班',
    start_week: 1,
    end_week: 16,
    current_week: 1,
    odd_days: createEmptyWeekDays(),
    updated_at: nowIso(),
  };
}

function formatSlotDefaultLabel(
  course: InstalledCourseRecord | undefined,
  daySlot: string,
): string {
  const cname = course?.short_name || course?.name || '未选课程';
  if (daySlot === 'WE') return `${cname} · 周末查漏补缺`;
  if (daySlot === 'MOCK') return `${cname} · 模拟套卷`;
  const m = daySlot.match(/^D(\d+)$/);
  if (m) return `${cname} · Day ${m[1]}`;
  return `${cname} · ${daySlot}`;
}

export function ScheduleEditorModal({
  open,
  initialTab = 'free',
  initialProfile,
  courses,
  onClose,
  onSaved,
  showToast,
}: ScheduleEditorModalProps) {
  const [tab, setTab] = useState<ScheduleEditorTab>(initialTab);
  const [draft, setDraft] = useState<ScheduleProfile>(() =>
    normalizeDraftProfile(initialProfile, courses),
  );
  const [editingParity, setEditingParity] = useState<'odd' | 'even'>('odd');
  const [saving, setSaving] = useState(false);

  // 智能排班 Tab 状态
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>(() =>
    courses.map((c) => c.id),
  );
  const [intensity, setIntensity] = useState<ScheduleIntensity>('balanced');
  const [smartEvenOdd, setSmartEvenOdd] = useState<boolean>(
    Boolean(initialProfile?.even_days && initialProfile.even_days.length > 0),
  );

  // 导入课表 Tab 状态
  const icsInputRef = useRef<HTMLInputElement | null>(null);
  const [icsResult, setIcsResult] = useState<IcsTimetableResult | null>(null);
  const [aiJsonText, setAiJsonText] = useState('');
  const [aiParseError, setAiParseError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setDraft(normalizeDraftProfile(initialProfile, courses));
    setEditingParity('odd');
    setSelectedCourseIds(courses.map((c) => c.id));
    setSmartEvenOdd(Boolean(initialProfile?.even_days && initialProfile.even_days.length > 0));
    setAiParseError('');
  }, [open, initialTab, initialProfile, courses]);

  if (!open) return null;

  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const hasEvenDays = Boolean(draft.even_days && draft.even_days.length > 0);
  const activeDays: ScheduleDay[] =
    editingParity === 'even' && draft.even_days?.length ? draft.even_days : draft.odd_days;

  const updateActiveDays = (updater: (days: ScheduleDay[]) => ScheduleDay[]) => {
    setDraft((prev) => {
      if (editingParity === 'even' && prev.even_days?.length) {
        return { ...prev, even_days: updater(prev.even_days) };
      }
      return { ...prev, odd_days: updater(prev.odd_days) };
    });
  };

  const handleToggleEvenOdd = (enabled: boolean) => {
    setDraft((prev) => {
      if (enabled) {
        const cloned = prev.odd_days.map((d) => ({
          ...d,
          slots: d.slots.map((s) => ({ ...s })),
        }));
        return { ...prev, even_days: prev.even_days?.length ? prev.even_days : cloned };
      }
      const next = { ...prev };
      delete next.even_days;
      return next;
    });
    if (!enabled) setEditingParity('odd');
  };

  const handleAddSlot = (dayIdx: number) => {
    if (courses.length === 0) {
      showToast('请先导入至少一门课程包后再添加复习任务', 'info');
      return;
    }
    const dayObj = activeDays[dayIdx];
    const isWeekend = dayIdx >= 5 || dayObj.day.includes('六') || dayObj.day.includes('日');
    // 自动挑选一个尚未在本天出现的课程，若都已出现则默认第一门
    const existingCids = new Set(dayObj.slots.map((s) => s.course_id));
    const pickedCourse = courses.find((c) => !existingCids.has(c.id)) ?? courses[0];
    // 统计该课程本周已排的 D 槽位数，推算下一个 day_slot
    const existingSlotCount = activeDays.reduce(
      (acc, d) =>
        acc + d.slots.filter((s) => s.course_id === pickedCourse.id && s.day_slot.startsWith('D')).length,
      0,
    );
    const defaultSlot = isWeekend
      ? 'WE'
      : `D${Math.min(5, Math.max(1, existingSlotCount + 1))}`;

    const newSlot: ScheduleSlot = {
      course_id: pickedCourse.id,
      day_slot: defaultSlot,
      label: formatSlotDefaultLabel(pickedCourse, defaultSlot),
    };
    const addMins = isWeekend ? pickedCourse.weekend_minutes || 60 : pickedCourse.weekday_minutes || 45;

    updateActiveDays((days) =>
      days.map((d, idx) =>
        idx === dayIdx
          ? {
              ...d,
              slots: [...d.slots, newSlot],
              total_minutes: (d.total_minutes || 0) + addMins,
            }
          : d,
      ),
    );
  };

  const handleUpdateSlot = (
    dayIdx: number,
    slotIdx: number,
    patch: Partial<ScheduleSlot>,
    autoUpdateLabel = false,
  ) => {
    updateActiveDays((days) =>
      days.map((d, idx) => {
        if (idx !== dayIdx) return d;
        const nextSlots = d.slots.map((s, sIdx) => {
          if (sIdx !== slotIdx) return s;
          const merged = { ...s, ...patch };
          if (autoUpdateLabel) {
            merged.label = formatSlotDefaultLabel(courseMap.get(merged.course_id), merged.day_slot);
          }
          return merged;
        });
        return { ...d, slots: nextSlots };
      }),
    );
  };

  const handleMoveSlot = (dayIdx: number, slotIdx: number, dir: -1 | 1) => {
    updateActiveDays((days) =>
      days.map((d, idx) => {
        if (idx !== dayIdx) return d;
        const target = slotIdx + dir;
        if (target < 0 || target >= d.slots.length) return d;
        const nextSlots = [...d.slots];
        [nextSlots[slotIdx], nextSlots[target]] = [nextSlots[target], nextSlots[slotIdx]];
        return { ...d, slots: nextSlots };
      }),
    );
  };

  const handleRemoveSlot = (dayIdx: number, slotIdx: number) => {
    updateActiveDays((days) =>
      days.map((d, idx) => {
        if (idx !== dayIdx) return d;
        const removed = d.slots[slotIdx];
        const c = removed ? courseMap.get(removed.course_id) : undefined;
        const minusMins =
          removed?.day_slot === 'WE' ? c?.weekend_minutes || 60 : c?.weekday_minutes || 45;
        return {
          ...d,
          slots: d.slots.filter((_, sIdx) => sIdx !== slotIdx),
          total_minutes: Math.max(0, (d.total_minutes || 0) - minusMins),
        };
      }),
    );
  };

  const handleIcsFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseIcsTimetable(text);
      if (parsed.eventCount === 0) {
        showToast('未在 .ics 文件中识别到课程事件，请确认文件格式', 'error');
        return;
      }
      setIcsResult(parsed);
      showToast(`已识别 ${parsed.eventCount} 条课表日程，可点击下方按钮生成避开满课日的排班`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取 .ics 文件失败', 'error');
    } finally {
      if (icsInputRef.current) icsInputRef.current.value = '';
    }
  };

  const handleGenerateFromIcs = () => {
    if (!icsResult) return;
    const targetCourses =
      selectedCourseIds.length > 0
        ? courses.filter((c) => selectedCourseIds.includes(c.id))
        : courses;
    const generated = generateSmartScheduleFromCourses(targetCourses, {
      name: '课表空档智能排班',
      startWeek: draft.start_week,
      endWeek: draft.end_week,
      currentWeek: draft.current_week,
      enableEvenOdd: smartEvenOdd,
      intensity,
      busyDays: icsResult.days.map((d) => ({
        dayIndex: d.dayIndex,
        busyScore: d.courses.length,
        course_summary: d.course_summary,
        free_window: d.free_window,
      })),
    });
    setDraft(generated);
    setEditingParity('odd');
    setTab('free');
    showToast('已根据 .ics 课表空档生成排班，可在「自由排课」中继续微调后保存', 'success');
  };

  const handleCopyPromptAndLaunchAi = async (launch: boolean) => {
    const prompt = buildAiTimetablePrompt(courses);
    try {
      await navigator.clipboard.writeText(prompt);
      if (!launch) {
        showToast('已复制课表识别提示词，请配合课表截图发给 AI', 'success');
        return;
      }
      const settings = await loadAppSettings();
      const res = launchAiTarget(settings, {
        onFallbackHint: (msg) => showToast(msg, 'info'),
      });
      if (res.launched) {
        showToast(`提示词已复制，正在打开「${res.target.label}」...`, 'success');
      }
    } catch {
      showToast('剪贴板写入失败，请检查浏览器权限', 'error');
    }
  };

  const handleParseAiJson = () => {
    setAiParseError('');
    const result = parseAiScheduleJson(aiJsonText, courses);
    if (!result.ok) {
      setAiParseError(result.error);
      return;
    }
    setDraft(result.profile);
    setEditingParity('odd');
    setTab('free');
    if (result.warnings.length > 0) {
      showToast(`已导入排班（${result.warnings[0]}）`, 'info');
    } else {
      showToast('已成功解析 AI 排班，请检查后点击「保存周排班」', 'success');
    }
  };

  const handleGenerateSmart = () => {
    const picked = courses.filter((c) => selectedCourseIds.includes(c.id));
    if (picked.length === 0) {
      showToast('请至少勾选一门已安装课程', 'error');
      return;
    }
    const generated = generateSmartScheduleFromCourses(picked, {
      name: draft.name || `智能周排班（${picked.length} 门课）`,
      startWeek: draft.start_week,
      endWeek: draft.end_week,
      currentWeek: draft.current_week,
      enableEvenOdd: smartEvenOdd,
      intensity,
    });
    setDraft(generated);
    setEditingParity('odd');
    setTab('free');
    showToast('已生成均衡周排班，可自由微调后保存', 'success');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const normalized: ScheduleProfile = {
        ...draft,
        name: draft.name.trim() || '我的周排班',
        start_week: Math.max(1, draft.start_week || 1),
        end_week: Math.max(draft.start_week || 1, draft.end_week || 16),
        current_week: Math.min(
          Math.max(draft.start_week || 1, draft.end_week || 16),
          Math.max(draft.start_week || 1, draft.current_week || 1),
        ),
        updated_at: nowIso(),
      };
      await saveScheduleProfile(normalized);
      onSaved(normalized);
      showToast('周排班已保存并同步到本地', 'success');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存排班失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-slate-900/55 p-3 backdrop-blur-xs sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="周排班编辑与课表导入"
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 头部标题 + 标签页 */}
        <div className="border-b border-slate-100 px-5 pt-4 pb-3 dark:border-slate-800 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <CalendarDays className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
                周排班编辑器 &amp; 课表导入
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                支持自由编排周一至周日复习任务、导入高校 .ics 课表或 AI 截图识别课表。
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="关闭弹窗"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(
              [
                { id: 'free', label: '自由排课', icon: CalendarDays },
                { id: 'import', label: '导入课表 (.ics / AI 截图)', icon: FileUp },
                { id: 'smart', label: '一键智能排班', icon: Wand2 },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--course-accent)',
                          color: 'var(--course-accent-contrast)',
                        }
                      : undefined
                  }
                  className={`inline-flex min-h-8 touch-manipulation items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'shadow-2xs'
                      : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 主体内容区 */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          {tab === 'free' && (
            <div className="space-y-4">
              {/* 全局排班元信息 */}
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/50 sm:grid-cols-12">
                <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300 sm:col-span-5">
                  <span>排班方案名称</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="例如：大二上期末冲刺排班"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300 sm:col-span-2">
                  <span>起始周</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={draft.start_week}
                    onChange={(e) =>
                      setDraft({ ...draft, start_week: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-center text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300 sm:col-span-2">
                  <span>结束周</span>
                  <input
                    type="number"
                    min={draft.start_week}
                    max={30}
                    value={draft.end_week}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        end_week: Math.max(draft.start_week, Number(e.target.value) || 16),
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-center text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300 sm:col-span-3">
                  <span>当前周次</span>
                  <input
                    type="number"
                    min={draft.start_week}
                    max={draft.end_week}
                    value={draft.current_week}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        current_week: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-center text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-700/70">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={hasEvenDays}
                      onChange={(e) => handleToggleEvenOdd(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>区分单周 / 双周排班</span>
                  </label>

                  {hasEvenDays && (
                    <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 dark:bg-slate-900">
                      {(
                        [
                          { id: 'odd', label: '编辑单周 (W1, W3...)' },
                          { id: 'even', label: '编辑双周 (W2, W4...)' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setEditingParity(p.id)}
                          className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition ${
                            editingParity === p.id
                              ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 周一~周日卡片编辑 */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {activeDays.map((dayObj, dayIdx) => (
                  <div
                    key={`${editingParity}-${dayObj.day}-${dayIdx}`}
                    className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {dayObj.day}
                        </span>
                        <label className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>预计</span>
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={dayObj.total_minutes}
                            onChange={(e) => {
                              const mins = Math.max(0, Number(e.target.value) || 0);
                              updateActiveDays((days) =>
                                days.map((d, idx) =>
                                  idx === dayIdx ? { ...d, total_minutes: mins } : d,
                                ),
                              );
                            }}
                            className="w-14 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-center font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          />
                          <span>分钟</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        <input
                          type="text"
                          value={dayObj.free_window}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateActiveDays((days) =>
                              days.map((d, idx) => (idx === dayIdx ? { ...d, free_window: val } : d)),
                            );
                          }}
                          placeholder="空档备注（如 晚间 19:00-21:00）"
                          className="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        />
                        <input
                          type="text"
                          value={dayObj.course_summary}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateActiveDays((days) =>
                              days.map((d, idx) =>
                                idx === dayIdx ? { ...d, course_summary: val } : d,
                              ),
                            );
                          }}
                          placeholder="课表摘要（可选）"
                          className="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        />
                      </div>

                      {/* 任务槽位列表 */}
                      <div className="space-y-1.5 pt-1">
                        {dayObj.slots.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-slate-200 py-2.5 text-center text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
                            当日暂无复习任务（休息 / 缓冲）
                          </div>
                        ) : (
                          dayObj.slots.map((slot, slotIdx) => {
                            const matchedCourse = courseMap.get(slot.course_id);
                            const barColor = matchedCourse?.color || '#2563EB';
                            return (
                              <div
                                key={slotIdx}
                                className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-2 dark:border-slate-700/80 dark:bg-slate-800/60"
                              >
                                <span
                                  aria-hidden="true"
                                  style={{ backgroundColor: barColor }}
                                  className="h-5 w-1 shrink-0 rounded-full"
                                />
                                <select
                                  value={slot.course_id}
                                  onChange={(e) =>
                                    handleUpdateSlot(
                                      dayIdx,
                                      slotIdx,
                                      { course_id: e.target.value },
                                      true,
                                    )
                                  }
                                  className="max-w-[110px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                >
                                  {courses.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.short_name || c.name}
                                    </option>
                                  ))}
                                  {!matchedCourse && (
                                    <option value={slot.course_id}>{slot.course_id}</option>
                                  )}
                                </select>

                                <select
                                  value={slot.day_slot}
                                  onChange={(e) =>
                                    handleUpdateSlot(
                                      dayIdx,
                                      slotIdx,
                                      { day_slot: e.target.value },
                                      true,
                                    )
                                  }
                                  className="rounded-lg border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                >
                                  {DAY_SLOT_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                  {!DAY_SLOT_OPTIONS.includes(
                                    slot.day_slot as (typeof DAY_SLOT_OPTIONS)[number],
                                  ) && <option value={slot.day_slot}>{slot.day_slot}</option>}
                                </select>

                                <input
                                  type="text"
                                  value={slot.label}
                                  onChange={(e) =>
                                    handleUpdateSlot(dayIdx, slotIdx, { label: e.target.value })
                                  }
                                  className="min-w-[110px] flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                />

                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={slotIdx === 0}
                                    onClick={() => handleMoveSlot(dayIdx, slotIdx, -1)}
                                    className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                                    title="上移"
                                  >
                                    <ChevronUp className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={slotIdx === dayObj.slots.length - 1}
                                    onClick={() => handleMoveSlot(dayIdx, slotIdx, 1)}
                                    className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                                    title="下移"
                                  >
                                    <ChevronDown className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSlot(dayIdx, slotIdx)}
                                    className="rounded p-1 text-rose-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                                    title="删除任务"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddSlot(dayIdx)}
                      className="mt-3 inline-flex items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 bg-slate-50/50 py-1.5 text-[11px] font-semibold text-slate-600 transition hover:border-slate-400 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加复习任务
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'import' && (
            <div className="space-y-5">
              {/* 方式一：.ics 课表导入 */}
              <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      方式一：导入标准 .ics 课表文件（纯本地解析）
                    </h4>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      支持高校教务系统、WakeUp 课程表或日历导出的 <code className="font-mono">.ics</code> 文件，自动识别空档并避开满课日。
                    </p>
                  </div>
                  <input
                    ref={icsInputRef}
                    type="file"
                    accept=".ics,text/calendar"
                    className="hidden"
                    onChange={(e) => void handleIcsFile(e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => icsInputRef.current?.click()}
                    style={{
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    选择 .ics 课表文件
                  </button>
                </div>

                {icsResult && (
                  <div className="space-y-3 border-t border-slate-200/70 pt-3 dark:border-slate-700/70">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {icsResult.days.map((d) => (
                        <div
                          key={d.dayIndex}
                          className="rounded-xl border border-slate-200/80 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {d.dayLabel}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                d.busyLevel === 'free'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : d.busyLevel === 'heavy'
                                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {d.courses.length === 0 ? '无课' : `${d.courses.length} 节课`}
                            </span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                            {d.free_window}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleGenerateFromIcs}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        基于空档一键生成排班
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 方式二：AI 截图识别课表 */}
              <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    方式二：AI 截图导入课表（无需本地 OCR）
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    复制专用提示词并跳转外部 AI，附上你的教务课表截图，再把 AI 返回的 JSON 粘贴到下方即可。
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyPromptAndLaunchAi(true)}
                    style={{
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    复制提示词并打开 AI
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyPromptAndLaunchAi(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    仅复制提示词
                  </button>
                </div>

                <textarea
                  rows={5}
                  value={aiJsonText}
                  onChange={(e) => {
                    setAiJsonText(e.target.value);
                    setAiParseError('');
                  }}
                  placeholder='粘贴 AI 返回的周排班 JSON（支持直接粘贴 ```json ... ``` 代码块）'
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />

                {aiParseError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                    {aiParseError}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleParseAiJson}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
                  >
                    <Check className="h-3.5 w-3.5" />
                    解析并预览导入
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'smart' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. 勾选纳入排班的已安装课程
                </h4>
                {courses.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">当前暂未安装课程包。</p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {courses.map((c) => {
                      const checked = selectedCourseIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setSelectedCourseIds((prev) =>
                              checked ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                            )
                          }
                          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            checked
                              ? 'border-blue-600 bg-blue-600 text-white shadow-2xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: checked ? '#ffffff' : c.color }}
                          />
                          <span>{c.name}</span>
                          <span className="opacity-75">({c.weekly_days}天/周)</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. 选择每周练习强度与单双周模式
                </h4>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: 'light', title: '轻松减负', desc: '每科每周少排 1 天，适合多科并行' },
                      { id: 'balanced', title: '均衡推荐', desc: '按课程包推荐天数均匀铺开 + 周末复盘' },
                      { id: 'intensive', title: '考前冲刺', desc: '每科每周多排 1 天，加快刷题节奏' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setIntensity(opt.id)}
                      className={`rounded-2xl border p-3 text-left transition ${
                        intensity === opt.id
                          ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {opt.title}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>

                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={smartEvenOdd}
                    onChange={(e) => setSmartEvenOdd(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>生成单双周交替排班</span>
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleGenerateSmart}
                  style={{
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  生成并预览排班
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 底部保存栏 */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/80 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90 sm:px-6">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            保存后自动持久化到本地 IndexedDB，并随 .examhub-backup 同步。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {saving ? '保存中...' : '保存周排班'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

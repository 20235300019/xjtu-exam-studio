import {
  ScheduleProfileSchema,
  type InstalledCourseRecord,
  type ScheduleDaySchema,
  type ScheduleProfile,
  type ScheduleSlotSchema,
} from '@/types';
import type { z } from 'zod';

type ScheduleDay = z.infer<typeof ScheduleDaySchema>;
type ScheduleSlot = z.infer<typeof ScheduleSlotSchema>;

export const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export type ScheduleIntensity = 'light' | 'balanced' | 'intensive';

export interface BusyDayHint {
  dayIndex: number; // 1..7 (1=周一 .. 7=周日)
  busyScore?: number; // 0(空闲) ~ 4+(满课)
  course_summary?: string;
  free_window?: string;
}

export interface SmartScheduleOptions {
  name?: string;
  startWeek?: number;
  endWeek?: number;
  currentWeek?: number;
  enableEvenOdd?: boolean;
  intensity?: ScheduleIntensity;
  busyDays?: ReadonlyArray<BusyDayHint>;
}

/** 根据已安装课程一键生成均衡的周一~周日排班（含单双周可选与周末查漏补缺） */
export function generateSmartScheduleFromCourses(
  courses: ReadonlyArray<
    Pick<
      InstalledCourseRecord,
      'id' | 'name' | 'short_name' | 'weekly_days' | 'weekday_minutes' | 'weekend_minutes'
    >
  >,
  options?: SmartScheduleOptions,
): ScheduleProfile {
  const startWeek = Math.max(1, Math.round(options?.startWeek ?? 1));
  const endWeek = Math.max(startWeek, Math.round(options?.endWeek ?? 16));
  const currentWeek = Math.min(endWeek, Math.max(startWeek, Math.round(options?.currentWeek ?? 1)));
  const intensity = options?.intensity ?? 'balanced';
  const enableEvenOdd = Boolean(options?.enableEvenOdd);

  const hintMap = new Map<number, BusyDayHint>();
  for (const h of options?.busyDays ?? []) {
    hintMap.set(h.dayIndex, h);
  }

  const buildDays = (weekParityOffset: number): ScheduleDay[] => {
    const days: ScheduleDay[] = WEEKDAY_NAMES.map((day, idx) => {
      const hint = hintMap.get(idx + 1);
      return {
        day,
        course_summary: hint?.course_summary ?? '',
        free_window:
          hint?.free_window ??
          (idx >= 5 ? '周末整块复习时间' : '晚间 / 空课时段'),
        total_minutes: 0,
        slots: [],
      };
    });

    const dayLoad = WEEKDAY_NAMES.map((_, idx) => {
      const hint = hintMap.get(idx + 1);
      return (hint?.busyScore ?? 0) * 1.5;
    });

    // 为每门课程分配周中 D1..Dk 与周末 WE
    courses.forEach((course, courseIdx) => {
      const baseDays = Math.max(1, Math.min(5, course.weekly_days || 3));
      const weekdayNeed =
        intensity === 'light'
          ? Math.max(1, baseDays - 1)
          : intensity === 'intensive'
            ? Math.min(5, baseDays + 1)
            : baseDays;

      const labelPrefix = course.short_name || course.name;
      const pickedWeekdays: number[] = [];

      // 优先选择负载最低且尽量分散在周一~周五的日子
      for (let k = 0; k < weekdayNeed; k++) {
        let bestIdx = 0;
        let bestScore = Number.POSITIVE_INFINITY;
        for (let d = 0; d < 5; d++) {
          if (pickedWeekdays.includes(d)) continue;
          // 惩罚相邻天连续排同一门课，并加入课程偏移以错开不同学科
          const adjPenalty = pickedWeekdays.some((p) => Math.abs(p - d) === 1) ? 0.6 : 0;
          const parityShift = ((d + courseIdx + weekParityOffset) % 5) * 0.05;
          const score = dayLoad[d] + adjPenalty + parityShift;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = d;
          }
        }
        pickedWeekdays.push(bestIdx);
        dayLoad[bestIdx] += 1;
      }

      pickedWeekdays.sort((a, b) => a - b);
      pickedWeekdays.forEach((dayIdx, slotIdx) => {
        const slotNum = slotIdx + 1;
        const slot: ScheduleSlot = {
          course_id: course.id,
          day_slot: `D${slotNum}`,
          label: `${labelPrefix} · Day ${slotNum}`,
        };
        days[dayIdx].slots.push(slot);
        days[dayIdx].total_minutes += course.weekday_minutes || 45;
      });

      // 周末查漏补缺槽位分配到周六(5)或周日(6)
      const satLoad = dayLoad[5];
      const sunLoad = dayLoad[6];
      const weIdx = satLoad <= sunLoad ? 5 : 6;
      days[weIdx].slots.push({
        course_id: course.id,
        day_slot: 'WE',
        label: `${labelPrefix} · 周末查漏补缺`,
      });
      days[weIdx].total_minutes += course.weekend_minutes || 60;
      dayLoad[weIdx] += 1;
    });

    for (const d of days) {
      if (d.slots.length === 0 && !d.free_window) {
        d.free_window = '自由缓冲 / 休息';
      }
    }

    return days;
  };

  const oddDays = buildDays(0);
  const evenDays = enableEvenOdd ? buildDays(1) : undefined;

  return {
    name:
      options?.name?.trim() ||
      (courses.length > 0 ? `智能周排班（${courses.length} 门课）` : '我的周排班'),
    start_week: startWeek,
    end_week: endWeek,
    current_week: currentWeek,
    odd_days: oddDays,
    ...(evenDays ? { even_days: evenDays } : {}),
    updated_at: new Date().toISOString(),
  };
}

export interface IcsCourseItem {
  summary: string;
  timeRange: string;
  startHour: number;
  endHour: number;
}

export interface IcsDaySummary {
  dayIndex: number; // 1..7
  dayLabel: string;
  courses: IcsCourseItem[];
  busyLevel: 'free' | 'light' | 'medium' | 'heavy';
  course_summary: string;
  free_window: string;
}

export interface IcsTimetableResult {
  eventCount: number;
  days: IcsDaySummary[];
}

const ICS_BYDAY_MAP: Record<string, number> = {
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
  SU: 7,
};

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateTime(rawVal: string): {
  dayIndex: number;
  hour: number;
  minute: number;
} | null {
  const val = rawVal.trim();
  const match = val.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/i);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  let hour = match[4] ? Number(match[4]) : 8;
  const minute = match[5] ? Number(match[5]) : 0;
  const isUtc = Boolean(match[7]);

  let dateObj = new Date(year, month - 1, day, hour, minute);
  if (isUtc) {
    // 转为东八区（UTC+8）
    dateObj = new Date(Date.UTC(year, month - 1, day, hour + 8, minute));
    hour = dateObj.getUTCHours();
  }
  const jsDay = dateObj.getDay();
  const dayIndex = jsDay === 0 ? 7 : jsDay;
  return { dayIndex, hour, minute };
}

function formatHm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function computeFreeWindow(items: IcsCourseItem[]): string {
  if (items.length === 0) return '全天充裕空档';
  const blocks = [
    { label: '上午 08:00-12:00', start: 8, end: 12 },
    { label: '下午 14:00-18:00', start: 14, end: 18 },
    { label: '晚间 19:00-21:30', start: 19, end: 21.5 },
  ];
  const freeLabels = blocks
    .filter((b) => !items.some((c) => c.startHour < b.end && c.endHour > b.start))
    .map((b) => b.label);

  if (freeLabels.length === 0) {
    return '课表较满 · 建议睡前碎片复习 25 分钟';
  }
  return `推荐空档：${freeLabels.slice(0, 2).join('、')}`;
}

/** 纯前端解析标准 .ics 课表文件，统计每天繁忙度与推荐复习空档 */
export function parseIcsTimetable(icsText: string): IcsTimetableResult {
  // RFC 5545 折行展开
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const dayBuckets = new Map<number, Map<string, IcsCourseItem>>();
  for (let d = 1; d <= 7; d++) dayBuckets.set(d, new Map());

  let inEvent = false;
  let summary = '';
  let dtStartRaw = '';
  let dtEndRaw = '';
  let rruleRaw = '';
  let eventCount = 0;

  const flushEvent = () => {
    if (!summary || !dtStartRaw) return;
    const start = parseIcsDateTime(dtStartRaw);
    if (!start) return;
    const end = dtEndRaw ? parseIcsDateTime(dtEndRaw) : null;

    const startHour = start.hour + start.minute / 60;
    const endHour =
      end && end.hour + end.minute / 60 > startHour
        ? end.hour + end.minute / 60
        : Math.min(23, startHour + 1.5);
    const timeRange = end
      ? `${formatHm(start.hour, start.minute)}-${formatHm(end.hour, end.minute)}`
      : `${formatHm(start.hour, start.minute)}`;

    // 优先解析 RRULE 中的 BYDAY（如 BYDAY=MO,WE）
    const targetDays = new Set<number>();
    const byDayMatch = rruleRaw.match(/BYDAY=([A-Z,]+)/i);
    if (byDayMatch) {
      for (const token of byDayMatch[1].split(',')) {
        const clean = token.replace(/^-?\d+/, '').toUpperCase();
        const mapped = ICS_BYDAY_MAP[clean];
        if (mapped) targetDays.add(mapped);
      }
    }
    if (targetDays.size === 0) {
      targetDays.add(start.dayIndex);
    }

    eventCount++;
    for (const d of targetDays) {
      const bucket = dayBuckets.get(d);
      if (!bucket) continue;
      const dedupeKey = `${summary}::${timeRange}`;
      if (!bucket.has(dedupeKey)) {
        bucket.set(dedupeKey, { summary, timeRange, startHour, endHour });
      }
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.toUpperCase() === 'BEGIN:VEVENT') {
      inEvent = true;
      summary = '';
      dtStartRaw = '';
      dtEndRaw = '';
      rruleRaw = '';
      continue;
    }
    if (line.toUpperCase() === 'END:VEVENT') {
      if (inEvent) flushEvent();
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const propKey = line.slice(0, colonIdx).split(';')[0].toUpperCase();
    const propVal = line.slice(colonIdx + 1);

    if (propKey === 'SUMMARY') summary = unescapeIcsText(propVal);
    else if (propKey === 'DTSTART') dtStartRaw = propVal;
    else if (propKey === 'DTEND') dtEndRaw = propVal;
    else if (propKey === 'RRULE') rruleRaw = propVal;
  }

  const days: IcsDaySummary[] = WEEKDAY_NAMES.map((dayLabel, idx) => {
    const dayIndex = idx + 1;
    const items = [...(dayBuckets.get(dayIndex)?.values() ?? [])].sort(
      (a, b) => a.startHour - b.startHour,
    );
    const busyLevel: IcsDaySummary['busyLevel'] =
      items.length === 0
        ? 'free'
        : items.length === 1
          ? 'light'
          : items.length === 2
            ? 'medium'
            : 'heavy';
    const course_summary =
      items.length === 0
        ? '全天无课'
        : items.map((c) => `${c.summary}(${c.timeRange})`).join('、');
    const free_window = computeFreeWindow(items);

    return {
      dayIndex,
      dayLabel,
      courses: items,
      busyLevel,
      course_summary,
      free_window,
    };
  });

  return { eventCount, days };
}

/** 构造可复制给任意外部 AI 的「课表截图识别转周排班 JSON」提示词 */
export function buildAiTimetablePrompt(
  courses: ReadonlyArray<Pick<InstalledCourseRecord, 'id' | 'name' | 'short_name' | 'weekly_days'>>,
): string {
  const courseListText =
    courses.length > 0
      ? courses
          .map(
            (c) =>
              `- course_id: "${c.id}"（${c.short_name || c.name}，建议每周 ${c.weekly_days || 3} 次平日练习 D1..D${Math.min(5, c.weekly_days || 3)} + 1 次周末查漏补缺 WE）`,
          )
          .join('\n')
      : '- 请使用已安装课程的 course_id';

  return [
    '请根据我上传的【课程表截图】，帮我找出每天的空闲复习时段，并结合以下已安装备考课程生成一份标准 JSON 格式的周排班表（不要输出多余解释，直接输出一个 ```json 代码块）。',
    '',
    '【已安装课程列表】',
    courseListText,
    '',
    '【严格 JSON 结构要求】',
    '```json',
    '{',
    '  "name": "本学期课表智能排班",',
    '  "start_week": 1,',
    '  "end_week": 16,',
    '  "current_week": 1,',
    '  "odd_days": [',
    '    {',
    '      "day": "周一",',
    '      "course_summary": "上午高数、下午大物",',
    '      "free_window": "晚间 19:00-21:00 空档",',
    '      "total_minutes": 45,',
    '      "slots": [',
    '        { "course_id": "课程id", "day_slot": "D1", "label": "高数 · Day 1" }',
    '      ]',
    '    }',
    '  ]',
    '}',
    '```',
    '要求：',
    '1. odd_days 必须完整包含周一到周日 7 天（如区分单双周，可额外提供 even_days）。',
    '2. 周中任务 day_slot 使用 D1、D2、D3...，周末查漏补缺使用 WE。',
    '3. 优先把复习任务排在无课或课少的空档，避开满课日。',
  ].join('\n');
}

export type ParseAiScheduleResult =
  | { ok: true; profile: ScheduleProfile; warnings: string[] }
  | { ok: false; error: string };

/** 容错解析外部 AI 返回的周排班 JSON（支持 Markdown 代码块、尾逗号与课程名称模糊匹配） */
export function parseAiScheduleJson(
  rawText: string,
  courses: ReadonlyArray<Pick<InstalledCourseRecord, 'id' | 'name' | 'short_name' | 'aliases'>>,
): ParseAiScheduleResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '请先粘贴 AI 返回的 JSON 内容' };
  }

  // 提取 ```json ... ``` 或首个 {...} 对象
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1);
  }
  // 容错清理常见尾逗号
  candidate = candidate.replace(/,\s*([}\]])/g, '$1');

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(candidate);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${err instanceof Error ? err.message : '格式有误'}`,
    };
  }

  if (!parsedRaw || typeof parsedRaw !== 'object') {
    return { ok: false, error: '解析结果不是有效的 JSON 对象' };
  }

  const obj = parsedRaw as Record<string, unknown>;
  const warnings: string[] = [];

  const matchCourseId = (rawCid: string): string => {
    const key = rawCid.trim().toLowerCase();
    if (!key) return courses[0]?.id ?? rawCid;
    const exact = courses.find((c) => c.id.toLowerCase() === key);
    if (exact) return exact.id;
    const byName = courses.find(
      (c) =>
        c.short_name.toLowerCase() === key ||
        c.name.toLowerCase() === key ||
        (c.aliases ?? []).some((a) => a.toLowerCase() === key),
    );
    if (byName) return byName.id;
    const fuzzy = courses.find(
      (c) =>
        c.name.toLowerCase().includes(key) ||
        key.includes(c.short_name.toLowerCase()),
    );
    if (fuzzy) return fuzzy.id;
    if (courses.length > 0) {
      warnings.push(`未识别课程 "${rawCid}"，已保留原 ID`);
    }
    return rawCid.trim();
  };

  const normalizeDaysList = (rawList: unknown): unknown[] => {
    if (!Array.isArray(rawList)) return [];
    return rawList.map((item, idx) => {
      const d = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const rawSlots = Array.isArray(d.slots) ? d.slots : [];
      const slots = rawSlots
        .filter((s) => s && typeof s === 'object')
        .map((s) => {
          const slot = s as Record<string, unknown>;
          const cid = matchCourseId(String(slot.course_id ?? ''));
          const daySlot = String(slot.day_slot ?? 'D1').trim() || 'D1';
          const label = String(slot.label ?? `${cid} · ${daySlot}`).trim();
          return { course_id: cid, day_slot: daySlot, label };
        });

      return {
        day: String(d.day ?? WEEKDAY_NAMES[idx % 7] ?? `Day ${idx + 1}`),
        course_summary: String(d.course_summary ?? ''),
        free_window: String(d.free_window ?? ''),
        total_minutes: Math.max(0, Math.round(Number(d.total_minutes ?? 60) || 0)),
        slots,
      };
    });
  };

  const normalizedInput = {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'AI 导入周排班',
    start_week: Math.max(1, Math.round(Number(obj.start_week ?? 1) || 1)),
    end_week: Math.max(1, Math.round(Number(obj.end_week ?? 16) || 16)),
    current_week: Math.max(1, Math.round(Number(obj.current_week ?? 1) || 1)),
    odd_days: normalizeDaysList(obj.odd_days),
    ...(Array.isArray(obj.even_days) && obj.even_days.length > 0
      ? { even_days: normalizeDaysList(obj.even_days) }
      : {}),
    updated_at: new Date().toISOString(),
  };

  const validated = ScheduleProfileSchema.safeParse(normalizedInput);
  if (!validated.success) {
    return {
      ok: false,
      error: `排班结构校验失败：${validated.error.issues[0]?.message ?? '未知字段错误'}`,
    };
  }
  if (validated.data.odd_days.length === 0) {
    return { ok: false, error: 'odd_days 不能为空，请确认 JSON 中包含每日排班数组' };
  }

  return {
    ok: true,
    profile: validated.data,
    warnings,
  };
}

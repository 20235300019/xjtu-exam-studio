import type { InstalledCourseRecord, StudyPlanRecord } from '@/types';

export interface PlanDetectResult {
  matched: boolean;
  method?: 'exact_id' | 'fuzzy';
  score?: number;
  plan: StudyPlanRecord | null;
}

/**
 * 根据上传的手写 PDF 文件名智能匹配对应的学科与练习计划
 * 泛化改进：不再硬编码四科关键词，直接读取各课程包 manifest.course.aliases
 */
export function detectPlanFromFilename(
  rawText: string,
  courses: InstalledCourseRecord[],
  plans: StudyPlanRecord[],
): PlanDetectResult {
  const cleaned = rawText.trim();
  if (!cleaned) return { matched: false, plan: null };

  // 1. 精确编号匹配（兼容 LA-W11-D1、DEMO-W1-D1 等任意字母前缀）
  const exactRe = /(?:^|[^A-Za-z0-9])([A-Za-z]{2,8}-W\d+-(?:D\d+|WE|MOCK))(?![A-Za-z0-9])/i;
  const exactMatch = cleaned.match(exactRe);
  if (exactMatch) {
    const targetId = exactMatch[1].toUpperCase();
    const found = plans.find((p) => p.id.toUpperCase() === targetId);
    if (found) return { matched: true, method: 'exact_id', plan: found };
  }

  // 2. 模糊关键词打分匹配
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const lowerRaw = cleaned.toLowerCase();
  const weekM = cleaned.match(/(?:第\s*|W)(\d{1,2})\s*周?/i);
  const dayM = cleaned.match(/(?:Day\s*|D)(\d+)|(?:周末|WE)|(?:模考|MOCK)/i);
  const targetWeek = weekM ? Number(weekM[1]) : null;

  let best: StudyPlanRecord | null = null;
  let bestScore = 0;

  for (const p of plans) {
    let score = 0;
    const course = courseMap.get(p.course_id);
    const aliases = [
      ...(course?.aliases ?? []),
      course?.short_name ?? '',
      course?.name ?? '',
      p.course_id,
    ]
      .filter(Boolean)
      .map((s) => s.toLowerCase());

    if (aliases.some((k) => lowerRaw.includes(k))) score += 20;
    if (targetWeek && p.week_no === targetWeek) score += 15;

    if (dayM) {
      if (dayM[1] && p.day_slot.toUpperCase() === `D${dayM[1]}`) score += 12;
      else if (/周末|WE/i.test(dayM[0]) && p.day_slot.toUpperCase() === 'WE') score += 12;
      else if (/模考|MOCK/i.test(dayM[0]) && p.day_slot.toUpperCase() === 'MOCK') score += 12;
    }

    const tokens = `${p.title} ${p.chapters_covered}`
      .split(/[\s：:（）()、，,/+-]+/)
      .filter((t) => t.length >= 2);
    for (const t of tokens) {
      if (lowerRaw.includes(t.toLowerCase())) score += 8;
    }

    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }

  if (best && bestScore >= 16) {
    return { matched: true, method: 'fuzzy', score: bestScore, plan: best };
  }
  return { matched: false, plan: null };
}

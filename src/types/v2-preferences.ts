import { z } from 'zod';

/** 单门课程的 v2.0 扩展学习偏好（全部带安全默认值，不修改原有课程包与 Dexie 表结构） */
export const CourseStudyPrefsSchema = z.object({
  /** 是否开启「已学进度门控」（默认关闭 = 全章节开放） */
  progress_gate_enabled: z.boolean().default(false),
  /** 已勾选的已学章节号列表 */
  learned_chapters: z.array(z.number().int().min(0)).default([]),
  /** 每日练习「自定义档」默认目标题量（1~60） */
  custom_tier_count: z.number().int().min(1).max(60).default(10),
  /** 自定义章节顺序（Part 2 章节顺序校准预留） */
  chapter_order: z.array(z.number().int().min(0)).default([]),
  /** 目标考试日期（YYYY-MM-DD，可随 .examhub-backup 同步） */
  exam_date: z.string().default(''),
  updated_at: z.string().default(''),
});
export type CourseStudyPrefs = z.infer<typeof CourseStudyPrefsSchema>;

/** 全局 v2.0 用户扩展偏好（存储在 db.kv_settings 中，并随 .examhub-backup 同步） */
export const V2UserPreferencesSchema = z.object({
  course_prefs: z.record(CourseStudyPrefsSchema).default({}),
  updated_at: z.string().default(''),
});
export type V2UserPreferences = z.infer<typeof V2UserPreferencesSchema>;

export const DEFAULT_COURSE_STUDY_PREFS: CourseStudyPrefs = {
  progress_gate_enabled: false,
  learned_chapters: [],
  custom_tier_count: 10,
  chapter_order: [],
  exam_date: '',
  updated_at: '',
};

export const DEFAULT_V2_USER_PREFERENCES: V2UserPreferences = {
  course_prefs: {},
  updated_at: '',
};

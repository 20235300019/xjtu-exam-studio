import { z } from 'zod';

/** 题目类型枚举（兼容原版 5 类 + 新增多选题预留） */
export const QuestionTypeSchema = z.enum([
  'tf',
  'choice',
  'multi_choice',
  'fill',
  'calc',
  'proof',
]);
export type QuestionType = z.infer<typeof QuestionTypeSchema>;

/** 考试类型 */
export const ExamTypeSchema = z.enum(['midterm', 'final', 'quiz', 'homework']);
export type ExamType = z.infer<typeof ExamTypeSchema>;

/** 学科默认刷题模式 */
export const DefaultModeSchema = z.enum(['pdf_handwrite', 'online_quiz', 'hybrid']);
export type DefaultMode = z.infer<typeof DefaultModeSchema>;

/** 计划区段标签 */
export const SectionTagSchema = z.enum([
  'main',
  'mistake_redo',
  'variant',
  'blind_mix',
  'mock',
]);
export type SectionTag = z.infer<typeof SectionTagSchema>;

/** 计划类型 */
export const PlanTypeSchema = z.enum(['weekday_drill', 'weekend_review', 'mock_exam']);
export type PlanType = z.infer<typeof PlanTypeSchema>;

/** 学科/课程元信息 */
export const CourseMetaSchema = z.object({
  id: z.string().min(1),
  code: z.string().optional().default(''),
  name: z.string().min(1),
  short_name: z.string().min(1),
  color: z.string().default('#2563eb'),
  default_mode: DefaultModeSchema.default('hybrid'),
  weekly_days: z.number().int().min(1).max(7).default(3),
  weekday_minutes: z.number().int().min(5).max(240).default(45),
  weekend_minutes: z.number().int().min(5).max(300).default(60),
  exam_window: z.string().default('期末周'),
  schedule_note: z.string().default(''),
  aliases: z.array(z.string()).default([]),
});
export type CourseMeta = z.infer<typeof CourseMetaSchema>;

/** 课程包统计信息 */
export const CoursePackStatsSchema = z.object({
  chapters: z.number().int().nonnegative().optional(),
  questions: z.number().int().nonnegative().optional(),
  knowledge_cards: z.number().int().nonnegative().optional(),
  plans: z.number().int().nonnegative().optional(),
  daily_guides: z.number().int().nonnegative().optional(),
});
export type CoursePackStats = z.infer<typeof CoursePackStatsSchema>;

/** .examhub 课程包清单 manifest.json */
export const CoursePackManifestSchema = z.object({
  schema_version: z.string().default('1.0'),
  pack_id: z.string().min(1),
  version: z.string().min(1),
  exported_at: z.string().optional(),
  author: z.string().optional().default('Community'),
  license: z.string().optional().default('Personal Study Only'),
  description: z.string().optional().default(''),
  source_url: z.string().optional(),
  course: CourseMetaSchema,
  stats: CoursePackStatsSchema.optional(),
});
export type CoursePackManifest = z.infer<typeof CoursePackManifestSchema>;

/** 教材目录章节（包内 JSON 条目，导入时绑定 course_id） */
export const ChapterInputSchema = z.object({
  chapter_no: z.number().int().min(0),
  title: z.string().min(1),
  subtitle: z.string().default(''),
  exam_weight: z.number().int().min(1).max(5).default(3),
  planned_weeks: z.string().default(''),
  key_points_summary: z.string().default(''),
});
export type ChapterInput = z.infer<typeof ChapterInputSchema>;

export interface ChapterRecord extends ChapterInput {
  /** 复合主键 `${course_id}::${chapter_no}` */
  key: string;
  course_id: string;
}

/** 题目（包内 JSON 条目） */
export const QuestionInputSchema = z.object({
  id: z.string().min(1),
  chapter_no: z.number().int().min(0),
  knowledge_point: z.string().min(1),
  q_type: QuestionTypeSchema,
  source_year: z.string().default(''),
  source_detail: z.string().default(''),
  exam_type: ExamTypeSchema.default('final'),
  frequency: z.number().int().min(1).max(5).default(2),
  similar_sources: z.string().default(''),
  difficulty: z.number().int().min(1).max(4).default(2),
  estimated_minutes: z.number().int().min(1).max(90).default(5),
  stem: z.string().min(1),
  options: z.array(z.string()).nullable().optional().default(null),
  answer: z.string().default(''),
  analysis: z.string().default(''),
  is_mock_reserved: z.boolean().optional().default(false),
  tags: z.array(z.string()).optional().default([]),
  images: z.array(z.string()).optional(),
  asset_refs: z.array(z.string()).optional(),
});
export type QuestionInput = z.infer<typeof QuestionInputSchema>;

export interface QuestionRecord extends QuestionInput {
  course_id: string;
}

/** 知识点速查卡片（包内 JSON 条目） */
export const KnowledgeCardInputSchema = z.object({
  id: z.string().min(1),
  chapter_no: z.number().int().min(0),
  knowledge_point: z.string().min(1),
  title: z.string().min(1),
  core_formulas: z.string().default(''),
  pitfalls: z.string().default(''),
  templates: z.string().default(''),
});
export type KnowledgeCardInput = z.infer<typeof KnowledgeCardInputSchema>;

export interface KnowledgeCardRecord extends KnowledgeCardInput {
  course_id: string;
}

/** 练习计划内的题单条目 */
export const PlanItemSchema = z.object({
  question_id: z.string().min(1),
  section_tag: SectionTagSchema.default('main'),
});
export type PlanItem = z.infer<typeof PlanItemSchema>;

/** 分周学习计划模板（包内 JSON 条目） */
export const StudyPlanInputSchema = z.object({
  id: z.string().min(1),
  week_no: z.number().int().min(1),
  day_slot: z.string().min(1),
  day_label: z.string().min(1),
  title: z.string().min(1),
  plan_type: PlanTypeSchema.default('weekday_drill'),
  target_minutes: z.number().int().min(5).max(300).default(45),
  chapters_covered: z.string().default(''),
  notes: z.string().default(''),
  items: z.array(PlanItemSchema).default([]),
});
export type StudyPlanInput = z.infer<typeof StudyPlanInputSchema>;

export interface StudyPlanRecord extends StudyPlanInput {
  course_id: string;
}

/** 「先看再刷」前置知识点讲义（全学科通用） */
export const DailyGuideSectionSchema = z.object({
  heading: z.string().optional(),
  title: z.string().optional(),
  body: z.string().optional(),
  content: z.string().optional(),
  points: z.array(z.string()).optional(),
});
export type DailyGuideSection = z.infer<typeof DailyGuideSectionSchema>;

export const DailyGuideInputSchema = z.object({
  plan_id: z.string().min(1),
  title: z.string().min(1),
  read_minutes: z.number().int().min(1).max(60).default(8),
  sections: z.array(DailyGuideSectionSchema).default([]),
  checklist: z.array(z.string()).default([]),
});
export type DailyGuideInput = z.infer<typeof DailyGuideInputSchema>;

export interface DailyGuideRecord extends DailyGuideInput {
  course_id: string;
}

/** 学科专属错因胶囊预设 */
export const ReasonPresetsSchema = z.object({
  wrong: z.array(z.string()).optional(),
  partial: z.array(z.string()).optional(),
  careless: z.array(z.string()).optional(),
});
export type ReasonPresets = z.infer<typeof ReasonPresetsSchema>;

/** 完整解析后的 .examhub 课程包结构 */
export const CoursePackBundleSchema = z.object({
  manifest: CoursePackManifestSchema,
  chapters: z.array(ChapterInputSchema),
  questions: z.array(QuestionInputSchema),
  knowledge_cards: z.array(KnowledgeCardInputSchema).default([]),
  plans: z.array(StudyPlanInputSchema).default([]),
  daily_guides: z.array(DailyGuideInputSchema).default([]),
  reason_presets: ReasonPresetsSchema.optional(),
});
export type CoursePackBundle = z.infer<typeof CoursePackBundleSchema>;

/** 已安装在本地 IndexedDB 中的课程记录 */
export interface InstalledCourseRecord extends CourseMeta {
  pack_id: string;
  version: string;
  author: string;
  description: string;
  source_url?: string;
  reason_presets?: ReasonPresets;
  installed_at: string;
  updated_at: string;
}

/** 在线选课中心目录分类统计（兼容 catalog.json v1.0 / v1.1） */
export const CatalogCategorySchema = z.object({
  name: z.string().min(1),
  pack_count: z.number().int().nonnegative().optional(),
  total_questions: z.number().int().nonnegative().optional(),
  total_chapters: z.number().int().nonnegative().optional(),
  total_knowledge_cards: z.number().int().nonnegative().optional(),
});
export type CatalogCategory = z.infer<typeof CatalogCategorySchema>;

/** 在线选课中心单门课程包索引条目 */
export const CatalogPackEntrySchema = z.object({
  pack_id: z.string().min(1),
  version: z.string().min(1),
  filename: z.string().min(1),
  download_url: z.string().optional(),
  url: z.string().optional(),
  category: z
    .string()
    .nullish()
    .transform((v) => (v && v.trim() ? v.trim() : '其他课程')),
  origin: z.string().optional(),
  size_bytes: z.number().int().nonnegative().optional().default(0),
  sha256: z.string().optional(),
  exported_at: z.string().optional(),
  author: z.string().optional().default('Community'),
  description: z.string().optional().default(''),
  course: CourseMetaSchema,
  stats: CoursePackStatsSchema.optional(),
  schema_valid: z.boolean().optional(),
});
export type CatalogPackEntry = z.infer<typeof CatalogPackEntrySchema>;

/** 在线选课中心 catalog.json 索引结构（兼容 schema_version 1.0 与 1.1） */
export const CourseCatalogSchema = z.object({
  schema_version: z.string().default('1.0'),
  generated_at: z.string().optional(),
  total_packs: z.number().int().nonnegative().optional(),
  categories: z
    .array(
      z.union([
        CatalogCategorySchema,
        z.string().transform((name) => ({ name })),
      ]),
    )
    .optional()
    .default([]),
  packs: z.array(CatalogPackEntrySchema).default([]),
});
export type CourseCatalog = z.infer<typeof CourseCatalogSchema>;

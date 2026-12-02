import { z } from 'zod';
import { PlanItemSchema } from './course-pack';

/** 作答结果 4 档枚举 */
export const AttemptResultSchema = z.enum(['correct', 'partial', 'careless', 'wrong']);
export type AttemptResult = z.infer<typeof AttemptResultSchema>;

/** 计划打卡状态 */
export const PlanStatusSchema = z.enum(['todo', 'submitted', 'graded']);
export type PlanStatus = z.infer<typeof PlanStatusSchema>;

/** 单次作答与批改记录（采用 UUID 主键，支持多端合并无冲突） */
export const AttemptRecordSchema = z.object({
  id: z.string().min(1),
  question_id: z.string().min(1),
  course_id: z.string().min(1),
  plan_id: z.string().nullable().default(null),
  attempt_date: z.string(), // YYYY-MM-DD
  result: AttemptResultSchema,
  score_ratio: z.number().min(0).max(1),
  error_tags: z.array(z.string()).default([]),
  feedback: z.string().default(''),
  user_answer_summary: z.string().default(''),
  pdf_ref: z.string().default(''),
  duration_seconds: z.number().int().nonnegative().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type AttemptRecord = z.infer<typeof AttemptRecordSchema>;

/** 题目收藏（支持 deleted_at 软删除，防止多端同步回弹） */
export const FavoriteRecordSchema = z.object({
  question_id: z.string().min(1),
  course_id: z.string().min(1),
  note: z.string().default(''),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable().optional().default(null),
});
export type FavoriteRecord = z.infer<typeof FavoriteRecordSchema>;

/** AI 疑难问答笔记（支持 deleted_at 软删除，向后兼容 summary 与 pitfall_tag） */
export const QaNoteRecordSchema = z.object({
  id: z.string().min(1),
  course_id: z.string().min(1),
  question_id: z.string().nullable().default(null),
  selected_text: z.string().default(''),
  user_question: z.string().min(1),
  summary: z.string().optional(),
  pitfall_tag: z.string().optional(),
  ai_answer: z.string().min(1),
  model_used: z.string().default(''),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable().optional().default(null),
});
export type QaNoteRecord = z.infer<typeof QaNoteRecordSchema>;

/** 自由组卷记录（支持 deleted_at 软删除） */
export const CustomPaperRecordSchema = z.object({
  id: z.string().min(1),
  course_id: z.string().min(1),
  title: z.string().min(1),
  question_ids: z.array(z.string()),
  meta: z.record(z.unknown()).default({}),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable().optional().default(null),
});
export type CustomPaperRecord = z.infer<typeof CustomPaperRecordSchema>;

/** 计划执行进度（与课程包内只读计划模板分离存储，升级课包不丢进度） */
export const PlanProgressRecordSchema = z.object({
  plan_id: z.string().min(1),
  course_id: z.string().min(1),
  status: PlanStatusSchema.default('todo'),
  /** 周末卷刷新后覆盖模板的动态题单 */
  dynamic_items: z.array(PlanItemSchema).optional(),
  dynamic_notes: z.string().optional(),
  guide_unlocked: z.boolean().optional(),
  updated_at: z.string(),
});
export type PlanProgressRecord = z.infer<typeof PlanProgressRecordSchema>;

/** 轻量遗忘曲线复习计划 */
export const ReviewScheduleRecordSchema = z.object({
  question_id: z.string().min(1),
  course_id: z.string().min(1),
  due_date: z.string(), // YYYY-MM-DD
  interval_days: z.number().int().min(0),
  streak: z.number().int().min(0),
  updated_at: z.string(),
});
export type ReviewScheduleRecord = z.infer<typeof ReviewScheduleRecordSchema>;

/** 顺延至周末/后续缓冲池的任务记录（支持 deleted_at 软删除与多端合并） */
export const DeferredTaskRecordSchema = z.object({
  question_id: z.string().min(1),
  from_day: z.string().min(1),
  target_day: z.string().min(1),
  course_id: z.string().default(''),
  created_at: z.string().default(''),
  updated_at: z.string().default(''),
  deleted_at: z.string().nullable().optional().default(null),
});
export type DeferredTaskRecord = z.infer<typeof DeferredTaskRecordSchema>;

/** 手写 PDF 提交记录（二进制文件本体存在 blobs 表） */
export const SubmissionRecordSchema = z.object({
  id: z.string().min(1),
  plan_id: z.string().nullable().default(null),
  course_id: z.string().nullable().default(null),
  filename: z.string().min(1),
  blob_key: z.string().min(1),
  file_size: z.number().int().nonnegative().default(0),
  status: z.enum(['uploaded', 'ai_graded', 'confirmed']).default('uploaded'),
  ai_grading: z.unknown().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
});
export type SubmissionRecord = z.infer<typeof SubmissionRecordSchema>;

/** 本地二进制大对象（课程包插图 / 手写 PDF / 离线资料缓存） */
export interface BlobAssetRecord {
  key: string;
  kind: 'course_asset' | 'submission_pdf' | 'material_file';
  course_id?: string;
  filename: string;
  mime_type: string;
  size: number;
  blob: Blob;
  created_at: string;
}

/** 个人可定制周排班槽位 */
export const ScheduleSlotSchema = z.object({
  course_id: z.string(),
  day_slot: z.string(),
  label: z.string(),
});

export const ScheduleDaySchema = z.object({
  day: z.string(),
  course_summary: z.string().default(''),
  free_window: z.string().default(''),
  total_minutes: z.number().int().nonnegative().default(60),
  slots: z.array(ScheduleSlotSchema).default([]),
});

export const ScheduleProfileSchema = z.object({
  name: z.string().default('默认周排班'),
  start_week: z.number().int().min(1).default(1),
  end_week: z.number().int().min(1).default(16),
  current_week: z.number().int().min(1).default(1),
  odd_days: z.array(ScheduleDaySchema).default([]),
  even_days: z.array(ScheduleDaySchema).optional(),
  updated_at: z.string(),
});
export type ScheduleProfile = z.infer<typeof ScheduleProfileSchema>;

/** .examhub-backup 个人进度备份包结构 */
export const BackupBundleSchema = z.object({
  meta: z.object({
    schema_version: z.string().default('1.0'),
    device_id: z.string(),
    exported_at: z.string(),
    installed_pack_ids: z.array(z.string()).default([]),
  }),
  attempts: z.array(AttemptRecordSchema).default([]),
  favorites: z.array(FavoriteRecordSchema).default([]),
  qa_notes: z.array(QaNoteRecordSchema).default([]),
  custom_papers: z.array(CustomPaperRecordSchema).default([]),
  plan_progress: z.array(PlanProgressRecordSchema).default([]),
  review_schedules: z.array(ReviewScheduleRecordSchema).default([]),
  deferred_tasks: z.array(DeferredTaskRecordSchema).default([]),
  schedule_profile: ScheduleProfileSchema.nullable().optional(),
  settings_safe: z.record(z.unknown()).optional(),
});
export type BackupBundle = z.infer<typeof BackupBundleSchema>;

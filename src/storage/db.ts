import Dexie, { type EntityTable } from 'dexie';
import type {
  AttemptRecord,
  BlobAssetRecord,
  ChapterRecord,
  CustomPaperRecord,
  DailyGuideRecord,
  DeferredTaskRecord,
  FavoriteRecord,
  InstalledCourseRecord,
  KnowledgeCardRecord,
  PlanProgressRecord,
  QaNoteRecord,
  QuestionRecord,
  ReviewScheduleRecord,
  StudyPlanRecord,
  SubmissionRecord,
} from '@/types';

export interface KvSettingEntry {
  key: string;
  value: unknown;
  updated_at: string;
}

/**
 * XJTU Exam Studio 本地离线数据库（IndexedDB via Dexie.js）
 * - 课程包内容表（courses/chapters/questions/knowledge_cards/study_plans/daily_guides）
 *   与用户个人学习数据表（attempts/favorites/qa_notes/custom_papers/plan_progress/review_schedules/submissions）
 *   物理隔离，确保课程包升级绝不丢失个人刷题记录。
 */
export class ExamStudioDB extends Dexie {
  courses!: EntityTable<InstalledCourseRecord, 'id'>;
  chapters!: EntityTable<ChapterRecord, 'key'>;
  questions!: EntityTable<QuestionRecord, 'id'>;
  knowledge_cards!: EntityTable<KnowledgeCardRecord, 'id'>;
  study_plans!: EntityTable<StudyPlanRecord, 'id'>;
  daily_guides!: EntityTable<DailyGuideRecord, 'plan_id'>;

  attempts!: EntityTable<AttemptRecord, 'id'>;
  favorites!: EntityTable<FavoriteRecord, 'question_id'>;
  qa_notes!: EntityTable<QaNoteRecord, 'id'>;
  custom_papers!: EntityTable<CustomPaperRecord, 'id'>;
  plan_progress!: EntityTable<PlanProgressRecord, 'plan_id'>;
  review_schedules!: EntityTable<ReviewScheduleRecord, 'question_id'>;
  deferred_tasks!: EntityTable<DeferredTaskRecord, 'question_id'>;
  submissions!: EntityTable<SubmissionRecord, 'id'>;
  blobs!: EntityTable<BlobAssetRecord, 'key'>;
  kv_settings!: EntityTable<KvSettingEntry, 'key'>;

  constructor(name = 'xjtu_exam_studio_v1') {
    super(name);

    const v1Stores = {
      courses: 'id, pack_id',
      chapters: 'key, course_id, [course_id+chapter_no]',
      questions:
        'id, course_id, [course_id+chapter_no], [course_id+knowledge_point], [course_id+q_type], [course_id+exam_type], [course_id+difficulty]',
      knowledge_cards: 'id, course_id, [course_id+chapter_no]',
      study_plans: 'id, course_id, [course_id+week_no]',
      daily_guides: 'plan_id, course_id',

      attempts: 'id, question_id, course_id, plan_id, attempt_date, [course_id+question_id], created_at',
      favorites: 'question_id, course_id, created_at',
      qa_notes: 'id, course_id, question_id, created_at',
      custom_papers: 'id, course_id, created_at',
      plan_progress: 'plan_id, course_id, status',
      review_schedules: 'question_id, course_id, due_date, [course_id+due_date]',
      submissions: 'id, plan_id, course_id, created_at',
      blobs: 'key, kind, course_id',
      kv_settings: 'key',
    };

    this.version(1).stores(v1Stores);
    this.version(2).stores({
      ...v1Stores,
      deferred_tasks: 'question_id, course_id, from_day, target_day',
    });
  }
}

export const db = new ExamStudioDB();

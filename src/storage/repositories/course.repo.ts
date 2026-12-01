import { db } from '../db';
import { nowIso } from '../platform';
import type {
  BlobAssetRecord,
  ChapterRecord,
  CoursePackBundle,
  DailyGuideRecord,
  InstalledCourseRecord,
  KnowledgeCardRecord,
  QuestionRecord,
  StudyPlanRecord,
} from '@/types';

export interface InstallPackResult {
  courseId: string;
  isUpgrade: boolean;
  previousVersion?: string;
  version: string;
  counts: {
    chapters: number;
    questions: number;
    knowledgeCards: number;
    plans: number;
    dailyGuides: number;
    assets: number;
  };
}

/**
 * 幂等安装或升级一个 .examhub 课程包
 * 严格隔离原则：仅更新课程内容表，绝不修改或清除 attempts/favorites/qa_notes/plan_progress！
 */
export async function installCoursePack(
  bundle: CoursePackBundle,
  assets: Array<{ path: string; blob: Blob; mimeType: string }> = [],
): Promise<InstallPackResult> {
  const { manifest } = bundle;
  const courseId = manifest.course.id;
  const timestamp = nowIso();

  const existing = await db.courses.get(courseId);

  const courseRecord: InstalledCourseRecord = {
    ...manifest.course,
    pack_id: manifest.pack_id,
    version: manifest.version,
    author: manifest.author || 'Community',
    description: manifest.description || '',
    source_url: manifest.source_url,
    reason_presets: bundle.reason_presets,
    installed_at: existing?.installed_at ?? timestamp,
    updated_at: timestamp,
  };

  const chapterRecords: ChapterRecord[] = bundle.chapters.map((ch) => ({
    ...ch,
    course_id: courseId,
    key: `${courseId}::${ch.chapter_no}`,
  }));

  const questionRecords: QuestionRecord[] = bundle.questions.map((q) => ({
    ...q,
    course_id: courseId,
  }));

  const cardRecords: KnowledgeCardRecord[] = bundle.knowledge_cards.map((c) => ({
    ...c,
    course_id: courseId,
  }));

  const planRecords: StudyPlanRecord[] = bundle.plans.map((p) => ({
    ...p,
    course_id: courseId,
  }));

  const guideRecords: DailyGuideRecord[] = bundle.daily_guides.map((g) => ({
    ...g,
    course_id: courseId,
  }));

  const blobRecords: BlobAssetRecord[] = assets.map((a) => ({
    key: `asset::${courseId}::${a.path.replace(/^\/+/, '')}`,
    kind: 'course_asset',
    course_id: courseId,
    filename: a.path,
    mime_type: a.mimeType,
    size: a.blob.size,
    blob: a.blob,
    created_at: timestamp,
  }));

  await db.transaction(
    'rw',
    [
      db.courses,
      db.chapters,
      db.questions,
      db.knowledge_cards,
      db.study_plans,
      db.daily_guides,
      db.blobs,
    ],
    async () => {
      // 替换该课程的只读目录/题库内容，但不动用户作答与进度表
      await db.chapters.where('course_id').equals(courseId).delete();
      await db.questions.where('course_id').equals(courseId).delete();
      await db.knowledge_cards.where('course_id').equals(courseId).delete();
      await db.study_plans.where('course_id').equals(courseId).delete();
      await db.daily_guides.where('course_id').equals(courseId).delete();
      await db.blobs
        .where('course_id')
        .equals(courseId)
        .filter((b) => b.kind === 'course_asset')
        .delete();

      await db.courses.put(courseRecord);
      if (chapterRecords.length) await db.chapters.bulkPut(chapterRecords);
      if (questionRecords.length) await db.questions.bulkPut(questionRecords);
      if (cardRecords.length) await db.knowledge_cards.bulkPut(cardRecords);
      if (planRecords.length) await db.study_plans.bulkPut(planRecords);
      if (guideRecords.length) await db.daily_guides.bulkPut(guideRecords);
      if (blobRecords.length) await db.blobs.bulkPut(blobRecords);
    },
  );

  return {
    courseId,
    isUpgrade: Boolean(existing),
    previousVersion: existing?.version,
    version: manifest.version,
    counts: {
      chapters: chapterRecords.length,
      questions: questionRecords.length,
      knowledgeCards: cardRecords.length,
      plans: planRecords.length,
      dailyGuides: guideRecords.length,
      assets: blobRecords.length,
    },
  };
}

/** 卸载课程包（默认保留用户刷题记录，传入 purgeUserData=true 才彻底清除） */
export async function uninstallCoursePack(
  courseId: string,
  purgeUserData = false,
): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.courses,
      db.chapters,
      db.questions,
      db.knowledge_cards,
      db.study_plans,
      db.daily_guides,
      db.blobs,
      db.attempts,
      db.favorites,
      db.qa_notes,
      db.custom_papers,
      db.plan_progress,
      db.review_schedules,
      db.deferred_tasks,
    ],
    async () => {
      await db.courses.delete(courseId);
      await db.chapters.where('course_id').equals(courseId).delete();
      await db.questions.where('course_id').equals(courseId).delete();
      await db.knowledge_cards.where('course_id').equals(courseId).delete();
      await db.study_plans.where('course_id').equals(courseId).delete();
      await db.daily_guides.where('course_id').equals(courseId).delete();
      await db.blobs
        .where('course_id')
        .equals(courseId)
        .filter((b) => b.kind === 'course_asset')
        .delete();

      if (purgeUserData) {
        await db.attempts.where('course_id').equals(courseId).delete();
        await db.favorites.where('course_id').equals(courseId).delete();
        await db.qa_notes.where('course_id').equals(courseId).delete();
        await db.custom_papers.where('course_id').equals(courseId).delete();
        await db.plan_progress.where('course_id').equals(courseId).delete();
        await db.review_schedules.where('course_id').equals(courseId).delete();
        await db.deferred_tasks.where('course_id').equals(courseId).delete();
      }
    },
  );
}

export async function listInstalledCourses(): Promise<InstalledCourseRecord[]> {
  return db.courses.toArray();
}

export async function getCourseChapters(courseId: string): Promise<ChapterRecord[]> {
  const rows = await db.chapters.where('course_id').equals(courseId).toArray();
  return rows.sort((a, b) => a.chapter_no - b.chapter_no);
}

export async function getCourseQuestions(courseId: string): Promise<QuestionRecord[]> {
  return db.questions.where('course_id').equals(courseId).toArray();
}

export async function getCoursePlans(courseId: string): Promise<StudyPlanRecord[]> {
  const slotRank: Record<string, number> = { D1: 1, D2: 2, D3: 3, D4: 4, WE: 5, MOCK: 6 };
  const rows = await db.study_plans.where('course_id').equals(courseId).toArray();
  return rows.sort((a, b) => {
    if (a.week_no !== b.week_no) return a.week_no - b.week_no;
    return (slotRank[a.day_slot] ?? 9) - (slotRank[b.day_slot] ?? 9);
  });
}

export async function getCourseCards(courseId: string): Promise<KnowledgeCardRecord[]> {
  const rows = await db.knowledge_cards.where('course_id').equals(courseId).toArray();
  return rows.sort((a, b) => a.chapter_no - b.chapter_no);
}

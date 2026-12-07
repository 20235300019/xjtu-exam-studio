import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { mergeKnowledgeNotesStores } from '@/core/knowledge-notes';
import { computeNextReviewSchedule } from '@/core/spaced-review';
import {
  db,
  getDeviceId,
  loadKnowledgeNotesStore,
  loadScheduleProfile,
  loadV2Preferences,
  nowIso,
  saveKnowledgeNotesStore,
  saveScheduleProfile,
  saveV2Preferences,
} from '@/storage';
import {
  BackupBundleSchema,
  KnowledgeNotesStoreSchema,
  V2UserPreferencesSchema,
  type BackupBundle,
  type ReviewScheduleRecord,
} from '@/types';

export interface MergeBackupResult {
  attemptsAdded: number;
  favoritesMerged: number;
  qaNotesAdded: number;
  customPapersMerged: number;
  planProgressMerged: number;
  deferredTasksMerged: number;
  scheduleImported: boolean;
  knowledgeNotesMerged: number;
}

/** 采集当前设备全部个人学习进度为脱敏 BackupBundle（不含 API Key/密码） */
export async function collectBackupBundle(): Promise<BackupBundle> {
  const [
    deviceId,
    courses,
    attempts,
    favorites,
    qaNotes,
    customPapers,
    planProgress,
    reviewSchedules,
    deferredTasks,
    scheduleProfile,
    v2Preferences,
    knowledgeNotesStore,
  ] = await Promise.all([
    getDeviceId(),
    db.courses.toArray(),
    db.attempts.toArray(),
    db.favorites.toArray(),
    db.qa_notes.toArray(),
    db.custom_papers.toArray(),
    db.plan_progress.toArray(),
    db.review_schedules.toArray(),
    db.deferred_tasks.toArray(),
    loadScheduleProfile(),
    loadV2Preferences(),
    loadKnowledgeNotesStore(),
  ]);

  const exportedAt = nowIso();
  return {
    meta: {
      schema_version: '1.0',
      device_id: deviceId,
      exported_at: exportedAt,
      installed_pack_ids: courses.map((c) => c.pack_id),
    },
    attempts,
    favorites,
    qa_notes: qaNotes,
    custom_papers: customPapers,
    plan_progress: planProgress,
    review_schedules: reviewSchedules,
    deferred_tasks: deferredTasks,
    schedule_profile: scheduleProfile,
    settings_safe: {
      v2_preferences: v2Preferences,
      knowledge_notes: knowledgeNotesStore,
    },
  };
}

/** 将 BackupBundle 打包为 .examhub-backup (ZIP) Blob */
export function packBackupBundleToBlob(bundle: BackupBundle): {
  filename: string;
  blob: Blob;
} {
  const files: Record<string, Uint8Array> = {
    'meta.json': strToU8(JSON.stringify(bundle.meta, null, 2)),
    'attempts.json': strToU8(JSON.stringify(bundle.attempts, null, 2)),
    'favorites.json': strToU8(JSON.stringify(bundle.favorites, null, 2)),
    'qa_notes.json': strToU8(JSON.stringify(bundle.qa_notes, null, 2)),
    'custom_papers.json': strToU8(JSON.stringify(bundle.custom_papers, null, 2)),
    'plan_progress.json': strToU8(JSON.stringify(bundle.plan_progress, null, 2)),
    'review_schedules.json': strToU8(JSON.stringify(bundle.review_schedules, null, 2)),
    'deferred_tasks.json': strToU8(JSON.stringify(bundle.deferred_tasks, null, 2)),
  };

  if (bundle.schedule_profile) {
    files['schedule_profile.json'] = strToU8(JSON.stringify(bundle.schedule_profile, null, 2));
  }
  if (bundle.settings_safe) {
    files['settings_safe.json'] = strToU8(JSON.stringify(bundle.settings_safe, null, 2));
  }

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);

  const dateStamp = (bundle.meta.exported_at || nowIso()).slice(0, 10);
  return {
    filename: `xjtu-exam-studio-${dateStamp}.examhub-backup`,
    blob: new Blob([copy], { type: 'application/zip' }),
  };
}

/** 导出当前设备全部个人学习进度为 .examhub-backup (ZIP)（默认脱敏不含 API Key/密码） */
export async function exportPersonalBackupToBlob(): Promise<{
  filename: string;
  blob: Blob;
  bundle: BackupBundle;
}> {
  const bundle = await collectBackupBundle();
  const { filename, blob } = packBackupBundleToBlob(bundle);
  return { filename, blob, bundle };
}

function readZipJson<T>(entries: Record<string, Uint8Array>, name: string): T | undefined {
  const key = Object.keys(entries).find((k) => k === name || k.endsWith(`/${name}`));
  if (!key) return undefined;
  return JSON.parse(strFromU8(entries[key])) as T;
}

/** 解析 .examhub-backup (ZIP) 或单文件 JSON 备份 */
export async function parseBackupFile(file: File): Promise<BackupBundle> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let raw: unknown;

  if (file.name.toLowerCase().endsWith('.json')) {
    raw = JSON.parse(strFromU8(buf));
  } else {
    try {
      const entries = unzipSync(buf);
      raw = {
        meta: readZipJson(entries, 'meta.json'),
        attempts: readZipJson(entries, 'attempts.json') ?? [],
        favorites: readZipJson(entries, 'favorites.json') ?? [],
        qa_notes: readZipJson(entries, 'qa_notes.json') ?? [],
        custom_papers: readZipJson(entries, 'custom_papers.json') ?? [],
        plan_progress: readZipJson(entries, 'plan_progress.json') ?? [],
        review_schedules: readZipJson(entries, 'review_schedules.json') ?? [],
        deferred_tasks: readZipJson(entries, 'deferred_tasks.json') ?? [],
        schedule_profile: readZipJson(entries, 'schedule_profile.json') ?? null,
        settings_safe: readZipJson(entries, 'settings_safe.json'),
      };
    } catch {
      raw = JSON.parse(strFromU8(buf));
    }
  }

  return BackupBundleSchema.parse(raw);
}

/**
 * 智能无冲突合并个人进度包（支持多端增量合并 & 幂等重导）
 * - attempts / qa_notes：按 UUID 去重合并（保留两端的全部历史记录）
 * - favorites / custom_papers / plan_progress / review_schedules / deferred_tasks：按 updated_at 较新者胜出
 * - 若备份来自旧库没有 review_schedules，则按历史 attempts 自动回填遗忘曲线排期
 */
export async function mergeBackupBundle(bundle: BackupBundle): Promise<MergeBackupResult> {
  let attemptsAdded = 0;
  let favoritesMerged = 0;
  let qaNotesAdded = 0;
  let customPapersMerged = 0;
  let planProgressMerged = 0;
  let deferredTasksMerged = 0;
  let scheduleImported = false;
  let knowledgeNotesMerged = 0;

  await db.transaction(
    'rw',
    [
      db.attempts,
      db.favorites,
      db.qa_notes,
      db.custom_papers,
      db.plan_progress,
      db.review_schedules,
      db.deferred_tasks,
    ],
    async () => {
      // 1. 合并 attempts（按 UUID 去重）
      const existingAttIds = new Set(await db.attempts.toCollection().primaryKeys());
      const newAttempts = bundle.attempts.filter((a) => !existingAttIds.has(a.id));
      if (newAttempts.length) {
        await db.attempts.bulkPut(newAttempts);
        attemptsAdded = newAttempts.length;
      }

      // 2. 合并 favorites（保留更新的时间戳）
      for (const fav of bundle.favorites) {
        const cur = await db.favorites.get(fav.question_id);
        if (!cur || fav.updated_at >= cur.updated_at) {
          await db.favorites.put(fav);
          favoritesMerged++;
        }
      }

      // 3. 合并 qa_notes（按 updated_at 最新者胜出，兼容 deleted_at 软删除）
      for (const note of bundle.qa_notes) {
        const cur = await db.qa_notes.get(note.id);
        if (!cur) {
          await db.qa_notes.put(note);
          qaNotesAdded++;
        } else if (note.updated_at > cur.updated_at) {
          await db.qa_notes.put(note);
        }
      }

      // 4. 合并 custom_papers
      for (const cp of bundle.custom_papers) {
        const cur = await db.custom_papers.get(cp.id);
        if (!cur || cp.updated_at >= cur.updated_at) {
          await db.custom_papers.put(cp);
          customPapersMerged++;
        }
      }

      // 5. 合并 plan_progress
      for (const pp of bundle.plan_progress) {
        const cur = await db.plan_progress.get(pp.plan_id);
        if (!cur || pp.updated_at >= cur.updated_at) {
          await db.plan_progress.put(pp);
          planProgressMerged++;
        }
      }

      // 6. 合并 review_schedules，若备份未带排期则基于历史 attempts 自动回填
      if (bundle.review_schedules.length > 0) {
        for (const rs of bundle.review_schedules) {
          const cur = await db.review_schedules.get(rs.question_id);
          if (!cur || rs.updated_at >= cur.updated_at) {
            await db.review_schedules.put(rs);
          }
        }
      } else if (newAttempts.length > 0) {
        const sortedAsc = [...newAttempts].sort((a, b) =>
          a.created_at.localeCompare(b.created_at),
        );
        const scheduleMap = new Map<string, ReviewScheduleRecord>();
        for (const att of sortedAsc) {
          const prev =
            scheduleMap.get(att.question_id) ?? (await db.review_schedules.get(att.question_id));
          const next = computeNextReviewSchedule(
            att.question_id,
            att.course_id,
            att.result,
            prev,
            att.attempt_date,
          );
          scheduleMap.set(att.question_id, next);
        }
        await db.review_schedules.bulkPut([...scheduleMap.values()]);
      }

      // 7. 合并 deferred_tasks（按 updated_at 最新者胜出，支持跨端软删除与转池同步）
      for (const dt of bundle.deferred_tasks) {
        const cur = await db.deferred_tasks.get(dt.question_id);
        if (!cur || dt.updated_at >= cur.updated_at) {
          await db.deferred_tasks.put(dt);
          deferredTasksMerged++;
        }
      }
    },
  );

  if (bundle.schedule_profile) {
    const existing = await loadScheduleProfile();
    if (!existing || bundle.schedule_profile.updated_at >= existing.updated_at) {
      await saveScheduleProfile(bundle.schedule_profile);
      scheduleImported = true;
    }
  }

  const rawV2Prefs = bundle.settings_safe?.v2_preferences;
  if (rawV2Prefs) {
    const parsedRemote = V2UserPreferencesSchema.safeParse(rawV2Prefs);
    if (parsedRemote.success) {
      const localV2 = await loadV2Preferences();
      const mergedCoursePrefs = { ...localV2.course_prefs };
      for (const [cid, remotePrefs] of Object.entries(parsedRemote.data.course_prefs)) {
        const localCourse = mergedCoursePrefs[cid];
        if (!localCourse || remotePrefs.updated_at >= localCourse.updated_at) {
          mergedCoursePrefs[cid] = remotePrefs;
        }
      }
      await saveV2Preferences({
        course_prefs: mergedCoursePrefs,
        updated_at:
          parsedRemote.data.updated_at >= localV2.updated_at
            ? parsedRemote.data.updated_at
            : localV2.updated_at || nowIso(),
      });
    }
  }

  const rawKnowledgeNotes = bundle.settings_safe?.knowledge_notes;
  if (rawKnowledgeNotes) {
    const parsedNotes = KnowledgeNotesStoreSchema.safeParse(rawKnowledgeNotes);
    if (parsedNotes.success) {
      const localNotes = await loadKnowledgeNotesStore();
      const { merged, mergedCount } = mergeKnowledgeNotesStores(localNotes, parsedNotes.data);
      if (mergedCount > 0) {
        await saveKnowledgeNotesStore({
          ...merged,
          updated_at: merged.updated_at || nowIso(),
        });
        knowledgeNotesMerged = mergedCount;
      }
    }
  }

  return {
    attemptsAdded,
    favoritesMerged,
    qaNotesAdded,
    customPapersMerged,
    planProgressMerged,
    deferredTasksMerged,
    scheduleImported,
    knowledgeNotesMerged,
  };
}

export async function importBackupFromFile(file: File): Promise<MergeBackupResult> {
  const bundle = await parseBackupFile(file);
  return mergeBackupBundle(bundle);
}

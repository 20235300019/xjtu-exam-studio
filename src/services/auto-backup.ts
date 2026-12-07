import {
  collectBackupBundle,
  mergeBackupBundle,
  packBackupBundleToBlob,
  type MergeBackupResult,
} from './backup-io';
import { db, nowIso } from '@/storage';
import { BackupBundleSchema, type AppSettings, type BackupBundle } from '@/types';

export const SILENT_SNAPSHOT_KEY = 'silent_backup_snapshot_v1';
export const DAILY_WEBDAV_SYNC_INTERVAL_MS = 20 * 60 * 60 * 1000;

export interface SilentBackupMeta {
  saved_at: string;
  attempt_count: number;
  qa_note_count: number;
  size_bytes: number;
}

export interface SilentBackupSnapshot {
  meta: SilentBackupMeta;
  bundle: BackupBundle;
}

let silentSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
let snapshotInFlight = false;

/**
 * 立即将当前完整脱敏进度写入 db.kv_settings（仅保留最近 1 份静默快照）
 */
export async function saveSilentLocalSnapshot(): Promise<SilentBackupSnapshot> {
  const bundle = await collectBackupBundle();
  const savedAt = nowIso();
  const serialized = JSON.stringify(bundle);
  const sizeBytes = new TextEncoder().encode(serialized).byteLength;

  const snapshot: SilentBackupSnapshot = {
    meta: {
      saved_at: savedAt,
      attempt_count: bundle.attempts.length,
      qa_note_count: bundle.qa_notes.filter((n) => !n.deleted_at).length,
      size_bytes: sizeBytes,
    },
    bundle,
  };

  await db.kv_settings.put({
    key: SILENT_SNAPSHOT_KEY,
    value: snapshot,
    updated_at: savedAt,
  });

  return snapshot;
}

/**
 * 防抖调度静默本地快照（默认 4 秒后后台写入，错误完全捕获，绝不阻塞正常打卡）
 */
export function scheduleSilentLocalSnapshot(delayMs = 4000): void {
  try {
    if (silentSnapshotTimer) {
      clearTimeout(silentSnapshotTimer);
    }
    silentSnapshotTimer = setTimeout(() => {
      silentSnapshotTimer = null;
      if (snapshotInFlight) return;
      snapshotInFlight = true;
      void saveSilentLocalSnapshot()
        .catch((err) => {
          console.warn('[auto-backup] 静默快照写入失败（已忽略）:', err);
        })
        .finally(() => {
          snapshotInFlight = false;
        });
    }, delayMs);
  } catch (err) {
    console.warn('[auto-backup] 调度静默快照失败（已忽略）:', err);
  }
}

/** 读取最近一次本地静默快照 */
export async function loadSilentLocalSnapshot(): Promise<SilentBackupSnapshot | null> {
  try {
    const entry = await db.kv_settings.get(SILENT_SNAPSHOT_KEY);
    if (!entry || typeof entry.value !== 'object' || !entry.value) return null;
    const raw = entry.value as { meta?: unknown; bundle?: unknown };
    const parsedBundle = BackupBundleSchema.safeParse(raw.bundle);
    if (!parsedBundle.success) return null;

    const rawMeta = (raw.meta ?? {}) as Partial<SilentBackupMeta>;
    const bundle = parsedBundle.data;
    const meta: SilentBackupMeta = {
      saved_at: typeof rawMeta.saved_at === 'string' ? rawMeta.saved_at : entry.updated_at || '',
      attempt_count:
        typeof rawMeta.attempt_count === 'number' ? rawMeta.attempt_count : bundle.attempts.length,
      qa_note_count:
        typeof rawMeta.qa_note_count === 'number'
          ? rawMeta.qa_note_count
          : bundle.qa_notes.filter((n) => !n.deleted_at).length,
      size_bytes: typeof rawMeta.size_bytes === 'number' ? rawMeta.size_bytes : 0,
    };

    return { meta, bundle };
  } catch {
    return null;
  }
}

/** 将最近一次本地静默快照打包为 .examhub-backup ZIP Blob */
export async function exportSilentSnapshotToBlob(): Promise<{
  filename: string;
  blob: Blob;
  snapshot: SilentBackupSnapshot;
}> {
  const snapshot = await loadSilentLocalSnapshot();
  if (!snapshot) {
    throw new Error('暂无可用的本地静默快照，请先完成至少一次刷题打卡。');
  }
  const { filename, blob } = packBackupBundleToBlob(snapshot.bundle);
  return {
    filename: filename.replace('.examhub-backup', '-silent-snapshot.examhub-backup'),
    blob,
    snapshot,
  };
}

/** 从最近一次本地静默快照无损合并恢复进度 */
export async function restoreFromSilentSnapshot(): Promise<MergeBackupResult> {
  const snapshot = await loadSilentLocalSnapshot();
  if (!snapshot) {
    throw new Error('暂无可用的本地静默快照。');
  }
  return mergeBackupBundle(snapshot.bundle);
}

/**
 * 判断是否满足「每日自动云同步」触发条件（纯函数）：
 * 仅在开关开启 + 已填写 WebDAV 账密 + 在线 + 距 last_sync_at 超过 20 小时时返回 true
 */
export function shouldRunDailyWebDavSync(
  settings: Pick<
    AppSettings,
    'auto_daily_webdav_sync' | 'webdav_url' | 'webdav_username' | 'webdav_password' | 'last_sync_at'
  >,
  nowMs: number,
  isOnline: boolean,
): boolean {
  if (!settings.auto_daily_webdav_sync) return false;
  if (!isOnline) return false;
  if (
    !settings.webdav_url.trim() ||
    !settings.webdav_username.trim() ||
    !settings.webdav_password.trim()
  ) {
    return false;
  }

  const lastSyncStr = settings.last_sync_at?.trim();
  if (!lastSyncStr) return true;

  const lastSyncMs = Date.parse(lastSyncStr);
  if (!Number.isFinite(lastSyncMs)) return true;

  return nowMs - lastSyncMs >= DAILY_WEBDAV_SYNC_INTERVAL_MS;
}

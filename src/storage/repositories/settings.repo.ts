import { db } from '../db';
import { createUuid, nowIso } from '../platform';
import { DEFAULT_APP_SETTINGS, type AppSettings, type ScheduleProfile } from '@/types';

const SETTINGS_KEY = 'app_settings';
const DEVICE_ID_KEY = 'device_id';
const SCHEDULE_PROFILE_KEY = 'schedule_profile';

export async function getDeviceId(): Promise<string> {
  const existing = await db.kv_settings.get(DEVICE_ID_KEY);
  if (existing && typeof existing.value === 'string' && existing.value) {
    return existing.value;
  }
  const id = `dev-${createUuid().slice(0, 8)}`;
  await db.kv_settings.put({ key: DEVICE_ID_KEY, value: id, updated_at: nowIso() });
  return id;
}

export async function loadAppSettings(): Promise<AppSettings> {
  const entry = await db.kv_settings.get(SETTINGS_KEY);
  if (!entry || typeof entry.value !== 'object' || !entry.value) {
    return { ...DEFAULT_APP_SETTINGS };
  }
  const raw = entry.value as Record<string, unknown>;
  // 显式提取有效配置字段，静默忽略旧版本残留的 API Key / 模型等废弃字段
  return {
    gemini_app_url:
      typeof raw.gemini_app_url === 'string' && raw.gemini_app_url.trim()
        ? raw.gemini_app_url
        : DEFAULT_APP_SETTINGS.gemini_app_url,
    materials_proxy_url:
      typeof raw.materials_proxy_url === 'string'
        ? raw.materials_proxy_url
        : DEFAULT_APP_SETTINGS.materials_proxy_url,
    webdav_url:
      typeof raw.webdav_url === 'string' ? raw.webdav_url : DEFAULT_APP_SETTINGS.webdav_url,
    webdav_username:
      typeof raw.webdav_username === 'string'
        ? raw.webdav_username
        : DEFAULT_APP_SETTINGS.webdav_username,
    webdav_password:
      typeof raw.webdav_password === 'string'
        ? raw.webdav_password
        : DEFAULT_APP_SETTINGS.webdav_password,
    webdav_path:
      typeof raw.webdav_path === 'string' ? raw.webdav_path : DEFAULT_APP_SETTINGS.webdav_path,
    blind_hide_meta_default:
      typeof raw.blind_hide_meta_default === 'boolean'
        ? raw.blind_hide_meta_default
        : DEFAULT_APP_SETTINGS.blind_hide_meta_default,
    active_course_id:
      typeof raw.active_course_id === 'string'
        ? raw.active_course_id
        : DEFAULT_APP_SETTINGS.active_course_id,
    last_sync_at:
      typeof raw.last_sync_at === 'string' ? raw.last_sync_at : DEFAULT_APP_SETTINGS.last_sync_at,
  };
}

export async function saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await loadAppSettings();
  const next: AppSettings = { ...current, ...patch };
  await db.kv_settings.put({
    key: SETTINGS_KEY,
    value: next,
    updated_at: nowIso(),
  });
  return next;
}

export async function loadScheduleProfile(): Promise<ScheduleProfile | null> {
  const entry = await db.kv_settings.get(SCHEDULE_PROFILE_KEY);
  if (!entry || typeof entry.value !== 'object' || !entry.value) return null;
  return entry.value as ScheduleProfile;
}

export async function saveScheduleProfile(profile: ScheduleProfile): Promise<void> {
  await db.kv_settings.put({
    key: SCHEDULE_PROFILE_KEY,
    value: { ...profile, updated_at: nowIso() },
    updated_at: nowIso(),
  });
}

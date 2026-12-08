import { db } from '../db';
import { createUuid, nowIso } from '../platform';
import { migrateLegacyAiSettings } from '@/services/ai-launcher';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_COURSE_STUDY_PREFS,
  DEFAULT_V2_USER_PREFERENCES,
  V2UserPreferencesSchema,
  type AppSettings,
  type CourseStudyPrefs,
  type ScheduleProfile,
  type V2UserPreferences,
} from '@/types';

const SETTINGS_KEY = 'app_settings';
const DEVICE_ID_KEY = 'device_id';
const SCHEDULE_PROFILE_KEY = 'schedule_profile';
const V2_PREFS_KEY = 'v2_user_preferences';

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
  const aiSettings = migrateLegacyAiSettings(raw);
  // 显式提取有效配置字段，静默忽略旧版本残留的 API Key / 模型等废弃字段
  return {
    ...aiSettings,
    theme_mode:
      raw.theme_mode === 'light' || raw.theme_mode === 'dark' || raw.theme_mode === 'system'
        ? raw.theme_mode
        : DEFAULT_APP_SETTINGS.theme_mode,
    materials_proxy_url:
      typeof raw.materials_proxy_url === 'string'
        ? raw.materials_proxy_url
        : DEFAULT_APP_SETTINGS.materials_proxy_url,
    catalog_url:
      typeof raw.catalog_url === 'string' && raw.catalog_url.trim()
        ? raw.catalog_url
        : DEFAULT_APP_SETTINGS.catalog_url,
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
    skip_careless_reason_modal:
      typeof raw.skip_careless_reason_modal === 'boolean'
        ? raw.skip_careless_reason_modal
        : DEFAULT_APP_SETTINGS.skip_careless_reason_modal,
    active_course_id:
      typeof raw.active_course_id === 'string'
        ? raw.active_course_id
        : DEFAULT_APP_SETTINGS.active_course_id,
    last_sync_at:
      typeof raw.last_sync_at === 'string' ? raw.last_sync_at : DEFAULT_APP_SETTINGS.last_sync_at,
    auto_daily_webdav_sync:
      typeof raw.auto_daily_webdav_sync === 'boolean'
        ? raw.auto_daily_webdav_sync
        : DEFAULT_APP_SETTINGS.auto_daily_webdav_sync,
    update_channel:
      raw.update_channel === 'auto' ||
      raw.update_channel === 'ghproxy' ||
      raw.update_channel === 'github'
        ? raw.update_channel
        : DEFAULT_APP_SETTINGS.update_channel,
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

/** 读取 v2.0 扩展偏好设置（未配置或解析失败时返回安全默认值） */
export async function loadV2Preferences(): Promise<V2UserPreferences> {
  const entry = await db.kv_settings.get(V2_PREFS_KEY);
  if (!entry || typeof entry.value !== 'object' || !entry.value) {
    return { ...DEFAULT_V2_USER_PREFERENCES, course_prefs: {} };
  }
  const parsed = V2UserPreferencesSchema.safeParse(entry.value);
  if (!parsed.success) {
    return { ...DEFAULT_V2_USER_PREFERENCES, course_prefs: {} };
  }
  return parsed.data;
}

/** 保存完整的 v2.0 扩展偏好设置 */
export async function saveV2Preferences(prefs: V2UserPreferences): Promise<V2UserPreferences> {
  const normalized: V2UserPreferences = {
    ...prefs,
    updated_at: prefs.updated_at || nowIso(),
  };
  await db.kv_settings.put({
    key: V2_PREFS_KEY,
    value: normalized,
    updated_at: nowIso(),
  });
  return normalized;
}

/** 获取指定课程的 v2.0 学习偏好（含默认值兜底） */
export function getCourseStudyPrefs(
  prefs: V2UserPreferences | null | undefined,
  courseId: string,
): CourseStudyPrefs {
  const raw = courseId ? prefs?.course_prefs?.[courseId] : undefined;
  if (!raw) return { ...DEFAULT_COURSE_STUDY_PREFS };
  return {
    ...DEFAULT_COURSE_STUDY_PREFS,
    ...raw,
    learned_chapters: Array.isArray(raw.learned_chapters) ? raw.learned_chapters : [],
    chapter_order: Array.isArray(raw.chapter_order) ? raw.chapter_order : [],
    exam_date: typeof raw.exam_date === 'string' ? raw.exam_date : '',
  };
}

/** 局部更新指定课程的 v2.0 学习偏好并持久化到 kv_settings */
export async function updateCourseStudyPrefs(
  courseId: string,
  patch: Partial<CourseStudyPrefs>,
): Promise<CourseStudyPrefs> {
  const currentAll = await loadV2Preferences();
  const prev = getCourseStudyPrefs(currentAll, courseId);
  const ts = nowIso();
  const nextCourse: CourseStudyPrefs = {
    ...prev,
    ...patch,
    updated_at: ts,
  };
  const nextAll: V2UserPreferences = {
    course_prefs: {
      ...currentAll.course_prefs,
      [courseId]: nextCourse,
    },
    updated_at: ts,
  };
  await saveV2Preferences(nextAll);
  return nextCourse;
}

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
  return {
    ...DEFAULT_APP_SETTINGS,
    ...(entry.value as Partial<AppSettings>),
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

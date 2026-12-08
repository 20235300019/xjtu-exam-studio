/**
 * 运行载体探测与平台能力抽象（为第 4 阶段接入 Tauri v2 桌面壳预留边界）
 */
export interface PlatformInfo {
  isTauri: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isHarmonyOS: boolean;
  isStandalonePWA: boolean;
}

export function detectPlatform(): PlatformInfo {
  if (typeof window === 'undefined') {
    return {
      isTauri: false,
      isIOS: false,
      isAndroid: false,
      isHarmonyOS: false,
      isStandalonePWA: false,
    };
  }
  const win = window as unknown as Record<string, unknown>;
  const isTauri = Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isHarmonyOS = /HarmonyOS|OpenHarmony/i.test(ua);
  const isAndroid = /Android/i.test(ua) && !isHarmonyOS;
  const isStandalonePWA =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone);

  return { isTauri, isIOS, isAndroid, isHarmonyOS, isStandalonePWA };
}

export type RuntimeLabel =
  | 'Android / 鸿蒙 APK'
  | '桌面客户端'
  | '独立 PWA'
  | '浏览器网页';

/** 根据当前宿主环境返回统一的运行形态标签 */
export function getPlatformRuntimeLabel(
  platform: PlatformInfo = detectPlatform(),
): RuntimeLabel {
  if (platform.isTauri) {
    if (platform.isAndroid || platform.isHarmonyOS) {
      return 'Android / 鸿蒙 APK';
    }
    return '桌面客户端';
  }
  if (platform.isStandalonePWA) return '独立 PWA';
  return '浏览器网页';
}

/** 生成兼容全浏览器（含非 HTTPS 局域网 Safari）的 UUID v4 */
export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** 获取当前本地日期 YYYY-MM-DD */
export function getLocalDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 获取当前 ISO 时间戳 */
export function nowIso(): string {
  return new Date().toISOString();
}

export interface StoragePersistenceStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
}

/** 向浏览器申请持久化存储权限（防止 iOS/iPadOS Safari 7 天未访问自动清空 IndexedDB） */
export async function requestPersistentStorage(): Promise<StoragePersistenceStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  try {
    let persisted = false;
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    }
    let usageBytes: number | undefined;
    let quotaBytes: number | undefined;
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage;
      quotaBytes = est.quota;
    }
    return { supported: true, persisted, usageBytes, quotaBytes };
  } catch {
    return { supported: true, persisted: false };
  }
}

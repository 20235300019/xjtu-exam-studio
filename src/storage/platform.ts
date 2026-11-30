/**
 * 运行载体探测与平台能力抽象（为第 4 阶段接入 Tauri v2 桌面壳预留边界）
 */
export interface PlatformInfo {
  isTauri: boolean;
  isIOS: boolean;
  isStandalonePWA: boolean;
}

export function detectPlatform(): PlatformInfo {
  if (typeof window === 'undefined') {
    return { isTauri: false, isIOS: false, isStandalonePWA: false };
  }
  const win = window as unknown as Record<string, unknown>;
  const isTauri = Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalonePWA =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone);

  return { isTauri, isIOS, isStandalonePWA };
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

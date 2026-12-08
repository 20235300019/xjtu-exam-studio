import type { PlatformInfo } from '@/storage/platform';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export const INSTALL_DISMISS_AT_KEY = 'xjtu_pwa_install_dismissed_at_v1';
export const INSTALL_PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export type InstallSheetReason = 'auto' | 'first_course' | 'manual';

export interface PwaInstallSnapshot {
  canPromptNatively: boolean;
  isInstalled: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
let listenersInitialized = false;

const stateListeners = new Set<(snap: PwaInstallSnapshot) => void>();
const openSheetListeners = new Set<(reason: InstallSheetReason) => void>();

function emitState(): void {
  const snap = getPwaInstallSnapshot();
  for (const listener of stateListeners) {
    listener(snap);
  }
}

export function getPwaInstallSnapshot(): PwaInstallSnapshot {
  return {
    canPromptNatively: Boolean(deferredPrompt),
    isInstalled: installedInSession,
  };
}

export function subscribePwaInstallState(
  listener: (snap: PwaInstallSnapshot) => void,
): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function openPwaInstallSheet(reason: InstallSheetReason = 'manual'): void {
  for (const listener of openSheetListeners) {
    listener(reason);
  }
}

export function subscribeOpenPwaInstallSheet(
  listener: (reason: InstallSheetReason) => void,
): () => void {
  openSheetListeners.add(listener);
  return () => {
    openSheetListeners.delete(listener);
  };
}

/**
 * 在应用启动最早期注册 beforeinstallprompt / appinstalled 监听，
 * 避免错过 Chromium / 小米平板 / Edge 等浏览器早期派发的安装事件。
 */
export function initPwaInstallListener(): void {
  if (typeof window === 'undefined' || listenersInitialized) return;
  listenersInitialized = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emitState();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedInSession = true;
    emitState();
  });
}

export async function triggerNativePwaInstall(): Promise<
  'accepted' | 'dismissed' | 'unavailable'
> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      deferredPrompt = null;
      installedInSession = true;
      emitState();
    }
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
}

export function getInstallDismissedAt(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(INSTALL_DISMISS_AT_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function isInstallPromptCoolingDown(
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): boolean {
  const dismissedAt = getInstallDismissedAt(storage);
  if (!dismissedAt) return false;
  return nowMs - dismissedAt < INSTALL_PROMPT_COOLDOWN_MS;
}

export function markInstallPromptDismissed(
  nowMs = Date.now(),
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(INSTALL_DISMISS_AT_KEY, String(nowMs));
  } catch {
    // 忽略隐私模式下 localStorage 异常
  }
}

export function clearInstallPromptDismissed(
  storage: Pick<Storage, 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.removeItem(INSTALL_DISMISS_AT_KEY);
  } catch {
    // 忽略隐私模式下 localStorage 异常
  }
}

/**
 * 仅在普通浏览器标签页模式（非独立 PWA、非 Tauri）且 7 天内未点「暂不提醒」时允许自动弹出。
 */
export function shouldShowSmartInstallPrompt(
  platform: Pick<PlatformInfo, 'isStandalonePWA' | 'isTauri'>,
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): boolean {
  if (platform.isStandalonePWA || platform.isTauri) return false;
  return !isInstallPromptCoolingDown(nowMs, storage);
}

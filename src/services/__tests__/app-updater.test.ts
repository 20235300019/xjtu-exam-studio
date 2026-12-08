import { describe, expect, it, vi } from 'vitest';
import {
  INSTALL_DISMISS_AT_KEY,
  INSTALL_PROMPT_COOLDOWN_MS,
  isInstallPromptCoolingDown,
  markInstallPromptDismissed,
  shouldShowSmartInstallPrompt,
} from '@/core/pwa-install';
import {
  compareAppVersions,
  fetchVersionManifest,
  getIgnoredUpdateVersion,
  REMOTE_VERSION_MANIFEST_URL,
  resolveVersionManifestUrl,
  setIgnoredUpdateVersion,
  shouldPromptUpdate,
} from '@/services/app-updater';
import { getPlatformRuntimeLabel } from '@/storage/platform';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

describe('compareAppVersions', () => {
  it('compares semantic version segments with optional v prefix', () => {
    expect(compareAppVersions('2.1.1', '2.1.0')).toBe(1);
    expect(compareAppVersions('v2.2.0', '2.1.9')).toBe(1);
    expect(compareAppVersions('2.1.1', 'v2.1.1')).toBe(0);
    expect(compareAppVersions('2.1', '2.1.0')).toBe(0);
    expect(compareAppVersions('2.0.9', '2.1.0')).toBe(-1);
  });
});

describe('shouldPromptUpdate & ignored version persistence', () => {
  it('prompts only when remote > current and not ignored', () => {
    expect(shouldPromptUpdate('2.1.1', '2.1.0', null)).toBe(true);
    expect(shouldPromptUpdate('2.1.1', '2.1.1', null)).toBe(false);
    expect(shouldPromptUpdate('2.1.0', '2.1.1', null)).toBe(false);
    expect(shouldPromptUpdate('2.1.1', '2.1.0', '2.1.1')).toBe(false);
    expect(shouldPromptUpdate('v2.1.2', '2.1.0', '2.1.1')).toBe(true);
  });

  it('persists ignored version in storage', () => {
    const storage = createMemoryStorage();
    expect(getIgnoredUpdateVersion(storage)).toBeNull();
    setIgnoredUpdateVersion('v2.1.1', storage);
    expect(getIgnoredUpdateVersion(storage)).toBe('2.1.1');
    expect(shouldPromptUpdate('2.1.1', '2.1.0', getIgnoredUpdateVersion(storage))).toBe(false);
  });
});

describe('resolveVersionManifestUrl', () => {
  it('resolves root path for standard Web / PWA deployments', () => {
    expect(
      resolveVersionManifestUrl({ baseUrl: '/', isTauri: false, timestamp: 1700000000000 }),
    ).toBe('/version.json?t=1700000000000');
  });

  it('resolves GitHub Pages subpath with or without trailing slash', () => {
    expect(
      resolveVersionManifestUrl({
        baseUrl: '/xjtu-exam-studio/',
        isTauri: false,
        timestamp: 1700000000000,
      }),
    ).toBe('/xjtu-exam-studio/version.json?t=1700000000000');
    expect(
      resolveVersionManifestUrl({
        baseUrl: '/xjtu-exam-studio',
        isTauri: false,
        timestamp: 1700000000000,
      }),
    ).toBe('/xjtu-exam-studio/version.json?t=1700000000000');
  });

  it('forces remote GitHub Pages manifest URL inside Tauri Desktop / Android APK', () => {
    expect(
      resolveVersionManifestUrl({
        baseUrl: '/',
        isTauri: true,
        timestamp: 1700000000000,
      }),
    ).toBe(`${REMOTE_VERSION_MANIFEST_URL}?t=1700000000000`);

    expect(
      resolveVersionManifestUrl({
        isTauri: true,
        remoteUrl: 'https://example.com/version.json?channel=stable',
        timestamp: 1700000000000,
      }),
    ).toBe('https://example.com/version.json?channel=stable&t=1700000000000');
  });
});

describe('getPlatformRuntimeLabel', () => {
  it('distinguishes Android/HarmonyOS APK, desktop client, standalone PWA, and browser web', () => {
    expect(
      getPlatformRuntimeLabel({
        isTauri: true,
        isIOS: false,
        isAndroid: true,
        isHarmonyOS: false,
        isStandalonePWA: false,
      }),
    ).toBe('Android / 鸿蒙 APK');

    expect(
      getPlatformRuntimeLabel({
        isTauri: true,
        isIOS: false,
        isAndroid: false,
        isHarmonyOS: true,
        isStandalonePWA: false,
      }),
    ).toBe('Android / 鸿蒙 APK');

    expect(
      getPlatformRuntimeLabel({
        isTauri: true,
        isIOS: false,
        isAndroid: false,
        isHarmonyOS: false,
        isStandalonePWA: false,
      }),
    ).toBe('桌面客户端');

    expect(
      getPlatformRuntimeLabel({
        isTauri: false,
        isIOS: true,
        isAndroid: false,
        isHarmonyOS: false,
        isStandalonePWA: true,
      }),
    ).toBe('独立 PWA');

    expect(
      getPlatformRuntimeLabel({
        isTauri: false,
        isIOS: false,
        isAndroid: false,
        isHarmonyOS: false,
        isStandalonePWA: false,
      }),
    ).toBe('浏览器网页');
  });
});

describe('fetchVersionManifest', () => {
  it('fetches remote version.json when running inside Tauri APK/Desktop', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url.startsWith(`${REMOTE_VERSION_MANIFEST_URL}?t=`)).toBe(true);
      expect(init?.cache).toBe('no-store');
      return new Response(
        JSON.stringify({
          latest_version: '2.1.2',
          released_at: '2026-12-09',
          release_notes_url: 'https://github.com/20235300019/xjtu-exam-studio/releases',
          apk_download_url: 'https://github.com/20235300019/xjtu-exam-studio/releases/latest',
          changelog: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const manifest = await fetchVersionManifest('/', 5000, mockFetch, true);
    expect(manifest?.latest_version).toBe('2.1.2');
    expect(manifest?.apk_download_url).toBe(
      'https://github.com/20235300019/xjtu-exam-studio/releases/latest',
    );
  });

  it('fetches version.json with no-store cache and timestamp query', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/^\/xjtu-exam-studio\/version\.json\?t=\d+$/);
      expect(init?.cache).toBe('no-store');
      return new Response(
        JSON.stringify({
          latest_version: '2.1.2',
          released_at: '2026-12-09',
          release_notes_url: 'https://github.com/20235300019/xjtu-exam-studio/releases',
          apk_download_url: '',
          changelog: [
            {
              version: '2.1.2',
              date: '2026-12-09',
              title: '修复',
              highlights: ['修复已知问题'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const manifest = await fetchVersionManifest('/xjtu-exam-studio/', 5000, mockFetch);
    expect(manifest).not.toBeNull();
    expect(manifest?.latest_version).toBe('2.1.2');
    expect(manifest?.changelog).toHaveLength(1);
  });

  it('silently returns null on network error, non-ok status, or invalid schema', async () => {
    const networkFailFetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchVersionManifest('/', 5000, networkFailFetch)).toBeNull();

    const http500Fetch = vi.fn(
      async () => new Response('Server Error', { status: 500 }),
    ) as unknown as typeof fetch;
    expect(await fetchVersionManifest('/', 5000, http500Fetch)).toBeNull();

    const invalidJsonFetch = vi.fn(
      async () => new Response(JSON.stringify({ wrong: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await fetchVersionManifest('/', 5000, invalidJsonFetch)).toBeNull();
  });
});

describe('PWA smart install 7-day cooldown logic', () => {
  it('respects standalone / tauri flags and 7-day dismiss cooldown', () => {
    const storage = createMemoryStorage();
    const browserPlatform = { isStandalonePWA: false, isTauri: false };
    const t0 = 1_700_000_000_000;

    expect(shouldShowSmartInstallPrompt(browserPlatform, t0, storage)).toBe(true);
    expect(shouldShowSmartInstallPrompt({ isStandalonePWA: true, isTauri: false }, t0, storage)).toBe(false);
    expect(shouldShowSmartInstallPrompt({ isStandalonePWA: false, isTauri: true }, t0, storage)).toBe(false);

    markInstallPromptDismissed(t0, storage);
    expect(storage.getItem(INSTALL_DISMISS_AT_KEY)).toBe(String(t0));
    expect(isInstallPromptCoolingDown(t0 + 1000, storage)).toBe(true);
    expect(shouldShowSmartInstallPrompt(browserPlatform, t0 + INSTALL_PROMPT_COOLDOWN_MS - 1, storage)).toBe(false);
    expect(isInstallPromptCoolingDown(t0 + INSTALL_PROMPT_COOLDOWN_MS, storage)).toBe(false);
    expect(shouldShowSmartInstallPrompt(browserPlatform, t0 + INSTALL_PROMPT_COOLDOWN_MS, storage)).toBe(true);
  });
});

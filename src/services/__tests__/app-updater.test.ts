import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  DEFAULT_APK_MIRROR_PREFIXES,
  fetchVersionManifest,
  getAndroidUpdaterBridge,
  getIgnoredUpdateVersion,
  LATEST_APK_DIRECT_URL,
  REMOTE_VERSION_MANIFEST_URL,
  resolveApkDownloadUrls,
  resolveVersionManifestUrl,
  setIgnoredUpdateVersion,
  shouldPromptUpdate,
} from '@/services/app-updater';
import { getPlatformRuntimeLabel } from '@/storage/platform';
import {
  patchAndroidProject,
  patchAndroidStringsXml,
} from '../../../tools/android/patch-android-project.mjs';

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

describe('resolveApkDownloadUrls & AndroidUpdaterBridge', () => {
  it('resolves direct, mirror, and auto fallback URLs according to update channel', () => {
    const manifest = {
      apk_download_url: LATEST_APK_DIRECT_URL,
      apk_mirror_urls: [
        'https://gh-proxy.com/',
        'https://custom-mirror.example.com/app/xjtu-exam-studio-android-arm64.apk',
      ],
    };

    expect(resolveApkDownloadUrls(manifest, 'github')).toEqual([LATEST_APK_DIRECT_URL]);
    expect(resolveApkDownloadUrls(manifest, 'ghproxy')).toEqual([
      `https://gh-proxy.com/${LATEST_APK_DIRECT_URL}`,
      'https://custom-mirror.example.com/app/xjtu-exam-studio-android-arm64.apk',
    ]);
    expect(resolveApkDownloadUrls(manifest, 'auto')).toEqual([
      `https://gh-proxy.com/${LATEST_APK_DIRECT_URL}`,
      'https://custom-mirror.example.com/app/xjtu-exam-studio-android-arm64.apk',
      LATEST_APK_DIRECT_URL,
    ]);
  });

  it('falls back to default mirror prefixes and latest direct URL when manifest omits them', () => {
    const urls = resolveApkDownloadUrls(null, 'auto');
    expect(urls).toEqual([
      ...DEFAULT_APK_MIRROR_PREFIXES.map((prefix) => `${prefix}${LATEST_APK_DIRECT_URL}`),
      LATEST_APK_DIRECT_URL,
    ]);
  });

  it('returns null for getAndroidUpdaterBridge outside Android WebView bridge', () => {
    expect(getAndroidUpdaterBridge()).toBeNull();
  });
});

describe('patchAndroidProject (tools/android/patch-android-project.mjs)', () => {
  it('patches fresh Tauri Android project idempotently without duplicate providers', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xjtu-android-fresh-'));
    try {
      const mainDir = path.join(tmpRoot, 'app/src/main');
      const javaDir = path.join(mainDir, 'java/cn/xjtu/examstudio');
      const valuesDir = path.join(mainDir, 'res/values');
      fs.mkdirSync(javaDir, { recursive: true });
      fs.mkdirSync(valuesDir, { recursive: true });

      fs.writeFileSync(
        path.join(mainDir, 'AndroidManifest.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="XJTU Exam Studio">
        <activity android:name=".MainActivity" android:exported="true" />
    </application>
</manifest>
`,
        'utf8',
      );

      fs.writeFileSync(
        path.join(javaDir, 'MainActivity.kt'),
        `package cn.xjtu.examstudio

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
    }
}
`,
        'utf8',
      );

      fs.writeFileSync(
        path.join(valuesDir, 'themes.xml'),
        `<resources><style name="Theme.App"><item name="android:windowTranslucentStatus">true</item></style></resources>`,
        'utf8',
      );

      fs.writeFileSync(
        path.join(valuesDir, 'strings.xml'),
        `<resources>
    <string name="app_name">XJTU Exam Studio</string>
    <string name="main_activity_title">XJTU Exam Studio</string>
</resources>
`,
        'utf8',
      );

      const first = patchAndroidProject(mainDir);
      expect(first.authority).toBe('${applicationId}.fileprovider');

      const manifestAfterFirst = fs.readFileSync(path.join(mainDir, 'AndroidManifest.xml'), 'utf8');
      const ktAfterFirst = fs.readFileSync(path.join(javaDir, 'MainActivity.kt'), 'utf8');
      const pathsXml = fs.readFileSync(path.join(mainDir, 'res/xml/apk_update_paths.xml'), 'utf8');
      const themesAfter = fs.readFileSync(path.join(valuesDir, 'themes.xml'), 'utf8');
      const stringsAfter = fs.readFileSync(path.join(valuesDir, 'strings.xml'), 'utf8');

      expect(manifestAfterFirst).toContain('android.permission.INTERNET');
      expect(manifestAfterFirst).toContain('android.permission.REQUEST_INSTALL_PACKAGES');
      expect(manifestAfterFirst.match(/androidx\.core\.content\.FileProvider/g)).toHaveLength(1);
      expect(pathsXml).toContain('<cache-path name="apk_updates" path="updates/" />');
      expect(pathsXml).toContain('<external-files-path name="exported_downloads" path="." />');
      expect(pathsXml).toContain('<cache-path name="exported_cache" path="exports/" />');
      expect(themesAfter).toContain('<item name="android:windowTranslucentStatus">false</item>');
      expect(stringsAfter).toContain('<string name="app_name">西域刷题</string>');
      expect(stringsAfter).toContain('<string name="main_activity_title">西域刷题</string>');

      expect(ktAfterFirst).not.toContain('enableEdgeToEdge');
      expect(ktAfterFirst).toContain('WindowCompat.setDecorFitsSystemWindows(window, true)');
      expect(ktAfterFirst).toContain('override fun onWebViewCreate(webView: WebView)');
      expect(ktAfterFirst).toContain('__XJTU_ANDROID_UPDATER__');
      expect(ktAfterFirst).toContain('__XJTU_ANDROID_FILE__');
      expect(ktAfterFirst).toContain('private class AndroidFileBridge');
      expect(ktAfterFirst).toContain('fun beginSaveFile(fileName: String, mimeType: String): String');
      expect(ktAfterFirst).toContain('fun appendSaveChunk(token: String, base64Chunk: String): String');
      expect(ktAfterFirst).toContain('fun finishSaveFile(token: String): String');
      expect(ktAfterFirst).toContain('fun openFile(uriString: String, mimeType: String): String');
      expect(ktAfterFirst).toContain('fun shareFile(uriString: String, mimeType: String, title: String): String');
      expect(ktAfterFirst).toContain('MediaStore.Downloads.EXTERNAL_CONTENT_URI');
      expect(ktAfterFirst).toContain('Environment.DIRECTORY_DOWNLOADS + "/西域刷题"');
      expect(ktAfterFirst).toContain('import android.provider.MediaStore');
      expect(ktAfterFirst).toContain('import android.util.Base64');
      expect(ktAfterFirst).toContain('import android.content.ActivityNotFoundException');
      expect(ktAfterFirst).toContain('import android.content.ContentValues');
      expect(ktAfterFirst).toContain('import android.os.Environment');
      expect(ktAfterFirst).toContain('@JavascriptInterface');
      expect(ktAfterFirst).toContain('fun isSupported(): Boolean');
      expect(ktAfterFirst).toContain('fun downloadAndInstall(url: String, fileName: String)');
      expect(ktAfterFirst).toContain('fun installCachedApk(fileName: String): Boolean');
      expect(ktAfterFirst).toContain('fun cancelDownload()');
      expect(ktAfterFirst).toContain('ACTION_MANAGE_UNKNOWN_APP_SOURCES');
      expect(ktAfterFirst).toContain('"$packageName.fileprovider"');
      expect(ktAfterFirst).toContain('Regex("\\\\s+")');

      // 第二次执行应完全幂等
      patchAndroidProject(mainDir);
      expect(fs.readFileSync(path.join(mainDir, 'AndroidManifest.xml'), 'utf8')).toBe(
        manifestAfterFirst,
      );
      expect(fs.readFileSync(path.join(mainDir, 'res/xml/apk_update_paths.xml'), 'utf8')).toBe(
        pathsXml,
      );
      expect(fs.readFileSync(path.join(javaDir, 'MainActivity.kt'), 'utf8')).toBe(ktAfterFirst);
      expect(ktAfterFirst.match(/private class AndroidFileBridge/g)).toHaveLength(1);
      expect(ktAfterFirst.match(/__XJTU_ANDROID_FILE__/g)).toHaveLength(1);
      expect(fs.readFileSync(path.join(valuesDir, 'strings.xml'), 'utf8')).toBe(stringsAfter);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('reuses existing FileProvider in AndroidManifest.xml without authority conflict', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xjtu-android-existing-fp-'));
    try {
      const mainDir = path.join(tmpRoot, 'app/src/main');
      const javaDir = path.join(mainDir, 'java/cn/xjtu/examstudio');
      const xmlDir = path.join(mainDir, 'res/xml');
      fs.mkdirSync(javaDir, { recursive: true });
      fs.mkdirSync(xmlDir, { recursive: true });

      fs.writeFileSync(
        path.join(mainDir, 'AndroidManifest.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <application android:label="XJTU Exam Studio">
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.tauri_fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>
</manifest>
`,
        'utf8',
      );

      fs.writeFileSync(
        path.join(xmlDir, 'file_paths.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <files-path name="my_files" path="." />
</paths>
`,
        'utf8',
      );

      fs.writeFileSync(
        path.join(javaDir, 'MainActivity.kt'),
        `package cn.xjtu.examstudio

class MainActivity : TauriActivity()
`,
        'utf8',
      );

      const res = patchAndroidProject(mainDir);
      expect(res.authority).toBe('${applicationId}.tauri_fileprovider');

      const manifest = fs.readFileSync(path.join(mainDir, 'AndroidManifest.xml'), 'utf8');
      const filePaths = fs.readFileSync(path.join(xmlDir, 'file_paths.xml'), 'utf8');
      const kt = fs.readFileSync(path.join(javaDir, 'MainActivity.kt'), 'utf8');

      expect(manifest.match(/androidx\.core\.content\.FileProvider/g)).toHaveLength(1);
      expect(filePaths).toContain('<files-path name="my_files" path="." />');
      expect(filePaths).toContain('<cache-path name="apk_updates" path="updates/" />');
      expect(kt).toContain('"$packageName.tauri_fileprovider"');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('patchAndroidStringsXml updates or creates strings.xml with 西域刷题', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xjtu-android-strings-'));
    try {
      const mainDir = path.join(tmpRoot, 'app/src/main');
      const res = patchAndroidStringsXml(mainDir);
      expect(res.updated).toBe(true);
      const created = fs.readFileSync(res.stringsPath, 'utf8');
      expect(created).toContain('<string name="app_name">西域刷题</string>');
      expect(created).toContain('<string name="main_activity_title">西域刷题</string>');

      const second = patchAndroidStringsXml(mainDir);
      expect(second.updated).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

import { z } from 'zod';
import { detectPlatform } from '@/storage/platform';
import type { UpdateChannel } from '@/types';

export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '2.1.1';

export const PROJECT_HOMEPAGE_URL = 'https://github.com/20235300019/xjtu-exam-studio';
export const LATEST_APK_DIRECT_URL =
  'https://github.com/20235300019/xjtu-exam-studio/releases/latest/download/xjtu-exam-studio-android-arm64.apk';
export const DEFAULT_APK_MIRROR_PREFIXES = [
  'https://gh-proxy.com/',
  'https://mirror.ghproxy.com/',
] as const;
export const REMOTE_VERSION_MANIFEST_URL =
  (import.meta.env.VITE_VERSION_MANIFEST_URL as string | undefined)?.trim() ||
  'https://20235300019.github.io/xjtu-exam-studio/version.json';
export const IGNORED_UPDATE_VERSION_KEY = 'xjtu_exam_ignored_update_version_v1';

export const ChangelogEntrySchema = z.object({
  version: z.string().min(1),
  date: z.string().default(''),
  title: z.string().min(1),
  highlights: z.array(z.string()).default([]),
});

export const VersionManifestSchema = z.object({
  latest_version: z.string().min(1),
  released_at: z.string().optional().default(''),
  release_notes_url: z.string().optional().default(''),
  apk_download_url: z.string().optional().default(''),
  apk_mirror_urls: z.array(z.string()).optional().default([]),
  changelog: z.array(ChangelogEntrySchema).default([]),
});

export type ChangelogEntry = z.infer<typeof ChangelogEntrySchema>;
export type VersionManifest = z.infer<typeof VersionManifestSchema>;

export const FALLBACK_CHANGELOG: ChangelogEntry[] = [
  {
    version: '2.1.1',
    date: '2026-12-08',
    title: '全端更新公告、关于模块与智能桌面安装引导',
    highlights: [
      '新增居中「发现新版本 · 更新公告弹窗」，支持查看本次更新亮点与 1 秒原地热更（100% 保留本机题库与刷题记录）',
      '设置页新增「关于与更新」卡片，支持查看历史更新日志、当前运行形态、项目主页与手动检查更新',
      '新增全端智能「保存到桌面」底部引导卡（小米平板 / 安卓 / 桌面浏览器支持一键原生安装，iOS / 鸿蒙提供 2 步极简指引）',
      '新增百度 App / 旧内核内置浏览器防呆提示条，避免因内核不支持现代样式导致的界面错乱',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-11-28',
    title: '深色模式、课程主题色与选课中心升级',
    highlights: [
      '全站支持深色模式（浅色 / 深色 / 跟随系统）与课程专属主题色自适应',
      '新增在线选课中心，支持批量安装、升级课程包与离线资料缓存',
      '新增每日自动 WebDAV 双向云同步与 AI 划词追问归档',
    ],
  },
  {
    version: '1.0.1',
    date: '2026-11-10',
    title: '多端打印组卷与错题诊断优化',
    highlights: [
      '新增矢量 A4 打印组卷视图与错题本高频错因诊断',
      '优化 iPadOS Safari 持久化存储权限申请，防止 7 天未访问自动清理',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-10-25',
    title: 'XJTU Exam Studio 首个正式版本发布',
    highlights: [
      '离线优先架构上线，支持 .examhub 课程包导入与本地 IndexedDB 零延迟刷题',
      '支持每日练习计划、分类题库、速查卡与个人进度备份导出',
    ],
  },
];

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

function parseVersionParts(version: string): number[] {
  const clean = normalizeVersion(version).split('-')[0] || '0';
  return clean.split('.').map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
}

/**
 * 语义化版本号比较：
 * remote > current 返回 1；remote < current 返回 -1；相等返回 0。
 */
export function compareAppVersions(remote: string, current: string): number {
  const rParts = parseVersionParts(remote);
  const cParts = parseVersionParts(current);
  const len = Math.max(rParts.length, cParts.length);
  for (let i = 0; i < len; i += 1) {
    const r = rParts[i] ?? 0;
    const c = cParts[i] ?? 0;
    if (r > c) return 1;
    if (r < c) return -1;
  }
  return 0;
}

export function getIgnoredUpdateVersion(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): string | null {
  if (!storage) return null;
  try {
    const val = storage.getItem(IGNORED_UPDATE_VERSION_KEY);
    return val ? normalizeVersion(val) : null;
  } catch {
    return null;
  }
}

export function setIgnoredUpdateVersion(
  version: string,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(IGNORED_UPDATE_VERSION_KEY, normalizeVersion(version));
  } catch {
    // 忽略隐私模式下 localStorage 异常
  }
}

export function clearIgnoredUpdateVersion(
  storage: Pick<Storage, 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.removeItem(IGNORED_UPDATE_VERSION_KEY);
  } catch {
    // 忽略隐私模式下 localStorage 异常
  }
}

/**
 * 判定是否应当自动弹出更新公告：
 * 仅当远端版本严格大于当前版本，且未被用户点击「忽略此版本」时返回 true。
 */
export function shouldPromptUpdate(
  remoteVersion: string,
  currentVersion: string,
  ignoredVersion?: string | null,
): boolean {
  if (!remoteVersion.trim()) return false;
  if (compareAppVersions(remoteVersion, currentVersion) <= 0) return false;
  if (ignoredVersion && compareAppVersions(remoteVersion, ignoredVersion) === 0) {
    return false;
  }
  return true;
}

export interface ResolveVersionManifestUrlOptions {
  baseUrl?: string;
  isTauri?: boolean;
  remoteUrl?: string;
  timestamp?: number;
}

/**
 * 解析 version.json 请求地址：
 * - Tauri 桌面端 / Android APK 内强制请求远端 GitHub Pages 清单，避免只读到本地打包旧文件；
 * - Web / PWA 环境沿用当前部署路径（兼容根路径 `/` 与 GitHub Pages 子路径 `/xjtu-exam-studio/`）。
 */
export function resolveVersionManifestUrl(
  options?: ResolveVersionManifestUrlOptions,
): string {
  const isTauri = options?.isTauri ?? detectPlatform().isTauri;
  const ts = options?.timestamp ?? Date.now();
  if (isTauri) {
    const target = (options?.remoteUrl ?? REMOTE_VERSION_MANIFEST_URL).trim();
    const sep = target.includes('?') ? '&' : '?';
    return `${target}${sep}t=${ts}`;
  }

  const rawBase = (options?.baseUrl ?? import.meta.env.BASE_URL ?? '/').trim() || '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${normalizedBase}version.json?t=${ts}`;
}

/**
 * 实时拉取公开版本清单（带 no-store、时间戳防缓存与 8s 超时保护）；
 * 断网或异常时静默返回 null，绝不阻塞离线刷题。
 */
export async function fetchVersionManifest(
  baseUrl?: string,
  timeoutMs = 8000,
  fetchFn?: typeof fetch,
  isTauriOverride?: boolean,
): Promise<VersionManifest | null> {
  const resolvedFetch =
    fetchFn ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!resolvedFetch) return null;

  const url = resolveVersionManifestUrl({
    baseUrl,
    isTauri: isTauriOverride,
  });

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await resolvedFetch(url, {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as unknown;
    const parsed = VersionManifestSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function findChangelogForVersion(
  manifest: VersionManifest | null | undefined,
  version: string,
): ChangelogEntry | null {
  const target = normalizeVersion(version);
  const list = manifest?.changelog?.length ? manifest.changelog : FALLBACK_CHANGELOG;
  return list.find((item) => normalizeVersion(item.version) === target) ?? list[0] ?? null;
}

interface SwControllerHooks {
  checkSwUpdate: () => Promise<boolean>;
  openModal: (manifest?: VersionManifest | null, force?: boolean) => void;
}

let swController: SwControllerHooks | null = null;

export function registerSwUpdateController(hooks: SwControllerHooks | null): void {
  swController = hooks;
}

export interface ManualUpdateCheckResult {
  hasUpdate: boolean;
  remoteVersion: string;
  manifest: VersionManifest | null;
  swNeedRefresh: boolean;
  offlineOrFailed: boolean;
}

export async function checkForAppUpdates(options?: {
  openModalIfAvailable?: boolean;
  forceOpen?: boolean;
}): Promise<ManualUpdateCheckResult> {
  const [swNeedRefresh, manifest] = await Promise.all([
    swController ? swController.checkSwUpdate().catch(() => false) : Promise.resolve(false),
    fetchVersionManifest(),
  ]);

  const remoteVersion = manifest?.latest_version
    ? normalizeVersion(manifest.latest_version)
    : APP_VERSION;
  const manifestHasUpdate = Boolean(
    manifest && compareAppVersions(manifest.latest_version, APP_VERSION) > 0,
  );
  const hasUpdate = swNeedRefresh || manifestHasUpdate;
  const offlineOrFailed = !manifest && !swNeedRefresh;

  if (hasUpdate && options?.openModalIfAvailable !== false) {
    swController?.openModal(manifest, options?.forceOpen ?? true);
  }

  return {
    hasUpdate,
    remoteVersion,
    manifest,
    swNeedRefresh,
    offlineOrFailed,
  };
}

export type AndroidUpdaterStage =
  | 'idle'
  | 'downloading'
  | 'need_install_permission'
  | 'installing'
  | 'cancelled'
  | 'error';

export interface AndroidUpdaterEvent {
  stage: AndroidUpdaterStage;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  fileName: string;
  error?: string;
}

export interface AndroidUpdaterBridge {
  isSupported: () => boolean;
  downloadAndInstall: (url: string, fileName: string) => void;
  installCachedApk: (fileName: string) => boolean;
  cancelDownload: () => void;
}

export function getAndroidUpdaterBridge(): AndroidUpdaterBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { __XJTU_ANDROID_UPDATER__?: Partial<AndroidUpdaterBridge> };
  const bridge = win.__XJTU_ANDROID_UPDATER__;
  if (!bridge || typeof bridge.isSupported !== 'function') return null;
  try {
    if (!bridge.isSupported()) return null;
  } catch {
    return null;
  }
  if (
    typeof bridge.downloadAndInstall !== 'function' ||
    typeof bridge.installCachedApk !== 'function' ||
    typeof bridge.cancelDownload !== 'function'
  ) {
    return null;
  }
  return bridge as AndroidUpdaterBridge;
}

function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function buildMirrorCandidate(entry: string, directUrl: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return '';
  if (/\.apk(\?.*)?$/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.endsWith('/') ? `${trimmed}${directUrl}` : `${trimmed}/${directUrl}`;
}

/**
 * 根据更新渠道与版本清单生成有序 APK 下载候选地址列表：
 * - `github`: 仅返回 GitHub Releases 固定直链；
 * - `ghproxy`: 优先使用清单中的 `apk_mirror_urls`（或内置公开镜像前缀）；
 * - `auto`: 优先镜像加速，失败后自动回退 GitHub Releases 直链。
 */
export function resolveApkDownloadUrls(
  manifest?: Pick<VersionManifest, 'apk_download_url' | 'apk_mirror_urls'> | null,
  channel: UpdateChannel = 'auto',
): string[] {
  const rawDirect = manifest?.apk_download_url?.trim();
  const directUrl = rawDirect && /\.apk(\?.*)?$/i.test(rawDirect) ? rawDirect : LATEST_APK_DIRECT_URL;

  if (channel === 'github') {
    return [directUrl];
  }

  const configuredMirrors = (manifest?.apk_mirror_urls ?? [])
    .map((item) => buildMirrorCandidate(item, directUrl))
    .filter(Boolean);
  const mirrorUrls = dedupeUrls(
    configuredMirrors.length > 0
      ? configuredMirrors
      : DEFAULT_APK_MIRROR_PREFIXES.map((prefix) => `${prefix}${directUrl}`),
  );

  if (channel === 'ghproxy') {
    return mirrorUrls.length > 0 ? mirrorUrls : [directUrl];
  }

  return dedupeUrls([...mirrorUrls, directUrl]);
}

import {
  CourseCatalogSchema,
  type CatalogPackEntry,
  type CourseCatalog,
  type InstalledCourseRecord,
} from '@/types';
import { installCoursePack, type InstallPackResult } from '@/storage';
import { parseCoursePackFile } from './pack-io';

export type CatalogPackStatus = 'not_installed' | 'installed' | 'upgradable';

export interface CatalogPackWithStatus {
  pack: CatalogPackEntry;
  status: CatalogPackStatus;
  installedCourse?: InstalledCourseRecord;
  localVersion?: string;
}

export interface BatchInstallSuccessItem {
  pack: CatalogPackEntry;
  result: InstallPackResult;
}

export interface BatchInstallFailureItem {
  pack: CatalogPackEntry;
  error: string;
}

export interface BatchInstallProgress {
  current: number;
  total: number;
  pack: CatalogPackEntry;
  phase: 'downloading' | 'verifying' | 'installing' | 'done' | 'error';
  succeededCount: number;
  failedCount: number;
}

export interface BatchInstallResult {
  total: number;
  succeeded: BatchInstallSuccessItem[];
  failed: BatchInstallFailureItem[];
}

export interface CatalogRequestOptions {
  proxyUrl?: string;
  fetchFn?: typeof fetch;
}

function buildFetchTarget(rawUrl: string, proxyUrl?: string): string {
  const trimmedProxy = proxyUrl?.trim();
  if (!trimmedProxy) return rawUrl;
  return `${trimmedProxy.replace(/\/+$/, '')}/proxy?url=${encodeURIComponent(rawUrl)}`;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchFn: typeof fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetchFn(url, { signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络或索引地址`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 拉取并校验在线课程目录 catalog.json（兼容 schema_version 1.0 与 1.1）
 */
export async function fetchCourseCatalog(
  catalogUrl: string,
  timeoutMs = 10000,
  options?: CatalogRequestOptions,
): Promise<CourseCatalog> {
  const cleanUrl = catalogUrl.trim();
  if (!cleanUrl) {
    throw new Error('请先填写在线课程目录（catalog.json）地址');
  }
  if (!/^(https?:\/\/|\/)/i.test(cleanUrl)) {
    throw new Error('目录地址需以 http://、https:// 或 / 开头');
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const targetUrl = buildFetchTarget(cleanUrl, options?.proxyUrl);
  const res = await fetchWithTimeout(targetUrl, timeoutMs, fetchFn);
  if (!res.ok) {
    throw new Error(`拉取课程目录失败 (HTTP ${res.status})`);
  }

  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    throw new Error('课程目录不是有效的 JSON 格式');
  }

  const parsed = CourseCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'root';
    throw new Error(`课程目录格式校验失败（${path}）：${firstIssue?.message ?? '未知错误'}`);
  }
  return parsed.data;
}

/**
 * 基于 catalogUrl 基准路径解析课程包下载地址
 * 支持：条目显式绝对/相对 download_url/url、以及默认相对路径 packs/${filename}
 */
export function resolvePackDownloadUrl(
  catalogUrl: string,
  pack: Pick<CatalogPackEntry, 'filename' | 'download_url' | 'url'>,
): string {
  const explicitUrl = (pack.download_url ?? pack.url ?? '').trim();
  const rawFilename = pack.filename.trim();

  const candidate = explicitUrl
    ? explicitUrl
    : /^https?:\/\//i.test(rawFilename)
      ? rawFilename
      : rawFilename.startsWith('packs/') || rawFilename.startsWith('./') || rawFilename.startsWith('/')
        ? rawFilename
        : `packs/${rawFilename}`;

  if (/^https?:\/\//i.test(candidate)) {
    return candidate;
  }

  const cleanCatalog = catalogUrl.trim();
  const baseForRelative = /^https?:\/\//i.test(cleanCatalog)
    ? cleanCatalog
    : typeof window !== 'undefined' && window.location?.origin
      ? new URL(cleanCatalog || '/', window.location.origin).toString()
      : new URL(cleanCatalog || '/', 'http://localhost').toString();

  const resolved = new URL(candidate, baseForRelative).toString();
  // 若传入的是以 / 开头的站内相对目录，且原先没有 http(s) 前缀，还原为相对路径
  if (!/^https?:\/\//i.test(cleanCatalog) && typeof window === 'undefined') {
    const u = new URL(resolved);
    return `${u.pathname}${u.search}${u.hash}`;
  }
  return resolved;
}

function parseVersionSegments(ver: string): number[] {
  const cleaned = ver.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  if (!cleaned) return [0];
  return cleaned.split('.').map((seg) => {
    const num = Number.parseInt(seg, 10);
    return Number.isFinite(num) ? num : 0;
  });
}

/**
 * 语义化数字分段版本号比较（如 2026.12.3 > 2026.12.2）
 * 返回：1 表示 remoteVer > localVer，-1 表示 remoteVer < localVer，0 表示相等
 */
export function comparePackVersions(remoteVer: string, localVer: string): number {
  const a = parseVersionSegments(remoteVer);
  const b = parseVersionSegments(localVer);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

/**
 * 对比远端目录与本地已安装课程，计算每门课的安装/升级状态
 */
export function diffCatalogWithInstalled(
  catalog: CourseCatalog,
  installedCourses: InstalledCourseRecord[],
): CatalogPackWithStatus[] {
  const byPackId = new Map<string, InstalledCourseRecord>();
  const byCourseId = new Map<string, InstalledCourseRecord>();
  for (const c of installedCourses) {
    if (c.pack_id) byPackId.set(c.pack_id, c);
    if (c.id) byCourseId.set(c.id, c);
  }

  return catalog.packs.map((pack) => {
    const installed = byPackId.get(pack.pack_id) ?? byCourseId.get(pack.course.id);
    if (!installed) {
      return { pack, status: 'not_installed' };
    }
    const cmp = comparePackVersions(pack.version, installed.version);
    return {
      pack,
      status: cmp > 0 ? 'upgradable' : 'installed',
      installedCourse: installed,
      localVersion: installed.version,
    };
  });
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') return null;
  const hashBuf = await subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * 批量拉取并安装/无损升级选中的课程包
 * - 复用 pack-io 与 installCoursePack，升级时不覆盖个人作答记录、错题、收藏与笔记
 * - 若浏览器支持 Web Crypto API 且条目提供 sha256，则进行完整性校验
 * - 单包失败不影响其余包，返回完整成功/失败汇总
 */
export async function installCatalogPacks(
  catalogUrl: string,
  packs: CatalogPackEntry[],
  onProgress?: (progress: BatchInstallProgress) => void,
  options?: CatalogRequestOptions & { timeoutMs?: number },
): Promise<BatchInstallResult> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? 20000;
  const succeeded: BatchInstallSuccessItem[] = [];
  const failed: BatchInstallFailureItem[] = [];

  for (let i = 0; i < packs.length; i++) {
    const pack = packs[i];
    const current = i + 1;
    try {
      onProgress?.({
        current,
        total: packs.length,
        pack,
        phase: 'downloading',
        succeededCount: succeeded.length,
        failedCount: failed.length,
      });

      const downloadUrl = resolvePackDownloadUrl(catalogUrl, pack);
      const targetUrl = buildFetchTarget(downloadUrl, options?.proxyUrl);
      const res = await fetchWithTimeout(targetUrl, timeoutMs, fetchFn);
      if (!res.ok) {
        throw new Error(`下载失败 (HTTP ${res.status})`);
      }

      const arrayBuffer = await res.arrayBuffer();

      if (pack.sha256 && pack.sha256.trim()) {
        onProgress?.({
          current,
          total: packs.length,
          pack,
          phase: 'verifying',
          succeededCount: succeeded.length,
          failedCount: failed.length,
        });
        const actualHash = await computeSha256Hex(arrayBuffer);
        if (actualHash && actualHash.toLowerCase() !== pack.sha256.trim().toLowerCase()) {
          throw new Error('SHA-256 完整性校验失败，文件可能已损坏或未同步更新');
        }
      }

      onProgress?.({
        current,
        total: packs.length,
        pack,
        phase: 'installing',
        succeededCount: succeeded.length,
        failedCount: failed.length,
      });

      const file = new File([arrayBuffer], pack.filename, {
        type: 'application/zip',
      });
      const parsed = await parseCoursePackFile(file);
      parsed.bundle.manifest.source_url = downloadUrl;
      const result = await installCoursePack(parsed.bundle, parsed.assets);
      succeeded.push({ pack, result });

      onProgress?.({
        current,
        total: packs.length,
        pack,
        phase: 'done',
        succeededCount: succeeded.length,
        failedCount: failed.length,
      });
    } catch (err) {
      failed.push({
        pack,
        error: err instanceof Error ? err.message : String(err),
      });
      onProgress?.({
        current,
        total: packs.length,
        pack,
        phase: 'error',
        succeededCount: succeeded.length,
        failedCount: failed.length,
      });
    }
  }

  return {
    total: packs.length,
    succeeded,
    failed,
  };
}

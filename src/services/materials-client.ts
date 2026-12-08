/**
 * 西交双学辅公开资料库客户端（仲英学辅 zyxf.top + 彭康学导团 v2.pkxdt.cn）
 * - 支持免配置静态资料索引（materials-index.json）离线缓存与纯前端秒搜/目录浏览
 * - 支持可选 Cloudflare Worker 代理 URL（实时检索 + 离线缓存 PDF 到本机 IndexedDB）
 */
import { DEFAULT_CATALOG_URL } from '@/types/settings';

const ZYXF_SITE = 'https://zyxf.top';
const ZYXF_API = `${ZYXF_SITE}/api`;
const PKXDT_SITE = 'https://v2.pkxdt.cn';
const PKXDT_API = `${PKXDT_SITE}/api/v1`;
const STATIC_INDEX_STORAGE_PREFIX = 'xjtu_exam_studio_materials_index_v1::';

export type MaterialSource = 'zyxf' | 'pkxdt';

export interface MaterialItem {
  source: MaterialSource;
  id: string;
  name: string;
  description?: string;
  path: string;
  isFolder: boolean;
  fileCount?: number | null;
  sizeBytes: number;
  sizeText: string;
  ext: string;
  dateLabel: string;
  webUrl?: string;
  downloadUrl?: string;
}

export interface MaterialBreadcrumb {
  id: string;
  name: string;
}

export interface MaterialBrowseResult {
  source: MaterialSource;
  breadcrumbs: MaterialBreadcrumb[];
  folders: MaterialItem[];
  files: MaterialItem[];
  page?: number;
  totalPages?: number;
}

export interface MaterialSearchResult {
  source: MaterialSource;
  truncated?: boolean;
  folders: MaterialItem[];
  files: MaterialItem[];
  page?: number;
  totalPages?: number;
}

export interface StaticMaterialSourceInfo {
  site: string;
  status: string;
  message?: string;
  folder_count: number;
  file_count: number;
}

export interface StaticMaterialFolder {
  source: MaterialSource;
  id: string;
  parent_id: string | null;
  name: string;
  description?: string;
  path: string;
  isFolder: true;
  fileCount?: number | null;
  sizeBytes: number;
  sizeText: string;
  dateLabel: string;
}

export interface StaticMaterialFile {
  source: MaterialSource;
  id: string;
  name: string;
  description?: string;
  path: string;
  isFolder: false;
  sizeBytes: number;
  sizeText: string;
  ext: string;
  dateLabel: string;
  webUrl?: string;
  downloadUrl?: string;
}

export interface StaticMaterialsIndex {
  generated_at: string;
  sources: Partial<Record<MaterialSource, StaticMaterialSourceInfo>>;
  folders: StaticMaterialFolder[];
  files: StaticMaterialFile[];
}

const staticIndexMemoryCache = new Map<string, StaticMaterialsIndex>();

/**
 * 基于当前 catalog_url 同目录解析 materials-index.json 地址
 */
export function resolveMaterialsIndexUrl(catalogUrl?: string): string {
  const raw = (catalogUrl || '').trim() || DEFAULT_CATALOG_URL;
  try {
    const base =
      typeof window !== 'undefined' && window.location?.href ? window.location.href : DEFAULT_CATALOG_URL;
    const resolvedCatalog = new URL(raw, base);
    return new URL('materials-index.json', resolvedCatalog).toString();
  } catch {
    const clean = raw.split('?')[0].split('#')[0];
    if (clean.endsWith('/')) return `${clean}materials-index.json`;
    const lastSlash = clean.lastIndexOf('/');
    if (lastSlash >= 0) return `${clean.slice(0, lastSlash + 1)}materials-index.json`;
    return 'materials-index.json';
  }
}

function readCachedStaticIndex(indexUrl: string): StaticMaterialsIndex | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${STATIC_INDEX_STORAGE_PREFIX}${indexUrl}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StaticMaterialsIndex;
    if (parsed && Array.isArray(parsed.folders) && Array.isArray(parsed.files)) {
      return parsed;
    }
  } catch {
    // 忽略存储读取失败
  }
  return null;
}

function writeCachedStaticIndex(indexUrl: string, data: StaticMaterialsIndex): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${STATIC_INDEX_STORAGE_PREFIX}${indexUrl}`, JSON.stringify(data));
  } catch {
    // 忽略容量或隐私模式限制
  }
}

/**
 * 拉取静态资料索引（带内存 + localStorage 轻量缓存，断网也可离线检索）
 */
export async function fetchStaticMaterialsIndex(
  catalogUrl?: string,
  options?: { forceRefresh?: boolean },
): Promise<StaticMaterialsIndex> {
  const indexUrl = resolveMaterialsIndexUrl(catalogUrl);
  if (!options?.forceRefresh) {
    const mem = staticIndexMemoryCache.get(indexUrl);
    if (mem) return mem;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(indexUrl, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`静态资料索引拉取失败 (HTTP ${res.status})`);
    }
    const json = (await res.json()) as StaticMaterialsIndex;
    if (!json || !Array.isArray(json.folders) || !Array.isArray(json.files)) {
      throw new Error('静态资料索引格式无效');
    }
    staticIndexMemoryCache.set(indexUrl, json);
    writeCachedStaticIndex(indexUrl, json);
    return json;
  } catch (err) {
    const cached = readCachedStaticIndex(indexUrl);
    if (cached) {
      staticIndexMemoryCache.set(indexUrl, cached);
      return cached;
    }
    throw err instanceof Error ? err : new Error('无法加载静态资料索引');
  } finally {
    clearTimeout(timer);
  }
}

function toMaterialItem(entry: StaticMaterialFolder | StaticMaterialFile): MaterialItem {
  if (entry.isFolder) {
    return {
      source: entry.source,
      id: entry.id,
      name: entry.name,
      description: entry.description,
      path: entry.path,
      isFolder: true,
      fileCount: entry.fileCount ?? null,
      sizeBytes: entry.sizeBytes || 0,
      sizeText: entry.sizeText || '',
      ext: '',
      dateLabel: entry.dateLabel || '',
    };
  }
  return {
    source: entry.source,
    id: entry.id,
    name: entry.name,
    description: entry.description,
    path: entry.path,
    isFolder: false,
    sizeBytes: entry.sizeBytes || 0,
    sizeText: entry.sizeText || '',
    ext: entry.ext || '',
    dateLabel: entry.dateLabel || '',
    webUrl: entry.webUrl,
    downloadUrl: entry.downloadUrl,
  };
}

/**
 * 基于静态索引的纯前端搜索（不区分大小写、支持多关键词空格分词匹配文件名/目录路径/简介）
 */
export function searchStaticMaterials(
  index: StaticMaterialsIndex,
  keyword: string,
): Record<MaterialSource, MaterialSearchResult> {
  const tokens = keyword
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const empty = (source: MaterialSource): MaterialSearchResult => ({
    source,
    truncated: false,
    folders: [],
    files: [],
  });

  const result: Record<MaterialSource, MaterialSearchResult> = {
    zyxf: empty('zyxf'),
    pkxdt: empty('pkxdt'),
  };

  if (tokens.length === 0) return result;

  const matches = (name: string, path: string, description?: string): boolean => {
    const haystack = `${name} ${path} ${description || ''}`.toLowerCase();
    return tokens.every((t) => haystack.includes(t));
  };

  const MAX_FOLDERS = 60;
  const MAX_FILES = 120;

  for (const folder of index.folders) {
    if (!matches(folder.name, folder.path, folder.description)) continue;
    const bucket = result[folder.source];
    if (!bucket) continue;
    if (bucket.folders.length < MAX_FOLDERS) {
      bucket.folders.push(toMaterialItem(folder));
    } else {
      bucket.truncated = true;
    }
  }

  for (const file of index.files) {
    if (!matches(file.name, file.path, file.description)) continue;
    const bucket = result[file.source];
    if (!bucket) continue;
    if (bucket.files.length < MAX_FILES) {
      bucket.files.push(toMaterialItem(file));
    } else {
      bucket.truncated = true;
    }
  }

  return result;
}

/**
 * 基于静态索引的纯前端目录逐级浏览（支持按路径或文件夹 ID 浏览及面包屑导航）
 */
export function browseStaticMaterials(
  index: StaticMaterialsIndex,
  source: MaterialSource,
  folderPath = '',
): MaterialBrowseResult {
  const sourceFolders = index.folders.filter((f) => f.source === source);
  const sourceFiles = index.files.filter((f) => f.source === source);
  const targetKey = folderPath.trim();

  if (!targetKey) {
    return {
      source,
      breadcrumbs: [],
      folders: sourceFolders.filter((f) => f.parent_id === null).map(toMaterialItem),
      files: sourceFiles.filter((f) => !f.path).map(toMaterialItem),
      page: 1,
      totalPages: 1,
    };
  }

  const byId = new Map(sourceFolders.map((f) => [f.id, f]));
  const targetFolder =
    sourceFolders.find((f) => f.path === targetKey) || byId.get(targetKey) || null;

  if (targetFolder) {
    const breadcrumbs: MaterialBreadcrumb[] = [];
    let cursor: StaticMaterialFolder | undefined = targetFolder;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor.id)) {
      guard.add(cursor.id);
      breadcrumbs.unshift({ id: cursor.path, name: cursor.name });
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined;
    }

    return {
      source,
      breadcrumbs,
      folders: sourceFolders.filter((f) => f.parent_id === targetFolder.id).map(toMaterialItem),
      files: sourceFiles.filter((f) => f.path === targetFolder.path).map(toMaterialItem),
      page: 1,
      totalPages: 1,
    };
  }

  // 兜底：当索引中缺少对应 folder 记录但传入了路径时，按路径前缀匹配
  const prefix = `${targetKey} / `;
  const segments = targetKey.split(' / ').filter(Boolean);
  const breadcrumbs: MaterialBreadcrumb[] = segments.map((seg, idx) => ({
    id: segments.slice(0, idx + 1).join(' / '),
    name: seg,
  }));

  return {
    source,
    breadcrumbs,
    folders: sourceFolders
      .filter((f) => f.path.startsWith(prefix) && !f.path.slice(prefix.length).includes(' / '))
      .map(toMaterialItem),
    files: sourceFiles.filter((f) => f.path === targetKey).map(toMaterialItem),
    page: 1,
    totalPages: 1,
  };
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function normalizeEpochDate(raw: unknown): string {
  const num = Number(raw) || 0;
  if (num <= 0) return '';
  const ms = num > 1e12 ? num : num * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

function wrapWithProxy(targetUrl: string, proxyUrl?: string): string {
  const clean = (proxyUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return targetUrl;
  return `${clean}/proxy?url=${encodeURIComponent(targetUrl)}`;
}

async function fetchJson(targetUrl: string, proxyUrl?: string): Promise<Record<string, unknown>> {
  const url = wrapWithProxy(targetUrl, proxyUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {
      // ignore
    }
    if (!res.ok) {
      const msg = (json.error as string) || (json.message as string) || `HTTP ${res.status}`;
      throw new Error(res.status === 429 ? '资料站请求过快，请稍后再试' : `资料站返回错误：${msg}`);
    }
    return json;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('连接资料站超时，请检查网络或 CF Worker 代理地址');
    }
    if (!proxyUrl?.trim()) {
      throw new Error(
        '浏览器跨域拦截（CORS）：请在「课程包 & 设置」填写 0 元 Cloudflare Worker 代理地址（仓库 proxy/cf-worker 内含一键部署代码）',
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function mapZyxfFolder(o: Record<string, unknown>): MaterialItem {
  return {
    source: 'zyxf',
    id: String(o.id ?? ''),
    name: String(o.name ?? ''),
    path: String(o.folder_path ?? ''),
    isFolder: true,
    sizeBytes: 0,
    sizeText: '',
    ext: '',
    dateLabel: normalizeEpochDate(o.created_at),
  };
}

function mapZyxfFile(o: Record<string, unknown>): MaterialItem {
  const name = String(o.name ?? '');
  const rawExt = String(o.ext || name.split('.').pop() || '');
  return {
    source: 'zyxf',
    id: String(o.id ?? ''),
    name,
    path: String(o.folder_path ?? ''),
    isFolder: false,
    sizeBytes: Number(o.size) || 0,
    sizeText: formatBytes(Number(o.size) || 0),
    ext: rawExt.replace(/^\./, '').toUpperCase().slice(0, 8),
    dateLabel: normalizeEpochDate(o.created_at),
    webUrl: `${ZYXF_SITE}/`,
  };
}

function mapPkFolder(o: Record<string, unknown>): MaterialItem {
  const pathArr = Array.isArray(o.path) ? (o.path as Array<{ name?: string }>) : [];
  return {
    source: 'pkxdt',
    id: String(o.id ?? ''),
    name: String(o.name ?? ''),
    description: String(o.description ?? ''),
    path: pathArr.map((p) => p.name || '').join(' / '),
    isFolder: true,
    fileCount: typeof o.file_count === 'number' ? o.file_count : null,
    sizeBytes: Number(o.size_bytes) || 0,
    sizeText: formatBytes(Number(o.size_bytes) || 0),
    ext: '',
    dateLabel: String(o.updated_at || '').slice(0, 10),
  };
}

function mapPkFile(o: Record<string, unknown>): MaterialItem {
  const name = String(o.name ?? '');
  const id = String(o.id ?? '');
  const pathArr = Array.isArray(o.path) ? (o.path as Array<{ name?: string }>) : [];
  return {
    source: 'pkxdt',
    id,
    name,
    description: String(o.description ?? ''),
    path: pathArr.map((p) => p.name || '').join(' / '),
    isFolder: false,
    sizeBytes: Number(o.size_bytes) || 0,
    sizeText: formatBytes(Number(o.size_bytes) || 0),
    ext: (name.includes('.') ? name.split('.').pop() || '' : '').toUpperCase().slice(0, 8),
    dateLabel: String(o.created_at || o.updated_at || '').slice(0, 10),
    webUrl: `${PKXDT_SITE}/files/${id}`,
    downloadUrl: `${PKXDT_API}/files/${id}/download`,
  };
}

export async function browseMaterials(
  source: MaterialSource,
  folderId = '',
  page = 1,
  proxyUrl?: string,
): Promise<MaterialBrowseResult> {
  if (source === 'zyxf') {
    const fid = Number(folderId) || 0;
    const json = await fetchJson(
      `${ZYXF_API}/folders/${fid}/contents?sort=manual&order=asc`,
      proxyUrl,
    );
    const breadcrumbs = ((json.breadcrumb as Array<Record<string, unknown>>) || []).map((b) => ({
      id: String(b.id ?? 0),
      name: String(b.name || '根目录'),
    }));
    return {
      source: 'zyxf',
      breadcrumbs,
      folders: ((json.folders as Array<Record<string, unknown>>) || []).map(mapZyxfFolder),
      files: ((json.files as Array<Record<string, unknown>>) || []).map(mapZyxfFile),
    };
  }

  const p = Math.max(1, page);
  if (!folderId) {
    const dir = await fetchJson(`${PKXDT_API}/folders`, proxyUrl);
    const data = (dir.data as Record<string, unknown>) || {};
    return {
      source: 'pkxdt',
      breadcrumbs: [],
      folders: ((data.folders as Array<Record<string, unknown>>) || []).map(mapPkFolder),
      files: [],
      page: 1,
      totalPages: 1,
    };
  }

  const safeId = encodeURIComponent(folderId);
  const [dir, filesRes] = await Promise.all([
    fetchJson(`${PKXDT_API}/folders/${safeId}`, proxyUrl),
    fetchJson(`${PKXDT_API}/folders/${safeId}/files?page=${p}&limit=30`, proxyUrl),
  ]);
  const data = (dir.data as Record<string, unknown>) || {};
  const meta = (filesRes.meta as Record<string, unknown>) || {};
  return {
    source: 'pkxdt',
    breadcrumbs: ((data.breadcrumb as Array<Record<string, unknown>>) || []).map((b) => ({
      id: String(b.id ?? ''),
      name: String(b.name ?? ''),
    })),
    folders: ((data.folders as Array<Record<string, unknown>>) || []).map(mapPkFolder),
    files: ((filesRes.data as Array<Record<string, unknown>>) || []).map(mapPkFile),
    page: p,
    totalPages: Math.max(1, Number(meta.total_pages) || 1),
  };
}

export async function searchMaterials(
  source: MaterialSource,
  query: string,
  page = 1,
  proxyUrl?: string,
): Promise<MaterialSearchResult> {
  const q = encodeURIComponent(query.trim());
  if (source === 'zyxf') {
    const json = await fetchJson(`${ZYXF_API}/search?q=${q}`, proxyUrl);
    return {
      source: 'zyxf',
      truncated: Boolean(json.truncated),
      folders: ((json.folders as Array<Record<string, unknown>>) || []).map(mapZyxfFolder),
      files: ((json.files as Array<Record<string, unknown>>) || []).map(mapZyxfFile),
    };
  }

  const p = Math.max(1, page);
  const json = await fetchJson(`${PKXDT_API}/search?q=${q}&page=${p}&limit=25`, proxyUrl);
  const meta = (json.meta as Record<string, unknown>) || {};
  return {
    source: 'pkxdt',
    folders: p === 1 ? ((json.folders as Array<Record<string, unknown>>) || []).map(mapPkFolder) : [],
    files: ((json.data as Array<Record<string, unknown>>) || []).map(mapPkFile),
    page: p,
    totalPages: Math.max(1, Number(meta.total_pages) || 1),
  };
}

export async function resolveMaterialDirectUrl(
  item: MaterialItem,
  proxyUrl?: string,
): Promise<{ url: string; name: string; mimeType: string }> {
  if (item.source === 'zyxf') {
    const json = await fetchJson(`${ZYXF_API}/files/${Number(item.id)}/url?download=1`, proxyUrl);
    if (!json.url) throw new Error('未能获取仲英文件下载直链');
    return {
      url: String(json.url),
      name: item.name || String(json.name || `zyxf_${item.id}`),
      mimeType: String(json.mime_type || 'application/octet-stream'),
    };
  }
  return {
    url: item.downloadUrl || `${PKXDT_API}/files/${item.id}/download`,
    name: item.name,
    mimeType: 'application/octet-stream',
  };
}

export async function downloadMaterialAsBlob(
  item: MaterialItem,
  proxyUrl?: string,
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const resolved = await resolveMaterialDirectUrl(item, proxyUrl);
  const fetchUrl = wrapWithProxy(resolved.url, proxyUrl);
  const res = await fetch(fetchUrl);
  if (!res.ok) throw new Error(`下载失败 (HTTP ${res.status})`);
  const blob = await res.blob();
  const prefix = item.source === 'zyxf' ? '【仲英学辅】' : '【彭康学导团】';
  const finalName = resolved.name.startsWith(prefix) ? resolved.name : `${prefix}${resolved.name}`;
  return {
    blob,
    filename: finalName,
    mimeType: blob.type || resolved.mimeType,
  };
}

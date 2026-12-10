import { db } from '@/storage';

const objectUrlCache = new Map<string, string>();
const dataUrlCache = new Map<string, string>();

/** 规范化课程包内资源路径（统一斜杠并去除前导 ./ 或 /） */
export function normalizeCourseAssetPath(rawPath: string): string {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
}

/** 判断图片地址是否属于课程包本地资源（而非 http/https/data/blob 外链） */
export function isCourseAssetPath(rawPath: string): boolean {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) return false;
  return !/^(?:https?:|data:|blob:|\/\/)/i.test(trimmed);
}

/** 生成兼容 assets/foo.png 与 foo.png 两种写法的候选路径列表 */
export function buildCourseAssetCandidatePaths(rawPath: string): string[] {
  const normalized = normalizeCourseAssetPath(rawPath);
  if (!normalized) return [];

  const candidates = [normalized];
  if (normalized.startsWith('assets/')) {
    const stripped = normalized.slice('assets/'.length);
    if (stripped) candidates.push(stripped);
  } else {
    candidates.push(`assets/${normalized}`);
  }
  return Array.from(new Set(candidates));
}

/** 生成 IndexedDB db.blobs 主键 */
export function buildCourseAssetBlobKey(courseId: string, assetPath: string): string {
  return `asset::${courseId}::${normalizeCourseAssetPath(assetPath)}`;
}

async function findCourseAssetBlob(courseId: string, assetPath: string): Promise<Blob | null> {
  if (!courseId || !assetPath) return null;
  const candidates = buildCourseAssetCandidatePaths(assetPath);
  for (const candidate of candidates) {
    const key = buildCourseAssetBlobKey(courseId, candidate);
    const record = await db.blobs.get(key);
    if (record && record.kind === 'course_asset' && record.blob) {
      return record.blob;
    }
  }
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error ?? new Error('读取图片 Blob 失败'));
      reader.readAsDataURL(blob);
    });
  }
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binary);
    const mime = blob.type || 'image/png';
    return `data:${mime};base64,${base64}`;
  });
}

/** 从 IndexedDB 读取课程包本地图片并返回带内存缓存的 ObjectURL */
export async function resolveCourseAssetUrl(
  courseId: string,
  assetPath: string,
): Promise<string | null> {
  const normalized = normalizeCourseAssetPath(assetPath);
  if (!courseId || !normalized) return null;
  const cacheKey = `${courseId}::${normalized}`;
  const cached = objectUrlCache.get(cacheKey);
  if (cached) return cached;

  try {
    const blob = await findCourseAssetBlob(courseId, normalized);
    if (!blob) return null;
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }
    const objectUrl = URL.createObjectURL(blob);
    objectUrlCache.set(cacheKey, objectUrl);
    return objectUrl;
  } catch {
    return null;
  }
}

/** 从 IndexedDB 读取课程包本地图片并转为 DataURL（供离屏 PDF 导出内联使用） */
export async function resolveCourseAssetDataUrl(
  courseId: string,
  assetPath: string,
): Promise<string | null> {
  const normalized = normalizeCourseAssetPath(assetPath);
  if (!courseId || !normalized) return null;
  const cacheKey = `${courseId}::${normalized}`;
  const cached = dataUrlCache.get(cacheKey);
  if (cached) return cached;

  try {
    const blob = await findCourseAssetBlob(courseId, normalized);
    if (!blob) return null;
    const dataUrl = await blobToDataUrl(blob);
    if (!dataUrl) return null;
    dataUrlCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/** 释放已缓存的 ObjectURL 与 DataURL（可按 courseId 局部释放或全量释放） */
export function releaseCourseAssetUrls(courseId?: string): void {
  const prefix = courseId ? `${courseId}::` : '';
  for (const [key, url] of objectUrlCache.entries()) {
    if (!prefix || key.startsWith(prefix)) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // 忽略释放异常
        }
      }
      objectUrlCache.delete(key);
    }
  }
  for (const key of dataUrlCache.keys()) {
    if (!prefix || key.startsWith(prefix)) {
      dataUrlCache.delete(key);
    }
  }
}

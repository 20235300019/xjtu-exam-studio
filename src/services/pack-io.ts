import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  CoursePackBundleSchema,
  type CoursePackBundle,
} from '@/types';
import {
  db,
  getCourseCards,
  getCourseChapters,
  getCoursePlans,
  getCourseQuestions,
  installCoursePack,
  nowIso,
  type InstallPackResult,
} from '@/storage';

export interface ParsedCoursePack {
  bundle: CoursePackBundle;
  assets: Array<{ path: string; blob: Blob; mimeType: string }>;
}

function guessMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    gif: 'image/gif',
    pdf: 'application/pdf',
  };
  return map[ext] ?? 'application/octet-stream';
}

function parseJsonEntry<T>(entries: Record<string, Uint8Array>, name: string, required: boolean): T | undefined {
  // 允许文件位于根目录或单层子目录中
  const key = Object.keys(entries).find(
    (k) => k === name || k.endsWith(`/${name}`),
  );
  if (!key) {
    if (required) throw new Error(`课程包缺少必需文件：${name}`);
    return undefined;
  }
  const text = strFromU8(entries[key]);
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new Error(`解析 ${name} 失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * 解析 .examhub（ZIP 容器）或单文件 .examhub.json，并用 Zod 严格校验
 */
export async function parseCoursePackFile(file: File): Promise<ParsedCoursePack> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const raw = JSON.parse(await file.text());
    const bundle = CoursePackBundleSchema.parse(raw);
    return { bundle, assets: [] };
  }

  const buf = new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(buf);
  } catch {
    // 兜底：若用户直接把 JSON 改名为 .examhub，也平滑兼容
    try {
      const raw = JSON.parse(strFromU8(buf));
      const bundle = CoursePackBundleSchema.parse(raw);
      return { bundle, assets: [] };
    } catch {
      throw new Error('文件不是有效的 .examhub (ZIP) 或 JSON 格式课程包');
    }
  }

  const manifest = parseJsonEntry(entries, 'manifest.json', true);
  const chapters = parseJsonEntry(entries, 'chapters.json', true);
  const questions = parseJsonEntry(entries, 'questions.json', true);
  const knowledge_cards = parseJsonEntry(entries, 'knowledge_cards.json', false) ?? [];
  const plans = parseJsonEntry(entries, 'plans.json', false) ?? [];
  const daily_guides = parseJsonEntry(entries, 'daily_guides.json', false) ?? [];
  const reason_presets = parseJsonEntry(entries, 'reason_presets.json', false);

  const bundle = CoursePackBundleSchema.parse({
    manifest,
    chapters,
    questions,
    knowledge_cards,
    plans,
    daily_guides,
    reason_presets,
  });

  // 提取 assets/ 目录下的离线图片资源
  const assets: Array<{ path: string; blob: Blob; mimeType: string }> = [];
  for (const [entryPath, data] of Object.entries(entries)) {
    if (!data.length || entryPath.endsWith('/')) continue;
    const assetIdx = entryPath.indexOf('assets/');
    if (assetIdx >= 0) {
      const relPath = entryPath.slice(assetIdx);
      const mimeType = guessMimeType(relPath);
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      assets.push({
        path: relPath,
        blob: new Blob([copy], { type: mimeType }),
        mimeType,
      });
    }
  }

  return { bundle, assets };
}

/** 导入本地课程包文件并幂等写入 IndexedDB */
export async function importCoursePackFromFile(file: File): Promise<InstallPackResult> {
  const parsed = await parseCoursePackFile(file);
  return installCoursePack(parsed.bundle, parsed.assets);
}

/** 通过 URL 一键订阅/拉取并安装 .examhub 或 .examhub.json 课程包 */
export async function importCoursePackFromUrl(
  rawUrl: string,
  proxyUrl?: string,
): Promise<InstallPackResult> {
  const cleanUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('请输入以 http:// 或 https:// 开头的有效课程包直链');
  }
  const fetchUrl = proxyUrl?.trim()
    ? `${proxyUrl.trim().replace(/\/+$/, '')}/proxy?url=${encodeURIComponent(cleanUrl)}`
    : cleanUrl;

  const res = await fetch(fetchUrl);
  if (!res.ok) {
    throw new Error(`下载课程包失败 (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const guessedName = cleanUrl.split('/').pop()?.split('?')[0] || 'remote.examhub';
  const file = new File([blob], guessedName, { type: blob.type || 'application/zip' });
  const parsed = await parseCoursePackFile(file);
  parsed.bundle.manifest.source_url = cleanUrl;
  return installCoursePack(parsed.bundle, parsed.assets);
}

/**
 * 将课程包版本号末位数字段 +1（如 `2026.12.2` → `2026.12.3`、`1.0.0` → `1.0.1`）。
 * 兼容带非纯数字后缀（如 `2026.12.2-beta` → `2026.12.3-beta`）或无数字版本（追加 `.1`）。
 */
export function bumpPackVersion(version: string): string {
  const trimmed = (version || '').trim();
  if (!trimmed) return '1.0.1';

  // 若存在点分段且最后一段（或带 -suffix 的前导数字）含数字，优先递增末段数字
  const parts = trimmed.split('.');
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i];
    const match = seg.match(/^(.*?)(\d+)([^\d]*)$/);
    if (match) {
      const nextNum = Number(match[2]) + 1;
      parts[i] = `${match[1]}${nextNum}${match[3]}`;
      return parts.join('.');
    }
  }

  return `${trimmed}.1`;
}

/** 将已安装的课程重新打包为标准 .examhub (ZIP) Blob 供分享或归档 */
export async function exportCoursePackToBlob(
  courseId: string,
  options?: { versionOverride?: string },
): Promise<{
  filename: string;
  blob: Blob;
  version: string;
}> {
  const course = await db.courses.get(courseId);
  if (!course) throw new Error(`未找到课程 ${courseId}`);

  const exportVersion = options?.versionOverride?.trim() || course.version;

  const [chapters, questions, cards, plans, guides, assetBlobs] = await Promise.all([
    getCourseChapters(courseId),
    getCourseQuestions(courseId),
    getCourseCards(courseId),
    getCoursePlans(courseId),
    db.daily_guides.where('course_id').equals(courseId).toArray(),
    db.blobs
      .where('course_id')
      .equals(courseId)
      .filter((b) => b.kind === 'course_asset')
      .toArray(),
  ]);

  const manifest = {
    schema_version: '1.0',
    pack_id: course.pack_id,
    version: exportVersion,
    exported_at: nowIso(),
    author: course.author,
    description: course.description,
    course: {
      id: course.id,
      code: course.code,
      name: course.name,
      short_name: course.short_name,
      color: course.color,
      default_mode: course.default_mode,
      weekly_days: course.weekly_days,
      weekday_minutes: course.weekday_minutes,
      weekend_minutes: course.weekend_minutes,
      exam_window: course.exam_window,
      schedule_note: course.schedule_note,
      aliases: course.aliases,
    },
    stats: {
      chapters: chapters.length,
      questions: questions.length,
      knowledge_cards: cards.length,
      plans: plans.length,
      daily_guides: guides.length,
    },
  };

  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'chapters.json': strToU8(
      JSON.stringify(
        chapters.map(({ key: _k, course_id: _c, ...rest }) => rest),
        null,
        2,
      ),
    ),
    'questions.json': strToU8(
      JSON.stringify(
        questions.map(({ course_id: _c, ...rest }) => rest),
        null,
        2,
      ),
    ),
    'knowledge_cards.json': strToU8(
      JSON.stringify(
        cards.map(({ course_id: _c, ...rest }) => rest),
        null,
        2,
      ),
    ),
    'plans.json': strToU8(
      JSON.stringify(
        plans.map(({ course_id: _c, ...rest }) => rest),
        null,
        2,
      ),
    ),
    'daily_guides.json': strToU8(
      JSON.stringify(
        guides.map(({ course_id: _c, ...rest }) => rest),
        null,
        2,
      ),
    ),
  };

  if (course.reason_presets) {
    files['reason_presets.json'] = strToU8(JSON.stringify(course.reason_presets, null, 2));
  }

  for (const ab of assetBlobs) {
    files[ab.filename] = new Uint8Array(await ab.blob.arrayBuffer());
  }

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return {
    filename: `${course.pack_id}-v${exportVersion}.examhub`,
    blob: new Blob([copy], { type: 'application/zip' }),
    version: exportVersion,
  };
}

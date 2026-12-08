import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  HardDriveDownload,
  Lightbulb,
  Loader2,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { MascotSticker } from '@/components/mascot/MascotSticker';
const KnowledgeHubPage = lazy(() =>
  import('@/pages/KnowledgeHubPage').then((m) => ({ default: m.KnowledgeHubPage })),
);
import {
  browseMaterials,
  browseStaticMaterials,
  downloadMaterialAsBlob,
  fetchStaticMaterialsIndex,
  formatBytes,
  resolveMaterialDirectUrl,
  searchMaterials,
  searchStaticMaterials,
  type MaterialBreadcrumb,
  type MaterialItem,
  type MaterialSource,
  type StaticMaterialsIndex,
} from '@/services/materials-client';
import { downloadBlobFile } from '@/services/pdf-exporter';
import { createUuid, db, loadAppSettings, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

function getCourseQuickKeywords(courseId: string, courseName = ''): string[] {
  const key = `${courseId} ${courseName}`.toLowerCase();
  if (key.includes('calc') || key.includes('高数')) {
    return ['高数 期中真题', '高数 期末模拟卷', '极限与连续', '中值定理', '不定积分'];
  }
  if (key.includes('linalg') || key.includes('线代')) {
    return ['线性代数 期中真题', '线性代数 期末模拟', '矩阵与行列式', '特征值与对角化'];
  }
  if (key.includes('chem') || key.includes('大化') || key.includes('化学')) {
    return ['大学化学 期末真题', '化学热力学', '化学平衡', '电化学与氧化还原'];
  }
  if (key.includes('cs') || key.includes('机') || key.includes('c语言')) {
    return ['C语言 期末真题', '指针与链表', '结构体与文件', '上机模拟题'];
  }
  const base = courseName.trim() || '期末复习';
  return [`${base} 期中真题`, `${base} 期末模拟卷`, `${base} 讲义`, `${base} 复习笔记`];
}

export function MaterialsPage({
  initialSection = 'materials',
}: {
  initialSection?: 'materials' | 'knowledge';
}) {
  const { activeCourseId, showToast } = useAppStore();
  const [section, setSection] = useState<'materials' | 'knowledge'>(initialSection);
  const [tab, setTab] = useState<'search' | 'browse' | 'offline'>('search');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);
  const [source, setSource] = useState<MaterialSource>('pkxdt');
  const [proxyUrl, setProxyUrl] = useState('');
  const [catalogUrl, setCatalogUrl] = useState('');
  const [staticIndex, setStaticIndex] = useState<StaticMaterialsIndex | null>(null);
  const [staticIndexLoading, setStaticIndexLoading] = useState(false);
  const [staticIndexError, setStaticIndexError] = useState('');
  const localImportInputRef = useRef<HTMLInputElement | null>(null);

  const activeCourse = useLiveQuery(
    () => (activeCourseId ? db.courses.get(activeCourseId) : undefined),
    [activeCourseId],
  );

  // 搜索状态
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    zyxf?: { folders: MaterialItem[]; files: MaterialItem[]; error?: string };
    pkxdt?: { folders: MaterialItem[]; files: MaterialItem[]; error?: string };
  }>({});

  // 浏览状态
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState('');
  const [breadcrumbs, setBreadcrumbs] = useState<MaterialBreadcrumb[]>([]);
  const [folders, setFolders] = useState<MaterialItem[]>([]);
  const [files, setFiles] = useState<MaterialItem[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);

  const offlineMaterials = useLiveQuery(
    async () => {
      const list = await db.blobs.where('kind').equals('material_file').toArray();
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [],
    [],
  );

  const canLiveProxy = Boolean(proxyUrl.trim()) || isTauriRuntime();

  useEffect(() => {
    let cancelled = false;
    loadAppSettings().then((s) => {
      if (cancelled) return;
      const pUrl = (s.materials_proxy_url || '').trim();
      const cUrl = (s.catalog_url || '').trim();
      setProxyUrl(pUrl);
      setCatalogUrl(cUrl);
      if (!pUrl && !isTauriRuntime()) {
        setStaticIndexLoading(true);
        fetchStaticMaterialsIndex(cUrl)
          .then((idx) => {
            if (!cancelled) {
              setStaticIndex(idx);
              setStaticIndexError('');
            }
          })
          .catch((err) => {
            if (!cancelled) {
              setStaticIndexError(err instanceof Error ? err.message : '离线索引加载失败');
            }
          })
          .finally(() => {
            if (!cancelled) setStaticIndexLoading(false);
          });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureStaticIndex = async (): Promise<StaticMaterialsIndex> => {
    if (staticIndex) return staticIndex;
    setStaticIndexLoading(true);
    try {
      const idx = await fetchStaticMaterialsIndex(catalogUrl);
      setStaticIndex(idx);
      setStaticIndexError('');
      return idx;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '离线索引加载失败';
      setStaticIndexError(msg);
      throw err;
    } finally {
      setStaticIndexLoading(false);
    }
  };

  const handleSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (overrideQuery !== undefined) setQuery(overrideQuery);
    if (!q) {
      showToast('请输入搜索关键词（如：线性代数、高等数学、大学化学）', 'error');
      return;
    }
    setSearching(true);
    setTab('search');
    try {
      if (!canLiveProxy) {
        const idx = await ensureStaticIndex();
        const res = searchStaticMaterials(idx, q);
        setSearchResults({
          zyxf: { folders: res.zyxf.folders, files: res.zyxf.files },
          pkxdt: { folders: res.pkxdt.folders, files: res.pkxdt.files },
        });
        return;
      }

      const [zyRes, pkRes] = await Promise.allSettled([
        searchMaterials('zyxf', q, 1, proxyUrl),
        searchMaterials('pkxdt', q, 1, proxyUrl),
      ]);
      setSearchResults({
        zyxf:
          zyRes.status === 'fulfilled'
            ? { folders: zyRes.value.folders, files: zyRes.value.files }
            : { folders: [], files: [], error: zyRes.reason?.message || '检索失败' },
        pkxdt:
          pkRes.status === 'fulfilled'
            ? { folders: pkRes.value.folders, files: pkRes.value.files }
            : { folders: [], files: [], error: pkRes.reason?.message || '检索失败' },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '检索资料失败', 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleBrowse = async (targetSource: MaterialSource, folderId = '') => {
    setSource(targetSource);
    setTab('browse');
    setBrowsing(true);
    setBrowseError('');
    try {
      if (!canLiveProxy) {
        const idx = await ensureStaticIndex();
        const res = browseStaticMaterials(idx, targetSource, folderId);
        setBreadcrumbs(res.breadcrumbs);
        setFolders(res.folders);
        setFiles(res.files);
        return;
      }

      const res = await browseMaterials(targetSource, folderId, 1, proxyUrl);
      setBreadcrumbs(res.breadcrumbs);
      setFolders(res.folders);
      setFiles(res.files);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : '加载目录失败');
      setFolders([]);
      setFiles([]);
    } finally {
      setBrowsing(false);
    }
  };

  const handleImportLocalFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    let count = 0;
    try {
      for (const file of Array.from(fileList)) {
        await db.blobs.put({
          key: `material::${createUuid()}`,
          kind: 'material_file',
          filename: file.name,
          mime_type: file.type || 'application/octet-stream',
          size: file.size,
          blob: file,
          created_at: nowIso(),
        });
        count += 1;
      }
      showToast(`已导入 ${count} 份资料到本机离线资料夹`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入本地资料失败', 'error');
    }
  };

  const handleDirectDownload = async (item: MaterialItem) => {
    try {
      const resolved = await resolveMaterialDirectUrl(item, proxyUrl);
      window.open(resolved.url, '_blank');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '获取直链失败', 'error');
    }
  };

  const handleCacheOffline = async (item: MaterialItem) => {
    setSavingId(`${item.source}-${item.id}`);
    try {
      const { blob, filename, mimeType } = await downloadMaterialAsBlob(item, proxyUrl);
      await db.blobs.put({
        key: `material::${createUuid()}`,
        kind: 'material_file',
        filename,
        mime_type: mimeType,
        size: blob.size,
        blob,
        created_at: nowIso(),
      });
      showToast(`已离线缓存至本机：${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '离线缓存失败', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const renderItemRow = (item: MaterialItem) => {
    const key = `${item.source}-${item.id}`;
    if (item.isFolder) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => handleBrowse(item.source, item.id)}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs transition hover:border-blue-300 hover:bg-blue-50/50"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Folder className="h-4 w-4 shrink-0 text-amber-500" />
            <div className="min-w-0">
              <div className="truncate font-semibold text-slate-900">{item.name}</div>
              {item.path && <div className="truncate text-[11px] text-slate-500">{item.path}</div>}
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </button>
      );
    }

    return (
      <div
        key={key}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <FileText className="h-4 w-4 shrink-0 text-blue-600" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-900">{item.name}</div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              {item.ext && <span className="rounded bg-slate-100 px-1.5 py-0.2 font-mono">{item.ext}</span>}
              {item.sizeText && <span>{item.sizeText}</span>}
              {item.dateLabel && <span>{item.dateLabel}</span>}
              {item.path && <span className="truncate">{item.path}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {canLiveProxy && (
            <button
              type="button"
              disabled={savingId === key}
              onClick={() => handleCacheOffline(item)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
            >
              {savingId === key ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <HardDriveDownload className="h-3.5 w-3.5" />
              )}
              离线收藏
            </button>
          )}
          {!canLiveProxy && item.webUrl && (
            <a
              href={item.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-100/70"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              打开原站
            </a>
          )}
          {!canLiveProxy && item.downloadUrl ? (
            <a
              href={item.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              直链下载
            </a>
          ) : (
            <button
              type="button"
              onClick={() => handleDirectDownload(item)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              直链下载
            </button>
          )}
        </div>
      </div>
    );
  };

  const hasSearchOrList =
    tab !== 'search' || Boolean(searchResults.zyxf || searchResults.pkxdt);

  return (
    <div className="relative space-y-5">
      {/* 底层冷灰蓝线稿背景（底部水平居中，柔化径向渐隐遮罩） */}
      {section === 'materials' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed bottom-0 left-1/2 z-0 -translate-x-1/2"
        >
          <MascotSticker
            src={`${import.meta.env.BASE_URL}bg/materials-lineart.png`}
            alt=""
            className={`w-[85vw] max-w-[660px] max-h-[58vh] object-contain object-bottom mix-blend-multiply contrast-125 transition-opacity duration-300 [mask-image:radial-gradient(ellipse_at_50%_50%,black_65%,transparent_100%)] [-webkit-mask-image:radial-gradient(ellipse_at_50%_50%,black_65%,transparent_100%)] ${
              hasSearchOrList ? 'opacity-[0.10]' : 'opacity-[0.32]'
            }`}
          />
        </div>
      )}

      {/* 顶部合并切换：双学辅资料库 / 速查卡 & AI笔记 */}
      <div className="relative z-10 inline-flex rounded-full bg-white/85 p-1 shadow-[0_2px_12px_rgba(15,23,42,0.04)] backdrop-blur-md">
        <button
          type="button"
          onClick={() => setSection('materials')}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
            section === 'materials'
              ? 'bg-blue-100/80 text-blue-700'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FolderOpen className="h-3.5 w-3.5" />
          双学辅资料库
        </button>
        <button
          type="button"
          onClick={() => setSection('knowledge')}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
            section === 'knowledge'
              ? 'bg-blue-100/80 text-blue-700'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Lightbulb className="h-3.5 w-3.5" />
          速查卡 &amp; AI笔记
        </button>
      </div>

      {section === 'knowledge' ? (
        <div className="relative z-10">
          <Suspense
            fallback={
              <div className="rounded-3xl bg-white p-8 text-center text-xs text-slate-500">
                正在加载速查卡与 AI 笔记...
              </div>
            }
          >
            <KnowledgeHubPage />
          </Suspense>
        </div>
      ) : (
        <div className="relative z-10 space-y-4">
          {/* 顶部检索主卡片（微透硫酸纸毛玻璃质感） */}
      <section className="space-y-4 rounded-3xl border border-white/80 bg-white/78 p-6 shadow-sm backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <FolderOpen className="h-4 w-4 text-blue-600" />
                西交双学辅公开资料库（仲英学辅 + 彭康学导团）
              </h2>
              {!canLiveProxy ? (
                staticIndex ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    免配置离线索引已就绪 · {staticIndex.files.length} 份资料
                  </span>
                ) : staticIndexLoading ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    正在加载离线索引...
                  </span>
                ) : staticIndexError ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700">
                    离线索引暂不可用，可直达原站或导入本地资料
                  </span>
                ) : null
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700">
                  <CheckCircle2 className="h-3 w-3" />
                  已启用实时直连/代理模式
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {canLiveProxy
                ? '只读直连公开学习资料，支持一键离线缓存到本机 IndexedDB 供断网查阅。'
                : '开箱即用免代理检索公开学习资料，点击条目可直达原站浏览或下载。'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://zyxf.top/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              仲英原站 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://v2.pkxdt.cn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              彭康原站 <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* 搜索框 + 快捷热词 */}
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-52">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearch();
              }}
              placeholder="输入课程或资料关键词（如：线性代数 期末、高等数学、大学化学、C语言）..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={searching}
            onClick={() => void handleSearch()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            双源联合检索
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100/80 pt-3">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'search'
                ? 'bg-blue-100/80 text-blue-700'
                : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            联合检索结果
          </button>
          <button
            type="button"
            onClick={() => handleBrowse('zyxf', '0')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              tab === 'browse' && source === 'zyxf'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            浏览仲英学辅目录
          </button>
          <button
            type="button"
            onClick={() => handleBrowse('pkxdt', '')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              tab === 'browse' && source === 'pkxdt'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            浏览彭康学导团目录
          </button>
          <button
            type="button"
            onClick={() => setTab('offline')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              tab === 'offline' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            💾 本机离线资料夹 ({offlineMaterials.length})
          </button>
        </div>
      </section>

      {/* Tab 1: 双源联合搜索结果（未搜索前仅在搜索卡下方排一行半透快捷词胶囊，把下半屏留给线稿呼吸） */}
      {tab === 'search' &&
        (!searchResults.zyxf && !searchResults.pkxdt ? (
          <div className="flex flex-wrap items-center gap-2 px-1">
            <span className="text-xs font-medium text-slate-400">快捷检索：</span>
            {getCourseQuickKeywords(activeCourseId, activeCourse?.short_name || activeCourse?.name).map(
              (kw) => (
                <button
                  key={kw}
                  type="button"
                  disabled={searching}
                  onClick={() => void handleSearch(kw)}
                  className="rounded-full border border-white/80 bg-white/70 px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs backdrop-blur-md transition hover:bg-blue-50/90 hover:text-blue-700 disabled:opacity-50"
                >
                  {kw}
                </button>
              ),
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {[
              { key: 'zyxf' as const, title: '仲英学辅 (zyxf.top)', data: searchResults.zyxf },
              { key: 'pkxdt' as const, title: '彭康学导团 (v2.pkxdt.cn)', data: searchResults.pkxdt },
            ].map((col) => (
              <section
                key={col.key}
                className="space-y-2.5 rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]"
              >
                <h3 className="text-sm font-bold text-slate-900">{col.title}</h3>
                {!col.data ? (
                  <div className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-400">
                    检索中...
                  </div>
                ) : col.key === 'zyxf' &&
                  !canLiveProxy &&
                  col.data.folders.length === 0 &&
                  col.data.files.length === 0 ? (
                  <div className="flex flex-col items-start gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4 text-xs text-slate-600">
                    <div>
                      <div className="font-semibold text-slate-800">前往仲英学辅原站检索</div>
                      <p className="mt-1 leading-relaxed text-slate-500">
                        仲英学辅（zyxf.top）启用了人机验证保护，未收录于免配置离线索引中；可点击下方按钮直接前往原站检索，或在「课程包 &amp; 设置」配置代理后直连。
                      </p>
                    </div>
                    <a
                      href="https://zyxf.top/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 font-semibold text-white transition hover:bg-blue-700"
                    >
                      前往仲英学辅原站
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                ) : col.data.error ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    {col.data.error}
                  </div>
                ) : col.data.folders.length === 0 && col.data.files.length === 0 ? (
                  <div className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-400">
                    未找到匹配资料
                  </div>
                ) : (
                  <div className="space-y-2">
                    {col.data.folders.map(renderItemRow)}
                    {col.data.files.map(renderItemRow)}
                  </div>
                )}
              </section>
            ))}
          </div>
        ))}

      {/* Tab 2: 目录层级浏览 */}
      {tab === 'browse' && (
        <section className="space-y-3 rounded-3xl bg-white p-5 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
            <button
              type="button"
              onClick={() => handleBrowse(source, source === 'zyxf' ? '0' : '')}
              className="font-semibold text-blue-700 hover:underline"
            >
              {source === 'zyxf' ? '仲英根目录' : '彭康根目录'}
            </button>
            {breadcrumbs.map((b) => (
              <span key={b.id} className="inline-flex items-center gap-1">
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => handleBrowse(source, b.id)}
                  className="hover:text-blue-700 hover:underline"
                >
                  {b.name}
                </button>
              </span>
            ))}
          </div>

          {browsing ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在拉取目录...
            </div>
          ) : source === 'zyxf' && !canLiveProxy && folders.length === 0 && files.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-5 text-xs text-slate-600">
              <div>
                <div className="text-sm font-semibold text-slate-800">前往仲英学辅原站浏览</div>
                <p className="mt-1 leading-relaxed text-slate-500">
                  仲英学辅（zyxf.top）受人机验证保护，免配置离线索引暂不包含其目录树。请直接打开原站浏览下载，或配置 Cloudflare Worker 代理后启用实时目录浏览。
                </p>
              </div>
              <a
                href="https://zyxf.top/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 font-semibold text-white transition hover:bg-blue-700"
              >
                打开仲英学辅 (zyxf.top)
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          ) : browseError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
              {browseError}
            </div>
          ) : (
            <div className="space-y-2">
              {folders.map(renderItemRow)}
              {files.map(renderItemRow)}
              {folders.length === 0 && files.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-400">当前目录为空</div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: 本机离线资料夹 */}
      {tab === 'offline' && (
        <section className="space-y-3 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              本机离线资料夹（断网亦可随时预览与导出）
            </h3>
            <div>
              <input
                ref={localImportInputRef}
                type="file"
                multiple
                accept=".pdf,.md,.txt,.doc,.docx,.ppt,.pptx,.zip,.png,.jpg,.jpeg"
                className="hidden"
                onChange={(e) => {
                  void handleImportLocalFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => localImportInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
              >
                <Upload className="h-3.5 w-3.5" />
                导入本地 PDF/资料到本机资料夹
              </button>
            </div>
          </div>
          {offlineMaterials.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
              暂无离线缓存的资料。可点击右上角「导入本地 PDF/资料到本机资料夹」，或在配置代理后点击「离线收藏」存入本机。
            </div>
          ) : (
            <div className="space-y-2">
              {offlineMaterials.map((m) => (
                <div
                  key={m.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{m.filename}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatBytes(m.size)} · 缓存于 {m.created_at.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const url = URL.createObjectURL(m.blob);
                        window.open(url, '_blank');
                        setTimeout(() => URL.revokeObjectURL(url), 60_000);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      离线预览
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadBlobFile(m.blob, m.filename)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      另存为
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await db.blobs.delete(m.key);
                        showToast('已删除离线缓存文件');
                      }}
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
        </div>
      )}
    </div>
  );
}

import { lazy, Suspense, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  HardDriveDownload,
  Lightbulb,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { MascotSticker } from '@/components/mascot/MascotSticker';
const KnowledgeHubPage = lazy(() =>
  import('@/pages/KnowledgeHubPage').then((m) => ({ default: m.KnowledgeHubPage })),
);
import {
  browseMaterials,
  downloadMaterialAsBlob,
  formatBytes,
  resolveMaterialDirectUrl,
  searchMaterials,
  type MaterialBreadcrumb,
  type MaterialItem,
  type MaterialSource,
} from '@/services/materials-client';
import { downloadBlobFile } from '@/services/pdf-exporter';
import { createUuid, db, loadAppSettings, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

const PROXY_BANNER_STORAGE_KEY = 'xjtu_exam_studio_hide_proxy_banner';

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
  const { activeCourseId, showToast, setActiveView } = useAppStore();
  const [section, setSection] = useState<'materials' | 'knowledge'>(initialSection);
  const [tab, setTab] = useState<'search' | 'browse' | 'offline'>('search');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);
  const [source, setSource] = useState<MaterialSource>('zyxf');
  const [proxyUrl, setProxyUrl] = useState('');
  const [proxyBannerDismissed, setProxyBannerDismissed] = useState(() => {
    try {
      return localStorage.getItem(PROXY_BANNER_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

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

  useEffect(() => {
    loadAppSettings().then((s) => setProxyUrl(s.materials_proxy_url || ''));
  }, []);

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
          <button
            type="button"
            onClick={() => handleDirectDownload(item)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            直链下载
          </button>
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
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <FolderOpen className="h-4 w-4 text-blue-600" />
              西交双学辅公开资料库（仲英学辅 + 彭康学导团）
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              只读直连公开学习资料，支持一键离线缓存到本机 IndexedDB 供断网查阅。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://zyxf.top/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              仲英原站 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://v2.pkxdt.cn/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              彭康原站 <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {!proxyUrl && !proxyBannerDismissed && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-stone-100/80 px-3.5 py-2 text-xs text-stone-600">
            <span className="flex min-w-0 items-center gap-2 truncate">
              <Globe className="h-3.5 w-3.5 shrink-0 text-stone-500" />
              <span className="truncate">
                尚未配置 Cloudflare Worker 代理，直连可能触发跨域拦截
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveView('library')}
                className="font-semibold text-blue-700 hover:underline"
              >
                去配置 →
              </button>
              <button
                type="button"
                aria-label="关闭代理提示"
                onClick={() => {
                  setProxyBannerDismissed(true);
                  try {
                    localStorage.setItem(PROXY_BANNER_STORAGE_KEY, '1');
                  } catch {
                    // 忽略隐私模式存储限制
                  }
                }}
                className="rounded-full p-1 text-stone-400 transition hover:bg-stone-200/70 hover:text-stone-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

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
        <section className="space-y-2.5 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
          <h3 className="text-sm font-bold text-slate-900">
            本机离线资料夹（断网亦可随时预览与导出）
          </h3>
          {offlineMaterials.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
              暂无离线缓存的资料。在检索或目录浏览中点击任意文件的「离线收藏」即可存到本机。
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

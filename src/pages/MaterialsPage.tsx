import { useEffect, useState } from 'react';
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
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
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
import { createUuid, db, loadAppSettings, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

export function MaterialsPage() {
  const { showToast, setActiveView } = useAppStore();
  const [tab, setTab] = useState<'search' | 'browse' | 'offline'>('search');
  const [source, setSource] = useState<MaterialSource>('zyxf');
  const [proxyUrl, setProxyUrl] = useState('');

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

  const handleSearch = async () => {
    const q = query.trim();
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

  return (
    <div className="space-y-5">
      {/* 顶部检索与代理状态提示 */}
      <section className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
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

        {!proxyUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
            <span className="flex items-center gap-2">
              <Globe className="h-4 w-4 shrink-0 text-amber-600" />
              尚未配置 Cloudflare Worker 代理：纯浏览器直连可能触发跨域拦截（部署 0 元代理仅需 1 分钟，代码位于仓库 proxy/cf-worker）。
            </span>
            <button
              type="button"
              onClick={() => setActiveView('library')}
              className="font-semibold text-blue-700 underline"
            >
              去配置代理 →
            </button>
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
            onClick={handleSearch}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            双源联合检索
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              tab === 'search' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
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

      {/* Tab 1: 双源联合搜索结果 */}
      {tab === 'search' && (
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
                  输入关键词后点击「双源联合检索」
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
      )}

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
                      onClick={() => {
                        const url = URL.createObjectURL(m.blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = m.filename;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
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
  );
}

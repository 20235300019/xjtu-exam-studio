import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
} from 'lucide-react';
import { openPwaInstallSheet } from '@/core/pwa-install';
import {
  diffCatalogWithInstalled,
  fetchCourseCatalog,
  installCatalogPacks,
  type BatchInstallProgress,
  type BatchInstallResult,
  type CatalogPackWithStatus,
} from '@/services/catalog-client';
import {
  DEFAULT_CATALOG_URL,
  type CatalogPackEntry,
  type CourseCatalog,
  type InstalledCourseRecord,
} from '@/types';

interface CourseCatalogCenterProps {
  catalogUrl: string;
  proxyUrl?: string;
  installedCourses: InstalledCourseRecord[];
  onSaveCatalogUrl: (nextUrl: string) => Promise<void>;
  onBatchInstalled?: (firstCourseId?: string) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  hideCollapseToggle?: boolean;
  defaultExpanded?: boolean;
}

function formatSizeKb(sizeBytes: number): string {
  if (!sizeBytes || sizeBytes <= 0) return '未知大小';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  return `${(sizeBytes / 1024).toFixed(1)} KB`;
}

function formatCatalogSourceLabel(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '未配置在线目录';
  if (trimmed === DEFAULT_CATALOG_URL) return 'XJTU 默认在线题库源';
  try {
    const parsed = new URL(trimmed);
    return `自定义源 (${parsed.host})`;
  } catch {
    return '自定义在线目录源';
  }
}

export function CourseCatalogCenter({
  catalogUrl,
  proxyUrl,
  installedCourses,
  onSaveCatalogUrl,
  onBatchInstalled,
  showToast,
  hideCollapseToggle = false,
  defaultExpanded = true,
}: CourseCatalogCenterProps) {
  const [collapsed, setCollapsed] = useState(!defaultExpanded);
  const [showSourceEditor, setShowSourceEditor] = useState(false);
  const [urlInput, setUrlInput] = useState(catalogUrl);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CourseCatalog | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPackIds, setSelectedPackIds] = useState<Set<string>>(new Set());
  const [installing, setInstalling] = useState(false);
  const [installProgress, setInstallProgress] = useState<BatchInstallProgress | null>(null);
  const [lastBatchResult, setLastBatchResult] = useState<BatchInstallResult | null>(null);
  const lastFetchedKeyRef = useRef<string>('');

  useEffect(() => {
    setUrlInput(catalogUrl);
  }, [catalogUrl]);

  // 当存在有效 catalog_url 且面板展开时，自动拉取一次目录（断网/失败温和降级，不弹窗阻塞）
  useEffect(() => {
    if (collapsed) return;
    const trimmed = catalogUrl.trim();
    if (!trimmed) return;
    const fetchKey = `${trimmed}||${proxyUrl ?? ''}`;
    if (lastFetchedKeyRef.current === fetchKey) return;

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchCourseCatalog(trimmed, 10000, { proxyUrl })
      .then((data) => {
        if (cancelled) return;
        lastFetchedKeyRef.current = fetchKey;
        setCatalog(data);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : '拉取课程目录失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [collapsed, catalogUrl, proxyUrl]);

  const fetchCatalogByUrl = async (targetUrl: string, silentIfEmpty = false) => {
    const cleanUrl = targetUrl.trim();
    if (!cleanUrl) {
      setCatalog(null);
      setLoadError(null);
      lastFetchedKeyRef.current = '';
      if (!silentIfEmpty) {
        showToast('已清空在线目录地址（不影响本地 .examhub 导入）', 'info');
      }
      return;
    }
    setLoading(true);
    setLoadError(null);
    setLastBatchResult(null);
    try {
      const data = await fetchCourseCatalog(cleanUrl, 10000, { proxyUrl });
      lastFetchedKeyRef.current = `${cleanUrl}||${proxyUrl ?? ''}`;
      setCatalog(data);
      showToast(`已刷新选课中心目录（共 ${data.packs.length} 门课程）`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '拉取课程目录失败';
      setLoadError(msg);
      showToast(msg, 'info');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshCatalog = async () => {
    const cleanUrl = urlInput.trim();
    if (cleanUrl !== catalogUrl.trim()) {
      await onSaveCatalogUrl(cleanUrl);
    }
    await fetchCatalogByUrl(cleanUrl);
  };

  const handleRestoreDefaultSource = async () => {
    setUrlInput(DEFAULT_CATALOG_URL);
    if (catalogUrl.trim() !== DEFAULT_CATALOG_URL) {
      await onSaveCatalogUrl(DEFAULT_CATALOG_URL);
    }
    await fetchCatalogByUrl(DEFAULT_CATALOG_URL);
  };

  const itemsWithStatus: CatalogPackWithStatus[] = useMemo(() => {
    if (!catalog) return [];
    return diffCatalogWithInstalled(catalog, installedCourses);
  }, [catalog, installedCourses]);

  const categories = useMemo(() => {
    if (!catalog) return [];
    const seen = new Set<string>();
    const list: Array<{ name: string; count: number }> = [];

    for (const cat of catalog.categories) {
      if (!seen.has(cat.name)) {
        seen.add(cat.name);
        const count = itemsWithStatus.filter((i) => i.pack.category === cat.name).length;
        list.push({ name: cat.name, count });
      }
    }
    for (const item of itemsWithStatus) {
      if (!seen.has(item.pack.category)) {
        seen.add(item.pack.category);
        const count = itemsWithStatus.filter((i) => i.pack.category === item.pack.category).length;
        list.push({ name: item.pack.category, count });
      }
    }
    return list;
  }, [catalog, itemsWithStatus]);

  const filteredItems = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return itemsWithStatus.filter(({ pack }) => {
      if (activeCategory !== 'ALL' && pack.category !== activeCategory) {
        return false;
      }
      if (!kw) return true;
      const haystack = [
        pack.course.name,
        pack.course.short_name,
        pack.course.code,
        pack.pack_id,
        ...pack.course.aliases,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(kw);
    });
  }, [itemsWithStatus, activeCategory, searchQuery]);

  const upgradableItems = useMemo(
    () => itemsWithStatus.filter((i) => i.status === 'upgradable'),
    [itemsWithStatus],
  );
  const upgradableCount = upgradableItems.length;

  const selectedItems = useMemo(
    () => itemsWithStatus.filter((i) => selectedPackIds.has(i.pack.pack_id)),
    [itemsWithStatus, selectedPackIds],
  );

  const selectedTotalBytes = useMemo(
    () => selectedItems.reduce((sum, item) => sum + (item.pack.size_bytes || 0), 0),
    [selectedItems],
  );

  const togglePackSelection = (packId: string) => {
    if (installing) return;
    setSelectedPackIds((prev) => {
      const next = new Set(prev);
      if (next.has(packId)) next.delete(packId);
      else next.add(packId);
      return next;
    });
  };

  const handleSelectPublicFoundation = () => {
    const publicPacks = itemsWithStatus.filter((i) => i.pack.category === '公共基础课');
    if (publicPacks.length === 0) {
      showToast('当前目录中暂无「公共基础课」分类', 'info');
      return;
    }
    setSelectedPackIds((prev) => {
      const next = new Set(prev);
      for (const item of publicPacks) {
        next.add(item.pack.pack_id);
      }
      return next;
    });
  };

  const handleSelectUpgradable = () => {
    const upgradable = itemsWithStatus.filter((i) => i.status === 'upgradable');
    if (upgradable.length === 0) {
      showToast('当前已安装课程均为最新版本', 'info');
      return;
    }
    setSelectedPackIds(new Set(upgradable.map((i) => i.pack.pack_id)));
  };

  const handleClearSelection = () => {
    setSelectedPackIds(new Set());
  };

  const runBatchInstall = async (packsToInstall: CatalogPackEntry[]) => {
    if (packsToInstall.length === 0 || installing) return;
    const effectiveUrl = urlInput.trim() || catalogUrl.trim();
    if (!effectiveUrl) {
      showToast('请先填写有效的课程目录地址', 'info');
      return;
    }

    setInstalling(true);
    setLastBatchResult(null);
    setInstallProgress(null);
    try {
      const result = await installCatalogPacks(
        effectiveUrl,
        packsToInstall,
        (progress) => setInstallProgress(progress),
        { proxyUrl },
      );
      setLastBatchResult(result);

      // 仅保留失败项的勾选，已成功安装的自动取消勾选
      const failedIds = new Set(result.failed.map((f) => f.pack.pack_id));
      setSelectedPackIds(failedIds);

      const firstCourseId = result.succeeded[0]?.result.courseId;
      const wasEmptyLibrary = installedCourses.length === 0;
      onBatchInstalled?.(firstCourseId);

      if (wasEmptyLibrary && result.succeeded.length > 0) {
        openPwaInstallSheet('first_course');
      }

      if (result.failed.length === 0) {
        showToast(`已成功安装/更新 ${result.succeeded.length} 门课程包`, 'success');
      } else if (result.succeeded.length > 0) {
        showToast(
          `完成 ${result.succeeded.length} 门，${result.failed.length} 门拉取失败（可重试）`,
          'info',
        );
      } else {
        showToast(`批量安装失败（${result.failed[0]?.error ?? '请检查网络'}）`, 'error');
      }
    } finally {
      setInstalling(false);
    }
  };

  const handleBatchInstall = async () => {
    await runBatchInstall(selectedItems.map((i) => i.pack));
  };

  const handleUpgradeAll = async () => {
    if (upgradableItems.length === 0 || installing) return;
    const upgradablePacks = upgradableItems.map((i) => i.pack);
    setSelectedPackIds(new Set(upgradablePacks.map((p) => p.pack_id)));
    await runBatchInstall(upgradablePacks);
  };

  return (
    <section
      id="course-catalog-center"
      className="rounded-3xl bg-white shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none"
    >
      {/* 标题与折叠控制 */}
      {!hideCollapseToggle ? (
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          className="flex w-full items-center justify-between gap-3 rounded-3xl px-5 py-4 text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40 sm:px-6"
        >
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <CloudDownload className="h-4 w-4 shrink-0" style={{ color: 'var(--course-accent-fg)' }} />
              <span>选课中心（在线课程包索引）</span>
              {upgradableCount > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  {upgradableCount} 门可升级
                </span>
              )}
            </h2>
            {!collapsed && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                按学科分类批量选课安装与无损版本升级（个人作答记录、错题与笔记 100% 保留）。
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              已装 {installedCourses.length} 门
            </span>
            {collapsed ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            )}
          </div>
        </button>
      ) : (
        <div className="px-5 pt-5 sm:px-6 sm:pt-6">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
            <CloudDownload className="h-4.5 w-4.5" style={{ color: 'var(--course-accent-fg)' }} />
            选课中心（在线课程包索引）
            {upgradableCount > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                {upgradableCount} 门可升级
              </span>
            )}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            按学科分类批量选课安装与无损版本升级（个人作答记录、错题与笔记 100% 保留）。
          </p>
        </div>
      )}

      {!collapsed && (
        <div className={`space-y-4 px-5 pb-5 sm:px-6 sm:pb-6 ${hideCollapseToggle ? 'mt-4' : 'border-t border-slate-100 pt-4 dark:border-slate-800'}`}>
          {/* 顶部题库源状态栏（默认弱化/折叠原始 URL 输入框，突出选课体验） */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/75 bg-slate-50/70 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="truncate font-medium">{formatCatalogSourceLabel(catalogUrl)}</span>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  同步中...
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={loading || installing}
                onClick={() => fetchCatalogByUrl(catalogUrl || urlInput)}
                className="inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                刷新目录
              </button>
              <button
                type="button"
                onClick={() => setShowSourceEditor((v) => !v)}
                className="inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Settings2 className="h-3 w-3" />
                {showSourceEditor ? '收起地址设置' : '自定义源 / 更换地址'}
              </button>
            </div>
          </div>

          {showSourceEditor && (
            <div className="space-y-2 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-56 flex-1">
                  <Globe className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    disabled={loading || installing}
                    placeholder="填写在线 catalog.json 索引地址（如 GitHub Pages / R2 / 本地静态服务）"
                    className="min-h-9 w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={loading || installing}
                  onClick={handleRefreshCatalog}
                  style={{
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }}
                  className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  应用并刷新
                </button>
                <button
                  type="button"
                  disabled={loading || installing || catalogUrl.trim() === DEFAULT_CATALOG_URL}
                  onClick={handleRestoreDefaultSource}
                  className="inline-flex min-h-9 touch-manipulation items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  恢复默认 XJTU 题库源
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                可随时切换为班级/个人托管的 <code className="font-mono">catalog.json</code> 地址；清空并应用可恢复纯本地模式。
              </p>
            </div>
          )}

          {/* 未配置目录的温和离线引导 */}
          {!urlInput.trim() && !catalog && !loading && (
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              尚未配置在线目录地址（软件保持开箱即用离线优先，未配置不报错）。你可以填入班级或个人托管的{' '}
              <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                catalog.json
              </code>{' '}
              地址并点击「刷新目录」，或直接使用下方的本地{' '}
              <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                .examhub
              </code>{' '}
              文件导入 / 单 URL 导入。
            </div>
          )}

          {/* 离线或拉取失败的温和提示 */}
          {loadError && !loading && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <div className="font-semibold">暂未获取到在线课程目录：{loadError}</div>
                <div className="text-amber-800/90 dark:text-amber-300/90">
                  离线状态或索引地址暂不可达时，不影响已安装的本地题库与下方本地{' '}
                  <code className="font-mono">.examhub</code> 文件导入功能。
                </div>
              </div>
            </div>
          )}

          {/* 发现可升级课程时的醒目提示条 */}
          {catalog && upgradableItems.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 dark:border-amber-800/70 dark:bg-amber-950/45">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <ArrowUpCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>发现 {upgradableItems.length} 门课程有新版，一键无损升级</span>
                </div>
                <p className="truncate text-[11px] text-amber-800/90 dark:text-amber-300/90">
                  {upgradableItems
                    .slice(0, 3)
                    .map(
                      (i) =>
                        `${i.pack.course.short_name || i.pack.course.name} v${i.localVersion} → v${i.pack.version}`,
                    )
                    .join(' · ')}
                  {upgradableItems.length > 3 ? ` 等 ${upgradableItems.length} 门` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={installing || loading}
                onClick={handleUpgradeAll}
                className="inline-flex min-h-9 shrink-0 touch-manipulation items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:opacity-50"
              >
                {installing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                )}
                一键无损升级
              </button>
            </div>
          )}

          {/* 目录内容区域 */}
          {catalog && (
            <>
              {/* 分类 Tab 筛选 + 搜索框 */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveCategory('ALL')}
                    className={`min-h-8 touch-manipulation rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      activeCategory === 'ALL'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    全部 ({itemsWithStatus.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => setActiveCategory(cat.name)}
                      className={`min-h-8 touch-manipulation rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        activeCategory === cat.name
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {cat.name} ({cat.count})
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索课程名 / 简称 / 代码 / 关键词"
                    className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus:bg-slate-800"
                  />
                </div>
              </div>

              {/* 快捷勾选预设 */}
              <div className="flex flex-wrap items-center gap-2 border-y border-slate-100 py-2.5 dark:border-slate-800">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">快捷预设：</span>
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleSelectPublicFoundation}
                  className="min-h-8 touch-manipulation rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  公共基础全选
                </button>
                <button
                  type="button"
                  disabled={installing || upgradableCount === 0}
                  onClick={handleSelectUpgradable}
                  className="min-h-8 touch-manipulation rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/70"
                >
                  仅选可升级课程 ({upgradableCount})
                </button>
                <button
                  type="button"
                  disabled={installing || selectedPackIds.size === 0}
                  onClick={handleClearSelection}
                  className="min-h-8 touch-manipulation rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  清空选择
                </button>
                {catalog.generated_at && (
                  <span className="ml-auto text-[11px] text-slate-400">
                    索引更新：{catalog.generated_at.slice(0, 10)}
                  </span>
                )}
              </div>

              {/* 课程卡片网格 */}
              {filteredItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  没有找到符合条件的课程包，请尝试切换分类或清空搜索关键词。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {filteredItems.map(({ pack, status, localVersion }) => {
                    const checked = selectedPackIds.has(pack.pack_id);
                    const chaptersCount = pack.stats?.chapters ?? 0;
                    const questionsCount = pack.stats?.questions ?? 0;
                    const cardsCount = pack.stats?.knowledge_cards ?? 0;

                    return (
                      <button
                        key={pack.pack_id}
                        type="button"
                        disabled={installing}
                        onClick={() => togglePackSelection(pack.pack_id)}
                        className={`group flex w-full touch-manipulation flex-col justify-between rounded-2xl border p-4 text-left transition ${
                          checked
                            ? 'border-blue-500 bg-blue-50/45 ring-1 ring-blue-500/20 dark:border-blue-400 dark:bg-blue-950/35'
                            : 'border-slate-200/85 bg-slate-50/50 hover:border-slate-300 hover:bg-white dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-slate-700 dark:hover:bg-slate-800'
                        } disabled:cursor-not-allowed disabled:opacity-70`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-3 w-3 shrink-0 rounded-full"
                                style={{ backgroundColor: pack.course.color || '#2563eb' }}
                              />
                              <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                                {pack.course.name}
                              </span>
                              {pack.course.code && (
                                <span className="hidden rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-700 dark:text-slate-300 sm:inline">
                                  {pack.course.code}
                                </span>
                              )}
                            </div>

                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                                checked
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-300 bg-white text-transparent group-hover:border-blue-400 dark:border-slate-600 dark:bg-slate-900'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          </div>

                          {/* 版本与状态标签 */}
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {status === 'not_installed' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                未安装 · v{pack.version}
                              </span>
                            )}
                            {status === 'installed' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                已装 v{localVersion}
                              </span>
                            )}
                            {status === 'upgradable' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                <ArrowUpCircle className="h-3 w-3" />
                                可升级 v{localVersion} → v{pack.version}
                              </span>
                            )}
                            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200/70 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700">
                              {pack.category}
                            </span>
                          </div>

                          {pack.description && (
                            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                              {pack.description}
                            </p>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/60 pt-2.5 text-[11px] text-slate-500 dark:border-slate-700/60 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <BookOpen className="h-3 w-3 text-slate-400" />
                            {chaptersCount} 章 · {questionsCount} 题 · {cardsCount} 卡
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {formatSizeKb(pack.size_bytes)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 批量安装结果明细 */}
              {lastBatchResult && !installing && (
                <div
                  className={`rounded-2xl border px-4 py-3 text-xs ${
                    lastBatchResult.failed.length === 0
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200'
                  }`}
                >
                  <div className="font-semibold">
                    本次批量处理完成：成功 {lastBatchResult.succeeded.length} 门
                    {lastBatchResult.failed.length > 0 &&
                      `，失败 ${lastBatchResult.failed.length} 门`}
                  </div>
                  {lastBatchResult.failed.length > 0 && (
                    <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                      {lastBatchResult.failed.map((item) => (
                        <li key={item.pack.pack_id}>
                          《{item.pack.course.name}》：{item.error}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* 底部悬浮操作条 */}
              {(selectedPackIds.size > 0 || installing) && (
                <div className="sticky bottom-20 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200/80 bg-white/95 px-4 py-3 shadow-[0_8px_28px_rgba(15,23,42,0.12)] backdrop-blur-md md:bottom-4 dark:border-blue-800/70 dark:bg-slate-900/95">
                  <div className="min-w-0 flex-1">
                    {installing && installProgress ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-blue-800 dark:text-blue-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span className="truncate">
                            正在拉取 {installProgress.current}/{installProgress.total}：《
                            {installProgress.pack.course.name}》
                            {installProgress.phase === 'verifying'
                              ? '（校验完整性）'
                              : installProgress.phase === 'installing'
                                ? '（写入离线库）'
                                : ''}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-blue-950">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all duration-300"
                            style={{
                              width: `${Math.round(
                                (installProgress.current / Math.max(1, installProgress.total)) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-700 dark:text-slate-200">
                        已选 <strong className="text-blue-700 dark:text-blue-400">{selectedItems.length}</strong> 门课程
                        <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          预计 {formatSizeKb(selectedTotalBytes)}
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={installing || selectedItems.length === 0}
                    onClick={handleBatchInstall}
                    className="inline-flex min-h-10 shrink-0 touch-manipulation items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                  >
                    {installing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        安装中...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        一键安装/更新已选（{selectedItems.length} 门）
                      </>
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

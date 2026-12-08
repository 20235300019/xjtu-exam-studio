import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArchiveRestore,
  BookOpen,
  CalendarDays,
  Cloud,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  Lightbulb,
  Loader2,
  Monitor,
  Moon,
  MoreHorizontal,
  PenTool,
  Settings,
  Sun,
  Target,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { writeCachedThemeMode } from '@/core';
import { PwaInstallGuideBanner } from '@/components/layout/PwaInstallGuideBanner';
import { exportPersonalBackupToBlob } from '@/services/backup-io';
import { downloadBlobFile } from '@/services/pdf-exporter';
import { syncWithWebDav } from '@/services/webdav-sync';
import { loadAppSettings, saveAppSettings } from '@/storage';
import { useAppStore, type NavView } from '@/stores/useAppStore';
import type { InstalledCourseRecord, ThemeMode } from '@/types';

const SIDEBAR_NAV_ITEMS: Array<{
  id: NavView;
  matchViews?: NavView[];
  label: string;
  icon: typeof CalendarDays;
}> = [
  { id: 'overview', label: '复习总览 & 排班', icon: CalendarDays },
  { id: 'daily', label: '每日练习 & 交卷', icon: PenTool },
  { id: 'bank', matchViews: ['bank', 'builder'], label: '分类题库 & 组卷', icon: BookOpen },
  { id: 'mistakes', label: '错题本 & 诊断', icon: Target },
  { id: 'materials', matchViews: ['materials', 'knowledge'], label: '资料 & 速查卡', icon: FolderOpen },
  { id: 'library', label: '设置', icon: Settings },
];

const BOTTOM_PRIMARY_ITEMS: Array<{
  id: NavView;
  matchViews?: NavView[];
  shortLabel: string;
  icon: typeof CalendarDays;
}> = [
  { id: 'overview', shortLabel: '总览', icon: CalendarDays },
  { id: 'daily', shortLabel: '练习', icon: PenTool },
  { id: 'bank', matchViews: ['bank', 'builder'], shortLabel: '题库', icon: BookOpen },
  { id: 'mistakes', shortLabel: '错题', icon: Target },
];

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { id: 'light', label: '浅色', icon: Sun },
  { id: 'dark', label: '深色', icon: Moon },
  { id: 'system', label: '跟随系统', icon: Monitor },
];

interface AppShellProps {
  courses: InstalledCourseRecord[];
  children: ReactNode;
}

export function AppShell({ courses, children }: AppShellProps) {
  const { activeView, activeCourseId, isOnline, toast, setActiveView, setActiveCourseId, showToast } =
    useAppStore();
  const [syncing, setSyncing] = useState(false);
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const courseButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const settings = useLiveQuery(() => loadAppSettings(), [], null);
  const hasWebDav = Boolean(settings?.webdav_username && settings?.webdav_password);
  const themeMode: ThemeMode = settings?.theme_mode ?? 'system';

  // 多门课程（10~24门）切换时自动将当前选中课程滚入顶栏可视区域
  useEffect(() => {
    if (!activeCourseId) return;
    const btn = courseButtonRefs.current.get(activeCourseId);
    btn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeCourseId, courses.length]);

  // 底部「更多」抽屉支持 ESC 键关闭
  useEffect(() => {
    if (!moreDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreDrawerOpen]);

  const handleThemeChange = async (mode: ThemeMode) => {
    writeCachedThemeMode(mode);
    await saveAppSettings({ theme_mode: mode });
  };

  const handleCycleTheme = async () => {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(themeMode) + 1) % order.length];
    await handleThemeChange(next);
    const label = next === 'light' ? '浅色模式' : next === 'dark' ? '深色模式' : '跟随系统';
    showToast(`已切换为「${label}」`);
  };

  const handleQuickSync = async () => {
    if (!settings) return;
    if (!hasWebDav) {
      setMoreDrawerOpen(false);
      setActiveView('library');
      showToast('请先在「设置」中填写坚果云 WebDAV 账号与应用密码');
      return;
    }
    setSyncing(true);
    try {
      const res = await syncWithWebDav(settings);
      showToast(
        `☁️ 云同步成功！拉取新增 ${res.attemptsAddedFromRemote} 条作答，推送 ${(res.pushedBytes / 1024).toFixed(1)} KB`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '云同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleQuickBackup = async () => {
    try {
      const { filename, blob } = await exportPersonalBackupToBlob();
      downloadBlobFile(blob, filename);
      showToast(`已导出个人进度备份：${filename}`, 'success');
      setMoreDrawerOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败', 'error');
    }
  };

  const navigateFromDrawer = (view: NavView) => {
    setActiveView(view);
    setMoreDrawerOpen(false);
  };

  const isMoreActive =
    moreDrawerOpen ||
    activeView === 'materials' ||
    activeView === 'knowledge' ||
    activeView === 'library';

  const ThemeIcon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor;

  return (
    <div className="flex min-h-[100dvh] flex-col overflow-x-clip bg-[#F4F6F8] text-slate-900 transition-colors dark:bg-[#0B1120] dark:text-slate-100">
      {/* 顶部栏（极简减法 + 课程主题色联动 + 多课程横向滚入可视区 + 安全区顶部内边距） */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-2 bg-white/85 px-4 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 shadow-[0_1px_12px_rgba(15,23,42,0.04)] backdrop-blur-xl dark:border-b dark:border-slate-800/80 dark:bg-slate-900/85 dark:shadow-none lg:px-6">
        <div className="flex shrink-0 items-center gap-2">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-2xl shadow-sm transition-colors sm:h-9 sm:w-9"
            style={{
              backgroundColor: 'var(--course-accent)',
              color: 'var(--course-accent-contrast)',
            }}
          >
            <Layers className="h-4 w-4 sm:h-5 sm:w-5" />
          </div>
          <h1 className="hidden whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:block sm:text-base">
            XJTU Exam Studio
          </h1>
        </div>

        {/* 右侧：学科分段胶囊 + 外观快捷切换 + 已配置时显示云同步 */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:gap-2">
          {courses.length > 0 && (
            <div className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto rounded-full bg-slate-100/90 p-1 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:bg-slate-800/90">
              {courses.map((c) => {
                const active = c.id === activeCourseId;
                return (
                  <button
                    key={c.id}
                    ref={(el) => {
                      if (el) courseButtonRefs.current.set(c.id, el);
                      else courseButtonRefs.current.delete(c.id);
                    }}
                    type="button"
                    onClick={() => setActiveCourseId(c.id)}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--course-accent)',
                            color: 'var(--course-accent-contrast)',
                          }
                        : undefined
                    }
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition sm:px-3 ${
                      active
                        ? 'shadow-xs'
                        : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:hover:text-white'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: active
                          ? 'var(--course-accent-contrast)'
                          : c.color || 'var(--course-accent)',
                      }}
                    />
                    {c.short_name}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleCycleTheme}
            title={`外观模式：${themeMode === 'light' ? '浅色' : themeMode === 'dark' ? '深色' : '跟随系统'}（点击切换）`}
            aria-label="切换浅色/深色/跟随系统主题"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100/90 text-slate-700 transition hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ThemeIcon className="h-3.5 w-3.5" />
          </button>

          {hasWebDav && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleQuickSync}
              title="一键双向同步坚果云进度"
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-slate-100/90 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200/80 disabled:opacity-50 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 sm:px-3"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--course-accent-fg)' }} />
              ) : (
                <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <span className="hidden md:inline">云同步</span>
            </button>
          )}
        </div>
      </header>

      {/* 主体：PC/iPad 横屏侧边栏 + 主内容区 */}
      <div className="mx-auto flex w-full max-w-[1440px] flex-1">
        <aside className="no-print hidden w-60 shrink-0 flex-col justify-between bg-white/85 px-3 py-5 shadow-[1px_0_12px_rgba(15,23,42,0.03)] dark:border-r dark:border-slate-800/80 dark:bg-slate-900/80 dark:shadow-none lg:flex">
          <nav className="space-y-1">
            {SIDEBAR_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.matchViews ? item.matchViews.includes(activeView) : activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--course-accent-soft)',
                          color: 'var(--course-accent-fg)',
                        }
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'font-semibold'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 底部离线就绪 & 云同步状态卡 */}
          <div className="mt-6 space-y-2">
            <div className="rounded-2xl bg-[#F4F6F8] p-3.5 text-xs dark:bg-slate-800/80">
              <div className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1.5">
                  {isOnline ? (
                    <Wifi className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                  {isOnline ? '离线就绪 · 在线' : '纯离线模式运行'}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {settings?.last_sync_at
                  ? `上次云同步：${settings.last_sync_at.slice(0, 16).replace('T', ' ')}`
                  : '题库与记录均存本机，断网可 0ms 刷题，连网可问 AI 与云同步。'}
              </p>
              <button
                type="button"
                disabled={syncing || !isOnline}
                onClick={handleQuickSync}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {syncing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Cloud className="h-3 w-3" style={{ color: 'var(--course-accent-fg)' }} />
                )}
                {hasWebDav ? '立即双向云同步' : '配置坚果云同步'}
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-5 pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:py-6 lg:pb-12">
          <PwaInstallGuideBanner />
          {children}
        </main>
      </div>

      {/* 移动端 / iPad 竖屏：精简 5 键底部悬浮胶囊（总览 / 练习 / 题库 / 错题 / 更多） */}
      <nav
        aria-label="主导航"
        className="no-print fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex w-[min(calc(100vw-1.5rem),24rem)] -translate-x-1/2 items-center justify-around rounded-full bg-white/85 px-2 py-1.5 shadow-lg shadow-slate-900/10 ring-1 ring-slate-900/5 backdrop-blur-xl dark:bg-slate-900/90 dark:shadow-black/40 dark:ring-white/10 lg:hidden"
      >
        {BOTTOM_PRIMARY_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            !moreDrawerOpen &&
            (item.matchViews ? item.matchViews.includes(activeView) : activeView === item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMoreDrawerOpen(false);
                setActiveView(item.id);
              }}
              style={
                active
                  ? {
                      backgroundColor: 'var(--course-accent-soft)',
                      color: 'var(--course-accent-fg)',
                    }
                  : undefined
              }
              className={`flex flex-col items-center gap-0.5 rounded-full px-3.5 py-1 text-[10px] font-medium transition ${
                active
                  ? 'font-semibold'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}

        <button
          type="button"
          aria-expanded={moreDrawerOpen}
          aria-label="更多功能抽屉"
          onClick={() => setMoreDrawerOpen((v) => !v)}
          style={
            isMoreActive
              ? {
                  backgroundColor: 'var(--course-accent-soft)',
                  color: 'var(--course-accent-fg)',
                }
              : undefined
          }
          className={`flex flex-col items-center gap-0.5 rounded-full px-3.5 py-1 text-[10px] font-medium transition ${
            isMoreActive
              ? 'font-semibold'
              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <MoreHorizontal className="h-4 w-4" />
          <span>更多</span>
        </button>
      </nav>

      {/* 「更多」底部抽屉（iPad 竖屏 & 移动端） */}
      {moreDrawerOpen && (
        <div
          className="no-print fixed inset-0 z-40 flex items-end justify-center bg-slate-950/45 backdrop-blur-xs lg:hidden"
          onClick={() => setMoreDrawerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="更多功能与外观设置"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-3xl border-t border-slate-200/80 bg-white px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">更多功能 &amp; 快捷设置</h2>
              <button
                type="button"
                aria-label="关闭抽屉"
                onClick={() => setMoreDrawerOpen(false)}
                className="rounded-full bg-slate-100 p-1.5 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 分组 1：资料 & 速查卡 + 自由组卷 */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                资料与组卷
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  {
                    id: 'materials' as NavView,
                    label: '资料库',
                    sub: '双学辅讲义 & 试卷',
                    icon: FolderOpen,
                  },
                  {
                    id: 'knowledge' as NavView,
                    label: '知识点 & 速查卡',
                    sub: '公式笔记 & AI 问答',
                    icon: Lightbulb,
                  },
                  {
                    id: 'builder' as NavView,
                    label: '自由组卷',
                    sub: '自选题目 & A4 打印',
                    icon: FileSpreadsheet,
                  },
                ].map((entry) => {
                  const Icon = entry.icon;
                  const active = activeView === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => navigateFromDrawer(entry.id)}
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--course-accent-soft)',
                              borderColor: 'var(--course-accent-border)',
                            }
                          : undefined
                      }
                      className={`flex items-start gap-2.5 rounded-2xl border p-3 text-left transition ${
                        active
                          ? 'font-semibold'
                          : 'border-slate-200/80 bg-slate-50/80 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div
                        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white shadow-2xs dark:bg-slate-900"
                        style={{ color: 'var(--course-accent-fg)' }}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {entry.label}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {entry.sub}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 分组 2：统一设置入口 */}
            <div className="mt-4 space-y-2">
              <div className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                设置与数据
              </div>
              <button
                type="button"
                onClick={() => navigateFromDrawer('library')}
                style={
                  activeView === 'library'
                    ? {
                        backgroundColor: 'var(--course-accent-soft)',
                        borderColor: 'var(--course-accent-border)',
                      }
                    : undefined
                }
                className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                  activeView === 'library'
                    ? 'font-semibold'
                    : 'border-slate-200/80 bg-slate-50/80 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                }`}
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white shadow-2xs dark:bg-slate-900"
                  style={{ color: 'var(--course-accent-fg)' }}
                >
                  <Settings className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    设置（选课 / 排班 / 偏好 / 备份）
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    课程包管理、章节校准、AI 助教与 WebDAV 同步
                  </div>
                </div>
              </button>
            </div>

            {/* 深色模式三档切换 */}
            <div className="mt-4 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span>外观模式</span>
                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  {themeMode === 'light' ? '浅色' : themeMode === 'dark' ? '深色' : '跟随系统'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900/80">
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void handleThemeChange(opt.id)}
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--course-accent)',
                              color: 'var(--course-accent-contrast)',
                            }
                          : undefined
                      }
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 快捷备份 / 云同步 */}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleQuickSync()}
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span>{hasWebDav ? '坚果云同步' : '配置云同步'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleQuickBackup()}
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ArchiveRestore className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
                <span>导出进度备份</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 全局 Toast */}
      {toast && (
        <div className="no-print fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-50 lg:bottom-6">
          <div
            className={`max-w-md rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-lg ${
              toast.tone === 'error'
                ? 'bg-rose-600'
                : toast.tone === 'success'
                  ? 'bg-emerald-600'
                  : 'bg-slate-900 dark:bg-slate-800 dark:ring-1 dark:ring-white/10'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

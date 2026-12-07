import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  CalendarDays,
  Cloud,
  FolderOpen,
  Layers,
  Loader2,
  Package,
  PenTool,
  Target,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { PwaInstallGuideBanner } from '@/components/layout/PwaInstallGuideBanner';
import { syncWithWebDav } from '@/services/webdav-sync';
import { loadAppSettings } from '@/storage';
import { useAppStore, type NavView } from '@/stores/useAppStore';
import type { InstalledCourseRecord } from '@/types';

const NAV_ITEMS: Array<{
  id: NavView;
  matchViews?: NavView[];
  label: string;
  shortLabel: string;
  icon: typeof CalendarDays;
}> = [
  { id: 'overview', label: '复习总览 & 排班', shortLabel: '总览', icon: CalendarDays },
  { id: 'daily', label: '每日练习 & 交卷', shortLabel: '练习', icon: PenTool },
  { id: 'bank', matchViews: ['bank', 'builder'], label: '分类题库 & 组卷', shortLabel: '题库', icon: BookOpen },
  { id: 'mistakes', label: '错题本 & 诊断', shortLabel: '错题', icon: Target },
  { id: 'materials', matchViews: ['materials', 'knowledge'], label: '资料 & 速查卡', shortLabel: '资料', icon: FolderOpen },
];

interface AppShellProps {
  courses: InstalledCourseRecord[];
  children: ReactNode;
}

export function AppShell({ courses, children }: AppShellProps) {
  const { activeView, activeCourseId, isOnline, toast, setActiveView, setActiveCourseId, showToast } =
    useAppStore();
  const [syncing, setSyncing] = useState(false);

  const settings = useLiveQuery(() => loadAppSettings(), [], null);
  const hasWebDav = Boolean(settings?.webdav_username && settings?.webdav_password);

  const handleQuickSync = async () => {
    if (!settings) return;
    if (!hasWebDav) {
      setActiveView('library');
      showToast('请先在「课程包 & 设置」填写坚果云 WebDAV 账号与应用密码');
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

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#F4F6F8]">
      {/* 顶部栏（极简减法 + 紧凑分段胶囊 + 修复 iPad 竖屏右侧按钮裁切） */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-2 bg-white/85 px-4 py-2.5 backdrop-blur-xl shadow-[0_1px_12px_rgba(15,23,42,0.04)] lg:px-6">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-600/20 sm:h-9 sm:w-9">
            <Layers className="h-4 w-4 sm:h-5 sm:w-5" />
          </div>
          <h1 className="hidden whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 sm:block sm:text-base">
            XJTU Exam Studio
          </h1>
        </div>

        {/* 右侧：学科分段胶囊 + 快捷云同步 + 课程包/设置入口 */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:gap-2">
          {courses.length > 0 && (
            <div className="flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-slate-100/90 p-1">
              {courses.map((c) => {
                const active = c.id === activeCourseId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveCourseId(c.id)}
                    className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition sm:px-3 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {c.short_name}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            disabled={syncing}
            onClick={handleQuickSync}
            title={hasWebDav ? '一键双向同步坚果云进度' : '配置坚果云 WebDAV 云同步'}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-slate-100/90 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200/80 disabled:opacity-50 sm:px-3"
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
            ) : (
              <Cloud className={`h-3.5 w-3.5 ${hasWebDav ? 'text-emerald-600' : 'text-slate-400'}`} />
            )}
            <span className="hidden md:inline">云同步</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('library')}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition ${
              activeView === 'library'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-900 text-white shadow-sm hover:bg-slate-800'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">课程包 &amp; 设置</span>
            <span className="sm:hidden">设置</span>
          </button>
        </div>
      </header>

      {/* 主体：PC/iPad 横屏侧边栏 + 主内容区 */}
      <div className="mx-auto flex w-full max-w-[1440px] flex-1">
        <aside className="no-print hidden w-60 shrink-0 flex-col justify-between bg-white/85 px-3 py-5 shadow-[1px_0_12px_rgba(15,23,42,0.03)] lg:flex">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.matchViews ? item.matchViews.includes(activeView) : activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'bg-blue-50 font-semibold text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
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
            <div className="rounded-2xl bg-[#F4F6F8] p-3.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  {isOnline ? (
                    <Wifi className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <WifiOff className="h-3.5 w-3.5 text-amber-600" />
                  )}
                  {isOnline ? '离线就绪 · 在线' : '纯离线模式运行'}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                {settings?.last_sync_at
                  ? `上次云同步：${settings.last_sync_at.slice(0, 16).replace('T', ' ')}`
                  : '题库与记录均存本机，断网可 0ms 刷题，连网可问 AI 与云同步。'}
              </p>
              <button
                type="button"
                disabled={syncing || !isOnline}
                onClick={handleQuickSync}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Cloud className="h-3 w-3 text-blue-600" />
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

      {/* 移动端 / iPad 竖屏：精简 5 项居中悬浮毛玻璃胶囊底部导航栏 */}
      <nav className="no-print fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex w-[min(calc(100vw-1.5rem),24rem)] -translate-x-1/2 items-center justify-around rounded-full bg-white/80 px-2 py-1.5 shadow-lg shadow-slate-900/10 ring-1 ring-slate-900/5 backdrop-blur-xl lg:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.matchViews ? item.matchViews.includes(activeView) : activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`flex flex-col items-center gap-0.5 rounded-full px-3.5 py-1 text-[10px] font-medium transition ${
                active ? 'bg-blue-600/10 font-semibold text-blue-700' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* 全局 Toast */}
      {toast && (
        <div className="no-print fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-50 lg:bottom-6">
          <div
            className={`max-w-md rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-lg ${
              toast.tone === 'error'
                ? 'bg-rose-600'
                : toast.tone === 'success'
                  ? 'bg-emerald-600'
                  : 'bg-slate-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

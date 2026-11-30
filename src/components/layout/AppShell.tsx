import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  CalendarDays,
  Cloud,
  FolderOpen,
  Layers,
  Lightbulb,
  Loader2,
  Package,
  PenTool,
  SlidersHorizontal,
  Target,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { syncWithWebDav } from '@/services/webdav-sync';
import { loadAppSettings } from '@/storage';
import { useAppStore, type NavView } from '@/stores/useAppStore';
import type { InstalledCourseRecord } from '@/types';

const NAV_ITEMS: Array<{
  id: NavView;
  label: string;
  shortLabel: string;
  icon: typeof CalendarDays;
}> = [
  { id: 'overview', label: '复习总览 & 排班', shortLabel: '总览', icon: CalendarDays },
  { id: 'daily', label: '每日练习 & 交卷', shortLabel: '练习', icon: PenTool },
  { id: 'bank', label: '分类真题库', shortLabel: '题库', icon: BookOpen },
  { id: 'builder', label: '自由组卷 & 模考', shortLabel: '组卷', icon: SlidersHorizontal },
  { id: 'mistakes', label: '错题本 & 诊断', shortLabel: '错题', icon: Target },
  { id: 'knowledge', label: '速查卡 & AI笔记', shortLabel: '知识', icon: Lightbulb },
  { id: 'materials', label: '双学辅资料库', shortLabel: '资料', icon: FolderOpen },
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
    <div className="flex min-h-screen flex-col bg-slate-50">
      {/* 顶部栏 */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-4 py-3 backdrop-blur-md lg:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                XJTU Exam Studio
              </h1>
              <span className="hidden rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 sm:inline-block">
                v1.0.1
              </span>
            </div>
            <p className="hidden text-xs text-slate-500 sm:block">
              离线优先 · 课程包分离 · AI 划词批改 · 多端 WebDAV 同步
            </p>
          </div>
        </div>

        {/* 右侧：学科切换 + 快捷云同步 + 课程包/设置入口 */}
        <div className="flex items-center gap-2 overflow-x-auto">
          {courses.length > 0 && (
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              {courses.map((c) => {
                const active = c.id === activeCourseId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveCourseId(c.id)}
                    className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-blue-700 shadow-xs'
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
            className="hidden items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 sm:inline-flex"
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
            ) : (
              <Cloud className={`h-3.5 w-3.5 ${hasWebDav ? 'text-emerald-600' : 'text-slate-400'}`} />
            )}
            <span>云同步</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('library')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              activeView === 'library'
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            <span>课程包 &amp; 设置</span>
          </button>
        </div>
      </header>

      {/* 主体：PC/iPad 横屏侧边栏 + 主内容区 */}
      <div className="mx-auto flex w-full max-w-[1440px] flex-1">
        <aside className="no-print hidden w-60 shrink-0 flex-col justify-between border-r border-slate-200/80 bg-white px-3 py-4 lg:flex">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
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
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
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
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                {settings?.last_sync_at
                  ? `上次云同步：${settings.last_sync_at.slice(0, 16).replace('T', ' ')}`
                  : '题库与记录均存本机，断网可 0ms 刷题，连网可问 AI 与云同步。'}
              </p>
              <button
                type="button"
                disabled={syncing || !isOnline}
                onClick={handleQuickSync}
                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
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

        <main className="flex-1 px-4 py-5 pb-24 lg:px-8 lg:py-6 lg:pb-10">{children}</main>
      </div>

      {/* 移动端 / iPad 竖屏底部导航栏（适配底部安全区） */}
      <nav className="no-print fixed right-0 bottom-0 left-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white/95 px-1 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] font-medium transition ${
                active ? 'text-blue-700' : 'text-slate-500'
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
        <div className="no-print fixed right-4 bottom-20 z-50 lg:bottom-6">
          <div
            className={`max-w-md rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-lg ${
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

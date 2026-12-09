import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  History,
  Info,
  Loader2,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';
import {
  getPwaInstallSnapshot,
  openPwaInstallSheet,
  subscribePwaInstallState,
  triggerNativePwaInstall,
} from '@/core/pwa-install';
import {
  APP_VERSION,
  checkForAppUpdates,
  compareAppVersions,
  FALLBACK_CHANGELOG,
  fetchVersionManifest,
  normalizeVersion,
  PROJECT_HOMEPAGE_URL,
  type ChangelogEntry,
} from '@/services/app-updater';
import { detectPlatform, getPlatformRuntimeLabel } from '@/storage/platform';
import { loadAppSettings, saveAppSettings } from '@/storage/repositories/settings.repo';
import type { UpdateChannel } from '@/types';

const UPDATE_CHANNEL_OPTIONS: Array<{ value: UpdateChannel; label: string }> = [
  { value: 'auto', label: '自动优选' },
  { value: 'ghproxy', label: '镜像加速' },
  { value: 'github', label: 'GitHub 直连' },
];

const UPDATE_CHANNEL_DESCRIPTIONS: Record<UpdateChannel, string> = {
  auto: '优先使用加速镜像，失败自动回退 GitHub 官方直链',
  ghproxy: '优先通过公开镜像加速下载安装包（适合国内网络）',
  github: '直接连接 GitHub Releases 官方下载通道',
};

interface AboutUpdateCardProps {
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  collapsible?: boolean;
  defaultExpanded?: boolean;
}

function getRuntimeBadge(platform: ReturnType<typeof detectPlatform>): string {
  return getPlatformRuntimeLabel(platform);
}

/**
 * 「岱宗盒子风格」关于与更新分组卡片：
 * 展示当前版本、运行形态、历史更新日志弹窗、项目主页、桌面安装入口与手动检查更新。
 */
export function AboutUpdateCard({
  showToast,
  collapsible = false,
  defaultExpanded = true,
}: AboutUpdateCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [platform, setPlatform] = useState(() => detectPlatform());
  const [installSnap, setInstallSnap] = useState(() => getPwaInstallSnapshot());
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [changelogLoading, setChangelogLoading] = useState(false);
  const [changelogList, setChangelogList] = useState<ChangelogEntry[]>(FALLBACK_CHANGELOG);
  const [updateChannel, setUpdateChannel] = useState<UpdateChannel>('auto');

  useEffect(() => {
    setPlatform(detectPlatform());
    void loadAppSettings().then((s) => setUpdateChannel(s.update_channel));
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void fetchVersionManifest()
        .then((manifest) => {
          if (manifest && compareAppVersions(manifest.latest_version, APP_VERSION) > 0) {
            setAvailableVersion(normalizeVersion(manifest.latest_version));
          }
        })
        .catch(() => undefined);
    }
    const unsubInstall = subscribePwaInstallState(setInstallSnap);

    if (typeof window === 'undefined' || !window.matchMedia) {
      return unsubInstall;
    }
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = () => setPlatform(detectPlatform());
    mq.addEventListener?.('change', onChange);
    return () => {
      unsubInstall();
      mq.removeEventListener?.('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (!changelogOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChangelogOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changelogOpen]);

  const handleOpenChangelog = async () => {
    setChangelogOpen(true);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    setChangelogLoading(true);
    try {
      const manifest = await fetchVersionManifest();
      if (manifest?.changelog?.length) {
        setChangelogList(manifest.changelog);
      }
    } finally {
      setChangelogLoading(false);
    }
  };

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      const result = await checkForAppUpdates({ openModalIfAvailable: true, forceOpen: true });
      if (result.hasUpdate) {
        return;
      }
      if (result.offlineOrFailed) {
        showToast('当前处于离线状态或暂无法连接更新服务器', 'info');
        return;
      }
      showToast(`当前已是最新版本 v${normalizeVersion(APP_VERSION)}`, 'success');
    } finally {
      setChecking(false);
    }
  };

  const handleInstallToDesktop = async () => {
    if (installSnap.canPromptNatively) {
      setInstalling(true);
      try {
        const outcome = await triggerNativePwaInstall();
        if (outcome === 'accepted') {
          showToast('已添加到桌面！可从桌面图标独立离线启动', 'success');
          return;
        }
        if (outcome === 'dismissed') {
          showToast('已取消桌面安装', 'info');
          return;
        }
      } finally {
        setInstalling(false);
      }
    }
    openPwaInstallSheet('manual');
  };

  const handleSelectChannel = async (channel: UpdateChannel) => {
    setUpdateChannel(channel);
    await saveAppSettings({ update_channel: channel });
    const label = UPDATE_CHANNEL_OPTIONS.find((item) => item.value === channel)?.label ?? channel;
    showToast(`已切换更新渠道：${label}`, 'success');
  };

  const showInstallRow = !platform.isStandalonePWA && !platform.isTauri && !installSnap.isInstalled;

  return (
    <>
      <section className="rounded-3xl bg-white shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="flex w-full items-center justify-between gap-3 rounded-3xl px-5 py-4 text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40 sm:px-6"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Info className="h-4 w-4 shrink-0" style={{ color: 'var(--course-accent-fg)' }} />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">关于与更新</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                v{normalizeVersion(APP_VERSION)}
              </span>
              {availableVersion && (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  发现新版 v{availableVersion}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300 sm:inline-block">
                {getRuntimeBadge(platform)}
              </span>
              {expanded ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </div>
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 px-6 pt-6 pb-4">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">关于与更新</h3>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {getRuntimeBadge(platform)}
            </span>
          </div>
        )}

        {(!collapsible || expanded) && (
          <div className={collapsible ? 'border-t border-slate-100 px-5 pt-4 pb-5 dark:border-slate-800 sm:px-6 sm:pb-6' : 'px-6 pb-6'}>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/35">
          {/* 版本号 */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">当前版本</span>
            <div className="flex items-center gap-2">
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold"
                style={{
                  backgroundColor: 'var(--course-accent-soft)',
                  color: 'var(--course-accent-fg)',
                }}
              >
                v{normalizeVersion(APP_VERSION)}
              </span>
            </div>
          </div>

          {/* 更新日志 */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">更新日志</span>
            <button
              type="button"
              onClick={() => void handleOpenChangelog()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <History className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
              查看历史改动
            </button>
          </div>

          {/* 项目主页 */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">项目主页</span>
            <a
              href={PROJECT_HOMEPAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold hover:underline"
              style={{ color: 'var(--course-accent-fg)' }}
            >
              <span>GitHub 开源仓库</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          {/* 安装到桌面（仅非独立 PWA 且非 Tauri） */}
          {showInstallRow && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
              <div>
                <div className="font-medium text-slate-700 dark:text-slate-200">安装到桌面</div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  断网 0ms 秒开 · 独立离线存储防清理
                </div>
              </div>
              <button
                type="button"
                disabled={installing}
                onClick={() => void handleInstallToDesktop()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {installSnap.canPromptNatively ? (
                  <Download className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
                ) : (
                  <Smartphone className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
                )}
                <span>{installSnap.canPromptNatively ? '一键安装到桌面' : '查看安装指引'}</span>
              </button>
            </div>
          )}

          {/* 更新渠道 */}
          <div className="flex flex-col gap-2.5 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-200">更新渠道</div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {UPDATE_CHANNEL_DESCRIPTIONS[updateChannel]}
              </div>
            </div>
            <div className="inline-flex w-fit shrink-0 items-center rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
              {UPDATE_CHANNEL_OPTIONS.map((opt) => {
                const active = updateChannel === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => void handleSelectChannel(opt.value)}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--course-accent)',
                            color: 'var(--course-accent-contrast)',
                          }
                        : undefined
                    }
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 立即检查更新 */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-200">检查软件更新</div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {platform.isTauri
                  ? '从云端核对最新版本清单并前往下载新版安装包'
                  : '自动核对最新版本清单与 Service Worker 缓存'}
              </div>
            </div>
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheckUpdate()}
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-2xs transition hover:opacity-90 active:scale-95 disabled:opacity-60"
            >
              {checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{checking ? '检查中...' : '立即检查更新'}</span>
            </button>
          </div>
            </div>
          </div>
        )}
      </section>

      {/* 历史更新日志弹窗 */}
      {changelogOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setChangelogOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="changelog-modal-title"
            className="flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
                <h3
                  id="changelog-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  西域刷题 · 历史更新日志
                </h3>
                {changelogLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </div>
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                aria-label="关闭更新日志"
                className="rounded-xl p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {changelogList.map((entry, idx) => {
                const isCurrent =
                  normalizeVersion(entry.version) === normalizeVersion(APP_VERSION);
                return (
                  <div
                    key={`${entry.version}-${idx}`}
                    className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold"
                          style={{
                            backgroundColor: isCurrent
                              ? 'var(--course-accent)'
                              : 'var(--course-accent-soft)',
                            color: isCurrent
                              ? 'var(--course-accent-contrast)'
                              : 'var(--course-accent-fg)',
                          }}
                        >
                          v{normalizeVersion(entry.version)}
                        </span>
                        {isCurrent && (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            当前版本
                          </span>
                        )}
                      </div>
                      {entry.date && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {entry.date}
                        </span>
                      )}
                    </div>

                    <h4 className="mt-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                      {entry.title}
                    </h4>

                    <ul className="mt-2 space-y-1.5">
                      {entry.highlights.map((hl, hIdx) => (
                        <li
                          key={hIdx}
                          className="flex items-start gap-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300"
                        >
                          <CheckCircle2
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--course-accent-fg)' }}
                          />
                          <span>{hl}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

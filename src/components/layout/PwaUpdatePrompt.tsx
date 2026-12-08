import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  APP_VERSION,
  compareAppVersions,
  fetchVersionManifest,
  findChangelogForVersion,
  getAndroidUpdaterBridge,
  getIgnoredUpdateVersion,
  LATEST_APK_DIRECT_URL,
  normalizeVersion,
  PROJECT_HOMEPAGE_URL,
  registerSwUpdateController,
  resolveApkDownloadUrls,
  setIgnoredUpdateVersion,
  shouldPromptUpdate,
  type AndroidUpdaterEvent,
  type VersionManifest,
} from '@/services/app-updater';
import { detectPlatform } from '@/storage/platform';
import { loadAppSettings, saveAppSettings } from '@/storage/repositories/settings.repo';
import type { UpdateChannel } from '@/types';

const CHANNEL_LABELS: Record<UpdateChannel, string> = {
  auto: '自动优选',
  ghproxy: '镜像加速',
  github: 'GitHub 直连',
};

function formatBytesToMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getNextUpdateChannel(current: UpdateChannel): UpdateChannel {
  if (current === 'auto') return 'ghproxy';
  if (current === 'ghproxy') return 'github';
  return 'auto';
}

/**
 * 「岱宗盒子风格」全端更新公告弹窗（兼顾 iOS PWA / 安卓 PWA / 鸿蒙 / 桌面端）：
 * - 自动检测 SW `needRefresh` 或 `version.json` 新版本，未忽略时居中弹出更新公告卡；
 * - 断网时静默失败不报错，绝不阻塞本地离线刷题；
 * - 支持由「设置 → 关于与更新」主动触发检查并强制弹窗。
 */
export function PwaUpdatePrompt() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const [manifest, setManifest] = useState<VersionManifest | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [updateChannel, setUpdateChannel] = useState<UpdateChannel>('auto');
  const [apkState, setApkState] = useState<AndroidUpdaterEvent>({
    stage: 'idle',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: -1,
    fileName: '',
  });
  const dismissedSessionRef = useRef(false);
  const startupCheckedRef = useRef(false);
  const candidateUrlsRef = useRef<string[]>([]);
  const candidateIndexRef = useRef(0);
  const activeFileNameRef = useRef('xjtu-exam-studio-android-arm64.apk');

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration ?? null;
    },
  });

  // 当 Service Worker 主动触发 needRefresh 时（且本次未手动稍后再说），拉取一次清单并弹出
  useEffect(() => {
    if (!needRefresh || dismissedSessionRef.current) return;
    let cancelled = false;
    void fetchVersionManifest().then((fetched) => {
      if (cancelled) return;
      if (fetched) setManifest(fetched);
      const targetVer = fetched?.latest_version ?? APP_VERSION;
      const ignored = getIgnoredUpdateVersion();
      if (ignored && compareAppVersions(targetVer, ignored) === 0 && !fetched) {
        return;
      }
      setModalOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [needRefresh]);

  // 启动后延迟 2.5s 静默检查一次远端 version.json（仅在线时）
  useEffect(() => {
    if (startupCheckedRef.current) return;
    startupCheckedRef.current = true;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const timer = setTimeout(() => {
      void fetchVersionManifest().then((fetched) => {
        if (!fetched) return;
        setManifest(fetched);
        if (
          !dismissedSessionRef.current &&
          shouldPromptUpdate(fetched.latest_version, APP_VERSION, getIgnoredUpdateVersion())
        ) {
          void registrationRef.current?.update().catch(() => {});
          setModalOpen(true);
        }
      });
    }, 2500);

    return () => clearTimeout(timer);
  }, []);

  const checkSwUpdate = useCallback(async (): Promise<boolean> => {
    const reg = registrationRef.current;
    if (reg) {
      try {
        await reg.update();
        if (reg.waiting) {
          setNeedRefresh(true);
          return true;
        }
      } catch {
        // 离线或 SW 不可达时静默忽略
      }
    }
    return needRefresh;
  }, [needRefresh, setNeedRefresh]);

  const openModal = useCallback((nextManifest?: VersionManifest | null, force?: boolean) => {
    if (nextManifest) setManifest(nextManifest);
    if (force) {
      dismissedSessionRef.current = false;
    }
    setModalOpen(true);
  }, []);

  useEffect(() => {
    registerSwUpdateController({ checkSwUpdate, openModal });
    return () => registerSwUpdateController(null);
  }, [checkSwUpdate, openModal]);

  useEffect(() => {
    if (!modalOpen) return;
    void loadAppSettings().then((s) => setUpdateChannel(s.update_channel));

    const win = window as unknown as {
      __XJTU_ANDROID_UPDATER_EVENT__?: (event: AndroidUpdaterEvent) => void;
    };
    win.__XJTU_ANDROID_UPDATER_EVENT__ = (event: AndroidUpdaterEvent) => {
      if (!event || typeof event !== 'object') return;
      if (event.stage === 'error') {
        const nextIdx = candidateIndexRef.current + 1;
        if (nextIdx < candidateUrlsRef.current.length) {
          candidateIndexRef.current = nextIdx;
          const nextUrl = candidateUrlsRef.current[nextIdx];
          const bridge = getAndroidUpdaterBridge();
          if (bridge && nextUrl) {
            bridge.downloadAndInstall(nextUrl, activeFileNameRef.current);
            return;
          }
        }
      }
      setApkState(event);
    };

    return () => {
      delete win.__XJTU_ANDROID_UPDATER_EVENT__;
    };
  }, [modalOpen]);

  useEffect(() => {
    if (!modalOpen) return;
    const isBusy = applying || apkState.stage === 'downloading';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        dismissedSessionRef.current = true;
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, applying, apkState.stage]);

  if (!modalOpen) return null;

  const platform = detectPlatform();
  const androidBridge = getAndroidUpdaterBridge();
  const isMobileApk = platform.isTauri && (platform.isAndroid || platform.isHarmonyOS);
  const canInAppApkUpdate = isMobileApk && Boolean(androidBridge);
  const isDownloadingApk = apkState.stage === 'downloading';
  const isBusy = applying || isDownloadingApk;
  const targetVersion = normalizeVersion(manifest?.latest_version || APP_VERSION);
  const currentVersion = normalizeVersion(APP_VERSION);
  const hasNewerVersionNumber = compareAppVersions(targetVersion, currentVersion) > 0;
  const entry = findChangelogForVersion(manifest, targetVersion);
  const releasedAt = manifest?.released_at || entry?.date || '';
  const highlights = entry?.highlights?.length
    ? entry.highlights
    : ['优化离线刷题体验与静态资源缓存，建议立即更新以获取最新功能。'];

  const startApkDownload = (channelOverride?: UpdateChannel) => {
    const bridge = getAndroidUpdaterBridge();
    if (!bridge) return;
    const urls = resolveApkDownloadUrls(manifest, channelOverride ?? updateChannel);
    const fileName = `xjtu-exam-studio-v${targetVersion}-android-arm64.apk`;
    candidateUrlsRef.current = urls;
    candidateIndexRef.current = 0;
    activeFileNameRef.current = fileName;
    setApkState({
      stage: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: -1,
      fileName,
    });
    bridge.downloadAndInstall(urls[0] || LATEST_APK_DIRECT_URL, fileName);
  };

  const handleCancelApkDownload = () => {
    getAndroidUpdaterBridge()?.cancelDownload();
    setApkState((prev) => ({
      ...prev,
      stage: 'cancelled',
      percent: 0,
    }));
  };

  const handleSwitchChannelAndRetry = async () => {
    const nextChannel = getNextUpdateChannel(updateChannel);
    setUpdateChannel(nextChannel);
    await saveAppSettings({ update_channel: nextChannel });
    startApkDownload(nextChannel);
  };

  const handleBrowserFallbackDownload = () => {
    const urls = resolveApkDownloadUrls(manifest, updateChannel);
    window.open(urls[0] || LATEST_APK_DIRECT_URL, '_blank', 'noopener,noreferrer');
  };

  const handleLater = () => {
    if (isDownloadingApk) return;
    dismissedSessionRef.current = true;
    setNeedRefresh(false);
    setModalOpen(false);
  };

  const handleIgnoreVersion = () => {
    if (isDownloadingApk) return;
    setIgnoredUpdateVersion(targetVersion);
    dismissedSessionRef.current = true;
    setNeedRefresh(false);
    setModalOpen(false);
  };

  const handleApplyUpdate = async () => {
    if (canInAppApkUpdate && androidBridge) {
      if (apkState.stage === 'need_install_permission') {
        const installed = androidBridge.installCachedApk(
          apkState.fileName || activeFileNameRef.current,
        );
        if (!installed) {
          startApkDownload();
        }
        return;
      }
      startApkDownload();
      return;
    }

    if (platform.isTauri) {
      const urls = resolveApkDownloadUrls(manifest, updateChannel);
      const targetUrl = isMobileApk
        ? urls[0] || LATEST_APK_DIRECT_URL
        : manifest?.release_notes_url?.trim() ||
          urls[0] ||
          `${PROJECT_HOMEPAGE_URL}/releases/latest`;
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      setModalOpen(false);
      return;
    }

    setApplying(true);
    try {
      if (needRefresh || registrationRef.current?.waiting) {
        await updateServiceWorker(true);
        return;
      }
      if (registrationRef.current) {
        await registrationRef.current.update().catch(() => {});
        if (registrationRef.current.waiting) {
          await updateServiceWorker(true);
          return;
        }
      }
      window.location.reload();
    } catch {
      window.location.reload();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          handleLater();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
        className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 顶部版本徽章与标题 */}
        <div className="relative border-b border-slate-100 bg-gradient-to-br from-slate-50 to-white px-5 py-4 dark:border-slate-800 dark:from-slate-900 dark:to-slate-900">
          <button
            type="button"
            onClick={handleLater}
            disabled={isBusy}
            aria-label="关闭更新公告"
            className="absolute top-3.5 right-3.5 rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex flex-wrap items-center gap-2 pr-8">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{
                backgroundColor: 'var(--course-accent-soft)',
                color: 'var(--course-accent-fg)',
              }}
            >
              <Sparkles className="h-3 w-3" />
              {hasNewerVersionNumber
                ? `v${currentVersion} → v${targetVersion}`
                : `新版本 v${targetVersion}`}
            </span>
            {releasedAt && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                发布于 {releasedAt}
              </span>
            )}
          </div>

          <h2
            id="update-modal-title"
            className="mt-2 text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100"
          >
            发现新版本 · {entry?.title || '更新公告'}
          </h2>
        </div>

        {/* 更新内容清单 */}
        <div className="max-h-[52dvh] space-y-3.5 overflow-y-auto px-5 py-4">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
              本次新增功能与修复优化：
            </div>
            <ul className="space-y-2">
              {highlights.map((item, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300"
                >
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--course-accent-fg)' }}
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/80 px-3 py-2.5 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>更新 100% 保留本机题库、刷题记录与笔记</span>
          </div>

          {/* Android 应用内下载进度与状态提示 */}
          {canInAppApkUpdate && apkState.stage === 'downloading' && (
            <div className="space-y-2 rounded-2xl border border-slate-200/90 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span>正在下载新版安装包（{CHANNEL_LABELS[updateChannel]}）</span>
                <span className="font-mono">{apkState.percent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${Math.max(4, Math.min(100, apkState.percent))}%`,
                    backgroundColor: 'var(--course-accent)',
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {formatBytesToMb(apkState.downloadedBytes)}
                  {apkState.totalBytes > 0 ? ` / ${formatBytesToMb(apkState.totalBytes)}` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleCancelApkDownload}
                  className="font-semibold text-rose-600 hover:underline dark:text-rose-400"
                >
                  取消下载
                </button>
              </div>
            </div>
          )}

          {canInAppApkUpdate && apkState.stage === 'need_install_permission' && (
            <div className="space-y-1 rounded-2xl border border-amber-200 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="font-semibold">需要开启应用内安装权限</div>
              <p className="text-[11px] leading-relaxed">
                请在系统设置开启「允许来自此来源的应用」，返回后点击「立即安装」（已下载完毕，无需重新下载）。
              </p>
            </div>
          )}

          {canInAppApkUpdate && apkState.stage === 'installing' && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/90 px-3 py-2.5 text-xs font-medium text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
              已拉起系统安装器，请按系统提示完成覆盖安装。
            </div>
          )}

          {canInAppApkUpdate && apkState.stage === 'error' && (
            <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              <div className="flex items-start gap-1.5 font-semibold">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>下载失败：{apkState.error || '网络异常或连接超时'}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSwitchChannelAndRetry()}
                  className="rounded-xl border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-900/60"
                >
                  切换更新渠道重试
                </button>
                <button
                  type="button"
                  onClick={handleBrowserFallbackDownload}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  改用浏览器下载
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 底部操作按钮 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/75 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleIgnoreVersion}
              className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              忽略此版本
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleLater}
              className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              稍后再说
            </button>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleApplyUpdate()}
            style={{
              backgroundColor: 'var(--course-accent)',
              color: 'var(--course-accent-contrast)',
            }}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 active:scale-95 disabled:opacity-60"
          >
            {canInAppApkUpdate ? (
              <>
                <Download className="h-3.5 w-3.5" />
                <span>
                  {isDownloadingApk
                    ? `下载中 ${apkState.percent}%`
                    : apkState.stage === 'need_install_permission'
                      ? '立即安装'
                      : '立即下载更新'}
                </span>
              </>
            ) : platform.isTauri ? (
              <>
                <ExternalLink className="h-3.5 w-3.5" />
                <span>前往下载新版</span>
              </>
            ) : (
              <>
                <RefreshCw className={`h-3.5 w-3.5 ${applying ? 'animate-spin' : ''}`} />
                <span>{applying ? '正在热更...' : '立即更新'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

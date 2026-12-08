import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  APP_VERSION,
  compareAppVersions,
  fetchVersionManifest,
  findChangelogForVersion,
  getIgnoredUpdateVersion,
  normalizeVersion,
  PROJECT_HOMEPAGE_URL,
  registerSwUpdateController,
  setIgnoredUpdateVersion,
  shouldPromptUpdate,
  type VersionManifest,
} from '@/services/app-updater';
import { detectPlatform } from '@/storage/platform';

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
  const dismissedSessionRef = useRef(false);
  const startupCheckedRef = useRef(false);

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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        dismissedSessionRef.current = true;
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, applying]);

  if (!modalOpen) return null;

  const platform = detectPlatform();
  const targetVersion = normalizeVersion(manifest?.latest_version || APP_VERSION);
  const currentVersion = normalizeVersion(APP_VERSION);
  const hasNewerVersionNumber = compareAppVersions(targetVersion, currentVersion) > 0;
  const entry = findChangelogForVersion(manifest, targetVersion);
  const releasedAt = manifest?.released_at || entry?.date || '';
  const highlights = entry?.highlights?.length
    ? entry.highlights
    : ['优化离线刷题体验与静态资源缓存，建议立即更新以获取最新功能。'];

  const handleLater = () => {
    dismissedSessionRef.current = true;
    setNeedRefresh(false);
    setModalOpen(false);
  };

  const handleIgnoreVersion = () => {
    setIgnoredUpdateVersion(targetVersion);
    dismissedSessionRef.current = true;
    setNeedRefresh(false);
    setModalOpen(false);
  };

  const handleApplyUpdate = async () => {
    if (platform.isTauri) {
      const isMobileApk = platform.isAndroid || platform.isHarmonyOS;
      const targetUrl = isMobileApk
        ? manifest?.apk_download_url?.trim() ||
          manifest?.release_notes_url?.trim() ||
          `${PROJECT_HOMEPAGE_URL}/releases/latest`
        : manifest?.release_notes_url?.trim() ||
          manifest?.apk_download_url?.trim() ||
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
        if (e.target === e.currentTarget && !applying) {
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
            disabled={applying}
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
        </div>

        {/* 底部操作按钮 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/75 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={applying}
              onClick={handleIgnoreVersion}
              className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              忽略此版本
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={handleLater}
              className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              稍后再说
            </button>
          </div>

          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApplyUpdate()}
            style={{
              backgroundColor: 'var(--course-accent)',
              color: 'var(--course-accent-contrast)',
            }}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 active:scale-95 disabled:opacity-60"
          >
            {platform.isTauri ? (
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

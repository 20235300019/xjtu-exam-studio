import { useEffect, useState } from 'react';
import { Download, PlusSquare, Share, ShieldCheck, Smartphone, Sparkles, X, Zap } from 'lucide-react';
import {
  getPwaInstallSnapshot,
  markInstallPromptDismissed,
  shouldShowSmartInstallPrompt,
  subscribeOpenPwaInstallSheet,
  subscribePwaInstallState,
  triggerNativePwaInstall,
  type InstallSheetReason,
} from '@/core/pwa-install';
import { detectPlatform } from '@/storage/platform';
import { useAppStore } from '@/stores/useAppStore';

const DISMISS_STORAGE_KEY = 'xjtu_pwa_install_guide_dismissed_v2';
const AUTO_PROMPT_DELAY_MS = 15_000;

function shouldShowInstallGuide(): boolean {
  if (typeof window === 'undefined') return false;
  const platform = detectPlatform();
  if (platform.isTauri || platform.isStandalonePWA) return false;
  if (!platform.isIOS && !platform.isHarmonyOS) return false;
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

/**
 * iOS / iPadOS 与高版本鸿蒙（HarmonyOS NEXT）首次浏览器访问顶部引导条：
 * 提示用户先「添加到主屏幕」以独立 PWA 启动后再导入课程包与资料，避免与 Safari 标签页存储沙盒隔离。
 */
export function PwaInstallGuideBanner() {
  const [visible, setVisible] = useState(false);
  const [platform, setPlatform] = useState(() => detectPlatform());

  useEffect(() => {
    setPlatform(detectPlatform());
    setVisible(shouldShowInstallGuide());

    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = () => {
      setPlatform(detectPlatform());
      setVisible(shouldShowInstallGuide());
    };
    mq.addEventListener?.('change', onDisplayModeChange);
    return () => mq.removeEventListener?.('change', onDisplayModeChange);
  }, []);

  if (!visible) return null;

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // 忽略隐私模式下 localStorage 异常
    }
    setVisible(false);
  };

  const osLabel = platform.isHarmonyOS ? '鸿蒙 NEXT' : 'iPhone / iPad Safari';

  return (
    <div className="no-print mb-4 rounded-2xl border border-amber-200/90 bg-amber-50/95 px-4 py-3 text-xs text-amber-950 shadow-[0_2px_12px_rgba(245,158,11,0.08)] dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/70 dark:text-amber-300">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="font-bold text-amber-950 dark:text-amber-100">
              {osLabel} 首次使用建议：先「添加到主屏幕」再导入课程包与资料
            </div>
            <p className="leading-relaxed text-amber-900/90 dark:text-amber-200/85">
              浏览器普通标签页与主屏幕独立 PWA 的本地 IndexedDB 存储沙盒相互隔离，先安装到桌面并从桌面图标打开后再导入{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/70">
                .examhub
              </code>{' '}
              ，可避免切换后找不到资料，并获得持久离线存储保护（防 7 天自动清理）。
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-medium text-amber-900 dark:text-amber-200">
              <span className="inline-flex items-center gap-1 rounded-lg bg-white/85 px-2 py-1 ring-1 ring-amber-200/80 dark:bg-slate-900/80 dark:ring-amber-800/70">
                <Share className="h-3 w-3 text-amber-700 dark:text-amber-300" />
                {platform.isHarmonyOS
                  ? '1. 点浏览器菜单 → 添加到桌面'
                  : '1. 点右上角/底栏「共享」图标 →「添加到主屏幕」'}
              </span>
              <span className="inline-flex items-center rounded-lg bg-white/85 px-2 py-1 ring-1 ring-amber-200/80 dark:bg-slate-900/80 dark:ring-amber-800/70">
                2. 从主屏幕图标打开后再导入课程包与备份
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="关闭添加到主屏幕提示"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-200 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-white dark:border-amber-800 dark:bg-slate-900/80 dark:text-amber-200 dark:hover:bg-slate-900"
        >
          <X className="h-3 w-3" />
          <span className="hidden sm:inline">我已了解，暂不提醒</span>
        </button>
      </div>
    </div>
  );
}

/**
 * 全端智能「保存到桌面」底部浮卡：
 * - 仅在普通浏览器标签页模式（非独立 PWA、非 Tauri）且 7 天内未点「暂不提醒」时生效；
 * - 浏览约 15 秒后或安装完第一门课程后自动温和滑出；
 * - 捕获到原生 beforeinstallprompt 时显示「一键安装到桌面」，iOS/鸿蒙显示 2 步极简指引。
 */
export function PwaInstallSheet() {
  const { showToast } = useAppStore();
  const [platform, setPlatform] = useState(() => detectPlatform());
  const [installSnap, setInstallSnap] = useState(() => getPwaInstallSnapshot());
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<InstallSheetReason>('auto');
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const currentPlatform = detectPlatform();
    setPlatform(currentPlatform);

    const unsubState = subscribePwaInstallState((snap) => {
      setInstallSnap(snap);
      if (snap.isInstalled) {
        setOpen(false);
      }
    });

    const unsubOpen = subscribeOpenPwaInstallSheet((nextReason) => {
      const p = detectPlatform();
      setPlatform(p);
      if (p.isStandalonePWA || p.isTauri) return;
      if (nextReason !== 'manual' && !shouldShowSmartInstallPrompt(p)) return;
      setReason(nextReason);
      setOpen(true);
    });

    let autoTimer: ReturnType<typeof setTimeout> | null = null;
    if (shouldShowSmartInstallPrompt(currentPlatform)) {
      autoTimer = setTimeout(() => {
        const p = detectPlatform();
        if (!shouldShowSmartInstallPrompt(p) || getPwaInstallSnapshot().isInstalled) return;
        setReason('auto');
        setOpen(true);
      }, AUTO_PROMPT_DELAY_MS);
    }

    const mq =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const onDisplayModeChange = () => {
      const p = detectPlatform();
      setPlatform(p);
      if (p.isStandalonePWA) setOpen(false);
    };
    mq?.addEventListener?.('change', onDisplayModeChange);

    return () => {
      if (autoTimer) clearTimeout(autoTimer);
      unsubState();
      unsubOpen();
      mq?.removeEventListener?.('change', onDisplayModeChange);
    };
  }, []);

  if (!open || platform.isStandalonePWA || platform.isTauri || installSnap.isInstalled) {
    return null;
  }

  const handleDismissFor7Days = () => {
    markInstallPromptDismissed();
    setOpen(false);
  };

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      const outcome = await triggerNativePwaInstall();
      if (outcome === 'accepted') {
        showToast('已将 XJTU Exam Studio 保存到桌面！', 'success');
        setOpen(false);
      } else if (outcome === 'dismissed') {
        markInstallPromptDismissed();
        setOpen(false);
      } else {
        showToast('当前浏览器暂未触发原生安装，可按卡片指引添加到桌面', 'info');
      }
    } finally {
      setInstalling(false);
    }
  };

  const subtitle =
    reason === 'first_course'
      ? '课程包已就绪！建议顺手保存到桌面，从桌面启动可独立保存刷题进度防清理。'
      : '将应用保存到桌面，即可像原生 App 一样零延迟离线刷题。';

  return (
    <div
      role="dialog"
      aria-label="保存到桌面引导"
      className="no-print fixed right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 z-40 mx-auto max-w-md animate-[fadeInUp_0.25s_ease-out] rounded-3xl border border-slate-200/90 bg-white/95 p-4 shadow-2xl shadow-slate-900/15 backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/95 dark:shadow-black/40 lg:right-5 lg:bottom-5 lg:left-auto lg:w-[400px]"
    >
      <button
        type="button"
        onClick={handleDismissFor7Days}
        aria-label="关闭保存到桌面提示"
        className="absolute top-3 right-3 rounded-xl p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex items-start gap-3 pr-7">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--course-accent-soft)',
            color: 'var(--course-accent-fg)',
          }}
        >
          <Sparkles className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
            将 XJTU Exam Studio 保存到桌面
          </h3>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {subtitle}
          </p>
        </div>
      </div>

      {/* 核心收益标签 */}
      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
          <Zap className="h-3 w-3 text-amber-500" />
          断网 0ms 秒开
        </span>
        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
          <Smartphone className="h-3 w-3 text-blue-500" />
          无地址栏全屏体验
        </span>
        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
          <ShieldCheck className="h-3 w-3 text-emerald-500" />
          独立本地存储防清理
        </span>
      </div>

      {/* 原生一键安装 or 2 步极简指引 */}
      {installSnap.canPromptNatively ? (
        <div className="mt-3.5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleDismissFor7Days}
            className="rounded-xl px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            以后再说
          </button>
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleNativeInstall()}
            style={{
              backgroundColor: 'var(--course-accent)',
              color: 'var(--course-accent-contrast)',
            }}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 active:scale-95 disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{installing ? '正在唤起...' : '一键安装到桌面'}</span>
          </button>
        </div>
      ) : (
        <div className="mt-3.5 space-y-2.5">
          <div className="space-y-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                1
              </span>
              <span className="inline-flex items-center gap-1">
                {platform.isIOS ? (
                  <>
                    点击浏览器工具栏的 <Share className="inline h-3.5 w-3.5 text-blue-500" />{' '}
                    <strong>共享</strong> 按钮
                  </>
                ) : (
                  <>点击浏览器右上角/底栏「菜单」图标</>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                2
              </span>
              <span className="inline-flex items-center gap-1">
                选择 <PlusSquare className="inline h-3.5 w-3.5 text-emerald-500" />{' '}
                <strong>{platform.isIOS ? '添加到主屏幕' : '添加到桌面 / 安装应用'}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleDismissFor7Days}
              className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              以后再说（7 天内不再提醒）
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

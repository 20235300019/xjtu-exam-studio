import { useEffect, useState } from 'react';
import { Share, Smartphone, X } from 'lucide-react';
import { detectPlatform } from '@/storage/platform';

const DISMISS_STORAGE_KEY = 'xjtu_pwa_install_guide_dismissed_v2';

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
 * iOS / iPadOS 与高版本鸿蒙（HarmonyOS NEXT）首次浏览器访问引导条：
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
    <div className="no-print mb-4 rounded-2xl border border-amber-200/90 bg-amber-50/95 px-4 py-3 text-xs text-amber-950 shadow-[0_2px_12px_rgba(245,158,11,0.08)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="font-bold text-amber-950">
              {osLabel} 首次使用建议：先「添加到主屏幕」再导入课程包与资料
            </div>
            <p className="leading-relaxed text-amber-900/90">
              浏览器普通标签页与主屏幕独立 PWA 的本地 IndexedDB 存储沙盒相互隔离，先安装到桌面并从桌面图标打开后再导入{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">.examhub</code>{' '}
              ，可避免切换后找不到资料，并获得持久离线存储保护（防 7 天自动清理）。
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-medium text-amber-900">
              <span className="inline-flex items-center gap-1 rounded-lg bg-white/85 px-2 py-1 ring-1 ring-amber-200/80">
                <Share className="h-3 w-3 text-amber-700" />
                {platform.isHarmonyOS
                  ? '1. 点浏览器菜单 → 添加到桌面'
                  : '1. 点右上角/底栏「共享」图标 →「添加到主屏幕」'}
              </span>
              <span className="inline-flex items-center rounded-lg bg-white/85 px-2 py-1 ring-1 ring-amber-200/80">
                2. 从主屏幕图标打开后再导入课程包与备份
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="关闭添加到主屏幕提示"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-200 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-white"
        >
          <X className="h-3 w-3" />
          <span className="hidden sm:inline">我已了解，暂不提醒</span>
        </button>
      </div>
    </div>
  );
}

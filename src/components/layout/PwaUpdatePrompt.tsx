import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * PWA 增量更新提示条（registerType: 'prompt'）：
 * 仅在检测到新版本 Service Worker 就绪时于页面底部轻提示，避免刷题中途被强制刷新。
 */
export function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-slate-900/95 px-3.5 py-2 text-xs font-medium text-white shadow-lg shadow-slate-900/20 ring-1 ring-white/10 backdrop-blur-md lg:bottom-5"
    >
      <span className="text-slate-100">发现新版本 ·</span>
      <button
        type="button"
        onClick={() => {
          void updateServiceWorker(true);
        }}
        className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-2.5 py-0.5 text-xs font-semibold text-white transition hover:bg-blue-400 active:scale-95"
      >
        <RefreshCw className="h-3 w-3" />
        点击更新
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="暂不更新"
        className="ml-0.5 rounded-full p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

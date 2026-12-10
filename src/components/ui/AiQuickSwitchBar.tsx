import { AI_WEB_PRESETS, type ResolvedAiTarget } from '@/services/ai-launcher';
import { saveAppSettings } from '@/storage';

const QUICK_AI_ORDER = ['deepseek', 'doubao', 'kimi', 'gemini', 'chatgpt'] as const;

const ORDERED_AI_PRESETS = QUICK_AI_ORDER.map((id) =>
  AI_WEB_PRESETS.find((preset) => preset.id === id),
).filter((preset): preset is NonNullable<typeof preset> => Boolean(preset));

interface AiQuickSwitchBarProps {
  currentTarget: ResolvedAiTarget;
  className?: string;
}

/**
 * 1 秒快捷切换常用网页版 AI 助教的轻量胶囊条。
 * 点击立即写入设置，不阻断后续点击跳转 AI 的同步手势。
 */
export function AiQuickSwitchBar({ currentTarget, className = '' }: AiQuickSwitchBarProps) {
  return (
    <div className={`flex flex-wrap items-center gap-1.5 text-[11px] ${className}`}>
      <span className="shrink-0 font-medium text-slate-500 dark:text-slate-400">切换 AI：</span>
      <div className="flex flex-wrap items-center gap-1">
        {ORDERED_AI_PRESETS.map((preset) => {
          const active =
            currentTarget.mode === 'web' &&
            (currentTarget.label === preset.label || currentTarget.url === preset.url);
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                void saveAppSettings({
                  ai_launch_mode: 'web',
                  gemini_app_url: preset.url,
                  ai_target_label: preset.label,
                });
              }}
              className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                active
                  ? 'border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white/80 text-slate-600 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

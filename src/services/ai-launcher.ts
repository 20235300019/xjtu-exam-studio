import { DEFAULT_APP_SETTINGS, type AiLaunchMode, type AppSettings } from '@/types';

export interface AiWebPreset {
  id: string;
  label: string;
  url: string;
}

export interface AiNativePreset {
  id: string;
  label: string;
  uri: string;
  hint: string;
}

export interface ResolvedAiTarget {
  mode: AiLaunchMode;
  label: string;
  url: string;
  displayTarget: string;
  isExternalApp: boolean;
}

/** 常用网页版 AI 助教预设列表 */
export const AI_WEB_PRESETS: AiWebPreset[] = [
  { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { id: 'kimi', label: 'Kimi', url: 'https://kimi.moonshot.cn/' },
  { id: 'doubao', label: '豆包', url: 'https://www.doubao.com/chat/' },
];

/** 安卓 / 鸿蒙常见原生 App 唤起协议与 Intent URI 预设模板 */
export const AI_NATIVE_PRESETS: AiNativePreset[] = [
  {
    id: 'gemini_intent',
    label: 'Gemini (Android Intent)',
    uri: 'intent://gemini.google.com/app#Intent;scheme=https;package=com.google.android.apps.bard;end',
    hint: 'Android Chrome / Edge 唤起 Gemini App',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    uri: 'deepseek://',
    hint: '尝试通过 deepseek:// 唤起本机客户端',
  },
  {
    id: 'doubao',
    label: '豆包',
    uri: 'doubao://',
    hint: '尝试通过 doubao:// 唤起本机客户端',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    uri: 'kimi://',
    hint: '尝试通过 kimi:// 唤起本机客户端',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    uri: 'chatgpt://',
    hint: '尝试通过 chatgpt:// 唤起本机客户端',
  },
];

/** 根据跳转地址智能推断默认 AI 名称 */
export function inferAiLabelFromUrl(url: string): string {
  const lower = (url || '').trim().toLowerCase();
  if (!lower) return 'AI 助教';
  if (lower.startsWith('shortcuts://')) return '快捷指令';
  if (lower.includes('gemini') || lower.includes('google.android.apps.bard')) return 'Gemini';
  if (lower.includes('chatgpt') || lower.includes('openai')) return 'ChatGPT';
  if (lower.includes('deepseek')) return 'DeepSeek';
  if (lower.includes('kimi') || lower.includes('moonshot')) return 'Kimi';
  if (lower.includes('doubao')) return '豆包';
  return 'AI 助教';
}

/** 从 shortcuts://run-shortcut?name=... 提取快捷指令名称 */
export function parseShortcutNameFromUrl(url: string): string {
  const trimmed = (url || '').trim();
  if (!/^shortcuts:\/\//i.test(trimmed)) return '';
  const queryIdx = trimmed.indexOf('?');
  if (queryIdx === -1) return '';
  try {
    const params = new URLSearchParams(trimmed.slice(queryIdx + 1));
    return (params.get('name') || '').trim();
  } catch {
    return '';
  }
}

/** 根据快捷指令名称（或完整 shortcuts:// 链接）构造标准快捷指令跳转 URI */
export function buildShortcutUrl(shortcutNameOrUrl: string): string {
  const trimmed = (shortcutNameOrUrl || '').trim();
  if (!trimmed) return '';
  if (/^shortcuts:\/\//i.test(trimmed)) return trimmed;
  return `shortcuts://run-shortcut?name=${encodeURIComponent(trimmed)}`;
}

/** 兼容旧版仅存 gemini_app_url 的配置，无缝迁移至开放式三模式 AI 跳转配置 */
export function migrateLegacyAiSettings(
  raw: Record<string, unknown>,
): Pick<
  AppSettings,
  'gemini_app_url' | 'ai_launch_mode' | 'ai_target_label' | 'ai_shortcut_name' | 'ai_native_uri'
> {
  const rawLegacyUrl =
    typeof raw.gemini_app_url === 'string' && raw.gemini_app_url.trim()
      ? raw.gemini_app_url.trim()
      : DEFAULT_APP_SETTINGS.gemini_app_url;

  const hasExplicitMode =
    raw.ai_launch_mode === 'web' ||
    raw.ai_launch_mode === 'ios_shortcut' ||
    raw.ai_launch_mode === 'native_scheme';

  if (hasExplicitMode) {
    const mode = raw.ai_launch_mode as AiLaunchMode;
    const shortcutName =
      typeof raw.ai_shortcut_name === 'string' ? raw.ai_shortcut_name.trim() : '';
    const nativeUri = typeof raw.ai_native_uri === 'string' ? raw.ai_native_uri.trim() : '';
    const rawLabel = typeof raw.ai_target_label === 'string' ? raw.ai_target_label.trim() : '';
    const inferredLabel =
      mode === 'ios_shortcut'
        ? shortcutName || '快捷指令'
        : mode === 'native_scheme'
          ? inferAiLabelFromUrl(nativeUri || rawLegacyUrl)
          : inferAiLabelFromUrl(rawLegacyUrl);

    return {
      gemini_app_url: rawLegacyUrl,
      ai_launch_mode: mode,
      ai_target_label: rawLabel || inferredLabel,
      ai_shortcut_name: shortcutName,
      ai_native_uri: nativeUri,
    };
  }

  // 旧配置自动升级迁移
  if (/^shortcuts:\/\//i.test(rawLegacyUrl)) {
    const extractedName = parseShortcutNameFromUrl(rawLegacyUrl);
    return {
      gemini_app_url: DEFAULT_APP_SETTINGS.gemini_app_url,
      ai_launch_mode: 'ios_shortcut',
      ai_target_label:
        typeof raw.ai_target_label === 'string' && raw.ai_target_label.trim()
          ? raw.ai_target_label.trim()
          : '快捷指令',
      ai_shortcut_name: extractedName || rawLegacyUrl,
      ai_native_uri: '',
    };
  }

  if (!/^https?:\/\//i.test(rawLegacyUrl)) {
    return {
      gemini_app_url: DEFAULT_APP_SETTINGS.gemini_app_url,
      ai_launch_mode: 'native_scheme',
      ai_target_label:
        typeof raw.ai_target_label === 'string' && raw.ai_target_label.trim()
          ? raw.ai_target_label.trim()
          : inferAiLabelFromUrl(rawLegacyUrl),
      ai_shortcut_name: '',
      ai_native_uri: rawLegacyUrl,
    };
  }

  return {
    gemini_app_url: rawLegacyUrl,
    ai_launch_mode: 'web',
    ai_target_label:
      typeof raw.ai_target_label === 'string' && raw.ai_target_label.trim()
        ? raw.ai_target_label.trim()
        : inferAiLabelFromUrl(rawLegacyUrl),
    ai_shortcut_name: '',
    ai_native_uri: '',
  };
}

/** 根据当前本机设置解析最终跳转目标、协议 URL 与按钮显示名称 */
export function resolveAiLaunchTarget(
  settings?: Partial<AppSettings> | null,
): ResolvedAiTarget {
  const mode: AiLaunchMode = settings?.ai_launch_mode ?? DEFAULT_APP_SETTINGS.ai_launch_mode;
  const customLabel = (settings?.ai_target_label ?? '').trim();

  if (mode === 'ios_shortcut') {
    const shortcutName = (settings?.ai_shortcut_name ?? '').trim();
    const fallbackFromLegacy = /^shortcuts:\/\//i.test(settings?.gemini_app_url ?? '')
      ? (settings?.gemini_app_url ?? '').trim()
      : '';
    const url = buildShortcutUrl(shortcutName) || fallbackFromLegacy;
    const label = customLabel || shortcutName || '快捷指令';
    return {
      mode,
      label,
      url,
      displayTarget: url || '未填写快捷指令名称',
      isExternalApp: true,
    };
  }

  if (mode === 'native_scheme') {
    const uri = (settings?.ai_native_uri ?? '').trim();
    const label = customLabel || inferAiLabelFromUrl(uri) || '本机 AI App';
    return {
      mode,
      label,
      url: uri,
      displayTarget: uri || '未填写 URL Scheme / Intent URI',
      isExternalApp: true,
    };
  }

  const webUrl = (settings?.gemini_app_url ?? '').trim() || DEFAULT_APP_SETTINGS.gemini_app_url;
  const label = customLabel || inferAiLabelFromUrl(webUrl);
  return {
    mode: 'web',
    label,
    url: webUrl,
    displayTarget: webUrl,
    isExternalApp: !/^https?:\/\//i.test(webUrl),
  };
}

/**
 * 同步触发跳转外部 AI（网页 / iOS 快捷指令 / 安卓与鸿蒙原生 Scheme）。
 * 全程不使用 await，保障 iPadOS Safari 手势不被拦截；本机协议唤起失败时温和触发回退提示。
 */
export function launchAiTarget(
  settings?: Partial<AppSettings> | null,
  options?: {
    onFallbackHint?: (message: string) => void;
    fallbackDelayMs?: number;
  },
): { launched: boolean; target: ResolvedAiTarget; error?: string } {
  const target = resolveAiLaunchTarget(settings);

  if (!target.url) {
    const msg =
      target.mode === 'ios_shortcut'
        ? '尚未填写 iOS 快捷指令名称，内容已复制到剪贴板，请前往「课程包 & 设置」补全指令名或手动切换至 AI App 粘贴。'
        : '尚未填写本机 App URL Scheme / Intent URI，内容已复制到剪贴板，请前往「课程包 & 设置」完善配置或手动切换至 AI App 粘贴。';
    options?.onFallbackHint?.(msg);
    return { launched: false, target, error: msg };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { launched: true, target };
  }

  const isHttp = /^https?:\/\//i.test(target.url);
  if (isHttp) {
    const a = document.createElement('a');
    a.href = target.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { launched: true, target };
  }

  // 自定义协议 / shortcuts:// / intent://：注册一次性前后台切换检测，唤起失败时温和回退提示
  let leftPage = false;
  const cleanup = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      leftPage = true;
      cleanup();
    }
  };
  const onPageHide = () => {
    leftPage = true;
    cleanup();
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);

  const delay = options?.fallbackDelayMs ?? 1500;
  window.setTimeout(() => {
    cleanup();
    if (!leftPage && document.visibilityState === 'visible') {
      options?.onFallbackHint?.(
        `未能自动唤起本机 App（可能未安装或浏览器限制），提示词已复制到剪贴板，请手动切换至 ${target.label} 粘贴，或在「课程包 & 设置」切换为网页模式。`,
      );
    }
  }, delay);

  window.location.href = target.url;
  return { launched: true, target };
}

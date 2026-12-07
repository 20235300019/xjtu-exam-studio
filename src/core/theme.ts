import type { ThemeMode } from '@/types';

export const DEFAULT_COURSE_ACCENT = '#2563eb';
export const THEME_STORAGE_KEY = 'xjtu_exam_theme_mode';
export const LIGHT_THEME_COLOR = '#F4F6F8';
export const DARK_THEME_COLOR = '#0B1120';

export interface CourseThemeTokens {
  /** 主强调色（按钮背景、选中胶囊高亮等） */
  accent: string;
  /** 柔和浅底色（徽章、软高亮背景） */
  accentSoft: string;
  /** 柔和边框色 */
  accentBorder: string;
  /** 文本强调色（确保在浅色或深色背景上有足够对比度） */
  accentFg: string;
  /** 以 accent 为背景时的前景色（#ffffff 或 #0f172a） */
  accentContrast: '#ffffff' | '#0f172a';
}

const SHORT_HEX_RE = /^#?([0-9a-fA-F]{3})$/;
const FULL_HEX_RE = /^#?([0-9a-fA-F]{6})$/;

/**
 * 校验并规范化十六进制色值为标准 `#rrggbb` 格式；非法色值回退至默认主题色。
 */
export function normalizeHexColor(
  color: string | null | undefined,
  fallback: string = DEFAULT_COURSE_ACCENT,
): string {
  const safeFallback = FULL_HEX_RE.test(fallback.trim())
    ? `#${fallback.trim().replace(/^#/, '').toLowerCase()}`
    : DEFAULT_COURSE_ACCENT;

  if (typeof color !== 'string') return safeFallback;
  const trimmed = color.trim();
  if (!trimmed) return safeFallback;

  const fullMatch = FULL_HEX_RE.exec(trimmed);
  if (fullMatch) {
    return `#${fullMatch[1].toLowerCase()}`;
  }

  const shortMatch = SHORT_HEX_RE.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }

  return safeFallback;
}

export function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHexColor(hex);
  const r = Number.parseInt(norm.slice(1, 3), 16);
  const g = Number.parseInt(norm.slice(3, 5), 16);
  const b = Number.parseInt(norm.slice(5, 7), 16);
  return [r, g, b];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

export function mixHexColors(hexA: string, hexB: string, weightB: number): string {
  const t = Math.max(0, Math.min(1, weightB));
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** 按 WCAG 2.1 计算 sRGB 相对亮度（0~1） */
export function getRelativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getContrastTextColor(hex: string): '#ffffff' | '#0f172a' {
  const [r, g, b] = hexToRgb(hex);
  const lum = getRelativeLuminance(r, g, b);
  return lum > 0.42 ? '#0f172a' : '#ffffff';
}

/**
 * 根据课程主色与当前明暗模式计算高对比度 CSS 变量色板
 */
export function resolveCourseThemeTokens(
  color: string | null | undefined,
  isDark: boolean,
): CourseThemeTokens {
  const baseHex = normalizeHexColor(color, DEFAULT_COURSE_ACCENT);
  const [r, g, b] = hexToRgb(baseHex);
  const lum = getRelativeLuminance(r, g, b);

  if (!isDark) {
    const accentFg = lum > 0.45 ? mixHexColors(baseHex, '#0f172a', 0.38) : baseHex;
    return {
      accent: baseHex,
      accentSoft: `rgba(${r}, ${g}, ${b}, 0.11)`,
      accentBorder: `rgba(${r}, ${g}, ${b}, 0.28)`,
      accentFg,
      accentContrast: getContrastTextColor(baseHex),
    };
  }

  // 深色模式下将过暗的学科色（如 #1B234E）提亮，保证在深灰蓝背景上的可见度与层次感
  const accent = lum < 0.22 ? mixHexColors(baseHex, '#ffffff', 0.42) : baseHex;
  const accentFg = lum < 0.35 ? mixHexColors(baseHex, '#ffffff', 0.56) : baseHex;
  const [fgR, fgG, fgB] = hexToRgb(accentFg);

  return {
    accent,
    accentSoft: `rgba(${fgR}, ${fgG}, ${fgB}, 0.20)`,
    accentBorder: `rgba(${fgR}, ${fgG}, ${fgB}, 0.38)`,
    accentFg,
    accentContrast: getContrastTextColor(accent),
  };
}

export function resolveEffectiveTheme(mode: ThemeMode, systemPrefersDark: boolean): 'light' | 'dark' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function readCachedThemeMode(): ThemeMode {
  try {
    if (typeof localStorage === 'undefined') return 'system';
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // 忽略无痕/禁用存储环境异常
  }
  return 'system';
}

export function writeCachedThemeMode(mode: ThemeMode): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // 忽略存储异常
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * 将主题模式同步应用到 `document.documentElement` 与 `<meta name="theme-color">`
 */
export function applyThemeToDocument(
  mode: ThemeMode,
  systemPrefersDark: boolean = getSystemPrefersDark(),
): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(mode, systemPrefersDark);
  const isDark = effective === 'dark';

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = effective;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
    }
  }

  return effective;
}

/**
 * 将当前课程主题色注入根节点 CSS 变量
 */
export function applyCourseAccentToDocument(
  color: string | null | undefined,
  isDark: boolean,
): CourseThemeTokens {
  const tokens = resolveCourseThemeTokens(color, isDark);
  if (typeof document !== 'undefined') {
    const style = document.documentElement.style;
    style.setProperty('--course-accent', tokens.accent);
    style.setProperty('--course-accent-soft', tokens.accentSoft);
    style.setProperty('--course-accent-border', tokens.accentBorder);
    style.setProperty('--course-accent-fg', tokens.accentFg);
    style.setProperty('--course-accent-contrast', tokens.accentContrast);
  }
  return tokens;
}

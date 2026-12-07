import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COURSE_ACCENT,
  getContrastTextColor,
  hexToRgb,
  normalizeHexColor,
  resolveCourseThemeTokens,
  resolveEffectiveTheme,
} from '@/core/theme';

describe('theme utilities', () => {
  it('normalizes valid 3-digit and 6-digit hex colors', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor('1B234E')).toBe('#1b234e');
    expect(normalizeHexColor('  #0f4638  ')).toBe('#0f4638');
  });

  it('falls back to #2563eb on empty or invalid color strings', () => {
    expect(normalizeHexColor('')).toBe(DEFAULT_COURSE_ACCENT);
    expect(normalizeHexColor(null)).toBe(DEFAULT_COURSE_ACCENT);
    expect(normalizeHexColor(undefined)).toBe(DEFAULT_COURSE_ACCENT);
    expect(normalizeHexColor('not-a-color')).toBe(DEFAULT_COURSE_ACCENT);
    expect(normalizeHexColor('#12345')).toBe(DEFAULT_COURSE_ACCENT);
    expect(normalizeHexColor('#gggggg')).toBe(DEFAULT_COURSE_ACCENT);
  });

  it('converts hex to RGB tuples accurately', () => {
    expect(hexToRgb('#2563eb')).toEqual([37, 99, 235]);
    expect(hexToRgb('#fff')).toEqual([255, 255, 255]);
    expect(hexToRgb('invalid')).toEqual([37, 99, 235]);
  });

  it('resolves contrast text color for light and dark backgrounds', () => {
    expect(getContrastTextColor('#1b234e')).toBe('#ffffff');
    expect(getContrastTextColor('#2563eb')).toBe('#ffffff');
    expect(getContrastTextColor('#f8fafc')).toBe('#0f172a');
    expect(getContrastTextColor('#fde047')).toBe('#0f172a');
  });

  it('brightens dark course colors in dark mode for readable foregrounds', () => {
    const lightTokens = resolveCourseThemeTokens('#1B234E', false);
    const darkTokens = resolveCourseThemeTokens('#1B234E', true);

    expect(lightTokens.accent).toBe('#1b234e');
    expect(lightTokens.accentFg).toBe('#1b234e');
    expect(lightTokens.accentSoft).toContain('rgba(27, 35, 78,');

    // 深色模式下 #1b234e 应被提亮以保证在深色卡片上的对比度
    expect(darkTokens.accent).not.toBe('#1b234e');
    expect(darkTokens.accentFg).not.toBe('#1b234e');
    expect(darkTokens.accentSoft).toContain('0.20)');
  });

  it('falls back cleanly when resolving tokens for invalid course colors', () => {
    const tokens = resolveCourseThemeTokens('bad-hex', false);
    expect(tokens.accent).toBe(DEFAULT_COURSE_ACCENT);
    expect(tokens.accentContrast).toBe('#ffffff');
  });

  it('resolves effective theme mode with system preference', () => {
    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
    expect(resolveEffectiveTheme('system', true)).toBe('dark');
    expect(resolveEffectiveTheme('system', false)).toBe('light');
  });
});

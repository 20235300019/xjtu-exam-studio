import { describe, expect, it } from 'vitest';
import {
  buildDailyHeatmap,
  computeExamCountdown,
  computeHeatmapLevel,
} from '@/core/study-analytics';
import {
  DAILY_WEBDAV_SYNC_INTERVAL_MS,
  shouldRunDailyWebDavSync,
} from '@/services/auto-backup';

describe('computeExamCountdown', () => {
  it('handles unset and invalid exam dates gracefully', () => {
    expect(computeExamCountdown('', '2026-12-07')).toEqual({
      status: 'unset',
      daysLeft: null,
      examDate: '',
    });
    expect(computeExamCountdown('2026-02-30', '2026-12-07').status).toBe('unset');
    expect(computeExamCountdown('invalid', '2026-12-07').status).toBe('unset');
  });

  it('computes today, upcoming (across month/year), and past countdowns', () => {
    expect(computeExamCountdown('2026-12-07', '2026-12-07')).toEqual({
      status: 'today',
      daysLeft: 0,
      examDate: '2026-12-07',
    });

    expect(computeExamCountdown('2027-01-05', '2026-12-28')).toEqual({
      status: 'upcoming',
      daysLeft: 8,
      examDate: '2027-01-05',
    });

    expect(computeExamCountdown('2026-12-01', '2026-12-07')).toEqual({
      status: 'past',
      daysLeft: -6,
      examDate: '2026-12-01',
    });
  });
});

describe('buildDailyHeatmap', () => {
  it('builds 14-day window across month boundary and leap year', () => {
    const nonLeap = buildDailyHeatmap([], '2026-03-05', 14);
    expect(nonLeap.cells).toHaveLength(14);
    expect(nonLeap.cells[0].date).toBe('2026-02-20');
    expect(nonLeap.cells[13].date).toBe('2026-03-05');

    const leap = buildDailyHeatmap([], '2024-03-05', 14);
    expect(leap.cells[0].date).toBe('2024-02-21');
    expect(leap.cells.some((c) => c.date === '2024-02-29')).toBe(true);
  });

  it('aggregates counts, mastery rate, duration, and heat levels accurately', () => {
    expect(computeHeatmapLevel(0)).toBe(0);
    expect(computeHeatmapLevel(1)).toBe(1);
    expect(computeHeatmapLevel(3)).toBe(2);
    expect(computeHeatmapLevel(6)).toBe(3);
    expect(computeHeatmapLevel(10)).toBe(4);

    const attempts = [
      { attempt_date: '2026-12-07', result: 'correct' as const, duration_seconds: 120 },
      { attempt_date: '2026-12-07', result: 'wrong' as const, duration_seconds: 60 },
      { attempt_date: '2026-12-07', result: 'correct' as const, duration_seconds: undefined },
      // 10 attempts on 2026-12-06 -> level 4
      ...Array.from({ length: 10 }, () => ({
        attempt_date: '2026-12-06',
        result: 'correct' as const,
        duration_seconds: 30,
      })),
      // Out of 14-day window (should not be in cells, but counts toward streak if contiguous)
      { attempt_date: '2026-11-01', result: 'correct' as const, duration_seconds: 999 },
    ];

    const res = buildDailyHeatmap(attempts, '2026-12-07', 14);
    const todayCell = res.cells[res.cells.length - 1];
    const yesterdayCell = res.cells[res.cells.length - 2];

    expect(todayCell).toEqual({
      date: '2026-12-07',
      totalCount: 3,
      masteredCount: 2,
      masteryRate: 67,
      totalSeconds: 180,
      level: 2,
    });
    expect(yesterdayCell.level).toBe(4);
    expect(yesterdayCell.totalSeconds).toBe(300);
    expect(res.totalAttemptsInWindow).toBe(13);
    expect(res.totalSecondsInWindow).toBe(480);
    expect(res.activeDaysCount).toBe(2);
    expect(res.currentStreak).toBe(2);
  });

  it('preserves streak up to yesterday when today has no attempts yet, and resets on gap', () => {
    const streakFromYesterday = buildDailyHeatmap(
      [
        { attempt_date: '2026-12-06', result: 'correct', duration_seconds: 10 },
        { attempt_date: '2026-12-05', result: 'careless', duration_seconds: 10 },
        { attempt_date: '2026-12-04', result: 'partial', duration_seconds: 10 },
      ],
      '2026-12-07',
      14,
    );
    expect(streakFromYesterday.currentStreak).toBe(3);

    const brokenStreak = buildDailyHeatmap(
      [{ attempt_date: '2026-12-05', result: 'correct', duration_seconds: 10 }],
      '2026-12-07',
      14,
    );
    expect(brokenStreak.currentStreak).toBe(0);
  });
});

describe('shouldRunDailyWebDavSync', () => {
  const baseSettings = {
    auto_daily_webdav_sync: true,
    webdav_url: 'https://dav.jianguoyun.com/dav/',
    webdav_username: 'user@example.com',
    webdav_password: 'app-password',
    last_sync_at: '',
  };

  it('returns false when disabled, offline, or missing credentials', () => {
    const now = Date.parse('2026-12-07T12:00:00.000Z');
    expect(
      shouldRunDailyWebDavSync({ ...baseSettings, auto_daily_webdav_sync: false }, now, true),
    ).toBe(false);
    expect(shouldRunDailyWebDavSync(baseSettings, now, false)).toBe(false);
    expect(shouldRunDailyWebDavSync({ ...baseSettings, webdav_password: '  ' }, now, true)).toBe(
      false,
    );
    expect(shouldRunDailyWebDavSync({ ...baseSettings, webdav_username: '' }, now, true)).toBe(
      false,
    );
    expect(shouldRunDailyWebDavSync({ ...baseSettings, webdav_url: '' }, now, true)).toBe(false);
  });

  it('checks the 20-hour interval against last_sync_at', () => {
    const now = Date.parse('2026-12-07T20:00:00.000Z');

    // Never synced before -> true
    expect(shouldRunDailyWebDavSync(baseSettings, now, true)).toBe(true);

    // Synced 19 hours ago -> false
    const nineteenHoursAgo = new Date(now - (DAILY_WEBDAV_SYNC_INTERVAL_MS - 3_600_000)).toISOString();
    expect(
      shouldRunDailyWebDavSync({ ...baseSettings, last_sync_at: nineteenHoursAgo }, now, true),
    ).toBe(false);

    // Synced exactly 20 hours ago -> true
    const twentyHoursAgo = new Date(now - DAILY_WEBDAV_SYNC_INTERVAL_MS).toISOString();
    expect(
      shouldRunDailyWebDavSync({ ...baseSettings, last_sync_at: twentyHoursAgo }, now, true),
    ).toBe(true);
  });
});

// B1.3: one formatter per kind of number, money, date and percent, all in lib/format.ts.
import { afterEach, describe, expect, it } from 'vitest';
import { dayLabel, fmtAxisDay, fmtChange, fmtCost, fmtCount, fmtDay, fmtPct, fmtTime, fmtTokens, fmtWhen, partialMark, timeAgo, usd } from '@/lib/format';
import { setViewerZone } from '@/lib/zone-time';

afterEach(() => setViewerZone(null));

describe('B1 formatters', () => {
  it('fmtCount: thousands separators, "+" for a lower bound', () => {
    expect(fmtCount(12345)).toBe('12,345');
    expect(fmtCount(12345, true)).toBe('12,345+');
  });

  it('fmtTokens: short token counts', () => {
    expect([980, 4100, 4_030_000].map(fmtTokens)).toEqual(['980', '4.1K', '4.03M']);
  });

  it('fmtCost: more precision the smaller, thousands separators from $1,000', () => {
    expect([0, 4200, 123_000, 2_370_000].map(fmtCost)).toEqual(['$0.00', '$0.0042', '$0.123', '$2.37']);
    expect(fmtCost(999_990_000)).toBe('$999.99');
    expect(fmtCost(1_234_560_000)).toBe('$1,234.56');
    expect(fmtCost(12_345_678_900_000)).toBe('$12,345,678.90');
  });

  it('usd: dollars, "<$0.01" for a tiny amount, "$0.00" for none or unreadable', () => {
    expect([2.371, 0.004, 0, -1, Number.NaN, 1234.5].map(usd)).toEqual(['$2.37', '<$0.01', '$0.00', '$0.00', '$0.00', '$1,234.50']);
  });

  it('partialMark: "+" only for a lower bound', () => {
    expect([partialMark(true), partialMark(false)]).toEqual(['+', '']);
  });

  it('fmtPct: whole numbers, "<1%" under one, "0%" for none', () => {
    expect([54.4, 54.5, 0.4, 0, 100, 1234].map(fmtPct)).toEqual(['54%', '55%', '<1%', '0%', '100%', '1,234%']);
    expect(fmtPct(Number.NaN)).toBe('');
  });

  it('fmtChange: arrow and whole percent, no arrow for no change', () => {
    expect([12, -49, 0, 0.4, 1234].map(fmtChange)).toEqual(['↑ 12%', '↓ 49%', '0%', '0%', '↑ 1,234%']);
  });

  it('fmtDay: "Dec 4", with the year outside the current one', () => {
    setViewerZone('UTC');
    const now = Date.UTC(2026, 11, 6, 12);
    expect(fmtDay(Date.UTC(2026, 11, 4, 12), now)).toBe('Dec 4');
    expect(fmtDay(Date.UTC(2025, 11, 4, 12), now)).toBe('Dec 4, 2025');
    expect(fmtDay('not a date', now)).toBe('');
  });

  it('dayLabel: weekday and day for chart hover titles', () => {
    expect(dayLabel('2026-12-04')).toBe('Fri, Dec 4');
  });

  it('fmtAxisDay: weekday across 7 days or fewer, else month and day', () => {
    expect(fmtAxisDay('2026-12-04', 7)).toBe('Fri');
    expect(fmtAxisDay('2026-12-04', 1)).toBe('Fri');
    expect(fmtAxisDay('2026-12-04', 8)).toBe('Dec 4');
    expect(fmtAxisDay('2026-12-04', 30)).toBe('Dec 4');
  });

  it('fmtTime, fmtWhen, timeAgo: clock and relative times in the viewer zone', () => {
    setViewerZone('UTC');
    const t = Date.UTC(2026, 11, 6, 14, 15);
    expect(fmtTime(t)).toBe('2:15 pm');
    expect(fmtWhen(t, t + 60_000)).toBe('2:15 pm');
    expect(fmtWhen(Date.UTC(2026, 11, 4, 9), t)).toBe('Dec 4');
    expect(timeAgo(t - 5 * 60_000, t)).toBe('5 min ago');
  });
});

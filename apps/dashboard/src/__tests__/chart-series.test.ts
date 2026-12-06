import { describe, expect, it } from 'vitest';
import { dailyFrom, daySeries, hourSplitsDays, lastNDays } from '@/lib/chart-series';

type H = { hour: string; calls: number };
const calls = (p: H) => p.calls;

describe('dailyFrom', () => {
  it('returns an empty map for no hours', () => {
    expect(dailyFrom<H>([], calls, 'America/New_York').size).toBe(0);
  });

  it('totals UTC hours into the viewer’s days', () => {
    const rows: H[] = [
      { hour: '2026-12-04T03:00:00Z', calls: 2 }, // Dec 3, 10 pm in New York
      { hour: '2026-12-04T05:00:00Z', calls: 3 }, // Dec 4, midnight
      { hour: '2026-12-04T20:00:00Z', calls: 4 },
    ];
    expect([...dailyFrom(rows, calls, 'America/New_York')]).toEqual([['2026-12-03', 2], ['2026-12-04', 7]]);
  });

  it('counts an hour on the day it starts across a DST change', () => {
    // Nov 1 2026: New York falls back at 2 am EDT (06:00Z); the day has 25 hours.
    const rows: H[] = Array.from({ length: 25 }, (_, i) => ({ hour: new Date(Date.parse('2026-11-01T04:00:00Z') + i * 3_600_000).toISOString(), calls: 1 }));
    expect(dailyFrom(rows, calls, 'America/New_York').get('2026-11-01')).toBe(25);
  });

  it('in a half-hour zone puts an hour that spans midnight on the day it starts', () => {
    // 18:00Z is 23:30 in Kolkata on Dec 4; it runs to 00:30 Dec 5.
    const out = dailyFrom<H>([{ hour: '2026-12-04T18:00:00Z', calls: 5 }, { hour: '2026-12-04T19:00:00Z', calls: 1 }], calls, 'Asia/Kolkata');
    expect(out.get('2026-12-04')).toBe(5);
    expect(out.get('2026-12-05')).toBe(1);
    expect(hourSplitsDays('Asia/Kolkata')).toBe(true);
    expect(hourSplitsDays('America/New_York')).toBe(false);
    // Lord Howe is +11 in January and +10:30 in July: a range touching either season splits.
    const jan = Date.UTC(2026, 0, 15), jul = Date.UTC(2026, 6, 15);
    expect(hourSplitsDays('Australia/Lord_Howe', jan)).toBe(false);
    expect(hourSplitsDays('Australia/Lord_Howe', jul)).toBe(true);
    expect(hourSplitsDays('Australia/Lord_Howe', jan, jul)).toBe(true);
  });

  it('skips unreadable hours and non-finite values', () => {
    const out = dailyFrom<H>([{ hour: 'nope', calls: 1 }, { hour: '2026-12-04T12:00:00Z', calls: NaN }], calls, 'UTC');
    expect(out.size).toBe(0);
  });
});

describe('lastNDays and daySeries', () => {
  const now = Date.parse('2026-12-06T15:00:00Z');

  it('lists the last n days ending today, oldest first', () => {
    expect(lastNDays(3, 'UTC', now)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06']);
    expect(lastNDays(0, 'UTC', now)).toEqual([]);
    expect(lastNDays(2.5, 'UTC', now)).toEqual(['2026-12-05', '2026-12-06']);
    expect(lastNDays(-3, 'UTC', now)).toEqual([]);
    expect(lastNDays(NaN, 'UTC', now)).toEqual([]);
  });

  it('crosses a DST change without skipping or repeating a day', () => {
    expect(lastNDays(3, 'America/New_York', Date.parse('2026-11-02T15:00:00Z'))).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
  });

  it('shows a covered day with no rows as 0 and an uncovered day as a gap', () => {
    const days = lastNDays(3, 'UTC', now);
    const totals = new Map([['2026-12-06', 9]]);
    // The read started at midnight Dec 5: Dec 4 wasn't read.
    expect(daySeries(days, totals, Date.parse('2026-12-05T00:00:00Z'), 'UTC')).toEqual([null, 0, 9]);
  });
});

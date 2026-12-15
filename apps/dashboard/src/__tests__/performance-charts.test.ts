// Performance and Cost's charts (Dashboard UX spec C2): each one draws the
// numbers already on the page. The tile lines are checked against the hourly
// rows, the Saved line against its tile, the dashed line against the prior
// window, and the bars against the text beside them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { dailyFrom } from '@/lib/chart-series';
import { hasLine, priorFits, priorWindow, readDays, savedLine, spanDays, tileLineLabel, tileLines } from '@/lib/performance-charts';
import { setViewerZone, startOfDay } from '@/lib/zone-time';
import { healthByAgent } from '@/lib/agent-health';
import { governanceCounts } from '@/lib/governance';
import { caughtToken, stoppedTotal, rulesLegend, RulesSummary, TOP_RULES } from '@/app/(citadel)/performance/_components/RulesSummary';
import { SavedInTotal } from '@/components/performance/SavingsPanels';
import type { GovernanceRule } from '@/lib/whiteroom/types';
import { HELP } from '@/lib/metric-definitions';

const { IndexView } = await import('@/app/(citadel)/performance/_components/IndexView');

const NY = 'America/New_York';
const HOUR = 3_600_000;
afterEach(() => { setViewerZone(null); });

type Row = { hour: string; calls: number; costMicros: number; errorCount: number };
/** One row per hour from `from` for `n` hours: calls 1, 2, 3…, so every day's sum is distinct. */
const hours = (from: number, n: number): Row[] => Array.from({ length: n }, (_, i) => ({ hour: new Date(from + i * HOUR).toISOString(), calls: i + 1, costMicros: (i + 1) * 1000, errorCount: i % 5 === 0 ? 1 : 0 }));
const read = (from: number, to: number, rows: Row[]) => ({ period: { start: new Date(from).toISOString(), end: new Date(to).toISOString() }, hourly: rows });
const sum = (xs: (number | null)[]) => xs.reduce((n: number, v) => n + (v ?? 0), 0);

describe('tile lines, from the hourly rows', () => {
  const span = { fromDay: '2026-12-01', toDay: '2026-12-07' };
  const from = startOfDay('2026-12-01', NY);
  const now = startOfDay('2026-12-07', NY) + 15 * HOUR; // 3 pm on the last day
  const rows = hours(from, (now - from) / HOUR);

  it('7 days: a column per day whose value is that day of the hourly rows, and the whole line is every row', () => {
    setViewerZone(NY);
    const lines = tileLines(read(from, now, rows), span, null, NY, now);
    expect(lines.points.map((p) => p.key)).toEqual(spanDays(span));
    expect(lines.points[0].label).toBe('Tue, Dec 1');
    for (const [key, field] of [['calls', (p: Row) => p.calls], ['spend', (p: Row) => p.costMicros], ['failed', (p: Row) => p.errorCount]] as const) {
      const byDay = dailyFrom(rows, field, NY);
      expect(lines[key]).toEqual(spanDays(span).map((d) => byDay.get(d) ?? 0));
      expect(sum(lines[key])).toBe(rows.reduce((n, p) => n + field(p), 0));
    }
    expect(lines.prior).toBeNull();
    expect(lines.hourSplitsDays).toBe(false);
  });

  it('30 days and Custom: one column per day of the range, a day with no rows at 0, a day before the read a gap', () => {
    const month = { fromDay: '2026-11-08', toDay: '2026-12-07' };
    const lines = tileLines(read(from, now, rows), month, null, NY, now);
    expect(lines.points).toHaveLength(30);
    // The read started Dec 1: the days before it are gaps, never 0.
    expect(lines.calls.slice(0, 23).every((v) => v === null)).toBe(true);
    expect(sum(lines.calls)).toBe(rows.reduce((n, p) => n + p.calls, 0));
    // A custom range in the past, read whole, with one quiet day.
    const custom = { fromDay: '2026-12-02', toDay: '2026-12-04' };
    const cFrom = startOfDay('2026-12-02', NY), cTo = startOfDay('2026-12-05', NY);
    const some = hours(cFrom, 72).filter((p) => Date.parse(p.hour) < cFrom + 24 * HOUR || Date.parse(p.hour) >= cFrom + 48 * HOUR);
    const c = tileLines(read(cFrom, cTo, some), custom, null, NY, now);
    expect(c.points.map((p) => p.key)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    expect(c.calls[1]).toBe(0);
    expect(sum(c.calls)).toBe(some.reduce((n, p) => n + p.calls, 0));
  });

  it('Today: a column per hour so far, each the hourly row itself', () => {
    setViewerZone(NY);
    const today = { fromDay: '2026-12-07', toDay: '2026-12-07' };
    const tFrom = startOfDay('2026-12-07', NY);
    const tRows = hours(tFrom, 15);
    const lines = tileLines(read(tFrom, now, tRows), today, null, NY, now);
    expect(lines.points).toHaveLength(15);
    expect(lines.points[0].label).toBe('12:00 am');
    expect(lines.calls).toEqual(tRows.map((p) => p.calls));
    expect(lines.spend).toEqual(tRows.map((p) => p.costMicros));
    expect(lines.priorName).toBe('Sun, Dec 6');
  });

  it('an empty fleet has nothing to draw: every column 0, so no line', () => {
    const lines = tileLines(read(from, now, []), span, null, NY, now);
    expect(lines.calls).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(hasLine(lines.calls, lines.prior?.calls)).toBe(false);
    expect(hasLine(lines.spend)).toBe(false);
    expect(hasLine([0, null, 3])).toBe(true);
    // Rows without a period (an older reply) still line up by day.
    expect(tileLines({ hourly: rows }, span, null, NY, now).calls).toEqual(tileLines(read(from, now, rows), span, null, NY, now).calls);
  });

  it('the dashed line is the same columns one period earlier, from the prior read', () => {
    const w = priorWindow(span, NY);
    const priorRows = hours(w.from.getTime(), 7 * 24);
    const lines = tileLines(read(from, now, rows), span, read(w.from.getTime(), w.to.getTime(), priorRows), NY, now);
    const byDay = dailyFrom(priorRows, (p) => p.calls, NY);
    expect(lines.prior!.calls).toEqual(['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'].map((d) => byDay.get(d) ?? 0));
    expect(lines.priorName).toBe('Prior 7 days');
    // A prior read that covers only its last days: the earlier ones are gaps.
    const late = read(w.from.getTime() + 5 * 24 * HOUR, w.to.getTime(), priorRows.slice(5 * 24));
    expect(tileLines(read(from, now, rows), span, late, NY, now).prior!.calls.slice(0, 5)).toEqual([null, null, null, null, null]);
  });

  it('in a half-hour zone the line still follows the hourly rows, an hour counted on the day it starts', () => {
    const zone = 'Asia/Kolkata';
    const f = startOfDay('2026-12-01', zone);
    const n = startOfDay('2026-12-07', zone) + 10 * HOUR;
    // The engine's hours are whole UTC hours: the first starts 30 minutes before local midnight.
    const first = Math.floor(f / HOUR) * HOUR;
    const r = hours(first, Math.ceil((n - first) / HOUR));
    const lines = tileLines(read(first, n, r), span, null, zone, n);
    const byDay = dailyFrom(r, (p) => p.calls, zone);
    expect(lines.calls).toEqual(spanDays(span).map((d) => byDay.get(d) ?? 0));
    expect(lines.hourSplitsDays).toBe(true);
  });
});

describe('the prior window: whole days before the range', () => {
  it('is [from − N days, from): yesterday for Today, the 7 days before for 7 days', () => {
    expect(priorWindow({ fromDay: '2026-12-07', toDay: '2026-12-07' }, NY)).toEqual({ from: new Date(startOfDay('2026-12-06', NY)), to: new Date(startOfDay('2026-12-07', NY)) });
    expect(priorWindow({ fromDay: '2026-12-01', toDay: '2026-12-07' }, NY)).toEqual({ from: new Date(startOfDay('2026-11-24', NY)), to: new Date(startOfDay('2026-12-01', NY)) });
    expect(priorWindow({ fromDay: '2026-11-08', toDay: '2026-12-07' }, NY).from).toEqual(new Date(startOfDay('2026-10-09', NY)));
  });

  for (const [zone, name] of [['Asia/Kolkata', 'a :30 zone (India)'], ['Asia/Kathmandu', 'a :45 zone (Nepal)']] as const) {
    it(`accepts the engine's whole-UTC-hour period in ${name}, and nothing wider`, () => {
      const w = priorWindow({ fromDay: '2026-12-01', toDay: '2026-12-07' }, zone);
      // Local midnight is never on a UTC hour here.
      expect(w.from.getTime() % HOUR).not.toBe(0);
      const start = Math.floor(w.from.getTime() / HOUR) * HOUR;
      const end = Math.ceil(w.to.getTime() / HOUR) * HOUR;
      const iso = (ms: number) => new Date(ms).toISOString();
      expect(priorFits({ start: iso(start), end: iso(end) }, w)).toBe(true);
      // Narrower (history clamps the start) still fits.
      expect(priorFits({ start: iso(start + 24 * HOUR), end: iso(end - HOUR) }, w)).toBe(true);
      // An hour wider at either end does not.
      expect(priorFits({ start: iso(start - HOUR), end: iso(end) }, w)).toBe(false);
      expect(priorFits({ start: iso(start), end: iso(end + HOUR) }, w)).toBe(false);
    });
  }

  it('refuses the current window (an engine that ignored from and to), a missing period and an unreadable one', () => {
    const w = priorWindow({ fromDay: '2026-12-01', toDay: '2026-12-07' }, NY);
    expect(priorFits({ start: w.to.toISOString(), end: new Date(w.to.getTime() + 7 * 24 * HOUR).toISOString() }, w)).toBe(false);
    expect(priorFits(undefined, w)).toBe(false);
    expect(priorFits({ start: '', end: '' }, w)).toBe(false);
    expect(priorFits({ start: w.from.toISOString(), end: w.to.toISOString() }, w)).toBe(true);
  });
});

describe('a tile line\'s name for a screen reader', () => {
  it('names the tile and range, the dashed prior period when there is one, and the two-day hour when the zone splits hours', () => {
    expect(tileLineLabel('Spend', 'last 7 days', { prior: null, priorName: 'Prior 7 days', hourSplitsDays: false })).toBe('Spend, last 7 days.');
    expect(tileLineLabel('Model calls', 'last 7 days', { prior: { spend: [], calls: [], failed: [] } as never, priorName: 'Prior 7 days', hourSplitsDays: false })).toBe('Model calls, last 7 days, with the prior 7 days dashed.');
    expect(tileLineLabel('Failed calls', 'today', { prior: { spend: [], calls: [], failed: [] } as never, priorName: 'Mon, Nov 30', hourSplitsDays: true }))
      .toBe('Failed calls, today, with Mon, Nov 30 dashed. An hour that spans two days counts on the day it starts.');
    expect(tileLineLabel('Spend', 'last 30 days', { prior: null, priorName: 'Prior 30 days', hourSplitsDays: true })).toBe('Spend, last 30 days. An hour that spans two days counts on the day it starts.');
  });
  it('is the label on the rendered tile, from the lines read', () => {
    const zone = 'Asia/Kolkata';
    const span = { fromDay: '2026-12-01', toDay: '2026-12-03', key: 'k' };
    const lines = tileLines({ hourly: [] }, span, null, zone, Date.parse('2026-12-03T12:00:00Z'));
    expect(lines.hourSplitsDays).toBe(true);
    expect(tileLineLabel('Spend', 'last 3 days', lines)).toContain('An hour that spans two days counts on the day it starts.');
  });
});

describe('By day: which days the week read covered', () => {
  const days = [{ day: '2026-10-25', saved: 10 }, { day: '2026-10-26', saved: 0 }, { day: '2026-10-27', saved: 5 }];
  const input = new Map([['2026-10-27', 900]]);
  it('a day before the read starts is unread, not 0; a covered day with no calls is a true 0', () => {
    expect(readDays(days, input, '2026-10-26T00:00:00.000Z', 'UTC')).toEqual([
      { day: '2026-10-25', saved: 10, used: 0, unread: true },
      { day: '2026-10-26', saved: 0, used: 0 },
      { day: '2026-10-27', saved: 5, used: 900 },
    ]);
  });
  it('a day the read only partly covers is unread too, and a read with no period counts every day as read', () => {
    expect(readDays(days, input, '2026-10-26T07:00:00.000Z', 'UTC').map((d) => !!d.unread)).toEqual([true, true, false]);
    expect(readDays(days, input, undefined, 'UTC').some((d) => d.unread)).toBe(false);
    expect(readDays(days, input, null, 'UTC').some((d) => d.unread)).toBe(false);
  });
});

describe('the Saved tile line', () => {
  const span = { fromDay: '2026-12-05', toDay: '2026-12-07' };
  it('is each day of the range, and adds up to the tile', () => {
    const line = savedLine({ '2026-12-05': 1_200_000, '2026-12-07': 300_000 }, span, 1_500_000)!;
    expect(line.values).toEqual([1_200_000, 0, 300_000]);
    expect(line.values.reduce((a, b) => a + b, 0)).toBe(1_500_000);
    expect(line.points.map((p) => p.key)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
  });
  it('is hidden when its days do not add up to the tile to the cent, or there are none', () => {
    // An older engine: the tile's cache dollars come from elsewhere.
    expect(savedLine({ '2026-12-05': 1_200_000 }, span, 1_500_000)).toBeNull();
    // A day outside the range in the read.
    expect(savedLine({ '2026-12-04': 300_000, '2026-12-05': 1_200_000 }, span, 1_500_000)).toBeNull();
    expect(savedLine(null, span, 0)).toBeNull();
    // Today: one day is a dot, not a line; the tile's number already says it.
    expect(savedLine({ '2026-12-07': 300_000 }, { fromDay: '2026-12-07', toDay: '2026-12-07' }, 300_000)).toBeNull();
    // Under a cent apart is the same figure on the tile.
    expect(savedLine({ '2026-12-05': 1_200_000 }, span, 1_200_004)).not.toBeNull();
  });
});

describe('the tiles, rendered', () => {
  const DATA = {
    fleetId: 'f1', period: { start: '2026-12-01T05:00:00Z', end: '2026-12-07T20:00:00Z' },
    summary: { totalCalls: 99, totalCost: 912_000, avgLatencyMs: 1900, errorRate: 0.02, blockedCount: 0, models: [] },
    recommendations: [], priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
  };
  const span = { fromDay: '2026-12-01', toDay: '2026-12-07' };
  const base = {
    data: DATA, auditFailed: false, govSavings: { tokensSaved: 10, costSaved: 1.5, partial: false }, govCounts: null, savingsDays: null, agentIds: null, rangeLabel: 'last 7 days', fleetId: 'f1', authKey: 'k',
    onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: async () => 'done', feedbackLoading: null, feedbackError: null,
  };
  const strip = (p: object) => { const html = renderToStaticMarkup(h(IndexView, { ...base, ...p } as never)); return html.slice(html.indexOf('wr-perf-stripbox'), html.indexOf('id="perf-cost"')); };
  const from = Date.parse('2026-12-01T05:00:00Z');
  const hourly = { period: { start: '2026-12-01T05:00:00Z', end: '2026-12-07T20:00:00Z' }, hourly: hours(from, 150) };
  const tiles = (html: string) => html.split('class="wr-stat-card"').slice(1);
  const lineCount = (html: string) => html.split('wr-trend').length - 1;

  it('keeps every tile number as the index gave it, with or without lines', () => {
    setViewerZone(NY);
    const without = strip({ hourlyData: hourly });
    const withLines = strip({ hourlyData: hourly, span, savedByDay: { '2026-12-02': 1_500_000 } });
    for (const html of [without, withLines]) {
      expect(html).toContain('$0.912');
      expect(html).toContain('>99<');
      expect(html).toContain('$1.50');
      expect(html).toContain('1.9s');
    }
    expect(lineCount(without)).toBe(0);
    // Spend, Saved, Model calls, Failed calls; never Typical response.
    const t = tiles(withLines);
    expect(t.map((x) => x.includes('wr-trend'))).toEqual([true, true, true, true, false]);
  });

  it('draws the dashed line only when the index has a prior period', () => {
    setViewerZone(NY);
    const w = priorWindow(span, NY);
    const priorHourly = read(w.from.getTime(), w.to.getTime(), hours(w.from.getTime(), 100));
    const dashed = (html: string) => html.split('stroke-dasharray="4 3"').length - 1;
    expect(dashed(strip({ hourlyData: hourly, span, priorHourly }))).toBe(0);
    const prev = { period: { start: '', end: '' }, totalCalls: 33, totalCost: 456_000, pricedAttempts: 33, unpricedAttempts: 0, avgLatencyMs: 3800 };
    const html = strip({ hourlyData: hourly, span, priorHourly, data: { ...DATA, previous: prev } });
    // Spend, Model calls and Failed calls; the Saved tile has no prior line.
    expect(dashed(html)).toBe(3);
    expect(html).toContain('vs prior 7 days');
    // With a prior period but no prior read (refused, failed, still loading): no dashed line, nothing said.
    const none = strip({ hourlyData: hourly, span, data: { ...DATA, previous: prev } });
    expect(dashed(none)).toBe(0);
    expect(none).toContain('vs prior 7 days');
  });

  it('no failed calls now: Failed calls stays, with its line, when the prior range had some; hidden, with "0 failed", when neither had any', () => {
    setViewerZone(NY);
    const w = priorWindow(span, NY);
    const prev = { period: { start: '', end: '' }, totalCalls: 33, totalCost: 456_000, pricedAttempts: 33, unpricedAttempts: 0, avgLatencyMs: 3800 };
    const quiet = { ...DATA, summary: { ...DATA.summary, errorRate: 0 }, previous: prev };
    const clean = (rows: Row[]) => rows.map((r) => ({ ...r, errorCount: 0 }));
    const now = { period: hourly.period, hourly: clean(hourly.hourly) };
    // The prior range had failures: the tile, its 0, and the prior range's dashed line on it.
    const priorFailed = strip({ data: quiet, hourlyData: now, span, priorHourly: read(w.from.getTime(), w.to.getTime(), hours(w.from.getTime(), 100)) });
    const failedTile = tiles(priorFailed).find((t) => t.includes('>Failed calls<'))!;
    expect(failedTile).toBeDefined();
    expect(failedTile).toContain('of 99 calls · 0%');
    expect(failedTile).toContain('stroke-dasharray="4 3"');
    expect(priorFailed).not.toContain('0 failed');
    // Neither range had any: no tile, "0 failed" on Model calls, and its ⓘ says what a failed call is.
    const neither = strip({ data: quiet, hourlyData: now, span, priorHourly: read(w.from.getTime(), w.to.getTime(), clean(hours(w.from.getTime(), 100))) });
    expect(neither).not.toContain('>Failed calls<');
    expect(neither).toContain('wr-perf-strip--4');
    expect(neither.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toMatch(/Model calls .* · 0 failed/);
    expect(neither).toContain(HELP.failedCalls.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;'));
  });

  it('an empty fleet shows its zeros and no lines; a failed savings read shows no Saved line', () => {
    const empty = strip({ data: { ...DATA, summary: { ...DATA.summary, totalCalls: 0, totalCost: 0, errorRate: 0 } }, hourlyData: { ...hourly, hourly: [] }, govSavings: { tokensSaved: 0, costSaved: 0, partial: false }, span, savedByDay: {} });
    expect(lineCount(empty)).toBe(0);
    expect(empty).toContain('$0.00');
    const failed = tiles(strip({ hourlyData: hourly, span, savedByDay: { '2026-12-02': 1_500_000 }, auditFailed: true }));
    expect(failed[1]).not.toContain('wr-trend');
    expect(failed[1]).toContain('—');
  });
});

describe('Saved in total, as a bar', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  it('splits the bar by the same two figures as the line, and keeps the line', () => {
    const html = renderToStaticMarkup(h(SavedInTotal, { whiteRoomMicros: 7_480_000, partial: false, route: { micros: 886_000, measured: true, partial: false, partOfFleet: false } }));
    expect(text(html)).toContain('$8.37 · $7.48 from less input sent and caching · $0.886 from Model routing');
    expect(html).toContain('aria-label="Saved in total: Less input sent and caching $7.48 (89%), Model routing $0.886 (11%)"');
  });
  it('shows savings only when routing cost more, and the words say so', () => {
    const html = renderToStaticMarkup(h(SavedInTotal, { whiteRoomMicros: 7_480_000, partial: false, route: { micros: -500_000, measured: true, partial: false, partOfFleet: false } }));
    expect(text(html)).toContain('$0.500 more spent by Model routing');
    expect(html).toContain('aria-label="Saved in total: Less input sent and caching $7.48 (100%)"');
    // Each key sits beside a part that is drawn: none for a part of $0.
    const keys = (o: object) => (renderToStaticMarkup(h(SavedInTotal, { partial: false, ...o } as never)).match(/wr-chart-key/g) ?? []).length;
    expect(keys({ whiteRoomMicros: 7_480_000, route: { micros: 886_000, measured: true, partial: false, partOfFleet: false } })).toBe(2);
    expect(keys({ whiteRoomMicros: 7_480_000, route: { micros: -500_000, measured: true, partial: false, partOfFleet: false } })).toBe(1);
    const routeOnly = renderToStaticMarkup(h(SavedInTotal, { whiteRoomMicros: 0, partial: false, route: { micros: 886_000, measured: true, partial: false, partOfFleet: false } }));
    expect((routeOnly.match(/wr-chart-key/g) ?? [])).toHaveLength(1);
    expect(routeOnly).toMatch(/· \$0\.00 from less input sent and caching/);
    expect(routeOnly).toMatch(/wr-chart-key[^>]*var\(--chart-3\)[^>]*><\/span> ?\$0\.886/);
    // Nothing saved at all: no bar.
    expect(renderToStaticMarkup(h(SavedInTotal, { whiteRoomMicros: 0, partial: false, route: { micros: -500_000, measured: true, partial: false, partOfFleet: false } }))).not.toContain('wr-split');
  });
});

describe('What your rules caught, as bars', () => {
  const rule = (id: string, mode: GovernanceRule['mode']): GovernanceRule => ({ id, fleetId: 'f', ruleType: 'keyword', params: { keywords: [id], where: 'incoming' }, mode, response: 'block', appliesTo: 'all', version: 1, changedBy: 'test', changedAt: '2026-11-20T00:00:00Z' } as GovernanceRule);
  const acts = (blocked: number, wouldAct: number) => ({ blocked, paused: 0, stopped: 0, toldYou: 0, wouldAct });
  const rules = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => rule(id, i === 0 ? 'enforce' : 'watch'));
  const byRuleId = { a: acts(40, 0), b: acts(0, 30), c: acts(0, 20), d: acts(0, 10), e: acts(0, 5), f: acts(0, 1) };
  const counts = { ...governanceCounts([]), blocks: 40, wouldBlocks: 66, paused: 2, stopped: 1, toldYou: 7 };
  // By rule and Model routing open: their bars are inside the closed rows.
  const html = renderToStaticMarkup(h(RulesSummary, { counts, byRuleId, rules, unavailable: false, startOpen: true, routeWatch: { calls: 80, unpricedCalls: 0, baselineMicros: 2_000_000, costMicros: 1_000_000 } }));
  const meters = [...html.matchAll(/role="meter" aria-label="([^"]+)" aria-valuemin="0" aria-valuemax="(\d+)" aria-valuenow="(\d+)"/g)].map((m) => ({ label: m[1], max: +m[2], now: +m[3] }));

  it('lists the top five rules, each bar its blocked plus would-have-acted count', () => {
    expect(TOP_RULES).toBe(5);
    expect(meters.slice(0, 5).map((m) => m.now)).toEqual([40, 30, 20, 10, 5]);
    expect(html).not.toContain('?rule=f');
    // The sub-line stays as it was.
    expect(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toContain('40 blocked · 66 would have acted · 2 paused · 1 stopped · 7 alerted');
  });
  it('adds a row for what rules stopped and a row for alerts, and Model routing on the same scale', () => {
    // An alert stops nothing: it has its own row, apart from blocks, pauses and stops.
    expect(stoppedTotal(counts)).toBe(43);
    expect(meters.find((m) => m.label === 'Blocked, paused or stopped')!.now).toBe(43);
    expect(meters.find((m) => m.label === 'Alerts sent')!.now).toBe(7);
    expect(meters.find((m) => m.label.includes('could use a cheaper model'))!.now).toBe(80);
    // One scale: the largest count on the card.
    expect(new Set(meters.map((m) => m.max))).toEqual(new Set([80]));
  });
  it('colours a row by what happened in the range, not by the rule\'s mode now', () => {
    expect(caughtToken({ blocked: 0, wouldBlock: 9 })).toBe('chart-neutral');
    expect(caughtToken({ blocked: 9, wouldBlock: 0 })).toBe('chart-2');
    expect(caughtToken({ blocked: 9, wouldBlock: 1 })).toBe('chart-2');
    // A tie reads as would-have-acted: the quieter colour.
    expect(caughtToken({ blocked: 3, wouldBlock: 3 })).toBe('chart-neutral');
    expect(html).toContain('Acted or alerted');
    expect(html).toContain('Would have acted (Watch)');
  });
  it('the legend names only the colours drawn', () => {
    const labels = (o: object) => {
      const out = renderToStaticMarkup(h(RulesSummary, { counts: governanceCounts([]), byRuleId: {}, rules: [], unavailable: false, startOpen: true, ...o } as never));
      // By rule's legend, then Model routing's: each row names the colours it draws.
      return [...out.matchAll(/<ul class="wr-legend".*?<\/ul>/g)].flatMap((l) => [...l[0].matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]));
    };
    expect(rulesLegend(['chart-3'])).toEqual([{ label: 'Model routing', token: 'chart-3', kind: 'block' }]);
    expect(rulesLegend([])).toEqual([]);
    // Only routing bars: no rule colours in the legend.
    expect(labels({ routeWatch: { calls: 80, unpricedCalls: 0, baselineMicros: 2_000_000, costMicros: 1_000_000 } })).toEqual(['Model routing']);
    // Only Watch rules caught something: one item.
    expect(labels({ counts: { ...governanceCounts([]), wouldBlocks: 30 }, byRuleId: { b: acts(0, 30) }, rules: [rule('b', 'watch')] })).toEqual(['Would have acted (Watch)']);
    // An Enforce rule acted: its colour, for its row and the acted row.
    expect(labels({ counts: { ...governanceCounts([]), blocks: 40 }, byRuleId: { a: acts(40, 0) }, rules: [rule('a', 'enforce')] })).toEqual(['Acted or alerted']);
    expect(labels({ counts, byRuleId, rules, routeWatch: { calls: 80, unpricedCalls: 0, baselineMicros: 2_000_000, costMicros: 1_000_000 } })).toEqual(['Acted or alerted', 'Would have acted (Watch)', 'Model routing']);
  });
});

describe('Agent health: each agent\'s checks as counts', () => {
  it('counts passed, open problems and needs-more-data from the stored report; none without one', () => {
    const finding = (status: string) => ({ recommendationId: `r_${status}`, findingId: 'pf', findingVersion: 1, detector: 'review_tool_errors', detectorVersion: 1, status, measures: {}, evidenceCallIds: [] });
    const diagnosis = {
      checkedAt: '2026-12-07T10:00:00Z', source: 'background', truncated: false, readyAgents: 1, busiest: null, minCalls: 50, waiting: [], skipped: [],
      reports: [{ schema: 'diagnosis.v1', agentId: 'lead-agent', window: { from: '', to: '', days: 7, calls: 80, watches: 12 }, findings: [finding('open'), finding('snoozed')], clear: [{ detector: 'review_tool_loops', note: null }, { detector: 'review_bad_endings', note: null }], notMeasured: [{ detector: 'review_spend_outliers', code: 'short_history', reason: 'x' }] }],
    };
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
    const table = healthByAgent(diagnosis as never, 'ready', { runs: [{ agentId: 'scout', startedAt: '2026-12-06T12:00:00', flags: [{ signal: 'repeating_call' }] }] as never, truncated: false, days });
    const row = (id: string) => table.rows.find((r) => r.agentId === id)!;
    expect(row('lead-agent').checks).toEqual({ passed: 2, problems: 1, needsData: 1 });
    expect(row('lead-agent').tags).toHaveLength(1);
    expect(row('scout').checks).toBeNull();
  });
});

describe('Agent health: flagged runs per day, as compact bars', () => {
  it('keeps one scale for every row, stays amber, and reads the days out', async () => {
    const { DayBars } = await import('@/components/performance/UnusualBehaviour');
    const days = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'];
    const html = renderToStaticMarkup(h(DayBars, { agentId: 'scout', perDay: [0, 0, 2, 0, 0, 1, 0], days, max: 4 }));
    // 2 of the table's 4, not 2 of this row's 2.
    expect(html).toContain('height:50%');
    expect(html).toContain('height:25%');
    expect(html).not.toContain('height:100%');
    expect(html).toContain('background:var(--warn)');
    expect(html).toMatch(/aria-label="Flagged runs per day for scout: [^"]*Oct 23 2, [^"]*Oct 24 0/);
    // Every day at zero keeps a tick, so each bar's weekday can be read off.
    expect(html.split('wr-bars__tick').length - 1).toBe(5);
  });
  it('one flagged run beside an agent with dozens still shows: a bar is never under 18% of the row', async () => {
    const { DayBars } = await import('@/components/performance/UnusualBehaviour');
    const days = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'];
    const html = renderToStaticMarkup(h(DayBars, { agentId: 'scout', perDay: [0, 0, 0, 0, 0, 1, 0], days, max: 60 }));
    expect(html).toContain('height:18%');
    expect(html.split('wr-bars__tick').length - 1).toBe(6);
  });
  it('BarSeries and ChartCard keep their defaults: no floor, no ticks, an h2 title', async () => {
    const { BarSeries, ChartCard } = await import('@whiteroom/ui');
    const bars = renderToStaticMarkup(h(BarSeries, { bars: [{ key: 'a', label: 'A', value: 1 }, { key: 'b', label: 'B', value: 0 }, { key: 'c', label: 'C', value: 100 }], format: String, label: 'x' }));
    expect(bars).toContain('height:1%');
    expect(bars).not.toContain('wr-bars__tick');
    expect(renderToStaticMarkup(h(ChartCard, { title: 'T' }))).toContain('<h2 class="wr-chart-card__title">T</h2>');
    expect(renderToStaticMarkup(h(ChartCard, { title: 'T', headingLevel: 3 }))).toContain('<h3 class="wr-chart-card__title">T</h3>');
  });
});

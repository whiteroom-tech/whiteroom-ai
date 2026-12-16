// Overview's charts (Dashboard UX spec C1): each chart value is the figure it
// sits beside, for the same input, a busy fleet and an empty one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

import { HomeView } from '@/components/home/HomeContent';
import { weekDayLine } from '@/components/home/HomeCharts';
import { homeWeek, keepLastGood } from '@/lib/home-agents';
import { flaggedByDay, ruleBarParts, ruleBarTotal, weekChartDays, weekDayTotals, weekSum } from '@/lib/home-week-chart';
import { hourTotals, localTodayStart, todayTotals } from '@/lib/home';
import { ruleOutcomes } from '@/lib/home-changes';
import { addDays, localDay } from '@/lib/runs';
import { tallyTotal } from '@/lib/governance';
import { fmtTokens } from '@/lib/format';
import { setViewerZone, startOfDay } from '@/lib/zone-time';
import type { AgentInfo, FleetHourlyDataPoint, FleetReport } from '@/lib/whiteroom/types';

afterEach(() => { setViewerZone(null); vi.useRealTimers(); });

const h = (hour: string, calls: number, costMicros = calls * 10_000, x: Partial<FleetHourlyDataPoint> = {}) => ({ hour, calls, costMicros, ...x }) as FleetHourlyDataPoint;
const NOW = Date.parse('2026-12-04T18:20:00Z');

describe('the week by day', () => {
  it('each day is the sum of its hourly rows, and in a whole-hour zone the days add up to the week', () => {
    setViewerZone('America/New_York');
    const since = startOfDay('2026-11-28');
    const hourly = [
      h('2026-11-28T04:00:00Z', 9), // before local midnight: not in the week
      h('2026-11-28T05:00:00Z', 2), h('2026-11-28T23:00:00Z', 3),
      h('2026-12-01T15:00:00Z', 40, 1_250_000), h('2026-12-01T16:00:00Z', 2, 0, { unpricedAttempts: 1 }),
      h('2026-12-04T05:00:00Z', 5), h('2026-12-04T17:00:00Z', 6),
    ];
    const days = weekDayTotals(hourly, since, localTodayStart(NOW));
    expect(days['2026-11-28']).toEqual({ calls: 5, costUsd: 0.05, partial: false });
    expect(days['2026-12-01']).toEqual({ calls: 42, costUsd: 1.25, partial: true });
    expect(days['2026-11-27']).toBeUndefined();
    // Today's hours are the tiles' (todayTotals), not an earlier day's.
    expect(days['2026-12-04']).toBeUndefined();
    const today = todayTotals(hourly, NOW);
    expect(today.calls).toBe(11);
    const week = hourTotals(hourly, since);
    expect(Object.values(days).reduce((n, d) => n + d.calls, 0) + today.calls).toBe(week.calls);
    expect(Object.values(days).reduce((n, d) => n + d.costUsd, 0) + today.costUsd).toBeCloseTo(week.costUsd, 9);
    // homeWeek carries the same days beside the week's totals, and the day they stop before.
    const w = homeWeek(null, null, null, { hourly } as never, since, null, NOW);
    expect(w.days).toEqual(days);
    expect(w.daysBefore).toBe('2026-12-04');
    expect(w.calls).toBe(week.calls);
    // The chart's seven values add up to the week: each hour is counted once.
    const chart = weekChartDays({ days: w.days, daysBefore: w.daysBefore, today, now: NOW });
    expect(weekSum(chart, 'calls')).toBe(week.calls);
  });

  it('in a half-hour zone the hour that runs into today is counted once, as today', () => {
    setViewerZone('Asia/Kolkata');
    // India is UTC+5:30: Dec 4 starts at 18:30Z on Dec 3, so the 18:00Z hour (23:30 to 00:30 local) is the tiles' first hour of today.
    const now = Date.parse('2026-12-04T06:00:00Z');
    const since = startOfDay('2026-11-28');
    const hourly = [h('2026-12-03T17:00:00Z', 3), h('2026-12-03T18:00:00Z', 4), h('2026-12-03T19:00:00Z', 6)];
    const today = todayTotals(hourly, now);
    expect(today.calls).toBe(10);
    const w = homeWeek(null, null, null, { hourly } as never, since, null, now);
    expect(w.days!['2026-12-03'].calls).toBe(3);
    const chart = weekChartDays({ days: w.days, daysBefore: w.daysBefore, today, now });
    expect(chart.map((d) => d.calls)).toEqual([0, 0, 0, 0, 0, 3, 10]);
    expect(weekSum(chart, 'calls')).toBe(13);
    expect(weekSum(chart, 'calls')).toBe(w.calls);
    // Without the cut, yesterday would hold the 18:00Z hour too.
    expect(weekDayTotals(hourly, since)['2026-12-03'].calls).toBe(7);
  });

  it('after midnight, a day the last week read took as today is a gap until the next read, never 0', () => {
    setViewerZone('America/New_York');
    const chart = weekChartDays({ days: { '2026-12-02': { calls: 5, costUsd: 0, partial: false } }, daysBefore: '2026-12-03', today: { calls: 1, costUsd: 0 }, now: NOW });
    expect(chart.map((d) => d.calls)).toEqual([0, 0, 0, 0, 5, null, 1]);
  });

  it('in a half-hour zone an hour counts on the day it starts', () => {
    setViewerZone('Asia/Kolkata');
    // 18:00Z is 23:30 in India: the hour starts on Dec 3 and ends on Dec 4.
    const days = weekDayTotals([h('2026-12-03T18:00:00Z', 4), h('2026-12-03T19:00:00Z', 6)], 0);
    expect(days['2026-12-03'].calls).toBe(4);
    expect(days['2026-12-04'].calls).toBe(6);
  });

  it('a failed hourly read leaves the days out, and the next good read brings them back', () => {
    const none = homeWeek(null, null, null, null);
    expect('days' in none).toBe(false);
    const ok = { audit: false, scores: false, rules: false, hourly: false };
    const good = homeWeek(null, null, null, { hourly: [h('2026-12-01T15:00:00Z', 4)] } as never);
    expect(keepLastGood(good, none, { ...ok, hourly: true }).days).toEqual(good.days);
    expect(keepLastGood(good, none, { ...ok, hourly: true }).daysBefore).toBe(good.daysBefore);
    expect(keepLastGood(none, good, ok).days).toEqual(good.days);
  });
});

describe('the 7 days the charts draw', () => {
  it('ends on today’s own figures; earlier days come from the week read, 0 for a day without rows', () => {
    setViewerZone('America/New_York');
    const days = weekChartDays({
      days: { '2026-12-01': { calls: 42, costUsd: 1.25, partial: true }, '2026-12-04': { calls: 999, costUsd: 99, partial: false } },
      today: { calls: 173, costUsd: 2.37, partial: false }, flaggedDays: { '2026-12-01': 2, '2026-12-04': 9 }, flaggedToday: 3, now: NOW,
    });
    expect(days.map((d) => d.day)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    expect(days.map((d) => d.label)).toEqual(['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    expect(days[6]).toMatchObject({ isToday: true, title: 'Fri, Dec 4', calls: 173, costUsd: 2.37, flagged: 3 });
    expect(days[3]).toMatchObject({ calls: 42, costUsd: 1.25, partial: true, flagged: 2 });
    expect(days[0]).toMatchObject({ calls: 0, costUsd: 0, flagged: 0 });
    expect(weekSum(days, 'calls')).toBe(215);
  });

  it('shows what is unknown as a gap, never 0', () => {
    const days = weekChartDays({ days: undefined, today: null, flaggedDays: null, flaggedToday: null, now: NOW });
    expect(days.every((d) => d.calls === null && d.costUsd === null && d.flagged === null)).toBe(true);
    expect(weekSum(days, 'calls')).toBeNull();
    // A failed 7-day read hides the earlier dots only.
    const today = weekChartDays({ days: {}, today: { calls: 1, costUsd: 0 }, flaggedDays: null, flaggedToday: 2, now: NOW });
    expect(today.map((d) => d.flagged)).toEqual([null, null, null, null, null, null, 2]);
  });

  it('after midnight, a day the flagged read took as today is unknown until the next read: no dot, no 0', () => {
    setViewerZone('America/New_York');
    // Read on Dec 3 (its today); now it is Dec 4 and the week poll hasn't run again.
    const o = { days: {}, today: { calls: 1, costUsd: 0 }, flaggedDays: { '2026-12-01': 2, '2026-12-03': 1 }, flaggedToday: 0, now: NOW };
    const stale = weekChartDays({ ...o, flaggedBefore: '2026-12-03' });
    expect(stale.map((d) => d.flagged)).toEqual([0, 0, 0, 2, 0, null, 0]);
    // The next read, made today, covers yesterday.
    expect(weekChartDays({ ...o, flaggedBefore: '2026-12-04' }).map((d) => d.flagged)).toEqual([0, 0, 0, 2, 0, 1, 0]);
    // On screen: the unknown day has no dot, and Table view and the day line say nothing of flagged runs for it.
    const day = stale[5];
    expect(weekDayLine(day)).toBe('Thu, Dec 3 · 0 calls');
    expect(weekDayLine(stale[3])).toBe('Tue, Dec 1 · 0 calls · 2 flagged');
  });

  it('hides the dots when the engine can’t count flagged runs', () => {
    expect(flaggedByDay(null)).toBeNull();
    expect(flaggedByDay({ unsupported: true })).toBeNull();
    expect(flaggedByDay({ fleetId: 'f', days: [{ day: '2026-12-01', runs: 4, flagged: 1 }], flaggedUnavailable: true })).toBeNull();
    expect(flaggedByDay({ fleetId: 'f', days: [{ day: '2026-12-01', runs: 4 }] })).toBeNull();
    expect(flaggedByDay({ fleetId: 'f', days: [{ day: '2026-12-01', runs: 4, flagged: 1 }] })).toEqual({ '2026-12-01': 1 });
    expect(flaggedByDay({ fleetId: 'f', days: [] })).toEqual({});
  });
});

describe('an agent’s rule-activity bar', () => {
  it('acted plus would have acted is the caught total; cheaper model sits outside it', () => {
    const t = { blocks: 2, wouldBlocks: 9, paused: 3, stopped: 1, toldYou: 4, trimmed: 5, routed: 81 };
    const p = ruleBarParts(t);
    expect(p).toEqual({ acted: 15, wouldAct: 9, routed: 81 });
    expect(p.acted + p.wouldAct).toBe(tallyTotal(t));
    expect(ruleBarTotal(t)).toBe(tallyTotal(t) + 81);
    expect(ruleBarParts({ blocks: 0, wouldBlocks: 0 })).toEqual({ acted: 0, wouldAct: 0, routed: 0 });
  });
});

const REPORT: FleetReport = {
  fleetId: 'acme', agentCount: 2, holds: {},
  status: { working: [], resting: [], idle: ['code-reviewer', 'lead-agent'], handover_out: [] },
  totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
  energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: '$0', estimatedEnergySaved: '0 kWh', formula: '' },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
};
const agent = (agentId: string): AgentInfo => ({ agentId, status: 'idle', currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 0, minutesWorked: 0 } });
const RULES = { blocks: 2, wouldBlocks: 60, paused: 0, stopped: 0, toldYou: 1, routed: 7 };
const WEEK = {
  calls: 10, costUsd: 3.17, partial: false, rules: null,
  agents: { 'code-reviewer': { input: 412_000, saved: 225_800, rules: RULES }, 'lead-agent': { input: 1_364_000, saved: 61_000, rules: { blocks: 0, wouldBlocks: 0, routed: 140 } } },
  days: {} as Record<string, { calls: number; costUsd: number; partial: boolean }>,
};
type Props = Parameters<typeof HomeView>[0];
const dom = (over: Partial<Props> = {}) => {
  const html = renderToStaticMarkup(createElement(HomeView, {
    report: REPORT, agents: [agent('code-reviewer'), agent('lead-agent')], changes: [], today: { calls: 173, costUsd: 2.37 }, failing: false, view: 'cards', onViewChange: () => {}, liveFeed: null,
    week: WEEK, flaggedToday: 2, ...over,
  }));
  const el = new Window().document.createElement('div');
  el.innerHTML = html;
  return el;
};
const text = (el: { textContent: string | null }) => (el.textContent ?? '').replace(/\s+/g, ' ');
const meters = (el: ReturnType<typeof dom>, name: string) => [...el.querySelectorAll('[role=meter]')].filter((m) => m.getAttribute('aria-label') === name);

describe('Overview charts beside their figures', () => {
  for (const view of ['cards', 'table'] as const) {
    it(`${view}: each bar reads the value in the words beside it`, () => {
      const el = dom({ view });
      const sent = meters(el, 'code-reviewer, input sent');
      expect(sent).toHaveLength(1);
      expect(sent[0].getAttribute('aria-valuetext')).toBe(fmtTokens(412_000));
      expect(sent[0].getAttribute('aria-valuemax')).toBe('1364000');
      expect(meters(el, 'code-reviewer, input saved, est.')[0].getAttribute('aria-valuetext')).toBe(fmtTokens(225_800));
      expect(meters(el, 'lead-agent, input sent')[0].getAttribute('aria-valuetext')).toBe(fmtTokens(1_364_000));
      const bar = [...el.querySelectorAll('.wr-split')].map((b) => b.getAttribute('aria-label') ?? '');
      // Its three parts are every count in the words, each as a share of this agent's own 70, whatever the busiest agent has.
      expect(bar).toHaveLength(2);
      const own = bar.find((b) => b.startsWith('code-reviewer'))!;
      expect(own).toBe('code-reviewer, control activity: Rule acted 3 (4%), Would have acted 60 (86%), Went to a cheaper model 7 (10%)');
      expect(bar.find((b) => b.startsWith('lead-agent'))).toContain('Went to a cheaper model 140 (100%)');
      // The bar's length is against the busiest agent's 140; it adds no tab stop.
      const fills = [...el.querySelectorAll('.wr-split')].map((b) => (b.parentElement as unknown as HTMLElement).getAttribute('style'));
      expect(fills.sort()).toEqual(['width:100%', 'width:50%']);
      expect([...el.querySelectorAll('.wr-split')].every((b) => !b.hasAttribute('tabindex'))).toBe(true);
      // The words stay on screen, in full.
      expect(text(el)).toContain(ruleOutcomes(RULES));
      expect(text(el)).toContain(view === 'cards' ? '412K input sent · 226K input saved · 2 blocked · 1 alert · 7 went to a cheaper model · 60 would have acted' : '412K226K2 blocked');
    });
  }

  it('the table cell’s top padding has room for the bar that sits in it (6px bar, 3px gap)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const globals = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
    const pad = globals.match(/\.wr-home-table td \{ padding: (\d+)px/);
    expect(pad).not.toBeNull();
    expect(Number(pad![1])).toBeGreaterThanOrEqual(12);
    const mod = readFileSync(join(__dirname, '../components/home/home-charts.module.css'), 'utf8');
    expect(mod).toContain('.bitBar { display: block; flex: none; width: 64px; height: 6px; }');
    expect(mod).toContain('bottom: calc(100% + 3px)');
    expect(mod).not.toContain('!important');
    expect(mod).not.toMatch(/margin-top:\s*-/);
  });

  it('the table keeps its eight columns', () => {
    const heads = [...dom({ view: 'table' }).querySelectorAll('.wr-home-table th')].map((t) => text(t));
    expect(heads).toEqual(['Agent', 'Status', 'Last run', 'Input sent', 'Input saved, est.', 'Control activity', 'Score', 'Actions']);
  });

  it('an agent with nothing known has no bar: — stays —', () => {
    const el = dom({ view: 'table', week: { ...WEEK, agents: {} } });
    expect(el.querySelectorAll('[role=meter], .wr-split')).toHaveLength(0);
    expect(text(el.querySelector('.wr-home-table tbody tr')!)).toContain('———');
  });

  it('This week sits above the agents, with Latest changes under them on a narrow pane, and today’s line is the tile’s and the fact line’s values', () => {
    const el = dom();
    const t = text(el);
    expect(t.indexOf('This week')).toBeLessThan(t.indexOf('Agents needing attention first'));
    expect(t.indexOf('Agents needing attention first')).toBeLessThan(t.indexOf('Latest changes'));
    expect(t).toContain('Model calls173');
    expect(t).toContain('· 173 calls · 2 flagged');
    expect(t).toContain('2 flagged runs today');
    // Seven bars' columns, today's dot only (no 7-day read here).
    expect(el.querySelectorAll('.wr-bars__col')).toHaveLength(7);
    expect(el.querySelectorAll('.wr-bars__mark')).toHaveLength(1);
    // The tile lines: Model calls and Spend only.
    expect([...el.querySelectorAll('.wr-trend')].map((x) => x.getAttribute('aria-label'))).toEqual(['Model calls per day, last 7 days: 173 in the last 7 days', 'Spend per day, last 7 days: $2.37 in the last 7 days']);
  });

  it('hides the flagged count and dots when today’s flagged runs are unknown', () => {
    const el = dom({ flaggedToday: null });
    expect(el.querySelectorAll('.wr-bars__mark')).toHaveLength(0);
    expect(text(el)).not.toContain('flagged');
  });

  it('its own states: loading, failed, and no calls this week; the tiles read as before in each', () => {
    const loading = dom({ week: null });
    expect(text(loading)).toContain('Loading This week…');
    const failed = dom({ week: { ...WEEK, days: undefined } });
    expect(text(failed)).toContain('Couldn’t load this week. Retrying…');
    const none = dom({ today: { calls: 0, costUsd: 0 } });
    expect(text(none)).toContain('No calls this week');
    // Today's read failing with nothing earlier: could not load, never "no calls" beside a tile that shows —.
    const noToday = dom({ today: null, todayFailing: true });
    expect(text(noToday)).toContain('Model calls—');
    expect(text(noToday)).toContain('Couldn’t load this week. Retrying…');
    expect(text(noToday)).not.toContain('No calls this week');
    // With earlier calls the bars draw, today as a gap.
    const gap = dom({ today: null, week: { ...WEEK, days: { [new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)]: { calls: 5, costUsd: 0, partial: false } } } });
    expect(gap.querySelectorAll('.wr-bars__col')).toHaveLength(7);
    expect(text(gap)).toContain('calls not loaded');
    for (const el of [loading, failed, none]) {
      expect(el.querySelectorAll('.wr-trend')).toHaveLength(0);
      expect(text(el)).toContain('Agents working0 / 2');
      expect(text(el)).toContain('Waiting');
    }
    expect(text(failed)).toContain('Model calls173');
    expect(text(none)).toContain('Model calls0no calls yet today');
  });

  it('a quiet week with a day not read yet (just after midnight, nothing failed) is loading, never "Couldn’t load"', () => {
    const quiet = { calls: 0, costUsd: 0 };
    // Every day read and at 0: empty.
    expect(text(dom({ today: quiet }))).toContain('No calls this week');
    // The week was last read yesterday: yesterday isn't in it yet. No read failed.
    const yesterday = addDays(localDay(), -1);
    const rolled = text(dom({ today: quiet, week: { ...WEEK, daysBefore: yesterday } }));
    expect(rolled).toContain('Loading This week…');
    expect(rolled).not.toContain('Couldn’t load this week');
    expect(rolled).not.toContain('No calls this week');
    // Today's figures not read yet for the new day, and that read hasn't failed.
    const waiting = text(dom({ today: null }));
    expect(waiting).toContain('Loading This week…');
    expect(waiting).not.toContain('Couldn’t load this week');
    // A read that did fail still says so: the week's own, or today's.
    expect(text(dom({ today: quiet, week: { ...WEEK, days: undefined } }))).toContain('Couldn’t load this week. Retrying…');
    expect(text(dom({ today: null, todayFailing: true }))).toContain('Couldn’t load this week. Retrying…');
  });

  it('an empty fleet list shows its empty copy and no bars', () => {
    const el = dom({ agents: [], week: { ...WEEK, agents: {} } });
    expect(text(el)).toContain('No agents connected yet.');
    expect(el.querySelectorAll('[role=meter], .wr-split')).toHaveLength(0);
  });
});

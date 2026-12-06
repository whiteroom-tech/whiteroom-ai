// Overview's charts (Dashboard UX spec C1): each chart value is the figure it
// sits beside, for the same input, a busy fleet and an empty one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

import { HomeView } from '@/components/home/HomeContent';
import { homeWeek, keepLastGood } from '@/lib/home-agents';
import { flaggedByDay, ruleBarParts, ruleBarTotal, weekChartDays, weekDayTotals, weekSum } from '@/lib/home-week-chart';
import { hourTotals } from '@/lib/home';
import { ruleOutcomes } from '@/lib/home-changes';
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
    const days = weekDayTotals(hourly, since);
    expect(days['2026-11-28']).toEqual({ calls: 5, costUsd: 0.05, partial: false });
    expect(days['2026-12-01']).toEqual({ calls: 42, costUsd: 1.25, partial: true });
    expect(days['2026-12-04'].calls).toBe(11);
    expect(days['2026-11-27']).toBeUndefined();
    const week = hourTotals(hourly, since);
    expect(Object.values(days).reduce((n, d) => n + d.calls, 0)).toBe(week.calls);
    expect(Object.values(days).reduce((n, d) => n + d.costUsd, 0)).toBeCloseTo(week.costUsd, 9);
    // homeWeek carries the same days beside the week's totals.
    const w = homeWeek(null, null, null, { hourly } as never, since);
    expect(w.days).toEqual(days);
    expect(w.calls).toBe(week.calls);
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
  agents: { 'code-reviewer': { input: 412_000, saved: 225_800, rules: RULES }, 'lead-agent': { input: 1_364_000, saved: 61_000 } },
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
      // One rule bar, for the agent with rule activity: its three parts are every count in the words.
      expect(bar).toHaveLength(1);
      expect(bar[0]).toContain('code-reviewer, rule activity: Rule acted 3 (');
      expect(bar[0]).toContain('Would have acted 60 (');
      expect(bar[0]).toContain('Went to a cheaper model 7 (');
      // The words stay on screen, in full.
      expect(text(el)).toContain(ruleOutcomes(RULES));
      expect(text(el)).toContain(view === 'cards' ? '412K input sent · 226K input saved · 2 blocked · 1 alert · 7 went to a cheaper model · 60 would have acted' : '412K226K2 blocked');
    });
  }

  it('the table keeps its eight columns', () => {
    const heads = [...dom({ view: 'table' }).querySelectorAll('.wr-home-table th')].map((t) => text(t));
    expect(heads).toEqual(['Agent', 'Status', 'Last run', 'Input sent', 'Input saved, est.', 'Rule activity', 'Score', 'Actions']);
  });

  it('an agent with nothing known has no bar: — stays —', () => {
    const el = dom({ view: 'table', week: { ...WEEK, agents: {} } });
    expect(el.querySelectorAll('[role=meter], .wr-split')).toHaveLength(0);
    expect(text(el.querySelector('.wr-home-table tbody tr')!)).toContain('———');
  });

  it('This week sits below the agents and above Latest changes, and today’s line is the tile’s and the fact line’s values', () => {
    const el = dom();
    const t = text(el);
    expect(t.indexOf('Agents needing attention first')).toBeLessThan(t.indexOf('This week'));
    expect(t.indexOf('This week')).toBeLessThan(t.indexOf('Latest changes'));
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
    for (const el of [loading, failed, none]) {
      expect(el.querySelectorAll('.wr-trend')).toHaveLength(0);
      expect(text(el)).toContain('Agents working0 / 2');
      expect(text(el)).toContain('Waiting');
    }
    expect(text(failed)).toContain('Model calls173');
    expect(text(none)).toContain('Model calls0no calls yet today');
  });

  it('an empty fleet list shows its empty copy and no bars', () => {
    const el = dom({ agents: [], week: { ...WEEK, agents: {} } });
    expect(text(el)).toContain('No agents connected yet.');
    expect(el.querySelectorAll('[role=meter], .wr-split')).toHaveLength(0);
  });
});

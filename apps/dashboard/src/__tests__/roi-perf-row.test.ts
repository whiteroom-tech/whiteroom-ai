// Performance → Cost's business case row (Agent ROI MVP spec Rev 2.0 §6, §7, §13): its marker is
// read once on the server, owner-scoped, behind WR_ROI_PERF_LINE and the planner; the row says
// the newest plan's headline (quality first, "cash unknown" never $0) or a quiet invitation, and
// nothing at all when off. It sits after Cost prediction and changes nothing else in the card.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const who = vi.hoisted(() => ({ userId: 'u1' as string | null }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/performance' }));
const store = vi.hoisted(() => ({ listPlans: vi.fn() }));
vi.mock('@/lib/roi/store', () => ({ listPlans: store.listPlans }));
vi.mock('@/lib/plan-retention', () => ({ planRetentionDays: async () => 30 }));
// Every Link's props, to check that none of the row's links prefetch.
const links = vi.hoisted(() => ({ seen: [] as Array<Record<string, unknown>> }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: (p: Record<string, unknown>) => { links.seen.push(p); const { prefetch: _p, ...rest } = p; return createElement('a', rest); } };
});
vi.mock('@/lib/diagnosis/useDiagnosis', () => ({ useDiagnosis: () => ({ data: null, state: 'unavailable', run: 'idle', justRan: false, refresh: async () => {}, checkNow: async () => false }) }));
vi.mock('@/components/performance/UnusualBehaviour', async (orig) => ({
  ...(await orig<typeof import('@/components/performance/UnusualBehaviour')>()),
  useFlaggedRuns: () => ({ runs: [], truncated: false, failed: false, loading: false, days: [] }),
}));

const { planHeadline } = await import('@/lib/roi/headline');
const { businessCaseMarker } = await import('@/lib/roi/perf-marker');
const { BusinessCaseRow } = await import('@/components/business-case/BusinessCaseRow');
const { IndexView } = await import('@/app/(citadel)/performance/_components/IndexView');
const { default: PerformanceRoute } = await import('@/app/(citadel)/performance/page');
const { scenarioFrom } = await import('@/lib/roi/plan');

const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const scen = (o: object = {}) => ({ ...scenarioFrom({ ...EST }), ...o });
const AT = '2026-12-15T15:00:00.000Z';
const stored = (id: string, title: string, scenarios: unknown[], unreadable = false) => ({ id, title, workflow: 'claims', scenarios, revision: 1, createdAt: AT, updatedAt: AT, ...(unreadable && { unreadable: true }) });
const ID = '00000000-0000-4000-8000-000000000001';
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

beforeEach(() => {
  who.userId = 'u1';
  vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); vi.stubEnv('WR_ROI_PERF_LINE', 'on');
  store.listPlans.mockReset().mockResolvedValue({ plans: [], next: null });
  links.seen = [];
});
afterEach(() => vi.unstubAllEnvs());

describe('the headline (expected scenario)', () => {
  it('cash known: year-one cash and the payback month', () => {
    expect(planHeadline(scen({ monthlyLaborReductionCents: 750000 }))).toEqual({ line: '+$18,000 year one · pays back month 6', tag: null });
  });
  it('a blank spending change: the hours, and "cash unknown", never $0', () => {
    const h1 = planHeadline(scen());
    expect(h1).toEqual({ line: '300 staff hours a month · cash unknown', tag: null });
    expect(h1.line).not.toContain('$0');
    expect(planHeadline(scen({ estimate: { ...EST, afterMin100: 1500 } })).line).toBe('150 more staff hours a month · cash unknown');
  });
  it('falling quality leads, even when the cash is good', () => {
    expect(planHeadline(scen({ monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9450 })))
      .toEqual({ line: 'accepted cases fall from 95% to 94.5%', tag: 'review_quality' });
    // A fall smaller than one decimal shows two, never 'from 94.5% to 94.5%'.
    expect(planHeadline(scen({ acceptanceBeforeBps: 9451, acceptanceAfterBps: 9449 })).line).toBe('accepted cases fall from 94.51% to 94.49%');
    // Steady or rising acceptance doesn't change the line.
    expect(planHeadline(scen({ monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9500 })).tag).toBeNull();
  });
  it('a loss, and no setup to recover', () => {
    expect(planHeadline(scen({ monthlyLaborReductionCents: 100000 })).line).toBe('−$60,000 year one · doesn’t pay back in 12 months');
    expect(planHeadline(scen({ estimate: { ...EST, setupCents: 0 }, monthlyLaborReductionCents: 750000 })).line).toBe('+$36,000 year one · no setup to recover');
  });
});

describe('the marker, read on the server', () => {
  it('off unless WR_ROI_PERF_LINE and the planner are both on; nothing is read while off', async () => {
    for (const [env, value] of [['WR_ROI_PERF_LINE', ''], ['WR_ROI_PLANNER', ''], ['FREE_PLAN', 'invite']] as const) {
      vi.stubEnv(env, value);
      expect(await businessCaseMarker()).toBeNull();
      vi.unstubAllEnvs();
      vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); vi.stubEnv('WR_ROI_PERF_LINE', 'on');
    }
    expect(store.listPlans).not.toHaveBeenCalled();
  });
  it('no session: nothing', async () => {
    who.userId = null;
    expect(await businessCaseMarker()).toBeNull();
    expect(store.listPlans).not.toHaveBeenCalled();
  });
  it('reads only the signed-in person’s plans (§7)', async () => {
    who.userId = 'owner-7';
    await businessCaseMarker();
    expect(store.listPlans).toHaveBeenCalledTimes(1);
    expect(store.listPlans.mock.calls[0][0]).toBe('owner-7');
  });
  it('no plans: the invitation', async () => {
    expect(await businessCaseMarker()).toEqual({ kind: 'none' });
  });
  it('the newest readable plan, as a headline only: no inputs leave the server', async () => {
    store.listPlans.mockResolvedValue({ plans: [stored('x', 'Broken', [], true), stored(ID, 'Claims business case', [scen({ monthlyLaborReductionCents: 750000, notes: 'private note' })])], next: null });
    const m = await businessCaseMarker();
    expect(m).toEqual({ kind: 'plan', id: ID, title: 'Claims business case', line: '+$18,000 year one · pays back month 6', tag: null });
    expect(JSON.stringify(m)).not.toMatch(/private note|monthlyCases|rateCents|estimate/);
  });
  it('reads every plan the person can keep, so an older readable one is found', async () => {
    const broken = Array.from({ length: 7 }, (_, i) => stored(`b${i}`, `Broken ${i}`, [], true));
    store.listPlans.mockResolvedValue({ plans: [...broken, stored(ID, 'Older case', [scen()])], next: null });
    expect(await businessCaseMarker()).toMatchObject({ kind: 'plan', id: ID, title: 'Older case' });
    expect(store.listPlans.mock.calls[0][1]).toEqual({ limit: 20 });
  });
  it('plans exist but none can be read: no row, never the invitation', async () => {
    store.listPlans.mockResolvedValue({ plans: [stored('a', 'Broken', [], true), stored('b', 'Also broken', [], true)], next: null });
    expect(await businessCaseMarker()).toBeNull();
  });
  it('a failed read: no row, nothing about the plan logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.listPlans.mockRejectedValue(new Error('db down'));
    expect(await businessCaseMarker()).toBeNull();
    expect(warn.mock.calls.flat().join(' ')).not.toContain('u1');
    warn.mockRestore();
  });
});

describe('the Performance route hands the marker down once, with the first render', () => {
  const pageProps = (el: ReactElement) => {
    let found: Record<string, unknown> | null = null;
    const walk = (n: unknown) => {
      if (!isValidElement(n)) return;
      const p = n.props as Record<string, unknown>;
      if ('retentionDays' in p) { found = p; return; }
      const c = p.children; (Array.isArray(c) ? c : [c]).forEach(walk);
    };
    walk(el);
    return found!;
  };
  it('on: the marker; off: null', async () => {
    expect(pageProps(await PerformanceRoute())).toMatchObject({ retentionDays: 30, businessCase: { kind: 'none' } });
    vi.stubEnv('WR_ROI_PERF_LINE', '');
    expect(pageProps(await PerformanceRoute())).toMatchObject({ businessCase: null });
  });
});

describe('the row', () => {
  const row = (marker: Parameters<typeof BusinessCaseRow>[0]['marker']) => renderToStaticMarkup(h(BusinessCaseRow, { marker }));
  it('off: nothing at all', () => {
    expect(row(null)).toBe('');
    expect(row(undefined)).toBe('');
  });
  it('no plan: one quiet line to the business cases', () => {
    const html = row({ kind: 'none' });
    expect(text(html)).toBe('Is your AI agent paying for itself? Calculate ROI →');
    expect(html).toContain('href="/business-case"');
  });
  it('a plan: its title and headline, and View to the plan; quality adds Review quality', () => {
    const html = row({ kind: 'plan', id: ID, title: 'Claims business case', line: '+$18,000 year one · pays back month 6', tag: null });
    expect(text(html)).toBe('Business case Claims business case : +$18,000 year one · pays back month 6 View →');
    expect(html).toContain(`href="/business-case/${ID}"`);
    expect(html).not.toContain('Review quality');
    expect(text(row({ kind: 'plan', id: ID, title: 'Claims business case', line: 'accepted cases fall from 95% to 94%', tag: 'review_quality' }))).toContain('accepted cases fall from 95% to 94% Review quality View →');
  });
  it('its links never prefetch: nothing is sent on load or hover (T10)', () => {
    row({ kind: 'none' });
    row({ kind: 'plan', id: ID, title: 'T', line: 'l', tag: null });
    expect(links.seen).toHaveLength(2);
    expect(links.seen.every((p) => p.prefetch === false)).toBe(true);
  });
});

describe('in the Cost card (P7: only the one row added)', () => {
  const DATA = {
    fleetId: 'f1', period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
    summary: { totalCalls: 99, totalCost: 912_000, avgLatencyMs: 1900, errorRate: 0, models: [{ model: 'claude-haiku-4-5', calls: 99, costMicros: 912_000, inputTokens: 1, outputTokens: 1 }] },
    recommendations: [], priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
  };
  const props = (o: object = {}) => ({
    data: DATA, hourlyData: { hourly: [] }, auditFailed: false, govSavings: null, govCounts: null, savingsDays: null, agentIds: [], rangeLabel: 'last 24 h', fleetId: 'f1', authKey: 'k',
    onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: async () => 'done', feedbackLoading: null, feedbackError: null, ...o,
  });
  const view = (o: object = {}) => renderToStaticMarkup(h(IndexView, props(o) as never));
  const cost = (html: string) => html.slice(html.indexOf('id="perf-cost"'), html.indexOf('agent-health-heading'));

  it('after Cost prediction, inside the Cost card', () => {
    const html = cost(view({ businessCase: { kind: 'plan', id: ID, title: 'Claims business case', line: '+$18,000 year one · pays back month 6', tag: null } }));
    const at = ['Savings', 'Spend by model', 'Cost prediction'].map((l) => html.indexOf(`<span>${l}</span>`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(html.indexOf('wr-bcrow')).toBeGreaterThan(at[2]);
  });
  it('off: the page is exactly as before, with no gap', () => {
    const before = view();
    expect(view({ businessCase: null })).toBe(before);
    expect(before).not.toContain('wr-bcrow');
    // On, the only difference is the one row.
    const on = view({ businessCase: { kind: 'none' } });
    expect(on.replace(/<div class="wr-pcard wr-bcrow">.*?Calculate ROI →<\/a><\/span><\/div>/, '')).toBe(before);
  });
});

// @vitest-environment happy-dom
// Performance › Rules › By rule opens when an Enforce rule acted (useRowOpen). Each refresh first has the audit log's
// counts (no paused, stopped or alerted) and then the engine's durable rule_actions: the page keeps the last durable
// counts for the same range until the new ones land, so "acted" never flips off and on, and a By rule the viewer
// closed stays closed through the polls.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/performance',
}));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f-poll', authKey: 'k', resetSession: vi.fn() }) }));
const api = vi.hoisted(() => ({ actions: vi.fn(), audits: 0, auditDown: false }));
const TODAY = new Date().toISOString().slice(0, 10);
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  performanceIndex: async () => ({
    fleetId: 'f-poll', period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
    summary: { totalCalls: 9, totalCost: 1000, avgLatencyMs: 900, errorRate: 0, models: [] }, recommendations: [], priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
  }),
  performanceFleetHourly: async () => ({ hourly: [] }),
  // The audit log: a rule would have acted (Watch), nothing paused, stopped or alerted.
  auditSummary: async () => {
    api.audits++;
    if (api.auditDown) throw new Error('audit_summary unavailable');
    return {
    fleetId: 'f-poll', savingsBuckets: [{ day: TODAY, agent: 'scout', used: 1000, tasks: 1, handovers: 0, handoverSaved: 0, offloadSaved: 0 }],
    governance: { blocks: 0, wouldBlocks: 3, byAgent: {}, byRule: { loop_breaker: { blocks: 0, wouldBlocks: 3 } } },
    };
  },
  performanceCostForecast: async () => ({}),
  governanceList: async () => ({ rules: [] }),
  performanceRecommendationsList: async () => ({ recommendations: [], cursor: null, total: 0 }),
  ruleActions: api.actions,
}));

const { PerformancePage } = await import('@/app/(citadel)/performance/_components/PerformancePage');

// The engine's durable counts: an Enforce rule stopped two runs.
const DURABLE = { fleetId: 'f-poll', totals: { blocked: 0, paused: 0, stopped: 2, toldYou: 0, wouldAct: 3 }, byAgent: {} };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
  // Each read of rule_actions lands a second after the rest, so the page renders the audit log's counts in between.
  api.actions.mockReset();
  api.audits = 0;
  api.auditDown = false;
  api.actions.mockImplementation(() => new Promise((r) => setTimeout(() => r(DURABLE), 1000)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const byRule = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('button.wr-disc')].find((b) => b.textContent!.includes('By rule'));

describe('Performance › By rule through the polls', () => {
  it('opens when an Enforce rule acted; closed by the viewer, two refreshes don’t reopen it', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(PerformancePage, {})); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await vi.waitFor(() => expect(byRule(el)?.getAttribute('aria-expanded')).toBe('true'));
    await act(async () => { byRule(el)!.click(); });
    expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
    const reads = api.actions.mock.calls.length;
    for (let i = 1; i <= 2; i++) {
      // A refresh is due every 5 minutes (checked each minute): step until its reads go out. The audit log's counts
      // have landed; rule_actions is still on its way.
      while (api.actions.mock.calls.length < reads + i) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(byRule(el)!.textContent).toContain('Blocked, paused or stopped 2');
      expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
    }
    expect(api.actions.mock.calls.length).toBeGreaterThanOrEqual(reads + 2);
    act(() => root.unmount());
    el.remove();
  });

  it('closed by the viewer, a failed read keeps the last counts, so the next good read doesn’t reopen it', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(PerformancePage, {})); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await vi.waitFor(() => expect(byRule(el)?.getAttribute('aria-expanded')).toBe('true'));
    await act(async () => { byRule(el)!.click(); });
    expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
    // The next refresh can't read the audit log.
    api.auditDown = true;
    const audits = api.audits;
    while (api.audits < audits + 1) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(byRule(el)!.textContent).toContain('Blocked, paused or stopped 2');
    expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
    // The one after reads it again: nothing new acted, so By rule stays closed.
    api.auditDown = false;
    const reads = api.actions.mock.calls.length;
    while (api.actions.mock.calls.length < reads + 1) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(byRule(el)!.getAttribute('aria-expanded')).toBe('false');
    act(() => root.unmount());
    el.remove();
  });
});

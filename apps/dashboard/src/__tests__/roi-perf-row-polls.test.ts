// @vitest-environment happy-dom
// Agent ROI MVP §11 T10: the business case row adds no request to Performance and Cost. With
// the row on (a plan, or the invitation) and off, the page's load, five 5-minute polls, a
// hover on the row and a first click on it send no ROI or business case request, and the
// row stays as the server gave it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/performance',
}));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1', authKey: 'k', resetSession: vi.fn() }) }));
const api = vi.hoisted(() => ({ index: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  performanceIndex: api.index, performanceFleetHourly: async () => ({ hourly: [] }), auditSummary: async () => null,
  performanceCostForecast: async () => ({}), governanceList: async () => ({ rules: [] }),
  performanceRecommendationsList: async () => ({ recommendations: [], cursor: null, total: 0 }), ruleActions: async () => ({ unsupported: true }),
}));
// The row's link, as a plain anchor whose click goes nowhere (no navigation in the test).
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ prefetch: _p, ...rest }: Record<string, unknown>) => createElement('a', { ...rest, onClick: (e: Event) => e.preventDefault() }) };
});

const { PerformancePage } = await import('@/app/(citadel)/performance/_components/PerformancePage');

const INDEX = {
  fleetId: 'f1', period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
  summary: { totalCalls: 99, totalCost: 912_000, avgLatencyMs: 1900, errorRate: 0, models: [] }, recommendations: [],
  priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
};
const PLAN = { kind: 'plan', id: '00000000-0000-4000-8000-000000000001', title: 'Claims business case', line: '+$18,000 year one · pays back month 6', tag: null } as const;
const fetchMock = vi.fn(async () => new Response('{}', { status: 503 }));
/** Every URL the page asked for, through fetch, that names the ROI API or a business case. */
const roiRequests = () => fetchMock.mock.calls.map((c) => String((c as unknown[])[0])).filter((u) => /\/api\/roi|business-case/.test(u));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  api.index.mockReset().mockResolvedValue(INDEX);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const LINKED = { kind: 'linked', id: '00000000-0000-4000-8000-000000000001', title: 'Claims intake', line: 'Nov: $7.45 per accepted case (plan $7.45)', tag: null } as const;

describe('T10: no request for the business case row', () => {
  const cases = [
    ['a plan', PLAN, null], ['the invitation', { kind: 'none' }, null], ['off', null, null],
    // Monthly actuals: the current fleet (f1) is tracked; another fleet's line isn't used.
    ['a linked fleet', PLAN, { f1: LINKED, f2: { ...LINKED, title: 'Other fleet' } }],
  ] as const;
  for (const [name, marker, linkedCases] of cases) {
    it(`${name}: load, five polls, hover and a first click send nothing for it`, async () => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => { root.render(h(PerformancePage, { businessCase: marker, linkedCases })); });
      await vi.waitFor(() => expect(el.querySelector('#perf-cost')).not.toBeNull());
      const row = el.querySelector('.wr-bcrow');
      expect(!!row).toBe(marker !== null);
      if (linkedCases) expect(row!.textContent).toContain('Claims intake · Nov: $7.45 per accepted case');
      const reads = api.index.mock.calls.length;
      // Five 5-minute polls (the page reads every minute too; more ticks only make the check stricter).
      await act(async () => { await vi.advanceTimersByTimeAsync(5 * 5 * 60_000 + 1000); });
      expect(api.index.mock.calls.length).toBeGreaterThan(reads);
      if (row) {
        const link = row.querySelector('a')!;
        await act(async () => {
          link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          link.dispatchEvent(new MouseEvent('mouseenter'));
          link.dispatchEvent(new FocusEvent('focus'));
          link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        });
        // The row is what the server gave, unchanged by the polls.
        expect(el.querySelector('.wr-bcrow')!.textContent).toBe(row.textContent);
      }
      expect(roiRequests()).toEqual([]);
      await act(async () => root.unmount());
      el.remove();
    });
  }
});

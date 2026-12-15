// "Saved by WhiteRoom" on Performance adds up as the bill does: smaller
// context plus the caching WhiteRoom added, day by day.
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cacheSavedTotal, routeWatchTotal, savedByDay } from '@/lib/analytics-metrics';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

describe('savedByDay', () => {
  it('adds each day\'s cache savings to its smaller-context savings, once', () => {
    expect(savedByDay(
      [{ day: '2026-10-26', usdMicros: 100 }, { day: '2026-10-27', usdMicros: 50 }],
      [{ day: '2026-10-27', usdMicros: 5 }, { day: '2026-10-28', usdMicros: 7 }],
    )).toEqual({ '2026-10-26': 100, '2026-10-27': 55, '2026-10-28': 7 }); // a cache-only day counts too
  });
  it('is smaller context alone on an engine without the cache split', () => {
    expect(savedByDay([{ day: '2026-10-26', usdMicros: 100 }])).toEqual({ '2026-10-26': 100 });
  });
});

describe('cacheSavedTotal', () => {
  it('sums the days, or is null when the engine doesn\'t split them', () => {
    expect(cacheSavedTotal([{ usdMicros: 3, unpricedReadTokens: 0 }, { usdMicros: 4, unpricedReadTokens: 9 }])).toEqual({ micros: 7, unpricedReadTokens: 9 });
    expect(cacheSavedTotal([])).toEqual({ micros: 0, unpricedReadTokens: 0 });
    expect(cacheSavedTotal(undefined)).toBeNull();
  });
});

describe('Performance › Saved by WhiteRoom', async () => {
  const { IndexView } = await import('@/app/(citadel)/performance/_components/IndexView');
  const data = {
    fleetId: 'f1', period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
    summary: { totalCalls: 1, totalCost: 0, avgLatencyMs: null, errorRate: 0, models: [], cache: { freshInputTokens: 0, readTokens: 0, writeTokens: 0, readSavedMicros: 900_000, writePremiumMicros: 0, unpricedReadTokens: 0 } },
    recommendations: [], priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
  };
  const saved = (cacheSaved: object | null, more: object = {}) => renderToStaticMarkup(h(IndexView, {
    data, hourlyData: { hourly: [] }, auditFailed: false, govSavings: { tokensSaved: 10, costSaved: 1, partial: false }, govCounts: null,
    // Savings open: Saved in total is inside that closed row.
    savingsDays: null, agentIds: null, rangeLabel: 'last 24 h', fleetId: 'f1', authKey: 'k', cacheSaved, startOpen: true, ...more,
    onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: async () => 'done', feedbackLoading: null, feedbackError: null,
  } as never)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('adds the per-day cache figures (what billing sums), not the range\'s own', () => {
    expect(saved({ micros: 500_000, unpricedReadTokens: 0 })).toMatch(/Saved by WhiteRoom \$1\.50/);
  });
  it('with routed calls, Saved in total adds Model routing to the same figure the card shows; without them the row is absent', () => {
    const routeWatch = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, routed: { calls: 10, unpricedCalls: 0, baselineMicros: 9_000_000, costMicros: 3_000_000 } };
    const page = saved({ micros: 500_000, unpricedReadTokens: 0 }, { routeWatch });
    expect(page).toMatch(/Saved by WhiteRoom \$1\.50/);
    expect(page).toContain('Saved in total $7.50 · $1.50 from less input sent and caching · $6.00 from Model routing (estimate)');
    expect(saved({ micros: 500_000, unpricedReadTokens: 0 })).not.toContain('Saved in total');
    // (The Rules rows name the total in their captions; the row itself is the one with a figure.)
    // The figures couldn't be read: no total made from half of them.
    expect(saved({ micros: 500_000, unpricedReadTokens: 0 }, { routeWatch, auditFailed: true })).not.toMatch(/Saved in total [−$]/);
  });
  it('falls back to the range\'s cache figure on an engine without the split', () => {
    expect(saved(null)).toMatch(/Saved by WhiteRoom \$1\.90/);
  });
});

describe('routeWatchTotal', () => {
  const day = (over: Partial<{ applied: boolean; calls: number; unpricedCalls: number; baselineMicros: number; costMicros: number; failedCalls: number; refusedCalls: number }>) => ({ day: '2026-11-20', applied: false, calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, ...over });
  it('carries the comparison of models when there is one, also when the per-day rows couldn’t be read', () => {
    const agreement = [{ fromModel: 'a', toModel: 'b', sameCalls: 3, sameTools: 0, differentTools: 1, oneText: 0, bothText: 0, costMicros: 10 }];
    expect(routeWatchTotal(undefined, undefined, agreement)).toMatchObject({ calls: 0, agreement });
    expect(routeWatchTotal([], undefined, agreement)).toMatchObject({ agreement });
    expect(routeWatchTotal(undefined, undefined, [])).toBeNull();
    expect(routeWatchTotal([], undefined, [])).not.toHaveProperty('agreement');
  });

  it('adds up the range’s Watch days, and the routed ones apart', () => {
    expect(routeWatchTotal([
      day({ calls: 30, unpricedCalls: 2, baselineMicros: 9_000_000, costMicros: 4_500_000 }),
      day({ calls: 11, unpricedCalls: 1, baselineMicros: 3_400_000, costMicros: 1_700_000 }),
      day({ applied: true, calls: 100, baselineMicros: 50_000_000, costMicros: 25_000_000 }),
    ])).toEqual({ calls: 41, unpricedCalls: 3, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: { calls: 100, unpricedCalls: 0, baselineMicros: 50_000_000, costMicros: 25_000_000 } });
  });
  it('adds up the routed calls that got no answer or were refused, only where the engine counts them', () => {
    const total = routeWatchTotal([day({ applied: true, calls: 5, failedCalls: 2, refusedCalls: 1 }), day({ applied: true, calls: 3, failedCalls: 1 }), day({ calls: 9, failedCalls: 7 })]);
    expect(total?.routed).toMatchObject({ calls: 8, failedCalls: 3, refusedCalls: 1 });
    expect(total).not.toHaveProperty('failedCalls');
    expect(routeWatchTotal([day({ applied: true, calls: 5 })])?.routed).not.toHaveProperty('failedCalls');
  });
  it('carries the measured comparison when the engine sends one', () => {
    const net = { routed: { periods: 40, calls: 400, costMicros: 28_000_000 }, control: { periods: 30, calls: 300, costMicros: 30_000_000 }, unpricedPeriods: 0, savedMicros: 12_000_000 };
    expect(routeWatchTotal([], net)?.net).toEqual(net);
    expect(routeWatchTotal([])).not.toHaveProperty('net');
    // The per-day rows weren't read: the comparison still shows, with no calls beside it.
    expect(routeWatchTotal(undefined, net)).toEqual({ calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, net });
  });
  it('is nothing routed for an empty list, and unknown when the engine sent none', () => {
    expect(routeWatchTotal([])).toEqual({ calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, routed: { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 } });
    expect(routeWatchTotal(undefined)).toBeNull();
  });
});

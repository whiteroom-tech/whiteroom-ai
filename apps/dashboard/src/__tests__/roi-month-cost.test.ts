import { beforeEach, describe, expect, it, vi } from 'vitest';

// A month's agent cost from the engine (Agent ROI MVP spec Rev 2.0 §6, T9): the linked agents'
// costMicros over exactly the month's window, labelled partial for unpriced or dropped calls
// and for days past the fleet's history, and never a number from an answer for some other
// window (an engine that reads performance_agents_totals only by hours_back), from a failed
// agent, or from a failed read.

vi.mock('server-only', () => ({}));
const api = vi.hoisted(() => ({ totals: vi.fn(), hourly: vi.fn(), report: vi.fn(), recent: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  performanceAgentsTotalsWindow: api.totals, performanceFleetHourly: api.hourly, fleetReport: api.report, performanceAgentsRecent: api.recent,
}));

const { readMonthCost, fleetAgentIds } = await import('@/lib/roi/month-cost');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');

const FROM = '2026-11-01T00:00:00.000Z', TO = '2026-12-01T00:00:00.000Z';
const NOW = Date.UTC(2026, 11, 15, 12);
const agent = (agentId: string, costMicros: number, extra: object = {}) => ({ agentId, totals: { calls: 10, costMicros, ...extra } });
const totals = (agents: unknown[], start = FROM, end = TO) => ({ fleetId: 'f', period: { start, end }, agents });
const hour = (o: object = {}) => ({ hour: FROM, calls: 1, costMicros: 1, unpricedAttempts: 0, missingSpendBoundMicros: 0, unboundedAttempts: 0, droppedAttempts: 0, ...o });
const read = () => readMonthCost('fleet-a', 'tok-placeholder', ['a1', 'a2'], '2026-11', NOW);

beforeEach(() => {
  api.totals.mockReset().mockResolvedValue(totals([agent('a1', 40_000_000, { unpricedAttempts: 0 }), agent('a2', 21_200_000, { unpricedAttempts: 0 })]));
  api.hourly.mockReset().mockResolvedValue({ fleetId: 'f', period: { start: FROM, end: TO }, hourly: [hour()] });
  api.report.mockReset();
  api.recent.mockReset().mockResolvedValue({ agents: [] });
});

describe('readMonthCost', () => {
  it('sums the linked agents over the month’s window, with the token, complete', async () => {
    expect(await read()).toEqual({ kind: 'ok', costMicros: BigInt(61_200_000), partial: null });
    expect(api.totals).toHaveBeenCalledWith('fleet-a', ['a1', 'a2'], { from: new Date(FROM), to: new Date(TO) }, 'tok-placeholder');
    expect(api.hourly).toHaveBeenCalledWith('fleet-a', undefined, 'tok-placeholder', { from: new Date(FROM), to: new Date(TO) });
  });
  it('an answer for another window (an engine that reads only hours_back) is unavailable, never its figure', async () => {
    api.totals.mockResolvedValue(totals([agent('a1', 5), agent('a2', 5)], '2026-12-14T13:00:00.000Z', '2026-12-15T13:00:00.000Z'));
    expect(await read()).toEqual({ kind: 'unavailable' });
  });
  it('agents are matched by id, in any order; a duplicate or a stranger in place of one asked is unavailable', async () => {
    api.totals.mockResolvedValue(totals([agent('a2', 21_200_000, { unpricedAttempts: 0 }), agent('a1', 40_000_000, { unpricedAttempts: 0 })]));
    expect(await read()).toEqual({ kind: 'ok', costMicros: BigInt(61_200_000), partial: null });
    api.totals.mockResolvedValue(totals([agent('a1', 5), agent('a1', 5)]));
    expect(await read()).toEqual({ kind: 'unavailable' });
    api.totals.mockResolvedValue(totals([agent('a1', 5), agent('zz', 5)]));
    expect(await read()).toEqual({ kind: 'unavailable' });
  });
  it('a failed agent, a missing agent or a failed read is unavailable', async () => {
    api.totals.mockResolvedValue(totals([agent('a1', 5), { agentId: 'a2', error: 'bad id' }]));
    expect(await read()).toEqual({ kind: 'unavailable' });
    api.totals.mockResolvedValue(totals([agent('a1', 5)]));
    expect(await read()).toEqual({ kind: 'unavailable' });
    api.totals.mockRejectedValue(new WhiteRoomApiError('HTTP 503', 503));
    expect(await read()).toEqual({ kind: 'unavailable' });
    api.totals.mockResolvedValue(totals([agent('a1', 5), agent('a2', 5)]));
    api.hourly.mockResolvedValue({ error: 'Database unavailable.' });
    expect(await read()).toEqual({ kind: 'unavailable' });
  });
  it('T9: unpriced calls of these agents mark it partial; other agents’ don’t, when the engine says per agent', async () => {
    api.totals.mockResolvedValue(totals([agent('a1', 5, { unpricedAttempts: 2 }), agent('a2', 5, { unpricedAttempts: 0 })]));
    expect(await read()).toEqual({ kind: 'ok', costMicros: BigInt(10), partial: { unpriced: true, dropped: false, retention: false } });
    api.totals.mockResolvedValue(totals([agent('a1', 5, { unpricedAttempts: 0 }), agent('a2', 5, { unpricedAttempts: 0 })]));
    api.hourly.mockResolvedValue({ hourly: [hour({ unpricedAttempts: 9 })] });
    expect(await read()).toMatchObject({ partial: null });
  });
  it('T9: a missing-spend bound on these agents marks it partial too (engine PR 646 per-agent totals)', async () => {
    api.totals.mockResolvedValue(totals([
      agent('a1', 5, { unpricedAttempts: 0, missingSpendBoundMicros: 0 }), agent('a2', 5, { unpricedAttempts: 0, missingSpendBoundMicros: 250 }),
    ]));
    expect(await read()).toMatchObject({ partial: { unpriced: true } });
    api.totals.mockResolvedValue(totals([
      agent('a1', 5, { unpricedAttempts: 0, missingSpendBoundMicros: 0 }), agent('a2', 5, { unpricedAttempts: 0, missingSpendBoundMicros: 0 }),
    ]));
    api.hourly.mockResolvedValue({ hourly: [hour({ missingSpendBoundMicros: 900 })] });
    expect(await read()).toMatchObject({ partial: null });
  });
  it('T9: without per-agent counts, the fleet’s unpriced hours mark it partial (errs towards partial)', async () => {
    api.totals.mockResolvedValue(totals([agent('a1', 5), agent('a2', 5)]));
    api.hourly.mockResolvedValue({ hourly: [hour({ missingSpendBoundMicros: 100 })] });
    expect(await read()).toMatchObject({ partial: { unpriced: true } });
  });
  it('T9: dropped calls in the fleet’s hours mark it partial', async () => {
    api.hourly.mockResolvedValue({ hourly: [hour(), hour({ droppedAttempts: 1 })] });
    expect(await read()).toEqual({ kind: 'ok', costMicros: BigInt(61_200_000), partial: { unpriced: false, dropped: true, retention: false } });
  });
  it('T9: a month starting before the fleet’s history reads what is kept, labelled; one wholly before it says so', async () => {
    const tooOld = new WhiteRoomApiError('HTTP 400', 400, 'from is older than the history this fleet keeps (30 days).');
    api.totals.mockRejectedValueOnce(tooOld);
    const kept = new Date(Math.ceil((NOW - 30 * 86_400_000) / 3_600_000) * 3_600_000 + 3_600_000);
    api.totals.mockResolvedValueOnce(totals([agent('a1', 5, { unpricedAttempts: 0 }), agent('a2', 5, { unpricedAttempts: 0 })], kept.toISOString()));
    expect(await read()).toEqual({ kind: 'ok', costMicros: BigInt(10), partial: { unpriced: false, dropped: false, retention: true } });
    expect(api.totals.mock.calls[1][2]).toEqual({ from: kept, to: new Date(TO) });

    // Read mid-hour, the retried start is still on the hour (the engine takes no other).
    api.totals.mockReset().mockRejectedValueOnce(tooOld).mockResolvedValueOnce(totals([agent('a1', 5, { unpricedAttempts: 0 })], kept.toISOString()));
    await readMonthCost('fleet-a', 't', ['a1'], '2026-11', NOW - 17 * 60_000 - 3_000);
    expect((api.totals.mock.calls[1][2] as { from: Date }).from.getTime() % 3_600_000).toBe(0);

    api.totals.mockReset().mockRejectedValue(tooOld);
    expect(await readMonthCost('fleet-a', 't', ['a1'], '2026-09', NOW)).toEqual({ kind: 'out_of_history' });
    // Any other refusal isn't retried.
    api.totals.mockReset().mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'A window can be at most 31 days.'));
    expect(await read()).toEqual({ kind: 'unavailable' });
    expect(api.totals).toHaveBeenCalledTimes(1);
  });
});

describe('fleetAgentIds', () => {
  it('every agent the engine lists for the fleet, once', async () => {
    api.report.mockResolvedValue({ status: { working: ['a1'], resting: ['a2'], idle: ['a3', 'a1'], handover_out: [] } });
    expect(await fleetAgentIds('fleet-a', 't')).toEqual(['a1', 'a2', 'a3']);
  });
  it('an agent the status lists leave out (mid-handover) still counts when it had calls in the last 14 days', async () => {
    api.report.mockResolvedValue({ status: { working: ['a1'], resting: [], idle: [], handover_out: [] } });
    api.recent.mockResolvedValue({ agents: [{ agentId: 'a1', totals: {} }, { agentId: 'a4', totals: {} }] });
    expect(await fleetAgentIds('fleet-a', 't')).toEqual(['a1', 'a4']);
    expect(api.recent).toHaveBeenCalledWith('fleet-a', 't');
    // A failed recent read still gives the status lists.
    api.recent.mockRejectedValue(new Error('down'));
    expect(await fleetAgentIds('fleet-a', 't')).toEqual(['a1']);
  });
  it('null when the engine can’t say', async () => {
    api.report.mockRejectedValue(new Error('down'));
    expect(await fleetAgentIds('fleet-a', 't')).toBeNull();
    api.report.mockResolvedValue({ error: 'nope' });
    expect(await fleetAgentIds('fleet-a', 't')).toBeNull();
  });
});

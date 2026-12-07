// The two reads for many agents in one call (performance_agents_totals on
// Overview, agent_footprints on Data and Risk): what is sent, what is made of
// the reply, and an engine without them. Such an engine answers 400 "Unknown
// action."; the read then gives null, the caller reads per agent, and the tab
// doesn't ask again. Neither read drops the shared compliance status, and a
// reviewer never sends agent_footprints.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: () => ({ query: vi.fn() }) }));
vi.mock('@/auth', () => ({ auth: async () => null }));
const shared = vi.hoisted(() => ({ clearPackStatus: vi.fn() }));
vi.mock('@/lib/pack-status-shared', async (orig) => ({ ...(await orig<typeof import('@/lib/pack-status-shared')>()), clearPackStatus: shared.clearPackStatus }));

const client = await import('@/lib/whiteroom/client');
const { _forgetMissingBatchReads, AGENTS_TOTALS_MAX, agentFootprint, agentFootprints, FOOTPRINTS_MAX, performanceAgentsTotals, PROXY_URL, WhiteRoomApiError } = client;
const { DASHBOARD_ONLY_ACTIONS, ownerActionOf, REVIEWER_ACTIONS } = await import('@/lib/owner-actions');
const { reviewerBody } = await import('@/lib/fleet-reviewers');
const { SAMPLE_FOOTPRINT } = await import('@/app/dev/industry/review-samples');

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unknownAction = () => reply({ error: 'Unknown action.' }, 400);
const sent = () => fetchMock.mock.calls.map((c) => ({ url: c[0] as string, body: JSON.parse(c[1].body) }));
const enterBrowser = () => { (globalThis as { window?: unknown }).window = {}; };
const footprint = (agentId: string, fleetId = 'f1') => ({ ...SAMPLE_FOOTPRINT, fleetId, agentId });

beforeEach(() => { fetchMock.mockReset(); shared.clearPackStatus.mockClear(); vi.stubGlobal('fetch', fetchMock); _forgetMissingBatchReads(); });
afterEach(() => { vi.unstubAllGlobals(); delete (globalThis as { window?: unknown }).window; });

describe('performance_agents_totals', () => {
  const totals = { calls: 3, costMicros: 10, inputTokens: 100, outputTokens: 5, cacheReadTokens: 40, cacheWriteTokens: 2, errorRate: 0, blockedCount: 0 };
  const good = { fleetId: 'f1', period: { start: '', end: '' }, agents: [{ agentId: 'a', totals }, { agentId: 'b', error: 'no' }], next: null };

  it('one request for the agents and hours asked, and the reply as the engine sent it', async () => {
    fetchMock.mockImplementation(async () => reply(good));
    expect(await performanceAgentsTotals('f1', ['a', 'b'], 170, 'k')).toEqual(good);
    expect(sent()).toEqual([{ url: `${PROXY_URL}/api/white-room`, body: { action: 'performance_agents_totals', fleet_id: 'f1', agent_ids: ['a', 'b'], hours_back: 170 } }]);
    await performanceAgentsTotals('f1', ['a']);
    expect(sent()[1].body.hours_back).toBe(24);
    expect(AGENTS_TOTALS_MAX).toBe(500);
  });

  it('is a read: the shared compliance status stays', async () => {
    fetchMock.mockImplementation(async () => reply(good));
    await performanceAgentsTotals('f1', ['a'], 24, 'k');
    expect(shared.clearPackStatus).not.toHaveBeenCalled();
  });

  it('an engine without it: null, and the tab doesn’t ask again', async () => {
    enterBrowser();
    fetchMock.mockImplementation(async () => unknownAction());
    expect(await performanceAgentsTotals('f1', ['a'], 24)).toBeNull();
    expect(await performanceAgentsTotals('f1', ['a', 'b'], 24)).toBeNull();
    expect(await performanceAgentsTotals('f2', ['c'], 48)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The other read is still tried: only the action the engine refused is kept.
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', footprints: [footprint('a')] }));
    expect(await agentFootprints('f1', ['a'])).not.toBeNull();
  });

  it('on the server nothing is kept: a newer engine is found on the next call', async () => {
    fetchMock.mockImplementationOnce(async () => unknownAction()).mockImplementation(async () => reply(good));
    expect(await performanceAgentsTotals('f1', ['a'], 24, 'k')).toBeNull();
    expect(await performanceAgentsTotals('f1', ['a'], 24, 'k')).toEqual(good);
  });

  it('any other failure is thrown, and asked again next time', async () => {
    enterBrowser();
    fetchMock.mockImplementation(async () => reply({ error: 'agent_ids must be a list of 1 to 500 agent ids, each up to 128 characters.' }, 400));
    await expect(performanceAgentsTotals('f1', [], 24)).rejects.toBeInstanceOf(WhiteRoomApiError);
    await expect(performanceAgentsTotals('f1', [], 24)).rejects.toBeInstanceOf(WhiteRoomApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('agent_footprints', () => {
  it('one request through the BFF for the agents asked; each entry is the footprint agent_footprint gives', async () => {
    enterBrowser();
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', footprints: [footprint('a'), footprint('b')] }));
    const read = await agentFootprints('f1', ['a', 'b']);
    expect(sent()).toEqual([{ url: '/api/fleet/engine', body: { action: 'agent_footprints', fleet_id: 'f1', agent_ids: ['a', 'b'] } }]);
    fetchMock.mockImplementation(async (_u: string, init: { body: string }) => reply(footprint(JSON.parse(init.body).agent_id)));
    expect(read).toEqual({ fleetId: 'f1', footprints: [await agentFootprint('f1', 'a'), await agentFootprint('f1', 'b')] });
    expect(FOOTPRINTS_MAX).toBe(25);
  });

  it('changes nothing: the shared compliance status stays', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', footprints: [footprint('a')] }));
    await agentFootprints('f1', ['a']);
    expect(shared.clearPackStatus).not.toHaveBeenCalled();
  });

  it('an entry the engine marked failed, one it can’t read, one for another fleet or agent, or one left out: an error for that agent only', async () => {
    fetchMock.mockImplementation(async () => reply({
      fleetId: 'f1',
      footprints: [footprint('a'), { agentId: 'b', error: 'The footprint took too long to read. Try again.' }, { ...footprint('c'), tools: [{ name: 'x' }] }, footprint('d', 'another-fleet'), footprint('a')],
    }));
    const read = await agentFootprints('f1', ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(read!.footprints.map((f) => ('error' in f ? `${f.agentId}: error` : f.agentId))).toEqual(['a', 'b: error', 'c: error', 'd: error', 'e: error', 'f: error']);
  });

  it('a reply for another fleet, or without the list, is refused whole', async () => {
    for (const body of [{ fleetId: 'another-fleet', footprints: [footprint('a', 'another-fleet')] }, { fleetId: 'f1' }, [footprint('a')]]) {
      fetchMock.mockImplementation(async () => reply(body));
      await expect(agentFootprints('f1', ['a'])).rejects.toThrow('Unexpected agent_footprints reply');
    }
  });

  it('an engine without it: null, once per tab; the read for one agent is still sent', async () => {
    enterBrowser();
    fetchMock.mockImplementation(async () => unknownAction());
    expect(await agentFootprints('f1', ['a', 'b'])).toBeNull();
    expect(await agentFootprints('f1', ['c'])).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementation(async () => reply(footprint('a')));
    expect((await agentFootprint('f1', 'a')).agentId).toBe('a');
    expect(sent()[1].body).toEqual({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a' });
  });

  it('a refusal (not the owner, the plan, more than 25 agents) is thrown, not read as an older engine', async () => {
    enterBrowser();
    fetchMock.mockImplementation(async () => reply({ error: 'agent_ids must be a list of 1 to 25 agent ids, each up to 128 characters.' }, 400));
    await expect(agentFootprints('f1', ['a'])).rejects.toBeInstanceOf(WhiteRoomApiError);
    fetchMock.mockImplementation(async () => reply({ error: 'The footprint isn’t available for this fleet.', reason: 'not_available' }, 404));
    await expect(agentFootprints('f1', ['a'])).rejects.toMatchObject({ code: 'not_available' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('the BFF: agent_footprints is the owner’s only', () => {
  const body = (b: unknown) => JSON.stringify(b);

  it('is a dashboard-only action, so it gets the owner check and the service secret, as agent_footprint does', () => {
    expect(DASHBOARD_ONLY_ACTIONS.has('agent_footprints')).toBe(true);
    expect(ownerActionOf({ action: 'agent_footprints', fleet_id: 'f1', agent_ids: ['a'] })).toBe('agent_footprints');
    // The totals read is any fleet session's, as performance_agent is.
    expect(ownerActionOf({ action: 'performance_agents_totals', fleet_id: 'f1', agent_ids: ['a'] })).toBeNull();
    expect(ownerActionOf({ action: 'performance_agent', fleet_id: 'f1', agent_id: 'a' })).toBeNull();
  });

  it('a reviewer never sends it: theirs stays the read for one agent, with the review named', async () => {
    expect(REVIEWER_ACTIONS.has('agent_footprints')).toBe(false);
    expect(reviewerBody(body({ action: 'agent_footprints', fleet_id: 'f1', agent_ids: ['a'], review_id: 'rv1' }))).toBeNull();
    expect(JSON.parse(reviewerBody(body({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a', review_id: 'rv1' }))!)).toEqual({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a', review_id: 'rv1' });
    enterBrowser();
    fetchMock.mockImplementation(async () => reply(footprint('a')));
    await agentFootprint('f1', 'a', 'rv1');
    expect(sent()).toEqual([{ url: '/api/fleet/engine', body: { action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a', review_id: 'rv1' } }]);
  });
});

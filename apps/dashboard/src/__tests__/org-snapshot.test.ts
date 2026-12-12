import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The org console's snapshot read (spec §5.2): batches of 200, a failed batch
// leaves only its fleets unavailable, and engine answers are cached per fleet.
const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ db: () => ({ query }) }));
vi.mock('@/lib/whiteroom/client', () => ({ PROXY_URL: 'http://engine.test' }));
// One try per call: the retry has its own tests.
vi.mock('@/lib/whiteroom/engine-retry', () => ({ withEngineReadRetry: (f: () => Promise<Response>) => f() }));

type Mod = typeof import('@/lib/org-snapshot');
let fetchOrgSnapshot: Mod['fetchOrgSnapshot'], readOrgRegister: Mod['readOrgRegister'], readOrgSetup: Mod['readOrgSetup'], SNAPSHOT_TTL_MS: Mod['SNAPSHOT_TTL_MS'], MAX_CACHED: Mod['MAX_CACHED'];

const fleet = (fleetId: string) => ({ fleetId, exists: true, agents: [], truncated: false, controls: [], agentKey: 'off', packs: [] });
const ids = (n: number, p = 'f') => Array.from({ length: n }, (_, i) => `${p}${i}`);
let fetchMock: ReturnType<typeof vi.fn>;
const asked = () => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { fleetIds: string[]; windowDays: number });

beforeEach(async () => {
  // A fresh module, so each test starts with an empty cache.
  vi.resetModules();
  ({ fetchOrgSnapshot, readOrgRegister, readOrgSetup, SNAPSHOT_TTL_MS, MAX_CACHED } = await import('@/lib/org-snapshot'));
  process.env.WR_ENTITLEMENT_SYNC_SECRET = 'test-secret';
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { fleetIds } = JSON.parse(init.body as string) as { fleetIds: string[] };
    return Response.json({ success: true, asOf: '2026-12-12T10:00:00.000Z', fleets: fleetIds.map(fleet) });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.WR_ENTITLEMENT_SYNC_SECRET; });

describe('fetchOrgSnapshot', () => {
  it('asks in batches of at most 200, with the window, and answers every fleet once', async () => {
    const all = ids(450);
    const snap = await fetchOrgSnapshot([...all, 'f0'], 30);
    expect(asked().map((b) => b.fleetIds.length)).toEqual([200, 200, 50]);
    expect(asked().every((b) => b.windowDays === 30)).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('http://engine.test/internal/org-snapshot');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-wr-sync-secret': 'test-secret' });
    expect(snap.fleets.size).toBe(450);
    expect(snap.unavailable).toEqual([]);
    expect(snap.asOf).toBe('2026-12-12T10:00:00.000Z');
  });

  it('shows the fleets that arrived when one batch fails, and names the rest unavailable (acceptance 6)', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const { fleetIds } = JSON.parse(init.body as string) as { fleetIds: string[] };
      if (fleetIds.includes('f200')) return new Response('down', { status: 503 });
      return Response.json({ asOf: '2026-12-12T10:00:00.000Z', fleets: fleetIds.map(fleet) });
    });
    const snap = await fetchOrgSnapshot(ids(250), 7);
    expect(snap.fleets.size).toBe(200);
    expect(snap.fleets.has('f0')).toBe(true);
    expect(snap.unavailable).toEqual(ids(50).map((_, i) => `f${200 + i}`));
  });

  it('counts a network error or a malformed reply as that batch failing', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect((await fetchOrgSnapshot(['a'], 7)).unavailable).toEqual(['a']);
    fetchMock.mockResolvedValueOnce(Response.json({ fleets: 'nope' }));
    expect((await fetchOrgSnapshot(['b'], 7)).unavailable).toEqual(['b']);
  });

  it('never takes a fleet it did not ask for, and marks one missing from the reply unavailable', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ asOf: '2026-12-12T10:00:00.000Z', fleets: [fleet('a'), fleet('someone-else')] }));
    const snap = await fetchOrgSnapshot(['a', 'b'], 7);
    expect([...snap.fleets.keys()]).toEqual(['a']);
    expect(snap.unavailable).toEqual(['b']);
  });

  it('caches each fleet for 60 s per window, asking only for the fleets not cached', async () => {
    const t = 1_000_000;
    await fetchOrgSnapshot(['a', 'b'], 7, { now: t });
    await fetchOrgSnapshot(['a', 'b', 'c'], 7, { now: t + 1_000 });
    expect(asked().map((b) => b.fleetIds)).toEqual([['a', 'b'], ['c']]);
    // Another window is its own entry.
    await fetchOrgSnapshot(['a'], 30, { now: t + 1_000 });
    // Past the TTL, asked again.
    await fetchOrgSnapshot(['a'], 7, { now: t + SNAPSHOT_TTL_MS });
    expect(asked().slice(2)).toEqual([{ fleetIds: ['a'], windowDays: 30 }, { fleetIds: ['a'], windowDays: 7 }]);
  });

  it('keeps at most MAX_CACHED answers, dropping the oldest, even while all are fresh', async () => {
    const t = 1_000_000;
    await fetchOrgSnapshot(['oldest'], 7, { now: t });
    await fetchOrgSnapshot(ids(MAX_CACHED, 'n'), 7, { now: t + 1 });
    fetchMock.mockClear();
    // 'oldest' was dropped, so it is asked again; the newest is still cached.
    await fetchOrgSnapshot(['oldest', `n${MAX_CACHED - 1}`], 7, { now: t + 2 });
    expect(asked().map((b) => b.fleetIds)).toEqual([['oldest']]);
  });

  it('does not cache a failure', async () => {
    fetchMock.mockResolvedValueOnce(new Response('down', { status: 503 }));
    expect((await fetchOrgSnapshot(['a'], 7)).unavailable).toEqual(['a']);
    expect((await fetchOrgSnapshot(['a'], 7)).fleets.has('a')).toBe(true);
  });

  it('asks nothing and calls everything unavailable without the sync secret', async () => {
    delete process.env.WR_ENTITLEMENT_SYNC_SECRET;
    expect(await fetchOrgSnapshot(['a'], 7)).toEqual({ fleets: new Map(), unavailable: ['a'], asOf: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('readOrgRegister', () => {
  it('reads only the fields the org may see, in one query', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await readOrgRegister(['f1', 'f2']);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([['f1', 'f2']]);
    for (const field of ['riskRating', 'decisionRole', "'lastTested'->>'on'", 'status', 'evidence']) expect(sql).toContain(field);
    // Not the entry itself, tools, data types, evidence names or locations, or the use case.
    expect(sql).not.toMatch(/\bentry\s*(,|AS|FROM)|tools|dataTypes|'where'|'name'|useCase/);
  });

  it('asks nothing for no fleets', async () => {
    expect(await readOrgRegister([])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('readOrgSetup', () => {
  it('reads the listed fleets only, the answers and note, in one query', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await readOrgSetup(['f1', 'f2']);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([['f1', 'f2']]);
    expect(sql).toMatch(/FROM agent_setup WHERE fleet_id = ANY\(\$1\)/);
    expect(sql).not.toMatch(/updated_by/);
  });

  it('asks nothing for no fleets', async () => {
    expect(await readOrgSetup([])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});

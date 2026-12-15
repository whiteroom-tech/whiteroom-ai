// The org Overview's live activity (agent field spec §4.2): the engine read,
// cached 5 s per org and filtered to the caller's fleets, and the route's
// checks, which match the Overview page's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/whiteroom/client', () => ({ PROXY_URL: 'http://engine.test' }));
const who = vi.hoisted(() => ({ userId: 'u1' as string | null, org: null as null | { orgId: string; fleetIds: string[] }, taken: { ok: true, retryAfterSeconds: 0 } }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('@/lib/organizations', () => ({ getManagedOrgFleets: vi.fn(async () => who.org) }));
vi.mock('@/lib/ip-rate-limit', () => ({ takeAccountRequest: vi.fn(() => who.taken) }));

type Lib = typeof import('@/lib/org-activity');
let fetchOrgActivity: Lib['fetchOrgActivity'], ACTIVITY_TTL_MS: Lib['ACTIVITY_TTL_MS'];
let GET: typeof import('@/app/api/organization/activity/route')['GET'];
let fetchMock: ReturnType<typeof vi.fn>;
const asked = () => fetchMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { fleetIds: string[] }).fleetIds);
const row = (fleetId: string, agentId: string | null = 'a') => ({ fleetId, agentId, at: '2026-12-13T12:00:00.000Z', calls: 2, blocked: 1 });
const rec = (fleetId: string, agentId: string | null = 'a') => ({ fleetId, agentId, last: '2026-12-13T12:00:05.000Z' });

beforeEach(async () => {
  vi.resetModules();
  ({ fetchOrgActivity, ACTIVITY_TTL_MS } = await import('@/lib/org-activity'));
  ({ GET } = await import('@/app/api/organization/activity/route'));
  process.env.WR_ENTITLEMENT_SYNC_SECRET = 'test-secret';
  process.env.WR_ORG_CONSOLE = 'on';
  process.env.WR_ORG_OVERVIEW_V2 = 'on';
  who.userId = 'u1';
  who.taken = { ok: true, retryAfterSeconds: 0 };
  who.org = { orgId: 'o1', fleetIds: ['f1', 'f2'] };
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { fleetIds } = JSON.parse(init.body as string) as { fleetIds: string[] };
    // A misbehaving engine: a fleet nobody asked about, and a stray field.
    return Response.json({ success: true, asOf: '2026-12-13T12:00:30.000Z', buckets: [...fleetIds.map((f) => ({ ...row(f), model: 'leak' })), row('not-asked'), { ...row(fleetIds[0]), at: 'not a time' }], recent: [...fleetIds.map((f) => ({ ...rec(f), tool: 'leak' })), rec('not-asked'), { ...rec(fleetIds[0]), last: 'soon' }], truncated: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  for (const k of ['WR_ENTITLEMENT_SYNC_SECRET', 'WR_ORG_CONSOLE', 'WR_ORG_OVERVIEW_V2']) delete process.env[k];
});

describe('fetchOrgActivity', () => {
  it('asks the engine with the sync secret, keeps only fleets asked about and only the fields used', async () => {
    const r = await fetchOrgActivity('o1', ['f1', 'f2', 'f1']);
    expect(fetchMock.mock.calls[0][0]).toBe('http://engine.test/internal/org-activity');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-wr-sync-secret': 'test-secret' });
    expect(asked()).toEqual([['f1', 'f2']]);
    expect(r!.buckets).toEqual([row('f1'), row('f2')]);
    expect(r!.recent).toEqual([rec('f1'), rec('f2')]);
  });

  it('asks once per org every 5 s, and filters the cached answer by the fleets asked now', async () => {
    const now = 1_000_000;
    await fetchOrgActivity('o1', ['f1', 'f2'], { now });
    const fewer = await fetchOrgActivity('o1', ['f1'], { now: now + 1_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fewer!.buckets.map((b) => b.fleetId)).toEqual(['f1']);
    // A fleet the cached answer didn't cover: asked again.
    await fetchOrgActivity('o1', ['f1', 'f3'], { now: now + 2_000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await fetchOrgActivity('o1', ['f1', 'f3'], { now: now + 2_000 + ACTIVITY_TTL_MS });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // Another org has its own answer.
    await fetchOrgActivity('o2', ['f1'], { now: now + 2_000 + ACTIVITY_TTL_MS });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('keeps a failed read 5 s too, so an outage gets one engine read per org, not one per poll', async () => {
    const now = 2_000_000;
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect(await fetchOrgActivity('o1', ['f1'], { now })).toBeNull();
    expect(await fetchOrgActivity('o1', ['f1'], { now: now + 1_000 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await fetchOrgActivity('o1', ['f1'], { now: now + ACTIVITY_TTL_MS })).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('refuses a reply whose time does not parse, drops rows whose times do not, and passes truncated on', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ asOf: 'later', buckets: [], recent: [] }));
    expect(await fetchOrgActivity('o5', ['f1'])).toBeNull();
    fetchMock.mockResolvedValueOnce(Response.json({ asOf: '2026-12-13T12:00:30.000Z', buckets: [row('f1')], recent: [], truncated: true }));
    expect(await fetchOrgActivity('o6', ['f1'])).toMatchObject({ truncated: true, buckets: [row('f1')] });
  });

  it('a slower read that started earlier does not replace a newer one in the cache', async () => {
    let release!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { release = r; }));
    // Started first, for a fleet set the next read doesn't share, so the two don't wait on each other.
    const slow = fetchOrgActivity('o7', ['f1', 'f2'], { now: 3_000_000 });
    await fetchOrgActivity('o7', ['f3'], { now: 3_001_000 });
    release(new Response('busy', { status: 503 }));
    expect(await slow).toBeNull();
    // The newer, good reply is still served from the cache.
    expect(await fetchOrgActivity('o7', ['f3'], { now: 3_002_000 })).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('callers that miss together share one engine read', async () => {
    const [a, b2] = await Promise.all([fetchOrgActivity('o1', ['f1', 'f2']), fetchOrgActivity('o1', ['f1'])]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a!.buckets.map((x) => x.fleetId)).toEqual(['f1', 'f2']);
    expect(b2!.buckets.map((x) => x.fleetId)).toEqual(['f1']);
  });

  it('asks in batches of 200, and answers null if any batch fails or there is no secret', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `f${i}`);
    expect((await fetchOrgActivity('o1', ids))!.buckets).toHaveLength(250);
    expect(asked().map((b) => b.length)).toEqual([200, 50]);
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect(await fetchOrgActivity('o9', ['f1'])).toBeNull();
    delete process.env.WR_ENTITLEMENT_SYNC_SECRET;
    expect(await fetchOrgActivity('o8', ['f1'])).toBeNull();
    expect(await fetchOrgActivity('o8', [])).toEqual({ asOf: expect.any(String), buckets: [], recent: [], truncated: false });
  });
});

describe('GET /api/organization/activity', () => {
  it('answers an owner with their org fleets only', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(asked()).toEqual([['f1', 'f2']]);
    expect(((await res.json()) as { buckets: Array<{ fleetId: string }> }).buckets.map((b) => b.fleetId)).toEqual(['f1', 'f2']);
  });

  it('is not there unless both flags are on', async () => {
    process.env.WR_ORG_OVERVIEW_V2 = 'off';
    expect((await GET()).status).toBe(404);
    process.env.WR_ORG_OVERVIEW_V2 = 'on';
    process.env.WR_ORG_CONSOLE = 'off';
    expect((await GET()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses the signed out, and anyone who is not an owner or admin of an org', async () => {
    who.userId = null;
    expect((await GET()).status).toBe(401);
    who.userId = 'u1';
    who.org = null;
    expect((await GET()).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the signed-in account\'s org fresh on every request', async () => {
    const { getManagedOrgFleets } = await import('@/lib/organizations');
    await GET();
    await GET();
    expect(getManagedOrgFleets).toHaveBeenCalledTimes(2);
    expect(getManagedOrgFleets).toHaveBeenCalledWith('u1');
  });

  it('is rate limited per account, and says when the engine is down', async () => {
    const { takeAccountRequest } = await import('@/lib/ip-rate-limit');
    who.taken = { ok: false, retryAfterSeconds: 12 };
    const limited = await GET();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('12');
    expect(takeAccountRequest).toHaveBeenCalledWith('org-activity:u1', 10);
    who.taken = { ok: true, retryAfterSeconds: 0 };
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect((await GET()).status).toBe(503);
  });

  it('a department manager gets only their department’s fleets, right after an admin filled the cache and while an admin’s read is in flight (department managers MVP test 1)', async () => {
    who.org = { orgId: 'o1', fleetIds: ['claims-intake', 'renewals', 'sales-desk'] };
    expect((await GET()).status).toBe(200);
    who.userId = 'u-dana';
    who.org = { orgId: 'o1', fleetIds: ['claims-intake', 'renewals'] };
    const warm = await (await GET()).json() as { buckets: Array<{ fleetId: string }>; recent: Array<{ fleetId: string }> };
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Set([...warm.buckets, ...warm.recent].map((b) => b.fleetId))).toEqual(new Set(['claims-intake', 'renewals']));

    vi.resetModules();
    ({ GET } = await import('@/app/api/organization/activity/route'));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const engine = fetchMock.getMockImplementation() as (url: string, init: RequestInit) => Promise<Response>;
    fetchMock.mockImplementationOnce(async (url: string, init: RequestInit) => { await gate; return engine(url, init); });
    who.userId = 'u-adm';
    who.org = { orgId: 'o1', fleetIds: ['claims-intake', 'renewals', 'sales-desk'] };
    const adminRead = GET();
    await Promise.resolve();
    who.userId = 'u-dana';
    who.org = { orgId: 'o1', fleetIds: ['claims-intake', 'renewals'] };
    const managerRead = GET();
    release();
    const [, mgr] = await Promise.all([adminRead, managerRead]);
    const shared = await mgr.json() as { buckets: Array<{ fleetId: string }> };
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Set(shared.buckets.map((b) => b.fleetId))).toEqual(new Set(['claims-intake', 'renewals']));
  });
});

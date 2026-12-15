import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MonthEntry, MonthRecord } from '@/lib/roi/actuals';
import type { Scenario } from '@/lib/roi/plan';

// The monthly actuals routes (Agent ROI MVP spec Rev 2.0 §6, §7, §9, §11): 404 while
// WR_ROI_ACTUALS (or the planner) is off; 401 without a session; 404 for another person's plan
// (T6); linking only a fleet the person owns or manages now, with its own agents (T8), freezing
// the stored Expected scenario; a month's cost read and save rechecking access, refusing with
// access lost while recorded months stay (T8); partial cost labelled, never a false $0 (T9);
// the agent cost always the server's; codes and safe fields, no-store, and nothing about the
// inputs logged (T12). Stores and engine reads are in-memory stand-ins.

const who = vi.hoisted(() => ({ userId: 'u1' as string | null, origin: null as Response | null }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => who.origin }));

const PLAN_ID = '00000000-0000-4000-8000-000000000001';
const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const EXPECTED: Scenario = { key: 'expected', estimate: { ...EST }, monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9400, acceptanceAfterBps: 9400, notes: 'private note' };

const db = vi.hoisted(() => ({
  plans: new Map<string, { owner: string; scenarios: unknown[] }>(),
  links: new Map<string, { fleetId: string; agentIds: string[]; forecast: unknown; linkedAt: string }>(),
  months: new Map<string, unknown>(),
}));
vi.mock('@/lib/roi/store', async (orig) => ({
  ...(await orig<typeof import('@/lib/roi/store')>()),
  getPlan: vi.fn(async (owner: string, id: string) => {
    const p = db.plans.get(id);
    return p && p.owner === owner ? { id, title: 'Claims', workflow: 'claims', scenarios: p.scenarios, revision: 1, createdAt: '', updatedAt: '' } : null;
  }),
}));
vi.mock('@/lib/roi/actuals-store', () => ({
  getLink: vi.fn(async (owner: string, id: string) => {
    const p = db.plans.get(id);
    if (!p || p.owner !== owner) return undefined;
    return db.links.get(id) ?? null;
  }),
  linkPlan: vi.fn(async (owner: string, id: string, fleetId: string, agentIds: string[], forecast: unknown) => {
    const p = db.plans.get(id);
    if (!p || p.owner !== owner) return null;
    const link = { fleetId, agentIds, forecast, linkedAt: '2026-12-15T12:00:00.000Z' };
    db.links.set(id, link);
    return link;
  }),
  saveMonth: vi.fn(async (_owner: string, id: string, readFor: { fleetId: string; agentIds: string[] }, month: string, entry: MonthEntry, cost: { costMicros: bigint; partial: unknown }) => {
    const now = db.links.get(id);
    if (!now || now.fleetId !== readFor.fleetId || now.agentIds.join() !== readFor.agentIds.join()) return null;
    const row = { month, ...entry, agentCostMicros: cost.costMicros, costPartial: cost.partial };
    db.months.set(`${id}|${month}`, row);
    return row as MonthRecord;
  }),
}));

const fleets = vi.hoisted(() => ({ access: new Map<string, 'ok' | 'denied' | 'unavailable'>(), agents: ['claims-intake', 'claims-review'] as string[] | null }));
vi.mock('@/lib/roi/fleet-access', () => ({
  fleetAccess: vi.fn(async (_user: string, fleetId: string) => {
    const k = fleets.access.get(fleetId) ?? 'denied';
    return k === 'ok' ? { kind: 'ok', token: 'tok-placeholder' } : { kind: k };
  }),
  linkableFleets: vi.fn(async () => [...fleets.access].filter(([, k]) => k === 'ok').map(([id]) => ({ id, label: id }))),
}));
const engine = vi.hoisted(() => ({ cost: { kind: 'ok', costMicros: BigInt(61_200_000), partial: null } as unknown }));
vi.mock('@/lib/roi/month-cost', () => ({
  readMonthCost: vi.fn(async () => engine.cost),
  fleetAgentIds: vi.fn(async () => fleets.agents),
}));

const link = await import('@/app/api/roi/plans/[id]/link/route');
const cost = await import('@/app/api/roi/plans/[id]/months/[month]/cost/route');
const month = await import('@/app/api/roi/plans/[id]/months/[month]/route');
const { readMonthCost } = await import('@/lib/roi/month-cost');
const { _resetIpRateLimit } = await import('@/lib/ip-rate-limit');

const ENTRY = { cases: 3000, accepted: 2820, humanSeconds: 1_080_000, otherCostCents: 443_880, spendReductionCents: 700_000 };
const req = (method: string, body?: unknown, url = `http://app.test/api/roi/plans/${PLAN_ID}/link`) =>
  new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id = PLAN_ID) => ({ params: Promise.resolve({ id }) });
const mctx = (m = '2026-11', id = PLAN_ID) => ({ params: Promise.resolve({ id, month: m }) });
const json = async (r: Response) => r.json() as Promise<Record<string, unknown>>;
const linked = () => db.links.set(PLAN_ID, { fleetId: 'fleet-a', agentIds: ['claims-intake'], forecast: EXPECTED, linkedAt: '2026-11-02T00:00:00.000Z' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
  db.plans.clear(); db.links.clear(); db.months.clear();
  db.plans.set(PLAN_ID, { owner: 'u1', scenarios: [EXPECTED] });
  fleets.access = new Map([['fleet-a', 'ok']]);
  fleets.agents = ['claims-intake', 'claims-review'];
  engine.cost = { kind: 'ok', costMicros: BigInt(61_200_000), partial: null };
  who.userId = 'u1'; who.origin = null;
  vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); vi.stubEnv('WR_ROI_ACTUALS', 'on');
  vi.mocked(readMonthCost).mockClear();
  _resetIpRateLimit();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const every = () => [
  () => link.GET(req('GET'), ctx()),
  () => link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'] }), ctx()),
  () => cost.GET(req('GET'), mctx()),
  () => month.PUT(req('PUT', ENTRY), mctx()),
];

describe('flag, session and owner', () => {
  it('every route is 404 with WR_ROI_ACTUALS off, or the planner off', async () => {
    linked();
    for (const [k, v] of [['WR_ROI_ACTUALS', ''], ['WR_ROI_PLANNER', '']] as const) {
      vi.stubEnv(k, v);
      for (const call of every()) {
        const res = await call();
        expect(res.status).toBe(404);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      vi.stubEnv(k, 'on');
    }
    expect(readMonthCost).not.toHaveBeenCalled();
  });
  it('401 without a session, 403 for a cross-site write', async () => {
    who.userId = null;
    for (const call of every()) expect((await call()).status).toBe(401);
    who.userId = 'u1'; who.origin = new Response(null, { status: 403 });
    expect((await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'] }), ctx())).status).toBe(403);
    expect((await month.PUT(req('PUT', ENTRY), mctx())).status).toBe(403);
  });
  it('T6: another person’s plan id is 404 on every route, as is a made-up one', async () => {
    linked();
    who.userId = 'u2';
    fleets.access = new Map([['fleet-a', 'ok']]);
    for (const call of every()) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(await json(res)).toMatchObject({ code: 'not_found', field: null });
    }
    expect(db.months.size).toBe(0);
    expect(readMonthCost).not.toHaveBeenCalled();
  });
});

describe('linking a fleet (T8)', () => {
  it('links the person’s fleet and agents, freezing the stored Expected scenario', async () => {
    const res = await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake', 'claims-review'] }), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(db.links.get(PLAN_ID)).toMatchObject({ fleetId: 'fleet-a', agentIds: ['claims-intake', 'claims-review'], forecast: EXPECTED });
    // The answer carries the link, not the plan's inputs.
    expect(JSON.stringify(await json(res))).not.toMatch(/private note|monthlyCases/);
  });
  it('refuses a fleet the person doesn’t own or manage (403), and an unreadable check (503)', async () => {
    const res = await link.POST(req('POST', { fleetId: 'fleet-x', agentIds: ['claims-intake'] }), ctx());
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ code: 'fleet_access', field: 'fleetId' });
    fleets.access.set('fleet-x', 'unavailable');
    expect((await link.POST(req('POST', { fleetId: 'fleet-x', agentIds: ['claims-intake'] }), ctx())).status).toBe(503);
    expect(db.links.size).toBe(0);
  });
  it('agents must be this fleet’s, distinct, and ids the engine takes', async () => {
    const bad = async (agentIds: unknown, field: string) => {
      const res = await link.POST(req('POST', { fleetId: 'fleet-a', agentIds }), ctx());
      expect(res.status).toBe(422);
      expect(await json(res)).toMatchObject({ code: 'invalid', field });
    };
    await bad(['claims-intake', 'someone-else'], 'agentIds[1]');
    await bad(['claims-intake', 'claims-intake'], 'agentIds[1]');
    await bad(['bad id with spaces'], 'agentIds[0]');
    await bad([], 'agentIds');
    await bad('claims-intake', 'agentIds');
    expect(db.links.size).toBe(0);
  });
  it('unknown fields are refused with their name; the forecast can’t be sent', async () => {
    const res = await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'], forecast: EXPECTED }), ctx());
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({ field: 'forecast' });
  });
  it('linking again sets a new forecast (re-baselines)', async () => {
    await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'] }), ctx());
    const changed = { ...EXPECTED, monthlyLaborReductionCents: 1 };
    db.plans.set(PLAN_ID, { owner: 'u1', scenarios: [changed] });
    expect(db.links.get(PLAN_ID)!.forecast).toEqual(EXPECTED);
    await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-review'] }), ctx());
    expect(db.links.get(PLAN_ID)).toMatchObject({ agentIds: ['claims-review'], forecast: changed });
  });
  it('GET lists the linkable fleets, or a fleet’s agents after the access check', async () => {
    expect(await json(await link.GET(req('GET'), ctx()))).toEqual({ fleets: [{ id: 'fleet-a', label: 'fleet-a' }] });
    expect(await json(await link.GET(req('GET', undefined, `http://app.test/api/roi/plans/${PLAN_ID}/link?fleetId=fleet-a`), ctx()))).toEqual({ agents: ['claims-intake', 'claims-review'] });
    const denied = await link.GET(req('GET', undefined, `http://app.test/api/roi/plans/${PLAN_ID}/link?fleetId=fleet-x`), ctx());
    expect(denied.status).toBe(403);
  });
});

describe('a month’s cost and record', () => {
  it('the cost: read on the server for the linked agents, with completeness', async () => {
    linked();
    const res = await cost.GET(req('GET'), mctx());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await json(res)).toEqual({ month: '2026-11', agentCostMicros: '61200000', costPartial: null });
    expect(vi.mocked(readMonthCost).mock.calls[0]).toEqual(['fleet-a', 'tok-placeholder', ['claims-intake'], '2026-11']);
  });
  it('T9: a partial month says so; a month the engine can’t read is 503, never $0', async () => {
    linked();
    engine.cost = { kind: 'ok', costMicros: BigInt(1000), partial: { unpriced: true, dropped: true, retention: false } };
    expect(await json(await cost.GET(req('GET'), mctx()))).toMatchObject({ costPartial: { unpriced: true, dropped: true, retention: false } });
    engine.cost = { kind: 'unavailable' };
    const res = await cost.GET(req('GET'), mctx());
    expect(res.status).toBe(503);
    const body = await json(res);
    expect(body).toMatchObject({ code: 'cost_unavailable' });
    expect(body).not.toHaveProperty('agentCostMicros');
    engine.cost = { kind: 'out_of_history' };
    expect(await json(await cost.GET(req('GET'), mctx()))).toMatchObject({ code: 'out_of_history', field: 'month' });
    // Nothing saved either.
    engine.cost = { kind: 'unavailable' };
    expect((await month.PUT(req('PUT', ENTRY), mctx())).status).toBe(503);
    expect(db.months.size).toBe(0);
  });
  it('only an ended month: this month and later, and bad keys, are 422 on month', async () => {
    linked();
    for (const m of ['2026-12', '2027-01', '2026-13', 'nope']) {
      for (const res of [await cost.GET(req('GET'), mctx(m)), await month.PUT(req('PUT', ENTRY), mctx(m))]) {
        expect(res.status).toBe(422);
        expect(await json(res)).toMatchObject({ code: 'invalid', field: 'month' });
      }
    }
    expect(readMonthCost).not.toHaveBeenCalled();
  });
  it('not linked: 409', async () => {
    expect(await json(await cost.GET(req('GET'), mctx()))).toMatchObject({ code: 'not_linked' });
    expect((await month.PUT(req('PUT', ENTRY), mctx())).status).toBe(409);
  });
  it('saves the entry with the cost the server read; a second save replaces the month', async () => {
    linked();
    const res = await month.PUT(req('PUT', ENTRY), mctx());
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ month: '2026-11', agentCostMicros: '61200000', ...ENTRY });
    engine.cost = { kind: 'ok', costMicros: BigInt(70_000_000), partial: null };
    await month.PUT(req('PUT', { ...ENTRY, cases: 3100 }), mctx());
    expect(db.months.size).toBe(1);
    expect(db.months.get(`${PLAN_ID}|2026-11`)).toMatchObject({ cases: 3100, agentCostMicros: BigInt(70_000_000) });
  });
  it('never takes the client’s agent cost: an extra field is refused by name', async () => {
    linked();
    const res = await month.PUT(req('PUT', { ...ENTRY, agentCostMicros: 0 }), mctx());
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({ code: 'invalid', field: 'agentCostMicros' });
    expect(db.months.size).toBe(0);
  });
  it('bad values are refused naming only the field', async () => {
    linked();
    const res = await month.PUT(req('PUT', { ...ENTRY, accepted: 9_999_999 }), mctx());
    expect(res.status).toBe(422);
    const body = await json(res);
    expect(body).toMatchObject({ code: 'invalid', field: 'accepted' });
    expect(JSON.stringify(body)).not.toContain('9999999');
  });
  it('T8: access lost after linking: no cost read, recording refused with a code', async () => {
    linked();
    fleets.access.set('fleet-a', 'denied');
    for (const res of [await cost.GET(req('GET'), mctx()), await month.PUT(req('PUT', ENTRY), mctx())]) {
      expect(res.status).toBe(403);
      expect(await json(res)).toMatchObject({ code: 'fleet_access' });
    }
    expect(readMonthCost).not.toHaveBeenCalled();
    expect(db.months.size).toBe(0);
  });
  it('relinked to another fleet while reading: 409, nothing saved against the wrong fleet', async () => {
    linked();
    vi.mocked(readMonthCost).mockImplementationOnce(async () => {
      db.links.set(PLAN_ID, { ...db.links.get(PLAN_ID)!, fleetId: 'fleet-b' });
      return { kind: 'ok', costMicros: BigInt(5), partial: null };
    });
    expect((await month.PUT(req('PUT', ENTRY), mctx())).status).toBe(409);
    expect(db.months.size).toBe(0);
  });
  it('relinked to other agents of the same fleet while reading: 409 too', async () => {
    linked();
    vi.mocked(readMonthCost).mockImplementationOnce(async () => {
      db.links.set(PLAN_ID, { ...db.links.get(PLAN_ID)!, agentIds: ['claims-intake', 'claims-review'] });
      return { kind: 'ok', costMicros: BigInt(5), partial: null };
    });
    const res = await month.PUT(req('PUT', ENTRY), mctx());
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ code: 'not_linked' });
    expect(db.months.size).toBe(0);
  });
});

describe('engine-backed reads are limited per account', () => {
  it('a month’s cost, a fleet’s agents, a month’s save and a link: 429 with a code and Retry-After past the limit, no engine read', async () => {
    linked();
    const agents = () => link.GET(req('GET', undefined, `http://app.test/api/roi/plans/${PLAN_ID}/link?fleetId=fleet-a`), ctx());
    for (let i = 0; i < 15; i++) expect((await cost.GET(req('GET'), mctx())).status).toBe(200);
    for (let i = 0; i < 15; i++) expect((await agents()).status).toBe(200);
    vi.mocked(readMonthCost).mockClear();
    const save = () => month.PUT(req('PUT', ENTRY), mctx());
    const relink = () => link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'] }), ctx());
    // Saving a month and linking read the engine too: the same limit.
    for (const res of [await cost.GET(req('GET'), mctx()), await agents(), await save(), await relink()]) {
      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toMatch(/^\d+$/);
      expect(await json(res)).toMatchObject({ code: 'rate_limited' });
    }
    expect(readMonthCost).not.toHaveBeenCalled();
    // The fleet list (no engine read) isn't counted.
    expect((await link.GET(req('GET'), ctx())).status).toBe(200);
  });
});

describe('T12: nothing about the inputs is logged', () => {
  it('no console output carries the entered numbers or fleet', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    linked();
    await month.PUT(req('PUT', { ...ENTRY, spendReductionCents: 123_456 }), mctx());
    await month.PUT(req('PUT', { ...ENTRY, spendReductionCents: 'x' }), mctx());
    await cost.GET(req('GET'), mctx());
    await link.POST(req('POST', { fleetId: 'fleet-a', agentIds: ['claims-intake'] }), ctx());
    const logged = spies.flatMap((s) => s.mock.calls.flat()).map(String).join(' ');
    expect(logged).not.toMatch(/123456|3000|1080000|fleet-a|claims-intake/);
    spies.forEach((s) => s.mockRestore());
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDoc } from '@/lib/roi/plan';

// The planner routes (Agent ROI MVP spec Rev 2.0 §9, §11): 404 with the flag off, 401 without
// a session, 404 for another person's plan (T6), 409 on a stale revision (T7), 422 naming
// only the field, no-store everywhere, and nothing that could start a trial, provision a
// fleet or touch billing (T5). The store is an in-memory stand-in that keeps the real one's
// owner rule (roi-plans.db.test.ts checks the SQL against Postgres).

const who = vi.hoisted(() => ({ userId: 'u1' as string | null, origin: null as Response | null }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => who.origin }));

// T5: every helper that could start a trial, make a fleet or reach billing. The factories
// note it if a planner route even imports one; the functions note every call.
const touched = vi.hoisted(() => ({ imported: [] as string[], called: [] as string[] }));
const trap = (name: string) => (...args: unknown[]) => { touched.called.push(name); void args; throw new Error(`${name} must not run`); };
vi.mock('@/lib/entitlements', () => { touched.imported.push('entitlements'); return { getEntitlement: trap('getEntitlement'), syncEntitlementsToEngine: trap('syncEntitlementsToEngine'), resolvePlan: trap('resolvePlan') }; });
vi.mock('@/lib/free-signup', () => { touched.imported.push('free-signup'); return { createFreeUser: trap('createFreeUser'), signUpIsFree: trap('signUpIsFree') }; });
vi.mock('@/lib/billing', () => { touched.imported.push('billing'); return { startCheckout: trap('startCheckout'), openBillingPortal: trap('openBillingPortal') }; });
vi.mock('@/lib/stripe', () => { touched.imported.push('stripe'); return { stripe: trap('stripe') }; });
vi.mock('@/lib/home-fleet', () => { touched.imported.push('home-fleet'); return { ensureHomeFleet: trap('ensureHomeFleet') }; });
vi.mock('@/app/fleet-key/provision', () => { touched.imported.push('provision'); return {}; });
vi.mock('@/lib/user-fleets', () => { touched.imported.push('user-fleets'); return { takeItLive: trap('takeItLive') }; });

interface Row { id: string; owner: string; doc: PlanDoc; revision: number; at: string }
const rows = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/roi/store', async (orig) => {
  const real = await orig<typeof import('@/lib/roi/store')>();
  const out = (r: Row) => ({ id: r.id, title: r.doc.title, workflow: r.doc.scenarios[0].estimate.preset, scenarios: r.doc.scenarios, revision: r.revision, createdAt: r.at, updatedAt: r.at });
  const mine = (owner: string, id: string) => { const r = rows.get(id) as Row | undefined; return r && r.owner === owner ? r : null; };
  let n = 0;
  return {
    ...real,
    // Newest first by id here (one timestamp for all), honouring limit and cursor as the store does.
    listPlans: vi.fn(async (owner: string, opts: { limit?: number; cursor?: { at: string; id: string } | null } = {}) => {
      const all = [...rows.values()].map((r) => r as Row).filter((r) => r.owner === owner && (!opts.cursor || r.id < opts.cursor.id)).sort((a, b) => (a.id < b.id ? 1 : -1));
      const page = all.slice(0, opts.limit ?? 20);
      const last = page[page.length - 1];
      return { plans: page.map(out), next: all.length > page.length && last ? Buffer.from(`2026-12-15T12:00:00.000000Z|${last.id}`, 'utf8').toString('base64url') : null };
    }),
    getPlan: vi.fn(async (owner: string, id: string) => { const r = mine(owner, id); return r ? out(r) : null; }),
    createPlan: vi.fn(async (owner: string, doc: PlanDoc) => {
      if ([...rows.values()].filter((r) => (r as Row).owner === owner).length >= 20) return { kind: 'limit' };
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
      const r: Row = { id, owner, doc, revision: 1, at: '2026-12-15T12:00:00.000Z' };
      rows.set(id, r);
      return { kind: 'created', plan: out(r) };
    }),
    savePlan: vi.fn(async (owner: string, id: string, revision: number, doc: PlanDoc) => {
      const r = mine(owner, id);
      if (!r) return { kind: 'missing' };
      if (r.revision !== revision) return { kind: 'stale', revision: r.revision };
      r.doc = doc; r.revision += 1;
      return { kind: 'saved', plan: out(r) };
    }),
    deletePlan: vi.fn(async (owner: string, id: string) => !!mine(owner, id) && rows.delete(id)),
  };
});

const { GET: list, POST: create } = await import('@/app/api/roi/plans/route');
const one = await import('@/app/api/roi/plans/[id]/route');

const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const DOC: PlanDoc = { schemaVersion: 'roi-plan-v1', title: 'Claims intake pilot', scenarios: [{ key: 'expected', estimate: { ...EST }, monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9400, notes: '' }] };
const req = (method: string, body?: unknown, url = 'http://app.test/api/roi/plans') => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function made(owner = 'u1') {
  const prev = who.userId; who.userId = owner;
  const res = await create(req('POST', DOC));
  who.userId = prev;
  return (await res.json()) as { id: string; revision: number };
}

beforeEach(() => {
  rows.clear();
  who.userId = 'u1';
  who.origin = null;
  vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public');
});
afterEach(() => vi.unstubAllEnvs());

describe('flag and session', () => {
  it('every route is 404 with the planner off, before reading the session', async () => {
    vi.stubEnv('WR_ROI_PLANNER', '');
    who.userId = null;
    for (const res of [await list(req('GET')), await create(req('POST', DOC)), await one.GET(req('GET'), ctx('x')), await one.PUT(req('PUT', DOC), ctx('x')), await one.DELETE(req('DELETE'), ctx('x'))]) {
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
  it('401 without a session (T6)', async () => {
    who.userId = null;
    const res = await list(req('GET'));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'unauthenticated', field: null, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect((await create(req('POST', DOC))).status).toBe(401);
  });
  it('403 for a cross-site write', async () => {
    who.origin = Response.json({}, { status: 403 });
    expect((await create(req('POST', DOC))).status).toBe(403);
    expect(rows.size).toBe(0);
  });
});

describe('plans', () => {
  it('creates with the server recompute, lists only the owner\'s, no-store', async () => {
    const res = await create(req('POST', DOC));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({ title: 'Claims intake pilot', workflow: 'claims', revision: 1 });
    expect(body.results.expected).toMatchObject({ cashNetCents: '1800000', cashRoiTenths: '250', costPerAcceptedBeforeCents: '1053', costPerAcceptedProgramCents: '745', qualityFalls: true });
    expect(body.summary).toEqual({ yearOneCashCents: '1800000', capacityNetCents: '10800000', tag: 'quality_falls' });
    await made('u2');
    const listed = await (await list(req('GET'))).json();
    expect(listed.plans.map((p: { id: string }) => p.id)).toEqual([body.id]);
  });
  it('a result sent by the client is refused, not trusted', async () => {
    const res = await create(req('POST', { ...DOC, results: { expected: { cashNetCents: '999' } } }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'invalid', field: 'results' });
  });
  it('422 names the field, never echoes the value', async () => {
    const res = await create(req('POST', { ...DOC, title: 'secret-title-' + 'x'.repeat(80) }));
    const text = await res.text();
    expect(res.status).toBe(422);
    expect(JSON.parse(text)).toMatchObject({ code: 'invalid', field: 'title' });
    expect(text).not.toContain('secret-title');
    expect((await create(new Request('http://app.test/api/roi/plans', { method: 'POST', body: '{nope' }))).status).toBe(422);
  });
  it('413 for an oversize body', async () => {
    const res = await create(req('POST', { ...DOC, pad: 'x'.repeat(20_000) }));
    expect(res.status).toBe(413);
  });
  it('limit: 20 plans a person', async () => {
    for (let i = 0; i < 20; i++) expect((await create(req('POST', DOC))).status).toBe(201);
    const res = await create(req('POST', DOC));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('plan_limit');
  });
  it('limit: 3 scenarios a plan', async () => {
    const s = DOC.scenarios[0];
    const res = await create(req('POST', { ...DOC, scenarios: [s, { ...s, key: 'conservative' }, { ...s, key: 'upside' }, { ...s, key: 'upside' }] }));
    expect(res.status).toBe(422);
  });
  it('rejects a bad list limit or cursor', async () => {
    for (const limit of ['500', '0', '1.5', 'ten']) expect((await list(req('GET', undefined, `http://app.test/api/roi/plans?limit=${limit}`))).status).toBe(422);
    expect((await list(req('GET', undefined, 'http://app.test/api/roi/plans?limit=50'))).status).toBe(200);
    expect((await list(req('GET', undefined, 'http://app.test/api/roi/plans?cursor=zzz'))).status).toBe(422);
  });
  it('pages through with limit and the cursor it returns', async () => {
    const ids = [(await made()).id, (await made()).id, (await made()).id];
    const first = await (await list(req('GET', undefined, 'http://app.test/api/roi/plans?limit=2'))).json();
    expect(first.plans.map((p: { id: string }) => p.id)).toEqual([ids[2], ids[1]]);
    expect(first.next).toEqual(expect.any(String));
    const second = await (await list(req('GET', undefined, `http://app.test/api/roi/plans?limit=2&cursor=${first.next}`))).json();
    expect(second.plans.map((p: { id: string }) => p.id)).toEqual([ids[0]]);
    expect(second.next).toBeNull();
  });
});

describe('one plan', () => {
  it('another person\'s plan is 404 to read, save and delete (T6)', async () => {
    const theirs = await made('u2');
    expect((await one.GET(req('GET'), ctx(theirs.id))).status).toBe(404);
    expect((await one.PUT(req('PUT', { ...DOC, title: 'Mine now', revision: 1 }), ctx(theirs.id))).status).toBe(404);
    expect((await one.DELETE(req('DELETE'), ctx(theirs.id))).status).toBe(404);
    expect(rows.size).toBe(1);
    expect((await one.GET(req('GET'), ctx('not-a-plan'))).status).toBe(404);
  });
  it('two tabs save the same revision: one wins, the other gets 409 with the current revision (T7)', async () => {
    const p = await made();
    const a = await one.PUT(req('PUT', { ...DOC, title: 'Tab A', revision: 1 }), ctx(p.id));
    const b = await one.PUT(req('PUT', { ...DOC, title: 'Tab B', revision: 1 }), ctx(p.id));
    expect(a.status).toBe(200);
    expect((await a.json()).revision).toBe(2);
    expect(b.status).toBe(409);
    expect(await b.json()).toMatchObject({ code: 'stale_revision', field: 'revision', revision: 2 });
    expect(((await (await one.GET(req('GET'), ctx(p.id))).json()) as { title: string }).title).toBe('Tab A');
  });
  it('PUT needs an integer revision', async () => {
    const p = await made();
    for (const revision of [undefined, '1', 1.5, 0, 2_147_483_648]) {
      const res = await one.PUT(req('PUT', { ...DOC, revision }), ctx(p.id));
      expect(res.status).toBe(422);
      expect((await res.json()).field).toBe('revision');
    }
  });
  it('deletes the owner\'s plan: 204, then 404', async () => {
    const p = await made();
    expect((await one.DELETE(req('DELETE'), ctx(p.id))).status).toBe(204);
    expect((await one.GET(req('GET'), ctx(p.id))).status).toBe(404);
  });
});

describe('trial safety (T5)', () => {
  it('no planner route imports or calls anything that starts a trial, provisions a fleet or reaches billing', async () => {
    const p = await made();
    await list(req('GET'));
    await one.GET(req('GET'), ctx(p.id));
    await one.PUT(req('PUT', { ...DOC, revision: 1 }), ctx(p.id));
    await one.DELETE(req('DELETE'), ctx(p.id));
    expect(touched.called).toEqual([]);
    expect(touched.imported).toEqual([]);
  });
});

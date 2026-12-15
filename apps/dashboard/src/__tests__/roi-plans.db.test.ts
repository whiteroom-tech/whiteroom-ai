import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDoc } from '@/lib/roi/plan';

// Against a real Postgres: migrations 028 (business cases) and 029 (monthly actuals),
// lib/roi/store.ts and lib/roi/actuals-store.ts (Agent ROI MVP spec Rev 2.0 §6, §7, §8, T6, T7,
// T8): owner-only reads and writes, the 20-plan limit, one winner of two saves from the same
// revision, the cursor, the fleet link and months, and an account's deletion through
// lib/account-closing.ts's deleteAccountRows taking its plans and their months with it. Skipped unless
// WR_TEST_DATABASE names a scratch database (its users and roi_plans tables are dropped and
// rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5432 wr_roi_test
//   WR_TEST_DATABASE=wr_roi_test DB_PORT=5432 npx vitest run src/__tests__/roi-plans.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(), EMAIL_FROM: 'x' }));
vi.mock('@/lib/stripe', () => ({ stripe: () => { throw new Error('no Stripe in this test'); } }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const DOC: PlanDoc = {
  schemaVersion: 'roi-plan-v1',
  title: 'Claims intake pilot',
  scenarios: [{ key: 'expected', estimate: { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 }, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null, notes: '' }],
};

const suite = DB ? describe : describe.skip;

suite('business cases against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let store: typeof import('@/lib/roi/store');
  let actuals: typeof import('@/lib/roi/actuals-store');
  let closing: typeof import('@/lib/account-closing');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', `DROP TABLE IF EXISTS roi_months, roi_plans, user_fleets, email_change_requests, subscriptions, users CASCADE;`]);
    // The base tables, as much of them as deleteAccountRows names.
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text);
      CREATE TABLE email_change_requests (user_id text REFERENCES users (id) ON DELETE CASCADE);
      CREATE TABLE subscriptions (user_id text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE);
      INSERT INTO users (id, email) VALUES ('t-a', 'a@example.test'), ('t-b', 'b@example.test');`]);
    psql(['-f', migration('028_roi_plans.sql')]);
    // Idempotent.
    psql(['-f', migration('028_roi_plans.sql')]);
    psql(['-f', migration('029_roi_actuals.sql')]);
    psql(['-f', migration('029_roi_actuals.sql')]);
    ({ db } = await import('@/lib/db'));
    store = await import('@/lib/roi/store');
    actuals = await import('@/lib/roi/actuals-store');
    closing = await import('@/lib/account-closing');
  });

  afterAll(async () => { await db().end(); });
  beforeEach(async () => {
    await q(`DELETE FROM roi_plans`);
    // An earlier test deletes an account: put both back.
    await q(`INSERT INTO users (id, email) VALUES ('t-a', 'a@example.test'), ('t-b', 'b@example.test') ON CONFLICT (id) DO NOTHING`);
  });

  const make = async (owner: string, title = DOC.title) => {
    const r = await store.createPlan(owner, { ...DOC, title });
    if (r.kind !== 'created') throw new Error('not created');
    return r.plan;
  };

  it('creates at revision 1 and reads back only for its owner (T6)', async () => {
    const p = await make('t-a');
    expect(store.isPlanId(p.id)).toBe(true);
    expect(p).toMatchObject({ title: DOC.title, workflow: 'claims', revision: 1, scenarios: DOC.scenarios });
    expect(await store.getPlan('t-a', p.id)).toMatchObject({ id: p.id });
    expect(await store.getPlan('t-b', p.id)).toBeNull();
    expect(await store.savePlan('t-b', p.id, 1, { ...DOC, title: 'Taken' })).toEqual({ kind: 'missing' });
    expect(await store.deletePlan('t-b', p.id)).toBe(false);
    expect((await store.getPlan('t-a', p.id))!.title).toBe(DOC.title);
    expect(await store.getPlan('t-a', "x' OR '1'='1")).toBeNull();
  });

  it('two saves from the same revision: exactly one wins, the other is stale (T7)', async () => {
    const p = await make('t-a');
    const [x, y] = await Promise.all([
      store.savePlan('t-a', p.id, 1, { ...DOC, title: 'Tab A' }),
      store.savePlan('t-a', p.id, 1, { ...DOC, title: 'Tab B' }),
    ]);
    const kinds = [x.kind, y.kind].sort();
    expect(kinds).toEqual(['saved', 'stale']);
    const now = await store.getPlan('t-a', p.id);
    expect(now!.revision).toBe(2);
    expect([x, y].find((r) => r.kind === 'stale')).toEqual({ kind: 'stale', revision: 2 });
  });

  it('keeps 20 plans a person, even when two tabs add at once', async () => {
    for (let i = 0; i < 19; i++) await make('t-a', `Plan ${i}`);
    const both = await Promise.all([store.createPlan('t-a', DOC), store.createPlan('t-a', DOC)]);
    expect(both.map((r) => r.kind).sort()).toEqual(['created', 'limit']);
    expect((await q(`SELECT count(*)::int AS n FROM roi_plans WHERE owner_user_id = 't-a'`))[0].n).toBe(20);
    expect((await store.createPlan('t-b', DOC)).kind).toBe('created');
  });

  it('lists newest first a page at a time, with an exact cursor', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await make('t-a', `Plan ${i}`)).id);
    await make('t-b');
    const first = await store.listPlans('t-a', { limit: 2 });
    expect(first.plans.map((p) => p.title)).toEqual(['Plan 4', 'Plan 3']);
    const second = await store.listPlans('t-a', { limit: 2, cursor: store.decodeCursor(first.next!) });
    const third = await store.listPlans('t-a', { limit: 2, cursor: store.decodeCursor(second.next!) });
    expect([...second.plans, ...third.plans].map((p) => p.title)).toEqual(['Plan 2', 'Plan 1', 'Plan 0']);
    expect(third.next).toBeNull();
  });

  it('a stored plan that fails the checks is listed as unreadable, never opened, and can be deleted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [{ id }] = await q(`INSERT INTO roi_plans (owner_user_id, title, workflow, scenarios) VALUES ('t-a', 'Hand edited', 'claims', '[{"key":"expected"}]') RETURNING id`);
    const listed = await store.listPlans('t-a');
    expect(listed.plans).toEqual([expect.objectContaining({ id, title: 'Hand edited', unreadable: true, scenarios: [] })]);
    expect(await store.getPlan('t-a', id)).toBeNull();
    expect(await store.deletePlan('t-a', id)).toBe(true);
    expect(String(vi.mocked(console.warn).mock.calls)).not.toContain(id);
  });

  it('refuses rows the checks forbid, even from SQL', async () => {
    await expect(q(`INSERT INTO roi_plans (owner_user_id, title, workflow, scenarios) VALUES ('t-a', '', 'claims', '[{}]')`)).rejects.toThrow();
    await expect(q(`INSERT INTO roi_plans (owner_user_id, title, workflow, scenarios) VALUES ('t-a', 'x', 'claims', '[]')`)).rejects.toThrow();
    await expect(q(`INSERT INTO roi_plans (owner_user_id, title, workflow, scenarios) VALUES ('nobody', 'x', 'claims', '[{}]')`)).rejects.toThrow();
  });

  it("an account's deletion (account-closing.ts) takes its plans and no one else's", async () => {
    await make('t-a');
    await make('t-a', 'Second');
    const kept = await make('t-b');
    await closing.deleteAccountRows(db(), 't-a');
    expect(await q(`SELECT owner_user_id FROM roi_plans ORDER BY owner_user_id`)).toEqual([{ owner_user_id: 't-b' }]);
    expect(await store.getPlan('t-b', kept.id)).not.toBeNull();
  });

  const ENTRY = { cases: 3000, accepted: 2820, humanSeconds: 1_080_000, otherCostCents: 443_880, spendReductionCents: -700_000 };
  const COST = { costMicros: BigInt(61_200_000), partial: null };
  const A = { fleetId: 'fleet-a', agentIds: ['a1'] };

  it('links a plan for its owner only, freezing the forecast; linking again replaces it', async () => {
    const p = await make('t-a');
    expect(await actuals.getLink('t-a', p.id)).toBeNull();
    expect(await actuals.getLink('t-b', p.id)).toBeUndefined();
    expect(await actuals.linkPlan('t-b', p.id, 'fleet-a', ['a1'], DOC.scenarios[0])).toBeNull();
    const l = await actuals.linkPlan('t-a', p.id, 'fleet-a', ['a1', 'a2'], DOC.scenarios[0]);
    expect(l).toMatchObject({ fleetId: 'fleet-a', agentIds: ['a1', 'a2'], forecast: DOC.scenarios[0] });
    await store.savePlan('t-a', p.id, 1, { ...DOC, title: 'Edited' });
    expect((await actuals.getLink('t-a', p.id))!.forecast).toEqual(DOC.scenarios[0]);
    const again = { ...DOC.scenarios[0], monthlyLaborReductionCents: 1 };
    await actuals.linkPlan('t-a', p.id, 'fleet-b', ['b1'], again);
    expect(await actuals.getLink('t-a', p.id)).toMatchObject({ fleetId: 'fleet-b', agentIds: ['b1'], forecast: again });
  });

  it('saves a month only for the owner and the link the cost was read for; a second save replaces it; bigints and nulls round-trip', async () => {
    const p = await make('t-a');
    expect(await actuals.saveMonth('t-a', p.id, A, '2026-11', ENTRY, COST, 't-a')).toBeNull(); // not linked
    await actuals.linkPlan('t-a', p.id, 'fleet-a', ['a1'], DOC.scenarios[0]);
    expect(await actuals.saveMonth('t-b', p.id, A, '2026-11', ENTRY, COST, 't-b')).toBeNull();
    expect(await actuals.saveMonth('t-a', p.id, { ...A, fleetId: 'fleet-x' }, '2026-11', ENTRY, COST, 't-a')).toBeNull();
    // Linked again to other agents of the same fleet while the cost was read: refused.
    expect(await actuals.saveMonth('t-a', p.id, { ...A, agentIds: ['a1', 'a2'] }, '2026-11', ENTRY, COST, 't-a')).toBeNull();
    const saved = await actuals.saveMonth('t-a', p.id, A, '2026-11', ENTRY, COST, 't-a');
    expect(saved).toEqual({ month: '2026-11', ...ENTRY, agentCostMicros: BigInt(61_200_000), costPartial: null });
    const partial = { unpriced: true, dropped: false, retention: true };
    await actuals.saveMonth('t-a', p.id, A, '2026-11', { ...ENTRY, accepted: null, spendReductionCents: null }, { costMicros: BigInt(5), partial }, 't-a');
    await actuals.saveMonth('t-a', p.id, A, '2026-10', ENTRY, COST, 't-a');
    const months = await actuals.listMonths('t-a', p.id);
    expect(months.map((m) => m.month)).toEqual(['2026-11', '2026-10']);
    expect(months[0]).toMatchObject({ accepted: null, spendReductionCents: null, agentCostMicros: BigInt(5), costPartial: partial });
    expect(await actuals.listMonths('t-b', p.id)).toEqual([]);
    // The Performance read: linked plans with the asked month.
    expect(await actuals.linkedPlans('t-a', '2026-10')).toEqual([expect.objectContaining({ id: p.id, month: expect.objectContaining({ month: '2026-10', cases: 3000 }) })]);
    expect((await actuals.linkedPlans('t-a', '2026-09'))[0].month).toBeNull();
    expect(await actuals.linkedPlans('t-b', '2026-10')).toEqual([]);
  });

  it('refuses month rows the checks forbid, even from SQL', async () => {
    const p = await make('t-a');
    const ins = (month: string, cases: number, accepted: number | null, cost = 1) =>
      q(`INSERT INTO roi_months (plan_id, month, agent_cost_micros, cases, accepted, human_seconds, other_cost_cents, recorded_by) VALUES ($1, $2::date, $3, $4, $5, 0, 0, 't-a')`, [p.id, month, cost, cases, accepted]);
    await expect(ins('2026-11-02', 1, null)).rejects.toThrow();
    await expect(ins('2026-11-01', 1, 2)).rejects.toThrow();
    await expect(ins('2026-11-01', -1, null)).rejects.toThrow();
    await expect(ins('2026-11-01', 1, null, -1)).rejects.toThrow();
    await ins('2026-11-01', 1, 1);
    await expect(ins('2026-11-01', 1, 1)).rejects.toThrow(); // one row a month
  });

  it("a plan's deletion, and its owner's account deletion, take its months", async () => {
    const p = await make('t-a');
    const other = await make('t-b');
    for (const [owner, plan] of [['t-a', p], ['t-b', other]] as const) {
      await actuals.linkPlan(owner, plan.id, 'fleet-a', ['a1'], DOC.scenarios[0]);
      await actuals.saveMonth(owner, plan.id, A, '2026-11', ENTRY, COST, owner);
    }
    const second = await make('t-a', 'Second');
    await actuals.linkPlan('t-a', second.id, 'fleet-a', ['a1'], DOC.scenarios[0]);
    await actuals.saveMonth('t-a', second.id, A, '2026-11', ENTRY, COST, 't-a');
    await store.deletePlan('t-a', second.id);
    expect((await q(`SELECT count(*)::int AS n FROM roi_months WHERE plan_id = $1`, [second.id]))[0].n).toBe(0);
    await closing.deleteAccountRows(db(), 't-a');
    expect(await q(`SELECT plan_id FROM roi_months`)).toEqual([{ plan_id: other.id }]);
  });
});

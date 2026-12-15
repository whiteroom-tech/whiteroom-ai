import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanDoc } from '@/lib/roi/plan';

// Against a real Postgres: migration 028 (business cases) and lib/roi/store.ts (Agent ROI MVP
// spec Rev 2.0 §7, §8, T6, T7): owner-only reads and writes, the 20-plan limit, one winner of
// two saves from the same revision, the cursor, and an account's deletion through
// lib/account-closing.ts's deleteAccountRows taking its plans with it. Skipped unless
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
  let closing: typeof import('@/lib/account-closing');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', `DROP TABLE IF EXISTS roi_plans, user_fleets, email_change_requests, subscriptions, users CASCADE;`]);
    // The base tables, as much of them as deleteAccountRows names.
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text);
      CREATE TABLE email_change_requests (user_id text REFERENCES users (id) ON DELETE CASCADE);
      CREATE TABLE subscriptions (user_id text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE);
      INSERT INTO users (id, email) VALUES ('t-a', 'a@example.test'), ('t-b', 'b@example.test');`]);
    psql(['-f', migration('028_roi_plans.sql')]);
    // Idempotent.
    psql(['-f', migration('028_roi_plans.sql')]);
    ({ db } = await import('@/lib/db'));
    store = await import('@/lib/roi/store');
    closing = await import('@/lib/account-closing');
  });

  afterAll(async () => { await db().end(); });
  beforeEach(async () => { await q(`DELETE FROM roi_plans`); });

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
});

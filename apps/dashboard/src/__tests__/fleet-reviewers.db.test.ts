import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: migration 020 and who counts as a fleet's reviewer
// (Rev 10, N7), checked on every use. Skipped unless WR_TEST_DATABASE names a
// scratch database (its users, user_fleets, organization and reviewer tables
// are dropped). Needs psql on PATH. For example:
//   createdb -h localhost -p 5433 wr_reviewers_test
//   WR_TEST_DATABASE=wr_reviewers_test DB_PORT=5433 npx vitest run src/__tests__/fleet-reviewers.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

// The base tables have no DDL in this repo: a stand-in with the columns read here.
const BASE_SCHEMA = `
DROP TABLE IF EXISTS control_actions, fleet_reviewers, organization_members, organizations, user_fleets, users CASCADE;
CREATE TABLE users (
  id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
  fleet_provisioned_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_fleets (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, fleet_id text,
  fleet_token text, fleet_token_enc text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organizations (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE organization_members (
  org_id text NOT NULL REFERENCES organizations(id), user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL DEFAULT 'member', status text NOT NULL DEFAULT 'active', PRIMARY KEY (org_id, user_id)
);
CREATE UNIQUE INDEX organization_members_one_active_idx ON organization_members (user_id) WHERE status = 'active';`;
// Owner tokens: obvious placeholders.
const OWNER_TOKEN = 'test-owner-token';
const OTHER_TOKEN = 'test-other-token';

const suite = DB ? describe : describe.skip;

suite('fleet reviewers against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let rv: typeof import('@/lib/fleet-reviewers');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', BASE_SCHEMA]);
    psql(['-f', migration('009_control_actions.sql')]);
    psql(['-f', migration('020_fleet_reviewers.sql')]);
    // Idempotent, like every migration: a second run changes nothing.
    psql(['-f', migration('020_fleet_reviewers.sql')]);
    ({ db } = await import('@/lib/db'));
    rv = await import('@/lib/fleet-reviewers');
  });
  afterAll(async () => { await db?.().end(); });
  beforeEach(async () => {
    await q('TRUNCATE control_actions, fleet_reviewers, organization_members, organizations, user_fleets, users CASCADE');
    // owner provisioned f1 (plain token, as a D1 row); f2 is someone else's. mate is in owner's org; stranger isn't.
    await q(`INSERT INTO users (id, email, name, fleet_id, fleet_token) VALUES ('owner', 'owner@example.com', 'Owner', 'f1', $1),
             ('other', 'other@example.com', NULL, 'f2', $2), ('mate', 'mate@example.com', 'Mate', NULL, NULL),
             ('stranger', 'stranger@example.com', NULL, NULL, NULL)`, [OWNER_TOKEN, OTHER_TOKEN]);
    await q(`INSERT INTO organizations (id, name) VALUES ('o1', 'Acme')`);
    await q(`INSERT INTO organization_members (org_id, user_id, role) VALUES ('o1', 'owner', 'owner'), ('o1', 'mate', 'member')`);
  });

  it('keeps one row per fleet and reviewer, and drops it with the user', async () => {
    expect(await rv.grantReviewer('f1', 'mate', 'owner')).toBe(true);
    expect(await rv.grantReviewer('f1', 'mate', 'owner')).toBe(false);
    expect(await q('SELECT fleet_id, reviewer_user_id, granted_by FROM fleet_reviewers')).toEqual([{ fleet_id: 'f1', reviewer_user_id: 'mate', granted_by: 'owner' }]);
    await expect(q(`INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by) VALUES ('f1', 'mate', 'owner')`)).rejects.toThrow();
    await expect(q(`INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by) VALUES ('f1', 'ghost', 'owner')`)).rejects.toThrow();
    await q(`DELETE FROM organization_members WHERE user_id = 'mate'`);
    await q(`DELETE FROM users WHERE id = 'mate'`);
    expect(await q('SELECT * FROM fleet_reviewers')).toEqual([]);
  });

  it('gives a granted member the owner’s stored token for that fleet only', async () => {
    await rv.grantReviewer('f1', 'mate', 'owner');
    expect(await rv.reviewerAccess('f1', 'mate')).toEqual({ ownerId: 'owner', token: OWNER_TOKEN });
    expect(await rv.reviewerAccess('f2', 'mate')).toMatchObject({ status: 403 });
    expect(await rv.reviewedFleets('mate')).toEqual({ fleets: [{ fleetId: 'f1', owner: 'Owner', ownerMustReopen: false }], listed: 1, total: 1 });
  });

  it('refuses a member who wasn’t granted, and someone outside the organization even with a row', async () => {
    expect(await rv.reviewerAccess('f1', 'mate')).toMatchObject({ status: 403 });
    await q(`INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by) VALUES ('f1', 'stranger', 'owner')`);
    expect(await rv.reviewerAccess('f1', 'stranger')).toMatchObject({ status: 403 });
    expect((await rv.reviewedFleets('stranger')).fleets).toEqual([]);
  });

  it('refuses a member who left the organization at once, and lists them as not counting', async () => {
    await rv.grantReviewer('f1', 'mate', 'owner');
    await q(`UPDATE organization_members SET status = 'removed' WHERE user_id = 'mate'`);
    expect(await rv.reviewerAccess('f1', 'mate')).toMatchObject({ status: 403 });
    expect((await rv.reviewedFleets('mate')).fleets).toEqual([]);
    expect(await rv.listReviewers('f1', 'owner')).toMatchObject([{ userId: 'mate', eligible: false }]);
  });

  it('lets a grant lapse when the fleet has a new owner', async () => {
    await rv.grantReviewer('f1', 'mate', 'owner');
    // owner lets f1 go; other links it and becomes its owner.
    await q(`UPDATE users SET fleet_id = NULL, fleet_token = NULL WHERE id = 'owner'`);
    await q(`INSERT INTO user_fleets (id, user_id, fleet_id, fleet_token) VALUES ('uf1', 'other', 'f1', $1)`, [OWNER_TOKEN]);
    expect(await rv.reviewerAccess('f1', 'mate')).toMatchObject({ status: 403 });
    expect(await rv.listReviewers('f1', 'other')).toEqual([]);
  });

  it('never makes the owner their own reviewer; a removal keeps the row as revoked, and a new grant clears it', async () => {
    await q(`INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by) VALUES ('f1', 'owner', 'owner')`);
    expect(await rv.reviewerAccess('f1', 'owner')).toMatchObject({ status: 403 });
    await rv.grantReviewer('f1', 'mate', 'owner');
    expect(await rv.removeReviewer('f1', 'mate', 'owner')).toBe(true);
    expect(await rv.removeReviewer('f1', 'mate', 'owner')).toBe(false);
    expect(await rv.reviewerAccess('f1', 'mate')).toMatchObject({ status: 403 });
    expect(await rv.listReviewers('f1', 'owner')).toEqual([]);
    expect((await rv.reviewedFleets('mate')).fleets).toEqual([]);
    const [row] = await q(`SELECT revoked_by, revoked_at IS NOT NULL AS revoked FROM fleet_reviewers WHERE reviewer_user_id = 'mate'`);
    expect(row).toEqual({ revoked_by: 'owner', revoked: true });
    expect(await rv.grantReviewer('f1', 'mate', 'owner')).toBe(true);
    expect(await q(`SELECT revoked_by, revoked_at FROM fleet_reviewers WHERE reviewer_user_id = 'mate'`)).toEqual([{ revoked_by: null, revoked_at: null }]);
    expect(await rv.reviewerAccess('f1', 'mate')).toMatchObject({ ownerId: 'owner' });
  });

  it('says the owner must open the fleet again when the owner’s token isn’t stored', async () => {
    await rv.grantReviewer('f1', 'mate', 'owner');
    await q(`UPDATE users SET fleet_token = NULL WHERE id = 'owner'`);
    expect(await rv.reviewerAccess('f1', 'mate')).toEqual({ status: 503, error: rv.OWNER_MUST_REOPEN, ownerMustReopen: true });
    expect(await rv.reviewedFleets('mate')).toEqual({ fleets: [{ fleetId: 'f1', owner: 'Owner', ownerMustReopen: true }], listed: 1, total: 1 });
  });

  it('judges the owner as controlAccessError does: a first holder on an old row without a fleet id counts', async () => {
    // Nobody provisioned f3. 'other' linked it first on an old row with no fleet id; the owner linked it later.
    await q(`INSERT INTO user_fleets (id, user_id, fleet_id, fleet_token, created_at) VALUES
             ('uf-old', 'other', NULL, 'test-f3-token', now() - interval '2 days'), ('uf-new', 'owner', 'f3', 'test-f3-token', now())`);
    await rv.grantReviewer('f3', 'mate', 'owner');
    // fleetHolders counts the old row by its token, so 'owner' doesn't own f3 and the grant doesn't count.
    expect(await rv.reviewerAccess('f3', 'mate')).toMatchObject({ status: 403 });
    // The batched owner check behind the list applies the same rule.
    expect((await rv.reviewedFleets('mate')).fleets).toEqual([]);
    // And still finds the owner it should: the owner's own grant on f1 lists.
    await rv.grantReviewer('f1', 'mate', 'owner');
    expect((await rv.reviewedFleets('mate')).fleets.map((f) => f.fleetId)).toEqual(['f1']);
  });

  it('cuts the list at its limit and says how many there are, filtering revoked grants first; one holders read for all', async () => {
    // owner holds f4..f6 by link too; mate reviews f1, f4, f5, f6, and a revoked grant on f2's owner's fleet doesn't count.
    await q(`INSERT INTO user_fleets (id, user_id, fleet_id, fleet_token) VALUES ('u4', 'owner', 'f4', 'test-f4-token'), ('u5', 'owner', 'f5', 'test-f5-token'), ('u6', 'owner', 'f6', 'test-f6-token')`);
    for (const f of ['f1', 'f4', 'f5', 'f6']) await rv.grantReviewer(f, 'mate', 'owner');
    await q(`INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by, revoked_at, revoked_by) VALUES ('f0', 'mate', 'owner', now(), 'owner')`);
    const spy = vi.spyOn(db(), 'query');
    const got = await rv.reviewedFleets('mate', db(), 2);
    expect(got).toEqual({ fleets: [{ fleetId: 'f1', owner: 'Owner', ownerMustReopen: false }, { fleetId: 'f4', owner: 'Owner', ownerMustReopen: false }], listed: 2, total: 4 });
    // The grants, then one holders read for every listed fleet.
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    expect((await rv.reviewedFleets('mate')).fleets.map((f) => f.fleetId)).toEqual(['f1', 'f4', 'f5', 'f6']);
  });

  it('records a reviewer change’s subject in control_actions', async () => {
    const { recordControlAction } = await import('@/lib/control-actions');
    await recordControlAction('owner', 'f1', 'reviewer_add', '{}', '{}', 'mate');
    expect(await q('SELECT action, user_id, subject_user_id FROM control_actions')).toEqual([{ action: 'reviewer_add', user_id: 'owner', subject_user_id: 'mate' }]);
  });
});

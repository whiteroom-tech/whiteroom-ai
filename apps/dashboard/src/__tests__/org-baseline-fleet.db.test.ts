import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The fleet owner's side of org baseline rules (B-P4) against a real Postgres:
// the Controls page's view read, the one-time notice and the invite's rule
// count, signed in as different accounts. Skipped unless WR_TEST_DATABASE
// names a scratch database (its org tables, users and user_fleets are dropped
// and rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5433 wr_org_test
//   WR_TEST_DATABASE=wr_org_test DB_PORT=5433 npx vitest run src/__tests__/org-baseline-fleet.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

const s = vi.hoisted(() => ({ user: null as string | null, dbCalls: 0 }));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => (s.user ? { user: { id: s.user } } : null) }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
vi.mock('@/lib/db', async (orig) => {
  const real = await orig<typeof import('@/lib/db')>();
  return { ...real, db: () => { s.dbCalls++; return real.db(); } };
});

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('org baseline, the fleet owner’s side, against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let view: typeof import('@/lib/org-baseline-view');
  let notice: typeof import('@/lib/org-baseline-notice');
  let store: typeof import('@/lib/org-console-notice-store');
  let orgs: typeof import('@/lib/organizations');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;
  const as = (user: string | null) => { s.user = user; };

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', `DROP TABLE IF EXISTS org_rule_status, org_fleet_exclusions, org_rules, org_console_notice, control_actions, organization_audit_log, organization_members, organizations, user_fleets, users CASCADE;
      DROP SEQUENCE IF EXISTS org_baseline_gen;`]);
    // The base users / user_fleets tables have no DDL in this repo: stand-ins with the columns these read.
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
        created_at timestamptz NOT NULL DEFAULT now(), fleet_provisioned_at timestamptz);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text, fleet_token text, fleet_token_enc text,
        label text, created_at timestamptz NOT NULL DEFAULT now());`]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-f', migration('009_control_actions.sql')]);
    psql(['-c', 'ALTER TABLE control_actions ADD COLUMN IF NOT EXISTS subject_user_id text']);
    psql(['-f', migration('024_org_console_notice.sql')]);
    psql(['-f', migration('025_org_baseline_rules.sql')]);
    // Placeholder accounts. t-own owns fleet-own and is in Acme; t-adm is Acme's admin; t-old was its admin and left (no membership row);
    // t-link holds fleet-own too (linked later); t-x owns fleet-x and is in no org; t-sb holds only a Sandbox fleet;
    // t-out's only fleet is left out; t-inv is invited to Acme.
    psql(['-c', `INSERT INTO users (id, name, fleet_id, fleet_token) VALUES
        ('t-own', 'Olu Owner', 'fleet-own', 'wr_tok_a'), ('t-adm', 'Priya Shah', NULL, NULL), ('t-old', 'Sam Former', NULL, NULL),
        ('t-anon', '', NULL, NULL), ('t-x', 'Xan', 'fleet-x', 'wr_tok_b'), ('t-sb', 'Sandy', NULL, NULL),
        ('t-out', 'Otto', 'fleet-out', 'wr_tok_c'), ('t-inv', 'Ivy', 'fleet-inv', 'wr_tok_d'), ('t-link', 'Lin', NULL, NULL);
      INSERT INTO user_fleets (user_id, fleet_id, fleet_token, label, created_at) VALUES
        ('t-sb', 'sandbox-sb', 'wr_tok_e', 'Sandbox', now()), ('t-link', 'fleet-own', 'wr_tok_a', 'Shared', now() + interval '1 day');
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Acme'), ('t-o2', 'Other');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'member', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-sb', 'member', 'active'), ('t-o', 't-out', 'member', 'active'), ('t-o', 't-inv', 'member', 'invited'),
        ('t-o', 't-anon', 'admin', 'active'), ('t-o2', 't-x', 'owner', 'active');
      INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES
        ('t-o', 'model_allowlist', '{"allowedModels":["model-a"]}', 'watch'), ('t-o', 'loop_breaker', '{"threshold":5,"scope":"run"}', 'watch');
      INSERT INTO org_fleet_exclusions (org_id, fleet_id) VALUES ('t-o', 'fleet-out');
      INSERT INTO org_console_notice (user_id, org_id, kind) VALUES
        ('t-own', 't-o', 'baseline'), ('t-sb', 't-o', 'baseline'), ('t-out', 't-o', 'baseline'), ('t-x', 't-o2', 'baseline');
      INSERT INTO control_actions (fleet_id, action, rule_id, user_id) VALUES
        ('fleet-own', 'org_rules_sync', 'r1', 't-adm'), ('fleet-own', 'org_rules_sync', 'r2', 't-old'),
        ('fleet-own', 'org_rules_sync', NULL, 't-own'), ('fleet-own', 'org_rules_sync', 'r3', 't-anon'),
        ('fleet-own', 'rule_update', 'r4', 't-x'), ('fleet-x', 'org_rules_sync', 'r5', 't-adm');`]);
    ({ db } = await import('@/lib/db'));
    view = await import('@/lib/org-baseline-view');
    notice = await import('@/lib/org-baseline-notice');
    store = await import('@/lib/org-console-notice-store');
    orgs = await import('@/lib/organizations');
  });
  beforeEach(() => { process.env.WR_ORG_BASELINE = 'on'; as(null); s.dbCalls = 0; });
  afterAll(async () => { await db?.().end(); });

  describe('readOrgBaselineView', () => {
    const ALL = ['t-adm', 't-old', 't-own', 't-anon', 't-x', 't-stranger'];

    it('flag off: OFF, and no database read at all', async () => {
      process.env.WR_ORG_BASELINE = 'off';
      as('t-own');
      expect(await view.readOrgBaselineView('fleet-own', ALL)).toEqual({ on: false, orgName: null, labels: {} });
      expect(s.dbCalls).toBe(0);
    });

    it('not signed in, or signed in without the fleet: no org, nobody named', async () => {
      expect(await view.readOrgBaselineView('fleet-own', ALL)).toEqual({ on: true, orgName: null, labels: {} });
      as('t-x');
      expect(await view.readOrgBaselineView('fleet-own', ALL)).toEqual({ on: true, orgName: null, labels: {} });
      as('t-adm'); // Acme's admin, but the fleet isn't theirs to read here.
      expect(await view.readOrgBaselineView('fleet-own', ALL)).toEqual({ on: true, orgName: null, labels: {} });
    });

    it('a holder whose owner is in no org: no org name', async () => {
      as('t-inv'); // only invited
      expect(await view.readOrgBaselineView('fleet-inv', ['t-adm'])).toEqual({ on: true, orgName: null, labels: {} });
    });

    it('another org’s admin who synced the fleet before is named by name, never as this org’s admin or by its name', async () => {
      as('t-x');
      expect(await view.readOrgBaselineView('fleet-x', ['t-adm'])).toEqual({ on: true, orgName: 'Other', labels: { 't-adm': 'Priya Shah' } });
    });

    it('a holder in an org: its name, and a label only for accounts that synced this fleet', async () => {
      for (const who of ['t-own', 't-link']) {
        as(who);
        expect(await view.readOrgBaselineView('fleet-own', ALL)).toEqual({
          on: true, orgName: 'Acme',
          labels: {
            't-adm': 'Priya Shah (org admin)', // a current admin
            't-old': 'Sam Former', // no longer one: their name, no "(org admin)"
            't-own': 'Your organization', // the owner's own put-right
            't-anon': 'An org admin', // no name on the account
          },
        });
      }
    });

    it('only names accounts it is asked about', async () => {
      as('t-own');
      expect((await view.readOrgBaselineView('fleet-own', ['t-adm'])).labels).toEqual({ 't-adm': 'Priya Shah (org admin)' });
      expect((await view.readOrgBaselineView('fleet-own', 'nonsense')).labels).toEqual({});
    });
  });

  describe('the baseline notice', () => {
    it('baselineNoticeFor: a member with a covered fleet gets the org name and rule count', async () => {
      expect(await store.baselineNoticeFor('t-own')).toEqual({ orgName: 'Acme', rules: 2 });
    });

    it('nothing for a member whose only fleet is Sandbox or left out, or whose org has no rules', async () => {
      expect(await store.baselineNoticeFor('t-sb')).toBeNull();
      expect(await store.baselineNoticeFor('t-out')).toBeNull();
      expect(await store.baselineNoticeFor('t-x')).toBeNull();
    });

    it('nothing for a member who only holds a linked fleet someone else owns', async () => {
      // t-link holds fleet-own through user_fleets; t-own owns it.
      await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o', 't-link', 'member', 'active')`);
      await q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-link', 't-o', 'baseline')`);
      expect(await store.baselineNoticeFor('t-link')).toBeNull();
      await q(`DELETE FROM org_console_notice WHERE user_id = 't-link'`);
      await q(`DELETE FROM organization_members WHERE user_id = 't-link'`);
    });

    it('nothing for a member who left, or once the org is deleted', async () => {
      await q(`DELETE FROM organization_members WHERE user_id = 't-own'`);
      expect(await store.baselineNoticeFor('t-own')).toBeNull();
      await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o', 't-own', 'member', 'active')`);
      expect(await store.baselineNoticeFor('t-own')).toEqual({ orgName: 'Acme', rules: 2 });
      await q(`INSERT INTO organizations (id, name) VALUES ('t-gone', 'Gone')`);
      await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-gone', 't-inv', 'member', 'active')`);
      await q(`INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES ('t-gone', 'loop_breaker', '{"threshold":5,"scope":"run"}', 'watch')`);
      await q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-inv', 't-gone', 'baseline')`);
      expect(await store.baselineNoticeFor('t-inv')).toEqual({ orgName: 'Gone', rules: 1 });
      await q(`DELETE FROM organizations WHERE id = 't-gone'`);
      expect(await store.baselineNoticeFor('t-inv')).toBeNull();
    });

    it('readOrgBaselineNotice: none with the flag off (no read), null signed out, the member’s own otherwise', async () => {
      process.env.WR_ORG_BASELINE = 'off';
      as('t-own');
      expect(await notice.readOrgBaselineNotice()).toBe('none');
      expect(s.dbCalls).toBe(0);
      process.env.WR_ORG_BASELINE = 'on';
      as(null);
      expect(await notice.readOrgBaselineNotice()).toBeNull();
      as('t-adm');
      expect(await notice.readOrgBaselineNotice()).toBe('none');
      as('t-own');
      expect(await notice.readOrgBaselineNotice()).toEqual({ orgName: 'Acme', rules: 2 });
    });

    it('dismissOrgBaselineNotice with the flag off: nothing removed, so it still shows once the flag is on', async () => {
      process.env.WR_ORG_BASELINE = 'off';
      as('t-own');
      expect(await notice.dismissOrgBaselineNotice()).toBe(false);
      process.env.WR_ORG_BASELINE = 'on';
      expect(await q(`SELECT kind FROM org_console_notice WHERE user_id = 't-own' AND kind = 'baseline'`)).toHaveLength(1);
    });

    it('dismissOrgBaselineNotice: only the signed-in member’s own baseline row goes', async () => {
      await q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-own', 't-o', 'console') ON CONFLICT DO NOTHING`);
      as(null);
      expect(await notice.dismissOrgBaselineNotice()).toBe(false);
      as('t-sb');
      expect(await notice.dismissOrgBaselineNotice()).toBe(true);
      expect(await q(`SELECT user_id, kind FROM org_console_notice WHERE user_id IN ('t-own', 't-sb') ORDER BY user_id, kind`))
        .toEqual([{ user_id: 't-own', kind: 'baseline' }, { user_id: 't-own', kind: 'console' }]);
      as('t-own');
      expect(await notice.dismissOrgBaselineNotice()).toBe(true);
      expect(await notice.readOrgBaselineNotice()).toBe('none');
      expect(await q(`SELECT kind FROM org_console_notice WHERE user_id = 't-own'`)).toEqual([{ kind: 'console' }]);
    });
  });

  describe('the invite line’s rule count (getMyOrganization)', () => {
    it('counts the inviting org’s rules with the flag on; leaves it out with it off', async () => {
      as('t-inv');
      const on = await orgs.getMyOrganization({ usage: false });
      expect(on.invitations).toEqual([expect.objectContaining({ orgName: 'Acme', orgRules: 2 })]);
      process.env.WR_ORG_BASELINE = 'off';
      const off = await orgs.getMyOrganization({ usage: false });
      expect(off.invitations[0]).not.toHaveProperty('orgRules');
    });

    it('an org with no rules: zero, so the card says nothing', async () => {
      await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o2', 't-inv', 'member', 'invited')`);
      as('t-inv');
      const r = await orgs.getMyOrganization({ usage: false });
      expect(r.invitations.find((i) => i.orgName === 'Other')).toMatchObject({ orgRules: 0 });
    });
  });
});

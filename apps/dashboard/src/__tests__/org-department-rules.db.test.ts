import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: a department's rules (department managers MVP
// §5.4, §5.5) on migrations 006, 009, 024–027. mutateDepartment's checks under
// the lock, saveDepartmentRules' stricter-only refusals, version check and
// audit, which fleets a department's save goes to, and a sync that reads the
// owner's department in its snapshot. Skipped unless WR_TEST_DATABASE names a
// scratch database (its org tables, users and user_fleets are dropped and
// rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5433 wr_dept_rules_test
//   WR_TEST_DATABASE=wr_dept_rules_test DB_PORT=5433 npx vitest run src/__tests__/org-department-rules.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
// Department moves re-sync after the commit: not what these tests look at.
const syncOrgFleets = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/org-baseline-sync', async (orig) => ({ ...(await orig<typeof import('@/lib/org-baseline-sync')>()), syncOrgFleets }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('department rules against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let rules: typeof import('@/lib/org-department-rules');
  let dept: typeof import('@/lib/org-departments');
  let base: typeof import('@/lib/org-baseline');
  let sync: typeof import('@/lib/org-baseline-sync');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;
  const as = (id: string) => ({ actor: { id, email: `${id}@acme.test` }, orgId: 't-o', as: 'org' as const });
  const admin = as('t-adm');
  const cap = (dailyCap: number, version: number | null = null, mode = 'watch') => ({ ruleType: 'spend_cap', version, mode, params: { dailyCap, scope: 'day', unit: 'dollars' } });
  const gen = async () => Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, rules: [], on: [] }), { status: 200 }));
  let claims: string;
  let sales: string;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    process.env.WR_ORG_BASELINE = 'on';
    process.env.WR_DASHBOARD_SERVICE_SECRET = 'test-secret-placeholder';
    delete process.env.WR_ORG_DEPARTMENTS;
    psql(['-c', `DROP TABLE IF EXISTS department_rules, org_department_members, org_departments, org_rule_status, org_fleet_exclusions, org_rules,
        org_console_notice, control_actions, organization_audit_log, organization_members, organizations, user_fleets, users CASCADE;
      DROP SEQUENCE IF EXISTS org_baseline_gen;`]);
    // The base users / user_fleets tables have no DDL in this repo: stand-ins with the columns these read.
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
        created_at timestamptz NOT NULL DEFAULT now(), fleet_provisioned_at timestamptz);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text, fleet_token text, fleet_token_enc text,
        label text, created_at timestamptz NOT NULL DEFAULT now());`]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-f', migration('009_control_actions.sql')]);
    psql(['-c', 'ALTER TABLE control_actions ADD COLUMN IF NOT EXISTS subject_user_id text']);
    psql(['-c', `INSERT INTO users (id, email, fleet_id, fleet_token) VALUES ('t-own', 'own@acme.test', NULL, NULL), ('t-adm', 'adm@acme.test', NULL, NULL),
        ('t-mgr', 'mgr@acme.test', 'fleet-mgr', 'wr_tok_mgr_placeholder'), ('t-mem', 'mem@acme.test', 'fleet-mem', 'wr_tok_mem_placeholder'),
        ('t-sales', 'sales@acme.test', 'fleet-sales', 'wr_tok_sales_placeholder'), ('t-x', 'x@acme.test', NULL, NULL);
      INSERT INTO user_fleets (user_id, fleet_id, fleet_token, label) VALUES ('t-mem', 'sandbox-mem', 'wr_tok_sb_placeholder', 'Sandbox'), ('t-mem', 'fleet-mem2', 'wr_tok_mem2_placeholder', 'Second');
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Acme'), ('t-o2', 'Other');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'owner', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-mgr', 'member', 'active'),
        ('t-o', 't-mem', 'member', 'active'), ('t-o', 't-sales', 'member', 'active'), ('t-o2', 't-x', 'owner', 'active');`]);
    psql(['-f', migration('024_org_console_notice.sql')]);
    psql(['-f', migration('025_org_baseline_rules.sql')]);
    psql(['-f', migration('026_org_departments.sql')]);
    psql(['-f', migration('027_org_rule_status_on.sql')]);
    // Idempotent.
    psql(['-f', migration('027_org_rule_status_on.sql')]);
    ({ db } = await import('@/lib/db'));
    rules = await import('@/lib/org-department-rules');
    dept = await import('@/lib/org-departments');
    base = await import('@/lib/org-baseline');
    sync = await import('@/lib/org-baseline-sync');
    // The org's $10 cap, on Enforce; Claims (manager t-mgr, member t-mem) and Sales (t-sales, its manager).
    await base.saveOrgRules(admin, [cap(10, null, 'enforce')]);
    claims = await dept.createDepartment(admin, 'Claims');
    sales = await dept.createDepartment(admin, 'Sales');
    for (const [u, d] of [['t-mgr', claims], ['t-mem', claims], ['t-sales', sales]]) await dept.placeMember(admin, u, d);
    await dept.setManager(admin, 't-mgr', true);
    await dept.setManager(admin, 't-sales', true);
  });
  beforeEach(async () => {
    await q(`DELETE FROM department_rules`);
    await q(`DELETE FROM organization_audit_log WHERE action = 'department_rules.save'`);
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => { await db?.().end(); });

  it('an admin adds a stricter cap: saved at version 1, a new gen, and the audit names who, their role, the department and the rule', async () => {
    const gen0 = await gen();
    const saved = await rules.saveDepartmentRules(admin, claims, [cap(5)]);
    expect(saved.rules.map((r) => [r.ruleType, r.mode, r.version, r.params.dailyCap])).toEqual([['spend_cap', 'watch', 1, 5]]);
    expect(await gen()).toBeGreaterThan(gen0);
    const [log] = await q(`SELECT actor_user_id, details FROM organization_audit_log WHERE action = 'department_rules.save'`);
    expect(log).toEqual({
      actor_user_id: 't-adm',
      details: {
        departmentId: claims, department: 'Claims', role: 'admin',
        changes: [{ ruleType: 'spend_cap', ruleId: saved.rules[0].id, before: null, after: { mode: 'watch', response: null, alsoNotify: false, params: { dailyCap: 5, scope: 'day', unit: 'dollars' } } }],
      },
    });
  });

  it('refuses a cap at or above the org’s, and a mode of Off; nothing is stored', async () => {
    await expect(rules.saveDepartmentRules(admin, claims, [cap(12)])).rejects.toThrow('Only stricter than the org’s $10.');
    await expect(rules.saveDepartmentRules(admin, claims, [cap(5, null, 'off')])).rejects.toThrow('Choose Watch or Enforce.');
    expect(await q(`SELECT 1 FROM department_rules`)).toEqual([]);
  });

  it('the department’s manager may save (named as manager); a member, another department’s manager or an unmarked manager may not', async () => {
    await rules.saveDepartmentRules(as('t-mgr'), claims, [cap(5)]);
    expect((await q(`SELECT details->>'role' AS role FROM organization_audit_log WHERE action = 'department_rules.save'`))[0].role).toBe('manager');
    await expect(rules.saveDepartmentRules(as('t-mem'), claims, [cap(4, 1)])).rejects.toThrow('You no longer manage Claims. Reload.');
    await expect(rules.saveDepartmentRules(as('t-sales'), claims, [cap(4, 1)])).rejects.toThrow('You no longer manage Claims. Reload.');
    await dept.setManager(admin, 't-mgr', false);
    await expect(rules.saveDepartmentRules(as('t-mgr'), claims, [cap(4, 1)])).rejects.toThrow('You no longer manage Claims. Reload.');
    await dept.setManager(admin, 't-mgr', true);
    expect((await q(`SELECT version FROM department_rules`))[0].version).toBe(1);
  });

  it('another org’s department, or someone outside the org, is refused', async () => {
    const theirs = await dept.createDepartment({ ...as('t-x'), orgId: 't-o2' }, 'Theirs');
    await expect(rules.saveDepartmentRules(admin, theirs, [cap(5)])).rejects.toThrow('That department no longer exists. Reload.');
    await expect(rules.saveDepartmentRules(as('t-x'), claims, [cap(5)])).rejects.toThrow('Not allowed.');
  });

  it('the version check: an old version changes nothing; Off takes the rule away, logged with its id', async () => {
    const [saved] = (await rules.saveDepartmentRules(admin, claims, [cap(5)])).rules;
    await rules.saveDepartmentRules(admin, claims, [cap(4, 1)]);
    await expect(rules.saveDepartmentRules(admin, claims, [cap(3, 1)])).rejects.toThrow('Someone changed this. Reload.');
    expect((await q(`SELECT params->>'dailyCap' AS cap, version FROM department_rules`))[0]).toEqual({ cap: '4', version: 2 });
    expect((await rules.saveDepartmentRules(admin, claims, [{ ruleType: 'spend_cap', version: 2, remove: true }])).rules).toEqual([]);
    const [last] = await q(`SELECT details FROM organization_audit_log WHERE action = 'department_rules.save' ORDER BY id DESC LIMIT 1`);
    expect(last.details.changes).toMatchObject([{ ruleType: 'spend_cap', ruleId: saved.id, after: null }]);
  });

  it('a department’s save goes to its people’s covered fleets only: not Sandbox, not left out, not another department’s', async () => {
    expect((await rules.departmentFleetIds('t-o', claims)).sort()).toEqual(['fleet-mem', 'fleet-mem2', 'fleet-mgr']);
    await q(`INSERT INTO org_fleet_exclusions (org_id, fleet_id) VALUES ('t-o', 'fleet-mem2')`);
    expect((await rules.departmentFleetIds('t-o', claims)).sort()).toEqual(['fleet-mem', 'fleet-mgr']);
    await q(`DELETE FROM org_fleet_exclusions`);
    expect(await rules.departmentFleetIds('t-o', sales)).toEqual(['fleet-sales']);
  });

  it('a sync sends the org’s rules then the owner’s department’s, flag off; records `on`; the card reads them in one go', async () => {
    const [claimsCap] = (await rules.saveDepartmentRules(admin, claims, [cap(5)])).rules;
    const orgCap = (await q(`SELECT id FROM org_rules WHERE org_id = 't-o'`))[0].id as string;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      success: true, on: [orgCap, claimsCap.id],
      rules: [{ orgRuleId: orgCap, ruleId: 'g1', version: 1 }, { orgRuleId: claimsCap.id, ruleId: 'g2', version: 1 }],
    }), { status: 200 }));
    expect(await sync.syncOrgFleet('t-o', 'fleet-mem')).toMatchObject({ outcome: 'applied' });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.rules.map((r: { org_rule_id: string }) => r.org_rule_id)).toEqual([orgCap, claimsCap.id]);
    expect((await base.readOrgRuleStatus('t-o', ['fleet-mem']))[0]).toMatchObject({ status: 'applied', on: [orgCap, claimsCap.id] });
    // Sales' fleet gets the org's rule only.
    await sync.syncOrgFleet('t-o', 'fleet-sales');
    expect(JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)).rules.map((r: { org_rule_id: string }) => r.org_rule_id)).toEqual([orgCap]);
    const data = await base.readBaselineData('t-o', [{ fleetId: 'fleet-mem', ownerUserId: 't-mem' }, { fleetId: 'fleet-sales', ownerUserId: 't-sales' }, { fleetId: 'fleet-x', ownerUserId: 't-own' }]);
    expect(data.departments!.map((d) => [d.name, d.people, d.rules.map((r) => r.id)])).toEqual([['Claims', 2, [claimsCap.id]], ['Sales', 1, []]]);
    expect(data.fleetDepartment).toEqual({ 'fleet-mem': claims, 'fleet-sales': sales });
    await q(`DELETE FROM org_rule_status`);
  });

  it('027 leaves rows from before it at NULL; a failed sync keeps the last `on`; a first reply without `on` is never full', async () => {
    await q(`INSERT INTO org_rule_status (org_id, fleet_id, gen, status, rules) VALUES ('t-o', 'fleet-sales', 1, 'applied', '[{"orgRuleId":"a","ruleType":"spend_cap","version":1,"ruleId":"g1"}]')`);
    psql(['-f', migration('027_org_rule_status_on.sql')]);
    expect((await base.readOrgRuleStatus('t-o', ['fleet-sales']))[0].on).toBeNull();
    const orgCap = (await q(`SELECT id FROM org_rules WHERE org_id = 't-o'`))[0].id as string;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, on: [orgCap], rules: [{ orgRuleId: orgCap, ruleId: 'g1', version: 1 }] }), { status: 200 }));
    await sync.syncOrgFleet('t-o', 'fleet-sales');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 502 }));
    expect(await sync.syncOrgFleet('t-o', 'fleet-sales')).toMatchObject({ outcome: 'failed' });
    expect((await base.readOrgRuleStatus('t-o', ['fleet-sales']))[0]).toMatchObject({ status: 'failed', on: [orgCap] });
    // No row yet, and the engine's 200 lacks `on`: failed, nothing confirmed, `on` unknown.
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, rules: [{ orgRuleId: orgCap, ruleId: 'g1', version: 1 }] }), { status: 200 }));
    await sync.syncOrgFleet('t-o', 'fleet-mgr');
    const [first] = await base.readOrgRuleStatus('t-o', ['fleet-mgr']);
    expect(first).toMatchObject({ status: 'failed', on: null });
    expect(first.rules.some((r) => r.ruleId)).toBe(false);
    await q(`DELETE FROM org_rule_status`);
  });
});

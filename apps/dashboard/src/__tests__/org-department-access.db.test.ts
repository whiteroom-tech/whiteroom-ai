import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: who may see what with departments (department
// managers MVP §5.6, acceptance tests 1, 10, 11, 12), on migrations 006, 009,
// 024–027. A manager's access, console and live-activity fleets follow their
// mark and their department in the database, read fresh; the fleet owner's
// page names who set each rule; the department notice comes once and again
// after a move. Membership activity leaves out rule saves. Skipped unless
// WR_TEST_DATABASE names a scratch database (its org tables, users and
// user_fleets are dropped and rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5432 wr_dept_access_test
//   WR_TEST_DATABASE=wr_dept_access_test DB_HOST=localhost DB_PORT=5432 npx vitest run src/__tests__/org-department-access.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

const who = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => (who.id ? { user: { id: who.id } } : null) }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
const syncOrgFleets = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/org-baseline-sync', async (orig) => ({ ...(await orig<typeof import('@/lib/org-baseline-sync')>()), syncOrgFleets }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('department managers’ access against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let orgs: typeof import('@/lib/organizations');
  let member: typeof import('@/lib/org-membership');
  let dept: typeof import('@/lib/org-departments');
  let rules: typeof import('@/lib/org-department-rules');
  let base: typeof import('@/lib/org-baseline');
  let notice: typeof import('@/lib/org-console-notice-store');
  let view: typeof import('@/lib/org-baseline-view');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;
  const as = (id: string) => ({ actor: { id, email: `${id}@acme.test` }, orgId: 't-o', as: 'org' as const });
  const admin = as('t-adm');
  const cap = (dailyCap: number, version: number | null = null) => ({ ruleType: 'spend_cap', version, mode: 'watch', params: { dailyCap, scope: 'day', unit: 'dollars' } });
  let claims: string;
  let sales: string;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    process.env.WR_ORG_BASELINE = 'on';
    process.env.WR_ORG_DEPARTMENTS = 'on';
    psql(['-c', `DROP TABLE IF EXISTS department_rules, org_department_members, org_departments, org_rule_status, org_fleet_exclusions, org_rules,
        org_console_notice, control_actions, organization_audit_log, organization_members, organizations, user_fleets, users CASCADE;
      DROP SEQUENCE IF EXISTS org_baseline_gen;`]);
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
        created_at timestamptz NOT NULL DEFAULT now(), fleet_provisioned_at timestamptz);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text, fleet_token text, fleet_token_enc text,
        label text, created_at timestamptz NOT NULL DEFAULT now());`]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-f', migration('009_control_actions.sql')]);
    psql(['-c', 'ALTER TABLE control_actions ADD COLUMN IF NOT EXISTS subject_user_id text']);
    // Claims: Dana and Sam manage it, Cleo owns a fleet in it. Sales: Sol, no manager. Nia: no department. Ivy: invited.
    psql(['-c', `INSERT INTO users (id, email, name, fleet_id, fleet_token) VALUES
        ('t-own', 'own@acme.test', 'Olu Owner', NULL, NULL), ('t-adm', 'adm@acme.test', 'Ada Admin', NULL, NULL),
        ('t-dana', 'dana@acme.test', 'Dana Lee', 'fleet-dana', 'wr_tok_dana_placeholder'), ('t-sam', 'sam@acme.test', 'Sam Ortiz', NULL, NULL),
        ('t-cleo', 'cleo@acme.test', 'Cleo Park', 'claims-intake', 'wr_tok_cleo_placeholder'),
        ('t-sol', 'sol@acme.test', 'Sol Reyes', 'sales-desk', 'wr_tok_sol_placeholder'),
        ('t-nia', 'nia@acme.test', 'Nia Cole', 'fleet-nia', 'wr_tok_nia_placeholder'), ('t-ivy', 'ivy@acme.test', 'Ivy Fox', 'fleet-ivy', 'wr_tok_ivy_placeholder');
      INSERT INTO user_fleets (user_id, fleet_id, fleet_token, label) VALUES ('t-cleo', 'renewals', 'wr_tok_ren_placeholder', 'Renewals');
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Northwind Mutual');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'owner', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-dana', 'member', 'active'), ('t-o', 't-sam', 'member', 'active'),
        ('t-o', 't-cleo', 'member', 'active'), ('t-o', 't-sol', 'member', 'active'), ('t-o', 't-nia', 'member', 'active'), ('t-o', 't-ivy', 'member', 'invited');`]);
    for (const f of ['024_org_console_notice.sql', '025_org_baseline_rules.sql', '026_org_departments.sql', '027_org_rule_status_on.sql']) psql(['-f', migration(f)]);
    ({ db } = await import('@/lib/db'));
    orgs = await import('@/lib/organizations');
    member = await import('@/lib/org-membership');
    dept = await import('@/lib/org-departments');
    rules = await import('@/lib/org-department-rules');
    base = await import('@/lib/org-baseline');
    notice = await import('@/lib/org-console-notice-store');
    view = await import('@/lib/org-baseline-view');
    await base.saveOrgRules(admin, [{ ...cap(10), mode: 'enforce' }]);
    claims = await dept.createDepartment(admin, 'Claims');
    sales = await dept.createDepartment(admin, 'Sales');
    for (const [u, d] of [['t-dana', claims], ['t-sam', claims], ['t-cleo', claims], ['t-sol', sales]]) await dept.placeMember(admin, u, d);
    await dept.setManager(admin, 't-dana', true);
    await dept.setManager(admin, 't-sam', true);
  });
  beforeEach(async () => { who.id = null; await q(`DELETE FROM department_rules; DELETE FROM control_actions; DELETE FROM org_rule_status`); });
  afterEach(async () => { await dept.setManager(admin, 't-dana', true).catch(() => {}); });
  afterAll(async () => { await db?.().end(); });

  it('orgAccess: the active membership, the department and whether they manage it; nothing for an invitee', async () => {
    expect(await member.orgAccess('t-dana')).toEqual({ orgId: 't-o', orgName: 'Northwind Mutual', role: 'member', department: { id: claims, name: 'Claims' }, manages: true });
    expect(await member.orgAccess('t-cleo')).toMatchObject({ department: { name: 'Claims' }, manages: false });
    expect(await member.orgAccess('t-nia')).toMatchObject({ department: null, manages: false });
    expect(await member.orgAccess('t-ivy')).toBeNull();
    process.env.WR_ORG_DEPARTMENTS = 'off';
    expect(await member.orgAccess('t-dana')).toMatchObject({ department: null, manages: false });
    process.env.WR_ORG_DEPARTMENTS = 'on';
  });

  it('a manager’s console: Claims’ people and fleets only, no invited member, no org log (test 1)', async () => {
    who.id = 't-dana';
    const mine = await orgs.getMyOrganization({ ownedOnly: true, usage: false, department: true });
    expect(mine.department).toEqual({ id: claims, name: 'Claims' });
    expect(mine.membership).toEqual({ orgId: 't-o', orgName: 'Northwind Mutual', role: 'member' });
    expect(mine.org!.members.map((m) => m.userId).sort()).toEqual(['t-cleo', 't-dana', 't-sam']);
    expect(mine.org!.fleets!.map((f) => f.fleetId).sort()).toEqual(['claims-intake', 'fleet-dana', 'renewals']);
    expect(mine.org!.members.find((m) => m.userId === 't-cleo')!.fleetCount).toBe(2);
    expect(mine.org!.audit).toBeNull();
    // Without department mode (the console off), today's member view: no fleets.
    expect((await orgs.getMyOrganization({ ownedOnly: true, usage: false })).org!.fleets).toBeNull();
    // A member who doesn't manage gets today's member view in department mode too.
    who.id = 't-cleo';
    const cleo = await orgs.getMyOrganization({ ownedOnly: true, usage: false, department: true });
    expect(cleo.department).toBeUndefined();
    expect(cleo.org!.fleets).toBeNull();
  });

  it('an admin sees the whole org, invitees included; membership activity leaves out rule saves', async () => {
    who.id = 't-adm';
    await rules.saveDepartmentRules(admin, claims, [cap(5)]);
    const mine = await orgs.getMyOrganization({ ownedOnly: true, usage: false, department: true });
    expect(mine.department).toBeUndefined();
    expect(mine.org!.members.map((m) => m.userId)).toContain('t-ivy');
    const actions = new Set(mine.org!.audit!.map((e) => e.action));
    expect(actions.has('department.create') && actions.has('department.manager')).toBe(true);
    expect([...actions].filter((a) => a.startsWith('baseline.') || a === 'department_rules.save')).toEqual([]);
    expect((await q(`SELECT count(*)::int AS n FROM organization_audit_log WHERE action IN ('baseline.save', 'department_rules.save')`))[0].n).toBe(2);
  });

  it('live activity’s fleets: the department’s for its manager, none once unmarked; Sam keeps his (tests 1, 11)', async () => {
    expect((await orgs.getManagedOrgFleets('t-dana'))!.fleetIds.sort()).toEqual(['claims-intake', 'fleet-dana', 'renewals']);
    expect((await orgs.getManagedOrgFleets('t-adm'))!.fleetIds).toContain('sales-desk');
    expect(await orgs.getManagedOrgFleets('t-cleo')).toBeNull();
    await dept.setManager(admin, 't-dana', false);
    expect(await orgs.getManagedOrgFleets('t-dana')).toBeNull();
    expect(await dept.departmentMark('t-o', claims, 't-dana')).toEqual({ name: 'Claims', manages: false });
    expect((await orgs.getManagedOrgFleets('t-sam'))!.fleetIds).toHaveLength(3);
  });

  it('an unmarked manager’s save from an open editor is refused under the lock; nothing is stored (test 11)', async () => {
    await dept.setManager(admin, 't-dana', false);
    await expect(rules.saveDepartmentRules(as('t-dana'), claims, [cap(5)])).rejects.toBeInstanceOf(orgs.NotManagerError);
    expect(await q(`SELECT 1 FROM department_rules`)).toEqual([]);
    await rules.saveDepartmentRules(as('t-sam'), claims, [cap(5)]);
    expect(await q(`SELECT 1 FROM department_rules`)).toHaveLength(1);
  });

  it('a manager’s card data: the org’s rules, Claims’ rules and saves only', async () => {
    await rules.saveDepartmentRules(admin, claims, [cap(5)]);
    await rules.saveDepartmentRules(admin, sales, [cap(4)]);
    const data = await base.readBaselineData('t-o', [{ fleetId: 'claims-intake', ownerUserId: 't-cleo' }], claims);
    expect(data.rules).toHaveLength(1);
    expect(data.departments!.map((d) => d.name)).toEqual(['Claims']);
    expect(new Set(data.changes.map((c) => c.kind === 'save' && c.departmentId))).toEqual(new Set([claims]));
    expect(new Set(data.changes.map((c) => c.kind === 'save' && c.department))).toEqual(new Set(['Claims']));
    expect(data.fleetDepartment).toEqual({ 'claims-intake': claims });
  });

  it('the fleet owner’s page: an Org rule, a Claims rule set by its managers, Sales with no manager; history names Dana as Claims manager (tests 10, 12)', async () => {
    const [claimsCap] = (await rules.saveDepartmentRules(as('t-dana'), claims, [cap(5)])).rules;
    const [salesCap] = (await rules.saveDepartmentRules(admin, sales, [cap(4)])).rules;
    // Legal: a third department, its rule on none of these fleets.
    const legal = await dept.createDepartment(admin, 'Legal');
    const [legalCap] = (await rules.saveDepartmentRules(admin, legal, [cap(3)])).rules;
    const orgCap = (await q(`SELECT id FROM org_rules`))[0].id as string;
    await q(`INSERT INTO control_actions (fleet_id, action, user_id) VALUES ('claims-intake', 'org_rules_sync', 't-dana'), ('claims-intake', 'org_rules_sync', 't-adm')`);
    // What the dashboard last synced to each fleet: claims-intake has the org's and Claims' rules, plus a Sales rule still on it
    // from before a move (only in `on`); Legal's rule is on no fleet. A browser can't add ids: the view takes none.
    const status = (fleet: string, rulesOn: string[], on: string[]) => q(
      `INSERT INTO org_rule_status (org_id, fleet_id, gen, status, rules, on_ids) VALUES ('t-o', $1, 1, 'applied', $2::jsonb, $3::jsonb)`,
      [fleet, JSON.stringify(rulesOn.map((orgRuleId) => ({ orgRuleId, ruleType: 'spend_cap', version: 1 }))), JSON.stringify(on)],
    );
    await status('claims-intake', [orgCap, claimsCap.id], [orgCap, claimsCap.id, salesCap.id]);
    await status('fleet-dana', [claimsCap.id], [claimsCap.id]);
    await status('sales-desk', [salesCap.id], [salesCap.id]);
    who.id = 't-cleo';
    const v = await view.readOrgBaselineView('claims-intake', ['t-dana', 't-adm']);
    expect(v.sources).toEqual({
      [orgCap]: { kind: 'org', name: 'Northwind Mutual', manager: null },
      [claimsCap.id]: { kind: 'department', name: 'Claims', manager: 'Dana Lee, Sam Ortiz' },
      [salesCap.id]: { kind: 'department', name: 'Sales', manager: null },
    });
    // A department rule not in the fleet's status row isn't resolved.
    expect(v.sources![legalCap.id]).toBeUndefined();
    expect(v.labels).toEqual({ 't-dana': 'Dana Lee (Claims manager)', 't-adm': 'Ada Admin (org admin)' });
    // No status row (never synced): no department named at all.
    who.id = 't-cleo';
    expect(Object.keys((await view.readOrgBaselineView('renewals')).sources!)).toEqual([orgCap]);
    // Dana on her own fleet: she is the manager, left out of the names.
    who.id = 't-dana';
    expect((await view.readOrgBaselineView('fleet-dana')).sources![claimsCap.id]).toEqual({ kind: 'department', name: 'Claims', manager: 'Sam Ortiz', you: true });
    who.id = 't-sol';
    expect((await view.readOrgBaselineView('sales-desk')).sources![salesCap.id]).toEqual({ kind: 'department', name: 'Sales', manager: null });
    // Sol moved to Claims: Sales' rule is still on his fleet until it syncs, and still names Sales.
    await dept.placeMember(admin, 't-sol', claims);
    expect((await view.readOrgBaselineView('sales-desk')).sources![salesCap.id]).toEqual({ kind: 'department', name: 'Sales', manager: null });
    await dept.placeMember(admin, 't-sol', sales);
    await dept.deleteDepartment(admin, legal);
    // With the flag off, today's view: no sources, nobody named as a manager.
    process.env.WR_ORG_DEPARTMENTS = 'off';
    who.id = 't-cleo';
    const off = await view.readOrgBaselineView('claims-intake', ['t-dana']);
    expect(off.sources).toBeUndefined();
    expect(off.labels).toEqual({ 't-dana': 'Dana Lee' });
    process.env.WR_ORG_DEPARTMENTS = 'on';
  });

  it('“Claims is updating a rule” only while a Claims save’s sync is on its way to the fleet', async () => {
    who.id = 't-cleo';
    await rules.saveDepartmentRules(as('t-dana'), claims, [cap(5)]);
    expect((await view.readOrgBaselineView('claims-intake')).updating).toBeNull();
    const { markPending } = await import('@/lib/org-baseline-sync');
    await markPending('t-o', ['claims-intake']);
    expect((await view.readOrgBaselineView('claims-intake')).updating).toBe('Claims');
    await q(`UPDATE org_rule_status SET status = 'applied'`);
    expect((await view.readOrgBaselineView('claims-intake')).updating).toBeNull();
  });

  it('the department notice: once, naming the other managers; none without a manager; again after a move (test 12)', async () => {
    expect(await notice.departmentNoticeFor('t-cleo')).toEqual({ department: 'Claims', managers: ['Dana Lee', 'Sam Ortiz'] });
    expect(await notice.departmentNoticeFor('t-dana')).toEqual({ department: 'Claims', managers: ['Sam Ortiz'] });
    // Sales has no manager: the row is there, with no one to name.
    expect(await notice.departmentNoticeFor('t-sol')).toEqual({ department: 'Sales', managers: [] });
    expect(await notice.departmentNoticeFor('t-nia')).toBeNull();
    await notice.dismissNotice('t-cleo', 'department');
    expect(await notice.departmentNoticeFor('t-cleo')).toBeNull();
    await dept.placeMember(admin, 't-cleo', sales);
    await dept.setManager(admin, 't-sol', true);
    expect(await notice.departmentNoticeFor('t-cleo')).toEqual({ department: 'Sales', managers: ['Sol Reyes'] });
    await dept.setManager(admin, 't-sol', false);
    await dept.placeMember(admin, 't-cleo', claims);
    expect(await notice.departmentNoticeFor('t-cleo')).toEqual({ department: 'Claims', managers: ['Dana Lee', 'Sam Ortiz'] });
  });
});

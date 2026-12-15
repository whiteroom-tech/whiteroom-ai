import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: migration 026 (departments) on top of 006, 024 and
// 025, then the department actions that use it (department managers MVP §5.2,
// §5.4). Skipped unless WR_TEST_DATABASE names a scratch database (its org
// tables, users and user_fleets are dropped and rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5433 wr_dept_test
//   WR_TEST_DATABASE=wr_dept_test DB_PORT=5433 npx vitest run src/__tests__/org-departments.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
const syncOrgFleets = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/org-baseline-sync', async (orig) => ({ ...(await orig<typeof import('@/lib/org-baseline-sync')>()), syncOrgFleets }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('departments against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let dept: typeof import('@/lib/org-departments');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;
  const admin = { actor: { id: 't-adm', email: null }, orgId: 't-o', as: 'org' as const };
  const member = { actor: { id: 't-mem', email: null }, orgId: 't-o', as: 'org' as const };

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    process.env.WR_ORG_BASELINE = 'on';
    psql(['-c', `DROP TABLE IF EXISTS department_rules, org_department_members, org_departments, org_rule_status, org_fleet_exclusions, org_rules,
        org_console_notice, organization_audit_log, organization_members, organizations, user_fleets, users CASCADE;
      DROP SEQUENCE IF EXISTS org_baseline_gen;`]);
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
        created_at timestamptz NOT NULL DEFAULT now(), fleet_provisioned_at timestamptz);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text, fleet_token text, fleet_token_enc text,
        label text, created_at timestamptz NOT NULL DEFAULT now());`]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-c', `INSERT INTO users (id, email, fleet_id) VALUES ('t-own', 'own@example.test', NULL), ('t-adm', 'adm@example.test', NULL), ('t-mem', 'mem@example.test', 'fleet-mem'),
        ('t-inv', 'inv@example.test', NULL), ('t-x', 'x@example.test', NULL);
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Acme'), ('t-o2', 'Other');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'owner', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-mem', 'member', 'active'),
        ('t-o', 't-inv', 'member', 'invited'), ('t-o2', 't-x', 'owner', 'active');`]);
    psql(['-f', migration('024_org_console_notice.sql')]);
    psql(['-f', migration('025_org_baseline_rules.sql')]);
    psql(['-f', migration('026_org_departments.sql')]);
    // Idempotent.
    psql(['-f', migration('026_org_departments.sql')]);
    ({ db } = await import('@/lib/db'));
    dept = await import('@/lib/org-departments');
  });

  afterAll(async () => { await db().end(); });

  beforeEach(async () => {
    syncOrgFleets.mockClear();
    await q(`DELETE FROM org_departments`);
    await q(`DELETE FROM organization_audit_log`);
  });

  it('creates, refuses a name that differs only in case, renames and logs each', async () => {
    const id = await dept.createDepartment(admin, '  Claims  ');
    await expect(dept.createDepartment(admin, 'CLAIMS')).rejects.toThrow('CLAIMS already exists.');
    await expect(dept.createDepartment(admin, ' ')).rejects.toThrow('Enter a name.');
    // Another org may use the same name.
    await dept.createDepartment({ ...admin, actor: { id: 't-x', email: null }, orgId: 't-o2' }, 'Claims');
    await dept.renameDepartment(admin, id, 'Claims West');
    expect((await dept.readDepartments('t-o')).map((d) => [d.name, d.rules])).toEqual([['Claims West', 0]]);
    expect((await q(`SELECT action FROM organization_audit_log WHERE org_id = 't-o' ORDER BY id`)).map((r) => r.action)).toEqual(['department.create', 'department.rename']);
  });

  it('only owners and admins change departments', async () => {
    await expect(dept.createDepartment(member, 'Sales')).rejects.toThrow('Not allowed.');
  });

  it('the database refuses a member row pointing at another org', async () => {
    const other = await dept.createDepartment({ ...admin, actor: { id: 't-x', email: null }, orgId: 't-o2' }, 'Theirs');
    await expect(q(`INSERT INTO org_department_members (org_id, user_id, department_id) VALUES ('t-o', 't-mem', $1)`, [other])).rejects.toThrow(/foreign key/);
    await expect(q(`INSERT INTO department_rules (org_id, department_id, rule_type, params, mode) VALUES ('t-o', $1, 'spend_cap', '{}', 'watch')`, [other])).rejects.toThrow(/foreign key/);
    // And a member of another org can't be placed in this one's department.
    const mine = await dept.createDepartment(admin, 'Mine');
    await expect(q(`INSERT INTO org_department_members (org_id, user_id, department_id) VALUES ('t-o', 't-x', $1)`, [mine])).rejects.toThrow(/foreign key/);
  });

  it('places active members only, moves them, and a move ends their management of the old department', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    const sales = await dept.createDepartment(admin, 'Sales');
    await expect(dept.placeMember(admin, 't-inv', claims)).rejects.toThrow('They can be placed once they join.');
    await expect(dept.setManager(admin, 't-mem', true)).rejects.toThrow('Put them in a department first.');
    await dept.placeMember(admin, 't-mem', claims);
    await dept.setManager(admin, 't-mem', true);
    await dept.placeMember(admin, 't-mem', sales);
    const now = await dept.readDepartments('t-o');
    expect(now.find((d) => d.id === sales)!.people).toEqual([{ userId: 't-mem', isManager: false }]);
    const moved = await q(`SELECT details FROM organization_audit_log WHERE org_id = 't-o' AND action = 'department.member' ORDER BY id DESC LIMIT 1`);
    expect(moved[0].details).toMatchObject({ from: claims, to: sales, wasManager: true });
    expect(now.find((d) => d.id === claims)!.people).toEqual([]);
    await dept.placeMember(admin, 't-mem', null);
    expect((await dept.readDepartments('t-o')).every((d) => d.people.length === 0)).toBe(true);
  });

  it('refuses another org’s department by id, an invited member as manager, and logs nothing for a rename to the same name', async () => {
    const theirs = await dept.createDepartment({ ...admin, actor: { id: 't-x', email: null }, orgId: 't-o2' }, 'Theirs');
    await expect(dept.renameDepartment(admin, theirs, 'Mine now')).rejects.toThrow('That department no longer exists. Reload.');
    await expect(dept.deleteDepartment(admin, theirs)).rejects.toThrow('That department no longer exists. Reload.');
    await expect(dept.placeMember(admin, 't-mem', theirs)).rejects.toThrow();
    expect((await q(`SELECT name FROM org_departments WHERE id = $1`, [theirs]))[0].name).toBe('Theirs');
    await expect(dept.setManager(admin, 't-inv', true)).rejects.toThrow('No such member.');
    const claims = await dept.createDepartment(admin, 'Claims');
    await q(`DELETE FROM organization_audit_log`);
    await dept.renameDepartment(admin, claims, ' Claims ');
    expect(await q(`SELECT 1 FROM organization_audit_log`)).toHaveLength(0);
  });

  it('logs a manager change once: setting the same value again writes nothing', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    await dept.placeMember(admin, 't-mem', claims);
    await q(`DELETE FROM organization_audit_log`);
    await dept.setManager(admin, 't-mem', true);
    await dept.setManager(admin, 't-mem', true);
    await dept.setManager(admin, 't-mem', false);
    const log = await q(`SELECT action, details FROM organization_audit_log WHERE org_id = 't-o' ORDER BY id`);
    expect(log.map((r) => [r.action, r.details.departmentId, r.details.isManager])).toEqual([
      ['department.manager', claims, true],
      ['department.manager', claims, false],
    ]);
  });

  it('a department with no rules changes no fleet: no new number, no sync', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    const gen = (await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen;
    await dept.placeMember(admin, 't-mem', claims);
    await dept.deleteDepartment(admin, claims);
    expect((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen).toBe(gen);
    expect(syncOrgFleets).not.toHaveBeenCalled();
  });

  it('with org rules off (WR_ORG_BASELINE): a move or delete with rules sets no number and syncs nothing', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    await q(`INSERT INTO department_rules (org_id, department_id, rule_type, params, mode) VALUES ('t-o', $1, 'spend_cap', '{"dailyCap":5}', 'watch')`, [claims]);
    const gen = (await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen;
    process.env.WR_ORG_BASELINE = 'off';
    try {
      await dept.placeMember(admin, 't-mem', claims);
      await dept.deleteDepartment(admin, claims);
    } finally {
      process.env.WR_ORG_BASELINE = 'on';
    }
    expect((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen).toBe(gen);
    expect(syncOrgFleets).not.toHaveBeenCalled();
  });

  it('a failed re-sync doesn’t undo the move: it stays saved, and the fleet catches up on its next sync', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    await q(`INSERT INTO department_rules (org_id, department_id, rule_type, params, mode) VALUES ('t-o', $1, 'spend_cap', '{"dailyCap":5}', 'watch')`, [claims]);
    syncOrgFleets.mockRejectedValueOnce(new Error('engine down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(dept.placeMember(admin, 't-mem', claims)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[org-departments] re-sync failed'));
    err.mockRestore();
    expect((await dept.readDepartments('t-o'))[0].people).toEqual([{ userId: 't-mem', isManager: false }]);
  });

  it('with rules: a move or delete sets a new number and re-syncs the people moved', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    await q(`INSERT INTO department_rules (org_id, department_id, rule_type, params, mode) VALUES ('t-o', $1, 'spend_cap', '{"dailyCap":5}', 'watch')`, [claims]);
    const gen0 = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    await dept.placeMember(admin, 't-mem', claims);
    const gen1 = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    expect(gen1).toBeGreaterThan(gen0);
    expect(syncOrgFleets).toHaveBeenCalledWith('t-o', ['fleet-mem'], expect.objectContaining({ by: 't-adm' }));
    syncOrgFleets.mockClear();
    await dept.deleteDepartment(admin, claims);
    expect(Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen)).toBeGreaterThan(gen1);
    expect(syncOrgFleets).toHaveBeenCalledWith('t-o', ['fleet-mem'], expect.objectContaining({ by: 't-adm' }));
    // Delete takes its rules and member rows with it.
    expect(await q(`SELECT 1 FROM department_rules`)).toEqual([]);
    expect(await q(`SELECT 1 FROM org_department_members`)).toEqual([]);
  });

  it('the database drops a department place with the membership row (the cascade leaving the org relies on)', async () => {
    const claims = await dept.createDepartment(admin, 'Claims');
    await dept.placeMember(admin, 't-mem', claims);
    await q(`DELETE FROM organization_members WHERE org_id = 't-o' AND user_id = 't-mem'`);
    expect(await q(`SELECT 1 FROM org_department_members`)).toEqual([]);
    await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o', 't-mem', 'member', 'active')`);
  });

  it('allows the department notice kind', async () => {
    // Placing someone in a department (M3) already left them one: start clean.
    await q(`DELETE FROM org_console_notice`);
    await q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-mem', 't-o', 'department')`);
    await expect(q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-mem', 't-o', 'other')`)).rejects.toThrow(/check/);
    await q(`DELETE FROM org_console_notice`);
  });
});

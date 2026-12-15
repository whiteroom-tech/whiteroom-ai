import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: migration 025 (org baseline rules) on top of 006
// and 024, then the save, exclusion, notice and sync reads that use it. The
// sync reads departments (026) and keeps the engine's `on` list (027) too.
// Skipped unless WR_TEST_DATABASE names a scratch database (its org tables,
// users and user_fleets are dropped and rebuilt). Needs psql on PATH:
//   createdb -h localhost -p 5433 wr_org_test
//   WR_TEST_DATABASE=wr_org_test DB_PORT=5433 npx vitest run src/__tests__/org-baseline.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('org baseline tables against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let base: typeof import('@/lib/org-baseline');
  let sync: typeof import('@/lib/org-baseline-sync');
  let notice: typeof import('@/lib/org-console-notice-store');
  let orgs: typeof import('@/lib/organizations');
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;
  const ctx = { actor: { id: 't-adm', email: null }, orgId: 't-o', as: 'org' as const };
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, rules: [], on: [] }), { status: 200 }));

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    process.env.WR_ORG_BASELINE = 'on';
    process.env.WR_DASHBOARD_SERVICE_SECRET = 'test-secret-placeholder';
    psql(['-c', `DROP TABLE IF EXISTS department_rules, org_department_members, org_departments, org_rule_status, org_fleet_exclusions, org_rules, org_console_notice, control_actions, organization_audit_log, organization_members, organizations, user_fleets, users CASCADE;
      DROP SEQUENCE IF EXISTS org_baseline_gen;`]);
    // The base users / user_fleets tables have no DDL in this repo: stand-ins with the columns these read.
    psql(['-c', `CREATE TABLE users (id text PRIMARY KEY, email text, name text, fleet_id text, fleet_token text, fleet_token_enc text,
        created_at timestamptz NOT NULL DEFAULT now(), fleet_provisioned_at timestamptz);
      CREATE TABLE user_fleets (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users (id), fleet_id text, fleet_token text, fleet_token_enc text,
        label text, created_at timestamptz NOT NULL DEFAULT now());`]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-f', migration('009_control_actions.sql')]);
    psql(['-c', 'ALTER TABLE control_actions ADD COLUMN IF NOT EXISTS subject_user_id text']);
    psql(['-c', `INSERT INTO users (id, fleet_id, fleet_token) VALUES ('t-own', 'fleet-own', 'wr_tok_own'), ('t-adm', NULL, NULL), ('t-mem', 'fleet-mem', 'wr_tok_mem'), ('t-x', 'fleet-x', 'wr_tok_x');
      INSERT INTO user_fleets (user_id, fleet_id, fleet_token, label) VALUES ('t-mem', 'sandbox-mem', 'wr_tok_sb', 'Sandbox');
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Acme'), ('t-o2', 'Other');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'owner', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-mem', 'member', 'active');`]);
    psql(['-f', migration('024_org_console_notice.sql')]);
    psql(['-f', migration('025_org_baseline_rules.sql')]);
    // Idempotent.
    psql(['-f', migration('025_org_baseline_rules.sql')]);
    psql(['-f', migration('026_org_departments.sql')]);
    psql(['-f', migration('027_org_rule_status_on.sql')]);
    ({ db } = await import('@/lib/db'));
    base = await import('@/lib/org-baseline');
    sync = await import('@/lib/org-baseline-sync');
    notice = await import('@/lib/org-console-notice-store');
    orgs = await import('@/lib/organizations');
  });
  beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => { await db?.().end(); });

  it('025: the console notices keep their rows as kind console, keyed by (user_id, kind)', async () => {
    expect(await q(`SELECT user_id, kind FROM org_console_notice ORDER BY user_id`)).toEqual([{ user_id: 't-adm', kind: 'console' }, { user_id: 't-mem', kind: 'console' }]);
    const pk = await q(`SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = 'org_console_notice'::regclass AND i.indisprimary ORDER BY a.attname`);
    expect(pk.map((r) => r.attname)).toEqual(['kind', 'user_id']);
    expect((await q(`SELECT baseline_gen::int AS g FROM organizations WHERE id = 't-o'`))[0].g).toBe(0);
  });

  it('025: one rule per type, only the five types and the three modes', async () => {
    await expect(q(`INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES ('t-o', 'tool_list', '{}', 'watch')`)).rejects.toThrow();
    await expect(q(`INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES ('t-o', 'keyword', '{}', 'on')`)).rejects.toThrow();
    await q(`INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES ('t-o2', 'keyword', '{"keywords":[]}', 'watch')`);
    await expect(q(`INSERT INTO org_rules (org_id, rule_type, params, mode) VALUES ('t-o2', 'keyword', '{}', 'watch')`)).rejects.toThrow();
  });

  it('the first save: rules at version 1, a gen from the global sequence, the audit, and the members’ baseline notice', async () => {
    const saved = await base.saveOrgRules(ctx, [
      { ruleType: 'model_allowlist', version: null, mode: 'watch', params: { allowedModels: ['model-a'] } },
      { ruleType: 'block_streak', version: null, mode: 'watch', params: { threshold: 3 } },
    ]);
    expect(saved.map((r) => [r.ruleType, r.version])).toEqual([['block_streak', 1], ['model_allowlist', 1]]);
    // The sequence's own number, not a per-org count.
    const [{ last_value }] = await q(`SELECT last_value FROM org_baseline_gen`);
    expect((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen).toBe(last_value);
    expect((await q(`SELECT action FROM organization_audit_log WHERE org_id = 't-o'`)).map((r) => r.action)).toEqual(['baseline.save']);
    expect(await q(`SELECT user_id, kind FROM org_console_notice WHERE kind = 'baseline' ORDER BY user_id`)).toEqual([{ user_id: 't-adm', kind: 'baseline' }, { user_id: 't-mem', kind: 'baseline' }]);
    // The console notice and the baseline one are read and dismissed apart.
    expect(await notice.noticeFor('t-mem', 'baseline')).toEqual({ orgName: 'Acme' });
    await notice.dismissNotice('t-mem', 'baseline');
    expect(await notice.noticeFor('t-mem', 'baseline')).toBeNull();
    expect(await notice.noticeFor('t-mem')).toEqual({ orgName: 'Acme' });
  });

  it('the version guard: a stale save changes nothing', async () => {
    const gen = (await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen;
    await base.saveOrgRules(ctx, [{ ruleType: 'model_allowlist', version: 1, mode: 'enforce', params: { allowedModels: ['model-a'] } }]);
    await expect(base.saveOrgRules(ctx, [{ ruleType: 'model_allowlist', version: 1, mode: 'off', params: { allowedModels: ['model-a'] } }])).rejects.toThrow(base.SOMEONE_CHANGED);
    expect((await q(`SELECT mode, version FROM org_rules WHERE org_id = 't-o' AND rule_type = 'model_allowlist'`))[0]).toEqual({ mode: 'enforce', version: 2 });
    expect(Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen)).toBeGreaterThan(Number(gen));
  });

  it('a member (not admin) can’t save: refused under the organization’s lock', async () => {
    await expect(base.saveOrgRules({ ...ctx, actor: { id: 't-mem', email: null } }, [{ ruleType: 'keyword', version: null, mode: 'watch', params: { keywords: ['x'] } }])).rejects.toThrow('Not allowed.');
  });

  it('pending: a save marks every target fleet at the org’s gen, never over a newer line', async () => {
    const gen = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    await q(`INSERT INTO org_rule_status (org_id, fleet_id, gen, status) VALUES ('t-o', 'fleet-own', $1, 'applied')`, [gen + 1000]);
    await sync.markPending('t-o', ['fleet-mem', 'fleet-own', 'sandbox-mem']);
    expect(await q(`SELECT fleet_id, status, gen::int FROM org_rule_status WHERE org_id = 't-o' ORDER BY fleet_id`))
      .toEqual([{ fleet_id: 'fleet-mem', status: 'pending', gen }, { fleet_id: 'fleet-own', status: 'applied', gen: gen + 1000 }]);
    await q(`DELETE FROM org_rule_status WHERE fleet_id = 'fleet-own'`);
  });

  it('syncing: a member’s fleet is covered, a Sandbox one never, and the result is recorded', async () => {
    const r = await sync.syncOrgFleet('t-o', 'fleet-mem');
    expect(r).toMatchObject({ orgId: 't-o' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(init.headers).toMatchObject({ Authorization: 'Bearer wr_tok_mem', 'x-wr-org-sync': 'fleet-mem', 'x-wr-dashboard-user': 't-adm' });
    const gen = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    expect(JSON.parse(String(init.body))).toMatchObject({ gen, rules: [{ rule_type: 'block_streak' }, { rule_type: 'model_allowlist', mode: 'enforce' }] });
    // The engine's 200 named no rules: each is "not confirmed", so partial.
    expect((await q(`SELECT status, gen::int FROM org_rule_status WHERE org_id = 't-o' AND fleet_id = 'fleet-mem'`))[0]).toEqual({ status: 'partial', gen });
    expect(await sync.syncOrgFleet('t-o', 'sandbox-mem')).toMatchObject({ outcome: 'skipped' });
    expect(await base.coveredFleetIds('t-o')).toEqual(expect.arrayContaining(['fleet-own', 'fleet-mem']));
    expect(await base.coveredFleetIds('t-o')).not.toContain('sandbox-mem');
  });

  it('an older sync’s result never replaces a newer one (the gen guard)', async () => {
    const gen = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    await q(`UPDATE org_rule_status SET gen = $1, status = 'applied', error = NULL WHERE org_id = 't-o' AND fleet_id = 'fleet-mem'`, [gen + 1000]);
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    expect(await sync.syncOrgFleet('t-o', 'fleet-mem')).toMatchObject({ outcome: 'failed' });
    expect((await q(`SELECT status, gen::int FROM org_rule_status WHERE org_id = 't-o' AND fleet_id = 'fleet-mem'`))[0]).toEqual({ status: 'applied', gen: gen + 1000 });
    await q(`UPDATE org_rule_status SET gen = $1 WHERE org_id = 't-o' AND fleet_id = 'fleet-mem'`, [gen]);
  });

  it('exclusions: a left-out fleet is synced empty; only the console’s fleets can be left out', async () => {
    await expect(base.setOrgExclusions(ctx, ['fleet-x'])).rejects.toThrow('isn’t in this organization');
    expect(await base.setOrgExclusions(ctx, ['fleet-mem'])).toEqual(['fleet-mem']);
    expect(await base.coveredFleetIds('t-o')).toEqual(['fleet-own']);
    await sync.syncOrgFleet('t-o', 'fleet-mem');
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).rules).toEqual([]);
    await base.setOrgExclusions(ctx, []);
  });

  it('removing the member: a new gen in that transaction, and their fleets emptied after it', async () => {
    const gen = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    await orgs.removeMember(ctx, 't-mem');
    const after = Number((await q(`SELECT baseline_gen FROM organizations WHERE id = 't-o'`))[0].baseline_gen);
    expect(after).toBeGreaterThan(gen);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    expect(bodies).toEqual([{ action: 'org_rules_sync', fleet_id: 'fleet-mem', gen: after, rules: [] }]);
    // Off: the org keeps no line for an ex-member's fleet, so nothing for its admins to retry.
    expect(await q(`SELECT 1 FROM org_rule_status WHERE org_id = 't-o' AND fleet_id = 'fleet-mem'`)).toEqual([]);
    expect(await base.orgMayRetry('t-o', 'fleet-mem')).toBe(false);
  });

  it('notices: with the kind column, the console notice is read and dismissed apart from the baseline one, flag or not', async () => {
    delete process.env.WR_ORG_BASELINE;
    await q(`INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o', 't-x', 'member', 'active')`);
    await q(`INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ('t-x', 't-o', 'baseline')`);
    expect(await notice.noticeFor('t-x')).toBeNull();
    await notice.dismissNotice('t-x');
    expect(await q(`SELECT kind FROM org_console_notice WHERE user_id = 't-x'`)).toEqual([{ kind: 'baseline' }]);
    process.env.WR_ORG_BASELINE = 'on';
  });

  describe('the card’s reads (B-P3)', () => {
    beforeAll(async () => {
      await q(`INSERT INTO organizations (id, name) VALUES ('t-o3', 'Card')`);
      await q(`INSERT INTO users (id, email, name) VALUES ('t-named', 'named@example.test', 'Priya Shah'), ('t-blank', 'blank@example.test', '')`);
      await q(`INSERT INTO org_rule_status (org_id, fleet_id, gen, status, error, rules, updated_at) VALUES
        ('t-o3', 'f-a', 1, 'applied', NULL, '[{"orgRuleId":"r1","ruleType":"spend_cap","version":2,"ruleId":"g1"}]', '2026-12-13T14:00:00Z'),
        ('t-o3', 'f-b', 1, 'failed', 'Couldn’t reach this fleet.', '[]', '2026-12-13T14:01:00Z'),
        ('t-o3', 'f-gone', 1, 'applied', NULL, '[]', '2026-12-13T14:02:00Z'),
        ('t-o', 'f-a', 1, 'pending', NULL, '[]', '2026-12-13T14:03:00Z')`);
      await q(`INSERT INTO org_fleet_exclusions (org_id, fleet_id, created_by) VALUES ('t-o3', 'f-b', 't-named'), ('t-o3', 'f-gone', 't-named')`);
      const log = (actor: string, email: string | null, action: string, details: unknown, at: string) =>
        q(`INSERT INTO organization_audit_log (org_id, actor_user_id, actor_email, action, details, created_at) VALUES ('t-o3', $1, $2, $3, $4, $5)`, [actor, email, action, JSON.stringify(details), at]);
      const snap = (dailyCap: number) => ({ mode: 'watch', response: null, alsoNotify: false, params: { dailyCap, scope: 'day', unit: 'dollars' } });
      await log('t-named', 'named@example.test', 'baseline.save', { changes: [{ ruleType: 'spend_cap', before: null, after: snap(50) }] }, '2026-12-13T09:00:00Z');
      await log('t-blank', 'blank@example.test', 'baseline.exclusions', { leftOut: ['f-b'], putBack: [] }, '2026-12-13T10:00:00Z');
      await log('t-deleted', 'left@example.test', 'baseline.save', { changes: [{ ruleType: 'spend_cap', before: snap(50), after: snap(40) }] }, '2026-12-13T11:00:00Z');
      await log('t-named', null, 'member.remove', {}, '2026-12-13T12:00:00Z');
      for (let i = 0; i < 12; i++) await log('t-named', null, 'baseline.exclusions', { leftOut: [], putBack: [`f-${i}`] }, `2026-12-12T0${Math.floor(i / 10)}:${String(i % 10).padStart(2, '0')}:00Z`);
    });

    it('readOrgRuleStatus: this org’s rows for the fleets named, nothing else', async () => {
      const rows = await base.readOrgRuleStatus('t-o3', ['f-a', 'f-b', 'f-other']);
      expect(rows).toEqual([
        { fleetId: 'f-a', status: 'applied', error: null, rules: [{ orgRuleId: 'r1', ruleType: 'spend_cap', version: 2, ruleId: 'g1' }], on: null, updatedAt: '2026-12-13T14:00:00.000Z' },
        { fleetId: 'f-b', status: 'failed', error: 'Couldn’t reach this fleet.', rules: [], on: null, updatedAt: '2026-12-13T14:01:00.000Z' },
      ]);
      expect(await base.readOrgRuleStatus('t-o3', [])).toEqual([]);
    });

    it('readBaselineChanges: saves and exclusions only, newest first, as many as shown; name, else email', async () => {
      const all = await base.readBaselineChanges('t-o3', 50);
      expect(all.slice(0, 3).map((c) => [c.kind, c.actor, c.createdAt])).toEqual([
        // The admin's user row is gone: their email.
        ['save', 'left@example.test', '2026-12-13T11:00:00.000Z'],
        // An empty name: the email.
        ['exclusions', 'blank@example.test', '2026-12-13T10:00:00.000Z'],
        ['save', 'Priya Shah', '2026-12-13T09:00:00.000Z'],
      ]);
      expect(all).toHaveLength(15);
      expect(all[1]).toMatchObject({ leftOut: ['f-b'], putBack: [] });
      expect(await base.readBaselineChanges('t-o3')).toHaveLength(10);
    });

    it('readBaselineData: rules, and statuses and exclusions for the console’s fleets only', async () => {
      const d = await base.readBaselineData('t-o3', [{ fleetId: 'f-a', ownerUserId: 't-named' }, { fleetId: 'f-b', ownerUserId: 't-named' }]);
      expect(d.statuses.map((x) => x.fleetId)).toEqual(['f-a', 'f-b']);
      expect(d.excluded).toEqual(['f-b']);
      expect(d.rules).toEqual([]);
      expect(d.departments).toEqual([]);
      expect(d.fleetDepartment).toEqual({});
      expect(d.changes).toHaveLength(10);
      expect(Number.isNaN(Date.parse(d.readAt))).toBe(false);
    });
  });
});

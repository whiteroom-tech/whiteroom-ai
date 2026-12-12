import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: migrations 023 (agent_setup) and 024 (the org
// console notice), their stores, and 024's backfill. Skipped unless
// WR_TEST_DATABASE names a scratch database (its org tables and these two are
// dropped and rebuilt). Needs psql on PATH. For example:
//   createdb -h localhost -p 5433 wr_org_test
//   WR_TEST_DATABASE=wr_org_test DB_PORT=5433 npx vitest run src/__tests__/org-console-notice.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('org console P4 tables against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let notice: typeof import('@/lib/org-console-notice-store');
  let setup: typeof import('@/lib/agent-setup-store');
  let readOrgSetup: typeof import('@/lib/org-snapshot').readOrgSetup;
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', 'DROP TABLE IF EXISTS org_console_notice, agent_setup, organization_audit_log, organization_members, organizations CASCADE']);
    // The base users table has no DDL in this repo: a stand-in with the one column these reference.
    psql(['-c', 'CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY)']);
    psql(['-c', "DELETE FROM users WHERE id LIKE 't-%'"]);
    psql(['-f', migration('006_organizations.sql')]);
    psql(['-c', `INSERT INTO users (id) VALUES ('t-own'), ('t-adm'), ('t-mem'), ('t-inv'), ('t-late');
      INSERT INTO organizations (id, name) VALUES ('t-o', 'Acme');
      INSERT INTO organization_members (org_id, user_id, role, status) VALUES
        ('t-o', 't-own', 'owner', 'active'), ('t-o', 't-adm', 'admin', 'active'), ('t-o', 't-mem', 'member', 'active'), ('t-o', 't-inv', 'member', 'invited');`]);
    psql(['-f', migration('023_agent_setup.sql')]);
    psql(['-f', migration('024_org_console_notice.sql')]);
    // Someone who joins after 024 ran, then 024 again: idempotent, and they're not marked.
    psql(['-c', "INSERT INTO organization_members (org_id, user_id, role, status) VALUES ('t-o', 't-late', 'member', 'active')"]);
    psql(['-f', migration('023_agent_setup.sql')]);
    psql(['-f', migration('024_org_console_notice.sql')]);
    ({ db } = await import('@/lib/db'));
    notice = await import('@/lib/org-console-notice-store');
    setup = await import('@/lib/agent-setup-store');
    ({ readOrgSetup } = await import('@/lib/org-snapshot'));
  });
  afterAll(async () => { await db?.().end(); });

  it('024 marks the active admins and members only: not the owner, an invited user, or anyone who joins later', async () => {
    expect((await q('SELECT user_id FROM org_console_notice ORDER BY user_id')).map((r) => r.user_id)).toEqual(['t-adm', 't-mem']);
  });

  it('reading changes nothing; Got it removes it; another member’s row is untouched', async () => {
    expect(await notice.noticeFor('t-mem')).toEqual({ orgName: 'Acme' });
    expect(await notice.noticeFor('t-mem')).toEqual({ orgName: 'Acme' });
    await notice.dismissNotice('t-mem');
    expect(await notice.noticeFor('t-mem')).toBeNull();
    expect(await notice.noticeFor('t-own')).toBeNull();
    expect((await q('SELECT user_id FROM org_console_notice')).map((r) => r.user_id)).toEqual(['t-adm']);
  });

  it('a member who has left gets no notice', async () => {
    await q("DELETE FROM organization_members WHERE user_id = 't-adm'");
    expect(await notice.noticeFor('t-adm')).toBeNull();
  });

  it('agent_setup: saves and replaces one row per agent, both answers empty removes it, bad values are refused', async () => {
    await setup.writeSetup('f1', 'a1', { runsOn: 'aws', platform: null, note: null }, 't-own');
    await setup.writeSetup('f1', 'a1', { runsOn: 'other', platform: 'custom_code', note: 'Snowflake' }, 't-own');
    expect(await setup.readSetup('f1', 'a1')).toMatchObject({ runsOn: 'other', platform: 'custom_code', note: 'Snowflake' });
    expect(await setup.writeSetup('f1', 'a1', { runsOn: null, platform: null, note: null }, 't-own')).toEqual({ updatedAt: null });
    expect(await setup.readSetup('f1', 'a1')).toBeNull();
    await expect(q("INSERT INTO agent_setup (fleet_id, agent_id, runs_on, updated_by) VALUES ('f1', 'a2', 'mars', 'x')")).rejects.toThrow(/check constraint/);
  });

  it('the org read returns only the listed fleets’ rows, and nothing for no fleets', async () => {
    await setup.writeSetup('f1', 'a1', { runsOn: 'aws', platform: null, note: null }, 't-own');
    await setup.writeSetup('f2', 'b1', { runsOn: 'gcp', platform: 'google', note: null }, 't-own');
    await setup.writeSetup('other', 'c1', { runsOn: 'on_prem', platform: null, note: null }, 't-x');
    const rows = await readOrgSetup(['f1', 'f2']);
    expect(rows.map((r) => `${r.fleetId}/${r.agentId}/${r.runsOn}`).sort()).toEqual(['f1/a1/aws', 'f2/b1/gcp']);
    expect(await readOrgSetup([])).toEqual([]);
  });
});

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Against a real Postgres: migration 021 and the agent register's store
// (industry checks Phase 4). Skipped unless WR_TEST_DATABASE names a scratch
// database (its agent_register table is dropped). Needs psql on PATH. For example:
//   createdb -h localhost -p 5433 wr_register_test
//   WR_TEST_DATABASE=wr_register_test DB_PORT=5433 npx vitest run src/__tests__/agent-register.db.test.ts
const DB = process.env.WR_TEST_DATABASE;
const HOST = process.env.DB_HOST || '127.0.0.1';
const PORT = process.env.DB_PORT || '5433';

vi.mock('server-only', () => ({}));

const migration = (f: string) => fileURLToPath(new URL(`../../migrations/${f}`, import.meta.url));
const psql = (args: string[]) => execFileSync('psql', ['-h', HOST, '-p', PORT, '-d', DB!, '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' });

const suite = DB ? describe : describe.skip;

suite('agent register against Postgres', () => {
  let db: typeof import('@/lib/db').db;
  let store: typeof import('@/lib/agent-register-store');
  let emptyEntry: typeof import('@/lib/agent-register').emptyEntry;
  const q = async (sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows;

  beforeAll(async () => {
    Object.assign(process.env, { DB_HOST: HOST, DB_PORT: PORT, DB_NAME: DB, DB_USER: process.env.DB_USER || process.env.USER });
    psql(['-c', 'DROP TABLE IF EXISTS agent_register']);
    psql(['-f', migration('021_agent_register.sql')]);
    // Idempotent, like 001–020.
    psql(['-f', migration('021_agent_register.sql')]);
    ({ db } = await import('@/lib/db'));
    store = await import('@/lib/agent-register-store');
    ({ emptyEntry } = await import('@/lib/agent-register'));
  });
  afterAll(async () => { await db?.().end(); });
  beforeEach(async () => { await q('TRUNCATE agent_register'); });

  it('saves one row per agent with its hash, and reads it back with keys in any order hashing the same', async () => {
    const entry = { ...emptyEntry('a1'), useCase: 'Drafts quotes (café).' };
    const saved = await store.writeRegister('f1', entry, 'owner');
    expect(saved).toEqual({ hash: store.registerHash(entry), noted: false });
    const read = await store.readRegister('f1', 'a1');
    expect(read).toMatchObject({ entry, hash: store.registerHash(entry), noted: false, updatedBy: 'owner' });
    // jsonb keeps no key order; the canonical hash doesn't care.
    expect(store.registerHash(read!.entry)).toBe(read!.hash);
    expect(await store.registerHashOf('f1', 'a1')).toBe(read!.hash);
    expect(await store.readRegister('f2', 'a1')).toBeNull();
    expect(await store.registerHashOf('f1', 'a2')).toBeNull();
  });

  it('is noted only for the hash the engine accepted; a later save is not noted until it is', async () => {
    const one = emptyEntry('a1');
    const { hash } = (await store.writeRegister('f1', one, 'owner')) as { hash: string };
    await store.markRegisterNoted('f1', 'a1', hash);
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(true);
    // The same answers again keep it noted.
    expect(await store.writeRegister('f1', one, 'owner')).toEqual({ hash, noted: true });
    const two = { ...one, riskRating: 'high' as const };
    expect(await store.writeRegister('f1', two, 'owner')).toMatchObject({ noted: false });
    // A note for the old hash, landing late, doesn't mark the new one.
    await store.markRegisterNoted('f1', 'a1', hash);
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(false);
  });

  it('keeps a fleet to its cap; changing an existing row always works', async () => {
    const values = Array.from({ length: store.MAX_REGISTER_PER_FLEET }, (_, i) => `('f1', 'b${i}', '{"agentId":"b${i}"}', '${'0'.repeat(64)}', 'owner')`).join(',');
    await q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ${values}`);
    expect(await store.writeRegister('f1', emptyEntry('new-agent'), 'owner')).toBe(false);
    expect(await store.writeRegister('f1', emptyEntry('b0'), 'owner')).toMatchObject({ noted: false });
    expect(await store.writeRegister('f2', emptyEntry('new-agent'), 'owner')).toMatchObject({ noted: false });
  });

  it('refuses a row whose entry names another agent, or a hash that isn’t sha256 hex', async () => {
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a2"}', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a1"}', 'nothex', 'o')`)).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '[]', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
  });
});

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
    expect(saved).toEqual({ hash: store.registerHash(entry), updatedAt: expect.any(String) });
    // The time the database stored, which the panel shows as "Last saved".
    expect((await store.readRegister('f1', 'a1'))!.updatedAt).toBe((saved as { updatedAt: string }).updatedAt);
    const read = await store.readRegister('f1', 'a1');
    expect(read).toMatchObject({ entry, hash: store.registerHash(entry), noted: false, updatedBy: 'owner' });
    // jsonb keeps no key order; the canonical hash doesn't care.
    expect(store.registerHash(read!.entry)).toBe(read!.hash);
    expect(await store.registerHashOf('f1', 'a1')).toBe(read!.hash);
    expect(await store.readRegister('f2', 'a1')).toBeNull();
    expect(await store.registerHashOf('f1', 'a2')).toBeNull();
  });

  it('hands pack_export the fleet’s entries as stored, by agent id, each hashing to its stored hash', async () => {
    const full = {
      ...emptyEntry('b2'), useCase: 'Reviews claims (é).', area: 'claims' as const, consumerImpact: true, financialImpact: false, decisionRole: 'augments' as const, riskRating: 'high' as const,
      lastTested: { on: '2026-11-28', what: 'Replay' }, evidence: [{ name: 'Policy', where: 'page 4' }], tools: [{ tool: 'read_claim', system: 'Claims', dataTypes: ['d15' as const, 'd16' as const] }],
    };
    const noted = async (fleet: string, e: ReturnType<typeof emptyEntry>) => { const w = await store.writeRegister(fleet, e, 'owner'); await store.markRegisterNoted(fleet, e.agentId, (w as { hash: string }).hash); };
    await noted('f1', full);
    await noted('f1', emptyEntry('a1'));
    await noted('f2', emptyEntry('a0'));
    // Never recorded by the engine (an agent it hasn't seen): left out, so it can't block the export.
    await store.writeRegister('f1', emptyEntry('c3'), 'owner');
    expect(await store.fleetRegisterEntries('f1')).toEqual({ entries: [emptyEntry('a1'), full], leftOut: ['c3'] });
    // Saved again after it was recorded, and not recorded yet: left out too (the engine refuses its older hash).
    await store.writeRegister('f1', { ...emptyEntry('a1'), useCase: 'Changed.' }, 'owner');
    expect(await store.fleetRegisterEntries('f1')).toEqual({ entries: [full], leftOut: ['a1', 'c3'] });
    for (const e of (await store.fleetRegisterEntries('f1')).entries) expect(store.registerHash(e)).toBe(await store.registerHashOf('f1', e.agentId));
    expect(await store.fleetRegisterEntries('f3')).toEqual({ entries: [], leftOut: [] });
  });

  it('is noted only for the hash the engine accepted, and every save clears it', async () => {
    const A = emptyEntry('a1');
    const { hash: hashA } = (await store.writeRegister('f1', A, 'owner')) as { hash: string };
    await store.markRegisterNoted('f1', 'a1', hashA);
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(true);
    // B: the engine records it, but marking it here fails, so noted_hash is still A.
    const B = { ...A, riskRating: 'high' as const };
    expect(await store.writeRegister('f1', B, 'owner')).toMatchObject({ hash: store.registerHash(B) });
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(false);
    // Back to A: not shown as noted, because the engine's last hash is B. Only its reply to the next note marks it.
    await store.writeRegister('f1', A, 'owner');
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(false);
    // A note for another hash, landing late, doesn't mark it.
    await store.markRegisterNoted('f1', 'a1', store.registerHash(B));
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(false);
    await store.markRegisterNoted('f1', 'a1', hashA);
    expect((await store.readRegister('f1', 'a1'))!.noted).toBe(true);
  });

  it('keeps a fleet to its cap; changing an existing row always works', async () => {
    const values = Array.from({ length: store.MAX_REGISTER_PER_FLEET }, (_, i) => `('f1', 'b${i}', '{"agentId":"b${i}"}', '${'0'.repeat(64)}', 'owner')`).join(',');
    await q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ${values}`);
    expect(await store.writeRegister('f1', emptyEntry('new-agent'), 'owner')).toBe(false);
    expect(await store.writeRegister('f1', emptyEntry('b0'), 'owner')).toMatchObject({ hash: expect.any(String) });
    expect(await store.writeRegister('f2', emptyEntry('new-agent'), 'owner')).toMatchObject({ hash: expect.any(String) });
  });

  it('refuses a row whose entry names another agent, or a hash that isn’t sha256 hex', async () => {
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a2"}', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a1"}', 'nothex', 'o')`)).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '[]', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
  });
});

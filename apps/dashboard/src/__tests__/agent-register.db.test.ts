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

  // Sidebar and Readiness spec Rev 8, sections 4.4 and 8.5; section 11: "Register reads return only this fleet's entries, including saved but not recorded".
  it('summarises this fleet’s entries only, saved but not recorded included, with nothing but the rating, recorded and last saved', async () => {
    const rated = (id: string, riskRating: 'low' | 'medium' | 'high' | null) => ({ ...emptyEntry(id), riskRating, useCase: 'Never in the summary.' });
    const w = (await store.writeRegister('f1', rated('b2', 'high'), 'owner')) as { hash: string; updatedAt: string };
    await store.markRegisterNoted('f1', 'b2', w.hash);
    const unrecorded = (await store.writeRegister('f1', rated('a1', 'low'), 'owner')) as { updatedAt: string };
    const unrated = (await store.writeRegister('f1', rated('c3', null), 'owner')) as { updatedAt: string };
    await store.writeRegister('f2', rated('z9', 'medium'), 'owner');
    expect(await store.fleetRegisterSummary('f1')).toEqual([
      { agentId: 'a1', riskRating: 'low', noted: false, updatedAt: unrecorded.updatedAt },
      { agentId: 'b2', riskRating: 'high', noted: true, updatedAt: w.updatedAt },
      { agentId: 'c3', riskRating: null, noted: false, updatedAt: unrated.updatedAt },
    ]);
    // The export's list leaves a1 and c3 out; the summary doesn't.
    expect((await store.fleetRegisterEntries('f1')).leftOut).toEqual(['a1', 'c3']);
    expect(await store.fleetRegisterSummary('f3')).toEqual([]);
    // A stored rating that isn't one of the three reads as not rated.
    await q(`UPDATE agent_register SET entry = jsonb_set(entry, '{riskRating}', '"extreme"') WHERE fleet_id = 'f1' AND agent_id = 'a1'`);
    expect((await store.fleetRegisterSummary('f1'))[0]).toMatchObject({ agentId: 'a1', riskRating: null });
  });

  it('reads the risk inputs for the agents asked, this fleet’s only, recorded or not', async () => {
    const full = {
      ...emptyEntry('b2'), consumerImpact: true, financialImpact: false, decisionRole: 'automates' as const, riskRating: 'high' as const,
      tools: [{ tool: 'read_claim', system: 'Claims', dataTypes: ['d15' as const, 'd16' as const] }, { tool: 'send_email', system: 'Email', dataTypes: ['d19' as const] }, { tool: 'weather', system: '', dataTypes: ['d24' as const] }],
    };
    await store.writeRegister('f1', full, 'owner');
    await store.writeRegister('f1', emptyEntry('a1'), 'owner');
    await store.writeRegister('f1', { ...emptyEntry('c3'), decisionRole: 'supports' }, 'owner');
    // Another fleet's agent with the same id.
    await store.writeRegister('f2', { ...full, decisionRole: 'augments' }, 'owner');
    expect(await store.fleetRiskInputs('f1', ['b2', 'a1', 'no-entry'])).toEqual([
      { agentId: 'a1', decisionRole: null, consumerImpact: null, financialImpact: null, sensitiveTools: [] },
      { agentId: 'b2', decisionRole: 'automates', consumerImpact: true, financialImpact: false, sensitiveTools: ['read_claim', 'send_email'] },
    ]);
    expect(await store.fleetRiskInputs('f2', ['b2'])).toMatchObject([{ agentId: 'b2', decisionRole: 'augments' }]);
    expect(await store.fleetRiskInputs('f1', [])).toEqual([]);
    expect(await store.fleetRiskInputs('f3', ['b2'])).toEqual([]);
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

  it('fleetAreas: one read of this fleet’s areas, only the ids asked, a bad stored value dropped (compliance-per-agent-regulations)', async () => {
    const put = async (fleet: string, agent: string, area: unknown) => {
      const entry = { ...emptyEntry(agent), area };
      await q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ($1, $2, $3::jsonb, $4, 'o')`,
        [fleet, agent, JSON.stringify(entry), store.registerHash(entry as never)]);
    };
    await put('f1', 'a1', 'catastrophe');
    await put('f1', 'a2', 'not_an_area');
    await put('f1', 'a3', null);
    await put('f1', 'a4', 'fraud');
    await put('f2', 'a5', 'reserves');
    const spy = vi.spyOn(db(), 'query');
    expect(await store.fleetAreas('f1', ['a1', 'a2', 'a3', 'a5', 'missing'])).toEqual({ a1: 'catastrophe' });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(await store.fleetAreas('f1', [])).toEqual({});
  });

  it('refuses a row whose entry names another agent, or a hash that isn’t sha256 hex', async () => {
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a2"}', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '{"agentId":"a1"}', 'nothex', 'o')`)).rejects.toThrow();
    await expect(q(`INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ('f1', 'a1', '[]', $1, 'o')`, ['0'.repeat(64)])).rejects.toThrow();
  });
});

import { describe, expect, it, vi } from 'vitest';

// fleetRegisterEntries (industry checks Phase 4, PR 3): the entries pack_export
// sends. One fleet's rows the engine has recorded (an unrecorded one is left
// out and named, so an agent it never saw doesn't block the export, and the
// owner is told), by agent id, bounded by the register's cap,
// and each entry handed on exactly as the database returned it, so it hashes
// to what the engine noted. agent-register.db.test.ts runs it against Postgres.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: () => { throw new Error('no database in this test'); } }));

const { fleetRegisterEntries, MAX_REGISTER_PER_FLEET, registerHash } = await import('@/lib/agent-register-store');
const { emptyEntry } = await import('@/lib/agent-register');

describe('fleetRegisterEntries', () => {
  it('reads the fleet’s rows by agent id, at most the cap; sends recorded entries unchanged and names the rest', async () => {
    const a1 = { ...emptyEntry('a1'), useCase: 'Sample (é).' };
    const a2 = emptyEntry('a2');
    const query = vi.fn(async (_sql: string, _params: unknown[]) => ({
      rows: [{ agentId: 'a1', entry: a1, noted: true }, { agentId: 'a2', entry: a2, noted: true }, { agentId: 'b3', entry: emptyEntry('b3'), noted: false }],
    }));
    const got = await fleetRegisterEntries('f1', { query } as never);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/noted_hash IS NOT DISTINCT FROM hash AS noted\s+FROM agent_register WHERE fleet_id = \$1 ORDER BY agent_id LIMIT \$2/);
    expect(params).toEqual(['f1', MAX_REGISTER_PER_FLEET]);
    expect(got).toEqual({ entries: [a1, a2], leftOut: ['b3'] });
    expect(got.entries[0]).toBe(a1);
    expect(registerHash(got.entries[0])).toBe(registerHash(a1));
  });

  it('an empty register sends no entries and leaves none out', async () => {
    expect(await fleetRegisterEntries('f1', { query: async () => ({ rows: [] }) } as never)).toEqual({ entries: [], leftOut: [] });
  });
});

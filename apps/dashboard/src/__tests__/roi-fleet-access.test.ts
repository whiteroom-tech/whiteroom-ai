import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Which fleets a business case may read (Agent ROI MVP spec Rev 2.0 §7, T8): the fleet's owner
// now (control-auth's owner rule), or a manager of it through getManagedOrgFleets while the org
// console is on, reading with the owner's stored token. Never a Sandbox fleet; a failed lookup
// is "unavailable", never access.

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({
  rows: [] as Array<{ table: string; userId: string; fleetId: string; label: string | null; plain: string | null; sealed: null }>,
  owners: new Map<string, string>(),
  managed: null as { orgId: string; fleetIds: string[] } | null,
  fail: false,
}));
vi.mock('@/lib/db', () => ({
  db: () => ({
    query: async (_sql: string, params: unknown[]) => {
      if (state.fail) throw new Error('db down');
      const [users, fleetId] = params as [string[], string | undefined];
      return { rows: state.rows.filter((r) => users.includes(r.userId) && (!fleetId || r.fleetId === fleetId)) };
    },
  }),
}));
vi.mock('@/lib/control-auth', () => ({ fleetOwners: async (ids: string[]) => new Map([...state.owners].filter(([f]) => ids.includes(f))) }));
const orgs = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/lib/organizations', () => ({ getManagedOrgFleets: async () => { orgs.calls++; return state.managed; } }));
vi.mock('@/lib/cred-seal', () => ({ readCred: (_c: string, _u: string, plain: string | null) => plain }));

const { fleetAccess, fleetAllowed, linkableFleets, ownerCredentialStored } = await import('@/lib/roi/fleet-access');

const row = (userId: string, fleetId: string, token: string, label: string | null = null, table = 'user_fleets') => ({ table, userId, fleetId, label, plain: token, sealed: null });

beforeEach(() => {
  state.rows = [row('u1', 'fleet-own', 'tok-own', null, 'users'), row('u1', 'fleet-shared', 'tok-shared', 'Shared'), row('u9', 'fleet-team', 'tok-team'), row('u1', 'sandbox-abc', 'tok-sbx')];
  state.owners = new Map([['fleet-own', 'u1'], ['fleet-shared', 'u9'], ['fleet-team', 'u9'], ['sandbox-abc', 'u1']]);
  state.managed = null;
  state.fail = false;
  vi.stubEnv('WR_ORG_CONSOLE', 'on');
});
afterEach(() => vi.unstubAllEnvs());

describe('fleetAccess', () => {
  it('the owner reads with their own stored token', async () => {
    expect(await fleetAccess('u1', 'fleet-own')).toEqual({ kind: 'ok', token: 'tok-own' });
  });
  it('linked to a fleet someone else owns: denied (owning, not holding, counts)', async () => {
    expect(await fleetAccess('u1', 'fleet-shared')).toEqual({ kind: 'denied' });
  });
  it('a manager of the fleet reads with the owner’s token; not once the console is off or they stop managing it', async () => {
    state.managed = { orgId: 'o1', fleetIds: ['fleet-team'] };
    expect(await fleetAccess('u1', 'fleet-team')).toEqual({ kind: 'ok', token: 'tok-team' });
    vi.stubEnv('WR_ORG_CONSOLE', '');
    expect(await fleetAccess('u1', 'fleet-team')).toEqual({ kind: 'denied' });
    vi.stubEnv('WR_ORG_CONSOLE', 'on');
    state.managed = { orgId: 'o1', fleetIds: [] };
    expect(await fleetAccess('u1', 'fleet-team')).toEqual({ kind: 'denied' });
  });
  it('never a Sandbox fleet, an unknown fleet or an empty id', async () => {
    expect(await fleetAccess('u1', 'sandbox-abc')).toEqual({ kind: 'denied' });
    expect(await fleetAccess('u1', 'fleet-nobody')).toEqual({ kind: 'denied' });
    expect(await fleetAccess('u1', '')).toEqual({ kind: 'denied' });
  });
  it('a failed lookup, or an owner token that can’t be read, is unavailable', async () => {
    state.fail = true;
    expect(await fleetAccess('u1', 'fleet-own')).toEqual({ kind: 'unavailable' });
    state.fail = false;
    state.rows = state.rows.filter((r) => r.fleetId !== 'fleet-own');
    expect(await fleetAccess('u1', 'fleet-own')).toEqual({ kind: 'unavailable' });
  });
});

describe('fleetAllowed with the managed fleets passed in', () => {
  it('uses the loader instead of looking the org up; only for a fleet someone else owns; a failed load is unavailable', async () => {
    orgs.calls = 0;
    const loader = vi.fn(async () => ['fleet-team']);
    expect(await fleetAllowed('u1', 'fleet-own', undefined, loader)).toEqual({ kind: 'ok', owner: 'u1' });
    expect(loader).not.toHaveBeenCalled();
    expect(await fleetAllowed('u1', 'fleet-team', undefined, loader)).toEqual({ kind: 'ok', owner: 'u9' });
    expect(await fleetAllowed('u1', 'fleet-shared', undefined, loader)).toEqual({ kind: 'denied' });
    expect(await fleetAllowed('u1', 'fleet-team', undefined, async () => { throw new Error('down'); })).toEqual({ kind: 'unavailable' });
    expect(orgs.calls).toBe(0);
    // Without a loader, an owned fleet still needs no org lookup.
    expect(await fleetAllowed('u1', 'fleet-own')).toEqual({ kind: 'ok', owner: 'u1' });
    expect(orgs.calls).toBe(0);
  });
  it('ownerCredentialStored: whether a stored credential exists, without decrypting', async () => {
    expect(await ownerCredentialStored('u1', 'fleet-own')).toBe(true);
    state.rows = state.rows.filter((r) => r.fleetId !== 'fleet-own');
    expect(await ownerCredentialStored('u1', 'fleet-own')).toBe(false);
  });
});

describe('linkableFleets', () => {
  it('owned fleets with their labels, then managed ones; no Sandbox, none only linked', async () => {
    state.managed = { orgId: 'o1', fleetIds: ['fleet-team', 'fleet-own', 'sandbox-x'] };
    expect(await linkableFleets('u1')).toEqual([{ id: 'fleet-own', label: 'fleet-own' }, { id: 'fleet-team', label: 'fleet-team' }]);
  });
});

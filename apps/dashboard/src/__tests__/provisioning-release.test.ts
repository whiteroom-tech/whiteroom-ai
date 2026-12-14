import { beforeEach, describe, expect, it, vi } from 'vitest';

// upsertUserProvisioning: when an account's provisioned fleet changes, the old
// fleet is released (next owner's plan, else starter), never left on this plan.
const mocks = vi.hoisted(() => ({ query: vi.fn(), releaseFleet: vi.fn(), linked: vi.fn(), released: vi.fn(), baselineOn: false, oldFleet: 'fleet-old' as string | null, inserts: [] as Array<{ sql: string; params: unknown[] }> }));

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1', email: 'u1@example.com' } }) }));
vi.mock('@/lib/fleet-ownership', () => ({ verifyFleetOwnership: async () => {}, verifyFleetKey: async () => {} }));
vi.mock('@/lib/entitlements', () => ({ enqueueEntitlementSync: vi.fn(), releaseFleet: mocks.releaseFleet }));
vi.mock('@/lib/org-baseline-sync', () => ({ afterFleetLinked: mocks.linked, afterFleetReleased: mocks.released }));
vi.mock('@/lib/org-baseline-flag', () => ({ orgBaselineOn: () => mocks.baselineOn }));
vi.mock('@/lib/db', () => ({
  db: () => ({
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.trim().startsWith('INSERT INTO users')) mocks.inserts.push({ sql, params });
        return sql.startsWith('SELECT fleet_id') ? { rows: [{ fleet_id: mocks.oldFleet }] } : { rows: [] };
      },
      release: () => {},
    }),
    // The account's current fleet is read once outside the transaction too.
    query: async (sql: string, params: unknown[] = []) =>
      (await mocks.query(sql, params)) ?? (sql.startsWith('SELECT fleet_id')
        ? { rows: [{ fleet_id: mocks.oldFleet, fleet_token: 'wr_old_token_placeholder', fleet_token_enc: null }] }
        : sql.startsWith('SELECT org_id FROM organization_members') ? { rows: [{ org_id: 'org-a' }] } : { rows: [] }),
  }),
}));

const { upsertUserProvisioning } = await import('@/lib/users');
const input = { fleetId: 'fleet-new', fleetToken: 'wr_token', apiKey: 'sk-wr-abcdefghijklmnop' };

beforeEach(() => { vi.clearAllMocks(); mocks.inserts.length = 0; mocks.baselineOn = false; });

describe('upsertUserProvisioning', () => {
  it('releases the old fleet when the provisioned fleet changes', async () => {
    mocks.oldFleet = 'fleet-old';
    await upsertUserProvisioning(input);
    expect(mocks.releaseFleet).toHaveBeenCalledWith('fleet-old');
  });
  it('releases nothing when the fleet is the same or there was none', async () => {
    mocks.oldFleet = 'fleet-new';
    await upsertUserProvisioning(input);
    mocks.oldFleet = null;
    await upsertUserProvisioning(input);
    expect(mocks.releaseFleet).not.toHaveBeenCalled();
  });

  // The column's database default is the old 90 days.
  it('gives a new row a 30-day free period, and never rewrites an existing one', async () => {
    mocks.oldFleet = null;
    const before = Date.now();
    await upsertUserProvisioning(input);
    const [{ sql, params }] = mocks.inserts;
    const cols = sql.slice(sql.indexOf('(') + 1, sql.indexOf(')')).split(',').map((c) => c.trim());
    const trialAt = cols.indexOf('trial_ends_at');
    expect(trialAt).toBeGreaterThan(-1);
    const days = ((params[trialAt] as Date).getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(30);
    expect(days).toBeLessThan(30.01);
    expect(sql.slice(sql.indexOf('ON CONFLICT'))).not.toContain('trial_ends_at');
  });

  // Org baseline rules (WR_ORG_BASELINE): after the change commits.
  it('a changed fleet: the old one loses this account’s org rules (its org and token), then the new one gets its org’s', async () => {
    mocks.oldFleet = 'fleet-old';
    mocks.baselineOn = true;
    await upsertUserProvisioning(input);
    expect(mocks.released).toHaveBeenCalledWith('fleet-old', { userId: 'u1', orgId: 'org-a', token: 'wr_old_token_placeholder' });
    expect(mocks.linked).toHaveBeenCalledWith('fleet-new');
    expect(mocks.released.mock.invocationCallOrder[0]).toBeLessThan(mocks.linked.mock.invocationCallOrder[0]);
  });
  it('the same fleet: no org rule hooks', async () => {
    mocks.oldFleet = 'fleet-new';
    mocks.baselineOn = true;
    await upsertUserProvisioning(input);
    expect(mocks.released).not.toHaveBeenCalled();
    expect(mocks.linked).not.toHaveBeenCalled();
  });
  it('a first fleet: only linked', async () => {
    mocks.oldFleet = null;
    await upsertUserProvisioning(input);
    expect(mocks.released).not.toHaveBeenCalled();
    expect(mocks.linked).toHaveBeenCalledWith('fleet-new');
  });
});

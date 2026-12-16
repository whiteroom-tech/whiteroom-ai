import { beforeEach, describe, expect, it, vi } from 'vitest';

// upsertUserProvisioning records a fleet as the account's own only when it
// doesn't belong to another account: a new fleet, or one whose owner
// (fleetOwner) is already this account. Holding the fleet's token (which its
// agents hold too) isn't enough.
type Row = { table: 'users' | 'user_fleets'; userId: string; provisioned: boolean; since: number; fleetId: string | null; plain: string | null; sealed: null };
const mocks = vi.hoisted(() => ({
  userId: 'u1',
  oldFleet: null as string | null,
  /** Answers for the account's fleet read before the transaction, ahead of oldFleet (the locked read). */
  preReads: [] as Array<string | null>,
  holders: [] as unknown[],
  sql: [] as string[],
  releaseFleet: vi.fn(),
  verifyFleetKey: vi.fn(async () => {}),
}));

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: mocks.userId, email: `${mocks.userId}@example.com` } }) }));
vi.mock('@/lib/fleet-ownership', () => ({
  verifyFleetOwnership: async () => {},
  verifyFleetKey: mocks.verifyFleetKey,
  FleetOwnershipUnavailableError: class FleetOwnershipUnavailableError extends Error {},
}));
vi.mock('@/lib/entitlements', () => ({ enqueueEntitlementSync: vi.fn(), releaseFleet: mocks.releaseFleet, activateTrial: vi.fn(async () => null) }));
vi.mock('@/lib/whiteroom/client', () => ({
  tokenLogin: vi.fn(),
  isAuthError: () => false,
  createFleet: vi.fn(),
  fleetProvisioned: (res: { fleetToken?: string }) => typeof res.fleetToken === 'string' && res.fleetToken.length > 0,
}));
vi.mock('@/lib/db', () => {
  const query = async (sql: string) => {
    mocks.sql.push(sql);
    if (sql.startsWith('SELECT fleet_id FROM users')) return { rows: [{ fleet_id: mocks.preReads.length ? mocks.preReads.shift()! : mocks.oldFleet }] };
    if (sql.includes('extract(epoch')) return { rows: mocks.holders };
    if (sql.startsWith('SELECT count(*)')) return { rows: [{ n: 0 }] };
    if (sql.includes('FROM users WHERE id = $1 FOR UPDATE')) return { rows: [{ trial_ends_at: '2999-01-01' }] };
    return { rows: [] };
  };
  return { db: () => ({ query, connect: async () => ({ query, release: () => {} }) }) };
});

const { upsertUserProvisioning } = await import('@/lib/users');
const { fleetOwners } = await import('@/lib/control-auth');
const { addUserFleet } = await import('@/lib/user-fleets');
const { createFallbackFleet, finishSignIn, resyncFleetToken, saveProvisioning } = await import('@/app/fleet-key/provision');
const input = { fleetId: 'f1', fleetToken: 'wr_f1_token', apiKey: 'sk-wr-abcdefghijklmnop' };
const row = (userId: string, provisioned: boolean, opts: { fleetId?: string | null; plain?: string; since?: number } = {}): Row => ({
  table: provisioned ? 'users' : 'user_fleets', userId, provisioned, since: opts.since ?? 1,
  fleetId: opts.fleetId === undefined ? 'f1' : opts.fleetId, plain: opts.plain ?? null, sealed: null,
});
const inserted = () => mocks.sql.some((s) => s.includes('INSERT INTO users'));
const committed = () => mocks.sql.includes('COMMIT');
const TAKEN = { ok: false, code: 'fleet_taken', error: 'This fleet already belongs to another account.' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = 'u1';
  mocks.oldFleet = null;
  mocks.preReads = [];
  mocks.holders = [];
  mocks.sql = [];
});

describe('upsertUserProvisioning fleet ownership', () => {
  it('refuses a fleet another account owns, with a code, changing nothing', async () => {
    mocks.userId = 'u2';
    mocks.holders = [row('u1', true)];
    expect(await upsertUserProvisioning(input)).toEqual(TAKEN);
    expect(inserted()).toBe(false);
    expect(committed()).toBe(false);
    expect(mocks.sql).toContain('ROLLBACK');
    expect(mocks.releaseFleet).not.toHaveBeenCalled();
  });

  it('refuses a fleet owned through a link, or a legacy row holding its token', async () => {
    mocks.userId = 'u2';
    mocks.holders = [row('u1', false)];
    expect(await upsertUserProvisioning(input)).toEqual(TAKEN);
    mocks.holders = [row('u1', true, { fleetId: null, plain: input.fleetToken })];
    expect(await upsertUserProvisioning(input)).toEqual(TAKEN);
    expect(inserted()).toBe(false);
  });

  it('ignores a legacy row holding a different token', async () => {
    mocks.holders = [row('u9', true, { fleetId: null, plain: 'another-fleets-token' })];
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
    expect(inserted()).toBe(true);
  });

  it('lets a legacy account (fleet_id NULL, token on its row) re-sync while a viewer has linked the fleet', async () => {
    mocks.holders = [row('u1', true, { fleetId: null, plain: input.fleetToken, since: 5 }), row('viewer', false, { since: 1 })];
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
    expect(committed()).toBe(true);
  });

  it('provisions a fleet this account owns through its own link, even with later links from others', async () => {
    mocks.holders = [row('u1', false, { since: 1 }), row('u2', false, { since: 2 })];
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
  });

  it('refuses when another account linked first', async () => {
    mocks.holders = [row('u1', false, { since: 2 }), row('u2', false, { since: 1 })];
    expect(await upsertUserProvisioning(input)).toEqual(TAKEN);
  });

  it('provisions a fresh fleet under the per-fleet lock and records when', async () => {
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
    const lock = mocks.sql.findIndex((s) => s.includes('pg_advisory_xact_lock'));
    const lookup = mocks.sql.findIndex((s) => s.includes('extract(epoch'));
    expect(lock).toBeGreaterThan(-1);
    expect(lookup).toBeGreaterThan(lock);
    const insert = mocks.sql.find((s) => s.includes('INSERT INTO users'))!;
    expect(insert).toMatch(/fleet_provisioned_at = CASE WHEN users\.fleet_id IS DISTINCT FROM EXCLUDED\.fleet_id\s+THEN now\(\) ELSE users\.fleet_provisioned_at END/);
    expect(committed()).toBe(true);
  });

  it('lets the owner re-save its own provisioned fleet without the check', async () => {
    mocks.oldFleet = 'f1';
    mocks.holders = [row('u2', false, { since: 0 })];
    expect(await upsertUserProvisioning({ ...input, fleetToken: 'wr_f1_rotated' })).toEqual({ ok: true });
    expect(mocks.sql.some((s) => s.includes('extract(epoch'))).toBe(false);
    expect(committed()).toBe(true);
    expect(mocks.releaseFleet).not.toHaveBeenCalled();
  });
});

// Security fixes S3: the fleet's token isn't enough to take it on, since
// every agent holds it; the fleet's current key must be proved too.
describe('upsertUserProvisioning key proof', () => {
  it('proves the key when taking on a different fleet', async () => {
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
    expect(mocks.verifyFleetKey).toHaveBeenCalledWith(input.apiKey, input.fleetId, input.fleetToken);
  });

  it('refuses a key that does not open the fleet like a taken fleet, saving nothing', async () => {
    mocks.verifyFleetKey.mockRejectedValueOnce(new Error('Could not verify fleet ownership.'));
    expect(await upsertUserProvisioning(input)).toEqual({ ok: false, code: 'fleet_taken', error: expect.stringContaining('doesn’t open that fleet') });
    expect(inserted()).toBe(false);
    expect(mocks.sql).not.toContain('BEGIN');
  });

  it('answers try-again when the engine is briefly unavailable', async () => {
    const { FleetOwnershipUnavailableError } = await import('@/lib/fleet-ownership');
    mocks.verifyFleetKey.mockRejectedValueOnce(new FleetOwnershipUnavailableError());
    expect(await upsertUserProvisioning(input)).toMatchObject({ ok: false, code: 'unavailable' });
    expect(inserted()).toBe(false);
  });

  it('skips the proof when re-saving the fleet already provisioned (key rotation, token resync)', async () => {
    mocks.oldFleet = 'f1';
    expect(await upsertUserProvisioning(input)).toEqual({ ok: true });
    expect(mocks.verifyFleetKey).not.toHaveBeenCalled();
  });

  it('answers changed, saving nothing, when the account’s fleet moved after the proof was skipped', async () => {
    // Before the transaction the account already held f1 (no proof needed);
    // under the lock it holds another fleet, so f1 would be taken on unproved.
    mocks.preReads = ['f1'];
    mocks.oldFleet = 'f-other';
    expect(await upsertUserProvisioning(input)).toEqual({ ok: false, code: 'changed', error: expect.any(String) });
    expect(mocks.verifyFleetKey).not.toHaveBeenCalled();
    expect(inserted()).toBe(false);
    expect(mocks.sql).toContain('ROLLBACK');
  });

  it('no longer rewrites the stored email or name from the session', async () => {
    await upsertUserProvisioning(input);
    const insert = mocks.sql.find((s) => s.includes('INSERT INTO users'))!;
    expect(insert).not.toMatch(/email = EXCLUDED\.email|name = EXCLUDED\.name/);
  });

  it('linking a fleet needs the key too', async () => {
    mocks.verifyFleetKey.mockRejectedValueOnce(new Error('Could not verify fleet ownership.'));
    expect(await addUserFleet(input.fleetToken, 'f1', 'Fleet', input.apiKey)).toEqual({ ok: false, error: 'Could not verify fleet ownership.' });
    expect(mocks.sql.some((s) => s.includes('INSERT INTO user_fleets'))).toBe(false);
  });
});

describe('saveProvisioning (fleet-key page)', () => {
  const actions = () => ({ upsertUserProvisioning: vi.fn(), createFleet: vi.fn() });

  it('moves a new account whose fleet is taken (stale links from others) to a fallback fleet', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValueOnce(TAKEN).mockResolvedValueOnce({ ok: true });
    a.createFleet.mockResolvedValue({ fleetToken: 'wr_fallback' });
    const saved = await saveProvisioning(input, true, a);
    expect(saved).toEqual({ fleetId: expect.stringMatching(/^f1-[0-9a-f]{8}$/), fleetToken: 'wr_fallback' });
    expect(a.upsertUserProvisioning).toHaveBeenLastCalledWith({ apiKey: input.apiKey, ...saved });
  });

  it('a brief engine gap says try again, without "provisioning failed" and without a fallback fleet', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue({ ok: false, code: 'unavailable', error: 'WhiteRoom was briefly unavailable. Try again in a moment.' });
    expect(await saveProvisioning(input, true, a)).toEqual({ error: 'WhiteRoom was briefly unavailable. Try again in a moment.' });
    expect(a.createFleet).not.toHaveBeenCalled();
  });

  it('keeps an existing account on its fleet and reports the refusal', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue(TAKEN);
    expect(await saveProvisioning(input, false, a)).toEqual({ error: `Couldn’t set up your fleet: ${TAKEN.error}` });
    expect(a.createFleet).not.toHaveBeenCalled();
  });

  it('returns the original error when no fallback fleet can be made', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue(TAKEN);
    a.createFleet.mockResolvedValue({ error: 'HTTP 401' });
    expect(await saveProvisioning(input, true, a)).toEqual({ error: `Couldn’t set up your fleet: ${TAKEN.error}` });
    expect(a.upsertUserProvisioning).toHaveBeenCalledTimes(1);
  });

  it('returns the original error when the fallback fleet is refused too', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue(TAKEN);
    a.createFleet.mockResolvedValue({ fleetToken: 'wr_fallback' });
    expect(await saveProvisioning(input, true, a)).toEqual({ error: `Couldn’t set up your fleet: ${TAKEN.error}` });
    expect(a.upsertUserProvisioning).toHaveBeenCalledTimes(2);
  });

  it('returns the original error when saving the fallback throws', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValueOnce(TAKEN).mockRejectedValueOnce(new Error('db down'));
    a.createFleet.mockResolvedValue({ fleetToken: 'wr_fallback' });
    expect(await saveProvisioning(input, true, a)).toEqual({ error: `Couldn’t set up your fleet: ${TAKEN.error}` });
  });

  it('saves the fleet as is when it is free', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue({ ok: true });
    expect(await saveProvisioning(input, true, a)).toEqual({ fleetId: 'f1', fleetToken: input.fleetToken });
    expect(a.createFleet).not.toHaveBeenCalled();
  });
});

describe('createFallbackFleet', () => {
  it('creates a suffixed fleet and returns its token', async () => {
    const create = vi.fn().mockResolvedValue({ fleetToken: 'wr_fb' });
    const fb = await createFallbackFleet('f1', input.apiKey, create);
    expect(fb).toEqual({ fleetId: expect.stringMatching(/^f1-[0-9a-f]{8}$/), fleetToken: 'wr_fb' });
    expect(create).toHaveBeenCalledWith(fb!.fleetId, input.apiKey);
  });

  it('returns null when the engine gives no token or the call fails', async () => {
    expect(await createFallbackFleet('f1', input.apiKey, vi.fn().mockResolvedValue({ error: 'HTTP 401' }))).toBeNull();
    expect(await createFallbackFleet('f1', input.apiKey, vi.fn().mockRejectedValue(new Error('network')))).toBeNull();
  });
});

describe('resyncFleetToken (fleet-key page re-sync)', () => {
  it('returns the new token only once it is saved', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    expect(await resyncFleetToken(input, save)).toEqual({ kind: 'ready', fleetId: 'f1', fleetToken: input.fleetToken, fromEngine: true });
  });

  it('turns a refusal into the error to show, with no token', async () => {
    const save = vi.fn().mockResolvedValue(TAKEN);
    expect(await resyncFleetToken(input, save)).toEqual({ kind: 'error', error: `Couldn’t set up your fleet: ${TAKEN.error}` });
  });
});

describe('finishSignIn (fleet-key page sign-in)', () => {
  const base = { apiKey: input.apiKey, fleetId: 'f1', fleetToken: 'wr_new', registered: true, regError: '', isNew: true, stored: { fleetId: null, fleetToken: null } };
  const actions = () => ({ upsertUserProvisioning: vi.fn(), createFleet: vi.fn() });

  it('saves a new account\'s fleet and shows it', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue({ ok: true });
    expect(await finishSignIn(base, a)).toEqual({ kind: 'ready', fleetId: 'f1', fleetToken: 'wr_new', fromEngine: true });
    expect(a.upsertUserProvisioning).toHaveBeenCalledWith({ apiKey: input.apiKey, fleetId: 'f1', fleetToken: 'wr_new' });
  });

  it('adopts the fallback fleet when the new account\'s fleet is taken', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValueOnce(TAKEN).mockResolvedValueOnce({ ok: true });
    a.createFleet.mockResolvedValue({ fleetToken: 'wr_fallback' });
    expect(await finishSignIn(base, a)).toEqual({ kind: 'ready', fleetId: expect.stringMatching(/^f1-/), fleetToken: 'wr_fallback', fromEngine: true });
  });

  it('adopts a fallback fleet when the engine refused the new account\'s id', async () => {
    const a = actions();
    a.createFleet.mockResolvedValue({ fleetToken: 'wr_fallback' });
    a.upsertUserProvisioning.mockResolvedValue({ ok: true });
    const out = await finishSignIn({ ...base, fleetToken: null, registered: false, regError: 'HTTP 401' }, a);
    expect(out).toEqual({ kind: 'ready', fleetId: expect.stringMatching(/^f1-/), fleetToken: 'wr_fallback', fromEngine: true });
  });

  it('errors, showing no token, when there is no working fleet', async () => {
    const a = actions();
    a.createFleet.mockResolvedValue({ error: 'HTTP 401' });
    expect(await finishSignIn({ ...base, fleetToken: null, registered: false, regError: 'HTTP 401' }, a))
      .toEqual({ kind: 'error', error: 'Couldn’t set up your fleet: HTTP 401' });
    expect(a.upsertUserProvisioning).not.toHaveBeenCalled();
  });

  it('errors on a refused save, so an unsaved token is never shown', async () => {
    const a = actions();
    a.upsertUserProvisioning.mockResolvedValue(TAKEN);
    const out = await finishSignIn({ ...base, isNew: false, stored: { fleetId: 'f1', fleetToken: 'wr_old' } }, a);
    expect(out).toEqual({ kind: 'error', error: `Couldn’t set up your fleet: ${TAKEN.error}` });
    expect(a.createFleet).not.toHaveBeenCalled();
  });

  it('keeps an existing account on its stored token when the engine is unreachable, saving nothing', async () => {
    const a = actions();
    const out = await finishSignIn({ ...base, fleetToken: 'wr_old', registered: false, isNew: false, stored: { fleetId: 'f1', fleetToken: 'wr_old' } }, a);
    // Not from the engine: the stored token still has to be checked before it is relied on.
    expect(out).toEqual({ kind: 'ready', fleetId: 'f1', fleetToken: 'wr_old', fromEngine: false });
    expect(a.upsertUserProvisioning).not.toHaveBeenCalled();
    expect(a.createFleet).not.toHaveBeenCalled();
  });

  it('saves nothing when the token is unchanged', async () => {
    const a = actions();
    const out = await finishSignIn({ ...base, fleetToken: 'wr_old', isNew: false, stored: { fleetId: 'f1', fleetToken: 'wr_old' } }, a);
    expect(out).toEqual({ kind: 'ready', fleetId: 'f1', fleetToken: 'wr_old', fromEngine: true });
    expect(a.upsertUserProvisioning).not.toHaveBeenCalled();
  });
});

describe('addUserFleet', () => {
  it('takes the same per-fleet lock after BEGIN and before linking', async () => {
    expect(await addUserFleet(input.fleetToken, 'f1', 'Fleet', input.apiKey)).toEqual({ ok: true });
    const begin = mocks.sql.indexOf('BEGIN');
    const lock = mocks.sql.findIndex((s) => s.includes('pg_advisory_xact_lock'));
    const insert = mocks.sql.findIndex((s) => s.includes('INSERT INTO user_fleets'));
    expect(begin).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(begin);
    expect(insert).toBeGreaterThan(lock);
  });

  it('takes no lock for a link without a fleet id', async () => {
    expect(await addUserFleet(input.fleetToken, null, 'Fleet', input.apiKey)).toEqual({ ok: true });
    expect(mocks.sql.some((s) => s.includes('pg_advisory_xact_lock'))).toBe(false);
    expect(mocks.sql.some((s) => s.includes('INSERT INTO user_fleets'))).toBe(true);
  });
});

describe('ownership ranking', () => {
  it('ranks provisioned holders by when they provisioned the fleet, not account age', async () => {
    const coalesce = /extract\(epoch FROM COALESCE\(fleet_provisioned_at, created_at\)\)::float8 AS since\s+FROM users/;
    await fleetOwners(['f1']);
    expect(mocks.sql.at(-1)).toMatch(coalesce);
    await upsertUserProvisioning(input);
    expect(mocks.sql.find((s) => s.includes('extract(epoch'))).toMatch(coalesce);
  });

  it('an older account that provisioned later loses to the earlier provisioner', async () => {
    // since = COALESCE(fleet_provisioned_at, created_at): the older account provisioned in 2026.
    mocks.holders = [
      { fleetId: 'f1', userId: 'old-account', provisioned: true, since: Date.parse('2026-10-01') / 1000 },
      { fleetId: 'f1', userId: 'first-provisioner', provisioned: true, since: Date.parse('2025-06-01') / 1000 },
    ];
    expect((await fleetOwners(['f1'])).get('f1')).toBe('first-provisioner');
  });
});

describe('upsertUserProvisioning expectFleetId (the home fleet)', () => {
  it('saves nothing and answers changed when the account’s fleet isn’t the expected one', async () => {
    mocks.oldFleet = 'home-other';
    expect(await upsertUserProvisioning(input, { expectFleetId: null })).toEqual({ ok: false, code: 'changed', error: 'This account’s fleet changed meanwhile.' });
    expect(inserted()).toBe(false);
    expect(committed()).toBe(false);
  });

  it('saves when it is', async () => {
    mocks.oldFleet = null;
    expect(await upsertUserProvisioning(input, { expectFleetId: null })).toEqual({ ok: true });
    expect(inserted()).toBe(true);
  });
});

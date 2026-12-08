// The read and write paths that store credentials: encrypted copies are
// written beside the plain value, read back when the plain value is gone,
// and a row whose envelope won't open is left out, not returned without one.
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ query: vi.fn(), auth: vi.fn() }));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/db', () => ({
  db: () => ({ query: mocks.query, connect: async () => ({ query: mocks.query, release: vi.fn() }) }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('@/lib/entitlements', () => ({ enqueueEntitlementSync: vi.fn(async () => {}), revokeFleetEntitlement: vi.fn() }));

import { openCred, sealCred } from '@/lib/cred-seal';
import { tokenFromUserFleets } from '@/lib/fleet-session';
import { getUserFleets } from '@/lib/linked-fleets';
import { getUserProvisioning, upsertUserProvisioning } from '@/lib/users';

beforeEach(() => {
  vi.stubEnv('WR_CRED_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  mocks.query.mockReset();
  mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('getUserFleets', () => {
  it('decrypts a row with no plain value and leaves out a row whose envelope will not open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.query.mockResolvedValue({
      rows: [
        { id: 1, fleet_token: 'plain-tok', fleet_token_enc: null, fleet_id: 'f1', label: null, created_at: 't' },
        { id: 2, fleet_token: null, fleet_token_enc: sealCred('user_fleets.fleet_token', 'u1', 'sealed-tok'), fleet_id: 'f2', label: null, created_at: 't' },
        { id: 3, fleet_token: null, fleet_token_enc: sealCred('user_fleets.fleet_token', 'someone-else', 'x'), fleet_id: 'f3', label: null, created_at: 't' },
      ],
    });
    const fleets = await getUserFleets();
    expect(fleets.map((f) => [f.id, f.fleet_token])).toEqual([[1, 'plain-tok'], [2, 'sealed-tok']]);
  });
});

describe('getUserProvisioning', () => {
  it('reads both credentials from their envelopes once the plain values are gone', async () => {
    mocks.query.mockResolvedValue({
      rows: [{
        api_key: null, api_key_enc: sealCred('users.api_key', 'u1', 'sk-wr-placeholder'),
        fleet_token: null, fleet_token_enc: sealCred('users.fleet_token', 'u1', 'tok'),
        fleet_id: 'f1', byok: false,
      }],
    });
    const p = await getUserProvisioning();
    expect(p).toMatchObject({ apiKey: 'sk-wr-placeholder', fleetToken: 'tok', apiKeyUnreadable: false });
  });

  it("flags a stored key it can't decrypt, so the Fleet key page never mints a replacement", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.query.mockResolvedValue({
      rows: [{ api_key: null, api_key_enc: sealCred('users.api_key', 'someone-else', 'sk-wr-x'), fleet_token: null, fleet_token_enc: null, fleet_id: 'f1', byok: false }],
    });
    expect(await getUserProvisioning()).toMatchObject({ apiKey: null, apiKeyUnreadable: true });
    mocks.query.mockResolvedValue({ rows: [] });
    expect(await getUserProvisioning()).toMatchObject({ apiKey: null, apiKeyUnreadable: false });
  });

  it('a fleet token it can\'t decrypt alone does not block the page (a new one is fetched)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.query.mockResolvedValue({
      rows: [{ api_key: null, api_key_enc: sealCred('users.api_key', 'u1', 'sk-wr-ok'), fleet_token: null, fleet_token_enc: sealCred('users.fleet_token', 'other', 't'), fleet_id: 'f1', byok: false }],
    });
    expect(await getUserProvisioning()).toMatchObject({ apiKey: 'sk-wr-ok', fleetToken: null, apiKeyUnreadable: false });
  });
});


describe('tokenFromUserFleets', () => {
  it("uses the account's own fleet token from its envelope once the plain value is gone", async () => {
    mocks.query.mockResolvedValue({
      rows: [{ fleet_id: 'f1', fleet_token: null, fleet_token_enc: sealCred('users.fleet_token', 'u1', 'own-tok') }],
    });
    expect(await tokenFromUserFleets()).toEqual({ token: 'own-tok', fleetId: 'f1' });
  });
});

describe('upsertUserProvisioning', () => {
  it('saves only encrypted copies of the API key and fleet token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, fleetId: 'f1', fleetToken: 'tok' })));
    mocks.query.mockResolvedValue({ rows: [] });
    const apiKey = 'sk-wr-' + 'a'.repeat(40);
    await upsertUserProvisioning({ apiKey, fleetId: 'f1', fleetToken: 'tok' });
    const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO users'));
    const params = insert?.[1] as (string | null)[];
    expect([params[3], params[5]]).toEqual([null, null]);
    expect(openCred('users.api_key', 'u1', params[6]!)).toBe(apiKey);
    expect(openCred('users.fleet_token', 'u1', params[7]!)).toBe('tok');
  });

  it('keeps the plain values without a key (local dev)', async () => {
    vi.stubEnv('WR_CRED_ENCRYPTION_KEY', '');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, fleetId: 'f1', fleetToken: 'tok' })));
    mocks.query.mockResolvedValue({ rows: [] });
    const apiKey = 'sk-wr-' + 'b'.repeat(40);
    await upsertUserProvisioning({ apiKey, fleetId: 'f1', fleetToken: 'tok' });
    const params = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO users'))?.[1] as (string | null)[];
    expect([params[3], params[5], params[6], params[7]]).toEqual([apiKey, 'tok', null, null]);
  });
});

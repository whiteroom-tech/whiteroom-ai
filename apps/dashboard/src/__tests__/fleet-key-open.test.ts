// Opening Fleet key on the server (app/fleet-key/open.ts, audit S01): the key
// and the fleet token are read, checked and saved there, and the answer the
// browser gets carries neither. A Free account's fleet is its home fleet,
// never the email-derived one; paid accounts provision as before.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const session = vi.hoisted(() => ({ user: { id: 'u1', email: 'free.user@example.com' } as { id: string; email: string } | null }));
vi.mock('@/auth', () => ({ auth: async () => (session.user ? { user: session.user } : null) }));
vi.mock('@/lib/home-fleet', () => ({ ensureHomeFleet: vi.fn() }));
vi.mock('@/lib/users', () => ({ getUserProvisioning: vi.fn(), upsertUserProvisioning: vi.fn() }));
vi.mock('@/lib/fleet-session', () => ({ setFleetAuthCookie: vi.fn() }));

const { openFleetKeyFor, maskKey, FLEET_LOAD_ERROR } = await import('@/app/fleet-key/open');
const { openFleetKey, revealFleetKey } = await import('@/app/fleet-key/actions');
const { getUserProvisioning } = await import('@/lib/users');
type Deps = Parameters<typeof openFleetKeyFor>[1];

const KEY = 'sk-wr-' + 'k'.repeat(40);
const TOKEN = 'wr_stored_token';
const EMAIL = 'free.user@example.com';
const row = { apiKey: KEY, fleetId: 'home-abc', fleetToken: TOKEN, byok: false, apiKeyUnreadable: false };
const noRow = { apiKey: null, fleetId: null, fleetToken: null, byok: false, apiKeyUnreadable: false };

let d: { [K in keyof Deps]: ReturnType<typeof vi.fn> };
const deps = () => d as unknown as Deps;

beforeEach(() => {
  vi.clearAllMocks();
  session.user = { id: 'u1', email: EMAIL };
  d = {
    provisioning: vi.fn(async () => row),
    ensureHomeFleet: vi.fn(async () => ({ kind: 'not_free' })),
    // The engine answers an existing fleet's create_fleet with its current token.
    createFleet: vi.fn(async () => ({ fleetToken: TOKEN })),
    upsertUserProvisioning: vi.fn(async () => ({ ok: true })),
    tokenWorks: vi.fn(async () => 'yes'),
    registerAgent: vi.fn(async () => ({})),
    claimFleet: vi.fn(async () => ({})),
    setSession: vi.fn(async () => {}),
    newApiKey: vi.fn(() => 'sk-wr-' + 'n'.repeat(40)),
  };
});

describe('what the browser gets', () => {
  it('the fleet id and a masked key: never the key or the token', async () => {
    const opened = await openFleetKeyFor(EMAIL, deps());
    expect(opened).toEqual({ kind: 'ready', fleetId: 'home-abc', isNew: false, keyMask: maskKey(KEY), homeCleared: false });
    const sent = JSON.stringify(opened);
    expect(sent).not.toContain(KEY);
    expect(sent).not.toContain(TOKEN);
  });

  it('a new account’s answer carries no key either', async () => {
    d.provisioning.mockResolvedValue(noRow);
    d.createFleet.mockResolvedValue({ fleetToken: 'wr_new_token' });
    const opened = await openFleetKeyFor(EMAIL, deps());
    expect(opened).toMatchObject({ kind: 'ready', fleetId: 'free-user-example-com', isNew: true });
    expect(JSON.stringify(opened)).not.toMatch(/n{40}|wr_new_token/);
    expect(d.upsertUserProvisioning).toHaveBeenCalledWith({ apiKey: 'sk-wr-' + 'n'.repeat(40), fleetId: 'free-user-example-com', fleetToken: 'wr_new_token' });
  });

  it('the browser’s fleet session is set on the server, to the account’s own fleet', async () => {
    await openFleetKeyFor(EMAIL, deps());
    expect(d.setSession).toHaveBeenCalledWith(TOKEN);
  });

  it('a new account moved to a fallback fleet gets that fleet’s session', async () => {
    d.provisioning.mockResolvedValue(noRow);
    d.createFleet.mockResolvedValueOnce({ error: 'HTTP 401', status: 401 }).mockResolvedValue({ fleetToken: 'wr_fallback' });
    const opened = await openFleetKeyFor(EMAIL, deps());
    expect(opened).toMatchObject({ kind: 'ready', fleetId: expect.stringMatching(/^free-user-example-com-/), isNew: true });
    expect(d.setSession).toHaveBeenCalledWith('wr_fallback');
    expect(d.tokenWorks).not.toHaveBeenCalled();
  });

  it('a key made here but never saved is not shown as the account’s key', async () => {
    // No stored key, create_fleet refused, a stored token: nothing was saved under the new key.
    d.provisioning.mockResolvedValue({ ...row, apiKey: null });
    d.createFleet.mockResolvedValue({ error: 'HTTP 401', status: 401 });
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', keyMask: '••••' });
  });

  it('a Sandbox fleet’s token is never made the session', async () => {
    d.provisioning.mockResolvedValue({ ...row, fleetId: 'sandbox-abc' });
    await openFleetKeyFor(EMAIL, deps());
    expect(d.setSession).not.toHaveBeenCalled();
  });

  it('no client module can import the stored credentials, and the page asks for none', () => {
    const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
    // Server-only, and not server actions: the browser has nothing to call for a decrypted key or token.
    for (const file of ['../lib/users.ts', '../lib/linked-fleets.ts', '../app/fleet-key/open.ts']) {
      expect(src(file)).toMatch(/^import 'server-only';/);
      expect(src(file)).not.toMatch(/^'use server'/m);
    }
    expect(src('../lib/user-fleets.ts')).not.toContain('getUserFleets');
    for (const file of ['../app/fleet-key/page.tsx', '../app/fleet-key/onboarding.tsx', '../app/fleet-key/gateway-keys.tsx']) {
      expect(src(file)).not.toMatch(/fleetToken|(?<!BEDROCK_LINES\.)apiKey|getUserProvisioning|\/api\/fleet\/session/);
    }
  });
});

describe('which fleet', () => {
  it('a new Free account uses its home fleet, never the email-derived id', async () => {
    d.ensureHomeFleet.mockResolvedValue({ kind: 'ready', fleetId: 'home-abc', changed: true, cleared: false, firstFleet: true });
    d.provisioning.mockResolvedValueOnce(noRow).mockResolvedValue(row);
    const opened = await openFleetKeyFor(EMAIL, deps());
    expect(d.provisioning).toHaveBeenCalledTimes(2);
    expect(d.createFleet).toHaveBeenCalledWith('home-abc', KEY);
    expect(d.createFleet.mock.calls.map(([id]) => id)).not.toContain('free-user-example-com');
    expect(opened).toMatchObject({ kind: 'ready', fleetId: 'home-abc', isNew: true });
  });

  it('a replaced retired home fleet says so', async () => {
    d.ensureHomeFleet.mockResolvedValue({ kind: 'ready', fleetId: 'home-abc', changed: true, cleared: true, firstFleet: false });
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', homeCleared: true });
  });

  it('a home fleet that can’t be made is the load error, and makes no fleet', async () => {
    d.ensureHomeFleet.mockResolvedValue({ kind: 'failed' });
    d.provisioning.mockResolvedValue(noRow);
    expect(await openFleetKeyFor(EMAIL, deps())).toEqual({ kind: 'error', error: FLEET_LOAD_ERROR });
    expect(d.createFleet).not.toHaveBeenCalled();
  });

  it('a stored key that can’t be read keeps its own message, before any home fleet is asked for', async () => {
    d.provisioning.mockResolvedValue({ ...noRow, apiKeyUnreadable: true });
    const opened = await openFleetKeyFor(EMAIL, deps());
    expect(opened).toMatchObject({ kind: 'error', error: expect.stringContaining('Your agents are not affected.') });
    expect(d.ensureHomeFleet).not.toHaveBeenCalled();
    expect(d.newApiKey).not.toHaveBeenCalled();
  });

  it('plan unknown: an account with a fleet loads as before; one with none makes nothing', async () => {
    d.ensureHomeFleet.mockResolvedValue({ kind: 'unknown' });
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', fleetId: 'home-abc', isNew: false });
    d.provisioning.mockResolvedValue(noRow);
    d.createFleet.mockClear();
    expect(await openFleetKeyFor(EMAIL, deps())).toEqual({ kind: 'error', error: FLEET_LOAD_ERROR });
    expect(d.createFleet).not.toHaveBeenCalled();
  });

  it('over the sign-up cap: says when the Sandbox opens and makes no fleet', async () => {
    const opensAt = new Date(Date.now() + 3_600_000).toISOString();
    d.ensureHomeFleet.mockResolvedValue({ kind: 'over_cap', opensAt });
    d.provisioning.mockResolvedValue(noRow);
    expect(await openFleetKeyFor(EMAIL, deps())).toEqual({ kind: 'over_cap', opensAt });
    expect(d.createFleet).not.toHaveBeenCalled();
  });
});

describe('a healthy fleet is left alone', () => {
  it('opening it changes nothing: no save, no token check, no agent registered', async () => {
    await openFleetKeyFor(EMAIL, deps());
    await openFleetKeyFor(EMAIL, deps());
    expect(d.upsertUserProvisioning).not.toHaveBeenCalled();
    expect(d.tokenWorks).not.toHaveBeenCalled();
    expect(d.registerAgent).not.toHaveBeenCalled();
    expect(d.claimFleet).not.toHaveBeenCalled();
  });

  it('a token the engine replaced is saved', async () => {
    d.createFleet.mockResolvedValue({ fleetToken: 'wr_replaced' });
    await openFleetKeyFor(EMAIL, deps());
    expect(d.upsertUserProvisioning).toHaveBeenCalledWith({ apiKey: KEY, fleetId: 'home-abc', fleetToken: 'wr_replaced' });
    expect(d.setSession).toHaveBeenCalledWith('wr_replaced');
  });
});

describe('create_fleet refused for an existing account', () => {
  beforeEach(() => { d.createFleet.mockResolvedValue({ error: 'HTTP 401', status: 401 }); });

  it('the stored token still works: the page opens on it', async () => {
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', fleetId: 'home-abc' });
    expect(d.tokenWorks).toHaveBeenCalledWith(TOKEN, 'home-abc');
    expect(d.registerAgent).not.toHaveBeenCalled();
    expect(d.setSession).toHaveBeenCalledWith(TOKEN);
  });

  it('the engine is unreachable: the page opens without waiting on a token check', async () => {
    d.createFleet.mockRejectedValue(new Error('timeout'));
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', fleetId: 'home-abc' });
    expect(d.tokenWorks).not.toHaveBeenCalled();
    expect(d.registerAgent).not.toHaveBeenCalled();
    expect(d.setSession).not.toHaveBeenCalled();
  });

  it('the engine couldn’t be asked: nothing is registered, saved or adopted', async () => {
    d.tokenWorks.mockResolvedValue('unknown');
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', fleetId: 'home-abc' });
    expect(d.registerAgent).not.toHaveBeenCalled();
    expect(d.claimFleet).not.toHaveBeenCalled();
    expect(d.upsertUserProvisioning).not.toHaveBeenCalled();
    expect(d.setSession).not.toHaveBeenCalled();
  });

  it('the engine refuses the stored token: the fleet is registered again and the new token saved', async () => {
    d.tokenWorks.mockResolvedValue('no');
    d.registerAgent.mockResolvedValue({ fleetToken: 'wr_again' });
    expect(await openFleetKeyFor(EMAIL, deps())).toMatchObject({ kind: 'ready', fleetId: 'home-abc' });
    expect(d.upsertUserProvisioning).toHaveBeenCalledWith({ apiKey: KEY, fleetId: 'home-abc', fleetToken: 'wr_again' });
    expect(d.setSession).toHaveBeenCalledWith('wr_again');
  });

  it('…or claimed, when registering gives no token; a refused save is the error shown', async () => {
    d.tokenWorks.mockResolvedValue('no');
    d.registerAgent.mockRejectedValue(new Error('down'));
    d.claimFleet.mockResolvedValue({ fleetToken: 'wr_claimed' });
    d.upsertUserProvisioning.mockResolvedValue({ ok: false, code: 'fleet_taken', error: 'This fleet already belongs to another account.' });
    expect(await openFleetKeyFor(EMAIL, deps())).toEqual({ kind: 'error', error: 'Fleet provisioning failed: This fleet already belongs to another account.' });
    expect(d.setSession).not.toHaveBeenCalled();
  });
});

describe('an error after the home fleet was replaced', () => {
  it('still names the cleared fleet, so its line shows after Retry', async () => {
    d.ensureHomeFleet.mockResolvedValue({ kind: 'ready', fleetId: 'home-abc', changed: true, cleared: true, firstFleet: false });
    d.createFleet.mockResolvedValue({ fleetToken: 'wr_replaced' });
    d.upsertUserProvisioning.mockResolvedValue({ ok: false, code: 'unavailable', error: 'WhiteRoom was briefly unavailable. Try again in a moment.' });
    expect(await openFleetKeyFor(EMAIL, deps())).toEqual({ kind: 'error', error: 'WhiteRoom was briefly unavailable. Try again in a moment.', clearedFleet: 'home-abc' });
  });
});

describe('the page’s two server actions', () => {
  it('signed out: open answers the load error and reads nothing', async () => {
    session.user = null;
    expect(await openFleetKey()).toEqual({ kind: 'error', error: FLEET_LOAD_ERROR });
    expect(getUserProvisioning).not.toHaveBeenCalled();
  });

  it('a failure inside open is the load error, with no detail', async () => {
    vi.mocked(getUserProvisioning).mockRejectedValue(new Error('connection to db-host refused'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await openFleetKey()).toEqual({ kind: 'error', error: FLEET_LOAD_ERROR });
    expect(JSON.stringify(quiet.mock.calls)).not.toContain('db-host');
    quiet.mockRestore();
  });

  it('Reveal answers the signed-in account’s key, or null when it can’t be read', async () => {
    vi.mocked(getUserProvisioning).mockResolvedValue(row);
    expect(await revealFleetKey()).toBe(KEY);
    vi.mocked(getUserProvisioning).mockRejectedValue(new Error('Not authenticated'));
    expect(await revealFleetKey()).toBeNull();
  });
});

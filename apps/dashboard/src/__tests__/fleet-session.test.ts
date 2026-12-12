// The /api/fleet/session route: origin enforcement, cookie semantics, and
// the engine-verdict mapping (401 = credential rejected, 502 = retryable).

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockHeaders = vi.fn();

interface SetCall {
  name: string;
  value: string;
  options: Record<string, unknown>;
}
let jar: Map<string, string>;
let setCalls: SetCall[];
const fakeCookieStore = {
  get: (name: string) =>
    jar.has(name) ? { name, value: jar.get(name)! } : undefined,
  set: (name: string, value: string, options: Record<string, unknown>) => {
    jar.set(name, value);
    setCalls.push({ name, value, options });
  },
  delete: (name: string) => {
    jar.delete(name);
  },
};

vi.mock('next/headers', () => ({
  headers: () => mockHeaders(),
  cookies: async () => fakeCookieStore,
}));

const mockTokenLogin = vi.fn();
vi.mock('@/lib/whiteroom/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/whiteroom/client')>();
  return { ...actual, tokenLogin: (...args: unknown[]) => mockTokenLogin(...args) };
});

// The signed-in next-auth user, or null for a raw token login. The fleet
// cookie is bound to whoever this is when it's minted.
const session = vi.hoisted(() => ({ current: null as { user: { id: string } } | null }));
vi.mock('@/auth', () => ({ auth: async () => session.current }));

// users.fleet_id/fleet_token: the account's own provisioned fleet.
const mockDbQuery = vi.fn();
vi.mock('@/lib/db', () => ({ db: () => ({ query: mockDbQuery }) }));

const mockGetUserFleets = vi.fn();
vi.mock('@/lib/linked-fleets', () => ({
  getUserFleets: () => mockGetUserFleets(),
}));

import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import { DELETE, GET, POST } from '@/app/api/fleet/session/route';
import { GET as PEEK } from '@/app/api/fleet/session/peek/route';
import { POST as RECHECK } from '@/app/api/fleet/session/recheck/route';

const HOST = 'app.whiteroom.ai';

function fakeHeaders(origin: string | null, host: string | null = HOST) {
  mockHeaders.mockResolvedValue(new Map([['origin', origin], ['host', host]]));
}

function postReq(body: unknown) {
  return new Request(`https://${HOST}/api/fleet/session`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  jar = new Map();
  setCalls = [];
  session.current = null;
  fakeHeaders(`https://${HOST}`);
  mockGetUserFleets.mockResolvedValue([]);
  mockDbQuery.mockResolvedValue({ rows: [] });
});

describe('POST /api/fleet/session', () => {
  it('rejects cross-origin requests before touching the engine', async () => {
    fakeHeaders('https://evil.com');
    const res = await POST(postReq({ token: 'ft-123' }));
    expect(res.status).toBe(403);
    expect(mockTokenLogin).not.toHaveBeenCalled();
    expect(setCalls).toHaveLength(0);
  });

  it('refuses a body over the limit, however it is sent (no content-length)', async () => {
    const big = new TextEncoder().encode(JSON.stringify({ token: 'x'.repeat(8192) }));
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(big); c.close(); } });
    const res = await POST(new Request(`https://${HOST}/api/fleet/session`, { method: 'POST', body, duplex: 'half' } as RequestInit));
    expect(res.status).toBe(413);
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });

  it('rejects a missing origin header', async () => {
    fakeHeaders(null);
    const res = await POST(postReq({ token: 'ft-123' }));
    expect(res.status).toBe(403);
    expect(setCalls).toHaveLength(0);
  });

  it('refuses a Sandbox fleet token: Sandbox data never opens in the production pages', async () => {
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'sandbox-0b1c' });
    const res = await POST(postReq({ token: 'ft-sandbox' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'That’s a Sandbox key. Open it from Sandbox, not here.' });
    expect(setCalls).toHaveLength(0);
  });

  it('sets the httpOnly cookie and returns only the fleet id on success', async () => {
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-1' });
    const res = await POST(postReq({ token: 'ft-123' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ fleetId: 'fleet-1' });
    // The token must never come back in the response body.
    expect(JSON.stringify(body)).not.toContain('ft-123');

    expect(setCalls.map((c) => c.name)).toEqual(['wr_fleet_auth', 'wr_fleet_auth_owner']);
    const cookie = setCalls[0];
    expect(cookie.name).toBe('wr_fleet_auth');
    expect(cookie.value).toBe('ft-123');
    expect(cookie.options.httpOnly).toBe(true);
    expect(cookie.options.sameSite).toBe('lax');
    expect(cookie.options.path).toBe('/');
  });

  it('returns 401 (no cookie) when the engine rejects the token', async () => {
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('HTTP 401', 401));
    const res = await POST(postReq({ token: 'bad-token' }));
    expect(res.status).toBe(401);
    expect(setCalls).toHaveLength(0);
  });

  it('returns a distinguishable 502 when the engine is unreachable', async () => {
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('fetch failed'));
    const res = await POST(postReq({ token: 'ft-123' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ retryable: true });
    expect(setCalls).toHaveLength(0);
  });

  it('returns 400 for a missing token', async () => {
    const res = await POST(postReq({}));
    expect(res.status).toBe(400);
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });
});

describe('GET /api/fleet/session', () => {
  it('validates the cookie token and reports the fleet id', async () => {
    jar.set('wr_fleet_auth', 'ft-cookie');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-9' });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fleetId: 'fleet-9' });
    expect(mockTokenLogin).toHaveBeenCalledWith('ft-cookie');
  });

  it('401s when there is neither a cookie nor a linked fleet', async () => {
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('says on the 401 whether an account session exists, so the page knows where to send the visitor', async () => {
    session.current = null;
    expect(await (await GET()).json()).toMatchObject({ signedIn: false });
    session.current = { user: { id: 'u-no-fleet' } };
    expect(await (await GET()).json()).toMatchObject({ signedIn: true });
  });

  it('adopts the preferred (production over sandbox) linked fleet into the cookie', async () => {
    mockGetUserFleets.mockResolvedValue([
      { id: '1', fleet_token: 'ft-sandbox', fleet_id: 'sandbox-abc', label: 's', created_at: '' },
      { id: '2', fleet_token: 'ft-prod', fleet_id: 'prod-1', label: 'p', created_at: '' },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fleetId: 'prod-1' });
    expect(setCalls[0]).toMatchObject({ name: 'wr_fleet_auth', value: 'ft-prod' });
    // fleet_id was known from the DB row — no engine round-trip needed.
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });

  it('GET /peek passes an engine outage through (502), passes over a Sandbox cookie, and 401s with no fleet', async () => {
    jar.set('wr_fleet_auth', 'ft-cookie');
    mockTokenLogin.mockRejectedValueOnce(new WhiteRoomApiError('fetch failed'));
    const down = await PEEK();
    expect(down.status).toBe(502);
    mockGetUserFleets.mockResolvedValue([{ id: '2', fleet_token: 'ft-prod', fleet_id: 'prod-1', label: 'p', created_at: '' }]);
    mockTokenLogin.mockResolvedValueOnce({ success: true, fleetId: 'sandbox-abc' });
    expect(await (await PEEK()).json()).toEqual({ fleetId: 'prod-1' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-cookie');
    jar.delete('wr_fleet_auth');
    mockGetUserFleets.mockResolvedValue([]);
    expect((await PEEK()).status).toBe(401);
    expect(setCalls).toHaveLength(0);
  });

  it('GET /peek reads the fleet without adopting it or dropping a rejected cookie', async () => {
    mockGetUserFleets.mockResolvedValue([{ id: '2', fleet_token: 'ft-prod', fleet_id: 'prod-1', label: 'p', created_at: '' }]);
    const peek = () => PEEK();
    expect(await (await peek()).json()).toEqual({ fleetId: 'prod-1' });
    expect(setCalls).toHaveLength(0);
    jar.set('wr_fleet_auth', 'ft-revoked');
    mockTokenLogin.mockResolvedValue({ error: 'invalid token' });
    expect(await (await peek()).json()).toEqual({ fleetId: 'prod-1' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-revoked');
    expect(setCalls).toHaveLength(0);
  });

  it('never adopts a Sandbox fleet, even when it is the only linked one', async () => {
    mockGetUserFleets.mockResolvedValue([
      { id: '1', fleet_token: 'ft-sandbox', fleet_id: 'sandbox-abc', label: 's', created_at: '' },
    ]);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(setCalls).toHaveLength(0);
  });

  it('with a Sandbox row and a row of unknown fleet, picks the unknown one, never the Sandbox fleet', async () => {
    mockGetUserFleets.mockResolvedValue([
      { id: '1', fleet_token: 'ft-sandbox', fleet_id: 'sandbox-abc', label: 's', created_at: '' },
      { id: '2', fleet_token: 'ft-unknown', fleet_id: null, label: 'u', created_at: '' },
    ]);
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'prod-9' });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(setCalls[0]).toMatchObject({ name: 'wr_fleet_auth', value: 'ft-unknown' });
  });

  it('skips an unknown row that is a Sandbox fleet\'s and adopts the next usable one', async () => {
    mockGetUserFleets.mockResolvedValue([
      { id: '1', fleet_token: 'ft-unknown-sbx', fleet_id: null, label: 'u', created_at: '' },
      { id: '2', fleet_token: 'ft-unknown-prod', fleet_id: null, label: 'v', created_at: '' },
    ]);
    mockTokenLogin.mockImplementation(async (t: string) => ({ success: true, fleetId: t === 'ft-unknown-sbx' ? 'sandbox-1' : 'prod-2' }));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fleetId: 'prod-2' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-unknown-prod');
  });

  it('an unknown linked row whose token turns out to be a Sandbox fleet\'s is never adopted', async () => {
    mockGetUserFleets.mockResolvedValue([
      { id: '2', fleet_token: 'ft-unknown', fleet_id: null, label: 'u', created_at: '' },
    ]);
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'sandbox-9' });
    const res = await GET();
    expect(res.status).toBe(401);
    expect(setCalls.filter((c) => c.name === 'wr_fleet_auth' && c.value)).toHaveLength(0);
  });

  it('never adopts the account\'s own row when it names a Sandbox fleet; a linked production fleet wins', async () => {
    session.current = { user: { id: 'u-sbx' } };
    mockDbQuery.mockResolvedValue({ rows: [{ fleet_id: 'sandbox-own', fleet_token: 'ft-own-sandbox' }] });
    mockGetUserFleets.mockResolvedValue([
      { id: '2', fleet_token: 'ft-prod', fleet_id: 'prod-1', label: 'p', created_at: '' },
    ]);
    const res = await GET();
    expect(await res.json()).toEqual({ fleetId: 'prod-1' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-prod');
  });

  it('the account\'s own row of unknown fleet that resolves to a Sandbox fleet is not adopted', async () => {
    session.current = { user: { id: 'u-sbx2' } };
    mockDbQuery.mockResolvedValue({ rows: [{ fleet_id: null, fleet_token: 'ft-own-unknown' }] });
    mockGetUserFleets.mockResolvedValue([]);
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'sandbox-x' });
    const res = await GET();
    expect(res.status).toBe(401);
    expect(jar.get('wr_fleet_auth')).toBeUndefined();
  });

  // A fresh browser deep-linking into a fleet page: the provisioned fleet
  // lives on users, not user_fleets, and must still be found (audit F10).
  it('adopts the account\'s own provisioned fleet ahead of linked ones', async () => {
    session.current = { user: { id: 'u-primary' } };
    mockDbQuery.mockResolvedValue({ rows: [{ fleet_id: 'primary-1', fleet_token: 'ft-primary' }] });
    mockGetUserFleets.mockResolvedValue([
      { id: '2', fleet_token: 'ft-prod', fleet_id: 'prod-1', label: 'p', created_at: '' },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fleetId: 'primary-1' });
    expect(setCalls[0]).toMatchObject({ name: 'wr_fleet_auth', value: 'ft-primary' });
  });

  // The control access check (lib/control-auth) matches fleet tokens only.
  // That's safe because a session can't keep anything else: token_login
  // knows fleet tokens only, so an API key in the cookie is dropped and the
  // account's own fleet token adopted.
  it('replaces a cookie the engine rejects, such as an API key, with the account\'s fleet token', async () => {
    jar.set('wr_fleet_auth', 'sk-ant-api-key');
    jar.set('wr_fleet_auth_owner', 'u-primary');
    session.current = { user: { id: 'u-primary' } };
    mockTokenLogin.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    mockDbQuery.mockResolvedValue({ rows: [{ fleet_id: 'primary-1', fleet_token: 'ft-primary' }] });
    const res = await GET();
    expect(await res.json()).toEqual({ fleetId: 'primary-1' });
    expect(setCalls.filter((c) => c.name === 'wr_fleet_auth').at(-1)).toMatchObject({ value: 'ft-primary' });
    expect(jar.get('wr_fleet_auth')).not.toBe('sk-ant-api-key');
  });

  it('drops a cookie holding a Sandbox fleet\'s token and falls back to the account\'s own fleet', async () => {
    jar.set('wr_fleet_auth', 'ft-sandbox-cookie');
    jar.set('wr_fleet_auth_owner', 'u-primary');
    session.current = { user: { id: 'u-primary' } };
    mockTokenLogin.mockResolvedValueOnce({ success: true, fleetId: 'sandbox-7' });
    mockDbQuery.mockResolvedValue({ rows: [{ fleet_id: 'primary-1', fleet_token: 'ft-primary' }] });
    const res = await GET();
    expect(await res.json()).toEqual({ fleetId: 'primary-1' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-primary');
  });

  it('propagates 502 (session kept) when the cookie cannot be verified', async () => {
    jar.set('wr_fleet_auth', 'ft-cookie');
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('timeout'));
    const res = await GET();
    expect(res.status).toBe(502);
    // Cookie must survive a transient failure.
    expect(jar.has('wr_fleet_auth')).toBe(true);
  });
});

describe('DELETE /api/fleet/session', () => {
  it('is origin-checked', async () => {
    fakeHeaders('https://evil.com');
    jar.set('wr_fleet_auth', 'ft-cookie');
    const res = await DELETE();
    expect(res.status).toBe(403);
    expect(jar.has('wr_fleet_auth')).toBe(true);
  });

  it('clears the cookie and its owner', async () => {
    jar.set('wr_fleet_auth', 'ft-cookie');
    jar.set('wr_fleet_auth_owner', 'u-alice');
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(jar.has('wr_fleet_auth')).toBe(false);
    expect(jar.has('wr_fleet_auth_owner')).toBe(false);
  });
});

// The recheck after a page's auth error: clears only on proof that the
// session is gone; never on a guess (another tab may have switched). Takes no
// input, and never writes a cookie.
describe('POST /api/fleet/session/recheck', () => {
  it('cookie for that fleet and the engine rejects it: clears', async () => {
    jar.set('wr_fleet_auth', 'ft-a');
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('Unauthorized', 401));
    const res = await RECHECK();
    expect(await res.json()).toEqual({ cleared: true });
    expect(jar.has('wr_fleet_auth')).toBe(false);
  });

  it('cookie for that fleet and the engine accepts it: keeps it, says so', async () => {
    jar.set('wr_fleet_auth', 'ft-a');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-a' });
    const res = await RECHECK();
    expect(await res.json()).toEqual({ cleared: false, fleetId: 'fleet-a' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-a');
  });

  it('cookie is now another fleet\'s (another tab signed in): keeps it, names that fleet', async () => {
    jar.set('wr_fleet_auth', 'ft-b');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-b' });
    const res = await RECHECK();
    expect(await res.json()).toEqual({ cleared: false, fleetId: 'fleet-b' });
    expect(jar.get('wr_fleet_auth')).toBe('ft-b');
  });

  it('cookie minted for another account: answers with this account\'s fleet, and writes no cookie', async () => {
    jar.set('wr_fleet_auth', 'ft-a');
    jar.set('wr_fleet_auth_owner', 'u-alice');
    session.current = { user: { id: 'u-bob' } };
    mockGetUserFleets.mockResolvedValue([{ id: '1', fleet_token: 'ft-b', fleet_id: 'fleet-b', label: 'b', created_at: '' }]);
    const res = await RECHECK();
    expect(await res.json()).toEqual({ cleared: false, fleetId: 'fleet-b' });
    expect(setCalls).toHaveLength(0);
  });

  it('no cookie, a linked fleet: reports it without adopting it into a cookie', async () => {
    session.current = { user: { id: 'u-bob' } };
    mockGetUserFleets.mockResolvedValue([{ id: '1', fleet_token: 'ft-b', fleet_id: 'fleet-b', label: 'b', created_at: '' }]);
    expect(await (await RECHECK()).json()).toEqual({ cleared: false, fleetId: 'fleet-b' });
    expect(setCalls).toHaveLength(0);
    expect(jar.has('wr_fleet_auth')).toBe(false);
  });

  it('no cookie, and the engine is unreachable while resolving a linked row: 502, nothing cleared', async () => {
    session.current = { user: { id: 'u-bob' } };
    // A row from before fleet ids were stored has to be resolved from the engine.
    mockGetUserFleets.mockResolvedValue([{ id: '1', fleet_token: 'ft-old', fleet_id: null, label: 'o', created_at: '' }]);
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('timeout'));
    const res = await RECHECK();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'engine_unreachable', retryable: true });
    expect(setCalls).toHaveLength(0);
  });

  it('no cookie, and the engine refuses a linked row\'s token: cleared, with signedIn from the account itself', async () => {
    // A row from before fleet ids were stored, whose token the engine now rejects:
    // the lookup answers 401 without signedIn, so the route asks the account.
    mockGetUserFleets.mockResolvedValue([{ id: '1', fleet_token: 'ft-old', fleet_id: null, label: 'o', created_at: '' }]);
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('Unauthorized', 401));
    session.current = { user: { id: 'u-bob' } };
    expect(await (await RECHECK()).json()).toEqual({ cleared: true, signedIn: true });
    session.current = null;
    expect(await (await RECHECK()).json()).toEqual({ cleared: true, signedIn: false });
    expect(setCalls).toHaveLength(0);
  });

  it('a plain DELETE still just clears (sign-out is unchanged)', async () => {
    jar.set('wr_fleet_auth', 'ft-a');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-a' });
    expect((await DELETE()).status).toBe(200);
    expect(jar.has('wr_fleet_auth')).toBe(false);
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });

  it('engine unreachable: 502, nothing cleared', async () => {
    jar.set('wr_fleet_auth', 'ft-a');
    mockTokenLogin.mockRejectedValue(new WhiteRoomApiError('timeout'));
    const res = await RECHECK();
    expect(res.status).toBe(502);
    expect(jar.get('wr_fleet_auth')).toBe('ft-a');
  });

  it('no cookie and no linked fleet: cleared, with whether an account is signed in', async () => {
    session.current = null;
    expect(await (await RECHECK()).json()).toEqual({ cleared: true, signedIn: false });
    session.current = { user: { id: 'u-no-fleet' } };
    expect(await (await RECHECK()).json()).toEqual({ cleared: true, signedIn: true });
  });

  it('a Sandbox fleet\'s cookie counts as no session for these pages: cleared', async () => {
    jar.set('wr_fleet_auth', 'ft-sbx');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'sandbox-abc' });
    const res = await RECHECK();
    expect(await res.json()).toEqual({ cleared: true });
  });

  it('is origin-checked', async () => {
    fakeHeaders('https://evil.com');
    jar.set('wr_fleet_auth', 'ft-a');
    const res = await RECHECK();
    expect(res.status).toBe(403);
    expect(jar.has('wr_fleet_auth')).toBe(true);
  });
});

// A fleet cookie that outlives its sign-out must not be inherited by the
// next account to sign in on the same browser.
describe('fleet cookie ownership', () => {
  it('records the signed-in user as the owner', async () => {
    session.current = { user: { id: 'u-alice' } };
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-1' });
    await POST(postReq({ token: 'ft-123' }));
    expect(jar.get('wr_fleet_auth_owner')).toBe('u-alice');
  });

  it('records a raw token login as anonymous', async () => {
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-1' });
    await POST(postReq({ token: 'ft-123' }));
    expect(jar.get('wr_fleet_auth_owner')).toBe('anon');
  });

  it('ignores a cookie minted for someone else and serves the current user\'s own fleet', async () => {
    jar.set('wr_fleet_auth', 'ft-alice');
    jar.set('wr_fleet_auth_owner', 'u-alice');
    session.current = { user: { id: 'u-bob' } };
    mockGetUserFleets.mockResolvedValue([
      { id: '1', fleet_token: 'ft-bob', fleet_id: 'bob-1', label: 'b', created_at: '' },
    ]);

    const res = await GET();
    expect(await res.json()).toEqual({ fleetId: 'bob-1' });
    expect(mockTokenLogin).not.toHaveBeenCalledWith('ft-alice');
    // Bob's fleet replaces Alice's cookie, now owned by Bob.
    expect(jar.get('wr_fleet_auth')).toBe('ft-bob');
    expect(jar.get('wr_fleet_auth_owner')).toBe('u-bob');
  });

  it('401s rather than serving a stranger\'s fleet when the user has none of their own', async () => {
    jar.set('wr_fleet_auth', 'ft-alice');
    jar.set('wr_fleet_auth_owner', 'u-alice');
    session.current = { user: { id: 'u-bob' } };
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });

  it('ignores an anonymous cookie once someone is signed in', async () => {
    jar.set('wr_fleet_auth', 'ft-anon');
    jar.set('wr_fleet_auth_owner', 'anon');
    session.current = { user: { id: 'u-bob' } };
    expect((await GET()).status).toBe(401);
  });

  it('keeps honouring the owner\'s own cookie', async () => {
    jar.set('wr_fleet_auth', 'ft-alice');
    jar.set('wr_fleet_auth_owner', 'u-alice');
    session.current = { user: { id: 'u-alice' } };
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-a' });
    expect(await (await GET()).json()).toEqual({ fleetId: 'fleet-a' });
  });

  // Cookies minted before owners were recorded.
  it('treats a pre-existing cookie as anonymous: kept for token logins, not for a signed-in user', async () => {
    jar.set('wr_fleet_auth', 'ft-legacy');
    mockTokenLogin.mockResolvedValue({ success: true, fleetId: 'fleet-l' });
    expect(await (await GET()).json()).toEqual({ fleetId: 'fleet-l' });

    session.current = { user: { id: 'u-bob' } };
    mockTokenLogin.mockClear();
    expect((await GET()).status).toBe(401);
    expect(mockTokenLogin).not.toHaveBeenCalled();
  });
});

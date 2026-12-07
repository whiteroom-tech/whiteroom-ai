import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Who decided a held call, through the BFF: approving it (held_reply_approve)
// and declining it (a plain resume_agent, or stop_agent) each reach the engine
// naming the signed-in account from the server's session, with the service
// secret, so the engine writes that person on the decision's audit event.
// Nothing the browser sends picks the name. Made-up ids and tokens.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  cookie: 'tok-f1' as string | null,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => null }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.cookie, setFleetAuthCookie: vi.fn(), tokenFromUserFleets: async () => null }));
// The owner check as control-auth makes it: only "owner", only with f1's own token, only for f1.
vi.mock('@/lib/control-auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/control-auth')>()),
  controlAccessError: async (fleetId: string | null, token: string, session: { user?: { id?: string } } | null) => {
    if (token !== `tok-${fleetId}`) return { status: 403 as const, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403 as const, error: 'Only this fleet’s owner can change its controls and settings.' };
    return null;
  },
}));
vi.mock('@/lib/fleet-reviewers', async (orig) => ({ ...(await orig<typeof import('@/lib/fleet-reviewers')>()), reviewerAccess: async () => ({ status: 403 as const, error: 'You aren’t a reviewer of this fleet.' }), reviewerSecretSet: () => true }));
vi.mock('@/lib/control-actions', () => ({ recordControlAction: vi.fn() }));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), afterControlAccepted: async () => {} }));

import { POST } from '@/app/api/fleet/engine/route';

const DECISIONS = [
  { action: 'held_reply_approve', fleet_id: 'f1', agent_id: 'a1', approval_id: 'ap_1', reply_digest: 'd1' },
  { action: 'resume_agent', fleet_id: 'f1', agent_id: 'a1', expected_hold_version: 3 },
  { action: 'stop_agent', fleet_id: 'f1', agent_id: 'a1' },
];
const fetchMock = vi.fn();
const call = (b: Record<string, unknown>, headers: Record<string, string> = {}) =>
  POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: JSON.stringify(b), headers }));
const sent = () => fetchMock.mock.calls.at(-1)![1] as { headers: Record<string, string>; body: string };

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.cookie = 'tok-f1';
  fetchMock.mockReset().mockImplementation(async () => new Response('{"success":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('a held call’s decision through the BFF', () => {
  it('names the signed-in account from the session, with the service secret, on approve and on each way to decline', async () => {
    for (const body of DECISIONS) {
      expect((await call(body)).status).toBe(200);
      expect(sent().headers['x-wr-dashboard-user']).toBe('owner');
      expect(sent().headers['x-wr-dashboard-secret']).toBe('dash-secret');
    }
  });

  it('never takes the name from the browser: a header or a body field naming someone else changes nothing', async () => {
    for (const body of DECISIONS) {
      await call({ ...body, user_id: 'mallory', by: 'user:mallory' }, { 'x-wr-dashboard-user': 'mallory', 'x-wr-dashboard-secret': 'guess' });
      expect(sent().headers['x-wr-dashboard-user']).toBe('owner');
      expect(sent().headers['x-wr-dashboard-secret']).toBe('dash-secret');
    }
  });

  it('sends nothing to the engine for someone who isn’t the signed-in owner', async () => {
    for (const session of [null, { user: { id: 'teammate' } }]) {
      m.session = session;
      for (const body of DECISIONS) expect((await call(body, { 'x-wr-dashboard-user': 'owner' })).status).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('names no one without the service secret (the engine then refuses the action)', async () => {
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', '');
    await call(DECISIONS[0]);
    expect(sent().headers['x-wr-dashboard-user']).toBeUndefined();
    expect(sent().headers['x-wr-dashboard-secret']).toBeUndefined();
  });
});

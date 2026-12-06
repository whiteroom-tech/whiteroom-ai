import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// agent_register_noted through the BFF (industry checks Phase 4): the owner
// only, on the plan, with the hash stored with the entry (never the
// browser's), and the entry marked noted once the engine accepts. An older
// engine's "Unknown action" passes through for the panel to read.
const STORED = 'a'.repeat(64);
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  cookie: 'tok-f1' as string | null,
  hash: vi.fn(async (_fleetId: string, _agentId: string): Promise<string | null> => 'a'.repeat(64)),
  mark: vi.fn(async () => {}),
  controlAccessError: vi.fn(async (fleetId: string | null, token: string, session: { user?: { id?: string } } | null) => {
    if (token !== `tok-${fleetId}`) return { status: 403 as const, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403 as const, error: 'Only this fleet’s owner can change its controls and settings.' };
    return null;
  }),
  reviewerAccess: vi.fn(async () => ({ ownerId: 'owner', token: 'tok-f1' })),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => null }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.cookie, setFleetAuthCookie: vi.fn(), tokenFromUserFleets: async () => null }));
vi.mock('@/lib/control-auth', async (orig) => ({ ...(await orig<typeof import('@/lib/control-auth')>()), controlAccessError: m.controlAccessError }));
vi.mock('@/lib/fleet-reviewers', async (orig) => ({ ...(await orig<typeof import('@/lib/fleet-reviewers')>()), reviewerAccess: m.reviewerAccess }));
vi.mock('@/lib/control-actions', () => ({ recordControlAction: vi.fn() }));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), afterControlAccepted: async () => {}, fleetContacts: async () => [] }));
vi.mock('@/lib/agent-register-store', () => ({ registerHashOf: m.hash, markRegisterNoted: m.mark }));
const plan = vi.hoisted(() => vi.fn(async (_ownerId: string): Promise<boolean | 'unknown'> => true));
vi.mock('@/lib/industry-plan', async (orig) => ({ ...(await orig<typeof import('@/lib/industry-plan')>()), industryPlanAllows: plan }));

import { POST } from '@/app/api/fleet/engine/route';
import { afterRegisterNoted, registerNotedBody } from '@/lib/agent-register-noted';

const fetchMock = vi.fn();
const call = (b: Record<string, unknown>) => POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: JSON.stringify(b) }));
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.cookie = 'tok-f1';
  m.hash.mockClear();
  m.mark.mockClear();
  plan.mockClear().mockResolvedValue(true);
  fetchMock.mockReset().mockImplementation(async () => reply(200, { success: true }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('agent_register_noted through the BFF', () => {
  it('sends the owner’s note with the stored hash and the service secret, whatever hash the browser sent, then marks it noted', async () => {
    const res = await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1', hash: 'f'.repeat(64), extra: 1 });
    expect(res.status).toBe(200);
    const sent = fetchMock.mock.calls[0][1] as { headers: Record<string, string>; body: string };
    expect(JSON.parse(sent.body)).toEqual({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1', hash: STORED });
    expect(sent.headers['x-wr-dashboard-secret']).toBe('dash-secret');
    expect(sent.headers['x-wr-dashboard-user']).toBe('owner');
    expect(m.hash).toHaveBeenCalledWith('f1', 'a1');
    expect(m.mark).toHaveBeenCalledWith('f1', 'a1', STORED);
  });

  it('refuses a reviewer, a teammate and another fleet before the engine is reached', async () => {
    m.session = { user: { id: 'reviewer' } };
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1' })).status).toBe(403);
    m.session = { user: { id: 'teammate' } };
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1' })).status).toBe(403);
    m.session = { user: { id: 'owner' } };
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f2', agent_id: 'a1' })).status).toBe(403);
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.mark).not.toHaveBeenCalled();
  });

  it('is on the plan: below Individual it’s refused', async () => {
    plan.mockResolvedValueOnce(false);
    const res = await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ reason: 'plan_required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an agent with no entry, or a bad id, never reaches the engine', async () => {
    m.hash.mockResolvedValueOnce(null);
    const none = await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1' });
    expect(none.status).toBe(404);
    expect(await none.json()).toMatchObject({ reason: 'no_register' });
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'not an id!' })).status).toBe(400);
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'café-bot' })).status).toBe(400);
    expect((await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: '__proto__' })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an older engine’s “Unknown action” passes through and marks nothing', async () => {
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'Unknown action: agent_register_noted' }));
    const res = await call({ action: 'agent_register_noted', fleet_id: 'f1', agent_id: 'a1' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unknown action: agent_register_noted' });
    expect(m.mark).not.toHaveBeenCalled();
  });
});

describe('registerNotedBody and afterRegisterNoted', () => {
  it('a failed read refuses with 503', async () => {
    expect(await registerNotedBody('{"agent_id":"a1"}', 'f1', async () => { throw new Error('db'); })).toMatchObject({ status: 503 });
    expect(await registerNotedBody('not json', 'f1')).toMatchObject({ status: 400 });
  });

  it('marks noted only for a reply that isn’t a refusal, and never throws', async () => {
    const mark = vi.fn(async () => {});
    await afterRegisterNoted('f1', { agentId: 'a1', hash: STORED }, '{"error":"no"}', mark);
    await afterRegisterNoted('f1', { agentId: 'a1', hash: STORED }, '{"success":false}', mark);
    await afterRegisterNoted('f1', { agentId: 'a1', hash: STORED }, 'not json', mark);
    expect(mark).not.toHaveBeenCalled();
    await afterRegisterNoted('f1', { agentId: 'a1', hash: STORED }, '{"success":true,"noted":false}', mark);
    expect(mark).toHaveBeenCalledWith('f1', 'a1', STORED);
    await expect(afterRegisterNoted('f1', { agentId: 'a1', hash: STORED }, '{}', async () => { throw new Error('db'); })).resolves.toBeUndefined();
  });
});

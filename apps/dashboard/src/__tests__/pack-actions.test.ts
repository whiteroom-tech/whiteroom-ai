import { beforeEach, describe, expect, it, vi } from 'vitest';

// Industry checks › pack_status from the dashboard's server (build spec
// Rev 9): the fleet's owner only, checked on the server; the eligible
// contacts read in one query and sent as agent ids; nothing taken from the
// browser. Every agent has a contact, the owner by default; only those whose
// stored contact no longer counts are sent.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok-f1' as string | null,
  contacts: vi.fn(),
  status: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
// The owner check as control-auth makes it: only "owner", only with f1's own token, only for f1.
vi.mock('@/lib/control-auth', () => ({
  CONTROL_SECRET_HEADER: 'x-wr-dashboard-secret',
  CONTROL_USER_HEADER: 'x-wr-dashboard-user',
  controlAccessError: async (fleetId: string, token: string, session: { user?: { id?: string } } | null) => {
    if (token !== `tok-${fleetId}`) return { status: 403, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403, error: 'Only this fleet’s owner can change its controls and settings.' };
    return null;
  },
}));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), fleetContacts: m.contacts }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), packStatus: m.status }));

import { loadPackStatus } from '@/lib/pack-actions';
import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import { sampleStatus } from '@/app/dev/industry/sample';

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.token = 'tok-f1';
  m.contacts.mockReset().mockResolvedValue([{ agentId: 'claims-intake', label: 'Sample Person', eligible: true }, { agentId: 'renewals', label: 'Former Member', eligible: false }]);
  m.status.mockReset().mockImplementation(async (fleetId: string) => sampleStatus({ fleetId }));
  process.env.WR_DASHBOARD_SERVICE_SECRET = 'test-secret';
});

describe('loadPackStatus', () => {
  it('sends the agents whose contact no longer counts, the secret and the owner, and returns the engine’s reply as it came', async () => {
    const got = await loadPackStatus('f1', 'insurance');
    expect(got).toMatchObject({ ok: true, contacts: { 'claims-intake': { label: 'Sample Person', eligible: true }, renewals: { label: 'Former Member', eligible: false } } });
    expect(m.contacts).toHaveBeenCalledWith('f1', 'owner');
    expect(m.status).toHaveBeenCalledWith('f1', 'insurance', { agentId: undefined, ineligibleContacts: ['renewals'] }, 'tok-f1',
      { headers: { 'x-wr-dashboard-secret': 'test-secret', 'x-wr-dashboard-user': 'owner' } });
  });

  it('sends a departed contact’s agent, and never an agent on the default (the owner) or with an eligible contact', async () => {
    // No stored rows: every agent has the owner, so nothing is sent (agent-contacts.db.test.ts covers the query).
    m.contacts.mockResolvedValue([]);
    await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][2]).toEqual({ agentId: undefined, ineligibleContacts: [] });
  });

  it('refuses a user who does not own this fleet', async () => {
    m.session = { user: { id: 'teammate' } };
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(m.contacts).not.toHaveBeenCalled();
    expect(m.status).not.toHaveBeenCalled();
  });

  it('refuses the owner of one fleet asking for another fleet', async () => {
    expect(await loadPackStatus('f2', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(m.contacts).not.toHaveBeenCalled();
    expect(m.status).not.toHaveBeenCalled();
  });

  it('refuses when signed out or with no fleet session', async () => {
    m.session = null;
    expect((await loadPackStatus('f1', 'insurance')).ok).toBe(false);
    m.session = { user: { id: 'owner' } };
    m.token = null;
    expect((await loadPackStatus('f1', 'insurance')).ok).toBe(false);
    expect(m.status).not.toHaveBeenCalled();
  });

  it('keeps an older engine, a missing agent and a failure apart', async () => {
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Agent not found.'));
    expect(await loadPackStatus('f1', 'insurance', 'nobody')).toMatchObject({ ok: false, kind: 'not_found' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('Unexpected pack_status reply', 200));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    m.contacts.mockRejectedValueOnce(new Error('db down'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
  });

  it('sends one agent for a review, and never shows a reply for another fleet', async () => {
    await loadPackStatus('f1', 'insurance', 'claims-intake');
    expect(m.status.mock.calls[0][2]).toMatchObject({ agentId: 'claims-intake' });
    m.status.mockResolvedValueOnce(sampleStatus({ fleetId: 'f9' }));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
  });
});

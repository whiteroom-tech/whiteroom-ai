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
  denied: null as { status: number; error: string } | null,
  status: vi.fn(),
  // A reviewer's access as lib/fleet-reviewers checks it: "reviewer" reviews f1 only, owned by "owner" with tok-owner-f1.
  reviewerAccess: vi.fn(async (fleetId: string | null, userId: string | null | undefined): Promise<{ ownerId: string; token: string } | { status: 403 | 503; error: string }> =>
    (userId === 'reviewer' && fleetId === 'f1' ? { ownerId: 'owner', token: 'tok-owner-f1' } : { status: 403, error: 'You aren’t a reviewer of this fleet.' })),
}));
vi.mock('@/lib/fleet-reviewers', () => ({
  reviewerAccess: m.reviewerAccess,
  reviewerSecretSet: () => !!process.env.WR_DASHBOARD_SERVICE_SECRET,
  NO_REVIEWER_SECRET: { status: 503, error: 'Reviewers can’t open this fleet right now. Ask the fleet’s owner.' }, ROLE_HEADER: 'x-wr-dashboard-role', REVIEWER_ROLE: 'reviewer',
  OWNER_MUST_REOPEN: 'The fleet’s owner needs to open this fleet again before reviewers can read it.',
}));
const holds = vi.hoisted(() => vi.fn(async (_userId: string, _fleetId: string) => false));
vi.mock('@/lib/control-actions', () => ({ holdsFleet: holds }));
// The plan gate (D5): the fleet owner's plan, allowed unless a test says otherwise.
const plan = vi.hoisted(() => vi.fn(async (_ownerId: string): Promise<boolean | 'unknown'> => true));
vi.mock('@/lib/industry-plan', () => ({ industryPlanAllows: plan }));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
// The owner check as control-auth makes it: only "owner", only with f1's own token, only for f1.
vi.mock('@/lib/control-auth', () => ({
  CONTROL_SECRET_HEADER: 'x-wr-dashboard-secret',
  CONTROL_USER_HEADER: 'x-wr-dashboard-user',
  controlAccessError: async (fleetId: string, token: string, session: { user?: { id?: string } } | null) => {
    if (m.denied) return m.denied;
    if (token !== `tok-${fleetId}`) return { status: 403, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403, error: 'Only this fleet’s owner can change its controls and settings.' };
    return null;
  },
}));
// The register's areas read (spec compliance-per-agent-regulations): only the Compliance page asks for it.
const areasRead = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent-register-store', () => ({ fleetAreas: areasRead }));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), fleetContacts: m.contacts }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), packStatus: m.status }));

import { loadPackStatus } from '@/lib/pack-actions';
import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import { sampleStatus } from '@/app/dev/industry/sample';

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.token = 'tok-f1';
  m.denied = null;
  m.contacts.mockReset().mockResolvedValue([{ agentId: 'claims-intake', label: 'Sample Person', eligible: true }, { agentId: 'renewals', label: 'Former Member', eligible: false }]);
  m.status.mockReset().mockImplementation(async (fleetId: string) => sampleStatus({ fleetId }));
  m.reviewerAccess.mockClear();
  areasRead.mockReset().mockResolvedValue({ 'claims-intake': 'catastrophe' });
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

  it('asks for the sign-off summary only when told to, with exactly true', async () => {
    await loadPackStatus('f1', 'insurance', undefined, true);
    expect(m.status.mock.calls.at(-1)![2]).toEqual({ agentId: undefined, ineligibleContacts: ['renewals'], includeSignoff: true });
    for (const v of [false, undefined, 'true', 1] as unknown as boolean[]) {
      await loadPackStatus('f1', 'insurance', undefined, v);
      expect(m.status.mock.calls.at(-1)![2]).toEqual({ agentId: undefined, ineligibleContacts: ['renewals'] });
    }
  });

  it('sends no agents when none has a stored contact: every agent has the owner', async () => {
    // No stored rows: every agent has the owner, so nothing is sent (agent-contacts.db.test.ts covers the query).
    m.contacts.mockResolvedValue([]);
    await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][2]).toEqual({ agentId: undefined, ineligibleContacts: [] });
  });

  it('a failed contacts read costs only the contact row: none are sent and the rest of the view still loads', async () => {
    m.contacts.mockRejectedValue(new Error('relation "agent_contacts" does not exist'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][2]).toEqual({ agentId: undefined, ineligibleContacts: undefined });
    expect(res).toMatchObject({ ok: true, contactsUnread: true, contactsPartial: false, contacts: {} });
    error.mockRestore();
  });

  it('past the contacts cap, sends none, so the engine reports the contact row as not checked', async () => {
    const { MAX_SENT_CONTACTS } = await import('@/lib/packs');
    m.contacts.mockResolvedValue(Array.from({ length: MAX_SENT_CONTACTS + 1 }, (_, i) => ({ agentId: `agent-${i}`, label: 'Example', eligible: i % 2 === 0 })));
    await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][2]).toEqual({ agentId: undefined, ineligibleContacts: undefined });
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
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Some other wording.', 'agent_not_found'));
    expect(await loadPackStatus('f1', 'insurance', 'nobody')).toMatchObject({ ok: false, kind: 'not_found' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('Unexpected pack_status reply', 200));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
  });

  it('hides on a 404 with no agent (industry checks off for the fleet) and on a pack that isn’t on, by the engine’s reason code', async () => {
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Industry checks aren’t available for this fleet.', 'not_available'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Not saved.', 'no_fleet'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    // The words alone decide nothing: a 404 without a code is "couldn't load".
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Agent not found.'));
    expect(await loadPackStatus('f1', 'insurance', 'nobody')).toMatchObject({ ok: false, kind: 'error' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 409', 409, 'This fleet is closed.', 'fleet_closed'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 409', 409, 'Some other wording.', 'pack_off'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden', off: true });
    // Only the engine's own "off" codes are marked off: hidden for another reason (not the owner) isn't.
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Not saved.', 'no_fleet'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden', off: true });
    expect(await loadPackStatus('f2', 'insurance')).not.toHaveProperty('off');
    // Another 409 (a closed fleet, the older audit trail) is "couldn't load", not hidden.
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 409', 409, 'This pack isn’t turned on for this fleet.', 'audit_not_sequenced'));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
  });

  it('says couldn’t load, not hidden, when the ownership check itself fails (503)', async () => {
    m.denied = { status: 503, error: 'Couldn’t check your access to this fleet. Try again.' };
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    expect(m.status).not.toHaveBeenCalled();
  });

  it('a pack id the engine won’t take is "not available", with no retry; a malformed one never reaches it', async () => {
    // No reason code: the engine doesn't ship it (a pack the synced catalog lists first), so a reviewer's view leaves it out too.
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'pack_id isn’t a pack this engine ships.'));
    expect(await loadPackStatus('f1', 'other')).toEqual({ ok: false, kind: 'unavailable', error: 'This industry isn’t available.', notOffered: true });
    expect(await loadPackStatus('f1', 'Not A Pack!')).toEqual({ ok: false, kind: 'unavailable', error: 'This industry isn’t available.' });
    expect(m.status).toHaveBeenCalledTimes(1);
  });

  it('a pack this deployment doesn’t offer (pack_not_offered) is "not available", marked not offered', async () => {
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'Not offered here.', 'pack_not_offered'));
    expect(await loadPackStatus('f1', 'other')).toEqual({ ok: false, kind: 'unavailable', error: 'This industry isn’t available.', notOffered: true });
  });

  it('sends one agent for a review, and never shows a reply for another fleet', async () => {
    await loadPackStatus('f1', 'insurance', 'claims-intake');
    expect(m.status.mock.calls[0][2]).toMatchObject({ agentId: 'claims-intake' });
    m.status.mockResolvedValueOnce(sampleStatus({ fleetId: 'f9' }));
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
  });
});

describe('loadPackStatus for a reviewer (Rev 10, N7)', () => {
  it('reads with the owner’s stored token and contacts, names the reviewer as the user, and marks the view read-only', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null; // A reviewer has no fleet session for the fleet they review.
    const got = await loadPackStatus('f1', 'insurance');
    expect(got).toMatchObject({ ok: true, reviewer: true });
    expect(m.contacts).toHaveBeenCalledWith('f1', 'owner');
    expect(m.status).toHaveBeenCalledWith('f1', 'insurance', expect.anything(), 'tok-owner-f1',
      { headers: { 'x-wr-dashboard-secret': 'test-secret', 'x-wr-dashboard-user': 'reviewer', 'x-wr-dashboard-role': 'reviewer' } });
  });

  it('uses the grant, not the reviewer’s own fleet cookie', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = 'tok-their-own-fleet';
    await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][3]).toBe('tok-owner-f1');
  });

  it('sends no reviewer role for the owner', async () => {
    await loadPackStatus('f1', 'insurance');
    expect(m.status.mock.calls[0][4].headers['x-wr-dashboard-role']).toBeUndefined();
  });

  it('refuses a reviewer of f1 asking for f2, and someone who reviews nothing', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    expect(await loadPackStatus('f2', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'teammate' } };
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(m.status).not.toHaveBeenCalled();
  });

  it('says it couldn’t load when the reviewer check fails, and never reads without it', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    m.reviewerAccess.mockResolvedValueOnce({ status: 503, error: 'Couldn’t check your access to this fleet. Try again.' });
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    expect(m.status).not.toHaveBeenCalled();
  });

  it('says the owner must open the fleet again, with no Try again, when the owner’s token is gone or rejected', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    const words = 'The fleet’s owner needs to open this fleet again before reviewers can read it.';
    m.reviewerAccess.mockResolvedValueOnce({ status: 503, error: words, ownerMustReopen: true } as never);
    expect(await loadPackStatus('f1', 'insurance')).toEqual({ ok: false, kind: 'hidden', error: words });
    m.status.mockRejectedValueOnce(new WhiteRoomApiError('Unauthorized', 401));
    expect(await loadPackStatus('f1', 'insurance')).toEqual({ ok: false, kind: 'hidden', error: words });
  });

  it('tells an account opening one of its own fleets from an address (another fleet signed in) to sign in to it, not a reviewer view', async () => {
    m.token = 'tok-f1';
    holds.mockResolvedValueOnce(true);
    expect(await loadPackStatus('f2', 'insurance')).toMatchObject({ ok: false, kind: 'hidden', error: expect.stringMatching(/one of your own fleets/) });
    expect(holds).toHaveBeenCalledWith('owner', 'f2');
    expect(m.status).not.toHaveBeenCalled();
  });

  it('refuses a reviewer before reading the owner’s token when the service secret isn’t set', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    delete process.env.WR_DASHBOARD_SERVICE_SECRET;
    expect(await loadPackStatus('f1', 'insurance')).toEqual({ ok: false, kind: 'error', error: 'Reviewers can’t open this fleet right now. Ask the fleet’s owner.' });
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(m.status).not.toHaveBeenCalled();
  });

  it('gives the owner the owner’s view, not a reviewer’s', async () => {
    const got = await loadPackStatus('f1', 'insurance');
    expect(got.ok && got.reviewer).toBeFalsy();
    expect(m.reviewerAccess).not.toHaveBeenCalled();
  });
});

describe('loadPackStatus and the plan gate (D5)', () => {
  it('below Individual: one line, the engine never asked; a reviewer is judged on the owner’s plan', async () => {
    const { loadPackStatus } = await import('@/lib/pack-actions');
    const { INDUSTRY_PLAN_LINE, INDUSTRY_PLAN_LINE_REVIEWER } = await import('@/lib/industry-plan-words');
    m.status.mockClear();
    plan.mockResolvedValueOnce(false);
    m.session = { user: { id: 'owner' } };
    m.token = 'tok-f1';
    m.denied = null;
    expect(await loadPackStatus('f1', 'insurance')).toEqual({ ok: false, kind: 'plan', error: INDUSTRY_PLAN_LINE });
    expect(plan).toHaveBeenLastCalledWith('owner');
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    plan.mockResolvedValueOnce(false);
    expect(await loadPackStatus('f1', 'insurance')).toEqual({ ok: false, kind: 'plan', error: INDUSTRY_PLAN_LINE_REVIEWER });
    expect(plan).toHaveBeenLastCalledWith('owner');
    plan.mockResolvedValueOnce('unknown');
    expect(await loadPackStatus('f1', 'insurance')).toMatchObject({ ok: false, kind: 'error' });
    expect(m.status).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe('loadPackStatus with includeAreas (spec compliance-per-agent-regulations §4.2)', () => {
  const ids = () => sampleStatus().agents.items.map((a) => a.agentId);

  it('the owner gets each listed agent’s area, read once for this fleet and the reply’s agents only', async () => {
    const got = await loadPackStatus('f1', 'insurance', undefined, true, true);
    expect(got).toMatchObject({ ok: true, areas: { 'claims-intake': 'catastrophe' } });
    expect(got.ok && got.areasUnread).toBeFalsy();
    expect(areasRead).toHaveBeenCalledTimes(1);
    expect(areasRead).toHaveBeenCalledWith('f1', ids());
  });

  it('a reviewer gets them too (D3), for the fleet they review', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    const got = await loadPackStatus('f1', 'insurance', undefined, true, true);
    expect(got).toMatchObject({ ok: true, reviewer: true, areas: { 'claims-intake': 'catastrophe' } });
    expect(areasRead).toHaveBeenCalledWith('f1', ids());
  });

  it('is not read without the flag (Overview, Data and Risk), with anything but true, or for one agent', async () => {
    for (const call of [
      () => loadPackStatus('f1', 'insurance'),
      () => loadPackStatus('f1', 'insurance', undefined, true),
      () => loadPackStatus('f1', 'insurance', undefined, true, 1 as unknown as boolean),
      () => loadPackStatus('f1', 'insurance', 'claims-intake', true, true),
    ]) {
      const got = await call();
      expect(got.ok).toBe(true);
      expect(got).not.toHaveProperty('areas');
    }
    expect(areasRead).not.toHaveBeenCalled();
  });

  it('is never read for a viewer the checks refuse, or below the plan', async () => {
    m.session = { user: { id: 'stranger' } };
    expect(await loadPackStatus('f1', 'insurance', undefined, true, true)).toMatchObject({ ok: false });
    m.session = { user: { id: 'owner' } };
    plan.mockResolvedValueOnce(false);
    expect(await loadPackStatus('f1', 'insurance', undefined, true, true)).toMatchObject({ ok: false, kind: 'plan' });
    expect(areasRead).not.toHaveBeenCalled();
  });

  it('a failed read yields {} and areasUnread, logged, and the view still loads', async () => {
    areasRead.mockRejectedValue(new Error('relation "agent_register" does not exist'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const got = await loadPackStatus('f1', 'insurance', undefined, true, true);
    expect(got).toMatchObject({ ok: true, areas: {}, areasUnread: true });
    expect(error).toHaveBeenCalledWith('[pack-actions] areas not read:', 'relation "agent_register" does not exist');
    error.mockRestore();
  });
});

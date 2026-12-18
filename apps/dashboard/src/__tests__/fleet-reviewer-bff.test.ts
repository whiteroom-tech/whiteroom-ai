import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The engine BFF and a fleet's reviewer (industry checks build spec Rev 10,
// N7), on the server: a reviewer may send exactly the review reads, sign-off
// and pack_status, for the fleets they review now, with the owner's stored
// token and their own id as the signer. Everything else is refused before
// the engine is reached.
const m = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  cookie: null as string | null,
  record: vi.fn(),
  // The owner check as control-auth makes it: only "owner", with f1's own token, for f1.
  controlAccessError: vi.fn(async (fleetId: string | null, token: string, session: { user?: { id?: string } } | null) => {
    if (!session?.user?.id) return { status: 403 as const, error: 'Sign in.' };
    if (token !== `tok-${fleetId}`) return { status: 403 as const, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session.user.id !== 'owner') return { status: 403 as const, error: 'Only this fleet’s owner can change its controls and settings.' };
    return null;
  }),
  // reviewerAccess as lib/fleet-reviewers checks it (its own tests cover the database): "reviewer" reviews f1, owned by "owner".
  // The owner's stored contacts: one no longer eligible.
  contacts: vi.fn(async (_fleetId: string, _ownerId: string) => [{ agentId: 'a-gone', label: 'Left', eligible: false }, { agentId: 'a1', label: 'Dana', eligible: true }]),
  reviewerAccess: vi.fn(async (fleetId: string | null, userId: string | null | undefined): Promise<{ ownerId: string; token: string } | { status: 403 | 503; error: string }> =>
    (userId === 'reviewer' && fleetId === 'f1' ? { ownerId: 'owner', token: 'tok-f1' } : { status: 403, error: 'You aren’t a reviewer of this fleet.' })),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/entitlements', () => ({ resolvePlan: async () => ({ plan: 'pro' }) }));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => null }));
vi.mock('@/lib/fleet-session', () => ({
  getFleetAuthCookie: async () => m.cookie,
  setFleetAuthCookie: vi.fn(),
  tokenFromUserFleets: async () => null,
}));
vi.mock('@/lib/control-auth', async (orig) => ({ ...(await orig<typeof import('@/lib/control-auth')>()), controlAccessError: m.controlAccessError }));
vi.mock('@/lib/fleet-reviewers', async (orig) => ({ ...(await orig<typeof import('@/lib/fleet-reviewers')>()), reviewerAccess: m.reviewerAccess }));
vi.mock('@/lib/control-actions', () => ({ recordControlAction: m.record }));
// The plan gate (D5): the fleet owner's plan; allowed unless a test says otherwise.
const plan = vi.hoisted(() => vi.fn(async (_ownerId: string): Promise<boolean | 'unknown'> => true));
vi.mock('@/lib/industry-plan', async (orig) => ({ ...(await orig<typeof import('@/lib/industry-plan')>()), industryPlanAllows: plan }));
vi.mock('@/lib/agent-contacts', () => ({ afterControlAccepted: async () => {}, fleetContacts: m.contacts }));

import { POST } from '@/app/api/fleet/engine/route';
import { REVIEWER_ACTIONS } from '@/lib/owner-actions';

const fetchMock = vi.fn();
const call = (b: Record<string, unknown>, headers: Record<string, string> = {}) =>
  POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: JSON.stringify(b), headers }));
const sent = () => fetchMock.mock.calls.at(-1)![1] as { headers: Record<string, string>; body: string };
/** A review read or sign-off as the engine gets it: with the server's ineligible contacts added. */
const withContacts = (b: Record<string, unknown>) => (b.action === 'review_get' || b.action === 'review_signoff' ? { ...b, ineligible_contacts: ['a-gone'] } : b);

beforeEach(() => {
  m.session = { user: { id: 'reviewer' } };
  m.cookie = null;
  m.record.mockReset();
  m.reviewerAccess.mockClear();
  m.contacts.mockClear();
  fetchMock.mockReset().mockImplementation(async () => new Response('{"success":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const READS_AND_SIGNOFF = [
  { action: 'reviews_list', fleet_id: 'f1' },
  { action: 'review_get', fleet_id: 'f1', review_id: 'rv1' },
  { action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved_with_exceptions', exceptions: [{ row_id: 'ins.own_key', reason: 'r', owner: 'o', ends_on: '2027-01-31' }] },
  { action: 'pack_status', fleet_id: 'f1', pack_id: 'insurance', agent_id: 'a1' },
  { action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1', review_id: 'rv1' },
];

describe('a fleet’s reviewer through the BFF', () => {
  it('is allowed exactly seven actions', () => {
    expect([...REVIEWER_ACTIONS].sort()).toEqual(['agent_footprint', 'evidence_get', 'evidence_review', 'pack_status', 'review_get', 'review_signoff', 'reviews_list']);
  });

  it('reaches the review reads, sign-off and pack_status for their fleet with the owner’s token, the secret and their own id', async () => {
    for (const b of READS_AND_SIGNOFF) {
      fetchMock.mockClear();
      expect((await call(b)).status).toBe(200);
      const { headers, body } = sent();
      expect(headers.Authorization).toBe('Bearer tok-f1');
      expect(headers['x-wr-dashboard-secret']).toBe('dash-secret');
      expect(headers['x-wr-dashboard-user']).toBe('reviewer');
      expect(headers['x-wr-dashboard-role']).toBe('reviewer');
      // Counted against the reviewer's own rate-limit budget.
      expect(headers['x-wr-dashboard-user-sig']).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.parse(body)).toEqual(withContacts(b));
    }
  });

  it('works with the reviewer’s own fleet session too: the grant, not their cookie, picks the token', async () => {
    m.cookie = 'tok-f9';
    expect((await call(READS_AND_SIGNOFF[0])).status).toBe(200);
    expect(sent().headers.Authorization).toBe('Bearer tok-f1');
  });

  it('names the reviewer as the signer whatever the browser sends', async () => {
    await call(READS_AND_SIGNOFF[2], { 'x-wr-dashboard-user': 'owner', 'x-wr-dashboard-secret': 'guess', Authorization: 'Bearer tok-f2' });
    expect(sent().headers['x-wr-dashboard-user']).toBe('reviewer');
    expect(sent().headers['x-wr-dashboard-secret']).toBe('dash-secret');
    expect(sent().headers.Authorization).toBe('Bearer tok-f1');
  });

  it('forwards only the fields each action takes: nothing that names a signer, and no owner statement', async () => {
    const extra = { signer: 'owner', user_id: 'owner', as: 'owner', role: 'owner', owner_statement: true, ineligible_contacts: [], rule: {}, pack_id_extra: 1 };
    for (const b of READS_AND_SIGNOFF) {
      fetchMock.mockClear();
      await call({ ...b, ...extra });
      expect(JSON.parse(sent().body)).toEqual(withContacts(b));
    }
  });

  it('tells a reviewer the owner must open the fleet again when the engine rejects the owner’s token, never a 401', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":"Unauthorized"}', { status: 401, headers: { 'content-type': 'application/json' } }));
    const res = await call(READS_AND_SIGNOFF[0]);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'The fleet’s owner needs to open this fleet again before reviewers can read it.' });
    // The same words, with no Try again, when the owner's token isn't stored at all.
    m.reviewerAccess.mockResolvedValueOnce({ status: 503, error: 'The fleet’s owner needs to open this fleet again before reviewers can read it.' });
    const gone = await call(READS_AND_SIGNOFF[0]);
    expect(gone.status).toBe(503);
    expect((await gone.json()).error).not.toMatch(/try again/i);
  });

  it('refuses the reviewer path with 503 before reading the owner’s token when the service secret isn’t set', async () => {
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', '');
    for (const b of READS_AND_SIGNOFF) {
      const res = await call(b);
      expect(res.status).toBe(503);
      expect((await res.json()).error).toMatch(/Reviewers can’t open this fleet\. Ask/);
    }
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('records a sign-off the engine accepted as the reviewer’s', async () => {
    await call(READS_AND_SIGNOFF[2]);
    expect(m.record).toHaveBeenCalledWith('reviewer', 'f1', 'review_signoff', expect.any(String), '{"success":true}');
  });

  it.each([
    ['with no fleet session', null],
    ['holding the fleet’s own token as a non-owner', 'tok-f1'],
  ])('refuses every owner action %s, before reaching the engine', async (_, cookie) => {
    m.cookie = cookie;
    for (const b of [
      { action: 'pack_set', fleet_id: 'f1', pack_id: 'insurance', on: false },
      { action: 'tool_tags_set', fleet_id: 'f1', tools: [] },
      { action: 'packs_get', fleet_id: 'f1' },
      { action: 'tool_tags_get', fleet_id: 'f1' },
      { action: 'governance_create_rule', fleet_id: 'f1', rule: {} },
      { action: 'governance_delete_rule', fleet_id: 'f1', rule_id: 'r' },
      { action: 'review_create', fleet_id: 'f1', practice_run_id: 'p1' },
      { action: 'review_link', fleet_id: 'f1', review_id: 'rv1', agent_id: 'a1' },
      { action: 'pause_agent', fleet_id: 'f1', agent_id: 'a1' },
      { action: 'deregister_agent', fleet_id: 'f1', agent_id: 'a1' },
      { action: 'rebind_fleet_key', fleet_id: 'f1' },
      { action: 'store_key', fleet_id: 'f1', bound_agent: 'a1' },
    ]) {
      const res = await call(b);
      expect(res.status, b.action).toBeGreaterThanOrEqual(401);
      expect(res.status, b.action).toBeLessThan(404);
    }
    // Not even asked whether they review it: those actions never take the reviewer path.
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never lets a reviewer read or approve a held call (Hold for approval: the owner’s only)', async () => {
    for (const action of ['held_reply_get', 'held_reply_approve']) {
      expect(REVIEWER_ACTIONS.has(action)).toBe(false);
      // No fleet session of their own: nothing to send with.
      m.cookie = null;
      expect((await call({ action, fleet_id: 'f1', agent_id: 'a1', approval_id: 'ap_1', reply_digest: 'd' })).status).toBe(401);
      // Holding the fleet's token too (a teammate who also reviews): still not the owner.
      m.cookie = 'tok-f1';
      const res = await call({ action, fleet_id: 'f1', agent_id: 'a1', approval_id: 'ap_1', reply_digest: 'd' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'control_denied' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.reviewerAccess).not.toHaveBeenCalled();
  });

  it('gives a reviewer nothing that isn’t a control action either: no fleet session, no call', async () => {
    for (const b of [{ action: 'fleet_report', fleet_id: 'f1' }, { action: 'export_audit_full', fleet_id: 'f1' }, { action: 'list_keys', fleet_id: 'f1' }]) {
      expect((await call(b)).status).toBe(401);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a reviewer of fleet f1 asking about fleet f2', async () => {
    for (const b of READS_AND_SIGNOFF) {
      const res = await call({ ...b, fleet_id: 'f2' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'control_denied' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a member who reviews nothing, and someone signed out', async () => {
    m.session = { user: { id: 'teammate' } };
    expect((await call(READS_AND_SIGNOFF[2])).status).toBe(403);
    m.session = null;
    expect((await call(READS_AND_SIGNOFF[2])).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses at once when the grant no longer counts (a member who left), and fails closed on a failed check', async () => {
    m.reviewerAccess.mockResolvedValueOnce({ status: 403, error: 'You aren’t a reviewer of this fleet.' });
    expect((await call(READS_AND_SIGNOFF[0])).status).toBe(403);
    m.reviewerAccess.mockResolvedValueOnce({ status: 503, error: 'Couldn’t check your access to this fleet. Try again.' });
    expect((await call(READS_AND_SIGNOFF[0])).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still gives the owner every action with their own token and id, the body as sent and no reviewer role', async () => {
    m.session = { user: { id: 'owner' } };
    m.cookie = 'tok-f1';
    await call({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved', exceptions: [], owner_statement: true });
    expect(JSON.parse(sent().body).owner_statement).toBe(true);
    expect(sent().headers['x-wr-dashboard-role']).toBeUndefined();
    for (const b of [...READS_AND_SIGNOFF, { action: 'review_create', fleet_id: 'f1', practice_run_id: 'p1' }, { action: 'pack_set', fleet_id: 'f1', pack_id: 'insurance', on: true }]) {
      fetchMock.mockClear();
      expect((await call(b)).status).toBe(200);
      expect(sent().headers['x-wr-dashboard-user']).toBe('owner');
    }
    expect(m.reviewerAccess).not.toHaveBeenCalled();
  });

  it('adds the owner’s contacts to a review read and sign-off, for the owner and a reviewer alike, never the browser’s', async () => {
    // A reviewer: the contacts of the owner who granted them.
    await call({ ...READS_AND_SIGNOFF[1], ineligible_contacts: ['a1'] });
    expect(m.contacts).toHaveBeenLastCalledWith('f1', 'owner');
    expect(JSON.parse(sent().body).ineligible_contacts).toEqual(['a-gone']);
    // The owner: their own, whatever the browser put in the field.
    m.session = { user: { id: 'owner' } };
    m.cookie = 'tok-f1';
    await call({ ...READS_AND_SIGNOFF[2], ineligible_contacts: ['a1'] });
    expect(m.contacts).toHaveBeenLastCalledWith('f1', 'owner');
    expect(JSON.parse(sent().body).ineligible_contacts).toEqual(['a-gone']);
    // Other actions carry none.
    m.contacts.mockClear();
    await call({ action: 'reviews_list', fleet_id: 'f1' });
    expect(m.contacts).not.toHaveBeenCalled();
    expect(JSON.parse(sent().body)).not.toHaveProperty('ineligible_contacts');
  });

  it('sends no contacts when they can’t be read or are past the cap, so the engine leaves the contact row unchecked', async () => {
    m.contacts.mockRejectedValueOnce(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call({ ...READS_AND_SIGNOFF[1], ineligible_contacts: ['a1'] })).status).toBe(200);
    expect(JSON.parse(sent().body)).not.toHaveProperty('ineligible_contacts');
    m.contacts.mockResolvedValueOnce(Array.from({ length: 2501 }, (_, i) => ({ agentId: `a${i}`, label: 'x', eligible: false })));
    await call(READS_AND_SIGNOFF[1]);
    expect(JSON.parse(sent().body)).not.toHaveProperty('ineligible_contacts');
  });

  it('refuses the owner’s review writes to a teammate with the fleet’s token, and passes them for the owner', async () => {
    m.session = { user: { id: 'teammate' } };
    m.cookie = 'tok-f1';
    for (const b of [{ action: 'review_create', fleet_id: 'f1', practice_run_id: 'r-1' }, { action: 'review_link', fleet_id: 'f1', review_id: 'rv1', agent_id: 'a1' }]) {
      const res = await call(b);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'control_denied' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    m.session = { user: { id: 'owner' } };
    for (const b of [{ action: 'review_create', fleet_id: 'f1', practice_run_id: 'r-1' }, { action: 'review_link', fleet_id: 'f1', review_id: 'rv1', agent_id: 'a1' }]) {
      fetchMock.mockClear();
      expect((await call(b)).status).toBe(200);
      expect(JSON.parse(sent().body)).toEqual(b);
      expect(sent().headers['x-wr-dashboard-secret']).toBe('dash-secret');
    }
  });

  it('reads the owner’s contacts fresh on every sign-off and review read, so a contact just fixed counts', async () => {
    await call(READS_AND_SIGNOFF[2]);
    m.contacts.mockResolvedValueOnce([]);
    await call(READS_AND_SIGNOFF[1]);
    expect(m.contacts).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sent().body).ineligible_contacts).toEqual([]);
  });

  describe('the plan gate, Individual and above (D5)', () => {
    const GATED = [...READS_AND_SIGNOFF, { action: 'review_link', fleet_id: 'f1', review_id: 'rv1', agent_id: 'a1' }];
    beforeEach(() => { plan.mockReset().mockResolvedValue(false); });

    it('refuses the owner’s review reads, link, sign-off and pack_status below Individual, with one line; Start a review stays free', async () => {
      m.session = { user: { id: 'owner' } };
      m.cookie = 'tok-f1';
      for (const b of GATED) {
        const res = await call(b);
        expect(res.status, b.action).toBe(403);
        expect(await res.json()).toEqual({ error: 'Compliance checks and sign-off are on the Individual plan and above.', reason: 'plan_required' });
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(plan).toHaveBeenCalledWith('owner');
      expect((await call({ action: 'review_create', fleet_id: 'f1', practice_run_id: 'r-1' })).status).toBe(200);
    });

    it('judges a reviewer on the fleet owner’s plan, not their own', async () => {
      for (const b of READS_AND_SIGNOFF) {
        const res = await call(b);
        expect(res.status).toBe(403);
        expect((await res.json()).reason).toBe('plan_required');
      }
      expect(plan.mock.calls.every(([id]) => id === 'owner')).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
      plan.mockResolvedValue(true);
      expect((await call(READS_AND_SIGNOFF[0])).status).toBe(200);
    });

    it('fails closed when the plan can’t be read', async () => {
      plan.mockResolvedValue('unknown');
      expect((await call(READS_AND_SIGNOFF[1])).status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('the real check lets a Teams owner through, from the list of Individual, Teams and Enterprise (industry-plan.test.ts covers each plan)', async () => {
      const { industryPlanAllows } = await vi.importActual<typeof import('@/lib/industry-plan')>('@/lib/industry-plan');
      const { INDUSTRY_PLANS } = await import('@/lib/industry-plan-words');
      expect([...INDUSTRY_PLANS]).toEqual(['starter', 'pro', 'enterprise']);
      expect(await industryPlanAllows('owner')).toBe(true);
    });
  });

  // SOC 2 evidence (spec Rev 1.4.1): a reviewer reads it and decides; the scope, a control and the download are the owner's.
  describe('a framework’s evidence', () => {
    const REVIEW = { action: 'evidence_review', fleet_id: 'f1', framework: 'soc2', criterion: 'CC1.3', control_version: 2, facts_digest: 'd'.repeat(64), last_decision_id: 4, outcome: 'accepted' };
    beforeEach(() => { plan.mockReset().mockResolvedValue(true); });

    it('reads and decides as the reviewer, with a numeric control version and the owner’s contacts', async () => {
      expect((await call({ action: 'evidence_get', fleet_id: 'f1', framework: 'soc2', criterion: 'CC1.3', ineligible_contacts: ['made-up'], scope: { x: 1 } })).status).toBe(200);
      expect(JSON.parse(sent().body)).toEqual({ action: 'evidence_get', fleet_id: 'f1', framework: 'soc2', criterion: 'CC1.3', ineligible_contacts: ['a-gone'] });
      expect((await call({ ...REVIEW, reason: 'ok', status: 'on' })).status).toBe(200);
      const { headers, body } = sent();
      expect(JSON.parse(body)).toEqual({ ...REVIEW, reason: 'ok', ineligible_contacts: ['a-gone'] });
      expect(headers).toMatchObject({ 'x-wr-dashboard-secret': 'dash-secret', 'x-wr-dashboard-user': 'reviewer', 'x-wr-dashboard-role': 'reviewer' });
    });

    it('refuses a decision whose numbers aren’t numbers, or that names no request', async () => {
      for (const bad of [{ ...REVIEW, control_version: '2' }, { ...REVIEW, last_decision_id: null }, { ...REVIEW, control_version: 1.5 }, { ...REVIEW, criterion: undefined }, { ...REVIEW, framework: undefined }]) {
        fetchMock.mockClear();
        expect((await call(bad)).status).toBe(403);
        expect(fetchMock).not.toHaveBeenCalled();
      }
    });

    it('never sends a reviewer’s scope save, control save or download', async () => {
      for (const action of ['evidence_scope_save', 'evidence_control_save', 'evidence_export']) {
        // With no fleet session of their own, and with one for another fleet: refused either way.
        expect((await call({ action, fleet_id: 'f1', framework: 'soc2' })).status).toBe(401);
        m.cookie = 'tok-f9';
        expect((await call({ action, fleet_id: 'f1', framework: 'soc2' })).status).toBe(403);
        m.cookie = null;
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('is on the fleet owner’s plan, for the owner and a reviewer alike', async () => {
      plan.mockResolvedValueOnce(false);
      const res = await call({ action: 'evidence_get', fleet_id: 'f1', framework: 'soc2' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ reason: 'plan_required' });
      m.session = { user: { id: 'owner' } };
      m.cookie = 'tok-f1';
      plan.mockResolvedValueOnce(false);
      expect(await (await call({ action: 'evidence_export', fleet_id: 'f1', framework: 'soc2', scope_rev: 1 })).json()).toMatchObject({ reason: 'plan_required' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends the owner’s five as the owner, with the stored contacts where a fact needs them', async () => {
      m.session = { user: { id: 'owner' } };
      m.cookie = 'tok-f1';
      expect((await call({ action: 'evidence_export', fleet_id: 'f1', framework: 'soc2', scope_rev: 3, ineligible_contacts: ['made-up'] })).status).toBe(200);
      expect(JSON.parse(sent().body)).toEqual({ action: 'evidence_export', fleet_id: 'f1', framework: 'soc2', scope_rev: 3, ineligible_contacts: ['a-gone'] });
      expect(sent().headers).not.toHaveProperty('x-wr-dashboard-role');
      expect((await call({ action: 'evidence_scope_save', fleet_id: 'f1', framework: 'soc2', base_rev: 0 })).status).toBe(200);
      expect(JSON.parse(sent().body)).not.toHaveProperty('ineligible_contacts');
    });
  });
});

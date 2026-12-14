import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ query: vi.fn(), auth: vi.fn(), access: vi.fn() }));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/db', () => ({ db: () => ({ query: mocks.query }) }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => null }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => 'wr_tok', setFleetAuthCookie: vi.fn(), tokenFromUserFleets: async () => null }));
vi.mock('@/lib/control-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/control-auth')>()),
  controlAccessError: mocks.access,
}));

import { recordControlAction, holdsFleet } from '@/lib/control-actions';
import { POST } from '@/app/api/fleet/engine/route';
import { GET } from '@/app/api/fleet/control-actions/route';

const inserts = () => mocks.query.mock.calls.filter(([sql]) => String(sql).startsWith('INSERT INTO control_actions'));

beforeEach(() => { mocks.query.mockReset().mockResolvedValue({ rows: [] }); mocks.auth.mockReset(); mocks.access.mockReset().mockResolvedValue(null); });
afterEach(() => vi.unstubAllGlobals());

describe('recordControlAction', () => {
  it('records the person, agent and rule for a control change', async () => {
    await recordControlAction('u1', 'f1', 'pause_agent', '{"agent_id":"a1"}', '{}');
    expect(inserts()[0][1]).toEqual(['f1', 'pause_agent', 'a1', null, 'u1']);
  });

  it('records the reviewer added or removed in subject_user_id, and leaves the column out otherwise', async () => {
    await recordControlAction('owner', 'f1', 'reviewer_add', '{}', '{}', 'mate');
    expect(String(inserts()[0][0])).toContain('subject_user_id');
    expect(inserts()[0][1]).toEqual(['f1', 'reviewer_add', null, null, 'owner', 'mate']);
    await recordControlAction('owner', 'f1', 'reviewer_remove', '{}', '{}', 'mate');
    expect(inserts()[1][1]).toEqual(['f1', 'reviewer_remove', null, null, 'owner', 'mate']);
    await recordControlAction('u1', 'f1', 'pause_agent', '{"agent_id":"a1"}', '{}');
    expect(String(inserts()[2][0])).not.toContain('subject_user_id');
  });

  it('records who removed an agent', async () => {
    await recordControlAction('u1', 'f1', 'deregister_agent', '{"agent_id":"a1"}', '{"success":true}');
    expect(inserts()[0][1]).toEqual(['f1', 'deregister_agent', 'a1', null, 'u1']);
  });

  it('prunes the fleet\'s rows older than 45 days as it writes', async () => {
    await recordControlAction('u1', 'f1', 'stop_agent', '{"agent_id":"a1"}', '{}');
    const prune = mocks.query.mock.calls.find(([sql]) => String(sql).startsWith('DELETE FROM control_actions'));
    expect(prune?.[1]).toEqual(['f1', 45]);
  });

  // Nothing reads an owner goal change back, so it isn't kept (a real goal body, not an empty one).
  it('doesn\'t record an owner goal change', async () => {
    await recordControlAction('u1', 'f1', 'goal_set_owner', '{"agent_id":"a1","goal":"x"}', '{}');
    expect(inserts()).toHaveLength(0);
  });

  it('records only holds and rule changes, and swallows a failed write', async () => {
    for (const a of ['alerts_test', 'alerts_set_slack', 'resume_agent', 'goal_get', 'goal_set_owner', 'agent_new_run']) await recordControlAction('u1', 'f1', a, '{}', '{}');
    expect(inserts()).toHaveLength(0);
    mocks.query.mockRejectedValueOnce(new Error('db down'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(recordControlAction('u1', 'f1', 'stop_agent', '{"agent_id":"a1"}', '{}')).resolves.toBeUndefined();
  });

  it('holdsFleet checks both the account\'s own fleet and linked fleets', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    expect(await holdsFleet('u1', 'f1')).toBe(true);
    expect(mocks.query.mock.calls[0][1]).toEqual(['u1', 'f1']);
    expect(await holdsFleet('u1', 'f2')).toBe(false);
  });
});

describe('engine route records accepted control changes', () => {
  const engine = (status: number, reply = '{"success":true}') => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(reply, { status, headers: { 'content-type': 'application/json' } })));
  const call = (b: Record<string, unknown>) => POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: JSON.stringify(b) }));

  it('passes the reply through and records who made the change', async () => {
    engine(200, '{"rule":{"id":"r9"}}');
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    const res = await call({ action: 'governance_create_rule', fleet_id: 'f1' });
    expect(await res.json()).toEqual({ rule: { id: 'r9' } });
    expect(inserts()[0][1]).toEqual(['f1', 'governance_create_rule', null, 'r9', 'u1']);
  });

  it('removes an agent’s contact once the engine has removed the agent, and not when it refused', async () => {
    const contactDeletes = () => mocks.query.mock.calls.filter(([sql]) => String(sql).startsWith('DELETE FROM agent_contacts'));
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    engine(409, '{"error":"No such agent."}');
    await call({ action: 'deregister_agent', fleet_id: 'f1', agent_id: 'a1' });
    expect(contactDeletes()).toHaveLength(0);
    engine(200, '{"success":true}');
    await call({ action: 'deregister_agent', fleet_id: 'f1', agent_id: 'a1' });
    expect(contactDeletes().map(([, params]) => params)).toEqual([['f1', 'a1']]);
  });

  it('records nothing when the engine refuses, or for ordinary reads', async () => {
    engine(409);
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    expect((await call({ action: 'pause_agent', fleet_id: 'f1', agent_id: 'a' })).status).toBe(409);
    engine(200);
    await call({ action: 'fleet_report', fleet_id: 'f1' });
    expect(inserts()).toHaveLength(0);
  });

  it('sends the service secret with the secret reads only when the owner check passes, and refuses a non-owner the full export', async () => {
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'svc-secret');
    let f = vi.fn();
    const send = async (b: Record<string, unknown>) => {
      f = vi.fn().mockResolvedValue(new Response('{"rules":[]}', { status: 200, headers: { 'content-type': 'application/json' } }));
      vi.stubGlobal('fetch', f);
      return call(b);
    };
    const sentSecret = () => (f.mock.calls[0][1] as RequestInit & { headers: Record<string, string> }).headers['x-wr-dashboard-secret'];
    const session = { user: { id: 'u1' } };
    mocks.auth.mockResolvedValue(session);

    // The owner: both reads carry it, checked with the session the route already read.
    await send({ action: 'governance_list', fleet_id: 'f1' });
    expect(sentSecret()).toBe('svc-secret');
    expect(mocks.access).toHaveBeenCalledWith('f1', 'wr_tok', session);
    await send({ action: 'export_audit_full', fleet_id: 'f1' });
    expect(sentSecret()).toBe('svc-secret');
    // Read once per request, however many checks use it.
    expect(mocks.auth).toHaveBeenCalledTimes(2);

    // Anyone else: Keyword counts (no secret), and no full export at all.
    mocks.access.mockResolvedValue({ status: 403, error: 'Only this fleet’s owner can change its controls and settings.' });
    expect((await send({ action: 'governance_list', fleet_id: 'f1' })).status).toBe(200);
    expect(sentSecret()).toBeUndefined();
    const refused = await send({ action: 'export_audit_full', fleet_id: 'f1' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ code: 'control_denied', error: 'Only this fleet’s owner can export its full audit trail.' });
    expect(f).not.toHaveBeenCalled();

    // Other reads never carry it, nor ask.
    mocks.access.mockClear().mockResolvedValue(null);
    await send({ action: 'fleet_report', fleet_id: 'f1' });
    expect(sentSecret()).toBeUndefined();
    await send({ action: 'governance_list' });
    expect(sentSecret()).toBeUndefined();
    expect(mocks.access).not.toHaveBeenCalled();

    // The lookup fails: the list still goes, without the secret, and it's logged; the export is refused.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.access.mockResolvedValue({ status: 503, error: 'Couldn’t check your access to this fleet. Try again.' });
    await send({ action: 'governance_list', fleet_id: 'f1' });
    expect(sentSecret()).toBeUndefined();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('fleet access lookup failed'));
    expect((await send({ action: 'export_audit_full', fleet_id: 'f1' })).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
    err.mockRestore();
    vi.unstubAllEnvs();
  });

  it('says the outcome is unknown when the engine\'s reply is lost, and records nothing', async () => {
    const lost = new Response(new ReadableStream({ start(c) { c.error(new Error('connection reset')); } }), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(lost));
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    const res = await call({ action: 'stop_agent', fleet_id: 'f1', agent_id: 'a' });
    // Not success: a 2xx whose body never arrived may have been a refusal.
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'outcome_unknown' });
    expect(inserts()).toHaveLength(0);
  });

  it('passes the engine\'s Retry-After through, and adds none of its own', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"whiteroom":{"reason":"whiteroom_handoff"}}', { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '1' } })));
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    expect((await call({ action: 'fleet_report', fleet_id: 'f1' })).headers.get('Retry-After')).toBe('1');
    engine(200);
    expect((await call({ action: 'fleet_report', fleet_id: 'f1' })).headers.get('Retry-After')).toBeNull();
  });

  it('refuses a body over 64 KB without a declared length, before the engine is called', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(c) { sent++; c.enqueue(new Uint8Array(16 * 1024)); } });
    const res = await POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: endless, duplex: 'half' } as RequestInit));
    expect(res.status).toBe(413);
    expect(f).not.toHaveBeenCalled();
    // Reading stopped at the limit: the endless body wasn't buffered.
    expect(sent).toBeLessThan(10);
  });

  it('answers 400 to an upload that breaks off, and 413 to one that declares too much, before the engine is called', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    const cutOff = await POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(2)); }, pull(c) { c.error(new Error('client went away')); } }), duplex: 'half' } as RequestInit));
    expect(cutOff.status).toBe(400);
    const declared = await POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: '{}', headers: { 'content-length': String(64 * 1024 + 1) } }));
    expect(declared.status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });

  it('still answers success when finding the person fails after the change', async () => {
    engine(200);
    mocks.auth.mockRejectedValue(new Error('session store down'));
    const res = await call({ action: 'stop_agent', fleet_id: 'f1', agent_id: 'a' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });
});

describe('GET /api/fleet/control-actions', () => {
  const get = (q: string) => GET(new Request(`http://localhost/api/fleet/control-actions${q}`));

  it('needs a signed-in account and a fleet id', async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await get('?fleet_id=f1')).status).toBe(401);
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    expect((await get('')).status).toBe(400);
  });

  it('refuses an account that doesn\'t hold the fleet, and says so when the check fails', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    expect((await get('?fleet_id=f1')).status).toBe(403);
    mocks.query.mockRejectedValueOnce(new Error('db down'));
    expect((await get('?fleet_id=f1')).status).toBe(503);
  });

  it('returns names, never emails, and an empty list if the table is missing', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    mocks.query.mockResolvedValueOnce({ rows: [1] }).mockResolvedValueOnce({ rows: [{ action: 'pause_agent', agentId: 'a', ruleId: null, by: 'R Haque', at: '2026-10-02T20:00:00Z' }] });
    const res = await get('?fleet_id=f1&since=2026-10-01T00:00:00Z');
    expect((await res.json()).actions[0].by).toBe('R Haque');
    expect(String(mocks.query.mock.calls[1][0])).not.toMatch(/email/);
    mocks.query.mockResolvedValueOnce({ rows: [1] }).mockRejectedValueOnce(new Error('relation "control_actions" does not exist'));
    expect(await (await get('?fleet_id=f1')).json()).toEqual({ actions: [] });
  });
});

// Org baseline rules (spec §5.1): the engine takes org_rules_sync only with
// x-wr-org-sync, which the dashboard's server sets itself. The BFF builds its
// outgoing headers, so a browser's never reaches the engine.
describe('engine route never forwards x-wr-org-sync', () => {
  it('drops it from an owner’s control change and from a read', async () => {
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'svc-secret');
    mocks.auth.mockResolvedValue({ user: { id: 'u1' } });
    for (const body of [{ action: 'governance_update_rule', fleet_id: 'f1', rule_id: 'r1' }, { action: 'org_rules_sync', fleet_id: 'f1', gen: 1, rules: [] }, { action: 'fleet_report', fleet_id: 'f1' }]) {
      const f = vi.fn().mockResolvedValue(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
      vi.stubGlobal('fetch', f);
      await POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', headers: { 'x-wr-org-sync': 'f1' }, body: JSON.stringify(body) }));
      const sent = (f.mock.calls[0]?.[1] as RequestInit & { headers: Record<string, string> } | undefined)?.headers ?? {};
      expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain('x-wr-org-sync');
    }
    vi.unstubAllEnvs();
  });
});

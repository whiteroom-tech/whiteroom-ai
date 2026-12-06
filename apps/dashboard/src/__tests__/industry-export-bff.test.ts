import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// pack_export through the BFF (industry checks Phase 4, PR 3): the owner only
// (P4-2), on the plan (P4-1), with every register entry the dashboard holds
// for the fleet, as stored, never entries from the browser. The engine's
// refusals come back unchanged for the page to read.
const STORED = [
  { v: 1, agentId: 'a1', status: 'in_use', useCase: 'Sample use, é', area: 'claims', consumerImpact: true, financialImpact: null, decisionRole: null, riskRating: 'high', lastTested: null, evidence: [], tools: [] },
  { v: 1, agentId: 'a2', status: 'retired', useCase: '', area: null, consumerImpact: null, financialImpact: null, decisionRole: null, riskRating: null, lastTested: null, evidence: [], tools: [] },
];
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  cookie: 'tok-f1' as string | null,
  entries: vi.fn(async (_fleetId: string): Promise<{ entries: unknown[]; leftOut: string[] }> => ({ entries: [], leftOut: [] })),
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
vi.mock('@/lib/fleet-reviewers', async (orig) => ({ ...(await orig<typeof import('@/lib/fleet-reviewers')>()), reviewerAccess: m.reviewerAccess, reviewerSecretSet: () => true }));
vi.mock('@/lib/control-actions', () => ({ recordControlAction: vi.fn() }));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), afterControlAccepted: async () => {}, fleetContacts: async () => [] }));
vi.mock('@/lib/agent-register-store', () => ({ fleetRegisterEntries: m.entries, registerHashOf: vi.fn(), markRegisterNoted: vi.fn() }));
const plan = vi.hoisted(() => vi.fn(async (_ownerId: string): Promise<boolean | 'unknown'> => true));
vi.mock('@/lib/industry-plan', async (orig) => ({ ...(await orig<typeof import('@/lib/industry-plan')>()), industryPlanAllows: plan }));

import { POST } from '@/app/api/fleet/engine/route';
import { MAX_EXPORT_BODY_BYTES, namedBadEntry, PACK_EXPORT_TIMEOUT_MS, packExportBody } from '@/lib/industry-export-body';
import { DASHBOARD_ONLY_ACTIONS, REVIEWER_ACTIONS } from '@/lib/owner-actions';
import { leftOutHeader, leftOutOf } from '@/lib/industry-export';

const SIGNED = '{"export":{"fleetId":"f1"},"signature":{"kind":"industry_export","schema":1}}';
const fetchMock = vi.fn();
const call = (b: Record<string, unknown>) => POST(new Request('http://localhost/api/fleet/engine', { method: 'POST', body: JSON.stringify(b) }));
const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.cookie = 'tok-f1';
  m.entries.mockReset().mockResolvedValue({ entries: STORED, leftOut: [] });
  m.reviewerAccess.mockClear();
  plan.mockClear().mockResolvedValue(true);
  fetchMock.mockReset().mockImplementation(async () => reply(200, SIGNED));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('pack_export through the BFF', () => {
  it('is the owner’s only: dashboard-only and never a reviewer action', () => {
    expect(DASHBOARD_ONLY_ACTIONS.has('pack_export')).toBe(true);
    expect(REVIEWER_ACTIONS.has('pack_export')).toBe(false);
  });

  it('sends every stored entry as stored, never the browser’s, with the service secret, and passes the signed reply back unchanged', async () => {
    const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance', entries: [{ v: 1, agentId: 'forged' }], extra: 1 });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SIGNED);
    const sent = fetchMock.mock.calls[0][1] as { headers: Record<string, string>; body: string; signal: AbortSignal };
    expect(JSON.parse(sent.body)).toEqual({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance', entries: STORED });
    expect(sent.headers['x-wr-dashboard-secret']).toBe('dash-secret');
    expect(sent.headers['x-wr-dashboard-user']).toBe('owner');
    expect(m.entries).toHaveBeenCalledWith('f1');
  });

  it('waits 40 s for the engine on an export, and keeps 15 s for every other action', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
    expect(timeout).toHaveBeenLastCalledWith(PACK_EXPORT_TIMEOUT_MS);
    expect(PACK_EXPORT_TIMEOUT_MS).toBe(40_000);
    await call({ action: 'packs_get', fleet_id: 'f1' });
    expect(timeout).toHaveBeenLastCalledWith(15_000);
    await call({ action: 'list_keys', fleet_id: 'f1' });
    expect(timeout).toHaveBeenLastCalledWith(15_000);
    timeout.mockRestore();
  });

  it('refuses a reviewer, a teammate and another fleet before the register is read or the engine reached', async () => {
    for (const user of ['reviewer', 'teammate']) {
      m.session = { user: { id: user } };
      const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'control_denied' });
    }
    m.session = { user: { id: 'owner' } };
    expect((await call({ action: 'pack_export', fleet_id: 'f2', pack_id: 'insurance' })).status).toBe(403);
    // A reviewer isn't offered the owner's token for it: pack_export isn't a reviewer action.
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(m.entries).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a signed-out caller and one with no fleet session', async () => {
    m.cookie = null;
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).status).toBe(401);
    m.cookie = 'tok-f1';
    m.session = null;
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is on the plan: below Individual it’s refused, and a plan that can’t be read is a 503', async () => {
    plan.mockResolvedValueOnce(false);
    const below = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
    expect(below.status).toBe(403);
    expect(await below.json()).toMatchObject({ reason: 'plan_required' });
    plan.mockResolvedValueOnce('unknown');
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a bad pack id or a failed register read never reaches the engine', async () => {
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'Not A Pack!' })).status).toBe(400);
    expect((await call({ action: 'pack_export', fleet_id: 'f1' })).status).toBe(400);
    m.entries.mockRejectedValueOnce(new Error('db'));
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a register too big to send is refused as the engine would refuse it', async () => {
    const big = Array.from({ length: 30 }, (_, i) => ({ ...STORED[0], agentId: `a${i}`, useCase: 'x'.repeat(80_000) }));
    m.entries.mockResolvedValueOnce({ entries: big, leftOut: [] });
    const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ reason: 'export_too_large', detail: ['bytes'] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes the engine’s refusals through unchanged', async () => {
    const cases: Array<[number, Record<string, unknown>]> = [
      [409, { error: 'The register changed since it was last saved.', reason: 'register_changed', detail: ['a1'] }],
      [413, { error: 'An export holds at most 500 agents.', reason: 'export_too_large', detail: ['agents'] }],
      [429, { error: 'Another export is running. Try again in a minute.', reason: 'export_busy' }],
      [503, { error: 'The export took too long.', reason: 'export_timed_out' }],
    ];
    for (const [status, body] of cases) {
      fetchMock.mockImplementationOnce(async () => reply(status, body));
      const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual(body);
    }
  });
});

describe('registers the engine hasn’t recorded', () => {
  it('are named in a header beside the signed reply, which stays unchanged', async () => {
    m.entries.mockResolvedValueOnce({ entries: STORED, leftOut: ['c3', 'odd id@x'] });
    const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
    expect(await res.text()).toBe(SIGNED);
    expect(res.headers.get('x-wr-register-left-out')).toBe('2:c3,odd%20id%40x');
    expect(leftOutOf(res.headers.get('x-wr-register-left-out'))).toEqual({ count: 2, ids: ['c3', 'odd id@x'] });
  });

  it('no header when every register was sent, and never on another action', async () => {
    expect((await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).headers.get('x-wr-register-left-out')).toBeNull();
    m.entries.mockResolvedValue({ entries: STORED, leftOut: ['c3'] });
    expect((await call({ action: 'packs_get', fleet_id: 'f1' })).headers.get('x-wr-register-left-out')).toBeNull();
  });

  it('the header names at most 20, with the full count', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `a${i}`);
    expect(leftOutHeader(ids)).toBe(`25:${ids.slice(0, 20).join(',')}`);
    expect(leftOutOf(leftOutHeader(ids))).toEqual({ count: 25, ids: ids.slice(0, 20) });
    expect(leftOutOf(null)).toBeNull();
    expect(leftOutOf('0:')).toBeNull();
    expect(leftOutOf('1:a,b')).toBeNull();
    expect(leftOutOf('x')).toBeNull();
    expect(leftOutOf('1:%E0%A4%A')).toBeNull();
  });
});

describe('a refused entry', () => {
  it('is named by agent: the index the engine gives maps to the entries sent, in agent order', async () => {
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'entries[1]: v must be 1.', reason: 'bad_entry' }));
    const res = await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'entries[1]: v must be 1.', reason: 'bad_entry', detail: ['a2'] });
  });

  it('any other 400, or an index past the list, comes back as the engine sent it', async () => {
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'entries[7]: v must be 1.', reason: 'bad_entry' }));
    expect(await (await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).json()).toEqual({ error: 'entries[7]: v must be 1.', reason: 'bad_entry' });
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'pack_id isn’t a pack this engine ships.' }));
    expect(await (await call({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' })).json()).toEqual({ error: 'pack_id isn’t a pack this engine ships.' });
    expect(namedBadEntry('not json', ['a1'])).toBe('not json');
    expect(namedBadEntry('{"reason":"bad_entry","error":"entries[0]: x","detail":["kept"]}', ['a1'])).toBe('{"reason":"bad_entry","error":"entries[0]: x","detail":["kept"]}');
  });

  it('another action’s 400 is never rewritten', async () => {
    fetchMock.mockImplementationOnce(async () => reply(400, { error: 'entries[0]: x', reason: 'bad_entry' }));
    expect(await (await call({ action: 'packs_get', fleet_id: 'f1' })).json()).toEqual({ error: 'entries[0]: x', reason: 'bad_entry' });
  });
});

describe('packExportBody', () => {
  it('builds the engine’s body from the stored entries only', async () => {
    const built = await packExportBody('{"pack_id":"insurance","entries":[1]}', 'f1', async () => ({ entries: STORED, leftOut: ['b9'] }) as never);
    expect('body' in built && JSON.parse(built.body)).toEqual({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance', entries: STORED });
    expect('agentIds' in built && built.agentIds).toEqual(['a1', 'a2']);
    expect('leftOut' in built && built.leftOut).toEqual(['b9']);
    expect(await packExportBody('not json', 'f1')).toMatchObject({ status: 400 });
    expect(MAX_EXPORT_BODY_BYTES).toBe(2 * 1024 * 1024);
  });
});

// compliance_events (Rev 8, section 6): the owner's, on the plan, passed through as sent.
describe('compliance_events through the BFF', () => {
  const PAGE = '{"fleetId":"f1","events":[],"nextCursor":null,"reachedStart":true,"hasLegacyEvents":false}';
  // The cursor's microsecond time goes through as the browser sent it.
  const asked = { action: 'compliance_events', fleet_id: 'f1', cursor: { time: '2026-12-05T14:00:00.654321Z', seq: 20 } };

  it('sends the owner’s read with the service secret and passes the reply back unchanged', async () => {
    fetchMock.mockImplementation(async () => reply(200, PAGE));
    const res = await call(asked);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PAGE);
    const sent = fetchMock.mock.calls[0][1] as { headers: Record<string, string>; body: string };
    expect(JSON.parse(sent.body)).toEqual(asked);
    expect(sent.headers['x-wr-dashboard-secret']).toBe('dash-secret');
    expect(sent.headers['x-wr-dashboard-user']).toBe('owner');
  });

  it('refuses a reviewer and a teammate before the engine is reached', async () => {
    for (const user of ['reviewer', 'teammate']) {
      m.session = { user: { id: user } };
      expect((await call(asked)).status).toBe(403);
    }
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is on the plan: a Free fleet is refused with plan_required', async () => {
    plan.mockResolvedValueOnce(false);
    const below = await call(asked);
    expect(below.status).toBe(403);
    expect(await below.json()).toMatchObject({ reason: 'plan_required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

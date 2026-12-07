// /api/fleet/readiness through the real server functions: only what they
// depend on is replaced (the session, who owns or reviews the fleet, the
// plan, the database and the engine). If the route were ever pointed at a
// read without these checks, these tests fail. Made-up ids and tokens.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok-f1' as string | null,
  plan: true as boolean | 'unknown',
  summary: vi.fn(),
  areas: vi.fn(),
  contacts: vi.fn(),
  engine: vi.fn(),
  holds: vi.fn(async () => false),
  // "reviewer" reviews f1 only, owned by "owner".
  reviewerAccess: vi.fn(async (fleetId: string | null, userId: string | null | undefined): Promise<{ ownerId: string; token: string } | { status: 403 | 503; error: string }> =>
    (userId === 'reviewer' && fleetId === 'f1' ? { ownerId: 'owner', token: 'tok-owner-f1' } : { status: 403, error: 'You aren’t a reviewer of this fleet.' })),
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
vi.mock('@/lib/fleet-reviewers', () => ({
  reviewerAccess: m.reviewerAccess,
  reviewerSecretSet: () => !!process.env.WR_DASHBOARD_SERVICE_SECRET,
  NO_REVIEWER_SECRET: { status: 503, error: 'Reviewers can’t open this fleet right now. Ask the fleet’s owner.' }, ROLE_HEADER: 'x-wr-dashboard-role', REVIEWER_ROLE: 'reviewer',
  OWNER_MUST_REOPEN: 'The fleet’s owner needs to open this fleet again before reviewers can read it.',
}));
vi.mock('@/lib/control-actions', () => ({ holdsFleet: m.holds }));
vi.mock('@/lib/industry-plan', () => ({ industryPlanAllows: async () => m.plan }));
vi.mock('@/lib/agent-register-store', () => ({ readRegister: vi.fn(), writeRegister: vi.fn(), fleetRegisterSummary: m.summary, fleetRiskInputs: vi.fn(), fleetAreas: m.areas }));
vi.mock('@/lib/agent-contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/agent-contacts')>()), fleetContacts: m.contacts }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), packStatus: m.engine }));

import { GET } from '@/app/api/fleet/readiness/route';
import { sampleStatus } from '@/app/dev/industry/sample';
import { _resetIpRateLimit } from '@/lib/ip-rate-limit';

const SUMMARY = [{ agentId: 'claims-intake', riskRating: 'high', noted: true, updatedAt: '2026-12-05T10:00:00.000Z' }];
const read = async (fleet: string, which: 'access' | 'summary' | 'status') => {
  const res = await GET(new Request(`http://localhost/api/fleet/readiness?fleet_id=${fleet}&read=${which}${which === 'status' ? '&pack=insurance' : ''}`));
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  return (await res.json()) as { ok: boolean; kind?: string; reviewer?: boolean; rows?: unknown; contacts?: unknown };
};
/** All three reads refused, and neither the register nor the engine was asked for anything. */
async function refusedEverywhere(fleet: string, kind: string) {
  for (const which of ['access', 'summary', 'status'] as const) expect(await read(fleet, which)).toMatchObject({ ok: false, kind });
  expect(m.summary).not.toHaveBeenCalled();
  expect(m.engine).not.toHaveBeenCalled();
  expect(m.contacts).not.toHaveBeenCalled();
}

beforeEach(() => {
  _resetIpRateLimit();
  Object.assign(m, { session: { user: { id: 'owner' } }, token: 'tok-f1', plan: true });
  m.summary.mockReset().mockResolvedValue(SUMMARY);
  m.contacts.mockReset().mockResolvedValue([{ agentId: 'claims-intake', label: 'Sample Person', eligible: true }]);
  m.engine.mockReset().mockImplementation(async (fleetId: string) => sampleStatus({ fleetId }));
  m.holds.mockReset().mockResolvedValue(false);
  m.reviewerAccess.mockClear();
  process.env.WR_DASHBOARD_SERVICE_SECRET = 'test-secret';
});

describe('/api/fleet/readiness, with the real checks', () => {
  it('the owner on a plan that includes it: all three reads answer', async () => {
    expect(await read('f1', 'access')).toEqual({ ok: true, fleetId: 'f1' });
    expect(await read('f1', 'summary')).toEqual({ ok: true, fleetId: 'f1', rows: SUMMARY });
    expect(await read('f1', 'status')).toMatchObject({ ok: true, contacts: { 'claims-intake': { label: 'Sample Person', eligible: true } } });
    // The whole fleet with its sign-off summary, as the owner, with the owner's own token.
    expect(m.engine).toHaveBeenCalledWith('f1', 'insurance', { agentId: undefined, ineligibleContacts: [], includeSignoff: true }, 'tok-f1',
      { headers: { 'x-wr-dashboard-secret': 'test-secret', 'x-wr-dashboard-user': 'owner' } });
    // Overview never pays for, or gets, the per-agent areas (Compliance page only).
    expect(m.areas).not.toHaveBeenCalled();
    expect(await read('f1', 'status')).not.toHaveProperty('areas');
  });

  it('signed out: nothing', async () => {
    m.session = null;
    await refusedEverywhere('f1', 'hidden');
  });

  it('a teammate holding the fleet’s token, who is neither its owner nor a reviewer: nothing', async () => {
    m.session = { user: { id: 'mate' } };
    await refusedEverywhere('f1', 'hidden');
  });

  it('another fleet’s id: the owner of f1 gets nothing of f2', async () => {
    await refusedEverywhere('f2', 'hidden');
    // Nor with no fleet open at all.
    m.token = null;
    await refusedEverywhere('f2', 'hidden');
  });

  it('a reviewer: access and the register summary are refused; status is only what a reviewer is given', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    expect(await read('f1', 'access')).toMatchObject({ ok: false, kind: 'reviewer' });
    expect(await read('f1', 'summary')).toMatchObject({ ok: false, kind: 'reviewer' });
    expect(m.summary).not.toHaveBeenCalled();
    // Status: marked as a reviewer's, and asked of the engine in the reviewer role, never as the owner.
    expect(await read('f1', 'status')).toMatchObject({ ok: true, reviewer: true });
    expect(m.engine.mock.calls[0][4]).toEqual({ headers: { 'x-wr-dashboard-secret': 'test-secret', 'x-wr-dashboard-user': 'reviewer', 'x-wr-dashboard-role': 'reviewer' } });
    // A reviewer of f1 gets nothing of f2.
    m.engine.mockClear();
    expect(await read('f2', 'status')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(m.engine).not.toHaveBeenCalled();
  });

  it('a Free plan: the plan line, and nothing read', async () => {
    m.plan = false;
    await refusedEverywhere('f1', 'plan');
  });

  it('a plan that can’t be read: a failed read, never the data', async () => {
    m.plan = 'unknown';
    await refusedEverywhere('f1', 'error');
  });
});

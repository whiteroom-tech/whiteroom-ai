// /api/fleet/readiness: Overview's compliance mark reads as plain requests.
// The route decides nothing about access itself: each read is the page's own
// server function, with its owner, plan and fleet checks. Made-up ids.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), summary: vi.fn(), status: vi.fn() }));
const who = vi.hoisted(() => ({ session: { user: { id: 'u1' } } as { user: { id: string } } | null, fails: false }));
vi.mock('@/auth', () => ({ auth: async () => { if (who.fails) throw new Error('session store down'); return who.session; } }));
vi.mock('@/lib/agent-register-actions', () => ({ checkDataRiskAccess: mocks.access, loadFleetRegisterSummary: mocks.summary }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: mocks.status }));

import { GET } from '@/app/api/fleet/readiness/route';
import { READINESS_READS_PER_MINUTE as READS_PER_MINUTE } from '@/lib/home-readiness-reads';
import { _resetIpRateLimit } from '@/lib/ip-rate-limit';

const get = (q: string) => GET(new Request(`http://localhost/api/fleet/readiness${q}`));

beforeEach(() => {
  for (const f of Object.values(mocks)) f.mockReset();
  Object.assign(who, { session: { user: { id: 'u1' } }, fails: false });
  _resetIpRateLimit();
});

describe('/api/fleet/readiness', () => {
  it('access: the owner and plan check, and nothing else', async () => {
    mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
    const res = await get('?fleet_id=f1&read=access');
    expect(await res.json()).toEqual({ ok: true, fleetId: 'f1' });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.access).toHaveBeenCalledWith('f1');
    expect(mocks.summary).not.toHaveBeenCalled();
    expect(mocks.status).not.toHaveBeenCalled();
  });

  it('summary: the fleet register summary’s own answer', async () => {
    mocks.summary.mockResolvedValue({ ok: true, fleetId: 'f1', rows: [] });
    const res = await get('?fleet_id=f1&read=summary');
    expect(await res.json()).toEqual({ ok: true, fleetId: 'f1', rows: [] });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.summary).toHaveBeenCalledWith('f1');
  });

  it('status: the whole fleet’s industry status with the sign-off summary, never one agent’s', async () => {
    mocks.status.mockResolvedValue({ ok: false, kind: 'plan', error: 'x' });
    const res = await get('?fleet_id=f1&read=status&pack=insurance');
    expect(await res.json()).toEqual({ ok: false, kind: 'plan', error: 'x' });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.status).toHaveBeenCalledWith('f1', 'insurance', undefined, true);
  });

  it('passes each read’s refusal through as it is: a reviewer, a Free plan and a hidden fleet get no data', async () => {
    for (const kind of ['reviewer', 'plan', 'hidden'] as const) {
      const refusal = { ok: false, kind, error: 'x' };
      mocks.access.mockResolvedValue(refusal);
      mocks.summary.mockResolvedValue(refusal);
      expect(await (await get('?fleet_id=f1&read=access')).json()).toEqual(refusal);
      expect(await (await get('?fleet_id=f1&read=summary')).json()).toEqual(refusal);
    }
  });

  it('a read that throws is a failed read, without its cause', async () => {
    mocks.status.mockRejectedValue(new Error('connect ECONNREFUSED db.internal:5432'));
    const res = await get('?fleet_id=f1&read=status&pack=insurance');
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(body).toEqual({ ok: false, kind: 'error', error: 'Couldn’t load. Try again.' });
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
  });

  it('refuses a request without a fleet, a pack for status, or a read it knows', async () => {
    for (const q of ['?read=access', '?fleet_id=f1&read=status', '?fleet_id=f1&read=footprint', '?fleet_id=f1']) {
      const res = await get(q);
      expect(res.status).toBe(400);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.status).not.toHaveBeenCalled();
  });

  describe('the per-account limit', () => {
    const access = () => get('?fleet_id=f1&read=access');
    const as = (id: string | null) => { who.session = id ? { user: { id } } : null; };
    // Mid-minute, so the count never straddles the limiter's window.
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-07T12:00:10Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it('a request that names no real read is refused and not counted', async () => {
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      for (let i = 0; i < READS_PER_MINUTE + 5; i++) {
        expect((await get('?fleet_id=f1&read=nothing')).status).toBe(400);
        expect((await get('?fleet_id=f1&read=status')).status).toBe(400);
      }
      expect((await access()).status).toBe(200);
    });

    it('answers every read up to the limit, then refuses with 429 and when to try again, without running the read', async () => {
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      for (let i = 0; i < READS_PER_MINUTE; i++) expect((await access()).status).toBe(200);
      expect(mocks.access).toHaveBeenCalledTimes(READS_PER_MINUTE);
      const res = await access();
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      // A failed read's shape, which Overview's reads take as an answer.
      expect(await res.json()).toEqual({ ok: false, kind: 'error', error: 'Too many requests. Wait a minute and try again.' });
      expect(mocks.access).toHaveBeenCalledTimes(READS_PER_MINUTE);
      // Every kind of read counts against the same account.
      expect((await get('?fleet_id=f1&read=summary')).status).toBe(429);
      expect((await get('?fleet_id=f2&read=status&pack=insurance')).status).toBe(429);
      expect(mocks.summary).not.toHaveBeenCalled();
      expect(mocks.status).not.toHaveBeenCalled();
    });

    it('counts each account on its own: one at its limit doesn’t slow another', async () => {
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      for (let i = 0; i < READS_PER_MINUTE; i++) await access();
      expect((await access()).status).toBe(429);
      as('u2');
      expect((await access()).status).toBe(200);
      as('u1');
      expect((await access()).status).toBe(429);
    });

    it('takes the account from the session, never the request', async () => {
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      for (let i = 0; i < READS_PER_MINUTE; i++) await access();
      const res = await GET(new Request('http://localhost/api/fleet/readiness?fleet_id=f1&read=access&user_id=u2&userId=u2', { headers: { 'x-wr-dashboard-user': 'u2', 'x-user-id': 'u2' } }));
      expect(res.status).toBe(429);
    });

    it('doesn’t count a request with no account, or one whose session can’t be read: the read refuses it itself', async () => {
      const hidden = { ok: false, kind: 'hidden', error: 'Sign in with your WhiteRoom account to see the register.' };
      mocks.access.mockResolvedValue(hidden);
      as(null);
      for (let i = 0; i < READS_PER_MINUTE + 5; i++) expect(await (await access()).json()).toEqual(hidden);
      who.fails = true;
      expect(await (await access()).json()).toEqual(hidden);
      // None of those were counted against anyone.
      who.fails = false;
      as('u1');
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      expect((await access()).status).toBe(200);
    });

    it('doesn’t count a request refused for its shape', async () => {
      mocks.access.mockResolvedValue({ ok: true, fleetId: 'f1' });
      for (let i = 0; i < READS_PER_MINUTE + 5; i++) expect((await get('?read=access')).status).toBe(400);
      expect((await access()).status).toBe(200);
    });
  });

  it('an account\u2019s count survives a flood of addresses: the two are counted apart', async () => {
    const { takeIpRequest, takeAccountRequest, MAX_TRACKED } = await import('@/lib/ip-rate-limit');
    expect(takeAccountRequest('readiness:u1', 1)).toEqual({ ok: true });
    for (let i = 0; i <= MAX_TRACKED; i++) takeIpRequest(`10.0.${i >> 8}.${i & 255}`, 1000);
    expect(takeAccountRequest('readiness:u1', 1).ok).toBe(false);
  });
});

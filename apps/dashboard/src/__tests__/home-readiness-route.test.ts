// /api/fleet/readiness: Overview's compliance mark reads as plain requests.
// The route decides nothing about access itself: each read is the page's own
// server function, with its owner, plan and fleet checks. Made-up ids.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), summary: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ checkDataRiskAccess: mocks.access, loadFleetRegisterSummary: mocks.summary }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: mocks.status }));

import { GET } from '@/app/api/fleet/readiness/route';

const get = (q: string) => GET(new Request(`http://localhost/api/fleet/readiness${q}`));

beforeEach(() => { for (const f of Object.values(mocks)) f.mockReset(); });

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
});

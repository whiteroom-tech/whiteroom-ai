import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), cookie: vi.fn(), host: null as string | null,
  trial: vi.fn(), sub: vi.fn(), query: vi.fn(), trialState: null as string | null, invited: false,
  leads: false,
}));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/entitlements', () => ({ getTrial: mocks.trial, getSubscriptionRow: mocks.sub }));
vi.mock('@/lib/db', () => ({ db: () => ({ query: mocks.query }) }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: mocks.cookie }));
vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'x-forwarded-host' ? mocks.host : null) }),
}));
// redirect() throws in Next; mirror that so the page stops at the first call.
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

import Root from '@/app/page';

describe('root redirect', () => {
  beforeEach(() => {
    mocks.auth.mockReset();
    mocks.cookie.mockReset();
    mocks.host = null;
    vi.unstubAllEnvs();
    mocks.trialState = null;
    mocks.invited = false;
    mocks.leads = false;
    // A Free account's free period hasn't started: no end in the future.
    mocks.trial.mockReset().mockImplementation(async () => ({ state: mocks.trialState, endsAt: '2026-01-01T00:00:00Z' }));
    mocks.sub.mockReset().mockResolvedValue(null);
    mocks.query.mockReset().mockImplementation(async (sql: string) => {
      const orgRead = sql.includes('organization_members m');
      return { rows: (orgRead ? mocks.leads : mocks.invited) ? [{ x: 1 }] : [] };
    });
  });

  it('sends the enterprise console to the organization, not the fleet app', async () => {
    vi.stubEnv('CONSOLE_HOST', 'console.whiteroom.tech');
    mocks.host = 'console.whiteroom.tech';
    await expect(Root()).rejects.toThrow('redirect:/organization');
  });

  it('sends a signed-out visitor to sign-in', async () => {
    mocks.auth.mockResolvedValue(null);
    await expect(Root()).rejects.toThrow('redirect:/sign-in');
  });

  it('sends a returning user with a fleet session to Home', async () => {
    mocks.auth.mockResolvedValue({ user: { email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue('tok');
    await expect(Root()).rejects.toThrow('redirect:/home');
  });

  it('sends a signed-in user without a fleet session to Fleet key', async () => {
    mocks.auth.mockResolvedValue({ user: { email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue(null);
    await expect(Root()).rejects.toThrow('redirect:/fleet-key');
  });

  describe('a Free account', () => {
    const signedIn = () => {
      mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });
      mocks.trialState = 'not_started';
    };

    it('lands on Sandbox, fleet session or not', async () => {
      signedIn();
      mocks.cookie.mockResolvedValue('tok');
      await expect(Root()).rejects.toThrow('redirect:/sandbox');
    });

    it('with a pending organization invite lands on /organization', async () => {
      signedIn();
      mocks.invited = true;
      await expect(Root()).rejects.toThrow('redirect:/organization');
    });

    it('lands on Sandbox whatever FREE_PLAN says', async () => {
      for (const mode of ['off', 'invite', 'public']) {
        vi.stubEnv('FREE_PLAN', mode);
        signedIn();
        await expect(Root()).rejects.toThrow('redirect:/sandbox');
      }
    });
  });

  it('keeps today\'s landing for every account whose free period has started, with one light read', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue(null);
    for (const state of [null, 'active', 'ended']) {
      mocks.trialState = state;
      await expect(Root()).rejects.toThrow('redirect:/fleet-key');
    }
    expect(mocks.trial).toHaveBeenCalledTimes(3);
    expect(mocks.sub).not.toHaveBeenCalled();
    // Only the organization-role read; no invitation read.
    expect(mocks.query).toHaveBeenCalledTimes(3);
    for (const [sql] of mocks.query.mock.calls) expect(sql).toContain('organization_members m');
  });

  it('keeps today\'s landing for a not-started account that is paid or comped', async () => {
    mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue('tok');
    mocks.trialState = 'not_started';
    for (const row of [{ plan: 'pro', status: 'active' }, { plan: 'starter', status: 'trialing' }, { plan: 'none', status: 'canceled', planOverride: 'enterprise' }]) {
      mocks.sub.mockResolvedValue(row);
      await expect(Root()).rejects.toThrow('redirect:/home');
    }
  });

  it('keeps today\'s landing when the free period can\'t be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue('tok');
    mocks.trial.mockRejectedValue(new Error('down'));
    await expect(Root()).rejects.toThrow('redirect:/home');
  });

  it('keeps today\'s landing when the subscription can\'t be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });
    mocks.cookie.mockResolvedValue('tok');
    mocks.trialState = 'not_started';
    mocks.sub.mockRejectedValue(new Error('down'));
    await expect(Root()).rejects.toThrow('redirect:/home');
  });

  describe('someone who runs an organization', () => {
    const signedIn = () => mocks.auth.mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } });

    it('lands on /organization, fleet session or not', async () => {
      signedIn();
      mocks.leads = true;
      for (const tok of ['tok', null]) {
        mocks.cookie.mockResolvedValue(tok);
        await expect(Root()).rejects.toThrow('redirect:/organization');
      }
    });

    it('lands on /organization even on the Free plan', async () => {
      signedIn();
      mocks.leads = true;
      mocks.trialState = 'not_started';
      await expect(Root()).rejects.toThrow('redirect:/organization');
    });

    it('asks for active owners and admins, and managers only with departments on', async () => {
      signedIn();
      mocks.cookie.mockResolvedValue('tok');
      await expect(Root()).rejects.toThrow('redirect:/home');
      const [sql, params] = mocks.query.mock.calls[0];
      expect(sql).toContain("status = 'active'");
      expect(sql).toContain("role IN ('owner', 'admin')");
      expect(params).toEqual(['u1', false]);
      vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
      mocks.query.mockClear();
      await expect(Root()).rejects.toThrow('redirect:/home');
      expect(mocks.query.mock.calls[0][1]).toEqual(['u1', true]);
    });

    it('keeps today\'s landing when the role can\'t be read', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      signedIn();
      mocks.cookie.mockResolvedValue('tok');
      mocks.query.mockRejectedValueOnce(new Error('down'));
      await expect(Root()).rejects.toThrow('redirect:/home');
    });
  });
});

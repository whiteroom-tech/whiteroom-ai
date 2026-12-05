// Who signed a review (industry checks Rev 10): names only for the fleet's
// owner or one of its reviewers, and only of people who could have signed.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ session: null as { user: { id: string } } | null, cookie: null as string | null, access: vi.fn(), reviewer: vi.fn(), query: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.cookie }));
vi.mock('@/lib/control-auth', () => ({ controlAccessError: (...a: unknown[]) => m.access(...a) }));
vi.mock('@/lib/fleet-reviewers', () => ({ reviewerAccess: (...a: unknown[]) => m.reviewer(...a) }));
vi.mock('@/lib/db', () => ({ db: () => ({ query: m.query }) }));
const plan = vi.hoisted(() => vi.fn(async (_ownerId: string): Promise<boolean | 'unknown'> => true));
vi.mock('@/lib/industry-plan', () => ({ industryPlanAllows: plan }));

const { reviewSignerNames } = await import('@/lib/review-actions');

beforeEach(() => {
  m.session = { user: { id: 'owner' } };
  m.cookie = 'tok-f1';
  m.access.mockReset().mockResolvedValue(null);
  m.reviewer.mockReset().mockResolvedValue({ status: 403, error: 'no' });
  m.query.mockReset().mockResolvedValue({ rows: [{ id: 'owner', label: 'Dana', former: false }, { id: 'rev', label: 'Marcus', former: false }] });
  plan.mockReset().mockResolvedValue(true);
});

describe('reviewSignerNames', () => {
  it('names the owner (as You) and reviewers for the owner, asking only for those who could have signed', async () => {
    expect(await reviewSignerNames('f1', ['owner', 'rev', 'rev'])).toEqual({ owner: 'You', rev: 'Marcus' });
    const [sql, params] = m.query.mock.calls[0];
    expect(sql).toMatch(/fleet_reviewers r WHERE r\.fleet_id = \$1/);
    expect(params).toEqual(['f1', ['owner', 'rev'], 'owner', true]);
    expect(sql).toMatch(/CASE WHEN \$4 THEN u\.email END/);
  });

  it('a reviewer gets names, read against the owner who granted them', async () => {
    m.session = { user: { id: 'rev' } };
    m.access.mockResolvedValue({ status: 403, error: 'not the owner' });
    m.reviewer.mockResolvedValue({ ownerId: 'owner', token: 'tok-f1' });
    expect(await reviewSignerNames('f1', ['owner', 'rev'])).toEqual({ owner: 'Dana', rev: 'You' });
    expect(m.query.mock.calls[0][1][2]).toBe('owner');
    // A reviewer never gets an email for someone with no name.
    expect(m.query.mock.calls[0][1][3]).toBe(false);
  });

  it('anyone else, or someone signed out, gets nothing and no query runs', async () => {
    m.access.mockResolvedValue({ status: 403, error: 'not the owner' });
    expect(await reviewSignerNames('f1', ['owner'])).toEqual({});
    m.session = null;
    expect(await reviewSignerNames('f1', ['owner'])).toEqual({});
    expect(m.query).not.toHaveBeenCalled();
  });

  it('a failed read names nobody', async () => {
    m.query.mockRejectedValue(new Error('db down'));
    expect(await reviewSignerNames('f1', ['owner'])).toEqual({});
  });

  it('calls a reviewer whose grant was removed “A former reviewer”', async () => {
    m.query.mockResolvedValue({ rows: [{ id: 'old', label: 'Pat', former: true }] });
    expect(await reviewSignerNames('f1', ['old'])).toEqual({ old: 'A former reviewer' });
    expect(m.query.mock.calls[0][0]).toMatch(/revoked_at IS NULL/);
  });

  it('names nobody below Individual, on the fleet owner’s plan', async () => {
    plan.mockResolvedValue(false);
    expect(await reviewSignerNames('f1', ['owner'])).toEqual({});
    expect(plan).toHaveBeenCalledWith('owner');
    plan.mockResolvedValue('unknown');
    expect(await reviewSignerNames('f1', ['owner'])).toEqual({});
    expect(m.query).not.toHaveBeenCalled();
  });
});

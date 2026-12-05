import { beforeEach, describe, expect, it, vi } from 'vitest';

// Settings › Reviewers (Rev 10, N7): only the fleet's owner grants or removes
// a reviewer, checked on the server on every call; a reviewer is a member of
// the owner's organization; each change is kept in the control-actions log.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok' as string | null,
  denied: null as { status: number; error: string } | null,
  allowed: true,
  grant: vi.fn(),
  remove: vi.fn(),
  record: vi.fn(),
  reviewed: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
vi.mock('@/lib/control-auth', () => ({ controlAccessError: async () => m.denied }));
vi.mock('@/lib/control-actions', () => ({ recordControlAction: m.record }));
vi.mock('@/lib/agent-contacts', () => ({
  isContactAllowed: async () => m.allowed,
  contactCandidates: async () => [{ userId: 'owner', email: null, name: null }, { userId: 'mate', email: null, name: 'Mate' }, { userId: 'other', email: null, name: null }],
}));
vi.mock('@/lib/fleet-reviewers', () => ({
  grantReviewer: m.grant,
  removeReviewer: m.remove,
  listReviewers: async () => [{ userId: 'mate', email: null, name: 'Mate', grantedAt: '2026-12-01T00:00:00.000Z', eligible: true }],
  reviewedFleets: m.reviewed,
}));

import { addReviewer, dropReviewer, fleetsIReview, reviewersView } from '@/lib/reviewer-actions';

beforeEach(() => {
  Object.assign(m, { session: { user: { id: 'owner' } }, token: 'tok', denied: null, allowed: true });
  m.grant.mockReset().mockResolvedValue(true);
  m.remove.mockReset().mockResolvedValue(true);
  m.record.mockReset();
  m.reviewed.mockReset().mockResolvedValue({ fleets: [{ fleetId: 'f1', owner: 'Owner', ownerMustReopen: false }], listed: 1, total: 1 });
});

describe('reviewer actions', () => {
  it('let the owner grant and remove, recording each in the control-actions log', async () => {
    expect(await addReviewer('f1', 'mate')).toEqual({ ok: true });
    expect(m.grant).toHaveBeenCalledWith('f1', 'mate', 'owner');
    // The reviewer's id is kept on the row (subject_user_id).
    expect(m.record).toHaveBeenLastCalledWith('owner', 'f1', 'reviewer_add', '{}', '{}', 'mate');
    expect(await dropReviewer('f1', 'mate')).toEqual({ ok: true });
    // Revoked by the owner, the row kept.
    expect(m.remove).toHaveBeenCalledWith('f1', 'mate', 'owner');
    expect(m.record).toHaveBeenLastCalledWith('owner', 'f1', 'reviewer_remove', '{}', '{}', 'mate');
  });

  it('record nothing when nothing changed', async () => {
    m.grant.mockResolvedValue(false);
    m.remove.mockResolvedValue(false);
    await addReviewer('f1', 'mate');
    await dropReviewer('f1', 'mate');
    expect(m.record).not.toHaveBeenCalled();
  });

  it('refuse anyone but the owner (a reviewer included), signed out, or with no fleet session', async () => {
    m.denied = { status: 403, error: 'Only this fleet’s owner can change its controls and settings.' };
    m.session = { user: { id: 'mate' } };
    expect(await addReviewer('f1', 'other')).toEqual({ ok: false, error: 'Only this fleet’s owner can change its controls and settings.' });
    expect(await dropReviewer('f1', 'mate')).toMatchObject({ ok: false });
    expect(await reviewersView('f1')).toMatchObject({ ok: false, kind: 'denied' });
    m.denied = { status: 503, error: 'Couldn’t check your access to this fleet. Try again.' };
    expect(await reviewersView('f1')).toMatchObject({ ok: false, kind: 'failed' });
    m.denied = null;
    m.session = null;
    expect((await addReviewer('f1', 'mate')).ok).toBe(false);
    m.session = { user: { id: 'owner' } };
    m.token = null;
    expect((await dropReviewer('f1', 'mate')).ok).toBe(false);
    expect(m.grant).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
    expect(m.record).not.toHaveBeenCalled();
  });

  it('refuse someone outside the owner’s organization, the owner themselves, and no one', async () => {
    m.allowed = false;
    expect(await addReviewer('f1', 'stranger')).toEqual({ ok: false, error: 'A reviewer must be a member of your organization.' });
    m.allowed = true;
    expect((await addReviewer('f1', 'owner')).ok).toBe(false);
    expect((await addReviewer('f1', '')).ok).toBe(false);
    expect(m.grant).not.toHaveBeenCalled();
  });

  it('show the owner the reviewers, and offer only members who aren’t one yet', async () => {
    expect(await reviewersView('f1')).toMatchObject({ ok: true, reviewers: [{ userId: 'mate' }], candidates: [{ userId: 'other' }] });
  });

  it('list the fleets the signed-in account reviews, and none when signed out', async () => {
    m.session = { user: { id: 'mate' } };
    expect(await fleetsIReview()).toEqual({ ok: true, fleets: [{ fleetId: 'f1', owner: 'Owner', ownerMustReopen: false }], listed: 1, total: 1 });
    expect(m.reviewed).toHaveBeenCalledWith('mate');
    m.reviewed.mockRejectedValueOnce(new Error('down'));
    expect(await fleetsIReview()).toEqual({ ok: false, error: 'Couldn’t load the fleets you review.' });
    m.session = null;
    expect(await fleetsIReview()).toEqual({ ok: true, fleets: [], listed: 0, total: 0 });
  });
});

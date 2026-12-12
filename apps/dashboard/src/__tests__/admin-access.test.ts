import { beforeEach, describe, expect, it, vi } from 'vitest';

// Deactivate, reactivate and delete from the admin site. Session and database
// are mocked; account-closing's helpers are mocked so these tests pin what
// the admin actions decide, not how a closing window is written.

const session = vi.hoisted(() => ({ current: null as { user?: { id: string } } | null }));
const query = vi.hoisted(() => vi.fn());
const closing = vi.hoisted(() => ({
  findDeletionBlocker: vi.fn(),
  deleteAccountRows: vi.fn(async () => {}),
  getClosing: vi.fn(async (): Promise<{ reason: string; closesAt: string } | null> => null),
  startClosing: vi.fn(),
  endedToDeletion: vi.fn(),
  lapseToDeletion: vi.fn(),
  sendClosingEmail: vi.fn(async () => {}),
}));
const sync = vi.hoisted(() => ({ syncEntitlementsToEngine: vi.fn(async () => {}), enqueueEntitlementSync: vi.fn(async () => {}) }));

vi.mock('@/auth', () => ({ auth: async () => session.current, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('@/lib/db', () => ({ db: () => ({ query, connect: async () => ({ query, release: vi.fn() }) }) }));
vi.mock('@/lib/entitlements', () => ({ ...sync, fleetCountSql: () => '0' }));
vi.mock('@/lib/account-closing', () => ({ ...closing, BILLABLE_STRIPE_STATUSES: ['active'] }));

const { deactivateUser, reactivateUser, deleteUser } = await import('@/lib/admin-actions');

const ADMIN = { id: 'u-admin', email: 'ops@whiteroom.tech', role: 'admin' };
const TARGET = 'u-target';
const EMAIL = 'target@example.com';

function results(...rows: Array<Array<Record<string, unknown>>>) {
  query.mockReset();
  for (const r of rows) query.mockResolvedValueOnce({ rows: r, rowCount: r.length });
  query.mockResolvedValue({ rows: [], rowCount: 0 });
}
const statements = () => query.mock.calls.map((c) => String(c[0]));
const audit = () => query.mock.calls.find((c) => String(c[0]).includes('admin_audit_log')) as [string, unknown[]] | undefined;

beforeEach(() => {
  session.current = { user: { id: ADMIN.id } };
  query.mockReset();
  Object.values(closing).forEach((f) => f.mockClear());
  closing.findDeletionBlocker.mockResolvedValue(null);
  closing.getClosing.mockResolvedValue(null);
});

describe('deactivateUser', () => {
  it('refuses a non-admin', async () => {
    session.current = { user: { id: 'u-plain' } };
    results([{ id: 'u-plain', email: 'x@example.com', role: 'user' }]);
    expect(await deactivateUser(TARGET)).toEqual({ ok: false, error: 'Not allowed.' });
  });

  it('refuses the admin\'s own account', async () => {
    results([ADMIN]);
    expect((await deactivateUser(ADMIN.id)).ok).toBe(false);
  });

  it('is refused while a deletion is running, which they could no longer cancel', async () => {
    closing.getClosing.mockResolvedValue({ reason: 'deleted', closesAt: new Date(Date.now() + 86_400_000).toISOString() });
    results([ADMIN]);
    expect((await deactivateUser(TARGET)).ok).toBe(false);
    expect(statements().some((s) => s.startsWith('UPDATE users'))).toBe(false);
  });

  it('allows it during a lapse, or after a deletion window has ended', async () => {
    closing.getClosing.mockResolvedValue({ reason: 'lapsed', closesAt: new Date(Date.now() + 86_400_000).toISOString() });
    results([ADMIN], [], [{ email: EMAIL }]);
    expect(await deactivateUser(TARGET)).toEqual({ ok: true });
  });

  it('says whether the account is already deactivated or missing', async () => {
    // requireAdmin, BEGIN, UPDATE matches nothing, ROLLBACK, existence check
    results([ADMIN], [], [], [], [{ '?column?': 1 }]);
    expect(await deactivateUser(TARGET)).toEqual({ ok: false, error: 'Already deactivated.' });
    results([ADMIN], [], [], [], []);
    expect(await deactivateUser(TARGET)).toEqual({ ok: false, error: 'No such user.' });
  });

  it('locks sign-in, ends sessions and logs it', async () => {
    // requireAdmin, BEGIN, UPDATE … RETURNING
    results([ADMIN], [], [{ email: EMAIL }]);
    expect(await deactivateUser(TARGET)).toEqual({ ok: true });
    const update = statements().find((s) => s.startsWith('UPDATE users'));
    expect(update).toContain('deactivated_at = now()');
    expect(update).toContain('sessions_valid_after = now()');
    expect(audit()?.[1][2]).toBe('user.deactivate');
  });
});

describe('a deactivated admin', () => {
  it('is refused every admin action at once, reactivating themselves included', async () => {
    results([{ ...ADMIN, deactivated_at: new Date() }]);
    expect(await reactivateUser(ADMIN.id)).toEqual({ ok: false, error: 'Not allowed.' });
    results([{ ...ADMIN, deactivated_at: new Date() }]);
    expect(await deactivateUser(TARGET)).toEqual({ ok: false, error: 'Not allowed.' });
  });
});

describe('reactivateUser', () => {
  it('clears the lock and logs it', async () => {
    results([ADMIN], [], [{ email: EMAIL }]);
    expect(await reactivateUser(TARGET)).toEqual({ ok: true });
    expect(statements().find((s) => s.startsWith('UPDATE users'))).toContain('deactivated_at = NULL');
    expect(audit()?.[1][2]).toBe('user.reactivate');
  });

  it('says so when the account is not deactivated', async () => {
    results([ADMIN], [], []);
    expect(await reactivateUser(TARGET)).toEqual({ ok: false, error: 'This account is not deactivated.' });
  });
});

describe('deleteUser', () => {
  it('refuses a non-admin', async () => {
    session.current = { user: { id: 'u-plain' } };
    results([{ id: 'u-plain', email: 'x@example.com', role: 'user' }]);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: false, error: 'Not allowed.' });
    expect(closing.deleteAccountRows).not.toHaveBeenCalled();
  });

  it('refuses the admin\'s own account', async () => {
    results([ADMIN]);
    expect((await deleteUser(ADMIN.id, ADMIN.email)).ok).toBe(false);
  });

  it('needs the email typed exactly', async () => {
    // requireAdmin, BEGIN, SELECT user
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 0 }]);
    expect((await deleteUser(TARGET, 'someone@else.test')).ok).toBe(false);
    expect(closing.deleteAccountRows).not.toHaveBeenCalled();
  });

  it('removes an account with no fleets and no billing at once, logged first', async () => {
    // requireAdmin, BEGIN, SELECT user, SELECT billing
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 0 }], []);
    expect(await deleteUser(TARGET, ' Target@Example.com ')).toEqual({ ok: true, mode: 'removed' });
    expect(closing.deleteAccountRows).toHaveBeenCalledWith(expect.anything(), TARGET);
    expect(closing.startClosing).not.toHaveBeenCalled();
    expect(JSON.parse(audit()![1][5] as string)).toEqual({ mode: 'removed' });
  });

  it('starts the 14-day deletion for an account with fleets, and emails the owner', async () => {
    const window = { reason: 'deleted', closesAt: '2026-12-25T00:00:00.000Z', deleteAfter: '2026-12-25T00:00:00.000Z' };
    closing.startClosing.mockResolvedValue(window);
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 2 }], []);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'scheduled' });
    expect(closing.deleteAccountRows).not.toHaveBeenCalled();
    expect(closing.startClosing).toHaveBeenCalledWith(expect.anything(), TARGET, 'deleted');
    expect(sync.enqueueEntitlementSync).toHaveBeenCalled();
    expect(closing.sendClosingEmail).toHaveBeenCalledWith(TARGET, window);
  });

  it('schedules rather than removes when a subscription could still bill', async () => {
    closing.startClosing.mockResolvedValue({ reason: 'deleted', closesAt: '2026-12-25T00:00:00.000Z' });
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 0 }], [{ '?column?': 1 }]);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'scheduled' });
    expect(closing.deleteAccountRows).not.toHaveBeenCalled();
  });

  it('is refused while a blocker stands, in staff wording', async () => {
    closing.findDeletionBlocker.mockResolvedValue({
      kind: 'organization',
      message: 'x',
      reason: "you're the only owner of Acme (make someone else an owner)",
      orgName: 'Acme',
    });
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 0 }]);
    const res = await deleteUser(TARGET, EMAIL);
    expect(res).toEqual({ ok: false, error: 'This user is the only owner of Acme, which has other members. Make someone else an owner first.' });
    expect(closing.deleteAccountRows).not.toHaveBeenCalled();
  });

  it('refuses the 14-day deletion for a deactivated user, who could not cancel it', async () => {
    results([ADMIN], [], [{ email: EMAIL, deactivated_at: new Date(), fleet_count: 1 }], []);
    const res = await deleteUser(TARGET, EMAIL);
    expect(res.ok).toBe(false);
    expect(closing.startClosing).not.toHaveBeenCalled();
    expect(closing.sendClosingEmail).not.toHaveBeenCalled();
  });

  it('still removes a deactivated user with no fleets at once', async () => {
    results([ADMIN], [], [{ email: EMAIL, deactivated_at: new Date(), fleet_count: 0 }], []);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'removed' });
  });

  it('changes nothing while a deletion window is already running', async () => {
    closing.getClosing.mockResolvedValue({ reason: 'deleted', closesAt: new Date(Date.now() + 86_400_000).toISOString() });
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 1 }], []);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'already_scheduled' });
    expect(closing.startClosing).not.toHaveBeenCalled();
    expect(closing.sendClosingEmail).not.toHaveBeenCalled();
    expect(audit()).toBeUndefined();
  });

  it('turns a running lapse into a deletion', async () => {
    const window = { reason: 'deleted', closesAt: new Date(Date.now() + 86_400_000).toISOString(), deleteAfter: '2026-12-30T00:00:00.000Z' };
    closing.getClosing.mockResolvedValue({ reason: 'lapsed', closesAt: window.closesAt });
    closing.lapseToDeletion.mockResolvedValue(window);
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 1 }], []);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'scheduled' });
    expect(closing.lapseToDeletion).toHaveBeenCalledWith(expect.anything(), TARGET);
    expect(closing.sendClosingEmail).toHaveBeenCalledWith(TARGET, window);
  });

  it('schedules removal of an account whose fleet has already closed', async () => {
    const window = { reason: 'deleted', closesAt: new Date(Date.now() - 86_400_000).toISOString(), deleteAfter: '2026-12-30T00:00:00.000Z' };
    closing.getClosing.mockResolvedValue({ reason: 'lapsed', closesAt: window.closesAt });
    closing.endedToDeletion.mockResolvedValue(window);
    results([ADMIN], [], [{ email: EMAIL, fleet_count: 1 }], []);
    expect(await deleteUser(TARGET, EMAIL)).toEqual({ ok: true, mode: 'scheduled' });
    expect(closing.endedToDeletion).toHaveBeenCalledWith(expect.anything(), TARGET);
  });

  it('confirms with the user id when the account has no email', async () => {
    results([ADMIN], [], [{ email: null, fleet_count: 0 }], []);
    expect(await deleteUser(TARGET, TARGET)).toEqual({ ok: true, mode: 'removed' });
  });
});

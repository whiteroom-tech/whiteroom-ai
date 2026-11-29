import { describe, it, expect, beforeEach, vi } from 'vitest';

// Regression cover for a shape only production had: one user holding several
// `accounts` rows for the SAME provider. Two sources produce it — migration
// 001's backfill row for pre-adapter users, and a user genuinely linking two
// different Google accounts. Both exist in the live database.

const session = vi.hoisted(() => ({ current: null as { user?: { id: string } } | null }));
const query = vi.hoisted(() => vi.fn());

vi.mock('@/auth', () => ({
  auth: async () => session.current,
  signIn: vi.fn(),
  signOut: vi.fn(),
  handlers: {},
}));
vi.mock('@/lib/db', () => ({ db: () => ({ query, connect: async () => ({ query, release: () => {} }) }) }));
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async () => {}), EMAIL_FROM: 'x' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'app.whiteroom.tech' }) }));

const { deleteAccount, getAccountOverview, requestEmailChange, unlinkProvider } = await import('@/lib/account');
const { sendEmail } = await import('@/lib/email');
const { EMAIL_CHANGES_PER_WINDOW, resetEmailChangeLimit } = await import('@/lib/email-change-limit');

const USER = { id: 'u1', email: 'nyan@whiteroom.tech', name: 'N', image: null, timezone: null, emailVerified: new Date() };

/** Two Google rows plus the implicit email method. */
function twoGoogleAccounts() {
  query.mockReset();
  query.mockResolvedValueOnce({ rows: [USER] })                                        // user
       .mockResolvedValueOnce({ rows: [                                                 // accounts
         { id: 'acc-backfill', provider: 'google', providerAccountId: 'u1' },
         { id: 'acc-real', provider: 'google', providerAccountId: '115819850106467516038' },
       ] })
       .mockResolvedValueOnce({ rows: [] })                                             // pending email change
       .mockResolvedValueOnce({ rows: [{ n: 1 }] });                                    // fleet count
  query.mockResolvedValue({ rows: [], rowCount: 0 });
}

beforeEach(() => {
  session.current = { user: { id: 'u1' } };
  query.mockReset();
});

describe('several accounts rows for one provider', () => {
  it('lists them separately instead of collapsing into one entry', async () => {
    twoGoogleAccounts();
    const o = await getAccountOverview();

    const google = o.methods.filter((m) => m.provider === 'google');
    expect(google).toHaveLength(2);
    // Distinct ids are what let the UI key them and the user tell them apart.
    expect(new Set(o.methods.map((m) => m.id)).size).toBe(o.methods.length);
  });

  it('unlinks only the row that was picked', async () => {
    twoGoogleAccounts();
    // getAccountOverview runs again inside unlinkProvider for the guard.
    const res = await unlinkProvider('acc-real');
    expect(res).toEqual({ ok: true });

    const del = query.mock.calls.find((c) => String(c[0]).startsWith('DELETE FROM accounts'));
    expect(del).toBeDefined();
    const [sql, params] = del as [string, unknown[]];
    // Scoped by row id. Deleting by provider would take every Google account
    // the user has, not the one they chose.
    expect(sql).toContain('WHERE id = $1');
    expect(sql).not.toContain('provider =');
    expect(params[0]).toBe('acc-real');
  });

  it('refuses a row that belongs to someone else', async () => {
    twoGoogleAccounts();
    const res = await unlinkProvider('acc-not-mine');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('not linked');
  });
});

describe('the last sign-in method', () => {
  it('cannot be unlinked', async () => {
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [{ ...USER, email: null }] })
         .mockResolvedValueOnce({ rows: [{ id: 'acc-only', provider: 'google', providerAccountId: 'sub' }] })
         .mockResolvedValueOnce({ rows: [] })
         .mockResolvedValueOnce({ rows: [{ n: 0 }] });
    query.mockResolvedValue({ rows: [], rowCount: 0 });

    const res = await unlinkProvider('acc-only');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('only way to sign in');
  });

  // Email is the account's identity, not a link — changing it is its own
  // verified flow.
  it('email sign-in is never removable', async () => {
    twoGoogleAccounts();
    const res = await unlinkProvider('email');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('cannot be removed');
  });
});

describe('deleteAccount safeguards', () => {
  /** Answers each query by its SQL, so the order of checks doesn't matter. */
  function respond(over: { subscription?: Record<string, unknown>; ownedOrgs?: string[]; stranded?: string[] }) {
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT email FROM users')) return { rows: [{ email: USER.email }] };
      if (sql.startsWith('SELECT 1 FROM users')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('FROM subscriptions')) return { rows: over.subscription ? [over.subscription] : [] };
      if (sql.startsWith('SELECT org_id FROM organization_members')) return { rows: (over.ownedOrgs ?? []).map((org_id) => ({ org_id })) };
      if (sql.includes('FROM organizations o')) return { rows: (over.stranded ?? []).map((name) => ({ name })) };
      return { rows: [], rowCount: 0 };
    });
  }
  const deletedUser = () => query.mock.calls.some((c) => String(c[0]).startsWith('DELETE FROM users'));

  it('refuses while a Stripe subscription is still billing (F07)', async () => {
    respond({ subscription: { stripe_subscription_id: 'sub_1', status: 'active' } });
    const res = await deleteAccount(USER.email);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('Cancel your subscription');
    expect(deletedUser()).toBe(false);
  });

  it('refuses the only owner of an organization with other members (F21)', async () => {
    respond({ ownedOrgs: ['org-1'], stranded: ['Acme'] });
    const res = await deleteAccount(USER.email);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('only owner of Acme');
    expect(deletedUser()).toBe(false);
  });

  it('starts the 14-day deletion window when neither applies (nothing is deleted yet)', async () => {
    respond({ subscription: { stripe_subscription_id: 'sub_1', status: 'canceled' }, ownedOrgs: ['org-1'], stranded: [] });
    expect(await deleteAccount(USER.email)).toEqual({ ok: true });
    expect(query.mock.calls.some((c) => String(c[0]).startsWith('UPDATE users SET closes_at = now()'))).toBe(true);
    expect(deletedUser()).toBe(false);
  });
});

describe('requestEmailChange', () => {
  /** The queries of one request, in order: own email, is the new one taken, the stored request. */
  function request(taken: boolean) {
    query.mockResolvedValueOnce({ rows: [{ email: USER.email }] })
         .mockResolvedValueOnce({ rows: taken ? [{}] : [] })
         .mockResolvedValue({ rows: [], rowCount: 1 });
    return requestEmailChange('new@example.com');
  }
  const sentTo = () => vi.mocked(sendEmail).mock.calls.map(([m]) => m.to);
  const subjects = () => vi.mocked(sendEmail).mock.calls.map(([m]) => m.subject);

  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', 'placeholder-secret');
    vi.mocked(sendEmail).mockClear();
    resetEmailChangeLimit();
  });

  it('sends the link to the new address and a notice to the current one', async () => {
    expect(await request(false)).toEqual({ ok: true });
    expect(sentTo()).toEqual(['new@example.com', USER.email]);
    expect(subjects()[0]).toBe('Confirm your new WhiteRoom email');
  });

  it('fails the same way for either kind of address when the email can\'t be sent', async () => {
    for (const taken of [false, true]) {
      vi.mocked(sendEmail).mockRejectedValueOnce(new Error('down'));
      expect(await request(taken)).toEqual({ ok: false, error: 'Could not send the confirmation email.' });
    }
  });

  it("doesn't count a request the database couldn't store", async () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW + 2; i++) {
      query.mockResolvedValueOnce({ rows: [{ email: USER.email }] }).mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('db down'));
      await expect(requestEmailChange('new@example.com')).rejects.toThrow('db down');
    }
    expect(await request(false)).toEqual({ ok: true });
  });

  it("doesn't count a request whose email couldn't be sent", async () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW + 2; i++) {
      vi.mocked(sendEmail).mockRejectedValueOnce(new Error('down'));
      expect(await request(false)).toEqual({ ok: false, error: 'Could not send the confirmation email.' });
    }
    expect(await request(false)).toEqual({ ok: true });
  });

  it('answers the same for an address another account uses, and sends it a notice, not the link', async () => {
    expect(await request(true)).toEqual({ ok: true });
    // The same two sends as a free address, so the two can't be told apart by how long they take.
    expect(sentTo()).toEqual(['new@example.com', USER.email]);
    expect(subjects()[0]).toBe('Someone tried to use this email on WhiteRoom');
    expect(JSON.stringify(vi.mocked(sendEmail).mock.calls[0])).not.toContain('confirm-email');
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO email_change_requests'))).toBe(true);
  });

  it('refuses once the account is at its limit, before any email', async () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW; i++) expect((await request(false)).ok).toBe(true);
    vi.mocked(sendEmail).mockClear();
    expect(await request(false)).toEqual({ ok: false, error: 'Too many email changes. Try again in a few minutes.' });
    expect(sentTo()).toEqual([]);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Org console P4, decision O1: existing members are told once what the org's
// owners and admins can now see; new members accept the new invite wording.
const m = vi.hoisted(() => ({ session: { user: { id: 'u1' } } as { user: { id: string } } | null, query: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/db', () => ({ db: () => ({ query: m.query }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => h('a', { href }, children) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/organization-actions', () => ({ acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn() }));

import { takeOrgConsoleNotice } from '@/lib/org-console-notice';
import { OrgConsoleNotice, resetOrgConsoleNoticeForTest } from '@/components/OrgConsoleNotice';
import { InvitationCard } from '@/app/organization/organization-view';
import { ORG_SHARES } from '@/lib/org-console';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubEnv('WR_ORG_CONSOLE', 'on');
  m.session = { user: { id: 'u1' } };
  m.query.mockReset().mockResolvedValue({ rows: [{ name: 'Acme' }] });
  resetOrgConsoleNoticeForTest();
});
afterEach(() => vi.unstubAllEnvs());

describe('takeOrgConsoleNotice', () => {
  it('takes the row for the signed-in member, and only an active member in that org gets a name back', async () => {
    expect(await takeOrgConsoleNotice()).toEqual({ orgName: 'Acme' });
    const [sql, args] = m.query.mock.calls[0];
    expect(sql).toMatch(/DELETE FROM org_console_notice WHERE user_id = \$1 RETURNING org_id/);
    expect(sql).toMatch(/m\.status = 'active'/);
    expect(args).toEqual(['u1']);
    m.query.mockResolvedValue({ rows: [] });
    expect(await takeOrgConsoleNotice()).toBeNull();
  });

  it('with the flag off, signed out, or a failed read: no notice, and nothing is taken', async () => {
    vi.stubEnv('WR_ORG_CONSOLE', '');
    expect(await takeOrgConsoleNotice()).toBeNull();
    vi.stubEnv('WR_ORG_CONSOLE', 'on');
    m.session = null;
    expect(await takeOrgConsoleNotice()).toBeNull();
    expect(m.query).not.toHaveBeenCalled();
    m.session = { user: { id: 'u1' } };
    m.query.mockRejectedValue(new Error('down'));
    expect(await takeOrgConsoleNotice()).toBeNull();
  });
});

describe('the notice and the invite', () => {
  let root: Root | null = null; let el: HTMLDivElement;
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); });
  afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });
  const mount = async (node: React.ReactElement) => { await act(async () => { root = createRoot(el); root.render(node); }); };

  it('shows what is shared with the Leave link, asks once per page load, and Got it hides it', async () => {
    const take = vi.fn(async () => ({ orgName: 'Acme' }));
    await mount(h(OrgConsoleNotice, { take }));
    expect(el.textContent).toContain(`Acme’s owners and admins can now see ${ORG_SHARES}`.replace('’', "'"));
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/organization?tab=people');
    act(() => ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!).click());
    expect(el.textContent).toBe('');
    // The shell mounts again on the next page: it doesn't ask again.
    act(() => root!.unmount());
    await mount(h(OrgConsoleNotice, { take }));
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when there is no notice to see', async () => {
    await mount(h(OrgConsoleNotice, { take: async () => null }));
    expect(el.textContent).toBe('');
  });

  it('the invite names what joining shares: today’s wording unless the console passes the new one', async () => {
    const inv = { orgId: 'o', orgName: 'Acme', role: 'member' as const, invitedBy: null, invitedAt: '2026-12-12T00:00:00Z' };
    await mount(h(InvitationCard, { invitation: inv as never, alreadyMember: false, shares: ORG_SHARES }));
    expect(el.textContent).toContain(`see ${ORG_SHARES}.`);
    act(() => root!.unmount());
    await mount(h(InvitationCard, { invitation: inv as never, alreadyMember: false }));
    expect(el.textContent).toContain('see your agent fleets and their usage.');
  });
});

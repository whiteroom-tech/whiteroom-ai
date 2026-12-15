// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Org console P4, decision O1: existing members are told what the org's owners
// and admins can now see until they press Got it; new members accept the new
// invite wording. The SQL is checked against Postgres in org-console-notice.db.test.ts.
const m = vi.hoisted(() => ({ session: { user: { id: 'u1' } } as { user: { id: string } } | null, noticeFor: vi.fn(), dismissNotice: vi.fn(), deptNotice: vi.fn(), access: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/org-console-notice-store', () => ({ noticeFor: m.noticeFor, dismissNotice: m.dismissNotice, departmentNoticeFor: m.deptNotice, baselineNoticeFor: vi.fn() }));
vi.mock('@/lib/org-membership', () => ({ orgAccess: m.access }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => h('a', { href }, children) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/organization-actions', () => ({ acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn() }));

import { dismissOrgConsoleNotice, readOrgConsoleNotice } from '@/lib/org-console-notice';
import { OrgConsoleNotice as Notice, resetOrgConsoleNoticeForTest } from '@/components/OrgConsoleNotice';
import { OrgDepartmentNoticeFor, OrgNoticeFor } from '@/lib/org-notice-context';
import { readOrgDepartmentNotice } from '@/lib/org-baseline-notice';
import { OrgDepartmentNotice, resetOrgBaselineNoticeForTest } from '@/components/OrgBaselineNotice';
// As the root layout sets it: the console on, for the signed-in user.
const OrgConsoleNotice = (p: Parameters<typeof Notice>[0], user = 'u1') => h(OrgNoticeFor.Provider, { value: user }, h(Notice, p));
// Stands in for a full page load: forgets the module's answer, keeps sessionStorage.
const resetModuleOnly = () => { const k = sessionStorage.getItem('wr-org-notice-none'); resetOrgConsoleNoticeForTest(); if (k) sessionStorage.setItem('wr-org-notice-none', k); };
import { InvitationCard } from '@/app/organization/organization-view';
import { ORG_SHARES } from '@/lib/org-console';
import { noNoticeThisSession, rememberNoNotice } from '@/lib/org-console-notice-memo';
import { clearSessionLocalState } from '@/lib/session-local-state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubEnv('WR_ORG_CONSOLE', 'on');
  m.session = { user: { id: 'u1' } };
  m.noticeFor.mockReset().mockResolvedValue({ orgName: 'Acme' });
  m.dismissNotice.mockReset().mockResolvedValue(undefined);
  m.access.mockReset().mockResolvedValue({ orgId: 'o1', orgName: 'Acme', role: 'member', department: { id: 'd1', name: 'Claims' }, manages: false });
  m.deptNotice.mockReset();
  resetOrgConsoleNoticeForTest();
});
afterEach(() => vi.unstubAllEnvs());

describe('the notice actions', () => {
  it('read asks only for the signed-in member, and changes nothing', async () => {
    expect(await readOrgConsoleNotice()).toEqual({ orgName: 'Acme' });
    m.noticeFor.mockResolvedValueOnce(null);
    expect(await readOrgConsoleNotice()).toBe('none');
    expect(m.noticeFor).toHaveBeenCalledWith('u1');
    expect(m.dismissNotice).not.toHaveBeenCalled();
  });

  it('with the flag off: none; signed out or a failed read: can’t tell (null), never none', async () => {
    vi.stubEnv('WR_ORG_CONSOLE', '');
    expect(await readOrgConsoleNotice()).toBe('none');
    vi.stubEnv('WR_ORG_CONSOLE', 'on');
    m.session = null;
    expect(await readOrgConsoleNotice()).toBeNull();
    expect(m.noticeFor).not.toHaveBeenCalled();
    m.session = { user: { id: 'u1' } };
    m.noticeFor.mockRejectedValue(new Error('down'));
    expect(await readOrgConsoleNotice()).toBeNull();
  });

  it('Got it removes only the signed-in member’s notice, and says whether it was recorded', async () => {
    expect(await dismissOrgConsoleNotice()).toBe(true);
    expect(m.dismissNotice).toHaveBeenCalledWith('u1');
    m.dismissNotice.mockRejectedValueOnce(new Error('down'));
    expect(await dismissOrgConsoleNotice()).toBe(false);
    m.session = null;
    expect(await dismissOrgConsoleNotice()).toBe(false);
    expect(m.dismissNotice).toHaveBeenCalledTimes(2);
  });
});

describe('the notice and the invite', () => {
  let root: Root | null = null; let el: HTMLDivElement;
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); });
  afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });
  const mount = async (node: React.ReactElement) => { await act(async () => { root = createRoot(el); root.render(node); }); };

  it('shows what is shared with the Leave link; Got it hides it and tells the server; one ask per page load', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme' }));
    const dismiss = vi.fn(async () => true);
    await mount(h(OrgConsoleNotice, { read, dismiss }));
    expect(el.textContent).toContain(`Acme's owners and admins can now see ${ORG_SHARES}. To stop sharing, leave the organization.`);
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/organization?tab=people');
    expect(dismiss).not.toHaveBeenCalled();
    await act(async () => ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!).click());
    expect(el.textContent).toBe('');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(noNoticeThisSession('u1')).toBe(true);
    act(() => root!.unmount());
    await mount(h(OrgConsoleNotice, { read, dismiss }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(el.textContent).toBe('');
  });

  it('with departments on: says the department’s manager sees it too (department managers MVP §3.5); the read says so only with the flag', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme', departments: true as const }));
    await mount(h(OrgConsoleNotice, { read, dismiss: vi.fn(async () => true) }));
    expect(el.textContent).toContain(`In Acme, org owners, admins and your department’s manager can now see ${ORG_SHARES}.`);
    expect(await readOrgConsoleNotice()).toEqual({ orgName: 'Acme' });
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
    expect(await readOrgConsoleNotice()).toEqual({ orgName: 'Acme', departments: true });
    // No department: no department's manager to name.
    m.access.mockResolvedValueOnce({ orgId: 'o1', orgName: 'Acme', role: 'member', department: null, manages: false });
    expect(await readOrgConsoleNotice()).toEqual({ orgName: 'Acme' });
  });

  it('asks nothing when the layout says the console is off or nobody is signed in', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme' }));
    await mount(h(Notice, { read }));
    expect(read).not.toHaveBeenCalled();
    expect(el.textContent).toBe('');
  });

  it('a Got it the server didn’t record isn’t remembered: the next page load asks again', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme' }));
    await mount(h(OrgConsoleNotice, { read, dismiss: async () => false }));
    await act(async () => ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!).click());
    expect(el.textContent).toBe('');
    expect(noNoticeThisSession('u1')).toBe(false);
  });

  it('another account in the same tab, without a page load, is asked for its own', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme' }));
    await mount(OrgConsoleNotice({ read }, 'u1'));
    act(() => root!.unmount());
    const other = vi.fn(async () => 'none' as const);
    await mount(OrgConsoleNotice({ read: other }, 'u2'));
    expect(other).toHaveBeenCalledTimes(1);
    expect(el.textContent).toBe('');
  });

  it('stays on the next page until Got it, without asking again', async () => {
    const read = vi.fn(async () => ({ orgName: 'Acme' }));
    await mount(h(OrgConsoleNotice, { read, dismiss: async () => true }));
    act(() => root!.unmount());
    await mount(h(OrgConsoleNotice, { read, dismiss: async () => true }));
    expect(el.textContent).toContain('Acme');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when there is no notice to see, and a new page load in the same session doesn’t ask again', async () => {
    const read = vi.fn(async () => 'none' as const);
    await mount(h(OrgConsoleNotice, { read }));
    expect(el.textContent).toBe('');
    act(() => root!.unmount());
    // A full page load: module state is gone, the session's answer isn't.
    resetModuleOnly();
    await mount(h(OrgConsoleNotice, { read }));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('signed out isn’t remembered: the next page load asks again, and sign-out clears a none', async () => {
    const read = vi.fn(async () => null);
    await mount(h(OrgConsoleNotice, { read }));
    act(() => root!.unmount());
    resetModuleOnly();
    await mount(h(OrgConsoleNotice, { read }));
    expect(read).toHaveBeenCalledTimes(2);
    rememberNoNotice('u1');
    clearSessionLocalState();
    expect(noNoticeThisSession('u1')).toBe(false);
  });

  it('the invite names what joining shares, where agents run included: today’s wording unless the console passes the new one', async () => {
    const inv = { orgId: 'o', orgName: 'Acme', role: 'member' as const, invitedBy: null, invitedAt: '2026-12-12T00:00:00Z' };
    await mount(h(InvitationCard, { invitation: inv as never, alreadyMember: false, shares: ORG_SHARES }));
    expect(el.textContent).toContain(`see ${ORG_SHARES}.`);
    expect(ORG_SHARES).toContain('where they run');
    act(() => root!.unmount());
    await mount(h(InvitationCard, { invitation: inv as never, alreadyMember: false }));
    expect(el.textContent).toContain('see your agent fleets and their usage.');
  });
});

describe('the department notice read (department managers MVP §3.3)', () => {
  beforeEach(() => { vi.stubEnv('WR_ORG_BASELINE', 'on'); vi.stubEnv('WR_ORG_DEPARTMENTS', 'on'); resetOrgBaselineNoticeForTest(); sessionStorage.clear(); });

  it('none only without a notice row; a row with no other manager yet is null, so the tab doesn’t remember it', async () => {
    m.deptNotice.mockResolvedValueOnce(null);
    expect(await readOrgDepartmentNotice()).toBe('none');
    m.deptNotice.mockResolvedValueOnce({ department: 'Sales', managers: [] });
    expect(await readOrgDepartmentNotice()).toBeNull();
    m.deptNotice.mockResolvedValueOnce({ department: 'Sales', managers: ['Sol Reyes'] });
    expect(await readOrgDepartmentNotice()).toEqual({ department: 'Sales', managers: ['Sol Reyes'] });
  });

  it('no manager yet, then one marked: the next page load in the same session shows it', async () => {
    const el = document.createElement('div'); document.body.appendChild(el);
    let root: Root | null = null;
    const show = async () => { await act(async () => { root = createRoot(el); root.render(h(OrgDepartmentNoticeFor.Provider, { value: 'u1' }, h(OrgDepartmentNotice, {}))); }); };
    m.deptNotice.mockResolvedValueOnce({ department: 'Sales', managers: [] });
    await show();
    expect(el.textContent).toBe('');
    expect(noNoticeThisSession('u1', 'department')).toBe(false);
    act(() => root?.unmount()); resetOrgBaselineNoticeForTest();
    m.deptNotice.mockResolvedValueOnce({ department: 'Sales', managers: ['Sol Reyes'] });
    await show();
    expect(el.textContent).toContain('Sol Reyes manages Sales, your department.');
    act(() => root?.unmount()); el.remove();
  });
});

// @vitest-environment happy-dom
// The org console's shell and People and fleets tab, rendered (spec §3.1,
// §3.5, acceptance 8 and 9): everything on today's page is there on both
// hosts, every link stays on /organization, and a member sees only members
// and Leave.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { GovMode } from '@/lib/org-snapshot';
import type { OrgFleetRow } from '@/lib/organizations';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { name: 'Pat' } } }) }));
// The fleet open in this browser (useOpenFleet, tested on its own in org-open-fleet.test.ts); `idle` records each call's console mode.
const fa = vi.hoisted(() => ({ open: null as string | null, checking: false, idle: [] as boolean[] }));
vi.mock('@/app/organization/shared', async (orig) => ({
  ...(await orig<typeof import('@/app/organization/shared')>()),
  useOpenFleet: (consoleMode: boolean) => {
    fa.idle.push(consoleMode);
    return consoleMode ? null : fa.checking ? undefined : fa.open;
  },
}));
vi.mock('@/lib/organization-actions', () => ({
  acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn(), inviteOrgMember: vi.fn(), leaveOrg: vi.fn(), removeOrgMember: vi.fn(), setOrgMemberRole: vi.fn(),
  createOrgDepartment: vi.fn(), renameOrgDepartment: vi.fn(), deleteOrgDepartment: vi.fn(), setOrgMemberDepartment: vi.fn(), setOrgDepartmentManager: vi.fn(),
}));
// The Controls tab's Org baseline card imports these server actions; nothing here calls them.
vi.mock('@/lib/org-baseline-actions', () => ({ saveOrgBaseline: vi.fn(), setOrgBaselineExclusions: vi.fn(), retryOrgBaselineFleet: vi.fn(), readOrgBaselineStatus: vi.fn(), saveDepartmentBaseline: vi.fn(), readDepartmentBaselineStatus: vi.fn(), retryDepartmentBaselineFleet: vi.fn() }));
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => h('div', { 'data-shell': 'app' }, children) }));
vi.mock('@/components/SidebarPreferences', () => ({ SidebarPreferences: () => h('div', { 'data-prefs': 'theme and text size' }) }));
vi.mock('@/components/AccountClosingBanner', () => ({ AccountClosingBanner: () => null }));

const { OrgConsoleView } = await import('@/app/organization/org-console-view');
const { controlsCaughtLine } = await import('@/app/organization/controls/ControlsTab');
type Mine = import('@/lib/organizations').MyOrganization;

const now = '2026-12-12T10:00:00Z';
const mineFor = (role: 'owner' | 'admin' | 'member'): Mine => ({
  membership: { orgId: 'o1', orgName: 'Acme', role },
  invitations: [],
  org: {
    id: 'o1', name: 'Acme', createdAt: now, usageWindowDays: role === 'member' ? null : 7,
    members: [
      { userId: 'u1', email: 'owner@acme.test', name: null, role: 'owner', status: 'active', invitedAt: now, acceptedAt: now, fleetCount: role === 'member' ? null : 1 },
      { userId: 'u2', email: 'ana@acme.test', name: null, role: 'member', status: 'active', invitedAt: now, acceptedAt: now, fleetCount: role === 'member' ? null : 1 },
    ],
    fleets: role === 'member' ? null : [
      { fleetId: 'fleet-claims', label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: true, agentCount: 3, spend: { calls: 40, inputTokens: 1, outputTokens: 1, costMicros: 2_000_000 } },
    ],
    audit: role === 'member' ? null : [
      { id: '1', actorEmail: 'owner@acme.test', action: 'member.role', targetEmail: 'ana@acme.test', details: { to: 'admin' }, createdAt: now },
      { id: '2', actorEmail: 'owner@acme.test', action: 'member.invite', targetEmail: 'bo@acme.test', details: null, createdAt: now },
      { id: '3', actorEmail: 'ana@acme.test', action: 'invite.accept', targetEmail: null, details: null, createdAt: now },
    ],
  },
});

let root: Root | null = null;
let el: HTMLElement;
beforeEach(() => { el = document.createElement('div'); document.body.append(el); });
afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });

function render(props: Partial<Parameters<typeof OrgConsoleView>[0]> & { mine: Mine }, o: { closed?: boolean } = {}) {
  act(() => {
    root = createRoot(el);
    root.render(h(OrgConsoleView, { viewerId: 'u1', consoleMode: false, tab: 'people', windowDays: 7, ...props }));
  });
  // The collapsed view's closed rows (Overview's Breakdown and agent table, Controls' What the controls caught, Risk's grid
  // and Regulations): opened, as a person would, so these tests read what they hold. `closed` keeps the first paint.
  if (!o.closed) for (const id of COLLAPSED_ROWS) {
    const b = el.querySelector<HTMLButtonElement>(`#${id}-button`);
    if (b?.getAttribute('aria-expanded') === 'false') act(() => b.click());
  }
}
const COLLAPSED_ROWS = ['org-breakdown', 'org-agents-row', 'org-controls-caught', 'org-risk-grid', 'org-risk-regs'];
const expanded = (id: string) => el.querySelector(`#${id}-button`)?.getAttribute('aria-expanded');
const text = () => el.textContent ?? '';
const hrefs = () => [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);

describe('org console, People and fleets', () => {
  for (const consoleMode of [false, true]) {
    it(`keeps today's page on the ${consoleMode ? 'console' : 'app'} host (§3.5)`, () => {
      render({ mine: mineFor('owner'), consoleMode });
      for (const s of ['Acme', 'Owner', 'People', 'Fleets', 'fleet-claims', 'ana@acme.test', 'Membership activity', 'Leave organization', 'Invite']) {
        expect(text()).toContain(s);
      }
      // The four tabs, as the console nav or a tab bar.
      for (const t of ['Overview', 'Controls', 'Risk and compliance', 'People and fleets']) expect(text()).toContain(t);
      if (consoleMode) expect(el.querySelector('nav[aria-label="Console"]')!.textContent).toContain('Risk and compliance');
      else expect(el.querySelector('nav[aria-label="Organization"]')!.querySelector('[aria-current="page"]')!.textContent).toBe('People and fleets');
      // Every link stays on this page or mail (acceptance 9): nothing to /api/fleet or a fleet page.
      expect(hrefs().every((u) => u.startsWith('/organization?') || u.startsWith('mailto:'))).toBe(true);
      expect(hrefs()).toContain('/organization?tab=overview&fleet=fleet-claims');
    });
  }

  it('Membership activity: a closed row that says when the last change was; chips filter it; what it covers is in the ⓘ', () => {
    const mine = mineFor('admin');
    mine.org!.members[1] = { ...mine.org!.members[1], name: 'Ana Diaz' };
    mine.org!.audit![0] = { ...mine.org!.audit![0], createdAt: '2026-12-12T21:05:00' };
    render({ mine });
    const row = () => el.querySelector('#org-activity-button')!.closest('section')!;
    const head = el.querySelector('#org-activity-button') as HTMLButtonElement;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.textContent).toBe('›Membership activityLast change Dec 12');
    expect(row().querySelector('[aria-label*="What agents did stays in each fleet’s own audit log"]')).not.toBeNull();
    act(() => head.click());
    const chips = [...row().querySelectorAll('[role="group"][aria-label="Show"] button.wr-org-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['All', 'People']);
    const entries = () => [...row().querySelectorAll('time')].map((t) => t.parentElement!.textContent);
    // Names where the member is known, the email otherwise; times as "Dec 12, 9:05 pm".
    expect(entries()[0]).toBe('Dec 12, 9:05 pmowner@acme.test changed the role of Ana Diaz → admin');
    expect(entries()[1]).toContain('invited bo@acme.test');
    expect(entries()[2]).toContain('Ana Diaz accepted the invitation');
    const chip = (label: string) => chips.find((b) => b.textContent === label)! as HTMLButtonElement;
    // People covers joins, leaves, invitations and role changes together.
    act(() => chip('People').click());
    expect(chip('People').getAttribute('aria-pressed')).toBe('true');
    expect(entries()).toHaveLength(3);
    // Three entries: no Show all.
    expect(button('Show all (3)')).toBeUndefined();
  });

  it('Membership activity: the latest 10, then Show all; it moves the keyboard to the first entry it revealed', () => {
    const mine = mineFor('admin');
    mine.org!.audit = Array.from({ length: 14 }, (_, i) => ({ id: `a${i}`, actorEmail: 'owner@acme.test', action: 'member.role', targetEmail: 'ana@acme.test', details: { to: 'admin' }, createdAt: `2026-12-${String(14 - i).padStart(2, '0')}T10:00:00.000Z` }));
    render({ mine });
    act(() => (el.querySelector('#org-activity-button') as HTMLButtonElement).click());
    const row = el.querySelector('#org-activity-button')!.closest('section')!;
    expect(row.querySelectorAll('time')).toHaveLength(10);
    act(() => button('Show all (14)')!.click());
    expect(row.querySelectorAll('time')).toHaveLength(14);
    expect(button('Show all (14)')).toBeUndefined();
    expect(document.activeElement).toBe(row.querySelectorAll('time')[10].parentElement);
  });

  it('departments (department managers MVP §3.1): a card above the members, a Department column, and nothing without the flag', async () => {
    const acts = await import('@/lib/organization-actions');
    vi.mocked(acts.setOrgMemberDepartment).mockResolvedValue({ ok: true });
    const mine = mineFor('owner');
    mine.org!.members.push({ userId: 'u3', email: 'bo@acme.test', name: null, role: 'member', status: 'invited', invitedAt: now, acceptedAt: null, fleetCount: 0 });
    render({ mine });
    expect(text()).not.toContain('Departments');
    act(() => root!.unmount());
    root = null;
    render({ mine, departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 0 }, { id: 'd2', name: 'Sales', people: [], rules: 2 }] });
    // A row that counts them and how many have no manager; Add department beside it.
    // Sales has no manager, so the row opens by itself.
    const deptHead = el.querySelector('#org-departments-button') as HTMLButtonElement;
    expect(deptHead.getAttribute('aria-expanded')).toBe('true');
    expect(deptHead.textContent).toBe('›Departments2 departments · 1 without a manager');
    expect(deptHead.closest('section')!.querySelector('button:not([aria-expanded])')!.textContent).toBe('Add department');
    const rows = [...el.querySelectorAll('#org-departments-panel button[aria-expanded]')].map((b) => b.textContent);
    expect(rows[0]).toBe('›Claims1 person · Manager: ana@acme.test · 1 fleet');
    expect(rows[1]).toBe('›Sales0 people · No manager · 0 fleets');
    expect(text()).toContain('Once they join');
    const picker = el.querySelector('select[aria-label="Department for ana@acme.test"]') as HTMLSelectElement;
    expect(picker.value).toBe('d1');
    await act(async () => {
      picker.value = 'd2';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(acts.setOrgMemberDepartment).toHaveBeenCalledWith('u2', 'd2');
    expect(text()).toContain("ana@acme.test's 1 fleet gets Sales rules now. ana@acme.test no longer manages Claims.");
    // The picker shows the new department while it saves, and goes back if the move is refused.
    expect(picker.value).toBe('d2');
    vi.mocked(acts.setOrgMemberDepartment).mockResolvedValueOnce({ ok: false, error: 'No such member.' });
    await act(async () => {
      picker.value = '';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(picker.value).toBe('d1');
    expect(text()).toContain('No such member.');
    // The People card says it once, above its table, not in the picker's cell; the next action replaces it.
    const people = el.querySelector('#org-people')!;
    expect(people.textContent!.split('No such member.').length).toBe(2);
    expect(picker.closest('[role="row"]')!.textContent).not.toContain('No such member.');
    vi.mocked(acts.setOrgMemberRole).mockResolvedValueOnce({ ok: true });
    const role = el.querySelector('select[aria-label="Role for ana@acme.test"]') as HTMLSelectElement;
    await act(async () => {
      role.value = 'admin';
      role.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(text()).not.toContain('No such member.');
    // Opened: a Manager switch named for each person, and Delete.
    act(() => deptHead.click());
    act(() => (el.querySelector('#org-departments-panel button[aria-expanded]') as HTMLButtonElement).click());
    expect(el.querySelector('button.wr-toggle[role="switch"][aria-label="Manager: ana@acme.test"]')).not.toBeNull();
    expect(text()).toContain('Delete department');
  });

  it('departments: rename, the Manager switch and delete each call their action and say what happened', async () => {
    const acts = await import('@/lib/organization-actions');
    for (const f of [acts.renameOrgDepartment, acts.setOrgDepartmentManager, acts.deleteOrgDepartment]) vi.mocked(f).mockResolvedValue({ ok: true });
    render({ mine: mineFor('owner'), departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 1 }] });
    expect(el.querySelector('#org-departments-button')!.textContent).toBe('›Departments1 department');
    act(() => (el.querySelector('#org-departments-button') as HTMLButtonElement).click());
    const sub = el.querySelector('#org-departments-panel button[aria-expanded]') as HTMLButtonElement;
    act(() => sub.click());
    expect(sub.getAttribute('aria-expanded')).toBe('true');
    // Rename sits behind a button: no name box until it's pressed.
    expect(el.querySelector('input[aria-label="New name for Claims"]')).toBeNull();
    const renameBtn = () => button('Rename');
    act(() => renameBtn()!.click());
    const name = el.querySelector('input[aria-label="New name for Claims"]') as HTMLInputElement;
    expect(document.activeElement).toBe(name);
    expect(renameBtn()).toBeUndefined();
    expect(button('Save')!.disabled).toBe(true);
    // Escape closes it and puts the keyboard back on Rename.
    act(() => { name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(el.querySelector('input[aria-label="New name for Claims"]')).toBeNull();
    expect(document.activeElement).toBe(renameBtn());
    act(() => renameBtn()!.click());
    const again = el.querySelector('input[aria-label="New name for Claims"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(again, '  Claims   West ');
      again.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Save')!.click());
    expect(acts.renameOrgDepartment).toHaveBeenCalledWith('d1', '  Claims   West ');
    expect(text()).toContain('Renamed to Claims West.');
    // Saved: the form closes and the keyboard is back on Rename.
    expect(el.querySelector('input[aria-label="New name for Claims"]')).toBeNull();
    expect(document.activeElement).toBe(renameBtn());
    // Opened again, it starts from the department's name, not leftover typing.
    act(() => renameBtn()!.click());
    expect((el.querySelector('input[aria-label="New name for Claims"]') as HTMLInputElement).value).toBe('Claims');
    act(() => button('Cancel')!.click());
    await act(async () => (el.querySelector('button[role="switch"]') as HTMLButtonElement).click());
    expect(acts.setOrgDepartmentManager).toHaveBeenCalledWith('u2', false);
    expect(text()).toContain('ana@acme.test no longer manages Claims.');
    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Delete department')!.click());
    expect(text()).toContain("Its rules come off its 1 fleet. The org's rules stay. Its 1 person stays in the org with no department.");
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Delete')!.click());
    expect(acts.deleteOrgDepartment).toHaveBeenCalledWith('d1');
    expect(text()).toContain("Claims deleted. 1 person has no department now; their 1 fleet gets only the org's rules.");
  });

  const tiles = () => [...el.querySelectorAll('section[aria-label="Totals"] > section')];
  const tileText = (t: string) => tiles().find((x) => x.querySelector('h2')!.textContent === t)!.textContent!;
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label);
  const peopleCard = () => el.querySelector('#org-people')!;
  const heads = () => [...peopleCard().querySelectorAll('[role="columnheader"]')].map((c) => c.textContent);

  it('runs the page body full width, like the other tabs', () => {
    render({ mine: mineFor('owner') });
    const body = [...el.querySelectorAll('div')].find((d) => d.style.padding === '24px 24px 80px')!;
    expect(body.style.maxWidth).toBe('1440px');
  });

  it('five tiles over the data the tab already has, with bars and a Table view', () => {
    const mine = mineFor('owner');
    mine.org!.members.push({ userId: 'u3', email: 'bo@acme.test', name: null, role: 'member', status: 'invited', invitedAt: now, acceptedAt: null, fleetCount: 0 });
    mine.org!.fleets = [
      { ...mine.org!.fleets![0], byStatus: { working: 2, idle: 1 } },
      { fleetId: 'fleet-ops', label: null, ownerUserId: 'u1', ownerEmail: 'owner@acme.test', exists: true, agentCount: 1, byStatus: { paused: 1 }, spend: { calls: 1500, inputTokens: 1, outputTokens: 1, costMicros: 500_000 } },
    ];
    render({ mine, departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 0 }] });
    expect(tiles().map((t) => t.querySelector('h2')!.textContent)).toEqual(['People', 'Fleets', 'Agents, now', 'Calls, last 7 days', 'Spend, last 7 days']);
    expect(tileText('People')).toBe('People21 invited · 1 department');
    expect(tileText('Fleets')).toBe('Fleets2owned by 2 people');
    expect(tileText('Agents, now')).toBe('Agents, now42 working · 1 paused · 1 idle');
    expect(tileText('Calls, last 7 days')).toBe('Calls, last 7 days1.5KMost: fleet-ops · 1.5K');
    expect(tileText('Spend, last 7 days')).toBe('Spend, last 7 days$2.50at list prices, est.');
    expect(el.querySelector('[aria-label^="People by department: Claims 1"]')).not.toBeNull();
    // Table view: the same counts as rows, and back.
    const people = tiles()[0];
    act(() => (people.querySelector('button[aria-label="Table view: People"]') as HTMLButtonElement).click());
    expect([...people.querySelectorAll('[role="row"]')].map((r) => r.textContent)).toEqual(['DepartmentPeople', 'Claims1', 'No department1']);
    act(() => (people.querySelector('button[aria-label="Chart view: People"]') as HTMLButtonElement).click());
    expect(people.querySelector('[role="row"]')).toBeNull();
  });

  it('tiles: the top four fleets in colour, the rest as one "N more fleets" part; fleets with no department dashed', () => {
    const mine = mineFor('owner');
    const base = mine.org!.fleets![0];
    const fleet = (id: string, calls: number) => ({ ...base, fleetId: id, label: null, spend: { ...base.spend!, calls } });
    const calls = () => [...tiles()[3].querySelectorAll('[role="row"]')].map((r) => r.textContent);
    mine.org!.fleets = [fleet('f1', 600), fleet('f2', 500), fleet('f3', 400), fleet('f4', 300), { ...fleet('f5', 200), ownerUserId: 'u1', ownerEmail: 'owner@acme.test' }];
    render({ mine, departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: false }], rules: 0 }] });
    act(() => (tiles()[3].querySelector('button[aria-label="Table view: Calls, last 7 days"]') as HTMLButtonElement).click());
    expect(calls().slice(1)).toEqual(['f1600', 'f2500', 'f3400', 'f4300', '1 more fleet200']);
    const fleets = tiles()[1];
    act(() => (fleets.querySelector('button[aria-label="Table view: Fleets"]') as HTMLButtonElement).click());
    expect([...fleets.querySelectorAll('[role="row"]')].map((r) => r.textContent).at(-1)).toMatch(/^No department\d+$/);
    act(() => root!.unmount());
    root = null;
    mine.org!.fleets = [...mine.org!.fleets, fleet('f6', 100)];
    render({ mine });
    act(() => (tiles()[3].querySelector('button[aria-label="Table view: Calls, last 7 days"]') as HTMLButtonElement).click());
    expect(calls().at(-1)).toBe('2 more fleets300');
  });

  it('People: Invite opens a strip at the top of the table, sends the invitation, and Cancel closes it', async () => {
    const acts = await import('@/lib/organization-actions');
    vi.mocked(acts.inviteOrgMember).mockResolvedValue({ ok: true });
    render({ mine: mineFor('owner') });
    const email = () => el.querySelector('input[aria-label="Email of the person to add"]') as HTMLInputElement | null;
    expect(email()).toBeNull();
    act(() => button('Invite')!.click());
    expect(email()).not.toBeNull();
    expect(button('Invite')).toBeUndefined();
    expect(peopleCard().querySelector('form')!.textContent).toContain('They need a WhiteRoom account first.');
    // The strip sits above the table.
    expect(peopleCard().querySelector('form')!.compareDocumentPosition(peopleCard().querySelector('[role="table"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(email(), 'cy@example.test');
      email()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send invite')!.click());
    expect(acts.inviteOrgMember).toHaveBeenCalledWith('cy@example.test', 'member');
    expect(text()).toContain('Invitation sent. They’ll see it next time they open WhiteRoom.');
    act(() => button('Cancel')!.click());
    expect(email()).toBeNull();
    expect(button('Invite')).toBeDefined();
  });

  it('People: Person, Role and the action, no count, Status or Fleets column; an invite tagged by the name; Remove and Cancel invite ask in a dialog', async () => {
    const acts = await import('@/lib/organization-actions');
    vi.mocked(acts.removeOrgMember).mockResolvedValue({ ok: true });
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const mine = mineFor('admin');
    mine.org!.members[1] = { ...mine.org!.members[1], name: 'Ana Diaz' };
    mine.org!.members.push({ userId: 'u3', email: 'bo@acme.test', name: null, role: 'member', status: 'invited', invitedAt: now, acceptedAt: null, fleetCount: 0 });
    render({ mine });
    expect(heads()).toEqual(['Person', 'Role', 'Actions']);
    // No count beside the title: the People tile says it.
    expect(peopleCard().querySelector('.wr-panel__count')).toBeNull();
    expect(peopleCard().textContent).not.toContain('Joined');
    const rows = [...peopleCard().querySelectorAll('[role="row"]')].slice(1);
    // An admin can't change the owner: a tag, no Remove. Name and email on one line; the invite in amber.
    expect(rows[0].querySelector('select')).toBeNull();
    expect(rows[0].querySelector('.wr-tag--ho')!.textContent).toBe('Owner');
    expect(rows[0].querySelector('button')).toBeNull();
    expect(rows[1].textContent).toContain('Ana Diazana@acme.test');
    expect(rows[1].querySelector('select[aria-label="Role for ana@acme.test"]')).not.toBeNull();
    expect(rows[2].querySelector('[role="cell"]')!.textContent).toBe('bo@acme.testInvited');
    expect(rows[2].querySelector('.wr-tag--warn')!.textContent).toBe('Invited');
    // The dates live on as tooltips: on the name for a member, on the tag for an invite.
    expect(rows[1].querySelector('[title*="Joined "]')!.getAttribute('title')).toMatch(/^Ana Diaz · ana@acme.test · Joined [A-Z][a-z]{2} \d+$/);
    expect(rows[2].querySelector('.wr-tag--warn')!.parentElement!.getAttribute('title')).toMatch(/^Invited [A-Z][a-z]{2} \d+$/);
    act(() => button('Remove')!.click());
    expect(confirm).not.toHaveBeenCalled();
    const dialog = () => el.querySelector('dialog[open]');
    expect(dialog()!.textContent).toContain('Remove Ana Diaz?');
    act(() => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
    expect(dialog()).toBeNull();
    expect(acts.removeOrgMember).not.toHaveBeenCalled();
    act(() => button('Remove')!.click());
    await act(async () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Remove')!.click());
    expect(acts.removeOrgMember).toHaveBeenCalledWith('u2');
    expect(text()).toContain('Member removed.');
    act(() => button('Cancel invite')!.click());
    expect(dialog()!.textContent).toContain('Cancel the invitation for bo@acme.test?');
    await act(async () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel invite')!.click());
    expect(acts.removeOrgMember).toHaveBeenCalledWith('u3');
    expect(text()).toContain('Invitation cancelled.');
    vi.unstubAllGlobals();
  });

  it('People: a role change says what happened', async () => {
    const acts = await import('@/lib/organization-actions');
    vi.mocked(acts.setOrgMemberRole).mockResolvedValue({ ok: true });
    render({ mine: mineFor('owner') });
    const role = el.querySelector('select[aria-label="Role for ana@acme.test"]') as HTMLSelectElement;
    await act(async () => {
      role.value = 'admin';
      role.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(acts.setOrgMemberRole).toHaveBeenCalledWith('u2', 'admin');
    expect(text()).toContain('ana@acme.test is now admin.');
  });

  it('shows a member the members list and Leave only, and no other tab', () => {
    render({ mine: mineFor('member') });
    expect(text()).toContain('People');
    expect(text()).toContain('Leave organization');
    expect([...el.querySelectorAll('#org-people [role="columnheader"]')].map((c) => c.textContent)).toEqual(['Person', 'Role']);
    expect(el.querySelector('section[aria-label="Totals"]')).toBeNull();
    // No tiles here, so the count stays beside the title.
    expect(el.querySelector('#org-people .wr-panel__count')!.textContent).toBe('2');
    for (const s of ['Fleets', 'Membership activity', 'Overview', 'Controls', 'Invite']) expect(text()).not.toContain(s);
  });

  it('shows a pending invitation on People and fleets, not on the other tabs', () => {
    const mine = { ...mineFor('owner'), invitations: [{ orgId: 'o2', orgName: 'Globex', role: 'member' as const, invitedBy: 'x@globex.test', invitedAt: now }] };
    render({ mine });
    expect(text()).toContain("You're invited to join Globex");
    expect(text()).toContain('leave your current organization first');
    act(() => root?.unmount()); root = null;
    render({ mine, tab: 'risk' });
    expect(text()).not.toContain('Globex');
  });

  it('says usage is unavailable when the engine could not be reached', () => {
    const mine = mineFor('admin');
    mine.org = { ...mine.org!, usageWindowDays: null, fleets: [{ fleetId: 'fleet-claims', label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: false }] };
    render({ mine });
    // The Fleets row says so in amber; ownership is still listed inside.
    const fleets = el.querySelector('#org-fleets-button')!;
    expect(fleets.textContent).toBe('›Fleets1 fleet · usage couldn’t load, ownership is current');
    // No window to name: the spend column says just Spend.
    expect([...fleets.closest('section')!.querySelectorAll('[role="columnheader"]')].map((c) => c.textContent)).toContain('Spend');
    expect(fleets.closest('section')!.getAttribute('data-tone')).toBe('warn');
    expect(fleets.closest('section')!.querySelector('[aria-label*="the engine could not be reached"]')).not.toBeNull();
    expect(text()).toContain('Usage unavailable');
    // The three usage tiles say so instead of a 0; People and Fleets still count.
    const tile = (t: string) => [...el.querySelectorAll('section[aria-label="Totals"] > section')].find((x) => x.querySelector('h2')!.textContent === t)!;
    for (const t of ['Agents, now', 'Calls, last 7 days', 'Spend, last 7 days']) {
      expect(tile(t).querySelector('.wr-num')!.textContent).toBe('—');
      expect(tile(t).textContent).toContain('Couldn’t reach the engine');
      expect(tile(t).querySelector('.wr-split')).toBeNull();
    }
    expect(tile('People').querySelector('.wr-num')!.textContent).toBe('2');
    expect(tile('Fleets').querySelector('.wr-num')!.textContent).toBe('1');
  });

  it('Fleets: closed by default with its count; opened, the "All people" filter and the table (Fleet, Owner, Agents, Status, Spend)', () => {
    const mine = mineFor('owner');
    mine.org!.members[0] = { ...mine.org!.members[0], name: 'Olu Ade' };
    mine.org!.members[1] = { ...mine.org!.members[1], name: 'Ana Diaz' };
    mine.org!.fleets = [
      { ...mine.org!.fleets![0], label: 'Claims bots', entitlement: { plan: 'teams', status: 'active', maxAgents: 500 }, byStatus: { working: 2, paused: 1, idle: 4 }, lastHeartbeat: new Date(Date.now() - 5 * 60_000).toISOString() },
      { fleetId: 'fleet-ops', label: null, ownerUserId: 'u1', ownerEmail: 'owner@acme.test', exists: true, agentCount: 2, byStatus: { idle: 2 }, spend: { calls: 1500, inputTokens: 1, outputTokens: 1, costMicros: 500_000 } },
      { fleetId: 'fleet-new', label: null, ownerUserId: 'u1', ownerEmail: 'owner@acme.test', exists: false },
    ];
    render({ mine, windowDays: 30 });
    const head = el.querySelector('#org-fleets-button') as HTMLButtonElement;
    const row = head.closest('section')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(row.getAttribute('data-tone')).toBeNull();
    // Just the count: the tiles above carry agents, calls and spend.
    expect(head.textContent).toBe('›Fleets3 fleets');
    expect(row.querySelector('select')).toBeNull();
    act(() => head.click());
    const filter = row.querySelector('select[aria-label="Filter by person"]') as HTMLSelectElement;
    expect([...filter.options].map((o) => o.textContent)).toEqual(['All people', 'Ana Diaz', 'Olu Ade']);
    expect([...row.querySelectorAll('[role="columnheader"]')].map((c) => c.textContent)).toEqual(['Fleet', 'Owner', 'Agents', 'Status', 'Spend, 7 days']);
    const rows = () => [...row.querySelectorAll('[role="row"]')].slice(1);
    const cells = (r: Element) => [...r.querySelectorAll('[role="cell"]')].map((c) => c.textContent);
    // Seen in the last 15 minutes: what its agents are doing. Older or never: when it was last seen.
    expect(cells(rows()[0])).toEqual(['fleet-claims', 'Ana Diaz', '3', '2 working1 paused', '$2.00']);
    expect(rows()[0].querySelector('a')!.getAttribute('title')).toBe('fleet-claims · Claims bots · up to 500 agents');
    expect(rows()[0].querySelector('a')!.getAttribute('href')).toBe('/organization?tab=overview&w=30&fleet=fleet-claims');
    expect(rows()[0].querySelectorAll('[role="cell"]')[1].getAttribute('title')).toBe('ana@acme.test');
    expect(cells(rows()[1])).toEqual(['fleet-ops', 'Olu Ade', '2', 'Never seen', '$0.500']);
    expect(cells(rows()[2])).toEqual(['fleet-new', 'Olu Ade', 'No activity recorded on the engine yet']);
    act(() => { filter.value = 'u2'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rows().map((r) => cells(r)[0])).toEqual(['fleet-claims']);
    // Closed again: no filter.
    act(() => head.click());
    expect(row.querySelector('select')).toBeNull();
  });

  it('Fleets: Status names every status but idle, each with its dot, whatever the heartbeat age; all idle, live or when last seen', () => {
    const mine = mineFor('owner');
    const live = new Date(Date.now() - 60_000).toISOString();
    mine.org!.fleets = [{ ...mine.org!.fleets![0], agentCount: 4, byStatus: { idle: 1, handover_out: 2, resting: 1 }, lastHeartbeat: live }];
    render({ mine });
    act(() => (el.querySelector('#org-fleets-button') as HTMLButtonElement).click());
    const cell = () => el.querySelectorAll('#org-fleets-panel [role="row"]')[1].querySelectorAll('[role="cell"]')[3];
    expect(cell().textContent).toBe('1 resting2 handover out');
    expect([...cell().querySelectorAll('i')].map((i) => i.style.background)).toEqual(['var(--warn)', 'var(--chart-neutral)']);
    // An 8-day-old heartbeat still shows working agents: it's stamped only when a watch starts or a task ends.
    const reopen = (f: Partial<OrgFleetRow>) => {
      act(() => root!.unmount()); root = null;
      mine.org!.fleets = [{ ...mine.org!.fleets![0], ...f }];
      render({ mine });
      act(() => (el.querySelector('#org-fleets-button') as HTMLButtonElement).click());
    };
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString();
    reopen({ byStatus: { working: 4 }, lastHeartbeat: old });
    expect(cell().textContent).toBe('4 working');
    // All idle: "All idle" while seen in the last 15 minutes, else when it was last seen, or Never seen.
    reopen({ byStatus: { idle: 4 }, lastHeartbeat: live });
    expect(cell().textContent).toBe('All idle');
    reopen({ byStatus: { idle: 4 }, lastHeartbeat: old });
    expect(cell().textContent).toBe('Last seen 8 days ago');
    reopen({ byStatus: { idle: 4 }, lastHeartbeat: undefined });
    expect(cell().textContent).toBe('Never seen');
  });

  it('Fleets: a fleet listed under two owners counts once in the totals', () => {
    const mine = mineFor('owner');
    const f = { ...mine.org!.fleets![0], agentCount: 3, spend: { calls: 1000, inputTokens: 1, outputTokens: 1, costMicros: 1_000_000 } };
    mine.org!.fleets = [f, { ...f, ownerUserId: 'u1', ownerEmail: 'owner@acme.test' }];
    render({ mine });
    expect(el.querySelector('#org-fleets-button')!.textContent).toBe('›Fleets1 fleet');
    expect(tileText('Agents, now')).toMatch(/^Agents, now3/);
  });

  it('Departments: the closed line counts them and says, in amber, how many have no manager', () => {
    const none = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `Team ${i + 1}`, people: [], rules: 0 }));
    const head = () => el.querySelector('#org-departments-button')!.textContent;
    const tone = () => el.querySelector('#org-departments-button')!.closest('section')!.getAttribute('data-tone');
    for (const [n, says] of [[1, '1 department · 1 without a manager'], [3, '3 departments · 3 without a manager']] as const) {
      render({ mine: mineFor('owner'), departments: none(n) });
      expect(head()).toBe(`›Departments${says}`);
      expect(tone()).toBe('warn');
      expect([...el.querySelectorAll('#org-departments-panel button[aria-expanded]')].every((b) => b.textContent!.includes('No manager'))).toBe(true);
      act(() => root!.unmount());
      root = null;
    }
    render({ mine: mineFor('owner'), departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 0 }, ...none(1)] });
    expect(head()).toBe('›Departments2 departments · 1 without a manager');
    act(() => root!.unmount());
    root = null;
    render({ mine: mineFor('owner'), departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 0 }] });
    expect(head()).toBe('›Departments1 department');
    expect(tone()).toBeNull();
    act(() => root!.unmount());
    root = null;
    render({ mine: mineFor('owner'), departments: [] });
    expect(head()).toBe('›DepartmentsNo departments yet');
  });

  it('Departments opens by itself only while a department has no manager; closed when each has one', () => {
    const expanded = () => el.querySelector('#org-departments-button')!.getAttribute('aria-expanded');
    render({ mine: mineFor('owner'), departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: true }], rules: 0 }] });
    expect(expanded()).toBe('false');
    act(() => root!.unmount());
    root = null;
    render({ mine: mineFor('owner'), departments: [{ id: 'd1', name: 'Claims', people: [{ userId: 'u2', isManager: false }], rules: 0 }] });
    expect(expanded()).toBe('true');
    // Closed by hand, it stays closed.
    act(() => { (el.querySelector('#org-departments-button') as HTMLButtonElement).click(); });
    expect(expanded()).toBe('false');
  });

  it('Fleets: an org with none says so', () => {
    const mine = mineFor('owner');
    mine.org!.fleets = [];
    render({ mine });
    expect(el.querySelector('#org-fleets-button')!.textContent).toBe('›FleetsNo member has a fleet yet.');
  });

  it('Leave organization: one row with no chevron; Leave asks in a dialog, not window.confirm, and says what happened', async () => {
    const acts = await import('@/lib/organization-actions');
    vi.mocked(acts.leaveOrg).mockResolvedValue({ ok: true });
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    render({ mine: mineFor('owner') });
    const leave = [...el.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Leave organizationYour fleets stay yours and keep running.')!;
    expect(leave.querySelector('[aria-expanded]')).toBeNull();
    const btn = leave.querySelector('button.wr-btn--outline-bad') as HTMLButtonElement;
    expect(btn.textContent).toBe('Leave');
    act(() => btn.click());
    expect(confirm).not.toHaveBeenCalled();
    const dialog = () => leave.querySelector('dialog[open]');
    expect(dialog()!.textContent).toContain('Leave this organization?');
    act(() => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
    expect(dialog()).toBeNull();
    expect(acts.leaveOrg).not.toHaveBeenCalled();
    act(() => btn.click());
    await act(async () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Leave')!.click());
    expect(acts.leaveOrg).toHaveBeenCalled();
    expect(text()).toContain('You left the organization.');
    vi.mocked(acts.leaveOrg).mockResolvedValueOnce({ ok: false, error: 'An owner can’t leave.' });
    act(() => btn.click());
    await act(async () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Leave')!.click());
    expect(text()).toContain('An owner can’t leave.');
    vi.unstubAllGlobals();
  });

  it('shows nothing of People on the other tabs', () => {
    render({ mine: mineFor('owner'), tab: 'controls' });
    expect(text()).not.toContain('Fleets');
  });

  it('shows the not-in-an-organization panel instead of the tabs', () => {
    render({ mine: { membership: null, org: null, invitations: [] } });
    expect(text()).toContain("You're not part of an organization");
    expect(el.querySelector('nav[aria-label="Organization"]')).toBeNull();
  });
});

describe('org console, Overview', () => {
  const model = (provider: string, model: string, calls: number) => ({ provider, model, calls, costMicros: calls * 1000, maker: provider === 'openai' ? 'OpenAI' : 'Anthropic', servedFrom: provider === 'openai' ? 'OpenAI API' : 'Anthropic API', servedTag: 'fleet_setting' as const });
  const overview = (unavailable: string[] = [], extra: { truncated?: boolean; free?: boolean } = {}) => ({
    asOf: now, unavailable, fleet: null,
    register: [{ fleetId: 'fleet-claims', agentId: 'triage', status: 'in_use', riskRating: 'high' as const, decisionRole: null, lastTestedOn: null, evidenceCount: 0 }],
    fleets: unavailable.length ? [] : [{
      fleetId: 'fleet-claims', exists: true as const, truncated: !!extra.truncated, controls: [], agentKey: 'off' as const, packs: [],
      agents: [
        { agentId: 'triage', lastCallHour: '2026-12-12T09:00:00Z', models: [model('anthropic', 'claude-haiku-5-5', 30), model('openai', 'gpt-5.4', 10)] },
        { agentId: 'idle-bot', lastCallHour: null, models: [] },
        ...(extra.free ? [
          { agentId: 'local-llm', lastCallHour: '2026-12-12T08:00:00Z', models: [{ ...model('bedrock', 'llama-4', 20), maker: 'Open source', costMicros: 0 }] },
          { agentId: 'cached', lastCallHour: '2026-12-12T08:00:00Z', models: [{ ...model('anthropic', 'claude-haiku-5-5', 20), costMicros: 0 }] },
        ] : []),
      ],
    }],
  });

  it('shows totals, the map, every agent including idle ones, and the register risk (acceptance 2, 7)', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
    for (const s of ['Agents', 'Model providers', 'Where it runs', '2 not told', 'high-risk agent', 'Where they run, and which models they call', 'All agents', 'triage', 'idle-bot', 'No calls', 'Recent membership activity']) {
      expect(text()).toContain(s);
    }
    expect(text()).not.toContain('Coming next');
  });

  it('Breakdown’s closed line: an agent calling two providers counts once in the agents share, never the No calls bar', () => {
    const d = overview();
    const f = d.fleets[0] as Extract<(typeof d.fleets)[number], { exists: true }>;
    // Both called agents use Anthropic, one also OpenAI: Anthropic is 2 of the 3 agents, not 2 of the 3 bars' agents.
    f.agents = [...f.agents, { agentId: 'drafter', lastCallHour: '2026-12-12T09:00:00Z', models: [model('anthropic', 'claude-haiku-5-5', 5)] }];
    render({ mine: mineFor('owner'), tab: 'overview', data: d, overviewV2: true }, { closed: true });
    expect(el.querySelector('#org-breakdown-button')!.textContent).toBe('›BreakdownAnthropic 67% of agents · 2 providers');
  });

  it('Overview: Breakdown sized by calls or spend says its share of those; a search names itself in the table’s line', () => {
    const d = overview();
    render({ mine: mineFor('owner'), tab: 'overview', data: d, overviewV2: true });
    const line = () => el.querySelector('#org-breakdown-button')!.textContent;
    const sizeBy = (label: string) => act(() => [...el.querySelectorAll<HTMLButtonElement>('#org-breakdown-panel button')].find((b) => b.textContent === label)!.click());
    sizeBy('Calls');
    // triage: 30 Anthropic calls, 10 OpenAI.
    expect(line()).toBe('›BreakdownAnthropic 75% of calls · 2 providers');
    sizeBy('Spend');
    expect(line()).toMatch(/^›BreakdownAnthropic 75% of spend/);
    const search = el.querySelector<HTMLInputElement>('#org-agents input[type="search"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'tri');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.querySelector('#org-agents-row-button')!.textContent).toMatch(/ · matching “tri”$/);
  });

  it('the agent panel counts its fleet’s Alert only controls apart from enforced ones', () => {
    const d = overview();
    const ctl = (ruleType: string, mode: GovMode) => ({ ruleType, mode, rules: 1, blocked: 0, flagged: 0, changed: 0 });
    d.fleets[0] = { ...d.fleets[0], controls: [ctl('spend_cap', 'enforce'), ctl('model_allowlist', 'alert'), ctl('keyword', 'watch')] as never[] };
    render({ mine: mineFor('owner'), tab: 'overview', data: d });
    act(() => ([...el.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('triage')) as HTMLElement).click());
    expect(text()).toContain('1 enforced, 1 alert only');
  });

  it('links an agent to its fleet only for the fleet\'s owner (acceptance 9)', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
    const row = [...el.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('triage'))! as HTMLElement;
    act(() => row.click());
    // u1 doesn't own fleet-claims (u2 does): the panel names the owner instead of a link.
    expect(text()).toContain('Its owner, ana@acme.test, changes it in their fleet.');
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    act(() => root?.unmount()); root = null;
    // u2 owns it, but another fleet is open in this browser: /agents/triage would show that one.
    const openTriage = () => act(() => ([...el.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('triage')) as HTMLElement).click());
    fa.open = 'fleet-other';
    render({ mine: mineFor('owner'), tab: 'overview', data: overview(), viewerId: 'u2' });
    openTriage();
    expect(text()).toContain("It's in your fleet fleet-claims. Switch to that fleet to open it.");
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    act(() => root?.unmount()); root = null;
    // While the session check runs, which fleet is open isn't known: no link and no "Switch" note yet.
    fa.checking = true;
    render({ mine: mineFor('owner'), tab: 'overview', data: overview(), viewerId: 'u2' });
    openTriage();
    expect(text()).not.toContain('Switch to that fleet');
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    act(() => root?.unmount()); root = null;
    fa.checking = false;
    fa.open = 'fleet-claims';
    render({ mine: mineFor('owner'), tab: 'overview', data: overview(), viewerId: 'u2' });
    openTriage();
    expect(hrefs()).toContain('/agents/triage');
    // On the console host this browser's open fleet isn't visible (another site's storage): no link, say where.
    act(() => root?.unmount()); root = null;
    fa.idle = [];
    render({ mine: mineFor('owner'), tab: 'overview', data: overview(), viewerId: 'u2', consoleMode: true });
    openTriage();
    expect(text()).toContain("It's in your fleet fleet-claims. Open it in the WhiteRoom app with that fleet selected.");
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    // The console host has no /api/fleet: it isn't asked there.
    expect(fa.idle.length).toBeGreaterThan(0);
    expect(fa.idle.every(Boolean)).toBe(true);
    fa.open = null;
  });

  const btn = (match: (b: HTMLButtonElement) => boolean) => [...el.querySelectorAll('button')].find(match)!;
  const radio = (group: string, label: string) => [...el.querySelectorAll(`[role="radiogroup"][aria-label="${group}"] [role="radio"]`)].find((b) => b.textContent === label) as HTMLElement;

  it('traces a picked provider in the side panel, and the table follows', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('OpenAI,')).click());
    const panel = el.querySelector('.wr-org-detail')!.textContent!;
    for (const s of ['Model provider', 'OpenAI', 'Seen on calls through WhiteRoom', '1agent', 'By model', 'gpt-5.4']) expect(panel).toContain(s);
    expect(text()).toContain('Agents: OpenAI');
    // Changing what sizes the map drops the pick: it may have no weight under the new metric.
    act(() => radio('Size the map by', 'Spend').click());
    expect(text()).not.toContain('Agents: OpenAI');
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('OpenAI,')).click());
    act(() => btn((b) => b.textContent === 'Clear selection').click());
    expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Pick something to trace');
  });

  it('splits by fleet and by provider, each agent weighing 1 across its models', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
    act(() => radio('View', 'Providers').click());
    const rows = () => [...el.querySelectorAll('.wr-org-row')].map((r) => r.textContent!);
    // triage: 30 of 40 calls on Anthropic, 10 on OpenAI.
    expect(rows().find((r) => r.startsWith('Anthropic'))).toContain('75%');
    expect(rows().find((r) => r.startsWith('OpenAI'))).toContain('25%');
    act(() => radio('Size the map by', 'Spend').click());
    expect(rows().find((r) => r.startsWith('Anthropic'))).toContain('75%');
    act(() => radio('View', 'Fleets').click());
    expect(rows()[0]).toContain('fleet-claims');
    expect(rows()[0]).toContain('$0.04');
    act(() => btn((b) => b.classList.contains('wr-org-row')).click());
    // A fleet row opens the map for that fleet.
    expect(radio('View', 'Map').getAttribute('aria-checked')).toBe('true');
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent!.startsWith('fleet-claims')).getAttribute('aria-pressed')).toBe('true');
  });

  it('says when a fleet is capped, and filters to inferred agents', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview([], { truncated: true, free: true }) });
    expect(text()).toContain('has more agents than this page lists');
    act(() => btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'Inferred').click());
    const names = [...el.querySelectorAll('#org-agents [role="row"]')].map((r) => r.textContent!).filter((t) => !t.startsWith('Agent'));
    expect(names).toHaveLength(1);
    expect(names[0]).toContain('local-llm');
  });

  it('keeps a pick\'s facts whatever sizes the map', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview([], { free: true }) });
    act(() => radio('Size the map by', 'Spend').click());
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Anthropic,')).click());
    // cached's calls cost nothing, so the Spend map leaves it out; the pick still counts it.
    const panel = el.querySelector('.wr-org-detail')!.textContent!;
    expect(panel).toContain('2agents');
    expect(panel).toContain('50calls');
  });

  it('keeps recent membership activity as one closed row that points to People', () => {
    render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
    const row = el.querySelector('details')!;
    expect(row.open).toBe(false);
    expect(row.querySelector('summary')!.textContent).toContain('owner@acme.test');
    expect([...row.querySelectorAll('a')].map((x) => x.getAttribute('href'))).toEqual(['/organization?tab=people']);
  });

  it('says when a fleet is not available right now (acceptance 5)', () => {
    render({ mine: mineFor('admin'), tab: 'overview', data: overview(['fleet-claims']) });
    expect(text()).toContain('1 fleet is not available right now');
    // Not counted, not drawn as an empty fleet.
    expect(text()).toContain('0 agents in 0 fleets');
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent!.startsWith('fleet-claims')).textContent).toContain('not available');
    act(() => radio('View', 'Fleets').click());
    expect(el.querySelector('.wr-org-row')!.textContent).toContain('Not available right now');
  });

  describe('agent field (WR_ORG_OVERVIEW_V2)', () => {
    const RO = globalThis.ResizeObserver;
    // The live feed (F2): no engine here unless a test sets one; a 404 turns it off.
    const feed = { reply: null as null | ((n: number) => Response), n: 0 };
    beforeEach(() => {
      globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
      feed.reply = null; feed.n = 0;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url !== '/api/organization/activity') throw new Error(`unexpected fetch ${url}`);
        return feed.reply ? feed.reply(feed.n++) : new Response('{}', { status: 404 });
      }));
    });
    afterEach(() => { globalThis.ResizeObserver = RO; vi.unstubAllGlobals(); vi.useRealTimers(); });
    const tiles = () => [...el.querySelectorAll<HTMLButtonElement>('.wr-org-tile')];
    const type = (input: HTMLInputElement, value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    it('replaces the map with the field and the breakdown bars; flag off keeps the map', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      for (const s of ['Every agent, one square each', 'Breakdown', 'Pick a square or a group', 'All agents', 'triage', 'idle-bot']) expect(text()).toContain(s);
      expect(text()).not.toContain('Where they run, and which models they call');
      expect(tiles().map((t) => t.getAttribute('aria-label')!.split(',')[0]).sort()).toEqual(['idle-bot', 'triage']);
      expect(tiles().find((t) => t.title === 'triage')!.getAttribute('aria-label')).toContain('high risk');
      act(() => root?.unmount()); root = null;
      render({ mine: mineFor('owner'), tab: 'overview', data: overview() });
      expect(text()).toContain('Where they run, and which models they call');
      expect(tiles()).toHaveLength(0);
    });

    it('a group label opens the group in the side panel and filters the table; a square opens the agent', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      act(() => radio('Group by', 'Risk').click());
      act(() => btn((b) => b.classList.contains('wr-org-field__label') && b.textContent!.startsWith('High risk')).click());
      const panel = el.querySelector('.wr-org-detail')!.textContent!;
      for (const s of ['Risk', 'High risk', 'Show in table', 'Top by spend', 'triage']) expect(panel).toContain(s);
      expect(text()).toContain('Agents: High risk');
      expect(tiles().filter((t) => t.classList.contains('is-dim')).map((t) => t.title)).toEqual(['idle-bot']);
      act(() => tiles().find((t) => t.title === 'triage')!.click());
      expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Agent in fleet-claims');
    });

    it('searches the field and the table together', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      type(el.querySelector<HTMLInputElement>('.wr-org-field input[type="search"]')!, 'gpt');
      expect(tiles().filter((t) => !t.classList.contains('is-dim')).map((t) => t.title)).toEqual(['triage']);
      expect(el.querySelector<HTMLInputElement>('#org-agents input[type="search"]')!.value).toBe('gpt');
    });

    it('groups the table with the field, opens the first group, and toggles the rest', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      // One fleet: the table starts ungrouped.
      expect(el.querySelectorAll('.wr-org-grp')).toHaveLength(0);
      act(() => radio('Group the table by', 'Risk').click());
      const heads = () => [...el.querySelectorAll<HTMLButtonElement>('.wr-org-grp')];
      expect(heads().map((b) => [b.textContent!.replace(/[▾▸]/, '').split('1 agent')[0].trim(), b.getAttribute('aria-expanded')])).toEqual([['High risk', 'true'], ['Not rated', 'false']]);
      expect(heads()[0].textContent).toContain('1 high risk');
      act(() => heads()[1].click());
      expect(heads()[1].getAttribute('aria-expanded')).toBe('true');
      // The field follows the table's grouping.
      expect(radio('Group by', 'Risk').getAttribute('aria-checked')).toBe('true');
      act(() => radio('Group the table by', 'No grouping').click());
      expect(heads()).toHaveLength(0);
    });

    it('opens the first group again when a search hides every group the viewer opened', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      act(() => radio('Group the table by', 'Risk').click());
      const heads = () => [...el.querySelectorAll<HTMLButtonElement>('.wr-org-grp')];
      act(() => heads()[1].click()); // open Not rated
      act(() => heads()[0].click()); // close High risk
      expect(heads().map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
      type(el.querySelector<HTMLInputElement>('#org-agents input[type="search"]')!, 'triage');
      expect(heads().map((b) => b.getAttribute('aria-expanded'))).toEqual(['true']);
      // Search cleared: the viewer's own choice is back.
      type(el.querySelector<HTMLInputElement>('#org-agents input[type="search"]')!, '');
      expect(heads().map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
      // Closing every group on purpose stays closed.
      act(() => heads()[1].click());
      expect(heads().map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    });

    it('moves with arrow keys, Home and End inside a group, and Tab goes group by group', () => {
      const d = overview();
      const f = d.fleets[0] as Extract<(typeof d.fleets)[number], { exists: true }>;
      f.agents = [...f.agents, ...['a1', 'a2', 'a3'].map((agentId, i) => ({ agentId, lastCallHour: '2026-12-12T09:00:00Z', models: [model('anthropic', 'claude-haiku-5-5', 9 - i)] }))];
      render({ mine: mineFor('owner'), tab: 'overview', data: d, overviewV2: true });
      act(() => radio('Group by', 'Model provider').click());
      const key = (k: string, shift = false) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true })); });
      const at = () => { const a = document.activeElement as HTMLElement; return a.classList.contains('wr-org-tile') ? a.title : a.textContent!.split(/\d/)[0].trim(); };
      // Anthropic: triage (most spend) then a1, a2, a3; No calls: idle-bot.
      const first = tiles().find((t) => t.tabIndex === 0 && t.title === 'triage')!;
      act(() => first.focus());
      key('ArrowRight'); expect(at()).toBe('a1');
      key('End'); expect(at()).toBe('a3');
      key('Home'); expect(at()).toBe('triage');
      key('ArrowLeft'); expect(at()).toBe('triage');
      key('ArrowRight');
      // Tab: the next group's label, then its squares; Shift+Tab back.
      key('Tab'); expect(at()).toBe('No calls');
      key('Tab'); expect(at()).toBe('idle-bot');
      key('Tab', true); key('Tab', true); expect(at()).toBe('a1');
      // Out of the field both ways: Tab past the last stop, Shift+Tab before the first.
      key('Tab'); key('Tab'); key('Tab');
      expect(el.querySelector('.wr-org-field__draw')!.contains(document.activeElement)).toBe(false);
      expect(document.activeElement).not.toBe(document.body);
      act(() => btn((b) => b.classList.contains('wr-org-field__label')).focus());
      key('Tab', true);
      expect((document.activeElement as HTMLInputElement).placeholder).toBe('Find an agent or model');
    });

    it('Escape clears a pick', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      const label = btn((b) => b.classList.contains('wr-org-field__label'));
      act(() => label.click());
      expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Show in table');
      act(() => { label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Pick a square or a group');
    });

    it('live: says the calls in the last minute, pings a square on each new call, red when blocked', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
      const t0 = Date.parse('2026-12-12T10:00:00Z');
      vi.setSystemTime(t0);
      const at = (s: number) => new Date(t0 + s * 1000).toISOString();
      const row = (s: number, calls: number, blocked = 0) => ({ fleetId: 'fleet-claims', agentId: 'triage', at: at(s), calls, blocked });
      const recent = (s: number) => [{ fleetId: 'fleet-claims', agentId: 'triage', last: at(s) }];
      // First reply (at 15 s): history, not played; the 10 s bucket was filling. Second (30 s): the 20 s bucket, 2 calls, 1 blocked.
      feed.reply = (n) => Response.json(n === 0
        ? { asOf: at(15), buckets: [row(-10, 3)], recent: recent(-5) }
        : { asOf: at(34), buckets: [row(-10, 3), row(10, 4), row(20, 2, 1)], recent: recent(25) });
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(text()).toContain('Live · 3 calls in the last minute');
      const triage = () => tiles().find((t) => t.title === 'triage')!;
      expect(triage().dataset.ping).toBeUndefined();
      // The poll at 15 s, then its first pulse just after.
      await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
      expect(text()).toContain('Live · 9 calls in the last minute');
      // Only the 20 s bucket plays (the 10 s one was filling at load): blocked first, then the next 7.5 s on.
      expect(triage().dataset.ping).toBe('blocked');
      await act(async () => { await vi.advanceTimersByTimeAsync(7_500); });
      expect(triage().dataset.ping).toBe('call');
      // Activity colours by the feed now.
      act(() => radio('Colour by', 'Activity').click());
      expect(text()).toContain('Called in the last 5 minutes');
      expect(triage().classList.contains('is-glow')).toBe(true);
    });

    it('live: pauses on errors and stops for good when not allowed', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
      feed.reply = (n) => (n === 0 ? new Response('busy', { status: 503 }) : new Response('{}', { status: 403 }));
      render({ mine: mineFor('owner'), tab: 'overview', data: overview(), overviewV2: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(text()).toContain('Live paused · reconnecting');
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(text()).not.toContain('Live');
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
      expect(feed.n).toBe(2);
    });

    it('past 1,500 agents shows 120 a group and a "+N more" square that picks the group and goes to the table', () => {
      const d = overview();
      const f = d.fleets[0] as Extract<(typeof d.fleets)[number], { exists: true }>;
      f.agents = [...f.agents, ...Array.from({ length: 1600 }, (_, i) => ({ agentId: `bulk-${i}`, lastCallHour: '2026-12-12T09:00:00Z', models: [model('anthropic', 'claude-haiku-5-5', 1)] }))];
      const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
      const scroll = vi.fn();
      Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true, writable: true });
      try {
        render({ mine: mineFor('owner'), tab: 'overview', data: d, overviewV2: true });
        expect(tiles().filter((t) => !t.classList.contains('is-more'))).toHaveLength(120);
        const more = tiles().find((t) => t.classList.contains('is-more'))!;
        expect(more.textContent).toBe('+1482');
        // Reached by Tab: label, its squares' stop, then "+N more".
        act(() => btn((b) => b.classList.contains('wr-org-field__label')).focus());
        for (let i = 0; i < 2; i++) act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); });
        expect(document.activeElement).toBe(more);
        act(() => more.click());
        expect(text()).toContain('Agents: fleet-claims');
        expect(scroll).toHaveBeenCalled();
        // Again: keeps the pick rather than clearing it.
        act(() => tiles().find((t) => t.classList.contains('is-more'))!.click());
        expect(text()).toContain('Agents: fleet-claims');
      } finally {
        if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had);
        else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });
  });
});


describe('org console, a department’s manager (department managers MVP §3.2, test 1)', () => {
  const dana = (): Mine => {
    const m = mineFor('member');
    return {
      ...m,
      department: { id: 'd-claims', name: 'Claims' },
      org: {
        ...m.org!, usageWindowDays: 7, audit: null,
        members: [{ userId: 'u2', email: 'ana@acme.test', name: null, role: 'member', status: 'active', invitedAt: now, acceptedAt: now, fleetCount: 1 }],
        fleets: [{ fleetId: 'fleet-claims', label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: true, agentCount: 3, spend: { calls: 40, inputTokens: 1, outputTokens: 1, costMicros: 2_000_000 } }],
      },
    };
  };

  it('People and fleets: the four tabs, the department’s fleets and people, no member controls, no invited members, no org log', () => {
    render({ mine: dana() });
    expect(el.querySelector('h2')!.textContent).toBe('Claims · Department manager · Acme');
    for (const s of ['Overview', 'Controls', 'Risk and compliance', 'fleet-claims', 'ana@acme.test', 'Leave organization']) expect(text()).toContain(s);
    for (const s of ['Membership activity', 'Invite', 'owner@acme.test', 'invited']) expect(text()).not.toContain(s);
    expect(el.querySelector('select')).toBeNull();
    expect([...el.querySelectorAll('button')].some((b) => /Remove/.test(b.textContent ?? ''))).toBe(false);
    // Closed like everyone's, so the page opens calm; one click shows the fleets.
    expect(el.querySelector('#org-fleets-button')!.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#org-fleets-panel')!.hasAttribute('hidden')).toBe(true);
  });

  it('People and fleets: tiles over the department, and "People in Claims" read only (Person, Role)', () => {
    render({ mine: dana(), viewerId: 'u2' });
    const tile = (t: string) => [...el.querySelectorAll('section[aria-label="Totals"] > section')].find((x) => x.querySelector('h2')!.textContent === t)!;
    expect(tile('People').textContent).toBe('People1in Claims');
    expect(tile('Fleets').textContent).toBe('Fleets1owned by 1 person');
    // People and Fleets have no bar and no Table view.
    for (const t of ['People', 'Fleets']) {
      expect(tile(t).querySelector('.wr-split')).toBeNull();
      expect(tile(t).querySelector('button')).toBeNull();
    }
    expect(tile('Calls, last 7 days').querySelector('.wr-num')!.textContent).toBe('40');
    const card = el.querySelector('#org-people')!;
    expect(card.querySelector('h2')!.textContent).toBe('People in Claims');
    expect([...card.querySelectorAll('[role="columnheader"]')].map((c) => c.textContent)).toEqual(['Person', 'Role']);
    expect(card.querySelectorAll('[role="row"]')[1].textContent).toBe('ana@acme.test (you)Manager');
    // The tiles carry the count; the join date is the name's tooltip.
    expect(card.querySelector('.wr-panel__count')).toBeNull();
    expect(card.querySelectorAll('[role="row"]')[1].querySelector('[title*="Joined "]')).not.toBeNull();
  });

  it('Controls: the Department rules page for Claims, as its manager, with no way to the org’s Controls', () => {
    const data = { asOf: now, unavailable: [], fleet: null, register: [], fleets: [{ fleetId: 'fleet-claims', exists: true as const, truncated: false, agentKey: 'watch' as const, controls: [], packs: [], agents: [] }] };
    const baseline = {
      rules: [], excluded: [], statuses: [], changes: [], readAt: now, departmentsOn: true as const,
      departments: [{ id: 'd-claims', name: 'Claims', people: 1, rules: [] }], fleetDepartment: { 'fleet-claims': 'd-claims' },
    };
    render({ mine: dana(), tab: 'controls', data, baseline, department: 'd-claims' });
    expect(text()).toContain('Claims · Department manager · 1 person · 1 fleet');
    expect(text()).toContain('Fleets in Claims');
    expect(text()).toContain('The stricter rule applies.');
    expect(text()).not.toContain('Back to org Controls');
    expect(text()).not.toContain('Org baseline');
  });

  it('an invitation, with departments on, names the department’s manager among who sees what’s shared', () => {
    const mine = { ...mineFor('member'), invitations: [{ orgId: 'o2', orgName: 'Globex', role: 'member' as const, invitedBy: null, invitedAt: now }] };
    render({ mine, departmentsOn: true });
    expect(text()).toContain('Joining lets org owners, admins and your department’s manager see the agent fleets you own');
    act(() => root?.unmount()); root = null;
    render({ mine });
    expect(text()).toContain("Joining lets the organization's owners and admins see the agent fleets you own");
  });
});

describe('org console, Controls and Risk', () => {
  const ctl = (ruleType: string, mode: GovMode, rules: number, blocked = 0, flagged = 0, changed = 0) => ({ ruleType, mode, rules, blocked, flagged, changed });
  const reg = (agentId: string, r: Partial<{ riskRating: string | null; lastTestedOn: string | null; evidenceCount: number; decisionRole: string | null }> = {}) =>
    ({ fleetId: 'fleet-claims', agentId, status: 'in_use', riskRating: null, decisionRole: null, lastTestedOn: null, evidenceCount: 0, ...r });
  const data = () => ({
    asOf: now, unavailable: [], fleet: null,
    register: [
      reg('triage', { riskRating: 'high', lastTestedOn: '2026-12-01', evidenceCount: 2, decisionRole: 'automates' }),
      reg('fraud', { riskRating: 'high' }),
      reg('notes', { riskRating: 'low' }),
      reg('draft'),
    ],
    fleets: [{
      fleetId: 'fleet-claims', exists: true as const, truncated: false, agentKey: 'watch' as const,
      controls: [ctl('keyword', 'enforce', 3, 12, 4), ctl('send_limit', 'watch', 1, 0, 2), ctl('outside_then_send', 'off', 0), ctl('model_route', 'enforce', 1, 0, 0, 9), ctl('tool_list', 'watch', 2, 0, 1)],
      packs: [{ packId: 'insurance', regulations: [{ id: 'naic', name: 'NAIC AI model bulletin' }, { id: 'co', name: 'Colorado SB21-169' }], notApplying: { notes: ['co'] } }],
      agents: [{ agentId: 'triage', lastCallHour: '2026-12-12T09:00:00Z', models: [] }, { agentId: null, lastCallHour: '2026-12-12T09:00:00Z', models: [] }],
    }],
  });
  const btn = (match: (b: HTMLButtonElement) => boolean) => [...el.querySelectorAll('button')].find(match)!;

  it('grids each control by fleet with the Controls page labels, and lists those off where a regulation applies', () => {
    render({ mine: mineFor('owner'), tab: 'controls', data: data() });
    for (const s of ['Controls on', 'Calls blocked', 'Off where a regulation applies', 'Spend cap', 'Keywords', 'Data sending', 'Data deletion', 'Model routing', 'Tool list', 'One key per agent', 'What the controls caught']) {
      expect(text()).toContain(s);
    }
    // Spend cap and Data deletion are off in a fleet a regulation applies to; the side panel lists both.
    const side = () => el.querySelector('#org-ctl-side')!.textContent!;
    expect(side()).toContain('Spend cap');
    expect(side()).toContain('Data deletion');
    expect(btn((b) => b.getAttribute('aria-label') === 'Spend cap in fleet-claims: Off, regulated')).toBeTruthy();
    // Data sending: the stronger of its two rule types.
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Data sending in fleet-claims')).click());
    expect(side()).toContain('Data sending: Watch');
    expect(side()).toContain('Its owner, ana@acme.test, changes it in their fleet.');
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Model routing in fleet-claims')).click());
    expect(side()).toContain('9routed');
    // Read only, and nothing points at the fleet API (acceptance 9).
    expect(hrefs().filter((u) => !u.startsWith('/organization'))).toEqual([]);
  });

  it('links "Change it in the fleet" only for the owner with that fleet open', () => {
    fa.open = 'fleet-claims';
    render({ mine: mineFor('owner'), tab: 'controls', data: data(), viewerId: 'u2' });
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Keywords in fleet-claims')).click());
    expect(hrefs()).toContain('/controls');
    act(() => root?.unmount()); root = null;
    render({ mine: mineFor('owner'), tab: 'controls', data: data(), viewerId: 'u2', consoleMode: true });
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Keywords in fleet-claims')).click());
    expect(text()).toContain('Change it in the WhiteRoom app with that fleet selected.');
    expect(hrefs()).not.toContain('/controls');
    fa.open = null;
  });

  it('shows risk tiles, the heat grid, regulations and the gap list (acceptance 10, UI side)', () => {
    render({ mine: mineFor('owner'), tab: 'risk', data: data() });
    for (const s of ['High risk', 'Not rated', 'Evidence on file', '50%', 'Gaps', 'Risk rating by fleet', 'Regulations that apply', 'NAIC AI model bulletin', 'Colorado SB21-169']) {
      expect(text()).toContain(s);
    }
    const rows = () => [...el.querySelectorAll('#org-risk-list [role="row"]')].map((r) => r.textContent!).filter((t) => !t.startsWith('Agent'));
    // With a gap by default: fraud (high, never tested) and draft (not rated). Unnamed calls never appear.
    expect(rows().map((r) => r.split('fleet-claims')[0])).toEqual(['fraud', 'draft']);
    expect(text()).not.toContain('Unnamed agent');
    // notes is marked not-here for Colorado: that regulation lists 3 agents, NAIC all 4 named ones.
    expect(btn((b) => b.textContent!.startsWith('Colorado')).textContent).toContain('3 agents');
    expect(btn((b) => b.textContent!.startsWith('NAIC')).textContent).toContain('4 agents');
    act(() => btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'All').click());
    expect(rows()).toHaveLength(4);
    // Riskiest first, then longest untested: fraud (never) before triage.
    expect(rows().map((r) => r.split('fleet-claims')[0])).toEqual(['fraud', 'triage', 'draft', 'notes']);
    expect(rows()[1]).toContain('Automates');
    // Each agent opens on Overview, in its fleet.
    expect(hrefs()).toContain('/organization?tab=overview&fleet=fleet-claims&agent=triage');
    act(() => btn((b) => b.getAttribute('aria-label') === 'fleet-claims, Low: 1').click());
    expect(rows().map((r) => r.split('fleet-claims')[0])).toEqual(['notes']);
  });

  const twoFleets = () => {
    const d = data();
    const other = { ...d.fleets[0], fleetId: 'fleet-ops', agentKey: 'off' as const, packs: [], controls: [ctl('spend_cap', 'watch', 1, 0, 1)], agents: [{ agentId: 'router', lastCallHour: null, models: [] }] };
    return { ...d, fleets: [...d.fleets, other], unavailable: ['fleet-gone'], register: [...d.register, { ...reg('router', { riskRating: 'low' }), fleetId: 'fleet-ops' }] };
  };
  const orgWith = () => {
    const mine = mineFor('owner');
    const row = (fleetId: string) => ({ fleetId, label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: true });
    mine.org = { ...mine.org!, fleets: [mine.org!.fleets![0], row('fleet-ops'), row('fleet-gone')] };
    return mine;
  };
  const chip = (label: string) => btn((b) => b.classList.contains('wr-org-chip') && b.textContent!.startsWith(label));

  it('Controls: names fleets by id, not a shared label, and shows Alert only apart from Enforce', () => {
    const mine = orgWith();
    // Every member's sign-in fleet has the same label: it can't tell fleets apart.
    mine.org = { ...mine.org!, fleets: mine.org!.fleets!.map((f) => ({ ...f, label: 'Provisioned at sign-in' })) };
    const d = twoFleets();
    d.fleets[1] = { ...d.fleets[1], controls: [ctl('spend_cap', 'alert', 1, 0, 30)] } as typeof d.fleets[1];
    render({ mine, tab: 'controls', data: d });
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent)).toEqual(['Control', 'fleet-claims', 'fleet-ops', 'fleet-gone']);
    expect(chip('fleet-ops')).toBeTruthy();
    const cell = btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Spend cap in fleet-ops'));
    expect(cell.getAttribute('aria-label')).toContain('Alert only');
    expect(text()).toMatch(/\d+ enforced · 1 alert only · \d+ watching/);
    act(() => cell.click());
    expect(el.querySelector('#org-ctl-side')!.textContent).toContain('Alert only: matching calls go through, and the fleet is alerted.');
  });

  it('Controls: switches the window by URL, filters to one fleet, and says when a fleet is not available', () => {
    render({ mine: orgWith(), tab: 'controls', data: twoFleets() });
    expect(el.querySelectorAll('thead th').length).toBe(4);
    expect(text()).toContain('Not available');
    expect(chip('fleet-gone').textContent).toContain('not available');
    act(() => ([...el.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '30 days') as HTMLElement).click());
    expect(nav.push).toHaveBeenLastCalledWith('/organization?tab=controls&w=30');
    act(() => chip('fleet-ops').click());
    expect([...el.querySelectorAll('thead th')].map((t) => t.textContent)).toEqual(['Control', 'fleet-ops']);
    act(() => ([...el.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '24 hours') as HTMLElement).click());
    expect(nav.push).toHaveBeenLastCalledWith('/organization?tab=controls&w=1&fleet=fleet-ops');
    // fleet-ops has no pack: nothing is off where a regulation applies there.
    expect(el.querySelector('#org-ctl-side')!.textContent).toContain('No core control is off');
    act(() => chip('All fleets').click());
    // The grid is closed; the amber tile opens it on the list of gaps.
    const grid = el.querySelector('#org-controls-grid-button')!;
    expect(grid.getAttribute('aria-expanded')).toBe('false');
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    const scroll = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true, writable: true });
    onTestFinished(() => {
      if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
    act(() => btn((b) => b.classList.contains('wr-org-alert')).click());
    expect(grid.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('#org-ctl-side')!.textContent).toContain('Off where a regulation applies');
    expect(scroll).toHaveBeenCalledTimes(1);
    // Pressed again with the grid open and nothing picked: it still brings the list into view.
    act(() => btn((b) => b.classList.contains('wr-org-alert')).click());
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('Controls: with no fleet to read, the closed grid says it couldn’t load, in amber', () => {
    render({ mine: orgWith(), tab: 'controls', data: { ...twoFleets(), fleet: 'fleet-gone' } });
    const grid = el.querySelector('#org-controls-grid-button')!;
    expect(grid.textContent).toBe('›Each control, in each fleetCouldn’t load controls');
    expect(grid.closest('section')!.getAttribute('data-tone')).toBe('warn');
  });

  it('Risk: a fleet that is not available says so in the heat grid, not a row of empty cells', () => {
    render({ mine: orgWith(), tab: 'risk', data: { ...twoFleets(), fleet: 'fleet-gone' } });
    const row = [...el.querySelectorAll('.wr-org-heat tbody tr')].map((r) => r.textContent);
    expect(row).toEqual(['fleet-goneNot available right now']);
    expect(el.querySelectorAll('.wr-org-heat__cell').length).toBe(0);
    expect(text()).toContain('in 0 fleets');
  });

  it('Risk: filters to one fleet and pages past 10 with Show all', () => {
    const d = twoFleets();
    const many = Array.from({ length: 12 }, (_, i) => ({ ...reg(`bot-${String(i).padStart(2, '0')}`), fleetId: 'fleet-ops' }));
    render({ mine: orgWith(), tab: 'risk', data: { ...d, register: [...d.register, ...many] } });
    const rows = () => [...el.querySelectorAll('#org-risk-list [role="row"]')].map((r) => r.textContent!).filter((t) => !t.startsWith('Agent'));
    // With a gap: fraud and draft in claims, 12 unrated bots in ops; the first 10 show.
    expect(rows()).toHaveLength(10);
    expect(text()).toContain('Showing 10 of 14');
    act(() => btn((b) => b.textContent === 'Show all 14').click());
    expect(rows()).toHaveLength(14);
    act(() => btn((b) => b.textContent === 'Show fewer').click());
    expect(rows()).toHaveLength(10);
    act(() => chip('fleet-claims').click());
    expect(rows().map((r) => r.split('fleet-claims')[0])).toEqual(['fraud', 'draft']);
    expect(text()).toContain('Agents in fleet-claims with a gap');
  });

  it('Risk: each tile and pick sets the list, and Clear pick or a filter change starts it over', () => {
    render({ mine: mineFor('owner'), tab: 'risk', data: data() });
    const rows = () => [...el.querySelectorAll('#org-risk-list [role="row"]')].map((r) => r.textContent!).filter((t) => !t.startsWith('Agent')).map((t) => t.split('fleet-claims')[0]);
    const title = () => el.querySelector('#org-risk-list .wr-panel__title')!.textContent!;
    const tile = (label: string) => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith(`${label}:`));
    act(() => tile('Not rated').click());
    expect(title()).toContain('Not rated agents');
    expect(rows()).toEqual(['draft']);
    act(() => btn((b) => b.textContent === 'Clear pick').click());
    expect(rows()).toHaveLength(4);
    // Evidence on file is a figure only: the High risk tile lists those agents.
    expect([...el.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') ?? '').startsWith('Evidence on file'))).toBe(false);
    act(() => tile('High risk').click());
    expect(title()).toContain('Agents: high risk');
    expect(rows()).toEqual(['fraud', 'triage']);
    // A regulation pick, then a filter: the pick stays, the filter narrows it.
    act(() => btn((b) => b.textContent!.startsWith('Colorado')).click());
    expect(title()).toContain('Agents under Colorado SB21-169');
    act(() => btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'With a gap').click());
    expect(title()).toContain('Agents under Colorado SB21-169 with a gap');
    expect(rows()).toEqual(['fraud', 'draft']);
    act(() => tile('Gaps').click());
    expect(title()).toContain('Agents with a gap');
    expect(text()).not.toContain('Clear pick');
  });

  it('opens on High risk from ?show=high, and Overview opens an agent from ?agent=', () => {
    render({ mine: mineFor('owner'), tab: 'risk', data: data(), show: 'high' });
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'High risk').getAttribute('aria-pressed')).toBe('true');
    // A link to ?show=all while already on the tab (same page, new params) takes effect.
    act(() => root!.render(h(OrgConsoleView, { mine: mineFor('owner'), viewerId: 'u1', consoleMode: false, tab: 'risk', windowDays: 7, data: data(), show: 'all' })));
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'All').getAttribute('aria-pressed')).toBe('true');
    act(() => root?.unmount()); root = null;
    render({ mine: mineFor('owner'), tab: 'overview', data: { ...data(), fleet: 'fleet-claims' }, agent: 'triage' });
    expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Agent in fleet-claims');
    // ?fleet= alone opens no agent, even though the fleet has unnamed calls (agentId null).
    act(() => root?.unmount()); root = null;
    render({ mine: mineFor('owner'), tab: 'overview', data: { ...data(), fleet: 'fleet-claims' } });
    expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Pick something to trace');
  });

  describe('the collapsed view', () => {
    const low = () => ({ ...data(), register: data().register.map((r) => ({ ...r, riskRating: r.riskRating === 'high' ? 'low' : r.riskRating })) });

    it('Overview: Breakdown and the agent table are closed rows saying their value; the table opens on ?agent= and "Show these agents"', () => {
      render({ mine: mineFor('owner'), tab: 'overview', data: data(), overviewV2: true }, { closed: true });
      expect(expanded('org-breakdown')).toBe('false');
      // These agents made no calls: the line never leads with the No calls bar.
      expect(el.querySelector('#org-breakdown-button')!.textContent).toBe('›BreakdownNothing to show for this window');
      expect(expanded('org-agents-row')).toBe('false');
      expect(el.querySelector('#org-agents-row-button')!.textContent).toMatch(/^›All agents\d+ agents? · \d+ high risk$/);
      expect(el.querySelector('[role="row"]')).toBeNull();
      // "Show these agents" (agents not told where they run) opens the table.
      act(() => btn((b) => b.textContent?.includes('Show these agents') ?? false).click());
      expect(expanded('org-agents-row')).toBe('true');
      // Filtered: the line names the filter, so its count never reads as every agent.
      expect(el.querySelector('#org-agents-row-button')!.textContent).toMatch(/ · Not told yet$/);
      act(() => root?.unmount()); root = null;
      render({ mine: mineFor('owner'), tab: 'overview', data: { ...data(), fleet: 'fleet-claims' }, agent: 'triage' }, { closed: true });
      expect(expanded('org-agents-row')).toBe('true');
    });

    it('Overview: a group pick in the field opens the agent table; closed by hand, "Show in table" opens it again', () => {
      const scroll = vi.fn();
      const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
      Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true, writable: true });
      try {
        render({ mine: mineFor('owner'), tab: 'overview', data: data(), overviewV2: true }, { closed: true });
        expect(expanded('org-agents-row')).toBe('false');
        act(() => btn((b) => b.classList.contains('wr-org-field__label')).click());
        expect(expanded('org-agents-row')).toBe('true');
        act(() => (el.querySelector('#org-agents-row-button') as HTMLButtonElement).click());
        expect(expanded('org-agents-row')).toBe('false');
        act(() => btn((b) => b.textContent === 'Show in table').click());
        expect(expanded('org-agents-row')).toBe('true');
        expect(scroll).toHaveBeenCalled();
      } finally {
        if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had); else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    it('Controls: the caught line leaves out "most by" when nothing was caught', () => {
      expect(controlsCaughtLine([{ r: { label: 'Spend cap' }, c: { blocked: 0, flagged: 0 } }], 'last 7 days')).toBe('0 blocked · 0 flagged · last 7 days');
      expect(controlsCaughtLine([{ r: { label: 'Spend cap' }, c: { blocked: 2, flagged: null } }, { r: { label: 'Keywords' }, c: { blocked: 1, flagged: 4 } }], 'last 24 hours')).toBe('3 blocked · 4 flagged · most by Keywords · last 24 hours');
    });

    it('Risk: with no regulation, the Regulations line says None yet and the row has no By agent caption', () => {
      const none = { ...data(), fleets: data().fleets.map((f) => ({ ...f, packs: [] })) };
      render({ mine: mineFor('owner'), tab: 'risk', data: none });
      expect(el.querySelector('#org-risk-regs-button')!.textContent).toBe('›Regulations that applyNone yet');
      expect(el.querySelector('#org-risk-regs-panel')!.textContent).not.toContain('By agent, from each fleet');
      expect(el.querySelector('#org-risk-regs-panel')!.textContent).toContain('no regulation applies yet');
    });

    it('Controls: What the controls caught is a closed row with its totals in one line', () => {
      render({ mine: mineFor('owner'), tab: 'controls', data: data() }, { closed: true });
      expect(expanded('org-controls-caught')).toBe('false');
      expect(el.querySelector('#org-controls-caught-button')!.textContent).toBe('›What the controls caught12 blocked · 7 flagged · most by Keywords · last 7 days');
    });

    it('Risk: the grid opens only while an agent is high risk; Regulations starts closed', () => {
      render({ mine: mineFor('owner'), tab: 'risk', data: data() }, { closed: true });
      expect(expanded('org-risk-grid')).toBe('true');
      expect(expanded('org-risk-regs')).toBe('false');
      expect(el.querySelector('#org-risk-regs-button')!.textContent).toMatch(/^›Regulations that apply2 regulations apply · /);
      act(() => root?.unmount()); root = null;
      render({ mine: mineFor('owner'), tab: 'risk', data: low() }, { closed: true });
      expect(expanded('org-risk-grid')).toBe('false');
      expect(el.querySelector('#org-risk-grid-button')!.textContent).toContain('from agent registers');
    });
  });
});

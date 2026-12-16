// @vitest-environment happy-dom
// Rev 8 step 3: the sidebar's Compliance checks item (Readiness), shown from
// what the fleet can use (section 3, "Which items show"). One packs_get per
// fleet, shared with the page. Shown for the owner when a pack is offered,
// on or off, on any plan, and when the read failed; hidden while the read is
// out, when nothing is offered, and for anyone who isn't the owner; always
// shown on the page itself (a reviewer's link).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ path: '/home' }));
const auth = vi.hoisted(() => ({ shared: { status: 'authenticated', fleetId: 'f1' } as { status: string; fleetId: string | null } | null }));
const api = vi.hoisted(() => ({ packsGet: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/lib/organization-actions', () => ({ myOrganizationSummary: async () => null }));
vi.mock('@/hooks/useFleetAuth', () => ({ useSharedFleetAuth: () => auth.shared }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), packsGet: api.packsGet }));

const { Sidebar } = await import('@/components/Sidebar');
const { NAV, navFor } = await import('@/components/nav-items');
const { complianceShown, forgetSessionFleet } = await import('@/hooks/useNavCaps');
const { forgetPacks } = await import('@/hooks/usePacks');
const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { SAMPLE_PACKS } = await import('@/app/dev/industry/sample');

const PACKS = (fleetId = 'f1', on = SAMPLE_PACKS.on) => ({ ...SAMPLE_PACKS, fleetId, on });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  forgetPacks(); api.packsGet.mockReset(); nav.path = '/home';
  auth.shared = { status: 'authenticated', fleetId: 'f1' };
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
// Outside a fleet session the nav asks /api/fleet/session; here it has no session (401), so the stored fleet is used.
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 }))); forgetSessionFleet(); });
afterEach(() => { act(() => root.unmount()); el.remove(); localStorage.clear(); vi.unstubAllGlobals(); });

const render = async () => { await act(async () => { root.render(h(Sidebar)); }); await flush(); };
const item = () => el.querySelector<HTMLAnchorElement>('a[href="/compliance"]');
const labels = () => [...el.querySelectorAll('nav[aria-label="Pages"] a')].map((a) => a.textContent);

describe('the nav item’s rule', () => {
  it('shows for a pack offered or a failed read, and on the page itself', () => {
    expect(complianceShown({ kind: 'ok', data: PACKS() }, false)).toBe(true);
    expect(complianceShown({ kind: 'error' }, false)).toBe(true);
    expect(complianceShown({ kind: 'loading' }, false)).toBe(false);
    expect(complianceShown({ kind: 'hidden' }, false)).toBe(false);
    expect(complianceShown({ kind: 'hidden', unsure: true }, false)).toBe(false);
    for (const k of [{ kind: 'loading' }, { kind: 'hidden' }] as const) expect(complianceShown(k, true)).toBe(true);
  });

  it('Business case sits last under Monitor, only where the planner is on', () => {
    const monitor = (on: boolean) => navFor({ compliance: true, dataRisk: true, businessCase: on }).find((g) => g.group === 'Monitor')!.items.map((i) => [i.label, i.href]);
    expect(monitor(true)).toEqual([['Performance and Cost', '/performance'], ['Audit', '/runs'], ['Business case', '/business-case']]);
    expect(monitor(false)).toEqual([['Performance and Cost', '/performance'], ['Audit', '/runs']]);
  });

  it('leaves the items out, and the empty Risk and Compliance heading with them', () => {
    const off = navFor({ compliance: false, dataRisk: false, businessCase: true });
    expect(off.map((g) => g.group)).toEqual([null, 'Monitor', 'Setup']);
    expect(navFor({ compliance: false, dataRisk: true, businessCase: true }).find((g) => g.group === 'Risk and Compliance')!.items.map((i) => i.key)).toEqual(['dataRisk']);
    expect(navFor({ compliance: true, dataRisk: true, businessCase: true })).toEqual(NAV);
    // Data and Risk is first in the group (nav-data-risk.test.ts).
    expect(NAV.find((g) => g.group === 'Risk and Compliance')!.items.map((i) => [i.label, i.href])).toEqual([['Data and Risk', '/data-risk'], ['Compliance checks', '/compliance']]);
    // Sandbox sits in Setup, first.
    expect(NAV.find((g) => g.group === 'Setup')!.items.map((i) => i.label)).toEqual(['Sandbox', 'Fleet key', 'Settings']);
  });
});

describe('the sidebar, per state', () => {
  it('owner, pack offered and on: Compliance checks under Risk and Compliance, after Data and Risk, with its tip', async () => {
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    expect(api.packsGet).toHaveBeenCalledWith('f1');
    expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Data and Risk', 'Compliance checks', 'Sandbox', 'Fleet key', 'Settings']);
    expect(item()!.title).toBe('Each agent against your industry’s checks, and its sign-off');
  });

  it('owner, offered and off: shown, so the owner can turn it on', async () => {
    api.packsGet.mockResolvedValue(PACKS('f1', []));
    await render();
    expect(item()).not.toBeNull();
  });

  it('Free plan: shown (packs_get isn’t plan-gated); the page says what the plan allows', async () => {
    // A Free owner's packs_get answers as any owner's; pack_status carries the plan line.
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    expect(item()).not.toBeNull();
  });

  it('not offered (no packs shipped, or an older engine): hidden', async () => {
    api.packsGet.mockResolvedValue({ ...PACKS(), available: [], on: [] });
    await render();
    expect(item()).toBeNull();
    forgetPacks();
    api.packsGet.mockResolvedValue(null);
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render();
    expect(item()).toBeNull();
    expect(labels()).toContain('Sandbox');
  });

  it('read failed: shown, so the page can say what went wrong', async () => {
    api.packsGet.mockRejectedValue(new WhiteRoomApiError('HTTP 503', 503));
    await render();
    expect(item()).not.toBeNull();
  });

  it('phone: More opens this same panel, so a hidden item is hidden there too', async () => {
    api.packsGet.mockRejectedValue(new ControlDeniedError('Only the fleet’s owner can do this.'));
    await render();
    const { PhoneTabBar } = await import('@/components/PhoneTabBar');
    const bar = document.createElement('div'); document.body.appendChild(bar);
    const barRoot = createRoot(bar);
    await act(async () => { barRoot.render(h(PhoneTabBar, { menuOpen: true, onMore: () => {} })); });
    const panel = bar.querySelector('button[aria-controls]')!.getAttribute('aria-controls')!;
    expect(el.querySelector(`#${panel}`)).not.toBeNull();
    expect(el.querySelector(`#${panel} a[href="/compliance"]`)).toBeNull();
    act(() => barRoot.unmount()); bar.remove();
  });

  it('read not finished: hidden until it settles', async () => {
    let answer!: (v: unknown) => void;
    api.packsGet.mockReturnValue(new Promise((r) => { answer = r; }));
    await render();
    expect(item()).toBeNull();
    await act(async () => { answer(PACKS()); });
    await flush();
    expect(item()).not.toBeNull();
  });

  it('a reviewer or a fleet-key session (not the owner): hidden, but kept on the page itself', async () => {
    api.packsGet.mockRejectedValue(new ControlDeniedError('Only the fleet’s owner can do this.'));
    await render();
    expect(item()).toBeNull();
    nav.path = '/compliance';
    await render();
    expect(item()!.getAttribute('aria-current')).toBe('page');
  });

  it('signed out, or the session not checked yet: nothing is read and the item is hidden', async () => {
    auth.shared = { status: 'checking', fleetId: null };
    await render();
    expect(api.packsGet).not.toHaveBeenCalled();
    expect(item()).toBeNull();
    api.packsGet.mockRejectedValue(new WhiteRoomApiError('HTTP 401', 401));
    auth.shared = { status: 'authenticated', fleetId: 'f1' };
    await render();
    expect(item()).toBeNull();
  });

  it('outside a fleet session (Fleet key, Organization): the fleet last signed in to', async () => {
    auth.shared = null;
    localStorage.setItem('wr_fleet', 'f7');
    api.packsGet.mockResolvedValue(PACKS('f7'));
    await render();
    expect(api.packsGet).toHaveBeenCalledWith('f7');
    expect(item()).not.toBeNull();
  });

  it('switching fleet: hidden while the new fleet’s read is out, never the last fleet’s answer', async () => {
    api.packsGet.mockResolvedValueOnce(PACKS('f1'));
    await render();
    expect(item()).not.toBeNull();
    let answer!: (v: unknown) => void;
    api.packsGet.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    auth.shared = { status: 'authenticated', fleetId: 'f2' };
    await render();
    expect(api.packsGet).toHaveBeenLastCalledWith('f2');
    expect(item()).toBeNull();
    await act(async () => { answer({ ...PACKS('f2'), available: [], on: [] }); });
    await flush();
    expect(item()).toBeNull();
  });

  it('shares one read with the page: a second mount for the same fleet reads nothing more', async () => {
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render();
    expect(api.packsGet).toHaveBeenCalledOnce();
    expect(item()).not.toBeNull();
  });
});

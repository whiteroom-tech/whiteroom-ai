// @vitest-environment happy-dom
// Rev 8 step 6: the sidebar's Data and Risk item (first in Risk and
// Compliance, before Compliance checks). Owners only, with or without a pack, on any plan;
// hidden while the packs read is out and for anyone the dashboard refused;
// always shown on the page itself. No other item moves, and the nav starts
// none of the page's reads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ path: '/home' }));
const auth = vi.hoisted(() => ({ shared: { status: 'authenticated', fleetId: 'f1' } as { status: string; fleetId: string | null } | null }));
const api = vi.hoisted(() => ({ packsGet: vi.fn(), agentFootprint: vi.fn(), fleetReport: vi.fn(), agentNamesGet: vi.fn() }));
const actions = vi.hoisted(() => ({ checkDataRiskAccess: vi.fn(), loadFleetRegisterSummary: vi.fn(), loadRiskInputs: vi.fn(), loadAgentRegister: vi.fn(), saveAgentRegister: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/entitlements', () => ({ resolvePlan: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/lib/organization-actions', () => ({ myOrganizationSummary: async () => null }));
vi.mock('@/hooks/useFleetAuth', () => ({ useSharedFleetAuth: () => auth.shared }));
vi.mock('@/lib/agent-register-actions', () => actions);
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), ...api }));

const { Sidebar } = await import('@/components/Sidebar');
const { ICON_PATHS, NAV, navFor } = await import('@/components/nav-items');
const { dataRiskShown, forgetSessionFleet, readSessionFleet, AUTH_CHANGED_EVENT } = await import('@/hooks/useNavCaps');
const { broadcastAuthChange } = await vi.importActual<typeof import('@/hooks/useFleetAuth')>('@/hooks/useFleetAuth');
const { forgetPacks } = await import('@/hooks/usePacks');
const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { SAMPLE_PACKS } = await import('@/app/dev/industry/sample');

const PACKS = (on = SAMPLE_PACKS.on) => ({ ...SAMPLE_PACKS, fleetId: 'f1', on });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  forgetPacks(); vi.clearAllMocks(); nav.path = '/home';
  auth.shared = { status: 'authenticated', fleetId: 'f1' };
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); localStorage.clear(); });

const render = async () => { await act(async () => { root.render(h(Sidebar)); }); await flush(); };
const item = () => el.querySelector<HTMLAnchorElement>('a[href="/data-risk"]');
const labels = () => [...el.querySelectorAll('nav[aria-label="Pages"] a')].map((a) => a.textContent);
const BEFORE = ['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Compliance checks', 'Sandbox', 'Fleet key', 'Settings'];

describe('the item', () => {
  it('sits first in Risk and Compliance, before Compliance checks, with its own icon and tip', () => {
    const readiness = NAV.find((g) => g.group === 'Risk and Compliance')!.items;
    expect(readiness.map((i) => i.key)).toEqual(['dataRisk', 'compliance']);
    const it = readiness[0];
    expect([it.label, it.href, it.tip]).toEqual(['Data and Risk', '/data-risk', 'What each agent touches, and how risky it is']);
    expect(ICON_PATHS.dataRisk).toBeTruthy();
    expect(Object.values(ICON_PATHS).filter((p) => p === ICON_PATHS.dataRisk)).toHaveLength(1);
  });

  it('no other item moves: without it the nav is what it was', () => {
    expect(navFor({ compliance: true, dataRisk: false, businessCase: false }).flatMap((g) => g.items).map((i) => i.label)).toEqual(BEFORE);
    expect(navFor({ compliance: true, dataRisk: true, businessCase: false }).flatMap((g) => g.items).map((i) => i.label).filter((l) => l !== 'Data and Risk')).toEqual(BEFORE);
  });

  it('the rule: the owner (a read that answered or failed) and the page itself', () => {
    expect(dataRiskShown({ kind: 'ok', data: PACKS() }, false)).toBe(true);
    expect(dataRiskShown({ kind: 'hidden' }, false)).toBe(true);
    expect(dataRiskShown({ kind: 'error' }, false)).toBe(true);
    expect(dataRiskShown({ kind: 'loading' }, false)).toBe(false);
    expect(dataRiskShown({ kind: 'hidden', unsure: true }, false)).toBe(false);
    for (const k of [{ kind: 'loading' }, { kind: 'hidden', unsure: true }] as const) expect(dataRiskShown(k, true)).toBe(true);
  });
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const FULL = ['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Data and Risk', 'Compliance checks', 'Sandbox', 'Fleet key', 'Settings'];

describe('the nav’s fleet outside a fleet session', () => {
  beforeEach(() => { forgetSessionFleet(); auth.shared = null; });
  afterEach(() => { vi.unstubAllGlobals(); forgetSessionFleet(); });

  it('a page that knows its fleet (Fleet key) makes no session read; null while it has none reads nothing at all', async () => {
    const fetchMock = vi.fn(async () => json({ fleetId: 'other' }));
    vi.stubGlobal('fetch', fetchMock);
    api.packsGet.mockResolvedValue({ ...PACKS(), fleetId: 'f5' });
    await act(async () => { root.render(h(Sidebar, { fleet: 'f5' })); }); await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(api.packsGet).toHaveBeenCalledWith('f5');
    expect(labels()).toEqual(FULL);
    api.packsGet.mockClear();
    await act(async () => { root.render(h(Sidebar, { fleet: null })); }); await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(api.packsGet).not.toHaveBeenCalled();
    expect(item()).toBeNull();
  });

  it('a 401, a failed read or a fleetId that isn’t a string falls back to the stored fleet, and isn’t kept', async () => {
    for (const answer of [async () => json({ signedIn: false }, 401), async () => { throw new TypeError('network'); }, async () => json({ fleetId: 42 }), async () => json({ fleetId: '' })]) {
      act(() => root.unmount()); root = createRoot(el); forgetPacks(); api.packsGet.mockReset();
      localStorage.setItem('wr_fleet', 'f7');
      const fetchMock = vi.fn(answer);
      vi.stubGlobal('fetch', fetchMock);
      api.packsGet.mockResolvedValue({ ...PACKS(), fleetId: 'f7' });
      await render();
      expect(api.packsGet).toHaveBeenCalledWith('f7');
      expect(api.packsGet).not.toHaveBeenCalledWith(42);
      // Not kept: the next read asks again.
      await readSessionFleet();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it('a failed earlier read never clears a newer one in flight', async () => {
    let fail!: () => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise((_r, reject) => { fail = () => reject(new TypeError('network')); }))
      .mockImplementation(async () => json({ fleetId: 'f9' }));
    vi.stubGlobal('fetch', fetchMock);
    const first = readSessionFleet();
    forgetSessionFleet(); // a sign-in elsewhere
    const second = readSessionFleet();
    fail();
    expect(await first).toBeNull();
    expect(await second).toBe('f9');
    // The newer read is still the shared one: no third request.
    expect(await readSessionFleet()).toBe('f9');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reads again after a sign-in in another tab (wr_auth_ping) or this one (broadcastAuthChange)', async () => {
    let fleet = 'f1';
    const fetchMock = vi.fn(async () => json({ fleetId: fleet }));
    vi.stubGlobal('fetch', fetchMock);
    api.packsGet.mockImplementation(async (id: string) => ({ ...PACKS(), fleetId: id }));
    await render();
    expect(api.packsGet).toHaveBeenLastCalledWith('f1');
    fleet = 'f2';
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'wr_auth_ping', newValue: '1' })); }); await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(api.packsGet).toHaveBeenLastCalledWith('f2');
    fleet = 'f3';
    await act(async () => { broadcastAuthChange(); }); await flush();
    expect(AUTH_CHANGED_EVENT).toBe('wr:auth-changed');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(api.packsGet).toHaveBeenLastCalledWith('f3');
  });
});

describe('the sidebar, per state', () => {
  it('outside a fleet session (Organization): the session’s fleet, so Data and Risk and Compliance checks show as on every other page', async () => {
    forgetSessionFleet();
    auth.shared = null;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ fleetId: 'f9' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      api.packsGet.mockResolvedValue({ ...PACKS(), fleetId: 'f9' });
      await render();
      expect(fetchMock).toHaveBeenCalledWith('/api/fleet/session', expect.objectContaining({ method: 'GET' }));
      expect(api.packsGet).toHaveBeenCalledWith('f9');
      expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Data and Risk', 'Compliance checks', 'Sandbox', 'Fleet key', 'Settings']);
    } finally {
      vi.unstubAllGlobals();
      forgetSessionFleet();
    }
  });

  it('owner, pack on: shown after Audit, before Compliance checks', async () => {
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Data and Risk', 'Compliance checks', 'Sandbox', 'Fleet key', 'Settings']);
    expect(item()!.title).toBe('What each agent touches, and how risky it is');
  });

  it('owner, pack off: shown', async () => {
    api.packsGet.mockResolvedValue(PACKS([]));
    await render();
    expect(item()).not.toBeNull();
  });

  it('owner, packs not offered or an older engine: shown, and Compliance checks is not', async () => {
    api.packsGet.mockResolvedValue({ ...PACKS(), available: [], on: [] });
    await render();
    expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Data and Risk', 'Sandbox', 'Fleet key', 'Settings']);
    forgetPacks();
    api.packsGet.mockResolvedValue(null);
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render();
    expect(item()).not.toBeNull();
  });

  it('Free plan: shown. The packs read is not plan-gated, so a Free owner gets an owner’s reply (nothing on); a plan refusal, if one came, is not “not the owner”', async () => {
    const { PLAN_REQUIRED } = await import('@/lib/industry-plan-words');
    const { PLAN_GATED_ACTIONS } = await import('@/lib/industry-plan');
    expect(PLAN_GATED_ACTIONS.has('pack_status')).toBe(true);
    expect(PLAN_GATED_ACTIONS.has('packs_get')).toBe(false);
    // What a Free fleet has: packs offered, none on (turning one on is what the plan gates).
    api.packsGet.mockResolvedValue(PACKS([]));
    await render();
    expect(item()).not.toBeNull();
    // Were the read ever plan-gated, the refusal is a failed read for the nav: still shown, and the page gives the plan line.
    forgetPacks();
    api.packsGet.mockRejectedValue(new WhiteRoomApiError('HTTP 402', 402, 'Plan required.', PLAN_REQUIRED));
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render();
    expect(item()).not.toBeNull();
  });

  it('read failed: shown', async () => {
    api.packsGet.mockRejectedValue(new WhiteRoomApiError('HTTP 503', 503));
    await render();
    expect(item()).not.toBeNull();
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
    expect(labels()).toEqual(BEFORE.filter((l) => l !== 'Compliance checks'));
    nav.path = '/data-risk';
    await render();
    expect(item()!.getAttribute('aria-current')).toBe('page');
  });

  it('signed out: nothing is read and the item is hidden', async () => {
    auth.shared = { status: 'checking', fleetId: null };
    await render();
    expect(api.packsGet).not.toHaveBeenCalled();
    expect(item()).toBeNull();
  });

  it('the nav starts none of the page’s reads: one packs read, shared, and nothing else', async () => {
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    expect(api.packsGet).toHaveBeenCalledTimes(1);
    for (const f of [api.agentFootprint, api.fleetReport, api.agentNamesGet, ...Object.values(actions)]) expect(f).not.toHaveBeenCalled();
  });
});

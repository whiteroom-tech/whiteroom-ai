// @vitest-environment happy-dom
// Rev 8 step 6: the sidebar's Data and Risk item (Readiness, between Sandbox
// and Compliance checks). Owners only, with or without a pack, on any plan;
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
const { dataRiskShown, _forgetSessionFleet } = await import('@/hooks/useNavCaps');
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
const BEFORE = ['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Sandbox', 'Compliance checks', 'Fleet key', 'Settings'];

describe('the item', () => {
  it('sits in Readiness between Sandbox and Compliance checks, with its own icon and tip', () => {
    const readiness = NAV.find((g) => g.group === 'Readiness')!.items;
    expect(readiness.map((i) => i.key)).toEqual(['sandbox', 'dataRisk', 'compliance']);
    const it = readiness[1];
    expect([it.label, it.href, it.tip]).toEqual(['Data and Risk', '/data-risk', 'What each agent touches, and how risky it is']);
    expect(ICON_PATHS.dataRisk).toBeTruthy();
    expect(Object.values(ICON_PATHS).filter((p) => p === ICON_PATHS.dataRisk)).toHaveLength(1);
  });

  it('no other item moves: without it the nav is what it was', () => {
    expect(navFor({ compliance: true, dataRisk: false }).flatMap((g) => g.items).map((i) => i.label)).toEqual(BEFORE);
    expect(navFor({ compliance: true, dataRisk: true }).flatMap((g) => g.items).map((i) => i.label).filter((l) => l !== 'Data and Risk')).toEqual(BEFORE);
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

describe('the sidebar, per state', () => {
  it('outside a fleet session (Fleet key, Settings): the session’s fleet, so Data and Risk and Compliance checks show as on every other page', async () => {
    _forgetSessionFleet();
    auth.shared = null;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ fleetId: 'f9' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      api.packsGet.mockResolvedValue({ ...PACKS(), fleetId: 'f9' });
      await render();
      expect(fetchMock).toHaveBeenCalledWith('/api/fleet/session', expect.objectContaining({ method: 'GET' }));
      expect(api.packsGet).toHaveBeenCalledWith('f9');
      expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Sandbox', 'Data and Risk', 'Compliance checks', 'Fleet key', 'Settings']);
    } finally {
      vi.unstubAllGlobals();
      _forgetSessionFleet();
    }
  });

  it('owner, pack on: shown after Sandbox, before Compliance checks', async () => {
    api.packsGet.mockResolvedValue(PACKS());
    await render();
    expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Sandbox', 'Data and Risk', 'Compliance checks', 'Fleet key', 'Settings']);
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
    expect(labels()).toEqual(['Overview', 'Controls', 'Performance and Cost', 'Audit', 'Sandbox', 'Data and Risk', 'Fleet key', 'Settings']);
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

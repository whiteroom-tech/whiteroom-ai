// @vitest-environment happy-dom
// The one compliance status read Overview, Compliance checks and Data and
// Risk share (lib/pack-status-shared.ts): kept apart by user, fleet, pack and
// role; one request for readers at once; never a refusal or a failure; dropped
// after every change made from the tab; and no page asking more than before.
// The engine and the server reads are mocked. All ids are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: vi.fn(), saveAgentRegister: vi.fn(), checkDataRiskAccess: vi.fn(), loadFleetRegisterSummary: vi.fn(), loadRiskInputs: vi.fn() }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: vi.fn(), setAgentContact: vi.fn() }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1', needs: null }), useSharedFleetAuth: () => null }));

const { clearPackStatus, packStatusAt, PACK_STATUS_SHARED_MS, setPackStatusUser, sharedPackStatus } = await import('@/lib/pack-status-shared');
const client = await import('@/lib/whiteroom/client');
const { READINESS_READS } = await import('@/lib/home-readiness-reads');
const { forgetReadiness, useHomeReadiness } = await import('@/hooks/useHomeReadiness');
const { forgetPacks } = await import('@/hooks/usePacks');
const { usePackStatus } = await import('@/components/audit/IndustryChecks');
const { useDataRisk } = await import('@/components/data-risk/useDataRisk');
const { saveRegister } = await import('@/components/identity/AgentRegisterPanel');
const { saveContactChoice } = await import('@/components/identity/AgentContactPanel');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
type PackStatusView = import('@/lib/pack-actions').PackStatusView;
type DataRiskReads = import('@/components/data-risk/useDataRisk').DataRiskReads;

const FLEET = 'f1';
const PACK = SAMPLE_PACKS.on[0].packId;
const ok = (fleetId = FLEET): PackStatusView => sampleView({ fleetId });
const reader = (v: PackStatusView | (() => Promise<PackStatusView>) = ok()) => vi.fn(typeof v === 'function' ? v : async () => v);

beforeEach(() => { setPackStatusUser('user-1'); clearPackStatus(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setPackStatusUser(''); forgetReadiness(); forgetPacks(); });

describe('the shared read', () => {
  it('is asked once for readers within the minute, and again after it', async () => {
    vi.useFakeTimers();
    const read = reader();
    const first = await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(await sharedPackStatus(FLEET, PACK, 'owner', 1, read)).toBe(first);
    vi.advanceTimersByTime(PACK_STATUS_SHARED_MS - 1);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps users, fleets, packs and roles apart', async () => {
    const read = reader();
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    await sharedPackStatus('f2', PACK, 'owner', 1, read);
    await sharedPackStatus(FLEET, 'other-pack', 'owner', 1, read);
    await sharedPackStatus(FLEET, PACK, 'reviewer', 1, read);
    expect(read).toHaveBeenCalledTimes(4);
    // Each of the four is its own entry: none is asked again.
    await sharedPackStatus('f2', PACK, 'owner', 1, read);
    await sharedPackStatus(FLEET, PACK, 'reviewer', 1, read);
    expect(read).toHaveBeenCalledTimes(4);
    // Another user starts with nothing, and coming back finds nothing of the first user's.
    setPackStatusUser('user-2');
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(5);
    setPackStatusUser('user-1');
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('drops everything on sign-out, and shares nothing while nobody is signed in', async () => {
    const read = reader();
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    setPackStatusUser('');
    expect(packStatusAt(FLEET, PACK, 'owner', 1)).toBe(0);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('shares the read in flight', async () => {
    let land!: (v: PackStatusView) => void;
    const read = reader(() => new Promise<PackStatusView>((r) => { land = r; }));
    const a = sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    const b = sharedPackStatus(FLEET, PACK, 'owner', 0, read);
    expect(read).toHaveBeenCalledTimes(1);
    land(ok());
    expect(await a).toBe(await b);
  });

  it('serves a page that asks for less from a reply with more, never the other way', async () => {
    const plain = reader(); const signoff = reader(); const areas = reader();
    await sharedPackStatus(FLEET, PACK, 'owner', 0, plain);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, signoff);
    expect(signoff).toHaveBeenCalledTimes(1);
    await sharedPackStatus(FLEET, PACK, 'owner', 2, areas);
    expect(areas).toHaveBeenCalledTimes(1);
    await sharedPackStatus(FLEET, PACK, 'owner', 0, plain);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, signoff);
    expect([plain.mock.calls.length, signoff.mock.calls.length, areas.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it('never keeps a failure or a refusal', async () => {
    const refusals: PackStatusView[] = [
      { ok: false, kind: 'error', error: 'x' }, { ok: false, kind: 'hidden', error: 'x' }, { ok: false, kind: 'hidden', error: 'x', off: true },
      { ok: false, kind: 'plan', error: 'x' }, { ok: false, kind: 'unavailable', error: 'x' },
    ];
    for (const v of refusals) {
      const read = reader(v);
      expect(await sharedPackStatus(FLEET, PACK, 'owner', 1, read)).toBe(v);
      await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
      expect(read).toHaveBeenCalledTimes(2);
    }
    const thrown = reader(async () => { throw new Error('down'); });
    await expect(sharedPackStatus(FLEET, PACK, 'owner', 1, thrown)).rejects.toThrow('down');
    await expect(sharedPackStatus(FLEET, PACK, 'owner', 1, thrown)).rejects.toThrow('down');
    expect(thrown).toHaveBeenCalledTimes(2);
  });

  it('asks the server when told to (Refresh, Try again), and a read cleared while out is not kept', async () => {
    const read = reader();
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read, true);
    expect(read).toHaveBeenCalledTimes(2);
    let land!: (v: PackStatusView) => void;
    const slow = reader(() => new Promise<PackStatusView>((r) => { land = r; }));
    clearPackStatus();
    const out = sharedPackStatus(FLEET, PACK, 'owner', 1, slow);
    clearPackStatus();
    land(ok());
    await out;
    await sharedPackStatus(FLEET, PACK, 'owner', 1, read);
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe('a change made from this tab clears it', () => {
  const kept = async () => { const read = reader(); await sharedPackStatus(FLEET, PACK, 'owner', 2, read); return read.mock.calls.length === 0; };
  const fill = () => sharedPackStatus(FLEET, PACK, 'owner', 2, reader());
  const engine = (status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true }), { status, headers: { 'Content-Type': 'application/json' } })));

  const writes: Array<[string, () => Promise<unknown>]> = [
    ['a new rule', () => client.governanceCreateRule(FLEET, { ruleType: 'model_allowlist', mode: 'watch', params: { allowedModels: ['m'] } } as never)],
    ['a rule change', () => client.governanceUpdateRule(FLEET, 'r1', { mode: 'enforce', ifVersion: 1 } as never)],
    ['a rule removed', () => client.governanceDeleteRule(FLEET, 'r1')],
    ['the key setting', () => client.agentKeyRuleSet(FLEET, 'watch' as never)],
    ['a tool tag save', () => client.toolTagsSet(FLEET, 'customer_send', ['send_email'], 1)],
    ['a pack turned on or off', () => client.packSet(FLEET, PACK, false)],
    ['the lines written', () => client.packLinesSet(FLEET, PACK, ['auto'])],
    ['a review sign-off', () => client.reviewSignoff(FLEET, 'rv_1', { outcome: 'approved' } as never)],
    ['a review linked to an agent', () => client.reviewLink(FLEET, 'rv_1', 'agent-1')],
    ['a job role assigned', () => client.roleAssign(FLEET, { agentId: 'agent-1', roleId: 'role-1' } as never)],
    ['an agent removed', () => client.removeAgent(FLEET, 'agent-1')],
    ['the engine told of a register save', () => client.agentRegisterNoted(FLEET, 'agent-1')],
  ];
  for (const [name, write] of writes) {
    it(`${name}: the next read asks the server, whether the change went through or not`, async () => {
      for (const status of [200, 500]) {
        engine(status);
        await fill();
        expect(await kept()).toBe(true);
        await write().catch(() => {});
        expect(fetch).toHaveBeenCalled();
        expect(await kept()).toBe(false);
      }
    });
  }

  it('a read through the engine leaves it', async () => {
    engine();
    await fill();
    await client.packsGet(FLEET).catch(() => {});
    await client.governanceList(FLEET).catch(() => {});
    await client.toolTagsGet(FLEET).catch(() => {});
    await client.agentFootprint(FLEET, 'agent-1').catch(() => {});
    await client.reviewsList(FLEET).catch(() => {});
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(await kept()).toBe(true);
  });

  it('a register save and a contact save clear it, whether or not the save went through', async () => {
    const entry = {} as never;
    await fill();
    await saveRegister(FLEET, 'agent-1', entry, { save: async () => ({ ok: false, error: 'no' }) as never, note: async () => {} });
    expect(await kept()).toBe(false);
    await fill();
    await saveRegister(FLEET, 'agent-1', entry, { save: async () => ({ ok: true, entry, updatedAt: '2026-12-01T00:00:00.000Z' }) as never, note: async () => {} });
    expect(await kept()).toBe(false);

    const view = { ok: true, contact: null, candidates: [{ userId: 'owner' }, { userId: 'u2' }] } as never;
    await fill();
    await saveContactChoice(FLEET, 'agent-1', 'u2', view, { set: async () => ({ ok: false, error: 'no' }), read: async () => view });
    expect(await kept()).toBe(false);
    await fill();
    await saveContactChoice(FLEET, 'agent-1', 'u2', view, { set: async () => ({ ok: true }), read: async () => view });
    expect(await kept()).toBe(false);
  });
});

describe('the three pages', () => {
  let root: Root | null = null;
  let el: HTMLElement;
  const settle = () => act(async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); });
  const mount = async (page: () => null) => {
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root!.render(h(page)); });
    await settle();
  };
  const unmount = () => { act(() => root?.unmount()); root = null; el?.remove(); };
  afterEach(unmount);

  /** Every status request, whichever page sent it. */
  let asked: string[];
  let reload: (() => Promise<void>) | null;
  beforeEach(() => {
    asked = []; reload = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const q = new URL(url, 'http://test').searchParams;
      const read = q.get('read');
      if (read === 'status') { asked.push('overview'); expect(q.get('pack')).toBe(PACK); return Response.json(ok()); }
      return Response.json(read === 'access' ? { ok: true, fleetId: FLEET } : { ok: true, fleetId: FLEET, rows: [] });
    }));
  });
  const packs = async () => ({ ...SAMPLE_PACKS, fleetId: FLEET });
  const Overview = () => { useHomeReadiness(FLEET, [], 0, READINESS_READS, packs as never); return null; };
  const complianceRead = (async () => { asked.push('compliance'); return ok(); }) as never;
  const Compliance = () => { reload = usePackStatus(FLEET, PACK, true, complianceRead).reload; return null; };
  const riskReads: DataRiskReads = {
    access: async () => ({ ok: true, fleetId: FLEET }),
    loadPackStatus: async () => { asked.push('data-risk'); return ok(); },
    fleetReport: async () => ({ fleetId: FLEET, status: {} }) as never,
    agentNamesGet: async () => ({}),
    riskInputs: async () => ({ ok: true, fleetId: FLEET, inputs: [] }) as never,
    summary: async () => ({ ok: true, fleetId: FLEET, rows: [] }) as never,
    footprint: async () => { throw new Error('none'); },
  };
  const DataRisk = () => { useDataRisk({ fleetId: FLEET, userId: 'user-1', pack: { kind: 'on', packId: PACK }, selectedParam: null, reads: riskReads }); return null; };
  const visit = async (page: () => null) => { await mount(page); unmount(); };

  it('before (nothing shared): each page sends its own status read on every visit', async () => {
    setPackStatusUser('');
    await visit(Overview); await visit(Compliance); await visit(DataRisk);
    expect(asked).toEqual(['overview', 'compliance', 'data-risk']);
    forgetReadiness();
    await visit(DataRisk); await visit(Compliance); await visit(Overview);
    expect(asked).toEqual(['overview', 'compliance', 'data-risk', 'data-risk', 'compliance', 'overview']);
  });

  it('after: from Compliance checks, Overview and Data and Risk send none; Compliance checks itself always asks', async () => {
    await visit(Compliance); await visit(Overview); await visit(DataRisk);
    expect(asked).toEqual(['compliance']);
    await visit(Compliance);
    expect(asked).toEqual(['compliance', 'compliance']);
  });

  it('after: from Overview, Data and Risk sends none; Compliance checks asks on each visit', async () => {
    await visit(Overview); await visit(DataRisk);
    expect(asked).toEqual(['overview']);
    await visit(Compliance); await visit(DataRisk); await visit(Compliance);
    expect(asked).toEqual(['overview', 'compliance', 'compliance']);
  });

  it('after: no page sends more than its one read, whatever the order', async () => {
    await visit(DataRisk); await visit(Overview); await visit(Compliance);
    expect(asked).toEqual(['data-risk', 'overview', 'compliance']);
    await visit(DataRisk); await visit(Overview); await visit(Compliance);
    expect(asked).toEqual(['data-risk', 'overview', 'compliance', 'compliance']);
  });

  it('two readers at once send one read', async () => {
    await mount(() => h('div', null, h(Compliance), h(DataRisk), h(DataRisk)) as never);
    expect(asked).toEqual(['compliance']);
  });

  it('a save on Compliance checks reads again from the server, and the other pages then get that reply', async () => {
    await mount(Compliance);
    await act(async () => { await reload!(); });
    expect(asked).toEqual(['compliance', 'compliance']);
    unmount();
    await visit(DataRisk); await visit(Overview);
    expect(asked).toHaveLength(2);
  });

  it('after a change, each page reads again', async () => {
    await visit(Compliance);
    clearPackStatus();
    await visit(DataRisk);
    clearPackStatus();
    forgetReadiness();
    await visit(Overview);
    expect(asked).toEqual(['compliance', 'data-risk', 'overview']);
  });

  it('Overview keeps a shared status no longer than that status’s own minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await visit(Compliance);
    vi.setSystemTime(Date.now() + PACK_STATUS_SHARED_MS - 1000);
    await visit(Overview);
    expect(asked).toEqual(['compliance']);
    // Back on Overview two seconds later: its own minute has barely begun, but the status is over a minute old.
    vi.setSystemTime(Date.now() + 2000);
    await visit(Overview);
    expect(asked).toEqual(['compliance', 'overview']);
  });
});

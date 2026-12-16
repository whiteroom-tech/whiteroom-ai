// @vitest-environment happy-dom
// Data and Risk on screen (Rev 8, section 8 and the section 11 lists "Access
// and tenancy" and "Suggested risk"; UX spec D2 and D4): every state has its
// own line, nothing is read before the server's owner and plan check, a reply
// for another fleet is never shown, footprint loading is bounded, and the
// words the page may not say are never said.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: vi.fn(), saveAgentRegister: vi.fn(), checkDataRiskAccess: vi.fn(), loadFleetRegisterSummary: vi.fn(), loadRiskInputs: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/data-risk', useSearchParams: () => new URLSearchParams('') }));
const live = vi.hoisted(() => ({
  session: { data: null, status: 'unauthenticated' } as { data: { user: { id: string } } | null; status: string },
  auth: { status: 'checking', fleetId: null, needs: null } as { status: string; fleetId: string | null; needs: string | null },
  api: { packsGet: vi.fn(), agentFootprint: vi.fn(), agentFootprints: vi.fn(), fleetReport: vi.fn(), agentNamesGet: vi.fn() },
  real: {} as typeof import('@/lib/whiteroom/client'),
}));
vi.mock('next-auth/react', () => ({ useSession: () => live.session }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => live.auth, useSharedFleetAuth: () => null }));
vi.mock('@/lib/whiteroom/client', async (orig) => { live.real = await orig<typeof import('@/lib/whiteroom/client')>(); return { ...live.real, ...live.api }; });
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { DataRiskPage, DataRiskView, OtherFleet } = await import('@/components/data-risk/DataRiskView');
const { forgetPacks } = await import('@/hooks/usePacks');
const packActions = await import('@/lib/pack-actions');
const { ToolsAskedFor, TOOLS_CAPTION } = await import('@/components/data-risk/ToolsAskedFor');
const { DATA_RISK_READS } = await import('@/components/data-risk/useDataRisk');
const actions = await import('@/lib/agent-register-actions');
const view = await import('@/lib/data-risk-view');
const { RISK_INPUTS_MAX } = await import('@/lib/agent-register');
const { AGENTS_PER_PAGE } = await import('@/lib/agent-paging');
const { pageOf } = await import('@whiteroom/ui/paging');
const { FOOTPRINTS_AT_ONCE, SUGGESTED_LABEL } = await import('@/lib/suggested-risk');
const { SAMPLE_FLEET, SAMPLE_USER, SAMPLES, sampleAgents, samplePacks, sampleReads } = await import('@/app/dev/data-risk/sample');
const { SAMPLE_FOOTPRINT } = await import('@/app/dev/industry/review-samples');
type SampleState = import('@/app/dev/data-risk/sample').SampleState;
type Opts = Parameters<typeof sampleReads>[0] & { agent?: string | null; registerDeps?: Parameters<typeof DataRiskPage>[0]['registerDeps'] };

let root: Root | null = null;
let el: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0)); });
const newCalls = () => ({ footprint: [] as string[], inputs: [] as string[][], summary: 0, inFlight: 0, maxInFlight: 0 });
async function mount(opts: Opts = {}, patch?: (r: ReturnType<typeof sampleReads>) => void) {
  const sample = sampleReads(opts);
  patch?.(sample);
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(h(DataRiskPage, {
      fleetId: SAMPLE_FLEET, userId: SAMPLE_USER, packs: samplePacks(opts.state ?? 'owner'), onRetryPacks: () => {}, selectedParam: opts.agent ?? null, onSelect: () => {},
      reads: sample.reads, readRegister: sample.readRegister, registerDeps: opts.registerDeps,
    }));
  });
  await settle();
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.clearAllMocks(); });

const text = () => el.textContent ?? '';
const all = (sel: string) => [...el.querySelectorAll<HTMLElement>(sel)];
const state = (name: string) => el.querySelector(`[data-state="${name}"]`)?.textContent ?? null;
const rowOf = (agentId: string) => all('[role="row"]').find((r) => r.textContent?.includes(agentId))!;
/** Words the page never says. "Low" is the owner's own rating only: it is checked apart, where the suggestion is shown. */
const NEVER = /Compliant|Certified|Assessed|Score|Industry checks/i;
const suggestedWords = () => [...all('[data-suggested]').map((e) => e.textContent ?? ''), (el.querySelector('[data-why] p')?.textContent ?? '').replace(/· your rating.*/, ''), el.querySelector('[data-why-reason]')?.textContent ?? ''];

describe('the owner’s page', () => {
  it('shows every suggested-risk level it can settle on and every Gap value, by word', async () => {
    await mount();
    expect(new Set(all('[data-suggested]').map((e) => e.getAttribute('data-suggested')))).toEqual(new Set(['high', 'medium', 'no_signs', 'not_enough']));
    expect(new Set(all('[data-gap]').map((e) => `${e.getAttribute('data-gap')}: ${e.textContent}`))).toEqual(new Set([
      'rating_lower: Your rating is lower', 'unguarded: 1 tool unguarded', 'none: None', 'not_enough: Not enough data', 'unnamed: —',
    ]));
    expect(rowOf('quote-assist').textContent).toContain('2 models · 4 tools · 1 place off the list');
    expect(rowOf('fx-checker').textContent).toContain('No calls yet');
    expect(rowOf('fx-checker').textContent).toContain(view.NOT_RATED);
    expect(text()).toContain(view.DATA_RISK_LEAD);
    expect(text()).toContain(view.SEEN_USING_NOTE);
  });

  it('never says “Low” for the suggestion, nor the words the page may not use', async () => {
    for (const agent of SAMPLES.map((s) => s.agent.agentId)) {
      await mount({ agent });
      for (const w of suggestedWords()) expect(w).not.toMatch(/\bLow\b/);
      expect(text()).not.toMatch(NEVER);
      act(() => root?.unmount()); root = null; el.remove();
    }
    expect(Object.values(SUGGESTED_LABEL).join(' ')).not.toMatch(/\bLow\b/);
    for (const s of ['pack-off', 'not-offered', 'reviewer', 'free', 'hidden', 'older-engine', 'register-unread', 'empty'] as SampleState[]) {
      await mount({ state: s });
      expect(text()).not.toMatch(NEVER);
      for (const w of suggestedWords()) expect(w).not.toMatch(/\bLow\b/);
      act(() => root?.unmount()); root = null; el.remove();
    }
  });

  it('says what the order covers, and once settled puts checked agents with a gap first', async () => {
    await mount();
    const kinds = all('[data-gap]').map((e) => e.getAttribute('data-gap'));
    expect(kinds.slice(0, 2).every((k) => k === 'rating_lower' || k === 'unguarded')).toBe(true);
    expect(kinds.slice(2).some((k) => k === 'rating_lower' || k === 'unguarded')).toBe(false);
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
    expect(text()).toContain(view.ORDER_NOTE);
  });

  it('the selected agent: the suggestion line, its reason, and the line when the two ratings differ', async () => {
    await mount({ agent: 'quote-assist' });
    const why = all('[data-why] p').map((p) => p.textContent);
    expect(why[0]).toBe('Quote assist: suggested High · your rating Medium');
    expect(why[1]).toMatch(/^Why: /);
    expect(why[2]).toBe(view.DIFFERENT_THINGS);
    expect(rowOf('quote-assist').getAttribute('aria-selected')).toBe('true');
    expect(all('[role="row"][aria-selected="true"]')).toHaveLength(1);
    expect(rowOf('payout-bot').getAttribute('aria-selected')).toBe('false');
    // The register beside it: five lines, and Edit for the owner.
    expect(all('[data-register-summary] dt').map((d) => d.textContent)).toEqual(['Status', 'Use case', 'Role in decisions', 'Your risk', 'Last test']);
    expect(el.querySelector('[data-register-summary]')!.textContent).toContain('Nov 30 · Quote accuracy on 200 sample applications');
    expect(all('button').some((b) => b.textContent === 'Edit')).toBe(true);
  });

  it('the same rating has no “differ” line; an agent that automates with no impact reads as no warning sign', async () => {
    await mount({ agent: 'doc-router' });
    expect(el.querySelector('[data-why-differs]')).toBeNull();
    expect(el.querySelector('[data-why] p')!.textContent).toBe('Document router: suggested No warning signs seen · your rating Low');
  });

  it('tools asked for: one bar per tool, its length the times asked for, guarded or not by word', async () => {
    await mount({ agent: 'quote-assist' });
    expect(all('[data-tool]').map((t) => [t.getAttribute('data-tool'), t.getAttribute('data-requested')])).toEqual([['lookup_policy', '120'], ['get_account_summary', '61'], ['send_email', '33'], ['deny_claim', '14']]);
    const bars = all('[data-tool] .wr-meter');
    expect(bars).toHaveLength(4);
    const guard = all('[data-tool]').map((t) => t.lastElementChild!.textContent);
    expect(guard).toEqual(['Blocked', 'No guard', 'Send limited', 'No guardneeds a person']);
    expect(el.querySelector('[data-tools-asked] h3')!.textContent).toBe('Tools asked for · last 30 days');
    expect(el.querySelector('[data-tools-caption]')!.textContent).toBe(TOOLS_CAPTION);
  });

  it('tools asked for: no caption when no tool was asked for', async () => {
    const f = await sampleReads().reads.footprint(SAMPLE_FLEET, 'quote-assist');
    act(() => root?.unmount()); el.remove();
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root!.render(h(ToolsAskedFor, { load: { kind: 'ok', footprint: { ...f, tools: f.tools.map((t) => ({ ...t, requested: 0 })) } }, role: 'owner' })); });
    expect(el.textContent).toContain('No tools asked for.');
    expect(el.querySelector('[data-tools-caption]')).toBeNull();
  });

  it('places kept under another agent: the owner gets the line; a reviewer’s view never does', async () => {
    await mount({ agent: 'renewals' });
    expect(el.querySelector('[data-elsewhere]')!.textContent).toMatch(/2 /);
    const f = (await sampleReads().reads.footprint(SAMPLE_FLEET, 'renewals'));
    act(() => root?.unmount()); el.remove();
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root!.render(h(ToolsAskedFor, { load: { kind: 'ok', footprint: f }, role: 'reviewer' })); });
    expect(el.querySelector('[data-elsewhere]')).toBeNull();
    expect(el.querySelector('[data-tools-asked]')).not.toBeNull();
  });
});

describe('states, each with its own line', () => {
  it('a reviewer: the one line, and nothing of the fleet is read', async () => {
    const calls = newCalls();
    const spies = { pack: vi.fn(), report: vi.fn(), names: vi.fn() };
    await mount({ state: 'reviewer', calls }, (s) => { s.reads.loadPackStatus = spies.pack; s.reads.fleetReport = spies.report; s.reads.agentNamesGet = spies.names; });
    expect(state('reviewer')).toBe(view.REVIEWER_LINE);
    expect([calls.footprint.length, calls.inputs.length, calls.summary]).toEqual([0, 0, 0]);
    for (const s of Object.values(spies)) expect(s).not.toHaveBeenCalled();
    expect(el.querySelector('[data-suggested]')).toBeNull();
  });

  it('a Free fleet: the plan line, and nothing is read', async () => {
    const calls = newCalls();
    await mount({ state: 'free', calls });
    expect(el.querySelector('[data-state="plan"]')!.textContent).toContain(view.DATA_RISK_PLAN_LINE);
    expect([calls.footprint.length, calls.inputs.length, calls.summary]).toEqual([0, 0, 0]);
  });

  it('not the owner: the owner-only line, and nothing is read (no list, register or footprint)', async () => {
    const calls = newCalls();
    const spies = { pack: vi.fn(), report: vi.fn(), names: vi.fn() };
    const register = vi.fn();
    await mount({ state: 'hidden', calls }, (s) => { s.reads.loadPackStatus = spies.pack; s.reads.fleetReport = spies.report; s.reads.agentNamesGet = spies.names; s.readRegister = register; });
    expect(state('hidden')).toBe(view.OWNER_ONLY_LINE);
    expect([calls.footprint.length, calls.inputs.length, calls.summary]).toEqual([0, 0, 0]);
    for (const f of [...Object.values(spies), register]) expect(f).not.toHaveBeenCalled();
    expect(el.querySelector('[data-suggested]')).toBeNull();
  });

  it('packs off: registered agents only, said plainly; no “Your risk” column and no register', async () => {
    const calls = newCalls();
    await mount({ state: 'pack-off', calls });
    expect(state('pack-off')).toBe(view.REGISTERED_ONLY_OFF);
    expect(text()).not.toContain('Your risk');
    expect(el.querySelector('[data-register-summary]')).toBeNull();
    expect([calls.inputs.length, calls.summary]).toEqual([0, 0]);
    expect(all('[data-suggested]')).toHaveLength(10);
    // With no register read, nothing reads "No warning signs seen".
    expect(all('[data-suggested="no_signs"]')).toHaveLength(0);
  });

  it('packs not offered: its own line', async () => {
    await mount({ state: 'not-offered' });
    expect(state('not-offered')).toBe(view.REGISTERED_ONLY_NOT_OFFERED);
    expect(state('pack-off')).toBeNull();
  });

  it('the register unread: said once; no agent reads “No warning signs seen”', async () => {
    await mount({ state: 'register-unread' });
    expect(state('register-unread')).toBe(view.REGISTER_UNREAD);
    expect(all('[data-suggested="no_signs"]')).toHaveLength(0);
    expect(all('[data-suggested]')).toHaveLength(10);
  });

  it('an older engine (no footprint): one line, one read, and no row left waiting', async () => {
    const calls = newCalls();
    await mount({ state: 'older-engine', calls });
    expect(state('older-engine')).toBe('Footprints need a newer WhiteRoom server. Suggestions use the register only.');
    // The reason says the same, not that a read failed.
    expect(el.querySelector('[data-why-reason]')!.textContent).toBe(`Why: ${view.FOOTPRINT_NEEDS_NEWER}`);
    expect(text()).not.toContain('couldn’t be loaded');
    expect(calls.footprint.length).toBeLessThanOrEqual(FOOTPRINTS_AT_ONCE);
    expect(all('[data-suggested="checking"]')).toHaveLength(0);
    expect(all('[data-suggested="no_signs"]')).toHaveLength(0);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('an older engine with packs off: no register is read, so the line doesn’t say one is used', async () => {
    const calls = newCalls();
    await mount({ state: 'older-engine-pack-off', calls });
    expect(state('older-engine')).toBe('Footprints need a newer WhiteRoom server.');
    expect(text()).not.toContain('use the register');
    expect(state('pack-off')).toBe(view.REGISTERED_ONLY_OFF);
    expect([calls.inputs.length, calls.summary]).toEqual([0, 0]);
  });

  it('only the ratings unread: says so, keeps the register’s signs, and no Gap reads as if a rating was compared', async () => {
    await mount({ state: 'ratings-unread', agent: 'ria-visitor-chat' });
    expect(state('ratings-unread')).toBe(view.RATINGS_UNREAD);
    expect(state('register-unread')).toBeNull();
    // Payout bot is High from the register alone: the register is still used.
    expect(rowOf('payout-bot').querySelector('[data-suggested]')!.textContent).toBe('High');
    expect(rowOf('payout-bot').textContent).toContain('Not read');
    // High or Medium against a rating nobody read: "Not enough data", never a dash or a tool count.
    for (const id of ['payout-bot', 'claims-intake', 'quote-assist', 'lead-agent-bench']) expect(rowOf(id).querySelector('[data-gap]')!.textContent).toBe('Not enough data');
    expect(all('[data-gap="unnamed"], [data-gap="unguarded"], [data-gap="rating_lower"]')).toHaveLength(0);
    // The selected agent's own register was read, so its rating shows.
    expect(rowOf('ria-visitor-chat').querySelector('[data-gap]')!.textContent).toBe('None');
  });

  it('both register reads failed: the calls-only line, and the same Gap rule', async () => {
    await mount({ state: 'register-unread' });
    expect(state('ratings-unread')).toBeNull();
    expect(all('[data-gap="unnamed"], [data-gap="rating_lower"]')).toHaveLength(0);
  });

  it('an engine without the count of places kept elsewhere: never “No warning signs seen”', async () => {
    // An agent that would read "No warning signs seen" with the count: its reason says why it doesn't.
    await mount({ state: 'no-elsewhere', agent: 'doc-router' });
    expect(all('[data-suggested="no_signs"]')).toHaveLength(0);
    expect(text()).toContain('Needs a newer WhiteRoom server');
  });

  it('no agents: the empty line', async () => {
    await mount({ state: 'empty' });
    expect(text()).toContain(view.NO_AGENTS);
    expect(el.querySelector('[data-why]')).toBeNull();
  });

  it('the list or the packs read failed: an error with Try again, not a broken page', async () => {
    await mount({ state: 'list-error' });
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Couldn’t load the agents.');
    act(() => root?.unmount()); el.remove();
    await mount({ state: 'packs-error' });
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Couldn’t load Data and Risk.');
  });

  it('footprints still loading: “Checking” with placeholders; a failed one says so and keeps the rest', async () => {
    await mount({ footprints: 'loading' });
    expect(all('[data-suggested]').every((e) => e.getAttribute('data-suggested') === 'checking')).toBe(true);
    expect(all('[data-suggested]')[0].textContent).toBe('Checking');
    expect(el.querySelector('[data-tools-asked="loading"]')).not.toBeNull();
    act(() => root?.unmount()); el.remove();
    await mount({ agent: 'ria-client-chat' });
    expect(rowOf('ria-client-chat').textContent).toContain('Couldn’t load');
    expect(rowOf('ria-client-chat').querySelector('[data-gap]')!.textContent).toBe('Not enough data');
    expect(all('button').some((b) => b.textContent === 'Try again')).toBe(true);
    expect(rowOf('quote-assist').querySelector('[data-suggested]')!.textContent).toBe('High');
  });
});

describe('access and tenancy', () => {
  it('the page’s access read is the server’s owner and plan check', () => {
    expect(DATA_RISK_READS.access).toBe(actions.checkDataRiskAccess);
    expect(DATA_RISK_READS.riskInputs).toBe(actions.loadRiskInputs);
    expect(DATA_RISK_READS.summary).toBe(actions.loadFleetRegisterSummary);
  });

  it('the access check comes first: nothing else is asked until it answers', async () => {
    const calls = newCalls();
    const pack = vi.fn();
    await mount({ state: 'loading', calls }, (s) => { s.reads.loadPackStatus = pack; });
    expect(pack).not.toHaveBeenCalled();
    expect([calls.footprint.length, calls.inputs.length, calls.summary]).toEqual([0, 0, 0]);
    expect(el.querySelector('[data-suggested]')).toBeNull();
  });

  it('a footprint that names another fleet or agent is never shown', async () => {
    await mount({ agent: 'quote-assist' }, (s) => {
      const real = s.reads.footprint;
      s.reads.footprint = async (fleetId, agentId) => ({ ...(await real(fleetId, 'quote-assist')), fleetId: agentId === 'quote-assist' ? 'another-fleet' : fleetId, agentId: agentId === 'payout-bot' ? 'quote-assist' : agentId });
    });
    for (const id of ['quote-assist', 'payout-bot']) {
      expect(rowOf(id).textContent).toContain('Couldn’t load');
      expect(rowOf(id).textContent).not.toContain('4 tools');
    }
    expect(el.querySelector('[data-tool]')).toBeNull();
  });

  it('register replies that name another fleet are never shown', async () => {
    await mount({}, (s) => {
      const { riskInputs, summary } = s.reads;
      s.reads.riskInputs = async (f, ids) => { const r = await riskInputs(f, ids); return r.ok ? { ...r, fleetId: 'another-fleet' } : r; };
      s.reads.summary = async (f) => { const r = await summary(f); return r.ok ? { ...r, fleetId: 'another-fleet' } : r; };
    });
    expect(state('register-unread')).toBe(view.REGISTER_UNREAD);
    // Only the selected agent's own register read (this fleet's) can give a rating.
    expect(all('[role="row"]').filter((r) => /Medium|High/.test(r.children[2]?.textContent ?? ''))).toHaveLength(0);
  });

  it('an agent list that names another fleet is an error, not a list', async () => {
    await mount({}, (s) => { s.reads.access = async () => ({ ok: true, fleetId: 'another-fleet' }); });
    expect(el.querySelector('[data-suggested]')).toBeNull();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('a fleet named in the address that isn’t the one signed in to: only the access check runs', async () => {
    const access = vi.fn(async () => ({ ok: false as const, kind: 'reviewer' as const, error: '' }));
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root!.render(h(OtherFleet, { fleetId: 'reviewed-fleet', access })); });
    await settle();
    expect(access).toHaveBeenCalledWith('reviewed-fleet');
    expect(state('reviewer')).toBe(view.REVIEWER_LINE);
    for (const f of [actions.loadRiskInputs, actions.loadFleetRegisterSummary, actions.loadAgentRegister]) expect(f).not.toHaveBeenCalled();
  });
});

describe('bounded loading', () => {
  it('1,000 agents: one page of rows, one register read for it, and footprints two at a time for that page only', async () => {
    const calls = newCalls();
    await mount({ agents: 1000, calls, delay: 1 });
    await settle(); await settle();
    expect(all('[data-suggested]')).toHaveLength(AGENTS_PER_PAGE);
    expect(text()).toContain('1–12 of 1,000');
    expect(calls.maxInFlight).toBeLessThanOrEqual(FOOTPRINTS_AT_ONCE);
    expect(calls.footprint.length).toBeLessThanOrEqual(RISK_INPUTS_MAX + 1);
    expect(new Set(calls.footprint).size).toBe(calls.footprint.length);
    expect(calls.inputs).toHaveLength(1);
    expect(calls.inputs[0].length).toBeLessThanOrEqual(RISK_INPUTS_MAX);
    expect(calls.summary).toBe(1);
  });

  it('the selected agent’s footprint is asked for first, and its panel uses the same read', async () => {
    const calls = newCalls();
    await mount({ agents: 25, calls, agent: 'renewals', delay: 1 });
    await settle();
    expect(calls.footprint[0]).toBe('renewals');
    expect(calls.footprint.filter((a) => a === 'renewals')).toHaveLength(1);
  });

  it('the next page reads its own rows only', async () => {
    const calls = newCalls();
    await mount({ agents: 60, calls });
    const before = calls.footprint.length;
    await act(async () => { all('button').find((b) => b.textContent === 'Next ›')!.click(); });
    await settle();
    expect(text()).toContain('13–24 of 60');
    expect(calls.footprint.length - before).toBeLessThanOrEqual(RISK_INPUTS_MAX);
    expect(calls.inputs).toHaveLength(2);
    expect(calls.summary).toBe(1);
  });
});

describe('a fleet within one read: read once, ordered across its pages', () => {
  const gaps = () => all('[data-gap]').map((e) => e.getAttribute('data-gap'));
  const isGap = (k: string | null) => k === 'rating_lower' || k === 'unguarded';
  const next = () => act(async () => { all('button').find((b) => b.textContent === 'Next ›')!.click(); });

  it('20 agents: one register read and one footprint each when the page opens, none on Next; every gap is on page 1', async () => {
    const calls = newCalls();
    await mount({ agents: 20, calls });
    await settle();
    expect(calls.inputs).toHaveLength(1);
    expect(calls.inputs[0]).toHaveLength(20);
    expect(calls.footprint).toHaveLength(20);
    expect(calls.summary).toBe(1);
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
    expect(text()).toContain(view.ORDER_NOTE_ALL);
    const first = gaps();
    const ids20 = sampleAgents(20).map((x) => x.agent.agentId);
    const idOf = (r: HTMLElement) => ids20.find((id) => r.textContent!.includes(id))!;
    const gapIds = new Set(all('[role="row"]').filter((r) => isGap(r.querySelector('[data-gap]')?.getAttribute('data-gap') ?? null)).map(idOf));
    await next();
    await settle();
    expect(text()).toContain('13–20 of 20');
    // Page 2 asked for nothing more.
    expect([calls.inputs.length, calls.footprint.length, calls.summary]).toEqual([1, 20, 1]);
    const second = gaps();
    const order = [...first, ...second];
    // Gap first across both pages: no gap after the first row without one.
    const lastGap = order.map(isGap).lastIndexOf(true);
    expect(order.slice(0, lastGap + 1).every(isGap)).toBe(true);
    expect(second.some(isGap)).toBe(false);
    // In name order, page 2 holds gaps: the order moved them to page 1.
    const byNamePage2 = view.byName(sampleAgents(20).map((x) => x.agent)).slice(AGENTS_PER_PAGE).map((a) => a.agentId);
    expect(byNamePage2.some((id) => gapIds.has(id))).toBe(true);
  });

  it('a link to an agent opens the page that holds it, in the settled order', async () => {
    const target = 'agent-0011';
    await mount({ agents: 20, agent: target });
    await settle();
    expect(rowOf(target).getAttribute('aria-selected')).toBe('true');
  });

  it('30 agents, Next with no agent in the address: the new page’s register is read once, for the agent it lands on', async () => {
    const reg: string[] = [];
    await mount({ agents: 30 }, (s) => { const real = s.readRegister; s.readRegister = (f, a) => { reg.push(a); return real(f, a); }; });
    expect(reg).toHaveLength(1);
    await next();
    await settle();
    // One more read, for the selected row of page 2 once its order settled, and the selection is that row.
    expect(reg).toHaveLength(2);
    const sel = all('[role="row"][aria-selected="true"]');
    expect(sel).toHaveLength(1);
    expect(sel[0].textContent).toContain(reg[1]);
    expect(sel[0]).toBe(all('[role="row"]').filter((r) => r.querySelector('[data-suggested]'))[0]);
  });

  it('30 agents: a page at a time, ordered within the page, and the footnote says so', async () => {
    const calls = newCalls();
    await mount({ agents: 30, calls });
    expect(calls.inputs).toHaveLength(1);
    expect(calls.inputs[0]).toHaveLength(12);
    expect(text()).toContain(view.ORDER_NOTE);
    await next();
    await settle();
    expect(calls.inputs).toHaveLength(2);
    expect(calls.inputs[1]).toHaveLength(12);
  });
});

describe('rows don’t move under the pointer', () => {
  type Pending = { fleetId: string; agentId: string; land: () => Promise<void> };
  /** Footprint reads that answer only when told to. */
  const held = (pending: Pending[]) => (s: ReturnType<typeof sampleReads>) => {
    const real = s.reads.footprint;
    s.reads.footprint = (fleetId, agentId) => new Promise((res, rej) => { pending.push({ fleetId, agentId, land: async () => { await real(fleetId, agentId).then(res, rej); } }); });
  };
  const ids = () => all('[role="row"]').slice(1).map((r) => r.querySelector('[data-suggested]') && (r.textContent ?? '')).filter(Boolean).map((t) => SAMPLES.find((x) => t!.includes(x.agent.agentId))!.agent.agentId);
  const landAll = async (pending: Pending[]) => { while (pending.length) { const p = pending.shift()!; await act(async () => { await p.land(); }); await settle(); } };
  const byName = [...SAMPLES].map((x) => x.agent).sort((a, b) => (a.name ?? a.agentId).localeCompare(b.name ?? b.agentId)).map((a) => a.agentId);

  it('name order while any footprint is loading; the gap-first order once, when the page settles; then never again', async () => {
    const pending: Pending[] = [];
    // The selected agent is the one whose footprint fails, so its Try again is on screen.
    await mount({ agent: 'ria-client-chat' }, held(pending));
    expect(ids()).toEqual(byName);
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('by-name');
    // Each landing changes a row's words, never its place.
    let landed = 0;
    while (pending.length) {
      const p = pending.shift()!;
      await act(async () => { await p.land(); }); await settle();
      landed++;
      if (landed < SAMPLES.length) expect(ids()).toEqual(byName);
    }
    expect(landed).toBe(SAMPLES.length);
    const settledOrder = ids();
    expect(settledOrder.slice(0, 2).sort()).toEqual(['lead-agent-bench', 'quote-assist']);
    expect(settledOrder).not.toEqual(byName);
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
    // The selection didn't change when the order was applied.
    expect(all('[role="row"][aria-selected="true"]')).toHaveLength(1);
    expect(all('[role="row"][aria-selected="true"]')[0].textContent).toContain('ria-client-chat');
    // A retry puts a row back to loading: it stays where it is, and so does every other row.
    const again = all('button').find((b) => b.textContent === 'Try again');
    expect(again).toBeTruthy();
    await act(async () => { again!.click(); });
    await settle();
    expect(pending.map((p) => p.agentId)).toEqual(['ria-client-chat']);
    expect(rowOf('ria-client-chat').querySelector('[data-suggested]')!.textContent).toBe('Checking');
    expect(ids()).toEqual(settledOrder);
    await landAll(pending);
    expect(ids()).toEqual(settledOrder);
  });

  describe('a fleet within one read', () => {
    const isGap = (k: string | null) => k === 'rating_lower' || k === 'unguarded';
    const ids20 = () => sampleAgents(20).map((x) => x.agent.agentId);
    const ids21 = () => sampleAgents(21).map((x) => x.agent.agentId);
    const shownIds21 = () => all('[role="row"]').filter((r) => r.querySelector('[data-suggested]')).map((r) => ids21().find((id) => r.textContent!.includes(id))!);
    const shownIds = () => all('[role="row"]').filter((r) => r.querySelector('[data-suggested]')).map((r) => ids20().find((id) => r.textContent!.includes(id))!);
    const byName20 = () => view.byName(sampleAgents(20).map((x) => x.agent)).map((a) => a.agentId);
    const press = (label: string) => act(async () => { all('button').find((b) => b.textContent === label)!.click(); });

    it('paged on before the order lands: page 2 keeps its rows; the order is used on coming back to page 1', async () => {
      const pending: Pending[] = [];
      await mount({ agents: 20 }, held(pending));
      await press('Next ›'); await settle();
      expect(shownIds()).toEqual(byName20().slice(12));
      await landAll(pending);
      // Everything has settled, but page 2 is what the viewer is looking at: nothing is swapped under them.
      expect(shownIds()).toEqual(byName20().slice(12));
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('by-name');
      await press('‹ Previous'); await settle();
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      const kinds = all('[data-gap]').map((e) => e.getAttribute('data-gap'));
      expect(isGap(kinds[0])).toBe(true);
      // A row is selected on the page shown.
      expect(all('[role="row"][aria-selected="true"]')).toHaveLength(1);
    });

    it('a link to an agent on page 2: that page stays put when the order lands', async () => {
      const pending: Pending[] = [];
      const target = byName20()[15];
      await mount({ agents: 20, agent: target }, held(pending));
      const before = shownIds();
      expect(before).toContain(target);
      await landAll(pending);
      expect(shownIds()).toEqual(before);
      expect(rowOf(target).getAttribute('aria-selected')).toBe('true');
    });

    it('the footnote says what is on screen: by name until the order is in use', async () => {
      const pending: Pending[] = [];
      await mount({ agents: 20 }, held(pending));
      await press('Next ›'); await settle();
      await landAll(pending);
      expect(text()).toContain(view.ORDER_NOTE_WAITING);
      expect(text()).not.toContain(view.ORDER_NOTE_ALL);
      await press('‹ Previous'); await settle();
      expect(text()).toContain(view.ORDER_NOTE_ALL);
    });

    it('25 agents, a link to one the order would push off page 1: it stays in view, highlighted, and the rows wait', async () => {
      const ids25 = sampleAgents(25).map((x) => x.agent.agentId);
      const idOf = (r: HTMLElement) => ids25.find((id) => r.textContent!.includes(id))!;
      const rowIds = () => all('[role="row"]').filter((r) => r.querySelector('[data-suggested]')).map(idOf);
      // Without a link: which agents on page 1 by name leave it once the order is in use.
      await mount({ agents: 25 });
      const ordered = rowIds();
      const byNamePage1 = view.byName(sampleAgents(25).map((x) => x.agent)).slice(0, 12).map((a) => a.agentId);
      const pushed = byNamePage1.filter((id) => !ordered.includes(id));
      expect(pushed.length).toBeGreaterThan(0);
      act(() => root?.unmount()); root = null; el.remove();
      const pending: Pending[] = [];
      await mount({ agents: 25, agent: pushed[0] }, held(pending));
      await landAll(pending);
      expect(rowIds()).toEqual(byNamePage1);
      expect(rowOf(pushed[0]).getAttribute('aria-selected')).toBe('true');
      expect(text()).toContain(view.ORDER_NOTE_WAITING);
    });

    it('the fleet changes while page 2 is shown: its other rows stay, a removed agent drops out, a new one goes last', async () => {
      await mount({ agents: 20 });
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      const page1 = shownIds21();
      await press('Next ›'); await settle();
      const page2 = shownIds21();
      expect(page2).toHaveLength(8);
      // One agent on page 2 leaves, agent-0020 joins: the list is read again.
      const gone = page2[3];
      const next = sampleReads({ agents: 21 });
      const read = next.reads.loadPackStatus;
      next.reads.loadPackStatus = async (f, pk) => {
        const r = await read(f, pk);
        return r.ok ? { ...r, status: { ...r.status, agents: { ...r.status.agents, items: r.status.agents.items.filter((x) => x.agentId !== gone) } } } : r;
      };
      await act(async () => {
        root!.render(h(DataRiskPage, {
          fleetId: SAMPLE_FLEET, userId: SAMPLE_USER, packs: samplePacks('owner'), onRetryPacks: () => {}, selectedParam: null, onSelect: () => {}, reads: next.reads, readRegister: next.readRegister,
        }));
      });
      await settle();
      expect(text()).toContain('13–20 of 20');
      expect(shownIds21()).toEqual([...page2.filter((id) => id !== gone), 'agent-0020']);
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      // Every agent reachable exactly once.
      await press('‹ Previous'); await settle();
      const p1 = shownIds21();
      await press('Next ›'); await settle();
      const all20 = [...p1, ...shownIds21()];
      expect(all20).toHaveLength(20);
      expect(new Set(all20)).toEqual(new Set([...page1, ...page2.filter((id) => id !== gone), 'agent-0020']));
    });

    it('the default selection is a row on page 1 once the order lands', async () => {
      const pending: Pending[] = [];
      await mount({ agents: 20 }, held(pending));
      await landAll(pending);
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      const sel = all('[role="row"][aria-selected="true"]');
      expect(sel).toHaveLength(1);
    });

    it('with no agent in the address, the detail opens on the first row with a gap once the order lands, not the first by name', async () => {
      const pending: Pending[] = [];
      const reg: string[] = [];
      await mount({}, (s) => { held(pending)(s); const real = s.readRegister; s.readRegister = (f, a) => { reg.push(a); return real(f, a); }; });
      const firstByName = view.byName(SAMPLES.map((x) => x.agent))[0];
      // Nothing of the register is read before the order lands.
      expect(reg).toEqual([]);
      // While loading: the first by name.
      expect(el.querySelector('[data-why] p')!.textContent).toMatch(new RegExp(`^${firstByName.name}:`));
      await landAll(pending);
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      const body = all('[role="row"]').filter((r) => r.querySelector('[data-suggested]'));
      const sel = all('[role="row"][aria-selected="true"]');
      expect(sel).toHaveLength(1);
      // The top row, and it has a gap (the order puts gaps first).
      expect(sel[0]).toBe(body[0]);
      expect(sel[0].querySelector('[data-gap]')!.className).toMatch(/gapWarn/);
      const name = SAMPLES.find((x) => sel[0].textContent!.includes(x.agent.agentId))!.agent.name;
      expect(name).not.toBe(firstByName.name);
      expect(el.querySelector('[data-why] p')!.textContent).toMatch(new RegExp(`^${name}:`));
      // Its register is read once, for the agent the page lands on.
      expect(reg).toEqual([SAMPLES.find((x) => x.agent.name === name)!.agent.agentId]);
      expect(el.querySelector('[data-why] p')!.textContent).toContain('your rating');
    });

    it('with no row with a gap, the detail opens on the top row', async () => {
      const rows = [{ agent: { agentId: 'b' }, gap: { kind: 'none' } }, { agent: { agentId: 'a' }, gap: { kind: 'not_enough' } }] as unknown as Parameters<typeof view.firstPick>[0];
      expect(view.firstPick(rows)).toBe('b');
      expect(view.firstPick([...rows, { agent: { agentId: 'c' }, gap: { kind: 'unguarded', tools: 1 } } as never])).toBe('c');
      expect(view.firstPick([])).toBeNull();
    });

    it('an agent the viewer picked (in the address) stays selected when the order lands', async () => {
      const pending: Pending[] = [];
      const reg: string[] = [];
      await mount({ agent: 'renewals' }, (s) => { held(pending)(s); const real = s.readRegister; s.readRegister = (f, a) => { reg.push(a); return real(f, a); }; });
      // A linked agent's register doesn't wait for the order: it is read straight away, and only once.
      expect(reg).toEqual(['renewals']);
      await landAll(pending);
      expect(reg).toEqual(['renewals']);
      expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
      expect(el.querySelector('[data-why] p')!.textContent).toMatch(/^Renewals:/);
      expect(all('[role="row"][aria-selected="true"]')[0].textContent).toContain('renewals');
    });
  });

  it('a new page starts in name order again', async () => {
    const pending: Pending[] = [];
    await mount({ agents: 30 }, held(pending));
    await landAll(pending);
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('settled');
    await act(async () => { all('button').find((b) => b.textContent === 'Next ›')!.click(); });
    await settle();
    expect(el.querySelector('[data-ordered]')!.getAttribute('data-ordered')).toBe('by-name');
  });
});

describe('the Footprint row (collapsed view)', () => {
  const head = () => el.querySelector('[data-footprint] button.wr-disc') as HTMLButtonElement;
  const line = () => el.querySelector('[data-footprint-line]')!.textContent;
  const limits = () => el.querySelector('.wr-fp-limits');

  it('a tool with no guard opens it, and its line says so; Tools asked for, the Why line and the Register stay open', async () => {
    await mount({ agent: 'lead-agent-bench' });
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(line()).toBe('2 models · 2 tools · 1 unguarded');
    expect(el.querySelector('[data-footprint]')!.textContent).toContain('Places its tools sent to');
    expect(el.querySelector('[data-why]')).not.toBeNull();
    expect(text()).toContain(TOOLS_CAPTION);
    expect(text()).toContain('Register');
    // "What the footprint doesn't show" is a closed row inside, opened from its button.
    expect(limits()!.querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
    expect(limits()!.querySelector('li')).toBeNull();
    await act(async () => { (limits()!.querySelector('button') as HTMLButtonElement).click(); });
    expect(limits()!.querySelector('button')!.getAttribute('aria-expanded')).toBe('true');
    expect(limits()!.querySelectorAll('li').length).toBeGreaterThan(0);
  });

  it('a place off the list opens it; so does a footprint that may be incomplete, said in the line', async () => {
    await mount({ agent: 'quote-assist' });
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(line()).toContain('1 place off the list');
    act(() => root?.unmount()); el.remove();
    await mount({ agent: 'batch-summarizer' });
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(line()).toMatch(/may be incomplete$/);
  });

  it('a calm footprint is a closed row that says its counts, opened from its button', async () => {
    await mount({ agent: 'doc-router' });
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(line()).toBe('1 model · 2 tools');
    expect(el.querySelector('[data-footprint]')!.textContent).not.toContain('Places its tools sent to');
    await act(async () => { head().click(); });
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-footprint]')!.textContent).toContain('Places its tools sent to');
  });

  it('footprintRow: loading, failed (in red) and hidden reads, and no calls yet', () => {
    expect(view.footprintRow({ kind: 'loading' })).toEqual({ line: 'Loading…', attention: false });
    expect(view.footprintRow({ kind: 'error' })).toEqual({ line: 'Couldn’t load', attention: true, tone: 'bad' });
    expect(view.footprintRow({ kind: 'hidden' })).toEqual({ line: 'Not available', attention: false });
    expect(view.footprintRow({ kind: 'ok', footprint: { ...SAMPLE_FOOTPRINT, calls: { ...SAMPLE_FOOTPRINT.calls, read: 0 } } })).toEqual({ line: 'No calls yet', attention: false });
  });

  it('footprintRow: no calls read but the read may be incomplete still says so, amber and open', () => {
    const none = { ...SAMPLE_FOOTPRINT, calls: { ...SAMPLE_FOOTPRINT.calls, read: 0 } };
    expect(view.footprintRow({ kind: 'ok', footprint: { ...none, mayBeIncomplete: true } })).toEqual({ line: 'No calls yet · may be incomplete', attention: true, tone: 'warn' });
  });

  it('footprintRow: a cut list reads "N+", singular words for one, and an incomplete read with tools all guarded still opens', () => {
    const guarded = SAMPLE_FOOTPRINT.tools.slice(0, 1).map((t) => ({ ...t, guards: ['blocked' as const] }));
    const f = { ...SAMPLE_FOOTPRINT, models: SAMPLE_FOOTPRINT.models.slice(0, 1), tools: guarded, destinations: SAMPLE_FOOTPRINT.destinations, modelsCut: true, toolsCut: true, destinationsCut: true };
    expect(view.footprintRow({ kind: 'ok', footprint: f })).toEqual({ line: '1+ model · 1+ tool · 1+ place off the list', attention: true, tone: 'warn' });
    expect(view.footprintRow({ kind: 'ok', footprint: { ...f, destinations: [], destinationsCut: false, modelsCut: false, toolsCut: false, mayBeIncomplete: true } }))
      .toEqual({ line: '1 model · 1 tool · may be incomplete', attention: true, tone: 'warn' });
  });

  it('a failed footprint read on the page: the row is first in its card, open, red, with Try again', async () => {
    await mount({ agent: 'ria-client-chat' });
    const head = el.querySelector('[data-footprint] button.wr-disc') as HTMLButtonElement;
    expect([head.getAttribute('aria-expanded'), head.className]).toEqual(['true', 'wr-disc wr-disc--first']);
    expect([line(), el.querySelector('[data-footprint-line]')!.closest('.wr-disc__note')!.getAttribute('data-tone')]).toEqual(['Couldn’t load', 'bad']);
    expect(el.querySelector('[data-footprint]')!.textContent).toContain('Try again');
  });

  it('Try again never shuts the row under the pointer: it stays open through the read, and the keyboard is back on Try again', async () => {
    await mount({ agent: 'ria-client-chat' });
    const tryAgain = () => all('[data-footprint] button').find((b) => b.textContent === 'Try again');
    tryAgain()!.focus();
    await act(async () => { tryAgain()!.click(); });
    // While the read is out: still open (it used to shut as "Loading…" isn't attention).
    expect(head().getAttribute('aria-expanded')).toBe('true');
    await settle();
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(line()).toBe('Couldn’t load');
    expect(document.activeElement).toBe(tryAgain());
  });

  it('the closed line is the table’s "Seen using" words, then what needs a look; no "0 places off the list"', async () => {
    await mount({ agent: 'lead-agent-bench' });
    const seen = view.seenUsingText({ kind: 'ok', footprint: { ...SAMPLE_FOOTPRINT, destinations: [] } });
    expect(seen).not.toMatch(/places off the list/);
    expect(view.footprintRow({ kind: 'ok', footprint: { ...SAMPLE_FOOTPRINT, destinations: [] } }).line.startsWith(seen!)).toBe(true);
    expect(line()).not.toMatch(/\b0 places/);
  });

  it('footprintRow counts unguarded tools as the Gap does: only tools asked for, and none while rules are off', () => {
    const calm = { ...SAMPLE_FOOTPRINT, destinations: [] };
    // deny_claim and read_claim are asked for with no guard; web_search is run by the provider with no guard too.
    expect(view.footprintRow({ kind: 'ok', footprint: calm }).line).toMatch(/ · 3 unguarded$/);
    // Offered but never asked for, with no guard: not counted.
    const offeredOnly = { ...calm, tools: calm.tools.map((t) => ({ ...t, guards: t.requested > 0 ? ['blocked' as const] : [] })) };
    expect(view.footprintRow({ kind: 'ok', footprint: offeredOnly })).toEqual({ line: '2 models · 5 tools', attention: false });
    // Rules off: no tool reads as unguarded, so the row stays closed and plain.
    expect(view.footprintRow({ kind: 'ok', footprint: { ...calm, rulesOn: false } })).toEqual({ line: '2 models · 5 tools', attention: false });
  });
});

describe('late replies are dropped', () => {
  type Pending = { fleetId: string; agentId: string; land: () => Promise<void> };
  const pending: Pending[] = [];
  const calls = { started: 0 };
  const held = (s: ReturnType<typeof sampleReads>) => {
    const real = s.reads.footprint;
    s.reads.footprint = (fleetId, agentId) => { calls.started++; return new Promise((res, rej) => { pending.push({ fleetId, agentId, land: async () => { await real(fleetId, agentId).then(res, rej); } }); }); };
  };
  const packsFor = (fleetId: string) => { const p = samplePacks('owner'); return p.kind === 'ok' ? { ...p, data: { ...p.data, fleetId } } : p; };
  const page = (fleetId: string, sample: ReturnType<typeof sampleReads>) => h(DataRiskPage, {
    fleetId, userId: SAMPLE_USER, packs: packsFor(fleetId), onRetryPacks: () => {}, selectedParam: null, onSelect: () => {}, reads: sample.reads, readRegister: sample.readRegister,
  });
  const start = async (agents: number) => {
    pending.length = 0; calls.started = 0;
    const sample = sampleReads({ agents }); held(sample);
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root!.render(page(SAMPLE_FLEET, sample)); });
    await settle();
    return sample;
  };

  it('after a page change: a reply for the page left is not shown, and starts no read for it', async () => {
    await start(60);
    const old = pending.splice(0);
    expect(old).toHaveLength(FOOTPRINTS_AT_ONCE);
    await act(async () => { all('button').find((b) => b.textContent === 'Next ›')!.click(); });
    await settle();
    const before = calls.started;
    for (const p of old) await act(async () => { await p.land(); });
    await settle();
    expect(text()).toContain('13–24 of 60');
    // Every row on the new page still waits for its own read; none shows the old page's answer.
    expect(all('[data-suggested]').every((e) => e.getAttribute('data-suggested') === 'checking')).toBe(true);
    expect(pending.every((p) => !old.some((o) => o.agentId === p.agentId))).toBe(true);
    expect(calls.started - before).toBeLessThanOrEqual(FOOTPRINTS_AT_ONCE);
  });

  it('after a fleet change: the old fleet’s reply is not shown for the same agent id', async () => {
    const sample = await start(10);
    const old = pending.splice(0);
    await act(async () => { root!.render(page('fleet-b', sample)); });
    await settle();
    expect(pending.every((p) => p.fleetId === 'fleet-b')).toBe(true);
    for (const p of old) await act(async () => { await p.land(); });
    await settle();
    expect(all('[data-suggested]').length).toBe(10);
    expect(all('[data-suggested]').every((e) => e.getAttribute('data-suggested') === 'checking')).toBe(true);
    expect(el.querySelector('[data-tool]')).toBeNull();
  });

  it('after the page is gone: a reply changes nothing and starts nothing', async () => {
    await start(10);
    const old = pending.splice(0);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    act(() => root!.unmount()); root = null;
    const before = calls.started;
    for (const p of old) await p.land();
    await new Promise((r) => setTimeout(r, 5));
    expect(calls.started).toBe(before);
    expect(pending).toHaveLength(0);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a fleet in the address the viewer owns but hasn’t opened: the fleet login, not the owner-only line', async () => {
    const auth = { status: 'unauthenticated', fleetId: null, needs: null, retryableError: null, loginError: '', loginLoading: false, login: vi.fn(), logout: vi.fn(), retry: vi.fn() } as unknown as NonNullable<Parameters<typeof OtherFleet>[0]['auth']>;
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    for (const reply of [{ ok: true as const, fleetId: 'my-fleet' }, { ok: false as const, kind: 'hidden' as const, error: '' }]) {
      await act(async () => { root!.render(h(OtherFleet, { key: JSON.stringify(reply), fleetId: 'my-fleet', auth, access: async () => reply })); });
      await settle();
      expect(text()).not.toContain(view.OWNER_ONLY_LINE);
      expect(el.querySelector('[data-state]')).toBeNull();
      expect(el.querySelector('input, form, button, a')).not.toBeNull();
    }
    // A reviewer still gets their line, with or without a fleet open.
    await act(async () => { root!.render(h(OtherFleet, { key: 'r', fleetId: 'my-fleet', auth, access: async () => ({ ok: false as const, kind: 'reviewer' as const, error: '' }) })); });
    await settle();
    expect(state('reviewer')).toBe(view.REVIEWER_LINE);
    // With another fleet open: a line, not a login over the open session.
    await act(async () => { root!.render(h(OtherFleet, { key: 'o', fleetId: 'my-fleet', auth: { ...auth, status: 'authenticated', fleetId: 'open-fleet' }, access: async () => ({ ok: true as const, fleetId: 'my-fleet' }) })); });
    await settle();
    expect(state('own-fleet')).toBe(view.OWN_FLEET_LINE);
  });
});

describe('reading again', () => {
  const button = (label: string, within: ParentNode = el) => {
    const b = [...within.querySelectorAll('button')].find((x) => x.textContent === label);
    expect(b, `a "${label}" button`).toBeTruthy();
    return b!;
  };
  const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };

  it('the agent list: Try again reads it again and shows the rows', async () => {
    const list = vi.fn();
    await mount({}, (s) => {
      const real = s.reads.loadPackStatus;
      s.reads.loadPackStatus = (...a) => { list(); return list.mock.calls.length === 1 ? Promise.resolve({ ok: false as const, kind: 'error' as const, error: 'x' }) : real(...a); };
    });
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Couldn’t load the agents.');
    expect(all('[data-suggested]')).toHaveLength(0);
    await click(button('Try again'));
    expect(list).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(all('[data-suggested]')).toHaveLength(10);
  });

  it('the register: Try again reads the selected agent’s entry again and shows its five lines', async () => {
    const read = vi.fn();
    await mount({ agent: 'quote-assist' }, (s) => {
      const real = s.readRegister;
      s.readRegister = (f, a) => { read(a); return read.mock.calls.length === 1 ? Promise.resolve({ ok: false as const, kind: 'error' as const, error: 'x' }) : real(f, a); };
    });
    const alert = all('[role="alert"]').find((a) => a.textContent?.includes('Couldn’t load the register.'))!;
    expect(alert).toBeTruthy();
    expect(el.querySelector('[data-register-summary]')).toBeNull();
    await click(button('Try again', alert));
    expect(read.mock.calls).toEqual([['quote-assist'], ['quote-assist']]);
    expect(all('[data-register-summary] dt')).toHaveLength(5);
    expect(all('[role="alert"]').some((a) => a.textContent?.includes('register'))).toBe(false);
  });

  it('Edit, then Save: the summary and the risk inputs are read again and the row shows the new rating', async () => {
    const calls = newCalls();
    const saved = { rating: 'medium' as 'medium' | 'high' };
    const save = vi.fn(async (_f: string, _a: string, input: unknown) => { saved.rating = 'high'; return { ok: true as const, entry: { ...(input as object), riskRating: 'high' } as never, updatedAt: '2026-12-06T12:00:00.000Z' }; });
    await mount({ agent: 'quote-assist', calls, registerDeps: { save, note: async () => {} } }, (s) => {
      const { summary } = s.reads;
      s.reads.summary = async (f) => { const r = await summary(f); return r.ok ? { ...r, rows: r.rows.map((x) => (x.agentId === 'quote-assist' ? { ...x, riskRating: saved.rating } : x)) } : r; };
    });
    expect(rowOf('quote-assist').querySelector('[data-gap]')!.textContent).toBe('Your rating is lower');
    expect([calls.summary, calls.inputs.length]).toEqual([1, 1]);
    const place = all('[role="row"]').indexOf(rowOf('quote-assist'));
    await click(button('Edit'));
    expect(el.querySelector('[data-register-editing]')).not.toBeNull();
    await click(button('Save'));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0].slice(0, 2)).toEqual([SAMPLE_FLEET, 'quote-assist']);
    expect([calls.summary, calls.inputs.length]).toEqual([2, 2]);
    // The row: the new rating, a Gap that follows it, and the same place in the list.
    expect(rowOf('quote-assist').children[2].textContent).toBe('High');
    expect(rowOf('quote-assist').querySelector('[data-gap]')!.textContent).toBe('2 tools unguarded');
    expect(all('[role="row"]').indexOf(rowOf('quote-assist'))).toBe(place);
    expect(el.querySelector('[data-why] p')!.textContent).toBe('Quote assist: suggested High · your rating High');
    // No footprint is read again for a register save.
    expect(new Set(calls.footprint).size).toBe(calls.footprint.length);
    await click(button('Done'));
    expect(el.querySelector('[data-register-summary]')!.textContent).toContain('High');
  });

  it('one agent’s footprint: Try again reads that agent only and the row fills in', async () => {
    const calls = newCalls();
    let failed = false;
    await mount({ agent: 'quote-assist', calls }, (s) => {
      const real = s.reads.footprint;
      s.reads.footprint = async (f, a) => { if (a === 'quote-assist' && !failed) { failed = true; calls.footprint.push(a); throw new Error('sample'); } return real(f, a); };
    });
    expect(rowOf('quote-assist').textContent).toContain('Couldn’t load');
    expect(el.querySelector('[data-tool]')).toBeNull();
    const before = [...calls.footprint];
    const alert = all('[role="alert"]').find((a) => a.textContent?.includes('Couldn’t load the footprint.'))!;
    expect(alert).toBeTruthy();
    await click(button('Try again', alert));
    expect(calls.footprint.slice(before.length)).toEqual(['quote-assist']);
    expect(rowOf('quote-assist').textContent).toContain('2 models · 4 tools · 1 place off the list');
    expect(rowOf('quote-assist').querySelector('[data-suggested]')!.textContent).toBe('High');
    expect(all('[data-tool]')).toHaveLength(4);
    expect(all('[role="alert"]')).toHaveLength(0);
  });
});

describe('two saves, answered out of order', () => {
  it('an older summary or risk-inputs read that answers last does not replace the newer one', async () => {
    type Held = { land: () => Promise<void> };
    const held = { summary: [] as Held[], inputs: [] as Held[] };
    const n = { summary: 0, inputs: 0 };
    const save = vi.fn(async (_f: string, _a: string, input: unknown) => ({ ok: true as const, entry: input as never, updatedAt: '2026-12-06T12:00:00.000Z' }));
    await mount({ agent: 'quote-assist', registerDeps: { save, note: async () => {} } }, (s) => {
      const { summary, riskInputs } = s.reads;
      // Read 1 answers at once. Read 2 (after the first save) holds stale answers for Payout bot; read 3 holds the newest.
      s.reads.summary = (f) => {
        const call = ++n.summary;
        const reply = async () => { const r = await summary(f); return r.ok && call === 2 ? { ...r, rows: r.rows.map((x) => (x.agentId === 'payout-bot' ? { ...x, riskRating: 'low' as const } : x)) } : r; };
        return call === 1 ? reply() : new Promise((res) => { held.summary.push({ land: async () => res(await reply()) }); });
      };
      s.reads.riskInputs = (f, ids) => {
        const call = ++n.inputs;
        const reply = async () => { const r = await riskInputs(f, ids); return r.ok && call === 2 ? { ...r, inputs: r.inputs.map((x) => (x.agentId === 'payout-bot' ? { ...x, consumerImpact: false, financialImpact: false } : x)) } : r; };
        return call === 1 ? reply() : new Promise((res) => { held.inputs.push({ land: async () => res(await reply()) }); });
      };
    });
    const payout = () => [rowOf('payout-bot').children[2].textContent, rowOf('payout-bot').querySelector('[data-suggested]')!.textContent];
    expect(payout()).toEqual(['High', 'High']);
    const press = async (label: string) => { const b = all('button').find((x) => x.textContent === label); expect(b).toBeTruthy(); await act(async () => { b!.click(); }); await settle(); };
    await press('Edit');
    await press('Save');
    await press('Save');
    expect(save).toHaveBeenCalledTimes(2);
    expect([n.summary, n.inputs, held.summary.length, held.inputs.length]).toEqual([3, 3, 2, 2]);
    // The last answers stay on screen while both re-reads are out.
    expect(payout()).toEqual(['High', 'High']);
    // The newest reads answer first, then the older ones.
    for (const h2 of [held.summary[1], held.inputs[1], held.summary[0], held.inputs[0]]) { await act(async () => { await h2.land(); }); await settle(); }
    expect(payout()).toEqual(['High', 'High']);
    expect(rowOf('payout-bot').querySelector('[data-gap]')!.getAttribute('data-gap')).toBe('unnamed');
    // In order, a stale answer would have shown: the older read alone does change the row when it is the newest.
    expect(el.querySelector('[data-gap="unnamed"]')!.getAttribute('role')).toBe('img');
    expect(el.querySelector('[data-gap="unnamed"]')!.getAttribute('aria-label')).toBe('No gap named');
  });

  it('the same stale answers do show when they are the newest read (the test above is not passing by accident)', async () => {
    const n = { summary: 0, inputs: 0 };
    const save = vi.fn(async (_f: string, _a: string, input: unknown) => ({ ok: true as const, entry: input as never, updatedAt: '2026-12-06T12:00:00.000Z' }));
    await mount({ agent: 'quote-assist', registerDeps: { save, note: async () => {} } }, (s) => {
      const { summary, riskInputs } = s.reads;
      s.reads.summary = async (f) => { const call = ++n.summary; const r = await summary(f); return r.ok && call === 2 ? { ...r, rows: r.rows.map((x) => (x.agentId === 'payout-bot' ? { ...x, riskRating: 'low' as const } : x)) } : r; };
      s.reads.riskInputs = async (f, ids) => { const call = ++n.inputs; const r = await riskInputs(f, ids); return r.ok && call === 2 ? { ...r, inputs: r.inputs.map((x) => (x.agentId === 'payout-bot' ? { ...x, consumerImpact: false, financialImpact: false } : x)) } : r; };
    });
    for (const label of ['Edit', 'Save']) { const b = all('button').find((x) => x.textContent === label); expect(b).toBeTruthy(); await act(async () => { b!.click(); }); await settle(); }
    expect([rowOf('payout-bot').children[2].textContent, rowOf('payout-bot').querySelector('[data-suggested]')!.textContent]).toEqual(['Low', 'No warning signs seen']);
  });
});

describe('the session', () => {
  const pageReads = () => [actions.checkDataRiskAccess, actions.loadFleetRegisterSummary, actions.loadRiskInputs, actions.loadAgentRegister, packActions.loadPackStatus, live.api.agentFootprint, live.api.agentFootprints, live.api.fleetReport, live.api.agentNamesGet] as ReturnType<typeof vi.fn>[];
  const render = async () => { await act(async () => { root!.render(h(DataRiskView)); }); await settle(); };

  it('while the session loads nothing is asked; once it is known each read goes out once', async () => {
    forgetPacks();
    const sample = sampleReads({ agents: 3 });
    const packs = samplePacks('owner');
    live.auth = { status: 'authenticated', fleetId: SAMPLE_FLEET, needs: null };
    live.session = { data: null, status: 'loading' };
    live.api.packsGet.mockResolvedValue(packs.kind === 'ok' ? packs.data : null);
    vi.mocked(actions.checkDataRiskAccess).mockImplementation(sample.reads.access);
    vi.mocked(packActions.loadPackStatus).mockImplementation((f, p) => sample.reads.loadPackStatus(f, p));
    vi.mocked(actions.loadFleetRegisterSummary).mockImplementation(sample.reads.summary);
    vi.mocked(actions.loadRiskInputs).mockImplementation(sample.reads.riskInputs);
    vi.mocked(actions.loadAgentRegister).mockImplementation(sample.readRegister);
    live.api.agentFootprint.mockImplementation((f: string, a: string) => sample.reads.footprint(f, a));
    live.api.agentFootprints.mockImplementation(async (f: string, ids: string[]) => ({ fleetId: f, footprints: await Promise.all(ids.map((a) => sample.reads.footprint(f, a))) }));
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    try {
      await render();
      for (const f of pageReads()) expect(f).not.toHaveBeenCalled();
      expect(el.querySelector('[data-suggested]')).toBeNull();
      expect(el.querySelector('[aria-busy="true"], [role="status"]')).not.toBeNull();

      live.session = { data: { user: { id: 'user-1' } }, status: 'authenticated' };
      await render();
      expect(all('[data-suggested]')).toHaveLength(3);
      expect(actions.checkDataRiskAccess).toHaveBeenCalledTimes(1);
      expect(packActions.loadPackStatus).toHaveBeenCalledTimes(1);
      expect(actions.loadFleetRegisterSummary).toHaveBeenCalledTimes(1);
      expect(actions.loadRiskInputs).toHaveBeenCalledTimes(1);
      expect(actions.loadAgentRegister).toHaveBeenCalledTimes(1);
      // Each agent's footprint asked for once: the selected agent's on its own, the other two in one call.
      expect(live.api.agentFootprint).toHaveBeenCalledTimes(1);
      expect(live.api.agentFootprints).toHaveBeenCalledTimes(1);
      expect([live.api.agentFootprint.mock.calls[0][1], ...live.api.agentFootprints.mock.calls[0][1]].sort()).toEqual(SAMPLES.slice(0, 3).map((x) => x.agent.agentId).sort());
      // A later render with the same session asks nothing more.
      await render();
      expect(actions.checkDataRiskAccess).toHaveBeenCalledTimes(1);
      expect(live.api.agentFootprint).toHaveBeenCalledTimes(1);
      expect(live.api.agentFootprints).toHaveBeenCalledTimes(1);
    } finally {
      live.auth = { status: 'checking', fleetId: null, needs: null };
      live.session = { data: null, status: 'unauthenticated' };
      forgetPacks();
    }
  });
});

describe('small rules', () => {
  it('pages, the page of an agent, and the address', () => {
    expect(pageOf(Array.from({ length: 60 }, (_, i) => i), 9, AGENTS_PER_PAGE)).toMatchObject({ page: 4, pages: 5, from: 49, to: 60 });
    expect(pageOf([], 3, AGENTS_PER_PAGE)).toMatchObject({ page: 0, pages: 1, from: 0, to: 0, rows: [] });
    const agents = Array.from({ length: 60 }, (_, i) => ({ agentId: `a${i}`, name: null }));
    expect(view.pageOfAgent(agents, 'a30')).toBe(2);
    expect(view.pageOfAgent(agents, 'gone')).toBe(0);
    expect(view.dataRiskHref('/data-risk', new URLSearchParams('agent=a&x=1'), 'b c')).toBe('/data-risk?agent=b+c&x=1');
  });

  it('the two ratings differ only for High or Medium against a rating', () => {
    expect(view.ratingDiffers('high', 'medium')).toBe(true);
    expect(view.ratingDiffers('medium', 'low')).toBe(true);
    expect(view.ratingDiffers('high', 'high')).toBe(false);
    expect(view.ratingDiffers('high', null)).toBe(false);
    expect(view.ratingDiffers('no_signs', 'low')).toBe(false);
    expect(view.ratingDiffers('not_enough', 'high')).toBe(false);
  });

  it('which pack the list reads from', () => {
    expect(view.packChoice({ kind: 'loading' }, SAMPLE_FLEET).kind).toBe('wait');
    expect(view.packChoice({ kind: 'error' }, SAMPLE_FLEET).kind).toBe('error');
    expect(view.packChoice({ kind: 'hidden' }, SAMPLE_FLEET).kind).toBe('not_offered');
    expect(view.packChoice(samplePacks('owner'), SAMPLE_FLEET)).toEqual({ kind: 'on', packId: 'insurance' });
    expect(view.packChoice(samplePacks('pack-off'), SAMPLE_FLEET).kind).toBe('off');
    expect(view.packChoice(samplePacks('owner'), 'another-fleet').kind).toBe('wait');
  });
});

// An engine with agent_footprints: the same page from fewer requests. Every test above runs without it
// (the sample reads have no `footprints`), which is what an older engine gets.
describe('footprints in one call (an engine with agent_footprints)', () => {
  type Sample = ReturnType<typeof sampleReads>;
  type Batch = NonNullable<Awaited<ReturnType<NonNullable<Sample['reads']['footprints']>>>>;
  type Asked = { one?: string; many?: string[] };
  const { WhiteRoomApiError } = live.real;
  /**
   * The sample's read for one agent behind both calls, so both give the same footprints: `asked` lists each
   * request the page sent. `change`: what the engine's reply becomes. `hold`: the call for many never answers.
   */
  const engine = (asked: Asked[], opts: { change?: (r: Batch) => Batch | null; hold?: boolean; fail?: () => Error } = {}) => (s: Sample) => {
    const real = s.reads.footprint;
    s.reads.footprint = (f, a) => { asked.push({ one: a }); return real(f, a); };
    s.reads.footprints = async (f, ids) => {
      asked.push({ many: ids });
      if (opts.hold) await new Promise(() => {});
      if (opts.fail) throw opts.fail();
      // As the engine does: an agent whose read fails gets an error marker, and the rest still come back.
      const r: Batch = { fleetId: f, footprints: await Promise.all(ids.map((id) => real(f, id).catch(() => ({ agentId: id, error: 'The footprint couldn’t be read. Try again.' })))) };
      return opts.change ? opts.change(r) : r;
    };
  };
  const ones = (asked: Asked[]) => asked.flatMap((a) => (a.one ? [a.one] : []));
  const manys = (asked: Asked[]) => asked.flatMap((a) => (a.many ? [a.many] : []));
  const remount = () => { act(() => root?.unmount()); root = null; el.remove(); };
  const next = async () => { await act(async () => { all('button').find((b) => b.textContent === 'Next ›')!.click(); }); await settle(); };

  it('the first page, 12 agents: 2 requests where there were 12, and the same page', async () => {
    const each = newCalls();
    await mount({ agents: 12, calls: each });
    expect(each.footprint).toHaveLength(12);
    const before = el.innerHTML;
    remount();
    const asked: Asked[] = [];
    await mount({ agents: 12 }, engine(asked));
    // The selected agent's own read, then the other 11 rows in one call.
    expect(asked).toHaveLength(2);
    expect(asked[0].one).toBe(each.footprint[0]);
    expect(asked[1].many).toHaveLength(11);
    expect([asked[0].one, ...asked[1].many!].sort()).toEqual([...each.footprint].sort());
    expect(el.innerHTML).toBe(before);
    expect(all('[data-suggested="checking"]')).toHaveLength(0);
  });

  it('the next page: 2 requests for its 12 rows, none for the page left', async () => {
    const asked: Asked[] = [];
    await mount({ agents: 60 }, engine(asked));
    expect(asked).toHaveLength(2);
    const first = new Set([asked[0].one!, ...asked[1].many!]);
    await next();
    expect(text()).toContain('13–24 of 60');
    expect(asked).toHaveLength(4);
    expect(asked[2].one).toBeTruthy();
    expect(asked[3].many).toHaveLength(11);
    expect([asked[2].one!, ...asked[3].many!].some((id) => first.has(id))).toBe(false);
    expect(all('[data-suggested="checking"]')).toHaveLength(0);
  });

  it('a selected agent: its own read goes first and its row and panel don’t wait for the call for the rest', async () => {
    const asked: Asked[] = [];
    await mount({ agents: 25, agent: 'quote-assist' }, engine(asked, { hold: true }));
    expect(asked[0]).toEqual({ one: 'quote-assist' });
    expect(asked[1].many).toHaveLength(24);
    expect(asked[1].many).not.toContain('quote-assist');
    expect(asked).toHaveLength(2);
    // The call for the other 24 is still out: they wait, the selected agent is shown.
    expect(rowOf('quote-assist').querySelector('[data-suggested]')!.textContent).toBe('High');
    expect(all('[data-tool]')).toHaveLength(4);
    expect(all('[data-suggested="checking"]')).toHaveLength(AGENTS_PER_PAGE - 1);
  });

  it('an agent the engine marks failed: that row says so, the rest show, and nothing is asked again', async () => {
    const asked: Asked[] = [];
    await mount({ agent: 'quote-assist' }, engine(asked));
    expect(rowOf('ria-client-chat').textContent).toContain('Couldn’t load');
    expect(rowOf('ria-client-chat').querySelector('[data-gap]')!.textContent).toBe('Not enough data');
    expect(rowOf('quote-assist').querySelector('[data-suggested]')!.textContent).toBe('High');
    expect(rowOf('payout-bot').textContent).not.toContain('Couldn’t load');
    expect(asked).toHaveLength(2);
  });

  it('Try again for one agent’s footprint reads that agent only', async () => {
    const asked: Asked[] = [];
    let failed = false;
    await mount({ agent: 'quote-assist' }, (s) => {
      const real = s.reads.footprint;
      s.reads.footprint = async (f, a) => { if (a === 'quote-assist' && !failed) { failed = true; throw new Error('sample'); } return real(f, a); };
      engine(asked)(s);
    });
    expect(rowOf('quote-assist').textContent).toContain('Couldn’t load');
    const alert = all('[role="alert"]').find((a) => a.textContent?.includes('Couldn’t load the footprint.'))!;
    const before = asked.length;
    await act(async () => { [...alert.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click(); });
    await settle();
    expect(asked.slice(before)).toEqual([{ one: 'quote-assist' }]);
    expect(rowOf('quote-assist').querySelector('[data-suggested]')!.textContent).toBe('High');
    expect(all('[data-tool]')).toHaveLength(4);
  });

  it('an entry that names another fleet or agent is never shown; the rest of the call is', async () => {
    const asked: Asked[] = [];
    await mount({ agent: 'renewals' }, engine(asked, {
      change: (r) => ({ ...r, footprints: r.footprints.map((f) => (f.agentId === 'quote-assist' ? { ...f, fleetId: 'another-fleet' } : f.agentId === 'payout-bot' ? { ...r.footprints.find((x) => x.agentId === 'quote-assist')!, agentId: 'quote-assist' } : f)) }),
    }));
    for (const id of ['quote-assist', 'payout-bot']) {
      expect(rowOf(id).textContent).toContain('Couldn’t load');
      expect(rowOf(id).textContent).not.toContain('4 tools');
    }
    expect(rowOf('lead-agent-bench').textContent).not.toContain('Couldn’t load');
    expect(rowOf('lead-agent-bench').querySelector('[data-suggested]')!.getAttribute('data-suggested')).not.toBe('checking');
  });

  it('a reply that names another fleet: none of its agents is shown', async () => {
    const asked: Asked[] = [];
    await mount({ agent: 'renewals' }, engine(asked, { change: (r) => ({ ...r, fleetId: 'another-fleet' }) }));
    for (const id of asked[1].many!) expect(rowOf(id).textContent).toContain('Couldn’t load');
    expect(rowOf('renewals').textContent).not.toContain('Couldn’t load');
    expect(asked).toHaveLength(2);
  });

  it('the call fails whole: each of its rows says so, as a failed read for one agent does', async () => {
    const asked: Asked[] = [];
    await mount({ agent: 'renewals' }, engine(asked, { fail: () => new WhiteRoomApiError('HTTP 503', 503) }));
    for (const id of asked[1].many!) expect(rowOf(id).textContent).toContain('Couldn’t load');
    expect(rowOf('renewals').textContent).not.toContain('Couldn’t load');
    expect(asked).toHaveLength(2);
  });

  for (const [name, opts] of [
    ['answers null', { change: () => null }],
    ['answers “Unknown action”', { fail: () => new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.') }],
  ] as const) {
    it(`an engine without the call (${name}): one read per agent as before, the same page, and it isn’t tried again`, async () => {
      const each = newCalls();
      await mount({ agents: 60, calls: each });
      const before = el.innerHTML;
      remount();
      const asked: Asked[] = [];
      await mount({ agents: 60 }, engine(asked, opts));
      expect(manys(asked)).toHaveLength(1);
      // Every row of the page is read on its own, the selected agent first, each once.
      expect(ones(asked)[0]).toBe(each.footprint[0]);
      expect([...ones(asked)].sort()).toEqual([...each.footprint].sort());
      expect(el.innerHTML).toBe(before);
      await next();
      expect(manys(asked)).toHaveLength(1);
      expect(ones(asked)).toHaveLength(2 * AGENTS_PER_PAGE);
      expect(all('[data-suggested="checking"]')).toHaveLength(0);
    });
  }

  it('the page’s real reads: the client’s call for many agents, and its read for one with no review named', async () => {
    live.api.agentFootprints.mockResolvedValue(null);
    expect(await DATA_RISK_READS.footprints!('f1', ['a', 'b'])).toBeNull();
    expect(live.api.agentFootprints).toHaveBeenCalledWith('f1', ['a', 'b']);
    live.api.agentFootprint.mockResolvedValue({});
    await DATA_RISK_READS.footprint('f1', 'a');
    expect(live.api.agentFootprint).toHaveBeenCalledWith('f1', 'a');
  });
});

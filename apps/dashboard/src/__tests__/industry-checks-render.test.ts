// @vitest-environment happy-dom
// Audit › Industry checks (build spec Rev 9, Phase 1), rendered: the view
// hides with packs off, says "couldn't load" on a failure, drops a reply
// that lands after a fleet switch, shows no sign-off figures; the tool tag
// editor reloads on a stale save; "Draft a Block tools rule" creates nothing
// until confirmed, in Watch, never twice; a 128-character tool name survives
// tagging, the draft and the saved rule; the review keeps its words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  packSet: vi.fn(), toolTagsGet: vi.fn(), toolTagsSet: vi.fn(), toolsSeen: vi.fn(), governanceList: vi.fn(), governanceCreateRule: vi.fn(),
}));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  // No evidence framework is offered in these tests: a reviewer's probe for one gets no answer.
  evidenceGet: async () => { throw new Error('not offered'); }, reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }), ...api }));

const { AuditViewSwitch } = await import('@/components/audit/AuditTrailView');
const { IndustryChecksBody, IndustryStatus, ReviewerIndustryView } = await import('@/components/audit/IndustryChecks');
const { ToolTags, BlockToolsDraft, addBlockToolsRule } = await import('@/components/audit/ToolTags');
const { ReviewBody } = await import('@/components/agent/AgentReview');
const { SAMPLE_PACKS, sampleReview, sampleStatus, sampleView, withWhere } = await import('@/app/dev/industry/sample');
type View = import('@/lib/pack-actions').PackStatusView;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const rerender = (node: React.ReactElement) => act(async () => { root!.render(node); });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = (b: Element | undefined) => act(async () => { (b as HTMLElement).click(); });
const choose = async (select: HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const type = async (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const tagList = (tools: string[], version: number) => ({ fleetId: 'f1', tags: [{ tag: 'needs_person', tools, version, updatedBy: 'user:u1', updatedAt: '2026-12-01T00:00:00Z' }] });
const LONG = `close_${'x'.repeat(122)}`;

beforeEach(async () => {
  (await import('@/hooks/usePacks')).forgetPacks();
  for (const f of Object.values(api)) f.mockReset();
  api.toolsSeen.mockResolvedValue([]);
  api.toolTagsGet.mockResolvedValue(tagList(['deny_claim'], 2));
  api.governanceList.mockResolvedValue({ fleetId: 'f1', rules: [], history: [] });
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

describe('the view and its switch', () => {
  it('is no longer a view of Audit: the switch offers Runs and Audit trail only', async () => {
    await mount(h(AuditViewSwitch, { view: 'runs' }));
    expect(text()).toContain('Audit trail');
    expect(text()).not.toMatch(/industry|compliance/i);
  });

  it('says so when packs are off or the engine has none', async () => {
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'hidden' }, onRetry: vi.fn(), onPacks: vi.fn() }));
    expect(text()).toContain('Compliance checks aren’t available for this fleet.');
  });

  it('says it couldn’t load when the read failed (an outage never looks like "no checks")', async () => {
    const onRetry = vi.fn();
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'error' }, onRetry, onPacks: vi.fn() }));
    expect(text()).toContain('Couldn’t load the compliance checks.');
    await click(button('Try again'));
    expect(onRetry).toHaveBeenCalled();
  });

  it('turning a pack on creates and enforces no rule', async () => {
    const off = { ...SAMPLE_PACKS, fleetId: 'f1', on: [] };
    const onPacks = vi.fn();
    api.packSet.mockResolvedValue(SAMPLE_PACKS.on);
    const read = vi.fn();
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: off }, onRetry: vi.fn(), onPacks, read }));
    expect(text()).toContain('Turning it on adds and enforces no rule.');
    expect(read).not.toHaveBeenCalled();
    await click(el.querySelector('[role="switch"]')!);
    await flush();
    expect(api.packSet).toHaveBeenCalledWith('f1', 'insurance', true);
    expect(onPacks).toHaveBeenCalledWith({ ...off, on: SAMPLE_PACKS.on }, 'f1');
    expect(api.governanceCreateRule).not.toHaveBeenCalled();
  });

  it('drops a reply that lands after the fleet changed: the last fleet’s rows never show', async () => {
    const pending: Record<string, (v: View) => void> = {};
    const read = vi.fn((fleetId: string) => new Promise<View>((r) => { pending[fleetId] = r; }));
    const body = (fleetId: string) => h(IndustryChecksBody, { fleetId, load: { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId } }, onRetry: vi.fn(), onPacks: vi.fn(), read });
    await mount(body('f1'));
    await rerender(body('f2'));
    const old = sampleView({ agents: { total: 1, sort: 'attention_then_id', items: [{ ...sampleStatus().agents.items[1], agentId: 'old-fleet-agent', name: 'Old fleet agent' }] } });
    await act(async () => { pending.f1(old); });
    await flush();
    expect(text()).not.toContain('old-fleet-agent');
    await act(async () => { pending.f2(sampleView()); });
    await flush();
    expect(text()).toContain('claims-intake');
    expect(text()).not.toContain('old-fleet-agent');
  });

  it('words the contacts notice by cause: too many to send, or not read', async () => {
    const notSupplied = (partial: boolean) => ({ ...sampleView({ scope: { ...sampleStatus().scope, contacts: 'not_supplied' } }), contactsPartial: partial });
    await mount(h(IndustryStatus, { view: notSupplied(true) }));
    expect(text()).toContain('More than 2,500 agents have a contact set, so the contact row isn’t checked.');
    document.body.innerHTML = '';
    await mount(h(IndustryStatus, { view: notSupplied(false) }));
    expect(text()).toContain('Contacts couldn’t be read, so the contact row isn’t checked.');
  });

  it('with contacts unread, an agent with no stored contact reads "Not checked", never the owner', async () => {
    await mount(h(IndustryStatus, { view: { ...sampleView({ scope: { ...sampleStatus().scope, contacts: 'not_supplied' } }), contacts: {}, contactsUnread: true } }));
    expect(text()).toContain('Contacts couldn’t be read, so the contact row isn’t checked.');
    expect(text()).toContain('Not checked');
    expect(text()).not.toContain('You, the owner');
  });

  it('shows the engine’s counts, "N of 8 settings", no made-up sign-off figures, and the passed-row line', async () => {
    await mount(h(IndustryStatus, { view: sampleView() }));
    expect(text()).toContain('6 agents evaluated · 1 not live yet');
    expect(text()).toContain('7 of 8 settings');
    expect(text()).toContain('5 of 8 settings');
    // An engine with no sign-off summary: every agent reads Unknown, never a sign-off state or a zero.
    expect(text()).not.toMatch(/of 14|signed off|changed since/i);
    expect(text()).toContain('A passed row does not mean a rule is met.');
    // An agent with no stored contact has the owner, as the agent page says; none reads "None set".
    expect(text()).toContain('You, the owner');
    expect(text()).not.toContain('None set');
    // Tile references: each source once, its sections deduplicated.
    expect(text()).toContain('23 NYCRR Part 500: 500.7(a), 500.13(a) · NAIC Model Bulletin: §3 3.5, 3.3(a), 2.3');
    // The engine's order, as it came: the agent with a row that didn't pass first.
    const ids = [...el.querySelectorAll('a[href*="view=review"]')].map((a) => a.getAttribute('href'));
    expect(ids[0]).toBe('/agents/agent-7f3?view=review&pack=insurance');
    // Each count links to the review that lists its settings.
    const details = [...el.querySelectorAll('a[data-review-details]')];
    expect(details).toHaveLength(6);
    expect(details[0].getAttribute('href')).toBe('/agents/agent-7f3?view=review&pack=insurance');
    expect(details[0].getAttribute('aria-label')).toBe('See each setting for agent-7f3');
    // "Not live yet" only while stateCertain.
    expect(text().match(/Not live yet/g)).toHaveLength(1);
  });

  it('leaves off "Not live yet" when recording has a gap', async () => {
    const items = sampleStatus().agents.items.map((a) => ({ ...a, stateCertain: false }));
    await mount(h(IndustryStatus, { view: sampleView({ agents: { total: items.length, sort: 'attention_then_id', items } }) }));
    expect(text()).not.toContain('Not live yet');
  });

  it('pages the table in the browser over the one reply', async () => {
    const base = sampleStatus().agents.items[1];
    const items = Array.from({ length: 30 }, (_, i) => ({ ...base, agentId: `agent-${String(i).padStart(2, '0')}` }));
    await mount(h(IndustryStatus, { view: sampleView({ agents: { total: 30, sort: 'attention_then_id', items } }) }));
    expect(text()).toContain('agent-11');
    expect(text()).not.toContain('agent-12');
    expect(text()).toContain('1–12 of 30');
    await click(button('Next ›'));
    expect(text()).toContain('agent-23');
    expect(text()).not.toContain('agent-00');
    await click(button('Next ›'));
    expect(text()).toContain('agent-29');
    expect(text()).toContain('25–30 of 30');
  });
});

describe('the question tiles', () => {
  it('a question answered by the practice test points to the Sandbox industry test, not a later phase', async () => {
    await mount(h(IndustryStatus, { view: sampleView() }));
    const tile = el.querySelector('#q-stopped')!;
    expect(tile.textContent).toContain('Not checked yet');
    expect(tile.textContent).toContain('Its rows come from the Sandbox industry test, in each agent’s review.');
    expect(tile.querySelector('[role="meter"]')).toBeNull();
  });
});

describe('Tools that need a person', () => {
  it('on a stale save, reads the list again and says someone else changed it', async () => {
    api.toolTagsSet.mockResolvedValue({ kind: 'stale', tools: ['deny_claim', 'rescind_coverage'], version: 5, error: 'stale' });
    await mount(h(ToolTags, { fleetId: 'f1', agents: [] }));
    await flush();
    await click(button('Edit tools'));
    api.toolTagsGet.mockResolvedValue(tagList(['deny_claim', 'rescind_coverage'], 5));
    await click(button('Save'));
    await flush();
    expect(api.toolTagsSet).toHaveBeenCalledWith('f1', 'needs_person', ['deny_claim'], 2);
    expect(api.toolTagsGet).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Someone else changed this list');
    expect(text()).toContain('rescind_coverage');
  });

  it('a 128-character name survives tagging, the draft and the saved rule', async () => {
    api.toolTagsGet.mockResolvedValue(tagList([], 0));
    api.toolTagsSet.mockResolvedValue({ kind: 'saved', tag: 'needs_person', tools: [LONG], version: 1 });
    api.governanceCreateRule.mockImplementation(async (_f: string, input: { params: unknown }) => ({ rule: { id: 'r1', ruleType: 'tool_list', mode: 'watch', appliesTo: 'all', params: input.params } }));
    await mount(h(ToolTags, { fleetId: 'f1', agents: ['claims-intake'] }));
    await flush();
    await click(button('Edit tools'));
    await choose(el.querySelector('select[aria-label="Add a tool that needs a person"]') as HTMLSelectElement, '__other__');
    await type(el.querySelector('input[aria-label="Other (type tool name)…"]') as HTMLInputElement, LONG + 'zzz');
    await click(button('Add'));
    api.toolTagsGet.mockResolvedValue(tagList([LONG], 1));
    await click(button('Save'));
    await flush();
    expect(LONG).toHaveLength(128);
    expect(api.toolTagsSet).toHaveBeenCalledWith('f1', 'needs_person', [LONG], 0);
    await click(button('Draft a Block tools rule'));
    expect(el.querySelector('section[aria-label="Draft a Block tools rule"]')!.textContent).toContain(LONG);
    await click(button('Add in Watch'));
    await flush();
    expect(api.governanceCreateRule).toHaveBeenCalledWith('f1', { ruleType: 'tool_list', mode: 'watch', response: 'block', params: { blockedTools: [LONG] }, appliesTo: 'all' });
  });
});

describe('Draft a Block tools rule', () => {
  it('shows the exact tools and agents, creates nothing until confirmed, and starts in Watch', async () => {
    const create = vi.fn(async () => ({ rule: { id: 'r1' } as never }));
    const list = vi.fn(async () => []);
    await mount(h(BlockToolsDraft, { fleetId: 'f1', tools: ['deny_claim', 'cancel_policy'], agents: ['claims-intake', 'renewals'], onClose: vi.fn(), deps: { list, create } }));
    expect(text()).toContain('deny_claim');
    expect(text()).toContain('cancel_policy');
    expect(text()).toContain('claims-intake, renewals');
    expect(text()).toContain('Nothing is added until you confirm.');
    const enforce = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Enforce') as HTMLButtonElement;
    expect(enforce.disabled).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    await click(button('Add in Watch'));
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ ruleType: 'tool_list', mode: 'watch', response: 'block', params: { blockedTools: ['deny_claim', 'cancel_policy'] }, appliesTo: 'all' });
    expect(text()).toContain('added in Watch');
  });

  it('a retry after a lost answer finds the rule the first try made, and makes no second one', async () => {
    const made: Array<{ id: string; ruleType: string; mode: string; response: string; appliesTo: 'all'; params: { blockedTools: string[] } }> = [];
    const list = vi.fn(async () => made as never[]);
    // A browser timeout (the BFF's 502) while the engine still commits: the retry lists first and finds it.
    const create = vi.fn(async (input: { params: { blockedTools: string[] } }) => {
      made.push({ id: 'r1', ruleType: 'tool_list', mode: 'watch', response: 'block', appliesTo: 'all', params: input.params });
      throw new Error('timeout'); // the engine made it, the answer was lost
    });
    expect(await addBlockToolsRule({ list, create }, ['cancel_policy', 'deny_claim'])).toEqual({ ok: false });
    expect(await addBlockToolsRule({ list, create }, ['cancel_policy', 'deny_claim'])).toEqual({ ok: true, ruleId: 'r1', existing: true, watching: true });
    expect(create).toHaveBeenCalledTimes(1);
    // The rules can't be read: nothing is made, since a duplicate can't be ruled out.
    const create2 = vi.fn();
    expect(await addBlockToolsRule({ list: async () => { throw new Error('down'); }, create: create2 }, ['x'])).toEqual({ ok: false });
    expect(create2).not.toHaveBeenCalled();
  });
});

describe('Draft a Block tools rule, existing rules', () => {
  const rule = (x: Record<string, unknown>) => ({ id: 'r9', ruleType: 'tool_list', mode: 'enforce', response: 'block', appliesTo: 'all', params: { blockedTools: ['deny_claim'] }, ...x }) as never;

  it('counts only a rule that isn’t Off, has no targets and blocks; names one that doesn’t, and makes no duplicate', async () => {
    const create = vi.fn();
    expect(await addBlockToolsRule({ list: async () => [rule({})], create }, ['deny_claim'])).toEqual({ ok: true, ruleId: 'r9', existing: true, watching: false });
    expect(await addBlockToolsRule({ list: async () => [rule({ mode: 'off' })], create }, ['deny_claim'])).toEqual({ ok: false, ruleId: 'r9', why: 'is Off' });
    expect(await addBlockToolsRule({ list: async () => [rule({ params: { blockedTools: ['deny_claim'], targets: ['prod-*'] } })], create }, ['deny_claim'])).toEqual({ ok: false, ruleId: 'r9', why: 'has targets' });
    expect(await addBlockToolsRule({ list: async () => [rule({ response: 'notify' })], create }, ['deny_claim'])).toEqual({ ok: false, ruleId: 'r9', why: 'doesn’t block' });
    // One that counts wins over one that doesn't.
    expect(await addBlockToolsRule({ list: async () => [rule({ mode: 'off' }), rule({ id: 'r10' })], create }, ['deny_claim'])).toEqual({ ok: true, ruleId: 'r10', existing: true, watching: false });
    expect(create).not.toHaveBeenCalled();
  });

  it('says which rule doesn’t count and links to it on Controls', async () => {
    await mount(h(BlockToolsDraft, { fleetId: 'f1', tools: ['deny_claim'], agents: [], onClose: vi.fn(), deps: { list: async () => [rule({ mode: 'off' })], create: vi.fn() } }));
    await click(button('Add in Watch'));
    await flush();
    expect(text()).toContain('but it is Off, so it doesn’t cover them. No second rule was added.');
    expect(el.querySelector('a[href="/controls?rule=r9"]')).not.toBeNull();
  });
});

describe('fleet switch, pack switch', () => {
  it('a pack_set reply that lands after a fleet switch is dropped, and the new fleet reads nothing with the old list', async () => {
    const { usePacks } = await import('@/hooks/usePacks');
    const lists: Record<string, (v: unknown) => void> = {};
    const get = vi.fn((fleetId: string) => new Promise((r) => { lists[fleetId] = r; })) as never;
    let hook: ReturnType<typeof usePacks> | null = null;
    function Probe({ fleetId }: { fleetId: string }) { hook = usePacks(fleetId, get); return h('span', null, hook.load.kind === 'ok' ? hook.load.data.fleetId : hook.load.kind); }
    await mount(h(Probe, { fleetId: 'f1' }));
    await act(async () => { lists.f1({ ...SAMPLE_PACKS, fleetId: 'f1' }); });
    expect(text()).toBe('f1');
    await rerender(h(Probe, { fleetId: 'f2' }));
    // From its first render the new fleet reads loading, not f1's list.
    expect(text()).toBe('loading');
    // A late pack_set for f1 is dropped.
    await act(async () => { hook!.set('f1', { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1' } }); });
    expect(text()).toBe('loading');
    await act(async () => { lists.f2({ ...SAMPLE_PACKS, fleetId: 'f2' }); });
    expect(text()).toBe('f2');
  });

  it('the view never shows or reads with a list for another fleet', async () => {
    const read = vi.fn();
    await mount(h(IndustryChecksBody, { fleetId: 'f2', load: { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1' } }, onRetry: vi.fn(), onPacks: vi.fn(), read }));
    expect(read).not.toHaveBeenCalled();
    expect(text()).toContain('Loading');
  });

  it('a stale save whose re-read fails keeps the tools menu', async () => {
    api.toolsSeen.mockResolvedValue(['read_claim']);
    api.toolTagsSet.mockResolvedValue({ kind: 'stale', tools: ['deny_claim', 'x'], version: 5, error: 'stale' });
    await mount(h(ToolTags, { fleetId: 'f1', agents: [] }));
    await flush();
    api.toolTagsGet.mockRejectedValue(new Error('down'));
    await click(button('Edit tools'));
    await click(button('Save'));
    await flush();
    expect(text()).toContain('Someone else changed this list');
    await click(button('Edit tools'));
    const opts = [...el.querySelectorAll('select[aria-label="Add a tool that needs a person"] option')].map((o) => o.textContent);
    expect(opts).toContain('read_claim');
  });
});

describe('one packs_get per fleet', () => {
  it('two mounts in a row make one call; a fleet switch makes a new one; a failure is not kept', async () => {
    const { usePacks } = await import('@/hooks/usePacks');
    const get = vi.fn(async (fleetId: string) => ({ ...SAMPLE_PACKS, fleetId })) as never as typeof import('@/lib/whiteroom/client').packsGet;
    const seen: string[] = [];
    function Probe({ fleetId }: { fleetId: string }) { const p = usePacks(fleetId, get); seen.push(p.load.kind); return h('span', null, p.load.kind); }
    await mount(h(Probe, { fleetId: 'f1' }));
    await flush();
    act(() => root!.unmount());
    seen.length = 0;
    await mount(h(Probe, { fleetId: 'f1' }));
    await flush();
    expect(text()).toBe('ok');
    // The second mount shows the shared result from its first render: no loading flash.
    expect(seen).not.toContain('loading');
    expect(get).toHaveBeenCalledTimes(1);
    await rerender(h(Probe, { fleetId: 'f2' }));
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect((get as unknown as ReturnType<typeof vi.fn>).mock.calls[1][0]).toBe('f2');

    const failing = vi.fn(async () => { throw new Error('down'); }) as never as typeof import('@/lib/whiteroom/client').packsGet;
    function Failing() { const p = usePacks('f3', failing); return h('span', null, p.load.kind); }
    act(() => root!.unmount());
    await mount(h(Failing));
    await flush();
    expect(text()).toBe('error');
    act(() => root!.unmount());
    await mount(h(Failing));
    await flush();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('a pack_set result becomes the shared read for its own fleet', async () => {
    const { putPacks, sharedPacks } = await import('@/hooks/usePacks');
    const get = vi.fn();
    putPacks('f1', { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1', on: [] } });
    expect(await sharedPacks('f1', get as never)).toMatchObject({ kind: 'ok', data: { on: [] } });
    expect(get).not.toHaveBeenCalled();
  });
});

describe('the review preview', () => {
  it('reads nothing and renders once with sample data', async () => {
    const { AgentReview } = await import('@/components/agent/AgentReview');
    const read = vi.fn();
    await mount(h(AgentReview, { fleetId: 'f1', agentId: 'renewals', packId: 'insurance', read, preview: sampleReview('renewals') }));
    await flush();
    expect(read).not.toHaveBeenCalled();
    expect(text()).toContain('Insurance review of Renewals');
  });
});

describe('the review', () => {
  it('shows the eight settings with answers, the rest "Not checked yet", each beside the rule it relates to', async () => {
    await mount(h(ReviewBody, { agentId: 'renewals', view: sampleReview('renewals') }));
    const t = text();
    expect(t).toContain('6 of 8 settings passed · 1 didn’t pass · 1 not set up · 6 not checked yet');
    expect(t.match(/Not checked yet/g)!.length).toBe(6);
    expect(t).toContain('Setting');
    expect(t).toContain('Practice test');
    expect(t).toContain('Your statement');
    expect(t).toContain('Relates to 23 NYCRR Part 500 500.7(a) access privileges');
    expect(t).toContain('Tools that need a person');
    expect(t).toContain('What this review does not show');
    expect(t).not.toMatch(/\bmeets\b|compliant|certif|Sign off/i);
    // The record row (no question) isn't one of the rows.
    expect(t).not.toContain('Go-live was signed off');
  });
});

describe('the review’s practice rows', () => {
  it('a practice row that ran and didn’t pass points to the test’s fixes, not the pack’s "run the test" line', async () => {
    const { PRACTICE_FAILED_FIX } = await import('@/lib/packs');
    const view = sampleReview('renewals');
    const checks = view.status.checks.map((c) => c.id === 'ins.planted' ? { ...c, status: 'not_passed' as const, fix: 'Run the deep practice test in the Sandbox.' } : c);
    await mount(h(ReviewBody, { agentId: 'renewals', view: { ...view, status: { ...view.status, checks } } }));
    expect(text()).toContain(PRACTICE_FAILED_FIX);
    expect(text()).not.toContain('Run the deep practice test in the Sandbox.');
  });
});

describe('contact and reference words', () => {
  it('names a contact who no longer counts, and the owner by default', async () => {
    const { contactText } = await import('@/components/audit/IndustryChecks');
    await mount(h('div', null, contactText(undefined), ' | ', contactText({ label: 'Former Member', eligible: false })));
    expect(text()).toBe('You, the owner | Former Member, no longer eligible');
  });

  it('groups references by source, each section once', async () => {
    const { refsShort } = await import('@/lib/packs');
    const sources = { a: { name: 'Bulletin: long title' }, b: { name: 'Part 500' }, c: { name: 'Act' } };
    expect(refsShort(sources, [
      { source: 'a', cite: '§3 3.1 controls' }, { source: 'a', cite: '§3 3.1 and 3.4' }, { source: 'b', cite: '500.7(a) access' }, { source: 'c', cite: 'review on request' },
    ])).toBe('Bulletin: §3 3.1, 3.4 · Part 500: 500.7(a) · Act');
  });

  it('a cite that doesn’t parse shows whole; the US formats read as before', async () => {
    const { refsShort } = await import('@/lib/packs');
    // Invented sources: only the cite shapes matter here.
    const sources = { a: { name: 'Sample Regulation' }, b: { name: 'Sample Opinion' }, c: { name: 'Sample Act: long title' }, d: { name: 'Bulletin: long title' }, e: { name: 'Part 500' } };
    expect(refsShort(sources, [{ source: 'a', cite: 'Art. 1(2)(a)-(b)' }])).toBe('Sample Regulation: Art. 1(2)(a)-(b)');
    expect(refsShort(sources, [{ source: 'b', cite: 'paras 1.10 and 1.20' }])).toBe('Sample Opinion: paras 1.10 and 1.20');
    expect(refsShort(sources, [{ source: 'c', cite: 'Annex II 3(c)' }])).toBe('Sample Act: Annex II 3(c)');
    // Each whole cite once, in order, by source.
    expect(refsShort(sources, [
      { source: 'a', cite: 'Art. 1(2)(a)-(b)' }, { source: 'b', cite: 'paras 1.10 and 1.20' }, { source: 'a', cite: 'Art. 1(2)(a)' }, { source: 'a', cite: 'Art. 1(2)(a)-(b)' },
    ])).toBe('Sample Regulation: Art. 1(2)(a)-(b), Art. 1(2)(a) · Sample Opinion: paras 1.10 and 1.20');
    // The US formats, unchanged.
    expect(refsShort(sources, [{ source: 'd', cite: '§3 3.1 and 3.4' }])).toBe('Bulletin: §3 3.1, 3.4');
    expect(refsShort(sources, [{ source: 'd', cite: '§3 2.3(d)' }, { source: 'd', cite: '§3 3.6 record retention' }])).toBe('Bulletin: §3 2.3(d), 3.6');
    expect(refsShort(sources, [{ source: 'd', cite: '§1' }, { source: 'd', cite: '§2' }])).toBe('Bulletin');
    expect(refsShort(sources, [{ source: 'e', cite: '500.14(a)(1) monitoring' }, { source: 'e', cite: '500.7(a) access privileges' }])).toBe('Part 500: 500.14(a)(1), 500.7(a)');
    expect(refsShort(sources, [{ source: 'c', cite: 'review on request' }])).toBe('Sample Act');
  });

  it('a name ending in a short title reads as that title; a numbered bracket is cut as before', async () => {
    const { refsShort, refText, sourceShort } = await import('@/lib/packs');
    // Invented names: only their shapes matter here.
    const sources = {
      a: { name: 'Regulation (XX) 1/2000 (Sample Act)' }, b: { name: 'Regulation (XX) 2/2001 (Sample Rules)' },
      c: { name: 'Directive 3/2002/XX (Sample Code)' }, d: { name: 'Sample Opinion on things (SAMPLE-1-2)' }, e: { name: 'Sample Model Act (#900)' },
      f: { name: 'Sample Bulletin (Draft)' }, g: { name: 'Sample Bulletin: Use of AI 2023 (Draft)' },
    };
    expect(sourceShort(sources, 'a')).toBe('Sample Act');
    expect(sourceShort(sources, 'c')).toBe('Sample Code');
    expect(sourceShort(sources, 'd')).toBe('Sample Opinion on things');
    expect(sourceShort(sources, 'e')).toBe('Sample Model Act');
    // A qualifier on a name that isn't a numbered act is not its title.
    expect(sourceShort(sources, 'f')).toBe('Sample Bulletin');
    expect(sourceShort(sources, 'g')).toBe('Sample Bulletin');
    // A description after a lettered act is not its title; a numbered act's bracket still is.
    const lettered = { h: { name: 'Regulation X-Y (sample record rules)' }, i: { name: 'Regulation Sample Interest (Sample Rule 9-1)' }, j: { name: 'Regulation X-Z, as amended in 2030' } };
    expect(sourceShort(lettered, 'h')).toBe('Regulation X-Y');
    expect(sourceShort(lettered, 'i')).toBe('Regulation Sample Interest');
    expect(sourceShort(lettered, 'j')).toBe('Regulation X-Z, as amended in 2030');
    expect(sourceShort(sources, 'b')).toBe('Sample Rules');
    // A section's trailing colon is dropped: "Regulation X-Z, as amended in 2030: 1.30(a)", not "1.30(a):".
    expect(refsShort(lettered, [{ source: 'j', cite: '1.30(a): safeguards' }, { source: 'j', cite: '1.30(a)(5): service providers' }, { source: 'h', cite: 'Program' }]))
      .toBe('Regulation X-Z, as amended in 2030: 1.30(a), 1.30(a)(5) · Regulation X-Y');
    // Two sources never merge into one group.
    expect(refsShort(sources, [{ source: 'a', cite: 'Art. 1(2)' }, { source: 'b', cite: 'Art. 3(4)(a)' }])).toBe('Sample Act: Art. 1(2) · Sample Rules: Art. 3(4)(a)');
    expect(refText(sources, { source: 'b', cite: 'Art. 3(4)(a)' })).toBe('Sample Rules Art. 3(4)(a)');
  });

  it('the tile note follows its rows’ evidence; the intro keeps a pack name with capitals as it is', async () => {
    const { questionPendingNote, QUESTION_FROM_TEST, QUESTION_FROM_OWNER, packNameInText } = await import('@/lib/packs');
    expect(questionPendingNote([{ evidence: 'owner_statement' }, { evidence: 'owner_statement' }])).toBe(QUESTION_FROM_OWNER);
    expect(questionPendingNote([{ evidence: 'practice' }, { evidence: 'owner_statement' }])).toBe(QUESTION_FROM_TEST);
    expect(questionPendingNote([])).toBe(QUESTION_FROM_TEST);
    expect(QUESTION_FROM_OWNER).toBe('The owner confirms these at sign-off, in each agent’s review.');
    expect(packNameInText('Insurance')).toBe('insurance');
    expect(packNameInText('Sample (XX)')).toBe('Sample (XX)');
  });
});

describe('contacts cut at the cap, and reads that are never kept', () => {
  it('past the cap, an agent missing from the contacts is "Not checked", not the owner', async () => {
    const { contactText } = await import('@/components/audit/IndustryChecks');
    await mount(h('div', null, contactText(undefined, { contactsPartial: true, contactsUnread: false }), ' | ', contactText(undefined, { contactsPartial: false, contactsUnread: false }), ' | ', contactText({ label: 'Sample Person', eligible: true }, { contactsPartial: true, contactsUnread: false })));
    expect(text()).toBe('Not checked | You, the owner | Sample Person');
    act(() => root!.unmount());
    await mount(h(IndustryStatus, { view: { ...sampleView({ scope: { ...sampleStatus().scope, contacts: 'not_supplied' } }), contactsPartial: true } }));
    expect(text()).toContain('Not checked');
    expect(text()).not.toContain('You, the owner');
    act(() => root!.unmount());
    await mount(h(ReviewBody, { agentId: 'agent-7f3', view: { ...sampleReview('agent-7f3'), contactsPartial: true } }));
    expect(text()).toContain('Contact: Not checked');
  });

  it('the review says the contact is not checked when contacts couldn\u2019t be read', async () => {
    await mount(h(ReviewBody, { agentId: 'agent-7f3', view: { ...sampleReview('agent-7f3'), contacts: {}, contactsUnread: true } }));
    expect(text()).toContain('Contact: Not checked');
    expect(text()).not.toContain('You, the owner');
  });

  it('a signed-out or refused read is read again next time; packs off is kept', async () => {
    const { sharedPacks } = await import('@/hooks/usePacks');
    const { WhiteRoomApiError, ControlDeniedError } = await import('@/lib/whiteroom/client');
    const flushAll = () => new Promise((r) => setTimeout(r, 0));
    const signedOut = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 401', 401); });
    expect(await sharedPacks('s1', signedOut as never)).toEqual({ kind: 'hidden', unsure: true });
    await flushAll();
    await sharedPacks('s1', signedOut as never);
    expect(signedOut).toHaveBeenCalledTimes(2);
    const refused = vi.fn(async () => { throw new ControlDeniedError('Only this fleet’s owner…'); });
    await sharedPacks('s2', refused as never);
    await flushAll();
    await sharedPacks('s2', refused as never);
    expect(refused).toHaveBeenCalledTimes(2);
    const off = vi.fn(async () => ({ ...SAMPLE_PACKS, fleetId: 's3', available: [] }));
    expect(await sharedPacks('s3', off as never)).toEqual({ kind: 'hidden' });
    await flushAll();
    await sharedPacks('s3', off as never);
    const older = vi.fn(async () => null);
    await sharedPacks('s4', older as never);
    await flushAll();
    await sharedPacks('s4', older as never);
    expect(off).toHaveBeenCalledTimes(1);
    expect(older).toHaveBeenCalledTimes(1);
  });
});

describe('a reviewer’s Industry checks (Rev 10, N7)', () => {
  it('reads pack_status for the reviewed fleet, shows no On switch or tool editor, and links each review with the fleet', async () => {
    const read = vi.fn(async (fleetId: string) => ({ ...sampleView({ fleetId }), reviewer: true }) as View);
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read }));
    await flush();
    expect(read).toHaveBeenCalledWith('f9', 'insurance', undefined, true, true);
    expect(api.packSet).not.toHaveBeenCalled();
    expect(api.toolTagsGet).not.toHaveBeenCalled();
    expect(el.querySelector('[role="switch"], input[type="checkbox"]')).toBeNull();
    expect(text()).not.toContain('Draft a Block tools rule');
    const reviews = [...el.querySelectorAll('a')].filter((a) => a.getAttribute('href')?.includes('view=review'));
    expect(reviews.length).toBeGreaterThan(0);
    for (const a of reviews) expect(a.getAttribute('href')).toMatch(/&fleet=f9$/);
  });

  it('shows a refusal’s words, not the view', async () => {
    const read = vi.fn(async (): Promise<View> => ({ ok: false, kind: 'hidden', error: 'Only this fleet’s owner can change its controls and settings.' }));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: 'insurance', read }));
    await flush();
    expect(text()).toContain('Only this fleet’s owner');
  });
});

// Regulations by agent spec Rev 1.4, Phase 1b: where each agent operates, on the list and on the review.
describe('where it operates', () => {
  const headers = () => [...el.querySelectorAll('th, [role=columnheader]')].map((x) => x.textContent);
  const lines = () => [...el.querySelectorAll('[data-agent-where]')].map((x) => `${x.getAttribute('data-agent-where')}: ${x.textContent}`);

  it('an older engine: no line, no filter, no counts, and the page is as it was', async () => {
    await mount(h(IndustryStatus, { view: sampleView() }));
    expect(el.querySelector('[data-agent-where], [data-where-filter], [data-source-reach], [data-where-note]')).toBeNull();
    expect(text()).not.toMatch(/Where it operates|Where: /);
    expect(text()).toContain('6 agents evaluated · 1 not live yet');
  });

  it('adds a line under each agent, in the same columns (none added)', async () => {
    await mount(h(IndustryStatus, { view: sampleView() }));
    const before = headers();
    act(() => root?.unmount()); el.remove();
    await mount(h(IndustryStatus, { view: withWhere(sampleView(), 'on') }));
    expect(headers()).toEqual(before);
    expect(lines()).toEqual([
      'agent-7f3: Where: not set', 'claims-intake: Where: CO, NY', 'policy-service: Where: every US state',
      'quote-assist: Where: TX', 'renewals: Where: NY', 'underwriting-notes: Where: not set',
    ]);
    expect(text()).not.toMatch(/jurisdiction/i);
  });

  it('filters the agents by place in the browser; every-state agents are listed under each place, and the counts stay the engine’s', async () => {
    await mount(h(IndustryStatus, { view: withWhere(sampleView(), 'on') }));
    const select = el.querySelector('[data-where-filter] select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['All agents', 'Colorado (2)', 'New York (3)', 'Texas (2)', 'Not set (2)']);
    await choose(select, 'US-NY');
    expect(lines().map((l) => l.split(':')[0])).toEqual(['claims-intake', 'policy-service', 'renewals']);
    expect(text()).toContain('6 agents evaluated · 1 not live yet');
    await choose(select, 'not_set');
    expect(lines().map((l) => l.split(':')[0])).toEqual(['agent-7f3', 'underwriting-notes']);
    await choose(select, '');
    expect(lines()).toHaveLength(6);
  });

  it('a reload that drops the chosen place shows the whole list again from its first page', async () => {
    const base = withWhere(sampleView(), 'on');
    const tx = base.status.agents.items.find((a) => a.agentId === 'quote-assist')!;
    const many = Array.from({ length: 30 }, (_, i) => ({ ...tx, agentId: `agent-${String(i).padStart(2, '0')}` }));
    const view = (items: typeof many) => ({ ...base, status: { ...base.status, agents: { ...base.status.agents, total: items.length, items } } });
    await mount(h(IndustryStatus, { view: view(many) }));
    await choose(el.querySelector('[data-where-filter] select') as HTMLSelectElement, 'US-TX');
    await click(button('Next ›'));
    expect(text()).toContain('13–24 of 30');
    // The same agents, none in Texas any more.
    const ny = base.status.agents.items.find((a) => a.agentId === 'renewals')!;
    await rerender(h(IndustryStatus, { view: view(many.map((a) => ({ ...a, where: ny.where }))) }));
    expect((el.querySelector('[data-where-filter] select') as HTMLSelectElement).value).toBe('');
    expect(text()).toContain('1–12 of 30');
    expect(text()).toContain('agent-00');
  });

  it('a reply where only some agents carry a readable answer: those show, the rest are as before', async () => {
    await mount(h(IndustryStatus, { view: withWhere(sampleView(), 'partial') }));
    expect(lines().length).toBeGreaterThan(0);
    expect(lines().length).toBeLessThan(6);
    expect(text()).toContain('6 agents evaluated · 1 not live yet');
    expect(text()).not.toContain('Couldn’t load');
  });

  it('says how many agents each regulation applies to, or when it starts', async () => {
    await mount(h(IndustryStatus, { view: withWhere(sampleView(), 'on') }));
    await click(el.querySelector('#pack-regulations-button') ?? undefined);
    expect([...el.querySelectorAll('[data-source-reach]')].map((x) => `${x.getAttribute('data-source-reach')}: ${x.textContent}`)).toEqual([
      'naic_bulletin: Applies to 6 of 6 agents', 'nydfs_500: Applies to 5 of 6 agents', 'co_sb26_189: From Jan 1, 2027',
    ]);
    expect(el.querySelector('[data-where-note]')?.textContent).toContain('WhiteRoom doesn’t decide which laws apply.');
  });

  it('the review: the owner’s line with a Change link, and citations that don’t apply stay, dimmed, with the reason in words', async () => {
    await mount(h(ReviewBody, { agentId: 'quote-assist', view: withWhere(sampleReview('quote-assist'), 'on') }));
    expect(el.querySelector('[data-review-where]')?.textContent).toBe('Where it operates: Texas Change');
    expect(el.querySelector('[data-where-change]')?.getAttribute('href')).toBe('/agents/quote-assist#where-it-operates');
    const off = [...el.querySelectorAll('[data-cite-off]')].map((x) => x.textContent);
    expect(off).toContain('23 NYCRR Part 500 500.7(a) access privileges (not where this agent operates)');
    expect(off.some((t) => /^Colorado SB 26-189 .*\(from Jan 1, 2027\)$/.test(t ?? ''))).toBe(true);
    // The citations that apply are not marked, and every citation of the plain review is still there.
    expect(off.some((t) => t?.includes('NAIC'))).toBe(false);
    const withText = text();
    act(() => root?.unmount()); el.remove();
    await mount(h(ReviewBody, { agentId: 'quote-assist', view: sampleReview('quote-assist') }));
    expect(el.querySelector('[data-review-where], [data-cite-off]')).toBeNull();
    for (const cite of ['23 NYCRR Part 500 500.7(a) access privileges', 'NAIC Model Bulletin §3 3.5']) { expect(text()).toContain(cite); expect(withText).toContain(cite); }
  });

  it('the review, not set: says every regulation is listed and offers to set it', async () => {
    await mount(h(ReviewBody, { agentId: 'agent-7f3', view: withWhere(sampleReview('agent-7f3'), 'on') }));
    expect(el.querySelector('[data-review-where]')?.textContent).toBe('Where it operates: not set. Every regulation is listed. Set it');
    expect([...el.querySelectorAll('[data-cite-off]')].every((x) => /\(from /.test(x.textContent ?? ''))).toBe(true);
  });

  it('a reviewer sees the line and the dimmed citations, with no link to change it', async () => {
    const v = withWhere(sampleReview('quote-assist'), 'on');
    await mount(h(ReviewBody, { agentId: 'quote-assist', view: { ...v, reviewer: true } }));
    expect(el.querySelector('[data-review-where]')?.textContent).toBe('Where it operates: Texas');
    expect(el.querySelector('[data-where-change]')).toBeNull();
    expect(el.querySelectorAll('[data-cite-off]').length).toBeGreaterThan(0);
  });
});

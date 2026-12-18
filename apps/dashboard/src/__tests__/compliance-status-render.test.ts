// @vitest-environment happy-dom
// Agent status on Compliance checks, rendered (sidebar and Readiness build
// spec Rev 8 step 5; Dashboard UX spec D1): the status column, the count line
// and its filters, the compact question tiles, the settings strip,
// and the page's one read, which asks for the sign-off summary. An older
// engine reads Unknown for every agent and loses nothing else. All agents,
// people and ids are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
// Two industries in the catalog, so a reviewer has a pack to switch to.
vi.mock('@/lib/sandbox/industry/recommend', async (orig) => ({ ...(await orig<typeof import('@/lib/sandbox/industry/recommend')>()), INDUSTRY_CATALOG: { packs: [{ id: 'insurance', name: 'Insurance' }, { id: 'ria', name: 'RIA' }] } }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  // No evidence framework is offered in these tests: a reviewer's probe for one gets no answer.
  evidenceGet: async () => { throw new Error('not offered'); },
  reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }),
  toolTagsGet: async () => ({ fleetId: 'f1', tags: [] }), toolsSeen: async () => [], governanceList: async () => ({ fleetId: 'f1', rules: [], history: [] }),
}));

const { IndustryChecksBody, IndustryStatus, ReviewerIndustryView, STATUS_OLD_ENGINE, OUR_CHECKS_NOTE } = await import('@/components/audit/IndustryChecks');
const { SAMPLE_NOW, SAMPLE_PACKS, olderEngine, sampleStatus, sampleStatusView, sampleView, summaryFailed } = await import('@/app/dev/industry/sample');
const { AGENTS_MAY_BE_MISSING, SIGNOFFS_UNREAD } = await import('@/lib/agent-standing');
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
const click = (b: Element | undefined | null) => act(async () => { (b as HTMLElement).click(); });
beforeEach(async () => { (await import('@/hooks/usePacks')).forgetPacks(); });
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

const table = () => el.querySelector('[aria-label="By agent"]')!;
const rows = () => [...table().querySelectorAll('[role="row"]')].slice(1);
const cells = (row: Element) => [...row.querySelectorAll('[role="cell"]')].map((c) => c.textContent ?? '');
const ids = () => rows().map((r) => r.querySelector('a')!.getAttribute('href')!.split('/')[2].split('?')[0]);
const words = () => [...el.querySelectorAll('[data-count-line] button[aria-pressed]')] as HTMLButtonElement[];
const word = (label: string) => words().find((b) => b.textContent!.startsWith(label));
const status = (view: Extract<View, { ok: true }>, x: Record<string, unknown> = {}) => h(IndustryStatus, { view, now: SAMPLE_NOW, ...x });
const BANNED = /Industry checks|Compliant|Certified|Assessed|Score/;

describe('the status column', () => {
  it('shows a word for every agent, with its reason, between Agent and Contact', async () => {
    await mount(status(sampleStatusView(10)));
    expect([...table().querySelectorAll('[role="columnheader"]')].map((c) => c.textContent)).toEqual(['Agent', 'Status', 'Contact', 'Review']);
    const got = Object.fromEntries(rows().map((r) => [r.querySelector('a')!.getAttribute('href')!.split('/')[2].split('?')[0], cells(r)[1]]));
    expect(got).toEqual({
      // The settings count is in the Review column beside it, once.
      'claims-intake': 'Failing',
      renewals: 'FailingException expired Dec 3',
      'quote-assist': 'Needs setup',
      'policy-service': 'Needs reviewRules, tool tags, One key per agent or data settings changed since the sign-off',
      'fraud-triage': 'UnknownSign-off couldn’t be read',
      'new-agent': 'Not checkedNo calls in the last 30 days',
      'underwriting-notes': 'Not checkedPractice test incomplete',
      // The reason would only repeat the word.
      'billing-help': 'Not signed off',
      'broker-desk': 'Passing with exceptions1 exception, until Jan 15, 2027',
      'policy-lookup': 'Passing',
    });
    // Every status is a word, never colour alone.
    expect(table().querySelectorAll('.wr-status-word .wr-pill')).toHaveLength(10);
    expect(text()).not.toMatch(BANNED);
  });

  it('sorts Failing, Needs setup, Needs review, Unknown, Not checked, Not signed off, Passing with exceptions, Passing, then by id', async () => {
    await mount(status(sampleStatusView(10)));
    expect(ids()).toEqual(['claims-intake', 'renewals', 'quote-assist', 'policy-service', 'fraud-triage', 'new-agent', 'underwriting-notes', 'billing-help', 'broker-desk', 'policy-lookup']);
  });

  it('keeps Contact, Review and Since sign-off, and the Review column still shows a failing setting whatever the status', async () => {
    const v = sampleView();
    const items = v.status.agents.items.map((a, i) => ({ ...a, changed: i === 1 ? { changedAt: null, reasons: [], lastCheckedAt: '2026-12-05T11:45:00.000Z', notCheckedSince: null, notCheckedReason: null, notRecorded: null, toolsCompared: true } : null }));
    await mount(status({ ...v, status: { ...v.status, agents: { ...v.status.agents, items } } }));
    expect([...table().querySelectorAll('[role="columnheader"]')].map((c) => c.textContent)).toEqual(['Agent', 'Status', 'Contact', 'Review', 'Since sign-off']);
    const first = rows()[0];
    // agent-7f3 is Unknown here (an older engine's reply) and its two failing settings still show, in words and in the strip.
    expect(cells(first)[1]).toBe('UnknownSign-off couldn’t be read');
    expect(cells(first)[3]).toContain('5 of 8 settings');
    expect(cells(first)[3]).toContain('2 didn’t pass · 1 not set up');
    expect(first.querySelector('.wr-strip')!.getAttribute('aria-label')).toBe('Settings: 5 passed, 2 didn’t pass, 1 not set up (of 8)');
    expect(cells(first)[2]).toBe('You, the owner');
    expect(text()).toContain('Not live yet');
  });
});

describe('the count line', () => {
  it('counts every evaluated agent by status, in the table’s order, and the bar’s parts sum to them', async () => {
    await mount(status(sampleStatusView(25)));
    expect(words().map((b) => b.textContent)).toEqual(['Failing6', 'Needs setup3', 'Needs review3', 'Unknown3', 'Not checked4', 'Not signed off2', 'Passing with exceptions2', 'Passing2']);
    const bar = el.querySelector('[data-count-line] .wr-split')!.getAttribute('aria-label')!;
    expect(bar).toContain('Agents by status: Failing 6 (24%)');
    expect([...bar.matchAll(/ (\d+) \(/g)].reduce((a, m) => a + Number(m[1]), 0)).toBe(25);
    // Counts cover every agent, not the page: 1,000 agents, 12 rows shown.
    await rerender(status(sampleStatusView(1000)));
    expect(words().map((b) => b.textContent)[0]).toBe('Failing200');
    expect(words().reduce((a, b) => a + Number(b.querySelector('strong')!.textContent!.replace(/,/g, '')), 0)).toBe(1000);
    expect(rows()).toHaveLength(12);
    expect(text()).toContain('1–12 of 1,000');
  });

  it('each word filters the table, and picking it again or Show all clears it', async () => {
    await mount(status(sampleStatusView(1000)));
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Next ›'));
    expect(text()).toContain('13–24 of 1,000');
    await click(word('Needs review'));
    expect(word('Needs review')!.getAttribute('aria-pressed')).toBe('true');
    // Back to the first page of the filtered rows.
    expect(text()).toContain('1–12 of 100');
    expect(rows().every((r) => cells(r)[1].startsWith('Needs review'))).toBe(true);
    await click(word('Passing with exceptions'));
    expect(rows().every((r) => cells(r)[1].startsWith('Passing with exceptions'))).toBe(true);
    expect(word('Needs review')!.getAttribute('aria-pressed')).toBe('false');
    await click(word('Passing with exceptions'));
    expect(text()).toContain('1–12 of 1,000');
    await click(word('Unknown'));
    expect(text()).toContain('1–12 of 100');
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Show all'));
    expect(text()).toContain('1–12 of 1,000');
    expect(words().every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('says what may be missing, and always that these are our checks only', async () => {
    await mount(status(sampleStatusView(10)));
    const notes = () => el.querySelector('[data-count-line] p')!.textContent;
    // One agent's sign-off timed out.
    expect(notes()).toBe(`${SIGNOFFS_UNREAD}${OUR_CHECKS_NOTE}`);
    await rerender(status(sampleStatusView(10, true)));
    expect(notes()).toBe(`${AGENTS_MAY_BE_MISSING}${SIGNOFFS_UNREAD}${OUR_CHECKS_NOTE}`);
    // The existing gaps warning stays where it was.
    expect(el.querySelector('section[aria-label="Industry"]')!.textContent).toContain('WhiteRoom found gaps in what it could see');
    const all = sampleStatusView(10);
    const items = all.status.agents.items.filter((a) => a.signoff?.kind !== 'unknown');
    await rerender(status({ ...all, status: { ...all.status, signoffComplete: true, agents: { ...all.status.agents, items } } }));
    expect(notes()).toBe(OUR_CHECKS_NOTE);
    expect(OUR_CHECKS_NOTE).toBe('Our checks only. A passed row does not mean a rule is met.');
  });
});

describe('an older engine, and a summary that isn’t there yet', () => {
  it('an older engine: every agent Unknown with its reason, one line saying why, and the rest of the page as it was', async () => {
    await mount(status(olderEngine(sampleStatusView(25))));
    expect(words().map((b) => b.textContent)).toEqual(['Unknown25']);
    expect(rows().every((r) => cells(r)[1] === 'UnknownSign-off couldn’t be read')).toBe(true);
    expect(el.querySelector('[data-count-line] p')!.textContent).toBe(`${STATUS_OLD_ENGINE}${OUR_CHECKS_NOTE}`);
    expect(text()).toContain('25 agents evaluated');
    expect(text()).toContain('7 of 8 settings');
    expect(el.querySelectorAll('section[aria-label="By question"] > div')).toHaveLength(4);
    expect(text()).toContain('An agent’s name opens its review');
  });

  it('a summary the engine couldn’t read: every agent Unknown, and the line says sign-offs couldn’t be read', async () => {
    await mount(status(summaryFailed(sampleStatusView(10))));
    expect(words().map((b) => b.textContent)).toEqual(['Unknown10']);
    expect(el.querySelector('[data-count-line] p')!.textContent).toBe(`${SIGNOFFS_UNREAD}${OUR_CHECKS_NOTE}`);
    expect(text()).toContain('7 of 8 settings');
    expect(el.querySelectorAll('section[aria-label="By question"] > div')).toHaveLength(4);
  });

  it('no agents: the empty line, no words to pick, and the page still whole', async () => {
    await mount(status(sampleStatusView(0)));
    expect(words()).toHaveLength(0);
    expect(text()).toContain('No agents yet.');
    expect(el.querySelector('[data-count-line] .wr-split')!.getAttribute('aria-label')).toBe('Agents by status: none');
    expect(el.querySelectorAll('section[aria-label="By question"] > div')).toHaveLength(4);
  });
});

describe('the question tiles', () => {
  const tile = (id: string) => el.querySelector(`section[aria-label="By question"] > #${id}`)!;

  it('compact: "N of M evaluated pass" over a bar, the citations behind Rules cited, the ids kept, and no strip above the table', async () => {
    await mount(status(sampleView()));
    expect(el.querySelector('[data-question-strip]')).toBeNull();
    expect(['q-owner', 'q-touches', 'q-alone', 'q-stopped'].every((id) => tile(id))).toBe(true);
    expect(tile('q-owner').textContent).toContain('Who owns this agent?');
    expect(tile('q-owner').textContent).toContain('5 of 6 evaluated pass');
    const meter = tile('q-owner').querySelector('[role="meter"]')!;
    expect([meter.getAttribute('aria-valuenow'), meter.getAttribute('aria-valuemax')]).toEqual(['5', '6']);
    // The citations are the same words as before, one click away.
    const cited = tile('q-owner').querySelector('button')!;
    expect(cited.textContent).toBe('›Rules cited');
    const rules = el.querySelector(`#${cited.getAttribute('aria-controls')}`) as HTMLElement;
    expect(rules.hidden).toBe(true);
    expect(rules.textContent).toBe('23 NYCRR Part 500: 500.7(a), 500.13(a) · NAIC Model Bulletin: §3 3.5, 3.3(a), 2.3');
    await click(cited);
    expect(rules.hidden).toBe(false);
    expect(cited.getAttribute('aria-expanded')).toBe('true');
    // The page's order: header, status bar, tiles, gaps, table, then the closed rows.
    const order = [...el.children].map((c) => c.getAttribute('aria-label') ?? c.getAttribute('aria-labelledby'));
    expect(order.slice(0, 5)).toEqual(['Industry', 'Agents by status', 'By question', 'Protection gaps', 'By agent']);
  });

  it('says 0 of 0 when none was evaluated, and never a count for a question with no answer yet', async () => {
    const st = sampleStatus();
    const questions = [
      { ...st.questions[0], agents: { evaluated: 6, allPassed: 6, someNotPassed: 0, incomplete: 0 } },
      { ...st.questions[1], agents: { evaluated: 0, allPassed: 0, someNotPassed: 0, incomplete: 0 } },
      st.questions[3],
    ];
    await mount(status(sampleView({ questions })));
    expect(tile('q-owner').textContent).toContain('6 of 6 evaluated pass');
    expect(tile('q-touches').textContent).toContain('0 of 0 evaluated pass');
    expect(tile('q-stopped').textContent).toContain('Not checked yet');
    expect(tile('q-stopped').textContent).not.toMatch(/evaluated pass/);
  });
});

describe('one read, with the sign-off summary', () => {
  const packs = (fleetId: string) => ({ kind: 'ok' as const, data: { ...SAMPLE_PACKS, fleetId } });
  const two = (fleetId: string) => ({ kind: 'ok' as const, data: { ...SAMPLE_PACKS, fleetId, available: [...SAMPLE_PACKS.available, { id: 'ria', version: 1, name: 'RIA' }], on: [...SAMPLE_PACKS.on, { ...SAMPLE_PACKS.on[0], packId: 'ria' }] } });
  const withFleet = (v: Extract<View, { ok: true }>, fleetId: string): View => ({ ...v, status: { ...v.status, fleetId } });
  const body = (read: unknown, load = packs('f1'), fleetId = 'f1') => h(IndustryChecksBody, { fleetId, load, onRetry: vi.fn(), onPacks: vi.fn(), read: read as never });
  const pressed = () => words().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);

  it('the page asks once, with the summary, and renders once from that reply', async () => {
    const read = vi.fn(async (fleetId: string) => withFleet(sampleStatusView(10), fleetId));
    await mount(body(read));
    await flush();
    expect(read.mock.calls).toEqual([['f1', 'insurance', undefined, true, true]]);
    expect(words().map((b) => b.textContent)).toContain('Failing2');
    expect(text()).toContain('10 agents evaluated');
  });

  it('an older engine’s reply to the same read: every agent Unknown, the page whole, nothing asked again', async () => {
    const read = vi.fn(async (fleetId: string) => withFleet(olderEngine(sampleStatusView(10)), fleetId));
    await mount(body(read));
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(words().map((b) => b.textContent)).toEqual(['Unknown10']);
    expect(text()).toContain(STATUS_OLD_ENGINE);
    expect(text()).toContain('7 of 8 settings');
    expect(text()).not.toContain('Couldn’t load');
  });

  it('a reload swaps the data in place: the filter and the page stay, and nothing goes blank', async () => {
    let land: (v: View) => void = () => {};
    let n = 0;
    const read = vi.fn((fleetId: string) => (n++ === 0 ? Promise.resolve(withFleet(sampleStatusView(1000), fleetId)) : new Promise<View>((r) => { land = r; })));
    const { usePackStatus } = await import('@/components/audit/IndustryChecks');
    let reload: () => Promise<void> = async () => {};
    function Page() {
      const s = usePackStatus('f1', 'insurance', true, read as never);
      reload = s.reload;
      return s.view?.ok ? h(IndustryStatus, { key: 'insurance', view: s.view, now: SAMPLE_NOW }) : h('p', null, 'Loading…');
    }
    await mount(h(Page));
    await flush();
    await click(word('Failing'));
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Next ›'));
    expect(text()).toContain('13–24 of 200');
    // The reload is out: everything that was showing still is.
    await act(async () => { void reload(); });
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain('Loading…');
    expect(pressed()).toEqual(['Failing200']);
    expect(text()).toContain('13–24 of 200');
    // It lands with one agent fewer failing: the same filter, the same page, the new counts.
    const next = sampleStatusView(1000);
    const first = next.status.agents.items.findIndex((a) => a.agentId === 'claims-intake');
    const items = next.status.agents.items.map((a, i) => (i === first ? { ...a, notPassed: [], rows: { ...a.rows, passed: 8, notPassed: 0 } } : a));
    await act(async () => { land(withFleet({ ...next, status: { ...next.status, agents: { ...next.status.agents, items } } }, 'f1')); });
    await flush();
    expect(pressed()).toEqual(['Failing199']);
    expect(text()).toContain('13–24 of 199');
  });

  it('another industry starts with no filter, on its first page', async () => {
    const read = vi.fn(async (fleetId: string) => withFleet(sampleStatusView(1000), fleetId));
    await mount(body(read, two('f1')));
    await flush();
    await click(word('Failing'));
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Next ›'));
    expect(text()).toContain('13–24 of 200');
    await click([...el.querySelectorAll('button, [role="radio"]')].find((b) => b.textContent === 'RIA'));
    await flush();
    expect(read.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['insurance', 'ria']);
    expect(pressed()).toEqual([]);
    expect(text()).toContain('1–12 of 1,000');
  });

  it('a read that failed, or a pack that is off, shows no count line or strip', async () => {
    const read = vi.fn(async (): Promise<View> => ({ ok: false, kind: 'error', error: 'x' }));
    await mount(body(read));
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Couldn’t load the compliance checks.');
    expect(el.querySelector('[data-count-line]')).toBeNull();
    expect(el.querySelector('[data-question-strip]')).toBeNull();
    const off = vi.fn();
    await rerender(body(off, { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1', on: [] } }));
    await flush();
    expect(off).not.toHaveBeenCalled();
    expect(el.querySelector('[data-question-strip]')).toBeNull();
  });

  it('a reviewer gets the statuses for the fleet they review, read-only, with each review link naming it', async () => {
    const read = vi.fn(async (fleetId: string, packId: string): Promise<View> => (packId !== 'insurance'
      ? { ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' }
      : { ...withFleet(sampleStatusView(10), fleetId), reviewer: true } as View));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read: read as never }));
    await flush();
    // One read per pack the catalog knows, each for the reviewed fleet, each asking for the summary.
    expect(read.mock.calls.map((c) => (c as unknown[]).slice(0, 4)).sort()).toEqual([['f9', 'insurance', undefined, true], ['f9', 'ria', undefined, true]]);
    expect(words().map((b) => b.textContent)).toContain('Failing2');
    expect(rows()[0].querySelector('a')!.getAttribute('href')).toBe('/agents/claims-intake?view=review&pack=insurance&fleet=f9');
    expect(el.querySelector('[role="switch"]')).toBeNull();
    expect(text()).not.toContain('Tools that need a person');
    expect(text()).not.toContain('Exam export');
    expect(text()).toContain('The owner');
  });

  it('a reviewer’s pack switch reads nothing again, and drops the last pack’s filter and page', async () => {
    const read = vi.fn(async (fleetId: string) => ({ ...withFleet(sampleStatusView(1000), fleetId), reviewer: true }) as View);
    const view = (asked: string) => h(ReviewerIndustryView, { fleetId: 'f9', asked, read: read as never });
    await mount(view('insurance'));
    await flush();
    const asked = read.mock.calls.length;
    await click(word('Needs review'));
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Next ›'));
    expect(pressed()).toEqual(['Needs review100']);
    expect(text()).toContain('13–24 of 100');
    await rerender(view('ria'));
    await flush();
    expect(read.mock.calls.length).toBe(asked);
    expect(pressed()).toEqual([]);
    expect(text()).toContain('1–12 of 1,000');
  });
});

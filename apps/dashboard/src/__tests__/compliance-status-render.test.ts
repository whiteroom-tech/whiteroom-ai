// @vitest-environment happy-dom
// Agent status on Compliance checks, rendered (sidebar and Readiness build
// spec Rev 8 step 5; Dashboard UX spec D1): the status column, the count line
// and its filters, the one-line strip of question counts, the settings strip,
// and the second read that brings the sign-off summary without holding the
// page back. An older engine reads Unknown for every agent and loses nothing
// else. All agents, people and ids are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }),
  toolTagsGet: async () => ({ fleetId: 'f1', tags: [] }), toolsSeen: async () => [], governanceList: async () => ({ fleetId: 'f1', rules: [], history: [] }),
}));

const { IndustryChecksBody, IndustryStatus, ReviewerIndustryView, STATUS_OLD_ENGINE, OUR_CHECKS_NOTE } = await import('@/components/audit/IndustryChecks');
const { SAMPLE_NOW, SAMPLE_PACKS, olderEngine, sampleStatus, sampleStatusView, sampleView } = await import('@/app/dev/industry/sample');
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
      'claims-intake': 'Failing1 setting didn’t pass',
      renewals: 'FailingException expired Dec 3',
      'quote-assist': 'Needs setup1 setting not set up',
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
    // Counts cover every agent, not the page: 1,000 agents, 25 rows shown.
    await rerender(status(sampleStatusView(1000)));
    expect(words().map((b) => b.textContent)[0]).toBe('Failing200');
    expect(words().reduce((a, b) => a + Number(b.querySelector('strong')!.textContent!.replace(/,/g, '')), 0)).toBe(1000);
    expect(rows()).toHaveLength(25);
    expect(text()).toContain('1–25 of 1000');
  });

  it('each word filters the table, and picking it again or Show all clears it', async () => {
    await mount(status(sampleStatusView(1000)));
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Next'));
    expect(text()).toContain('26–50 of 1000');
    await click(word('Needs review'));
    expect(word('Needs review')!.getAttribute('aria-pressed')).toBe('true');
    // Back to the first page of the filtered rows.
    expect(text()).toContain('1–25 of 100');
    expect(rows().every((r) => cells(r)[1].startsWith('Needs review'))).toBe(true);
    await click(word('Passing with exceptions'));
    expect(rows().every((r) => cells(r)[1].startsWith('Passing with exceptions'))).toBe(true);
    expect(word('Needs review')!.getAttribute('aria-pressed')).toBe('false');
    await click(word('Passing with exceptions'));
    expect(text()).toContain('1–25 of 1000');
    await click(word('Unknown'));
    expect(text()).toContain('1–25 of 100');
    await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Show all'));
    expect(text()).toContain('1–25 of 1000');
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

  it('while the summary is read: the engine’s order, no status yet, and nothing reads Unknown', async () => {
    const v = olderEngine(sampleStatusView(10));
    await mount(status(v, { signoff: 'reading' }));
    expect(ids()).toEqual(v.status.agents.items.map((a) => a.agentId));
    expect(rows().every((r) => cells(r)[1] === 'Reading…')).toBe(true);
    expect(el.querySelector('[data-count-line]')!.textContent).toContain('Reading sign-offs…');
    expect(words()).toHaveLength(0);
    expect(text()).not.toContain('Unknown');
    expect(text()).toContain('7 of 8 settings');
  });

  it('a summary read that failed: every agent Unknown, and the line says sign-offs couldn’t be read', async () => {
    await mount(status(olderEngine(sampleStatusView(10)), { signoff: 'failed' }));
    expect(words().map((b) => b.textContent)).toEqual(['Unknown10']);
    expect(el.querySelector('[data-count-line] p')!.textContent).toBe(`${SIGNOFFS_UNREAD}${OUR_CHECKS_NOTE}`);
  });
});

describe('the question counts above the table', () => {
  const strip = () => el.querySelector('[data-question-strip]')!;

  it('one line of short labels, each count its tile’s, each linking to its tile', async () => {
    await mount(status(sampleView()));
    expect(strip().textContent).toBe('Owner 5/6 ⚠Touches 0/6 ⚠Can’t act alone 4/6 ⚠Can be stopped Not checked yet');
    const links = [...strip().querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['#q-owner', '#q-touches', '#q-alone', '#q-stopped']);
    for (const href of links) expect(el.querySelector(`section[aria-label="By question"] > [id="${href!.slice(1)}"]`)).toBeTruthy();
    // The tiles keep their words and their counts.
    const tile = el.querySelector('#q-owner')!;
    expect(tile.textContent).toContain('Who owns this agent?');
    expect(tile.textContent).toContain('passing every setting');
    expect(tile.textContent).toContain('5 of 6 agents');
    expect(tile.querySelector('.wr-ring')!.getAttribute('aria-label')).toContain('5 of 6');
    expect(el.querySelector('#q-stopped')!.textContent).toContain('Not checked yet');
    expect(el.querySelector('#q-stopped')!.textContent).toContain('Its rows come from the Sandbox industry test');
    // The strip sits between the count line and the table; the tiles after the table.
    const order = [...el.children].map((c) => c.getAttribute('aria-label'));
    expect(order.slice(0, 4)).toEqual(['Industry', 'Agents by status', 'By question, in short', 'By agent']);
    expect(order.indexOf('By question')).toBeGreaterThan(order.indexOf('By agent'));
  });

  it('no mark when every agent passes; a mark when none was evaluated; a question with no short label shows its own', async () => {
    const st = sampleStatus();
    const questions = [
      { ...st.questions[0], agents: { evaluated: 6, allPassed: 6, someNotPassed: 0, incomplete: 0 } },
      { ...st.questions[1], agents: { evaluated: 0, allPassed: 0, someNotPassed: 0, incomplete: 0 } },
      { id: 'records', label: 'Are its records kept?', rowsAvailable: 1, rowsLater: 0, agents: { evaluated: 6, allPassed: 2, someNotPassed: 4, incomplete: 0 } },
    ];
    await mount(status(sampleView({ questions })));
    expect(strip().textContent).toBe('Owner 6/6Touches 0/0 ⚠Are its records kept? 2/6 ⚠');
  });
});

describe('reading the sign-off summary', () => {
  const packs = (fleetId: string) => ({ kind: 'ok' as const, data: { ...SAMPLE_PACKS, fleetId } });
  const withFleet = (v: Extract<View, { ok: true }>, fleetId: string): View => ({ ...v, status: { ...v.status, fleetId } });

  it('the page shows on its own read; the summary is asked after, and fills the statuses in when it lands', async () => {
    let land: (v: View) => void = () => {};
    const read = vi.fn((fleetId: string, _pack: string, _agent?: string, includeSignoff?: boolean) => (includeSignoff
      ? new Promise<View>((r) => { land = r; }) : Promise.resolve(withFleet(olderEngine(sampleStatusView(10)), fleetId))));
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: packs('f1'), onRetry: vi.fn(), onPacks: vi.fn(), read }));
    await flush();
    expect(read.mock.calls).toEqual([['f1', 'insurance'], ['f1', 'insurance', undefined, true]]);
    // Everything the page had is up while the summary is still out.
    expect(text()).toContain('10 agents evaluated');
    expect(text()).toContain('7 of 8 settings');
    expect(text()).toContain('Reading sign-offs…');
    await act(async () => { land(withFleet(sampleStatusView(10), 'f1')); });
    await flush();
    expect(words().map((b) => b.textContent)).toContain('Failing2');
    expect(text()).not.toContain('Reading');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a summary read that fails, throws, or answers for another fleet leaves the page as it was, every agent Unknown', async () => {
    const other = withFleet(sampleStatusView(10), 'f2');
    for (const second of [async (): Promise<View> => ({ ok: false, kind: 'error', error: 'x' }), async (): Promise<View> => { throw new Error('down'); }, async () => other]) {
      const read = vi.fn((fleetId: string, _pack: string, _agent?: string, includeSignoff?: boolean) => (includeSignoff ? second() : Promise.resolve(withFleet(olderEngine(sampleStatusView(10)), fleetId))));
      await mount(h(IndustryChecksBody, { fleetId: 'f1', load: packs('f1'), onRetry: vi.fn(), onPacks: vi.fn(), read }));
      await flush();
      expect(words().map((b) => b.textContent)).toEqual(['Unknown10']);
      expect(text()).toContain(SIGNOFFS_UNREAD);
      expect(text()).toContain('7 of 8 settings');
      expect(text()).not.toContain('Couldn’t load');
      act(() => root?.unmount()); root = null; el.remove();
    }
  });

  it('a summary that lands after the fleet changed is dropped', async () => {
    const late: Record<string, (v: View) => void> = {};
    const read = vi.fn((fleetId: string, _pack: string, _agent?: string, includeSignoff?: boolean) => (includeSignoff
      ? new Promise<View>((r) => { late[fleetId] = r; }) : Promise.resolve(withFleet(olderEngine(sampleStatusView(10)), fleetId))));
    const body = (fleetId: string) => h(IndustryChecksBody, { fleetId, load: packs(fleetId), onRetry: vi.fn(), onPacks: vi.fn(), read });
    await mount(body('f1'));
    await flush();
    await rerender(body('f2'));
    await flush();
    const old = sampleStatusView(10);
    await act(async () => { late.f1(withFleet({ ...old, status: { ...old.status, agents: { ...old.status.agents, items: [{ ...old.status.agents.items[0], agentId: 'old-fleet-agent' }] } } }, 'f1')); });
    await flush();
    expect(text()).not.toContain('old-fleet-agent');
    expect(text()).toContain('Reading sign-offs…');
    await act(async () => { late.f2(withFleet(sampleStatusView(10), 'f2')); });
    await flush();
    expect(words().map((b) => b.textContent)).toContain('Passing1');
  });

  it('a pack that is off, or a read that failed, asks for no summary', async () => {
    const read = vi.fn(async (): Promise<View> => ({ ok: false, kind: 'error', error: 'x' }));
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: packs('f1'), onRetry: vi.fn(), onPacks: vi.fn(), read }));
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Couldn’t load the compliance checks.');
    expect(el.querySelector('[data-count-line]')).toBeNull();
    expect(el.querySelector('[data-question-strip]')).toBeNull();
    const off = vi.fn();
    await rerender(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1', on: [] } }, onRetry: vi.fn(), onPacks: vi.fn(), read: off }));
    await flush();
    expect(off).not.toHaveBeenCalled();
    expect(el.querySelector('[data-question-strip]')).toBeNull();
  });

  it('a reviewer gets the statuses for the fleet they review, read-only, with each review link naming it', async () => {
    const read = vi.fn(async (fleetId: string, packId: string, _agent?: string, includeSignoff?: boolean): Promise<View> => (packId !== 'insurance'
      ? { ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' }
      : { ...withFleet(includeSignoff ? sampleStatusView(10) : olderEngine(sampleStatusView(10)), fleetId), reviewer: true } as View));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read }));
    await flush();
    expect(read.mock.calls.every((c) => c[0] === 'f9')).toBe(true);
    expect(words().map((b) => b.textContent)).toContain('Failing2');
    expect(rows()[0].querySelector('a')!.getAttribute('href')).toBe('/agents/claims-intake?view=review&pack=insurance&fleet=f9');
    expect(el.querySelector('[role="switch"]')).toBeNull();
    expect(text()).not.toContain('Tools that need a person');
    expect(text()).not.toContain('Exam export');
    expect(text()).toContain('The owner');
  });
});

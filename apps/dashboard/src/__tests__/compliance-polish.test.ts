// @vitest-environment happy-dom
// Compliance checks after the polish pass (dashboard polish spec Rev 3.1,
// §5.3 and §5.3.1): Protection gaps says only what the engine sent, the four
// cards at the foot are closed rows that say their value, the reviews are read
// once for the line at the top and the row, and a row opens only on the
// viewer's own action. All agents, tools, rules and ids are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/sandbox/industry/recommend', async (orig) => ({ ...(await orig<typeof import('@/lib/sandbox/industry/recommend')>()), INDUSTRY_CATALOG: { packs: [{ id: 'insurance', name: 'Insurance' }] } }));
const api = vi.hoisted(() => ({ reviewsList: vi.fn(), toolTagsGet: vi.fn(), toolsSeen: vi.fn(), packExport: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  // No evidence framework is offered in these tests: a reviewer's probe for one gets no answer.
  evidenceGet: async () => { throw new Error('not offered'); }, ...api }));

const { IndustryChecksBody, IndustryStatus, ReviewerIndustryView } = await import('@/components/audit/IndustryChecks');
const { ExamExportPanel } = await import('@/components/audit/ExamExport');
const { ToolTags } = await import('@/components/audit/ToolTags');
const { focusLinkTarget, gapLink, protectionGaps } = await import('@/lib/packs');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { SAMPLE_CHECKS, SAMPLE_NOW, SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
const { SAMPLE_REVIEWS } = await import('@/app/dev/industry/review-samples');
const { sampleSignedExport } = await import('@/app/dev/industry/export-samples');
type View = import('@/lib/pack-actions').PackStatusView;
type Check = import('@/lib/whiteroom/types').PackCheckResult;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const click = (b: Element | undefined | null) => act(async () => { (b as HTMLElement).click(); });
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label);
/** A closed row by its title: its header button, summary and panel. */
function row(title: string) {
  const head = [...el.querySelectorAll('h2 > button[aria-controls]')].find((b) => b.textContent!.includes(title)) as HTMLButtonElement | undefined;
  if (!head) return null;
  const panel = el.querySelector(`#${head.getAttribute('aria-controls')}`) as HTMLElement;
  return { head, panel, open: head.getAttribute('aria-expanded') === 'true', summary: head.lastElementChild!.textContent!, tone: head.closest('section')!.getAttribute('data-tone') };
}
beforeEach(async () => {
  (await import('@/hooks/usePacks')).forgetPacks();
  api.reviewsList.mockReset().mockResolvedValue({ fleetId: 'f1', reviews: [], limit: 50 });
  api.toolTagsGet.mockReset().mockResolvedValue({ fleetId: 'f1', tags: [{ tag: 'needs_person', tools: ['deny_claim'], version: 2 }] });
  api.toolsSeen.mockReset().mockResolvedValue([]);
  api.packExport.mockReset();
});
// A link followed in one test leaves its hash in the address: each test starts without one.
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); history.replaceState(null, '', location.pathname); });

const check = (id: string, x: Partial<Check>): Check => ({
  id, check: id, evidence: 'configuration', scope: 'agent', evaluatedBy: 'engine', status: 'not_passed', label: `Row ${id}`, fix: `Fix ${id}.`,
  question: null, refs: [], reason: null, rules: [], agents: null, coverage: null, limits: [], ...x,
});
const gapsCard = () => el.querySelector('[data-protection-gaps]');
const gapRows = () => [...el.querySelectorAll('[data-gap]')];
const status = (checks: Check[], { view, ...x }: { view?: object } & Record<string, unknown> = {}) => h(IndustryStatus, { view: { ...sampleView({ checks }), ...view }, now: SAMPLE_NOW, ...x });

describe('Protection gaps: what counts and how it is said', () => {
  it('a fleet setting never shows an agent count, whatever the reply carries', () => {
    const { fleet, agent } = protectionGaps([
      check('own_key', { scope: 'fleet', status: 'not_passed' }),
      // Not something the engine sends today; a count here would still not mean "agents affected".
      check('tools_tagged', { scope: 'fleet', status: 'not_set_up', agents: { total: 9, notPassed: ['a'], more: 3 } }),
    ]);
    expect(agent).toEqual([]);
    expect(fleet.map((g) => [g.state, g.agents])).toEqual([['Didn’t pass', null], ['Not set up', null]]);
  });

  it('an agent row counts N of T only for a real not-passed with the engine’s agents; N adds `more`', () => {
    const { agent } = protectionGaps([
      check('a', { agents: { total: 26, notPassed: ['x', 'y'], more: 0 } }),
      check('b', { agents: { total: 26, notPassed: Array.from({ length: 20 }, (_, i) => `a${i}`), more: 6 } }),
      check('c', { agents: { total: 1, notPassed: ['x'], more: 0 } }),
      check('d', { agents: null }),
    ]);
    // Counted ones first, most agents first; the one with no agents sent keeps its word.
    expect(agent.map((g) => [g.check.id, g.state])).toEqual([
      ['b', '26 of 26 evaluated agents'], ['a', '2 of 26 evaluated agents'], ['c', '1 of 1 evaluated agent'], ['d', 'Didn’t pass'],
    ]);
  });

  it('not set up, not checked and incomplete say so, with no count: an empty list there is not zero agents', () => {
    const empty = { total: 26, notPassed: [], more: 0 };
    const { agent } = protectionGaps([
      check('unset', { status: 'not_set_up', agents: { total: 26, notPassed: ['x'], more: 0 } }),
      check('contact', { status: 'not_checked', reason: 'Contacts were not supplied.', agents: empty }),
      check('half', { status: 'incomplete', agents: empty }),
    ]);
    expect(agent.map((g) => [g.state, g.agents, g.tone])).toEqual([['Not set up', null, 'warn'], ['Not checked yet', null, 'muted'], ['Incomplete', null, 'warn']]);
  });

  it('a practice or statement row is never red, never counts, and never reads as failed for the fleet', () => {
    const { agent } = protectionGaps([
      check('practice', { evidence: 'practice', status: 'not_checked', agents: { total: 6, notPassed: ['x'], more: 0 } }),
      check('statement', { evidence: 'owner_statement', status: 'you_confirm' }),
      check('ran', { evidence: 'practice', status: 'not_passed', agents: { total: 6, notPassed: ['x'], more: 0 } }),
    ]);
    expect(agent.map((g) => [g.state, g.agents, g.tone])).toEqual([['Not checked yet', null, 'muted'], ['You confirm', null, 'muted'], ['See each agent’s review', null, 'muted']]);
  });

  it('nothing qualifies: passed rows are left out, and the card is not drawn', async () => {
    expect(protectionGaps([check('ok', { status: 'passed' })])).toEqual({ fleet: [], agent: [] });
    await mount(status(SAMPLE_CHECKS.map((c) => ({ ...c, status: 'passed' as const }))));
    expect(gapsCard()).toBeNull();
    expect(el.querySelector('[aria-label="By agent"]')).toBeTruthy();
  });
});

describe('Protection gaps: where a gap is fixed', () => {
  it('links to the rule the engine named, else the page that holds the setting, else nothing', () => {
    expect(gapLink(check('tagged_tools_blocked', { rules: [{ id: 'gr_sample1', version: 3 }] }))).toEqual({ href: '/controls?rule=gr_sample1', label: 'Open the rule' });
    expect(gapLink(check('send_limit_enforced', {}))).toEqual({ href: '/controls', label: 'Open Controls' });
    expect(gapLink(check('own_key_enforced', { scope: 'fleet' }))).toEqual({ href: '/controls', label: 'Open Controls' });
    expect(gapLink(check('tools_tagged', { scope: 'fleet' }))).toEqual({ href: '#tools-person-button', label: 'See the tools' });
    // A setting kept on each agent: a link only when the engine names exactly one.
    expect(gapLink(check('agent_named', { agents: { total: 6, notPassed: ['agent-7f3'], more: 0 } }))).toEqual({ href: '/agents/agent-7f3', label: 'Open agent-7f3' });
    expect(gapLink(check('agent_named', { agents: { total: 6, notPassed: ['a', 'b'], more: 0 } }))).toBeNull();
    // A row that wasn't checked lists no agents that can be meant.
    expect(gapLink(check('agent_named', { status: 'not_checked', agents: { total: 6, notPassed: ['agent-7f3'], more: 0 } }))).toBeNull();
    expect(gapLink(check('agent_contact', { agents: { total: 30, notPassed: ['a'], more: 4 } }))).toBeNull();
    expect(gapLink(check('practice_pause_stop', { evidence: 'practice' }))).toBeNull();
    expect(gapLink(check('a_row_this_build_does_not_know', {}))).toBeNull();
  });
});

describe('Protection gaps: the card', () => {
  const many = [
    check('own_key_enforced', { scope: 'fleet', label: 'One key per agent is on Enforce', reason: 'One key per agent is Off.' }),
    check('tools_tagged', { scope: 'fleet', status: 'not_set_up', label: 'Tools that need a person are tagged' }),
    check('tagged_tools_blocked', { label: 'Tagged tools are covered', rules: [{ id: 'gr_sample1', version: 1 }], agents: { total: 26, notPassed: Array.from({ length: 20 }, (_, i) => `a${i}`), more: 6 } }),
    check('agent_named', { label: 'The agent has a display name', agents: { total: 26, notPassed: ['agent-7f3'], more: 0 } }),
    check('send_limit_enforced', { status: 'not_set_up', label: 'A send rule blocks' }),
    check('agent_contact', { status: 'not_checked', label: 'The agent has a contact', reason: 'Contacts were not supplied.', fix: null }),
    check('practice_pause_stop', { evidence: 'practice', status: 'not_checked', label: 'The agent stopped when told' }),
  ];

  it('lists fleet settings first, then agent gaps, three lines, then "N more gaps", which opens the rest', async () => {
    await mount(status(many, { tools: h('div') }));
    // The row's own heading (h2, as its sibling sections), then its two groups under it (h3).
    expect([...gapsCard()!.querySelectorAll('h2')].map((x) => x.textContent)).toEqual(['›Protection gaps2 fleet settings · 5 agent gaps · 3 didn’t pass']);
    expect([...gapsCard()!.querySelectorAll('h3')].map((x) => x.textContent)).toEqual(['Fleet settings', 'Agent gaps']);
    expect(gapsCard()!.querySelector('h4')).toBeNull();
    expect(gapsCard()!.getAttribute('aria-label')).toBe('Protection gaps');
    expect(gapRows().map((r) => r.getAttribute('data-gap'))).toEqual(['own_key_enforced', 'tools_tagged', 'tagged_tools_blocked']);
    const more = button('›4 more gaps')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await click(more);
    expect(gapRows()).toHaveLength(7);
    const [key, tagged, blocked, named] = gapRows().map((r) => r.textContent!);
    // The fleet settings: the state in words, the engine's reason, the fix, and no agent count.
    expect(key).toBe('One key per agent is on Enforce One key per agent is Off. Fix own_key_enforced.Didn’t passOpen Controls');
    expect(tagged).not.toMatch(/\d+ of \d+/);
    expect(blocked).toContain('26 of 26 evaluated agents');
    expect(named).toContain('1 of 26 evaluated agents');
    expect(gapRows().slice(0, 5).map((r) => r.querySelector('a')?.getAttribute('href') ?? null)).toEqual(['/controls', '#tools-person-button', '/controls?rule=gr_sample1', '/agents/agent-7f3', '/controls']);
    expect(gapRows()[5].textContent).toBe('The agent has a contact Contacts were not supplied.Not checked yet');
    expect(gapRows()[5].querySelector('a')).toBeNull();
    expect(button('›Show fewer')!.getAttribute('aria-expanded')).toBe('true');
    // Each gap once.
    expect(new Set(gapRows().map((r) => r.getAttribute('data-gap'))).size).toBe(7);
  });

  it('sits after the question tiles and before the no-area note and the table', async () => {
    await mount(status(many));
    expect(gapsCard()!.previousElementSibling!.getAttribute('aria-label')).toBe('By question');
    expect(gapsCard()!.nextElementSibling!.getAttribute('aria-label')).toBe('By agent');
  });

  it('opens by itself while a check didn’t pass; otherwise a closed row that says its counts, opened from its button', async () => {
    await mount(status(many));
    const head = () => gapsCard()!.querySelector('button.wr-disc') as HTMLButtonElement;
    const note = () => head().querySelector('.wr-disc__note') as HTMLElement;
    expect([gapsCard()!.getAttribute('data-protection-gaps'), head().getAttribute('aria-expanded')]).toEqual(['open', 'true']);
    // Something didn't pass: the line says how many, in red.
    expect(note().textContent).toBe('2 fleet settings · 5 agent gaps · 3 didn’t pass');
    expect([note().getAttribute('data-tone'), note().style.color]).toEqual(['bad', '']);
    // The viewer can close it.
    await click(head());
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(gapRows()).toHaveLength(0);
    act(() => root!.unmount()); el.remove();

    const calm = [
      check('tools_tagged', { scope: 'fleet', status: 'not_set_up', label: 'Tools that need a person are tagged' }),
      check('send_limit_enforced', { status: 'not_set_up', label: 'A send rule blocks' }),
      check('agent_contact', { status: 'not_checked', label: 'The agent has a contact', fix: null }),
    ];
    await mount(status(calm));
    expect([gapsCard()!.getAttribute('data-protection-gaps'), head().getAttribute('aria-expanded')]).toEqual(['closed', 'false']);
    expect(head().textContent).toBe('›Protection gaps1 fleet setting · 2 agent gaps');
    // Gaps, but none that didn't pass: closed, and the line is amber (a warning, never hidden by the closed row).
    expect([note().getAttribute('data-tone'), note().style.color]).toEqual(['warn', '']);
    expect(gapRows()).toHaveLength(0);
    await click(head());
    expect(gapRows()).toHaveLength(3);
  });

  it('a reviewer sees the same gaps with no link in the card', async () => {
    await mount(status(many, { view: { reviewer: true }, reviewFleet: 'f1' }));
    expect(gapRows()).toHaveLength(3);
    expect(gapRows()[2].textContent).toContain('26 of 26 evaluated agents');
    expect(gapsCard()!.querySelectorAll('a')).toHaveLength(0);
    await click(button('›4 more gaps'));
    expect(gapsCard()!.querySelectorAll('a')).toHaveLength(0);
  });

  it('where the page has no tools row, a gap never links to one', async () => {
    await mount(status(many));
    expect(gapRows()[1].querySelector('a')).toBeNull();
  });
});

describe('the reviews: one read for the line at the top and the row', () => {
  const body = (read: () => Promise<View>, packs = SAMPLE_PACKS) => h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...packs, fleetId: 'f1' } }, onRetry: vi.fn(), onPacks: vi.fn(), read: vi.fn(read) });
  const line = () => el.querySelector('[data-reviews-line]');

  it('the owner’s page asks once; the line and the row both come from that reply', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    await mount(body(async () => sampleView()));
    await flush();
    expect(api.reviewsList).toHaveBeenCalledTimes(1);
    expect(line()!.textContent).toBe('1 review needs action.Open the review');
    expect(line()!.querySelector('a')!.getAttribute('href')).toBe('/compliance?review=rv_sample0003');
    // Under the status bar, above the tiles.
    expect(line()!.previousElementSibling!.getAttribute('aria-label')).toBe('Agents by status');
    expect(line()!.nextElementSibling!.getAttribute('aria-label')).toBe('By question');
    const reviews = row('Reviews')!;
    expect([reviews.summary, reviews.tone, reviews.open]).toEqual(['4 reviews · 1 needs action · 1 not approved · 1 approved with exceptions', 'bad', false]);
    expect(reviews.panel.querySelectorAll('[role="row"]')).toHaveLength(SAMPLE_REVIEWS.length + 1);
    // The rows in order, last on the page; Protection gaps (higher up) is an h2 row as they are.
    expect([...el.querySelectorAll('h2 > button[aria-controls]')].map((b) => b.querySelector('span:nth-child(2)')!.textContent))
      .toEqual(['Protection gaps', 'Regulations in this pack', 'Tools that need a person', 'Exam export', 'Reviews']);
  });

  it('several need action: the line’s link opens the Reviews row; nothing opens before that', async () => {
    const two = SAMPLE_REVIEWS.map((r, i) => (i < 2 ? { ...r, state: 'review_required' as const } : r));
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: two, limit: 50 });
    await mount(body(async () => sampleView()));
    await flush();
    expect(line()!.textContent).toBe('3 reviews need action.See the reviews');
    expect(row('Reviews')!.open).toBe(false);
    expect(line()!.querySelector('a')!.getAttribute('href')).toBe('#reviews-button');
    await click(line()!.querySelector('a'));
    expect(row('Reviews')!.open).toBe(true);
    expect(row('Reviews')!.panel.hidden).toBe(false);
  });

  it('the bare #reviews (nothing links to it, no element has that id) leaves it closed', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    history.replaceState(null, '', `${location.pathname}#reviews`);
    await mount(body(async () => sampleView()));
    await flush();
    expect(row('Reviews')!.open).toBe(false);
  });

  it('a link from another page to the row (#reviews-button) opens it on arrival', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    history.replaceState(null, '', `${location.pathname}#reviews-button`);
    await mount(body(async () => sampleView()));
    await flush();
    expect(row('Reviews')!.open).toBe(true);
  });

  it('another hash leaves it closed; a hash change to #reviews-button while on the page opens it, also after the viewer closed it', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    history.replaceState(null, '', `${location.pathname}#tools-person-button`);
    await mount(body(async () => sampleView()));
    await flush();
    expect(row('Reviews')!.open).toBe(false);
    const go = async (hash: string) => {
      history.replaceState(null, '', `${location.pathname}${hash}`);
      await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
    };
    await go('#reviews-button');
    expect(row('Reviews')!.open).toBe(true);
    await click(row('Reviews')!.head);
    expect(row('Reviews')!.open).toBe(false);
    await go('#tools-person-button');
    await go('#reviews-button');
    expect(row('Reviews')!.open).toBe(true);
    // Leaving the page drops the listener: a later hash change reaches nothing.
    act(() => root!.unmount()); root = null;
    await go('#reviews');
  });

  it('while the read is out there is no line and the row says it is loading; a failure says so in red, with Try again', async () => {
    let land!: (v: unknown) => void;
    api.reviewsList.mockReturnValueOnce(new Promise((r) => { land = r; }));
    await mount(body(async () => sampleView()));
    await flush();
    expect(line()).toBeNull();
    expect([row('Reviews')!.summary, row('Reviews')!.open]).toEqual(['Loading the reviews…', false]);
    await act(async () => { land({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 }); });
    expect(line()).toBeTruthy();
    act(() => root!.unmount());

    api.reviewsList.mockReset().mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503)).mockResolvedValueOnce({ fleetId: 'f1', reviews: [], limit: 50 });
    await mount(body(async () => sampleView()));
    await flush();
    expect(line()).toBeNull();
    expect([row('Reviews')!.summary, row('Reviews')!.tone, row('Reviews')!.open]).toEqual(['Couldn’t load the reviews.', 'bad', false]);
    await click(button('Try again'));
    await flush();
    expect(api.reviewsList).toHaveBeenCalledTimes(2);
    expect([row('Reviews')!.summary, row('Reviews')!.tone]).toEqual(['No reviews yet', null]);
  });

  it('the Reviews row shows with the pack off, loading or refused, from one read; hidden reviews draw nothing', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    await mount(body(async () => sampleView(), { ...SAMPLE_PACKS, on: [] }));
    await flush();
    expect(el.textContent).toContain('Turn on Insurance checks');
    expect(row('Reviews')!.summary).toBe('4 reviews · 1 needs action · 1 not approved · 1 approved with exceptions');
    // No status bar to sit under: no line.
    expect(line()).toBeNull();
    act(() => root!.unmount());

    await mount(body(() => new Promise<View>(() => {})));
    await flush();
    expect(row('Reviews')).toBeTruthy();
    act(() => root!.unmount());

    await mount(body(async () => ({ ok: false, kind: 'plan', error: 'Compliance checks and sign-off are on the Individual plan and above.' })));
    await flush();
    expect(row('Reviews')).toBeTruthy();
    expect(api.reviewsList).toHaveBeenCalledTimes(3);
    act(() => root!.unmount());

    api.reviewsList.mockReset().mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(body(async () => sampleView()));
    await flush();
    expect(row('Reviews')).toBeNull();
    expect(line()).toBeNull();
  });

  it('a reviewer’s page asks once too, and its links name the fleet', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f9', reviews: SAMPLE_REVIEWS, limit: 50 });
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read: vi.fn(async () => ({ ...sampleView(), reviewer: true })) as never }));
    await flush();
    expect(api.reviewsList).toHaveBeenCalledTimes(1);
    expect(line()!.querySelector('a')!.getAttribute('href')).toBe('/compliance?review=rv_sample0003&fleet=f9');
    expect(row('Reviews')!.summary).toBe('4 reviews · 1 needs action · 1 not approved · 1 approved with exceptions');
    // Read-only: no tools row, no export, no link in the gaps.
    expect(row('Tools that need a person')).toBeNull();
    expect(row('Exam export')).toBeNull();
    expect(gapsCard()!.querySelectorAll('a')).toHaveLength(0);
  });
});

describe('the Exam export row', () => {
  it('is closed on load with its Download in the header; a result opens it, and so does a refusal', async () => {
    const signed = sampleSignedExport(true);
    const run = vi.fn(async () => ({ ok: true as const, file: `${JSON.stringify(signed)}\n`, signed, signature: 'verified' as const, leftOut: null }));
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run, save: vi.fn() }));
    await flush();
    const closed = row('Exam export')!;
    expect([closed.open, closed.summary, closed.tone]).toEqual([false, 'A signed file for an exam', null]);
    // The button is beside the heading's button, never inside it.
    const download = button('Download exam export')!;
    expect(download.closest('h2')).toBeNull();
    expect(closed.panel.contains(download)).toBe(false);
    await click(download);
    await flush();
    const done = row('Exam export')!;
    expect([done.open, done.tone]).toEqual([true, 'warn']);
    expect(done.summary).toBe('Downloaded. Draft: the rule mapping hasn’t been reviewed by counsel.');
    expect(done.panel.textContent).toContain('Downloaded. The JSON file is the signed record');
    expect(button('Download readable copy')!.closest('h2')).toBeNull();
    // Closed by the viewer, it stays closed and still says what happened.
    await click(done.head);
    expect(row('Exam export')!.open).toBe(false);
    act(() => root!.unmount());

    const refused = vi.fn(async () => ({ ok: false as const, reason: 'export_too_many_agents' as const, text: 'The export is too big to sign.' }));
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run: refused as never, save: vi.fn() }));
    expect(row('Exam export')!.open).toBe(false);
    await click(button('Download exam export'));
    await flush();
    expect([row('Exam export')!.open, row('Exam export')!.summary, row('Exam export')!.tone]).toEqual([true, 'The export is too big to sign.', 'bad']);
  });

  it('on the page it stays closed through the first load', async () => {
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1' } }, onRetry: vi.fn(), onPacks: vi.fn(), read: vi.fn(async () => sampleView()) }));
    await flush();
    for (const title of ['Regulations in this pack', 'Tools that need a person', 'Exam export', 'Reviews']) expect(row(title)!.open).toBe(false);
    expect(api.packExport).not.toHaveBeenCalled();
  });
});

describe('the Tools that need a person row', () => {
  it('a link to a row moves focus to its heading and leaves opening it to the row', async () => {
    const b = document.createElement('button');
    b.id = 'row-button';
    b.setAttribute('aria-expanded', 'false');
    const clicked = vi.fn();
    b.onclick = clicked;
    document.body.appendChild(b);
    const link = Object.assign(document.createElement('a'), { href: '#row-button' });
    await new Promise<void>((done) => { focusLinkTarget({ currentTarget: link }); requestAnimationFrame(() => done()); });
    expect(document.activeElement).toBe(b);
    expect(clicked).not.toHaveBeenCalled();
    b.remove();
  });

  it('a gap’s “See the tools” link opens the closed row', async () => {
    await mount(h(ToolTags, { fleetId: 'f1', agents: ['a1'] }));
    await flush();
    expect(row('Tools that need a person')!.open).toBe(false);
    const link = Object.assign(document.createElement('a'), { href: '#tools-person-button' });
    document.body.appendChild(link);
    await act(async () => { link.click(); });
    expect(row('Tools that need a person')!.open).toBe(true);
    link.remove();
  });

  it('says its value while closed, keeps both actions in the header, and opens when one is used', async () => {
    let land!: (v: unknown) => void;
    api.toolTagsGet.mockReturnValueOnce(new Promise((r) => { land = r; }));
    await mount(h(ToolTags, { fleetId: 'f1', agents: ['a1'] }));
    expect([row('Tools that need a person')!.summary, row('Tools that need a person')!.open]).toEqual(['Loading…', false]);
    await act(async () => { land({ fleetId: 'f1', tags: [{ tag: 'needs_person', tools: ['deny_claim'], version: 2 }] }); });
    await flush();
    const tools = row('Tools that need a person')!;
    expect([tools.open, tools.summary]).toEqual([false, '1 tool tagged. Tagging a tool blocks nothing on its own.']);
    for (const label of ['Edit tools', 'Draft a Block tools rule']) {
      expect(button(label)!.closest('h2')).toBeNull();
      expect(tools.panel.contains(button(label)!)).toBe(false);
    }
    await click(button('Draft a Block tools rule'));
    expect(row('Tools that need a person')!.open).toBe(true);
    expect(el.textContent).toContain('Draft: Block tools rule');
    expect(button('Edit tools')).toBeUndefined();
    // Closed mid-draft, the row says so, and the heading's button is the same element (the keyboard stays on it).
    const heading = document.getElementById('tools-person-button')!;
    await click(heading);
    expect([row('Tools that need a person')!.open, row('Tools that need a person')!.summary]).toEqual([false, 'Drafting a Block tools rule.']);
    expect(document.getElementById('tools-person-button')).toBe(heading);
  });

  it('no tools: says so, with no rule to draft; a failed read says so in red, with Try again', async () => {
    api.toolTagsGet.mockResolvedValueOnce({ fleetId: 'f1', tags: [] });
    await mount(h(ToolTags, { fleetId: 'f1', agents: [] }));
    await flush();
    expect(row('Tools that need a person')!.summary).toBe('No tools tagged yet. Tagging a tool blocks nothing on its own.');
    expect(button('Draft a Block tools rule')).toBeUndefined();
    await click(button('Edit tools'));
    expect([row('Tools that need a person')!.open, row('Tools that need a person')!.summary]).toEqual([true, 'Editing, not saved yet.']);
    act(() => root!.unmount());

    api.toolTagsGet.mockRejectedValueOnce(new Error('down'));
    await mount(h(ToolTags, { fleetId: 'f1', agents: [] }));
    await flush();
    const failed = row('Tools that need a person')!;
    expect([failed.open, failed.summary, failed.tone]).toEqual([false, 'Couldn’t load the list.', 'bad']);
    await click(button('Try again'));
    await flush();
    expect(row('Tools that need a person')!.summary).toBe('1 tool tagged. Tagging a tool blocks nothing on its own.');
  });
});

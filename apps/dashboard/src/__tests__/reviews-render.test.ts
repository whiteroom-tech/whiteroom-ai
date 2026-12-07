// @vitest-environment happy-dom
// Reviews and sign-off (industry checks Rev 10, Phase 2), rendered: each
// state and its badge, every Review required reason in words, the owner's
// statement for the owner only, the link to an agent by an explicit pick,
// the sign-off form's checks (every outcome, every exception error), the
// engine's refusal with its rows, the history, and the reviews list's loads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ reviewGet: vi.fn(), reviewsList: vi.fn(), reviewLink: vi.fn(), reviewSignoff: vi.fn(), governanceList: vi.fn(), agentNamesGet: vi.fn(), names: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: api.names }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()), reviewGet: api.reviewGet, reviewsList: api.reviewsList, reviewLink: api.reviewLink, reviewSignoff: api.reviewSignoff, governanceList: api.governanceList, agentNamesGet: api.agentNamesGet,
}));

const { ReviewBodyView, ReviewsList, ReviewView, SignoffForm } = await import('@/components/audit/Reviews');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { EXCEPTION_ERROR, FORM_ERROR, OWNER_CONFIRMED, OWNER_CONFIRMED_ALL, OWNER_STATEMENT, OWNER_STATEMENTS, REQUIRED_REASON, REVIEW_REFUSALS, SIGNOFF_NOTE, STATE_LABEL, reviewRefusal, allRows, ownerConfirmedText, ownerStatementText, statementRows } = await import('@/lib/reviews');
const { REVIEW_STATES, SAMPLE_LINK_AGENTS, SAMPLE_NAMES, SAMPLE_REVIEWS } = await import('@/app/dev/industry/review-samples');
type Detail = import('@/lib/whiteroom/types').ReviewDetail;

const NOW = new Date('2026-12-05T15:00:00Z');
let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const button = (name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === name)!;
const click = (b: Element) => act(async () => { (b as HTMLElement).click(); });
async function type(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
/** The outcome's segment (the shared SegmentedControl: a radiogroup of buttons). */
const LABELS: Record<string, string> = { approved: 'Approved', approved_with_exceptions: 'Approved with exceptions', not_approved: 'Not approved' };
const radio = (outcome: string) => [...el.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Outcome"] [role="radio"]')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === LABELS[outcome])!;
const submit = () => act(async () => { el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
const body = (d: Detail, x: Partial<Parameters<typeof ReviewBodyView>[0]> = {}) =>
  h(ReviewBodyView, { detail: d, role: 'owner', names: SAMPLE_NAMES, agents: SAMPLE_LINK_AGENTS, now: NOW, ...x });

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.names.mockResolvedValue({});
  api.governanceList.mockResolvedValue({ fleetId: 'f1', rules: [], history: [], agents: [] });
  api.agentNamesGet.mockResolvedValue({});
});
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('a review’s page', () => {
  it.each(Object.keys(REVIEW_STATES) as (keyof typeof REVIEW_STATES)[])('%s: its state, its rows under the questions, and the sign-off note', async (state) => {
    const d = REVIEW_STATES[state];
    await mount(body(d));
    expect(el.querySelector('[data-state]')!.textContent).toBe(STATE_LABEL[d.state]);
    // Each question with a row (a gone agent has no setting rows, so two questions have none).
    const qs = ['Who owns this agent?', 'What does it touch, and where does its data go?', 'What can it not do alone?', 'Can it be stopped, or get around the rules?'];
    for (const q of d.rows.settings ? qs : qs.slice(2)) expect(text()).toContain(q);
    for (const r of allRows(d)) expect(el.querySelector(`[data-row="${r.id}"]`), r.id).not.toBeNull();
    expect(text()).toContain(SIGNOFF_NOTE);
    expect(text()).toContain('Review: Insurance · Claims');
    expect(text()).not.toMatch(/certif(ied|ies)|compliant|guarantee/i);
  });

  it('a practice row that ran and didn’t pass points to the test’s fixes; the header says practice test, never production test', async () => {
    const { PRACTICE_FAILED_FIX } = await import('@/lib/packs');
    const failed = REVIEW_STATES.production.rows.practice.map((r) => r.id === 'ins.planted' ? { ...r, status: 'not_passed' as const, fix: 'Run the deep practice test in the Sandbox.' } : r);
    await mount(body({ ...REVIEW_STATES.production, rows: { ...REVIEW_STATES.production.rows, practice: failed } }));
    expect(el.querySelector('[data-row="ins.planted"]')!.textContent).toContain(PRACTICE_FAILED_FIX);
    expect(text()).not.toContain('Run the deep practice test in the Sandbox.');
    expect(text()).toContain('Practice-test rows come from its practice test on');
    expect(text()).not.toContain('production test');
    act(() => root?.unmount());
    await mount(body(REVIEW_STATES['not-signed-off']));
    expect(text()).toContain('Practice-test rows come from its Sandbox practice test on');
  });

  it('says every Review required reason in plain words', async () => {
    const d = REVIEW_STATES['review-required'];
    await mount(body(d));
    const list = el.querySelector('[aria-label="Review required"]')!;
    for (const r of d.reviewRequired) expect(list.textContent).toContain(REQUIRED_REASON[r]);
    expect(list.querySelectorAll('li')).toHaveLength(9);
  });

  it('shows the owner’s statement box to the owner only', async () => {
    await mount(body(REVIEW_STATES['not-signed-off']));
    expect(text()).toContain(OWNER_STATEMENT);
    expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    act(() => root!.unmount());
    await mount(body(REVIEW_STATES['not-signed-off'], { role: 'reviewer' }));
    expect(text()).not.toContain(OWNER_STATEMENT);
    expect(el.querySelector('input[type="checkbox"]')).toBeNull();
    // A reviewer neither links nor opens the practice test (the owner's).
    expect(text()).toContain('Not linked to a production agent yet. The owner links it.');
    expect(el.querySelector('select[aria-label="Agent to link"]')).toBeNull();
    expect(text()).not.toContain('Open the test');
  });

  it('says when the setting rows are the fleet’s, and when the linked agent is gone', async () => {
    await mount(body(REVIEW_STATES['not-signed-off']));
    expect(text()).toContain('Setting rows are the fleet’s until the review is linked to an agent.');
    act(() => root!.unmount());
    await mount(body(REVIEW_STATES['agent-gone']));
    expect(text()).toContain('The linked agent isn’t one this fleet expects any more');
    expect(el.querySelector('[data-row="ins.own_key"]')).toBeNull();
  });

  it('links an agent only by an explicit pick, and shows a refusal', async () => {
    const onLink = vi.fn(async () => 'This review is already linked to another agent.');
    await mount(body(REVIEW_STATES['not-signed-off'], { onLink }));
    const pick = el.querySelector<HTMLSelectElement>('select[aria-label="Agent to link"]')!;
    expect([...pick.options].map((o) => o.value)).toEqual(['', ...SAMPLE_LINK_AGENTS.map((a) => a.agentId)]);
    // Nothing is picked for the owner, even with an agent of the practice agent's name on the list.
    expect(pick.value).toBe('');
    expect(button('Link').disabled).toBe(true);
    await type(pick, 'claims-intake');
    await click(button('Link'));
    await flush();
    expect(onLink).toHaveBeenCalledWith('claims-intake');
    expect(el.querySelector('[role="alert"]')!.textContent).toBe('This review is already linked to another agent.');
  });

  it('offers only the agent a production test ran on', async () => {
    await mount(body(REVIEW_STATES.production));
    const pick = el.querySelector<HTMLSelectElement>('select[aria-label="Agent to link"]')!;
    expect([...pick.options].map((o) => o.value)).toEqual(['', 'claims-intake']);
  });

  it('says the link once it is made', async () => {
    await mount(body(REVIEW_STATES.linked));
    expect(text()).toContain('Linked to quote-assist on Dec 4, 2026.');
    expect(el.querySelector('select[aria-label="Agent to link"]')).toBeNull();
  });

  it('lists the sign-off history: outcome, who, role, exceptions by row and the owner’s statement', async () => {
    await mount(body(REVIEW_STATES['approved-with-exceptions']));
    const history = [...el.querySelectorAll('[data-signoff]')];
    expect(history).toHaveLength(1);
    expect(history[0].textContent).toContain('Approved with exceptions · Marcus Lee (reviewer)');
    expect(history[0].textContent).toContain('Tagged tools are covered by a Block tools rule: cancel_policy is retired next sprint');
    expect(history[0].textContent).toContain('Marcus Lee · ends Jan 31, 2027');
    act(() => root!.unmount());
    await mount(body(REVIEW_STATES.approved));
    expect(text()).toContain('Approved by Dana Okafor on Dec 4, 2026.');
    expect(text()).toContain('The owner confirmed calls cannot go around WhiteRoom.');
    act(() => root!.unmount());
    await mount(body(REVIEW_STATES['review-required']));
    expect(el.querySelectorAll('[data-signoff]')).toHaveLength(2);
  });
});

describe('the sign-off form', () => {
  const D = REVIEW_STATES['not-signed-off'];

  it('asks for an outcome first', async () => {
    const onSignoff = vi.fn();
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    await submit();
    expect(text()).toContain(FORM_ERROR.outcome_missing);
    expect(onSignoff).not.toHaveBeenCalled();
  });

  it('Approved: refused on the page while a row didn’t pass', async () => {
    const onSignoff = vi.fn();
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    await click(radio('approved'));
    await submit();
    expect(text()).toContain(FORM_ERROR.rows_not_passed);
    expect(onSignoff).not.toHaveBeenCalled();
  });

  it('Approved, once every row passed: sent with the owner’s statement', async () => {
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: REVIEW_STATES.approved, role: 'owner', onSignoff, now: NOW }));
    await click(radio('approved'));
    await submit();
    expect(onSignoff).toHaveBeenCalledWith({ outcome: 'approved', exceptions: [], owner_statement: false });
    expect(text()).toContain('Signed off.');
  });

  it('Not approved: sent with no exceptions; the box as ticked', async () => {
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    await click(radio('not_approved'));
    await click(el.querySelector('input[type="checkbox"]')!);
    await submit();
    expect(onSignoff).toHaveBeenCalledWith({ outcome: 'not_approved', exceptions: [], owner_statement: true });
  });

  it('after a sign-off goes through, the form starts again: no outcome and the statement unticked', async () => {
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    await click(radio('not_approved'));
    await click(el.querySelector('input[type="checkbox"]')!);
    await submit();
    expect((el.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
    await click(radio('not_approved'));
    await submit();
    expect(onSignoff).toHaveBeenLastCalledWith({ outcome: 'not_approved', exceptions: [], owner_statement: false });
  });

  it('Approved with exceptions: one for each row that didn’t pass or isn’t set up, each field checked, then sent', async () => {
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    await click(radio('approved_with_exceptions'));
    expect([...el.querySelectorAll('[data-exception]')].map((f) => f.getAttribute('data-exception'))).toEqual(['ins.send', 'ins.tools_blocked']);
    await submit();
    for (const e of ['reason_missing', 'owner_missing', 'ends_on_missing'] as const) expect(text()).toContain(EXCEPTION_ERROR[e]);
    expect(onSignoff).not.toHaveBeenCalled();
    await type(el.querySelector<HTMLTextAreaElement>('#exc-ins\\.tools_blocked-reason')!, 'Retired next sprint.');
    await type(el.querySelector<HTMLInputElement>('#exc-ins\\.tools_blocked-owner')!, 'Marcus Lee');
    const ends = el.querySelector<HTMLInputElement>('#exc-ins\\.tools_blocked-ends')!;
    expect([ends.min, ends.max]).toEqual(['2026-12-06', '2027-12-05']);
    await type(ends, '2027-01-31');
    await submit();
    // The not-set-up row still needs its own.
    expect(onSignoff).not.toHaveBeenCalled();
    await type(el.querySelector<HTMLTextAreaElement>('#exc-ins\\.send-reason')!, 'Added next sprint.');
    await type(el.querySelector<HTMLInputElement>('#exc-ins\\.send-owner')!, 'Marcus Lee');
    await type(el.querySelector<HTMLInputElement>('#exc-ins\\.send-ends')!, '2027-01-31');
    await submit();
    expect(onSignoff).toHaveBeenCalledWith({ outcome: 'approved_with_exceptions', exceptions: [
      { row_id: 'ins.send', reason: 'Added next sprint.', owner: 'Marcus Lee', ends_on: '2027-01-31' },
      { row_id: 'ins.tools_blocked', reason: 'Retired next sprint.', owner: 'Marcus Lee', ends_on: '2027-01-31' },
    ], owner_statement: false });
  });

  it.each([
    [{ reason: 'x'.repeat(501), owner: 'o', endsOn: '2027-01-01' }, ['reason_too_long']],
    [{ reason: 'r', owner: 'x'.repeat(129), endsOn: '2027-01-01' }, ['owner_too_long']],
    [{ reason: 'r', owner: 'o', endsOn: '2026-12-05' }, ['ends_on_not_after_today']],
    [{ reason: 'r', owner: 'o', endsOn: '2028-01-01' }, ['ends_on_too_far']],
    [{ reason: ' ', owner: ' ', endsOn: '' }, ['reason_missing', 'owner_missing', 'ends_on_missing']],
  ] as const)('shows each exception error: %j', async (exc, errors) => {
    await mount(h(SignoffForm, { detail: D, role: 'owner', now: NOW, initial: { outcome: 'approved_with_exceptions', exceptions: { 'ins.send': { reason: 'r', owner: 'o', endsOn: '2027-01-01' }, 'ins.tools_blocked': exc }, check: true } }));
    for (const e of errors) expect(text()).toContain(EXCEPTION_ERROR[e]);
    expect(el.querySelectorAll('[aria-invalid="true"]')).toHaveLength(errors.length);
  });

  it('a reviewer signs off without the owner’s statement', async () => {
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: D, role: 'reviewer', onSignoff, now: NOW }));
    expect(text()).not.toContain(OWNER_STATEMENT);
    await click(radio('not_approved'));
    await submit();
    expect(onSignoff).toHaveBeenCalledWith({ outcome: 'not_approved', exceptions: [] });
  });

  it('still shows the engine’s refusal, with the rows it names', async () => {
    const refusal = reviewRefusal(new WhiteRoomApiError('HTTP 409', 409, 'x', 'exception_missing', 'ins.tools_blocked'), allRows(D));
    const onSignoff = vi.fn(async () => refusal);
    await mount(h(SignoffForm, { detail: REVIEW_STATES.approved, role: 'owner', onSignoff, now: NOW }));
    await click(radio('approved'));
    await submit();
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain(REVIEW_REFUSALS.exception_missing);
    expect(alert.textContent).toContain('Tagged tools are covered by a Block tools rule');
  });
});

describe('the reviews list', () => {
  it('lists each review with its state, latest sign-off and link', async () => {
    await mount(h(ReviewsList, { fleetId: 'sample-fleet', preview: { kind: 'ok', reviews: SAMPLE_REVIEWS } }));
    for (const r of SAMPLE_REVIEWS) expect(el.querySelector(`a[href="/compliance?review=${r.id}"]`), r.id).not.toBeNull();
    expect([...el.querySelectorAll('[data-state]')].map((b) => b.textContent)).toEqual(['Not signed off', 'Approved with exceptions', 'Review required', 'Not approved']);
    expect(text()).toContain('Not linked · tested as quote-assist in the Sandbox');
    expect(text()).toContain('Approved with exceptions on Dec 4, 2026');
  });

  it('names the fleet in a reviewer’s links, and lists only an agent’s reviews on its page', async () => {
    await mount(h(ReviewsList, { fleetId: 'sample-fleet', reviewFleet: 'sample-fleet', reviewer: true, preview: { kind: 'ok', reviews: SAMPLE_REVIEWS } }));
    expect(el.querySelector('a')!.getAttribute('href')).toBe(`/compliance?review=${SAMPLE_REVIEWS[0].id}&fleet=sample-fleet`);
    act(() => root!.unmount());
    await mount(h(ReviewsList, { fleetId: 'sample-fleet', agentId: 'quote-assist', compact: true, preview: { kind: 'ok', reviews: SAMPLE_REVIEWS } }));
    expect(el.querySelectorAll('li')).toHaveLength(SAMPLE_REVIEWS.filter((r) => r.agentId === 'quote-assist').length);
  });

  it('says when there are none, for the owner, a reviewer and an agent', async () => {
    for (const [p, words] of [
      [{}, 'No reviews yet. Start one from a finished industry test in the Sandbox.'],
      [{ reviewer: true }, 'No reviews yet.'],
      [{ agentId: 'a1', compact: true }, 'No reviews linked to this agent yet.'],
    ] as const) {
      await mount(h(ReviewsList, { fleetId: 'f1', preview: { kind: 'ok', reviews: [] }, ...p }));
      expect(text()).toContain(words);
      act(() => root!.unmount());
    }
  });

  it('hides for an engine without reviews or a viewer who may not read them; a failure says so, with Try again', async () => {
    api.reviewsList.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(h(ReviewsList, { fleetId: 'f1' }));
    await flush();
    expect(text()).toBe('');
    act(() => root!.unmount());
    api.reviewsList.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503)).mockResolvedValueOnce({ fleetId: 'f1', reviews: SAMPLE_REVIEWS, limit: 50 });
    await mount(h(ReviewsList, { fleetId: 'f1' }));
    await flush();
    expect(text()).toContain('Couldn’t load the reviews.');
    await click(button('Try again'));
    await flush();
    expect(el.querySelectorAll('[data-state]')).toHaveLength(SAMPLE_REVIEWS.length);
  });
});

describe('the review page’s loads', () => {
  it('loads a review, names its signers, and reads the agents to link for the owner', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES['approved-with-exceptions']);
    api.names.mockResolvedValue({ 'sample-reviewer': 'Marcus Lee' });
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    expect(api.reviewGet).toHaveBeenCalledWith('f1', 'rv_1');
    expect(api.names).toHaveBeenCalledWith('f1', ['sample-reviewer']);
    expect(text()).toContain('Approved with exceptions by Marcus Lee');
    // Linked already: the agents aren't read.
    expect(api.governanceList).not.toHaveBeenCalled();
  });

  it('says Review not found, hides on an engine without reviews, and retries a failure', async () => {
    api.reviewGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 404', 404, 'Review not found.', 'review_not_found'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    expect(text()).toContain('Review not found');
    act(() => root!.unmount());
    api.reviewGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1', reviewer: true }));
    await flush();
    expect(text()).toContain('Reviews aren’t available on this WhiteRoom server yet.');
    expect(text()).toContain('Reviewer');
    act(() => root!.unmount());
    api.reviewGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503)).mockResolvedValueOnce(REVIEW_STATES['not-signed-off']);
    api.governanceList.mockRejectedValue(new WhiteRoomApiError('HTTP 503', 503));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    expect(text()).toContain('Couldn’t load the review.');
    await click(button('Try again'));
    await flush();
    expect(text()).toContain('Couldn’t load the agents.');
  });

  it('signs off through the client and reloads; a refusal shows its rows', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES['not-signed-off']);
    api.governanceList.mockResolvedValue({ fleetId: 'f1', rules: [], history: [], agents: ['a1'] });
    api.agentNamesGet.mockResolvedValue({ a1: 'Agent one' });
    api.reviewSignoff.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 409', 409, 'x', 'rows_not_passed', 'ins.tools_blocked'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    await click(radio('not_approved'));
    await submit();
    await flush();
    expect(api.reviewSignoff).toHaveBeenCalledWith('f1', 'rv_1', { outcome: 'not_approved', exceptions: [], owner_statement: false });
    expect(el.querySelector('form [role="alert"]')!.textContent).toContain('Tagged tools are covered by a Block tools rule');
  });

  it('reads the fleet’s agents for the owner’s link, with their names', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES['not-signed-off']);
    api.governanceList.mockResolvedValue({ fleetId: 'f1', rules: [], history: [], agents: ['claims-intake', 'a2'] });
    api.agentNamesGet.mockResolvedValue({ 'claims-intake': 'Claims intake' });
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    const pick = el.querySelector<HTMLSelectElement>('select[aria-label="Agent to link"]')!;
    expect([...pick.options].map((o) => o.textContent)).toEqual(['Pick an agent', 'Claims intake (claims-intake)', 'a2']);
  });

  it('clears signer names when the review changes, and falls back to the role when they can’t be read', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES['approved-with-exceptions']);
    api.names.mockResolvedValueOnce({ 'sample-reviewer': 'Marcus Lee' }).mockRejectedValueOnce(new Error('down'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    expect(text()).toContain('Approved with exceptions by Marcus Lee');
    await act(async () => { root!.render(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_2' })); });
    await flush();
    expect(text()).not.toContain('by Marcus Lee');
    expect(text()).toContain('Approved with exceptions by A reviewer');
  });

  it('starts the owner’s statement unticked every time, even after the owner confirmed it before', async () => {
    for (const d of [REVIEW_STATES.approved, REVIEW_STATES['review-required'], REVIEW_STATES['not-signed-off']]) {
      expect(d === REVIEW_STATES['not-signed-off'] || d.rows.statements.some((r) => r.status === 'passed')).toBe(true);
      await mount(h(SignoffForm, { detail: d, role: 'owner', now: NOW }));
      expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
      act(() => root!.unmount());
    }
  });
});

describe('a pack with several owner statements', () => {
  // Invented statement rows (the repo is public): one tick confirms them all.
  const several = (d: Detail): Detail => {
    const base = d.rows.statements[0];
    return { ...d, rows: { ...d.rows, statements: [base, { ...base, id: 'x.second', label: 'Sample statement two' }, { ...base, id: 'x.third', label: 'Sample statement three' }] } };
  };

  it('one statement: the box reads as today, with no list', async () => {
    const D = REVIEW_STATES['not-signed-off'];
    expect(D.rows.statements).toHaveLength(1);
    await mount(h(SignoffForm, { detail: D, role: 'owner', now: NOW }));
    expect(el.querySelector('label')!.textContent).toBe(OWNER_STATEMENT);
    expect(el.querySelector('[data-statements]')).toBeNull();
    expect(text()).not.toContain(OWNER_STATEMENTS);
  });

  it('several: one tick, the statements listed under it, and only owner_statement sent', async () => {
    const D = several(REVIEW_STATES['not-signed-off']);
    const onSignoff = vi.fn(async () => null);
    await mount(h(SignoffForm, { detail: D, role: 'owner', onSignoff, now: NOW }));
    expect(text()).toContain(OWNER_STATEMENTS);
    expect(text()).not.toContain(OWNER_STATEMENT);
    const list = el.querySelector('[data-statements]')!;
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([D.rows.statements[0].label, 'Sample statement two', 'Sample statement three']);
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].getAttribute('aria-describedby')).toBe(list.id);
    await click(radio('not_approved'));
    await click(boxes[0]);
    await submit();
    expect(onSignoff).toHaveBeenCalledWith({ outcome: 'not_approved', exceptions: [], owner_statement: true });
  });

  it('several: a reviewer sees no box and no list', async () => {
    await mount(h(SignoffForm, { detail: several(REVIEW_STATES['not-signed-off']), role: 'reviewer', now: NOW }));
    expect(el.querySelector('input[type="checkbox"]')).toBeNull();
    expect(el.querySelector('[data-statements]')).toBeNull();
  });

  it('the history says the owner confirmed the statements; with one, as today', async () => {
    await mount(body(several(REVIEW_STATES.approved)));
    expect(text()).toContain(OWNER_CONFIRMED_ALL);
    expect(text()).not.toContain('The owner confirmed calls cannot go around WhiteRoom.');
    act(() => root!.unmount());
    await mount(body(REVIEW_STATES.approved));
    expect(text()).toContain('The owner confirmed calls cannot go around WhiteRoom.');
    expect(text()).not.toContain(OWNER_CONFIRMED_ALL);
  });

  it('the history line: today’s sentence only for one statement at the same version', () => {
    const d = REVIEW_STATES.approved;
    const same = { packVersion: d.review.packVersion };
    const count = (n: number): Detail => ({ ...d, rows: { ...d.rows, statements: Array.from({ length: n }, (_, i) => ({ ...d.rows.statements[0], id: `x.${i}`, label: `Sample statement ${i}` })) } });
    expect(ownerConfirmedText(count(1), same)).toBe(OWNER_CONFIRMED);
    expect(ownerConfirmedText(count(0), same)).toBe(OWNER_CONFIRMED_ALL);
    expect(ownerConfirmedText(count(9), same)).toBe(OWNER_CONFIRMED_ALL);
    expect(ownerConfirmedText(count(1), { packVersion: d.review.packVersion - 1 })).toBe(OWNER_CONFIRMED_ALL);
  });

  it('only owner_statement rows count; none falls back to today’s box and the neutral history line', () => {
    const d = REVIEW_STATES['not-signed-off'];
    const base = d.rows.statements[0];
    const mixed: Detail = { ...d, rows: { ...d.rows, statements: [base, { ...base, id: 'x.other', label: 'Sample setting row', evidence: 'configuration' }] } };
    expect(statementRows(mixed).map((r) => r.id)).toEqual([base.id]);
    expect(ownerStatementText(mixed)).toEqual({ text: OWNER_STATEMENT, list: [] });
    const empty: Detail = { ...d, rows: { ...d.rows, statements: [] } };
    expect(statementRows(empty)).toEqual([]);
    expect(ownerStatementText(empty)).toEqual({ text: OWNER_STATEMENT, list: [] });
    expect(ownerConfirmedText(empty, { packVersion: d.review.packVersion })).toBe(OWNER_CONFIRMED_ALL);
  });

  it('the downloaded report says the same', async () => {
    const { reviewReportHtml } = await import('@/lib/review-report');
    expect(reviewReportHtml(several(REVIEW_STATES.approved), {}, NOW)).toContain(OWNER_CONFIRMED_ALL);
    expect(reviewReportHtml(REVIEW_STATES.approved, {}, NOW)).toContain('The owner confirmed calls cannot go around WhiteRoom.');
  });
});

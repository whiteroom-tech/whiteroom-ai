// @vitest-environment happy-dom
// The business case's client behaviour (Agent ROI MVP §4, §5): the import's fragment hand-off
// (off the address at once, into this tab's sessionStorage, to sign-in only when the link is
// good) and the editor's guard against leaving with unsaved changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/business-case' }));

const { ImportView, SIGN_IN_FOR_IMPORT } = await import('@/components/business-case/ImportView');
const { PlanEditor, LEAVE_WARNING } = await import('@/components/business-case/PlanEditor');
const { PlanList } = await import('@/components/business-case/PlanList');
const { toFragment, PENDING_ESTIMATE_KEY } = await import('@/lib/roi/fragment');
const { summarize } = await import('@/lib/roi/results');

const ESTIMATE = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: ReturnType<typeof h>) {
  el = document.createElement('div');
  document.body.appendChild(el);
  await act(async () => { root = createRoot(el); root.render(node); });
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('import: the fragment hand-off', () => {
  let assign: ReturnType<typeof vi.fn>;
  let replaceState: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, hash: '', pathname: '/business-case/import', search: '', assign } as unknown as Location);
    replaceState = vi.spyOn(window.history, 'replaceState');
  });
  const at = (hash: string) => vi.spyOn(window, 'location', 'get').mockReturnValue({ hash, pathname: '/business-case/import', search: '', assign } as unknown as Location);

  it('a good link: into sessionStorage, off the address, then to sign-in', async () => {
    at(`#e=${toFragment(ESTIMATE)}`);
    await mount(h(ImportView, { signedIn: false }));
    expect(JSON.parse(window.sessionStorage.getItem(PENDING_ESTIMATE_KEY) ?? 'null')).toEqual(ESTIMATE);
    expect(replaceState.mock.calls[0]?.slice(1)).toEqual(['', '/business-case/import']);
    expect(assign).toHaveBeenCalledWith(SIGN_IN_FOR_IMPORT);
  });

  it('storage refused: no redirect that would lose the numbers; they stay on the page to download', async () => {
    at(`#e=${toFragment(ESTIMATE)}`);
    const full = { getItem: () => null, removeItem: () => {}, clear: () => {}, setItem: () => { throw new Error('QuotaExceededError'); } };
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(full as unknown as Storage);
    await mount(h(ImportView, { signedIn: false }));
    expect(replaceState).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/Download/)]));
  });

  it('a bad link: off the address, nothing stored, no redirect, says so', async () => {
    at('#e=not-an-estimate');
    await mount(h(ImportView, { signedIn: false }));
    expect(replaceState).toHaveBeenCalled();
    expect(window.sessionStorage.getItem(PENDING_ESTIMATE_KEY)).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(el.textContent).toContain('could not be read');
    expect(el.textContent).not.toContain('existing WhiteRoom accounts');
  });

  it('signed in, storage blocked: the numbers from the link still show with Save privately', async () => {
    at(`#e=${toFragment(ESTIMATE)}`);
    const blocked = () => { throw new Error('SecurityError'); };
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue({ getItem: blocked, setItem: blocked, removeItem: blocked, clear: () => {} } as unknown as Storage);
    await mount(h(ImportView, { signedIn: true }));
    expect(replaceState).toHaveBeenCalled();
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['Save privately', 'Discard']));
    expect(el.textContent).toContain('3,000');
    expect(el.textContent).not.toContain('stay in the browser tab');
  });

  it('signed in with numbers in this tab: shows them with Save privately and Discard; Discard clears them', async () => {
    window.sessionStorage.setItem(PENDING_ESTIMATE_KEY, JSON.stringify(ESTIMATE));
    await mount(h(ImportView, { signedIn: true }));
    const buttons = [...el.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(expect.arrayContaining(['Save privately', 'Discard']));
    expect(replaceState).not.toHaveBeenCalled();
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Discard')!.click(); });
    expect(window.sessionStorage.getItem(PENDING_ESTIMATE_KEY)).toBeNull();
  });
});

describe('editor: leaving with unsaved changes', () => {
  async function dirtyEditor() {
    await mount(h(PlanEditor, { plan: null, preview: true }));
    const title = el.querySelector('#bc-title') as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { set.call(title, 'Claims intake pilot'); title.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  const link = () => { const a = document.createElement('a'); a.href = '/home'; a.textContent = 'Overview'; document.body.appendChild(a); return a; };

  it('asks before an in-app link, and stays when the answer is no', async () => {
    await dirtyEditor();
    const confirm = vi.fn(() => false); window.confirm = confirm;
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link().dispatchEvent(click);
    expect(confirm).toHaveBeenCalledWith(LEAVE_WARNING);
    expect(click.defaultPrevented).toBe(true);
  });

  it('lets the link through when the answer is yes, and holds the page on reload or close', async () => {
    await dirtyEditor();
    window.confirm = vi.fn(() => true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link().dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it('asks nothing when there is nothing unsaved', async () => {
    await mount(h(PlanEditor, { plan: null, preview: true }));
    const confirm = vi.fn(() => true); window.confirm = confirm;
    link().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('breadcrumb: the business case pages sit under Performance and Cost', () => {
  const crumbs = () => {
    const h1 = el.querySelector('h1, p');
    return { text: (el.querySelector('h1 > span, p > span')?.textContent ?? '').replace(/\s+/g, ' ').trim(), links: [...(h1?.parentElement ?? el).querySelectorAll('a.wr-crumb')].map((a) => [a.textContent, a.getAttribute('href')]) };
  };
  const SAVED = { id: '00000000-0000-4000-8000-000000000001', title: 'Claims intake pilot', workflow: 'claims', revision: 1, createdAt: '2026-12-15T15:00:00.000Z', updatedAt: '2026-12-15T15:00:00.000Z', scenarios: [{ key: 'expected' as const, estimate: { ...ESTIMATE }, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null, notes: '' }] };

  it('list: Performance and Cost / Business cases', async () => {
    await mount(h(PlanList, { plans: [], preview: true }));
    expect(crumbs()).toEqual({ text: 'Performance and Cost/Business cases', links: [['Performance and Cost', '/performance']] });
  });
  it('a plan: … / Business cases / its title; new: … / New business case', async () => {
    await mount(h(PlanEditor, { plan: SAVED, preview: true }));
    expect(crumbs()).toEqual({ text: 'Performance and Cost/Business cases/Claims intake pilot', links: [['Performance and Cost', '/performance'], ['Business cases', '/business-case']] });
    await act(async () => root?.unmount());
    await mount(h(PlanEditor, { plan: null, preview: true }));
    expect(crumbs().text).toBe('Performance and Cost/Business cases/New business case');
  });
  it('import: the trail above its heading when signed in; none signed out', async () => {
    await mount(h(ImportView, { signedIn: true, preview: { kind: 'nothing' } }));
    expect(crumbs()).toEqual({ text: 'Performance and Cost/Business cases/Save your business case', links: [['Performance and Cost', '/performance'], ['Business cases', '/business-case']] });
    expect(el.querySelector('h1')!.textContent).toBe('Save your business case');
    await act(async () => root?.unmount());
    await mount(h(ImportView, { signedIn: false, preview: { kind: 'nothing' } }));
    expect(el.querySelectorAll('a.wr-crumb')).toHaveLength(0);
  });
});

describe('saved dates are UTC days, so the server and the browser agree', () => {
  const tz = process.env.TZ;
  afterEach(() => { process.env.TZ = tz; });
  // 8 pm in New York on Dec 15 is Dec 16 in UTC: the server (UTC) and a US browser must say the same day.
  const AT = '2026-12-16T01:00:00.000Z';
  const scenarios = [{ key: 'expected' as const, estimate: { ...ESTIMATE }, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null, notes: '' }];
  const PLAN = { id: '00000000-0000-4000-8000-000000000001', title: 'Claims intake pilot', workflow: 'claims', revision: 1, createdAt: AT, updatedAt: AT, scenarios };

  it('the list and the editor show Dec 16 in a US time zone', async () => {
    process.env.TZ = 'America/New_York';
    expect(new Date(AT).toLocaleDateString('en-US', { day: 'numeric' })).toBe('15'); // the zone took effect
    await mount(h(PlanList, { plans: [{ ...PLAN, summary: summarize(PLAN) }], preview: true }));
    expect(el.textContent).toContain('saved Dec 16, 2026');
    await act(async () => root?.unmount());
    await mount(h(PlanEditor, { plan: PLAN, preview: true }));
    expect(el.textContent).toContain('saved Dec 16, 2026');
  });
});

describe('editor: remove-scenario wording and the notes error', () => {
  const scen = (key: 'expected' | 'conservative' | 'upside') => ({ key, estimate: { ...ESTIMATE }, monthlyLaborReductionCents: null, acceptanceBeforeBps: null, acceptanceAfterBps: null, notes: '' });
  const plan = (keys: Array<'expected' | 'conservative' | 'upside'>) => ({ id: '00000000-0000-4000-8000-000000000001', title: 'Claims intake pilot', workflow: 'claims', revision: 1, createdAt: '2026-12-15T15:00:00.000Z', updatedAt: '2026-12-15T15:00:00.000Z', scenarios: keys.map(scen) });
  const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const page = () => document.body.textContent ?? '';

  it('two scenarios: "Expected stays."; three: Expected and the other one stay', async () => {
    await mount(h(PlanEditor, { plan: plan(['expected', 'conservative']), preview: true }));
    await act(async () => { button('Remove conservative').click(); });
    expect(page()).toContain('Its numbers go when you save. Expected stays.');
    expect(page()).not.toContain('the other scenario');
    await act(async () => root?.unmount());
    document.body.innerHTML = '';
    await mount(h(PlanEditor, { plan: plan(['expected', 'conservative', 'upside']), preview: true }));
    await act(async () => { button('Remove upside').click(); });
    expect(page()).toContain('Its numbers go when you save. Expected and the other scenario stay.');
  });

  it('a pasted control character in notes: Save is refused and the error shows under Notes', async () => {
    await mount(h(PlanEditor, { plan: plan(['expected']), preview: true }));
    const notes = el.querySelector('#bc-expected-notes') as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { set.call(notes, 'pasted\u0007text'); notes.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { button('Save').click(); });
    expect(page()).toContain('Some inputs need fixing before you can save.');
    const err = document.getElementById('bc-expected-notes-err');
    expect(err?.textContent).toMatch(/hidden character/);
    expect(notes.getAttribute('aria-invalid')).toBe('true');
    expect(notes.getAttribute('aria-describedby')).toBe('bc-expected-notes-err');
  });
});

// @vitest-environment happy-dom
// The Actuals section in the browser (Agent ROI MVP spec Rev 2.0 §6): Record a month reads no
// cost while closed; inputs are parsed as typed; other running costs are required (no default);
// another month resets the form; a save's notice survives the refresh that follows; re-linking.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: router.refresh }), usePathname: () => '/business-case' }));
const api = vi.hoisted(() => ({ monthCost: vi.fn(), saveMonth: vi.fn(), fleetAgents: vi.fn(), linkFleet: vi.fn() }));
vi.mock('@/lib/roi/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/roi/client')>()),
  monthCostApi: api.monthCost, saveMonthApi: api.saveMonth, fleetAgentsApi: api.fleetAgents, linkFleetApi: api.linkFleet,
}));

const { Actuals } = await import('@/components/business-case/Actuals');

const ID = '00000000-0000-4000-8000-000000000001';
const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const EXPECTED = { key: 'expected', estimate: { ...EST }, monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9400, acceptanceAfterBps: 9400, notes: '' } as const;
const LINK = { fleetId: 'fleet-a', fleetLabel: 'Claims fleet', agentIds: ['claims-intake'], forecast: EXPECTED, linkedAt: '2026-11-02T00:00:00.000Z' };
const OCT = { month: '2026-10', agentCostMicros: '50000000', costPartial: null, cases: 2000, accepted: null, humanSeconds: 900_000, otherCostCents: 100_000, spendReductionCents: null };
const view = (o: object = {}) => ({ link: LINK, access: 'ok', months: [OCT], fleets: [{ id: 'fleet-a', label: 'Claims fleet' }], recordable: ['2026-11', '2026-10'], ...o }) as never;

let root: Root | null = null;
let el: HTMLElement;
async function mount(v: unknown) {
  el = document.createElement('div');
  document.body.appendChild(el);
  await act(async () => { root = createRoot(el); root.render(h(Actuals, { planId: ID, view: v as never })); });
}
const rerender = (v: unknown) => act(async () => { root!.render(h(Actuals, { planId: ID, view: v as never })); });
const $ = <T extends Element>(sel: string) => el.querySelector(sel) as T;
const input = (k: string) => $<HTMLInputElement>(`#bc-m-${k}`);
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label)!;
async function type(target: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function choose(target: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const click = (b: HTMLElement) => act(async () => { b.click(); });
const openRecord = () => click($<HTMLButtonElement>('#bc-record-button'));

beforeEach(() => {
  router.refresh.mockReset();
  api.monthCost.mockReset().mockImplementation(async (_id: string, month: string) => ({ ok: true, value: { month, agentCostMicros: '61200000', costPartial: null } }));
  api.saveMonth.mockReset().mockResolvedValue({ ok: true, value: {} });
  api.fleetAgents.mockReset().mockResolvedValue({ ok: true, value: { agents: ['claims-intake', 'claims-review'] } });
  api.linkFleet.mockReset().mockResolvedValue({ ok: true, value: {} });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('Record a month', () => {
  it('reads no cost while closed; opened, reads the newest month once', async () => {
    await mount(view());
    expect(api.monthCost).not.toHaveBeenCalled();
    expect(input('cases')).toBeNull();
    await openRecord();
    expect(api.monthCost.mock.calls).toEqual([[ID, '2026-11']]);
    expect(el.textContent).toContain('$61.20');
  });

  it('other running costs are optional: blank saves as $0; the hint gives the plan’s monthly cost', async () => {
    await mount(view());
    await openRecord();
    expect(input('other').value).toBe('');
    expect(el.textContent).toContain('Other running costs ($)');
    expect($('#bc-m-other-src').textContent).toBe('You entered · optional; blank counts as $0 · plan: $4,500 a month, model cost included');
    await type(input('cases'), '3000');
    await type(input('hours'), '300');
    await click(button('Save month'));
    expect(api.saveMonth).toHaveBeenCalledWith(ID, '2026-11', { cases: 3000, accepted: null, humanSeconds: 1_080_000, otherCostCents: 0, spendReductionCents: null });
  });

  it('parses the inputs as typed: separators, decimals, a negative reduction, blanks as unknown', async () => {
    await mount(view());
    await openRecord();
    await type(input('cases'), '3,000');
    await type(input('accepted'), '2,820');
    await type(input('hours'), '410.5');
    await type(input('other'), '4,438.80');
    await type(input('reduction'), '-7,000');
    await click(button('Save month'));
    expect(api.saveMonth).toHaveBeenCalledWith(ID, '2026-11', {
      cases: 3000, accepted: 2820, humanSeconds: 1_477_800, otherCostCents: 443_880, spendReductionCents: -700_000,
    });
    await type(input('accepted'), '');
    await type(input('reduction'), '');
    await click(button('Save month'));
    expect(api.saveMonth.mock.calls[1][2]).toMatchObject({ accepted: null, spendReductionCents: null });
    // More accepted than handled: refused before anything is sent.
    await type(input('accepted'), '3001');
    await click(button('Save month'));
    expect(api.saveMonth).toHaveBeenCalledTimes(2);
  });

  it('another month resets the inputs and notice to that month’s, and reads its cost', async () => {
    await mount(view());
    await openRecord();
    await type(input('cases'), '123');
    await choose($<HTMLSelectElement>('#bc-month'), '2026-10');
    expect(input('cases').value).toBe('2,000');
    expect(input('other').value).toBe('1,000');
    expect(input('accepted').value).toBe('');
    expect(api.monthCost.mock.calls.map((c) => c[1])).toEqual(['2026-11', '2026-10']);
    await choose($<HTMLSelectElement>('#bc-month'), '2026-11');
    expect(input('cases').value).toBe('');
  });

  it('a save refreshes the page; the notice and inputs survive the refreshed months', async () => {
    await mount(view());
    await openRecord();
    await type(input('cases'), '3000');
    await type(input('hours'), '300');
    await type(input('other'), '4438.80');
    await click(button('Save month'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Nov 2026 saved.');
    // The refresh brings a new months array (new identity) with the saved month in it.
    const NOV = { ...OCT, month: '2026-11', cases: 3000, humanSeconds: 1_080_000, otherCostCents: 443_880 };
    await rerender(view({ months: [NOV, OCT] }));
    expect(el.textContent).toContain('Nov 2026 saved.');
    expect(input('cases').value).toBe('3000');
    expect(api.monthCost).toHaveBeenCalledTimes(1);
  });

  it('the server’s limits are checked here, in plain words, before anything is sent', async () => {
    await mount(view());
    await openRecord();
    await type(input('cases'), '10,000,001');
    await type(input('hours'), '300');
    await type(input('other'), '0');
    await click(button('Save month'));
    expect(api.saveMonth).not.toHaveBeenCalled();
    expect($('[role="alert"]').textContent).toBe('Enter a whole number of cases, up to 10,000,000.');
    await type(input('cases'), '3000');
    await type(input('hours'), '240,000,001');
    await click(button('Save month'));
    expect($('[role="alert"]').textContent).toBe('Enter hours, like 410 or 410.5, up to 240,000,000.');
    await type(input('hours'), '300');
    await type(input('other'), '100,000,000.01');
    await click(button('Save month'));
    expect($('[role="alert"]').textContent).toMatch(/up to \$100,000,000/);
    await type(input('other'), '0');
    await type(input('reduction'), '-100,000,001');
    await click(button('Save month'));
    expect($('[role="alert"]').textContent).toMatch(/up to \$100,000,000 either way/);
    expect(api.saveMonth).not.toHaveBeenCalled();
  });

  it('a server refusal of a field names it in words, never its path', async () => {
    api.saveMonth.mockResolvedValue({ ok: false, status: 422, code: 'invalid', field: 'humanSeconds' });
    await mount(view());
    await openRecord();
    await type(input('cases'), '3000');
    await type(input('hours'), '300');
    await type(input('other'), '0');
    await click(button('Save month'));
    expect($('[role="alert"]').textContent).toBe('Check human hours and try again.');
  });

  it('a month’s cost that can’t be read says so as a read, not a save', async () => {
    api.monthCost.mockResolvedValue({ ok: false, status: 500, code: 'error', field: null });
    await mount(view());
    await openRecord();
    expect(el.textContent).toContain('Couldn’t read this from WhiteRoom. Try again.');
    expect(el.textContent).not.toContain('Could not save');
  });

  it('a refused save says why and keeps the inputs', async () => {
    api.saveMonth.mockResolvedValue({ ok: false, status: 409, code: 'not_linked', field: null });
    await mount(view());
    await openRecord();
    await type(input('cases'), '3000');
    await type(input('hours'), '300');
    await type(input('other'), '0');
    await click(button('Save month'));
    expect($('[role="alert"]').textContent).not.toBe('');
    expect(router.refresh).not.toHaveBeenCalled();
    expect(input('cases').value).toBe('3000');
  });
});

describe('re-linking', () => {
  it('Change fleet or agents: the fleet’s agents, chosen ones sent, then the page refreshes', async () => {
    await mount(view());
    await click($<HTMLButtonElement>('#bc-track-button'));
    await click(button('Change fleet or agents'));
    expect(api.fleetAgents).toHaveBeenCalledWith(ID, 'fleet-a');
    // The agent picker Controls uses: the linked agent as a chip, the fleet's other agent in the add menu.
    expect(button('×')?.getAttribute('aria-label')).toBe('Remove claims-intake');
    const add = $<HTMLSelectElement>('select[aria-label="Add an agent"]');
    expect([...add.options].map((o) => o.value)).toEqual(['', 'claims-review']);
    await choose(add, 'claims-review');
    await click(button('Track actuals'));
    expect(api.linkFleet).toHaveBeenCalledWith(ID, 'fleet-a', ['claims-intake', 'claims-review']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(button('Change fleet or agents')).toBeDefined();
    // Linked: the row closes, its line naming the fleet, and the keyboard stays on that row.
    expect($('#bc-track-button').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe($('#bc-track-button'));
  });

  it('fleets unavailable: Change shows the error with Cancel, requests no agents, and Cancel goes back', async () => {
    await mount(view({ fleets: null }));
    await click($<HTMLButtonElement>('#bc-track-button'));
    await click(button('Change fleet or agents'));
    expect(el.textContent).toContain('Couldn’t load your fleets. Try again.');
    expect(api.fleetAgents).not.toHaveBeenCalled();
    await click(button('Try again'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await click(button('Cancel'));
    expect(el.textContent).toContain('Agents: claims-intake');
    expect(el.textContent).not.toContain('Couldn’t load your fleets');
  });

  it('Cancel goes back without sending anything', async () => {
    await mount(view());
    await click($<HTMLButtonElement>('#bc-track-button'));
    await click(button('Change fleet or agents'));
    await click(button('Cancel'));
    expect(api.linkFleet).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Agents: claims-intake');
  });
});

describe('arriving from Performance (#actuals)', () => {
  afterEach(() => { window.history.replaceState(null, '', '/business-case'); });
  const expanded = (id: string) => $(`#${id}`).getAttribute('aria-expanded');

  it('with months recorded, By month opens; the other rows stay closed', async () => {
    window.history.replaceState(null, '', `/business-case/${ID}#actuals`);
    await mount(view());
    expect(expanded('bc-report-button')).toBe('true');
    expect(expanded('bc-track-button')).toBe('false');
    expect(expanded('bc-record-button')).toBe('false');
  });
  it('without the hash, or with nothing recorded, every row starts closed', async () => {
    await mount(view());
    expect(expanded('bc-report-button')).toBe('false');
    await act(async () => root?.unmount());
    window.history.replaceState(null, '', `/business-case/${ID}#actuals`);
    await mount(view({ months: [] }));
    expect(expanded('bc-report-button')).toBe('false');
  });
  it('only on arrival: a first month saved later (hash still there) doesn’t open it', async () => {
    window.history.replaceState(null, '', `/business-case/${ID}#actuals`);
    await mount(view({ months: [] }));
    expect(expanded('bc-report-button')).toBe('false');
    await rerender(view());
    expect(expanded('bc-report-button')).toBe('false');
  });
});

describe('the rows that open when due, and the first paint', () => {
  it('the server’s markup and the first client render agree (all closed, no clock read), then Record a month opens', async () => {
    const { renderToString } = await import('react-dom/server');
    const { hydrateRoot } = await import('react-dom/client');
    // Day 5 of the month, last month not recorded: Record a month is due.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
    const v = view({ recordable: ['2026-11', '2026-10'] });
    const html = renderToString(h(Actuals, { planId: ID, view: v }));
    expect(html).toMatch(/<button[^>]*id="bc-record-button"[^>]*aria-expanded="false"/);
    el = document.createElement('div');
    el.innerHTML = html;
    document.body.appendChild(el);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { root = hydrateRoot(el, h(Actuals, { planId: ID, view: v })); });
    // No hydration mismatch; once mounted, the due row opens.
    expect(errors.mock.calls.filter((c) => /hydrat/i.test(String(c[0])))).toEqual([]);
    expect($('#bc-record-button').getAttribute('aria-expanded')).toBe('true');
    errors.mockRestore();
    vi.useRealTimers();
  });
});

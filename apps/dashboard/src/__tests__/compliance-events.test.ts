// @vitest-environment happy-dom
// Compliance events on Audit › Audit trail (Rev 8, section 6): the owner's
// list of sign-offs, changes found since a sign-off and register entries,
// newest first, paged with Show more. A reviewer or anyone else who isn't the
// owner sees nothing and no read is made. A Free fleet gets the plan line; an
// older engine says it needs a newer server; the rest of Audit trail is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ fleetId: 'f1' as string | null, status: 'authenticated', resetSession: vi.fn() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('view=trail') }));
const api = vi.hoisted(() => ({ events: vi.fn(), packs: vi.fn(), names: vi.fn(), signers: vi.fn(), integrity: vi.fn() }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: api.signers }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  complianceEvents: api.events, packsGet: api.packs, agentNamesGet: api.names, auditIntegrity: api.integrity,
}));

const real = await vi.importActual<typeof import('@/lib/whiteroom/client')>('@/lib/whiteroom/client');
const { readComplianceEvents, ControlDeniedError, WhiteRoomApiError } = real;
const { AuditTrailView } = await import('@/components/audit/AuditTrailView');
const { ComplianceEventsView } = await import('@/components/audit/ComplianceEvents');
const { forgetPacks } = await import('@/hooks/usePacks');
const { eventText, EVENTS_LEGACY, EVENTS_OLD_ENGINE, EVENTS_START, EVENTS_ERROR, EVENTS_EMPTY } = await import('@/lib/compliance-events');
const { INDUSTRY_PLAN_LINE, PLAN_REQUIRED } = await import('@/lib/industry-plan-words');
const { DASHBOARD_ONLY_ACTIONS, REVIEWER_ACTIONS } = await import('@/lib/owner-actions');
type Ev = import('@/lib/whiteroom/types').ComplianceEvent;

const SIGNED: Ev = { type: 'agent_signed_off', at: '2026-12-05T15:10:00.000Z', seq: 30, agentId: 'a1', reviewId: 'rv_1', outcome: 'approved', packId: 'insurance', packVersion: 2, by: 'user:u1', role: 'owner' };
const CHANGED: Ev = { type: 'review_change_found', at: '2026-12-05T14:00:00.000Z', seq: 20, agentId: 'a2', reviewId: 'rv_2', signoffId: 'so_1', reasons: ['model_changed', 'tools_changed'] };
const REGISTER: Ev = { type: 'agent_register_changed', at: '2026-12-04T09:00:00.000Z', seq: 10, agentId: 'a1', registerHash: 'h1', by: 'u1' };
const page = (events: Ev[], nextCursor: { at: string; seq: number } | null = null, legacy = false) => ({ fleetId: 'f1', events, nextCursor, legacy });
const INFO = { fleetId: 'f1', mode: 'sequenced', headSeq: 2045, verifiedThroughSeq: 939, verifiedAt: null, prunedBeforeTracking: false, legacyEvents: 0, gaps: { count: 0, recent: [] }, anchoring: { enabled: false } };

let root: Root | null = null;
let el: HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
async function mount(node: ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
  await flush();
}
const text = () => el.textContent ?? '';
const list = () => el.querySelector('[data-compliance-events]');
const rows = () => [...el.querySelectorAll('[aria-label="Compliance events"] [role="row"]')].filter((r) => !r.className.includes('row--head') && !r.className.includes('empty'));
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = async (label: string) => { await act(async () => { button(label)!.click(); }); await flush(); };

beforeEach(() => {
  forgetPacks();
  auth.fleetId = 'f1'; auth.resetSession.mockReset();
  api.packs.mockReset().mockResolvedValue({ available: [{ id: 'insurance', version: 2, name: 'Insurance' }], on: [], tags: [] });
  api.names.mockReset().mockResolvedValue({ a1: 'Claims bot' });
  api.signers.mockReset().mockResolvedValue({ u1: 'You' });
  api.integrity.mockReset().mockResolvedValue(INFO);
  api.events.mockReset().mockResolvedValue(page([SIGNED, CHANGED, REGISTER]));
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

describe('readComplianceEvents', () => {
  it('reads a good page, keeping only the contract’s fields', () => {
    const r = readComplianceEvents({ ...page([{ ...SIGNED, extra: 'x' } as Ev, CHANGED, REGISTER], { at: '2026-12-04T09:00:00.000Z', seq: 10 }), other: 1 });
    expect(r).toEqual(page([SIGNED, CHANGED, REGISTER], { at: '2026-12-04T09:00:00.000Z', seq: 10 }));
    expect(readComplianceEvents(page([], null, true))).toEqual(page([], null, true));
  });

  it('drops an event of a type it doesn’t list', () => {
    expect(readComplianceEvents(page([{ type: 'rule_changed', at: 'x' } as unknown as Ev, SIGNED]))!.events).toEqual([SIGNED]);
  });

  it('reads a bad shape as a failed read, never a partial list', () => {
    const bad: unknown[] = [
      null, [], 'x', { events: [], nextCursor: null, legacy: false },
      { ...page([]), events: null }, { ...page([]), legacy: 'no' }, { ...page([]), nextCursor: undefined },
      page([], { at: 'not a time', seq: 1 }), page([], { at: SIGNED.at, seq: 1.5 }),
      page([{ ...SIGNED, seq: '30' } as unknown as Ev]), page([{ ...SIGNED, at: 5 } as unknown as Ev]),
      page([{ ...CHANGED, reasons: 'model_changed' } as unknown as Ev]), page([{ ...SIGNED, packVersion: '2' } as unknown as Ev]),
      page([null as unknown as Ev]), page([{ at: SIGNED.at, seq: 1 } as unknown as Ev]),
    ];
    for (const b of bad) expect(readComplianceEvents(b), JSON.stringify(b)).toBeNull();
  });
});

describe('each row in plain words', () => {
  it('says what happened', () => {
    expect(eventText(SIGNED, { u1: 'Dana' })).toBe('Signed off: Approved, by Dana');
    expect(eventText({ ...SIGNED, by: 'user:u9', role: 'reviewer' })).toBe('Signed off: Approved, by A reviewer');
    expect(eventText(CHANGED)).toBe('Changed since sign-off: It used a model it didn’t use at sign-off. The tools it’s offered changed.');
    expect(eventText({ ...CHANGED, reasons: [] })).toBe('Changed since sign-off');
    expect(eventText(REGISTER)).toBe('Register entry recorded');
  });
});

describe('Compliance events on Audit trail', () => {
  it('shows the owner the list, newest first, by agent name, with review links, under the trail’s existing parts', async () => {
    await mount(h(AuditTrailView));
    // Audit trail's check, report and signed download are all still there.
    expect(button('Run check now')).toBeTruthy();
    expect(button('Download check report')).toBeTruthy();
    expect(button('Download signed export')).toBeTruthy();
    expect(api.events).toHaveBeenCalledTimes(1);
    expect(api.events).toHaveBeenCalledWith('f1');
    const r = rows();
    expect(r.map((x) => x.textContent)).toEqual([
      expect.stringContaining('Signed off: Approved, by You'),
      expect.stringContaining('Changed since sign-off: It used a model'),
      expect.stringContaining('Register entry recorded'),
    ]);
    expect(r[0].textContent).toContain('Claims bot');
    expect(r[1].textContent).toContain('a2');
    expect(r[0].querySelector('a')?.getAttribute('href')).toBe('/compliance?review=rv_1');
    expect(r[2].querySelector('a')).toBeNull();
    expect(text()).toContain('This is history. Current status is on Compliance checks.');
    expect(text()).toContain(EVENTS_START);
    expect(text()).not.toContain(EVENTS_LEGACY);
    expect(text()).not.toContain('Industry checks');
    expect(button('Show more')).toBeUndefined();
  });

  it('a reviewer or anyone else who isn’t the owner sees nothing, and no read is made', async () => {
    api.packs.mockRejectedValue(new ControlDeniedError('Only this fleet’s owner can see this.'));
    await mount(h(AuditTrailView));
    expect(list()).toBeNull();
    expect(text()).not.toContain('Compliance events');
    expect(api.events).not.toHaveBeenCalled();
    // The rest of Audit trail still works.
    expect(button('Run check now')).toBeTruthy();
  });

  it('makes no read until the owner check is in', async () => {
    api.packs.mockReturnValue(new Promise(() => {}));
    await mount(h(AuditTrailView));
    expect(list()).toBeNull();
    expect(api.events).not.toHaveBeenCalled();
  });

  it('the action is the owner’s: dashboard-only, never a reviewer’s', () => {
    expect(DASHBOARD_ONLY_ACTIONS.has('compliance_events')).toBe(true);
    expect(REVIEWER_ACTIONS.has('compliance_events')).toBe(false);
  });

  it('a Free fleet gets the plan line', async () => {
    api.events.mockRejectedValue(new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE, PLAN_REQUIRED));
    await mount(h(AuditTrailView));
    expect(el.querySelector('[data-plan-line]')?.textContent).toContain(INDUSTRY_PLAN_LINE);
    expect(rows()).toHaveLength(0);
    expect(auth.resetSession).not.toHaveBeenCalled();
    expect(button('Run check now')).toBeTruthy();
  });

  it('an older engine says it needs a newer server, and the rest of Audit trail works', async () => {
    api.events.mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(h(AuditTrailView));
    expect(text()).toContain(EVENTS_OLD_ENGINE);
    expect(button('Run check now')).toBeTruthy();
  });

  it('pages with Show more, appending without repeats, then says it reached the start', async () => {
    const c1 = { at: CHANGED.at, seq: CHANGED.seq };
    api.events.mockReset()
      .mockResolvedValueOnce(page([SIGNED, CHANGED], c1))
      // The next page repeats a row: it shows once.
      .mockResolvedValueOnce(page([CHANGED, REGISTER], null));
    await mount(h(AuditTrailView));
    expect(rows()).toHaveLength(2);
    expect(text()).not.toContain(EVENTS_START);
    await click('Show more');
    expect(api.events).toHaveBeenLastCalledWith('f1', c1);
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining('Signed off'), expect.stringContaining('Changed since'), expect.stringContaining('Register entry'),
    ]);
    expect(button('Show more')).toBeUndefined();
    expect(text()).toContain(EVENTS_START);
  });

  it('a failed Show more keeps the rows and offers Try again for the same page', async () => {
    const c1 = { at: CHANGED.at, seq: CHANGED.seq };
    api.events.mockReset().mockResolvedValueOnce(page([SIGNED, CHANGED], c1)).mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(page([REGISTER], null));
    await mount(h(AuditTrailView));
    await click('Show more');
    expect(rows()).toHaveLength(2);
    expect(text()).toContain(EVENTS_ERROR);
    await click('Try again');
    expect(api.events).toHaveBeenLastCalledWith('f1', c1);
    expect(rows()).toHaveLength(3);
  });

  it('says so when some events were archived', async () => {
    api.events.mockResolvedValue(page([SIGNED], null, true));
    await mount(h(AuditTrailView));
    expect(text()).toContain(EVENTS_LEGACY);
  });

  it('a failed read says so, and Try again reads again', async () => {
    api.events.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(page([SIGNED]));
    await mount(h(AuditTrailView));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(EVENTS_ERROR);
    await click('Try again');
    expect(rows()).toHaveLength(1);
  });

  it('a rejected session signs out, as the page’s other reads do', async () => {
    api.events.mockRejectedValue(new WhiteRoomApiError('HTTP 401', 401));
    await mount(h(AuditTrailView));
    expect(auth.resetSession).toHaveBeenCalled();
  });

  it('shows loading and empty states', async () => {
    await mount(h(ComplianceEventsView, { load: { kind: 'loading' } }));
    expect(text()).toContain('Loading compliance events…');
    act(() => root!.unmount()); el.remove();
    await mount(h(ComplianceEventsView, { load: { kind: 'ok', rows: [], next: null, legacy: false, more: 'idle' } }));
    expect(text()).toContain(EVENTS_EMPTY);
    expect(text()).not.toContain(EVENTS_START);
  });
});

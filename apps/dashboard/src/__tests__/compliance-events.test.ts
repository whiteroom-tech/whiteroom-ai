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

// Copied from the engine's reply shape (engine concepts/compliance-events.ts): details per type, microsecond UTC times.
const WIRE = {
  signed: { type: 'agent_signed_off', time: '2026-12-05T15:10:00.123456Z', seq: 30, details: { agentId: 'a1', reviewId: 'rv_1', outcome: 'approved', packId: 'insurance', packVersion: 1, by: 'user:u1', role: 'owner' } },
  changed: { type: 'review_change_found', time: '2026-12-05T14:00:00.654321Z', seq: 20, details: { agentId: 'a2', reviewId: 'rv_2', signoffId: 'so_1', reasons: ['model_changed', 'tools_changed'] } },
  register: { type: 'agent_register_changed', time: '2026-12-04T09:00:00.000001Z', seq: 10, details: { agentId: 'a1', registerHash: 'h1', by: 'u1' } },
};
const SIGNED: Ev = { type: 'agent_signed_off', time: WIRE.signed.time, seq: 30, ...WIRE.signed.details };
const CHANGED: Ev = { type: 'review_change_found', time: WIRE.changed.time, seq: 20, ...WIRE.changed.details };
const REGISTER: Ev = { type: 'agent_register_changed', time: WIRE.register.time, seq: 10, ...WIRE.register.details };
type Cursor = { time: string; seq: number };
const wire = (events: unknown[], nextCursor: Cursor | null = null, hasLegacyEvents = false) => ({ fleetId: 'f1', events, nextCursor, reachedStart: nextCursor === null, hasLegacyEvents });
const page = (events: Ev[], nextCursor: Cursor | null = null, hasLegacyEvents = false) => ({ fleetId: 'f1', events, nextCursor, reachedStart: nextCursor === null, hasLegacyEvents });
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
  it('reads the engine’s reply, keeping only the contract’s fields and the times exactly as sent', () => {
    const c = { time: WIRE.register.time, seq: 10 };
    const r = readComplianceEvents({ ...wire([{ ...WIRE.signed, details: { ...WIRE.signed.details, evidenceDigest: 'x' } }, WIRE.changed, WIRE.register], c), other: 1 });
    expect(r).toEqual(page([SIGNED, CHANGED, REGISTER], c));
    // Microseconds survive: the cursor goes back as it came.
    expect(r!.nextCursor!.time).toBe('2026-12-04T09:00:00.000001Z');
    expect(readComplianceEvents(wire([], null, true))).toEqual(page([], null, true));
    // A detail the engine sent as null is left out, not a failure.
    expect(readComplianceEvents(wire([{ ...WIRE.signed, details: { ...WIRE.signed.details, role: null } }]))!.events[0].role).toBeUndefined();
  });

  it('reads a staging-shaped first page: one of each listed type, as the engine sends them', () => {
    // The engine's own writers: reviews.ts (agent_signed_off, packVersion is the pack's number),
    // change-detection.ts (review_change_found), industry-export.ts (agent_register_changed).
    const reply = {
      fleetId: 'f1',
      events: [
        { type: 'review_change_found', time: '2026-12-06T18:02:11.204518Z', seq: 41, details: { agentId: 'lead-agent hispanic_latino u1', reviewId: 'rv_sample_a', signoffId: 'so_sample_a', reasons: ['tools_changed'] } },
        { type: 'agent_register_changed', time: '2026-12-06T17:40:00.000000Z', seq: 40, details: { agentId: 'claims-intake', registerHash: 'sample-hash', by: 'user:sample-owner' } },
        { type: 'agent_signed_off', time: '2026-12-06T17:31:09.5Z', seq: 39, details: { agentId: 'claims-intake', reviewId: 'rv_sample_b', outcome: 'approved', packId: 'insurance', packVersion: 1, by: 'user:sample-owner', role: 'owner' } },
        { type: 'some_future_type', time: '2026-12-06T17:00:00Z', seq: 38, details: { anything: 1 } },
      ],
      nextCursor: null, reachedStart: true, hasLegacyEvents: false,
    };
    const r = readComplianceEvents(reply);
    expect(r).not.toBeNull();
    expect(r!.events.map((e) => e.type)).toEqual(['review_change_found', 'agent_register_changed', 'agent_signed_off']);
    expect(r!.events[2].packVersion).toBe(1);
    expect(r!.events.map((e) => eventText(e))).toEqual(['Changed since sign-off: The tools it’s offered changed.', 'Register entry recorded', 'Signed off: Approved, by The owner']);
  });

  it('drops an event of a type it doesn’t list', () => {
    expect(readComplianceEvents(wire([{ type: 'rule_changed', time: 'x' }, WIRE.signed]))!.events).toEqual([SIGNED]);
  });

  it('reads a bad shape as a failed read, never a partial list', () => {
    const bad: unknown[] = [
      null, [], 'x', { events: [], nextCursor: null, reachedStart: true, hasLegacyEvents: false },
      { ...wire([]), events: null }, { ...wire([]), hasLegacyEvents: 'no' }, { ...wire([]), reachedStart: undefined }, { ...wire([]), nextCursor: undefined },
      wire([], { time: 'not a time', seq: 1 }), wire([], { time: WIRE.signed.time, seq: 1.5 }),
      wire([{ ...WIRE.signed, seq: '30' }]), wire([{ ...WIRE.signed, time: 5 }]), wire([{ ...WIRE.signed, details: undefined }]),
      wire([{ ...WIRE.changed, details: { ...WIRE.changed.details, reasons: 'model_changed' } }]),
      wire([{ ...WIRE.signed, details: { ...WIRE.signed.details, packVersion: '1' } }]),
      wire([null]), wire([{ time: WIRE.signed.time, seq: 1, details: {} }]),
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

  it('makes no read and shows nothing when the packs read failed, or packs are off or not offered', async () => {
    for (const packs of [() => api.packs.mockRejectedValue(new Error('503')), () => api.packs.mockResolvedValue(null), () => api.packs.mockResolvedValue({ available: [], on: [], tags: [] })]) {
      forgetPacks();
      packs();
      await mount(h(AuditTrailView));
      expect(list()).toBeNull();
      expect(button('Run check now')).toBeTruthy();
      act(() => root!.unmount()); root = null; el.remove();
    }
    expect(api.events).not.toHaveBeenCalled();
  });

  it('a fleet without compliance checks (404 not_available) hides the list, with no error or Try again', async () => {
    api.events.mockRejectedValue(new WhiteRoomApiError('HTTP 404', 404, 'Compliance checks aren’t available for this fleet.', 'not_available'));
    await mount(h(AuditTrailView));
    expect(list()).toBeNull();
    expect(text()).not.toContain(EVENTS_ERROR);
    expect(button('Try again')).toBeUndefined();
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
    const c1 = { time: CHANGED.time, seq: CHANGED.seq };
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
    const c1 = { time: CHANGED.time, seq: CHANGED.seq };
    api.events.mockReset().mockResolvedValueOnce(page([SIGNED, CHANGED], c1)).mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(page([REGISTER], null));
    await mount(h(AuditTrailView));
    await click('Show more');
    expect(rows()).toHaveLength(2);
    expect(text()).toContain(EVENTS_ERROR);
    await click('Try again');
    expect(api.events).toHaveBeenLastCalledWith('f1', c1);
    expect(rows()).toHaveLength(3);
  });

  it('reads a failed Show more as the first page does: plan line, hidden, older-engine line', async () => {
    const c1 = { time: CHANGED.time, seq: CHANGED.seq };
    const cases: [unknown, () => void][] = [
      [new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE, PLAN_REQUIRED), () => expect(el.querySelector('[data-plan-line]')?.textContent).toContain(INDUSTRY_PLAN_LINE)],
      [new WhiteRoomApiError('HTTP 404', 404, 'Not available.', 'not_available'), () => expect(list()).toBeNull()],
      [new ControlDeniedError('Only the owner.'), () => expect(list()).toBeNull()],
      [new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'), () => expect(text()).toContain(EVENTS_OLD_ENGINE)],
    ];
    for (const [err, check] of cases) {
      forgetPacks();
      api.events.mockReset().mockResolvedValueOnce(page([SIGNED, CHANGED], c1)).mockRejectedValueOnce(err);
      await mount(h(AuditTrailView));
      await click('Show more');
      check();
      expect(button('Try again')).toBeUndefined();
      expect(rows()).toHaveLength(0);
      act(() => root!.unmount()); root = null; el.remove();
    }
  });

  it('a rejected session during Show more signs out and leaves nothing busy', async () => {
    const c1 = { time: CHANGED.time, seq: CHANGED.seq };
    api.events.mockReset().mockResolvedValueOnce(page([SIGNED, CHANGED], c1)).mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401)).mockResolvedValueOnce(page([REGISTER], null));
    await mount(h(AuditTrailView));
    await click('Show more');
    expect(auth.resetSession).toHaveBeenCalledTimes(1);
    expect(button('Show more')!.disabled).toBe(false);
    expect(button('Show more')!.getAttribute('aria-busy')).toBeNull();
    await click('Show more');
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
    await mount(h(ComplianceEventsView, { load: { kind: 'ok', rows: [], next: null, start: true, legacy: false, more: 'idle' } }));
    expect(text()).toContain(EVENTS_EMPTY);
    expect(text()).not.toContain(EVENTS_START);
  });
});

describe('complianceEvents (the request)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('sends { time, seq } exactly as the engine gave it, and reads the reply', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify(wire([WIRE.register])), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const c = { time: '2026-12-05T14:00:00.654321Z', seq: 20 };
    expect(await real.complianceEvents('f1', c)).toEqual(page([REGISTER]));
    await real.complianceEvents('f1');
    expect(sent).toEqual([{ action: 'compliance_events', fleet_id: 'f1', cursor: c }, { action: 'compliance_events', fleet_id: 'f1' }]);
    // The first page has no cursor key at all: the engine refuses cursor: null.
    expect(Object.hasOwn(sent[1] as object, 'cursor')).toBe(false);
  });

  it('a reply for another fleet, or a bad one, is a failed read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...wire([]), fleetId: 'f2' }), { status: 200 })));
    await expect(real.complianceEvents('f1')).rejects.toBeInstanceOf(WhiteRoomApiError);
  });
});

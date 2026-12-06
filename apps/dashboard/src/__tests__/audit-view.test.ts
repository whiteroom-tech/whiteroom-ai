// @vitest-environment happy-dom
// Audit (the nav's `runs` page, still at /runs): no view, or any older /runs
// query, opens Runs; ?view=trail opens the Audit trail. The trail is Settings'
// audit card with a separate check-report download. Settings keeps its
// layout, its anchor and how it treats a rejected session or an older engine;
// the check's wording fixes apply to both.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, isValidElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ fleetId: 'f1' as string | null, status: 'authenticated', resetSession: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => auth }));
const nav = vi.hoisted(() => ({ push: vi.fn(), search: 'show=rules&day=2026-01-02' }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Redirect(to); },
  useRouter: () => ({ push: nav.push }),
  usePathname: () => '/runs',
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@/lib/plan-retention', () => ({ planRetentionDays: async () => 90 }));
const api = vi.hoisted(() => ({ verify: vi.fn(), build: vi.fn(), save: vi.fn(), integrity: vi.fn() }));
vi.mock('@/lib/audit-export', async (orig) => ({ ...(await orig<typeof import('@/lib/audit-export')>()), buildAuditExport: api.build }));
vi.mock('@/lib/download', () => ({ saveBlob: api.save }));
// Industry checks: the server action is not reached from these tests; packs_get answers like an engine without packs.
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), auditIntegrity: api.integrity, verifyAudit: api.verify, packsGet: async () => null }));
class Redirect extends Error { constructor(readonly to: string) { super(`redirect ${to}`); } }
const INFO = (fleetId = 'f1') => ({ fleetId, mode: 'sequenced', headSeq: 2045, verifiedThroughSeq: 939, verifiedAt: null, prunedBeforeTracking: false, legacyEvents: 0, gaps: { count: 0, recent: [] }, anchoring: { enabled: false } });

const { default: RunsPage } = await import('@/app/(citadel)/runs/page');
const { RunsTable } = await import('@/components/runs/RunsTable');
const { AuditTrailView, AuditViewSwitch } = await import('@/components/audit/AuditTrailView');
const { auditViewFromParam, auditViewUrl, complianceRedirectOf } = await import('@/lib/audit-view');
const { AuditIntegritySection } = await import('@/components/settings/AuditIntegritySection');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

beforeEach(() => {
  auth.fleetId = 'f1'; auth.status = 'authenticated'; auth.resetSession.mockReset();
  nav.push.mockReset(); nav.search = 'show=rules&day=2026-01-02';
  api.verify.mockReset(); api.build.mockReset(); api.save.mockReset();
  api.integrity.mockReset(); api.integrity.mockImplementation(async (id: string) => INFO(id));
});

/** The view the page picks: the one element inside its Suspense. */
async function pageView(query: { [key: string]: string | string[] | undefined }) {
  const page = await RunsPage({ searchParams: Promise.resolve(query) }) as ReactElement<{ children: ReactElement }>;
  return page.props.children as ReactElement<Record<string, unknown>>;
}

describe('/runs picks its view from the address', () => {
  it('opens Runs with no view and with the query strings Runs already reads', async () => {
    const queries: { [key: string]: string | string[] | undefined }[] = [{}, { show: 'rules', day: '2026-01-02' }, { range: '30d', agent: 'a1' }, { view: 'other' }, { view: ['trail', 'trail'] }];
    for (const q of queries) {
      const v = await pageView(q);
      expect(v.type).toBe(RunsTable);
      // The plan's retention still reaches the table, with Audit's switch on Runs.
      expect(v.props.retentionDays).toBe(90);
      const sw = v.props.viewSwitch as ReactElement<{ view: string }>;
      expect(isValidElement(sw) && sw.type === AuditViewSwitch && sw.props.view).toBe('runs');
    }
  });

  it('opens the Audit trail for view=trail', async () => {
    expect((await pageView({ view: 'trail' })).type).toBe(AuditTrailView);
    expect((await pageView({ view: 'trail', show: 'rules' })).type).toBe(AuditTrailView);
  });

  it('reads the param and writes the address keeping Runs’ own query', () => {
    expect(auditViewFromParam(undefined)).toBe('runs');
    expect(auditViewFromParam('trail')).toBe('trail');
    expect(auditViewFromParam('runs')).toBe('runs');
    // Industry checks moved to /compliance: the page redirects before reading the view.
    expect(auditViewFromParam('industry')).toBe('runs');
    expect(auditViewUrl('/runs', 'show=rules&day=2026-01-02', 'trail')).toBe('/runs?show=rules&day=2026-01-02&view=trail');
    expect(auditViewUrl('/runs', 'show=rules&view=trail', 'runs')).toBe('/runs?show=rules');
    expect(auditViewUrl('/runs', 'view=trail', 'runs')).toBe('/runs');
  });
});

/** Where the page redirects for `query`, or null when it renders. */
async function redirectOf(query: { [key: string]: string | string[] | undefined }): Promise<string | null> {
  try { await RunsPage({ searchParams: Promise.resolve(query) }); return null; } catch (e) { if (e instanceof Redirect) return e.to; throw e; }
}

describe('old /runs?view=industry links move to Compliance checks (Rev 8, 9.6)', () => {
  it('redirects each old form, keeping pack, fleet and review as they came', async () => {
    expect(await redirectOf({ view: 'industry' })).toBe('/compliance');
    expect(await redirectOf({ view: 'industry', pack: 'p', fleet: 'f' })).toBe('/compliance?pack=p&fleet=f');
    expect(await redirectOf({ view: 'industry', review: 'r' })).toBe('/compliance?review=r');
    expect(await redirectOf({ view: 'industry', review: 'r', fleet: 'f', pack: 'p' })).toBe('/compliance?review=r&fleet=f&pack=p');
    // The address order doesn't matter, and any other value is kept too.
    expect(await redirectOf({ fleet: 'f', view: 'industry', utm: 'slack' })).toBe('/compliance?fleet=f&utm=slack');
  });

  it('carries bad values as they are, encoded, so the page refuses them rather than showing another fleet or review', async () => {
    const to = (await redirectOf({ view: 'industry', fleet: 'f9&fleet=f1', review: '../x?y', pack: 'nope' }))!;
    expect(to.startsWith('/compliance?')).toBe(true);
    const sp = new URLSearchParams(to.split('?')[1]);
    expect(sp.getAll('fleet')).toEqual(['f9&fleet=f1']);
    expect(sp.get('review')).toBe('../x?y');
    expect(sp.get('pack')).toBe('nope');
    // Empty values stay empty: the page reads none, as before.
    expect(await redirectOf({ view: 'industry', fleet: '', review: '' })).toBe('/compliance?fleet=&review=');
    // Repeated values keep every one, in order: the page reads the first, as /runs did.
    expect(await redirectOf({ view: 'industry', fleet: ['f2', 'f3'] })).toBe('/compliance?fleet=f2&fleet=f3');
  });

  it('only ever redirects to /compliance on this site', () => {
    for (const q of [{ view: 'industry', next: 'https://evil.example' }, { view: 'industry', fleet: '//evil.example' }]) {
      expect(complianceRedirectOf(q)!.startsWith('/compliance?')).toBe(true);
    }
  });

  it('leaves every other /runs address alone', async () => {
    for (const q of [{}, { view: 'trail' }, { view: 'runs' }, { view: 'Industry' }, { view: ['industry', 'trail'] }, { show: 'rules' }]) {
      expect(complianceRedirectOf(q), JSON.stringify(q)).toBeNull();
      expect(await redirectOf(q)).toBeNull();
    }
  });
});

async function mount(node: ReactElement) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(node); });
  await flush();
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { button(label)!.click(); }); await flush(); };
  return { el, root, button, click, render: (n: ReactElement) => act(async () => { root.render(n); }) };
}

describe('Audit trail view', () => {
  it('switches views as history entries, keeping the rest of the query', async () => {
    const m = await mount(h(AuditViewSwitch, { view: 'runs' }));
    await act(async () => { (m.el.querySelectorAll('[role="radio"]')[1] as HTMLButtonElement).click(); });
    expect(nav.push).toHaveBeenCalledWith('/runs?show=rules&day=2026-01-02&view=trail');
    m.root.unmount();
  });

  it('has three separate actions: run the check, its report, and the signed history', async () => {
    const m = await mount(h(AuditTrailView));
    expect(m.el.querySelector('h1')?.textContent).toContain('Audit');
    // What Settings' card shows.
    expect(m.el.textContent).toContain('Not checked yet · nothing recorded missing');
    // No report before a check has run.
    expect(m.button('Download check report')!.disabled).toBe(true);

    api.verify.mockResolvedValueOnce({ valid: true, eventsVerified: 2045, cached: true, message: '' });
    await m.click('Run check now');
    expect(m.el.textContent).toContain('All 2,045 events check out (checked in the last minute).');
    await m.click('Download check report');
    expect(api.save).toHaveBeenCalledTimes(1);
    const [blob, name] = api.save.mock.calls[0] as [Blob, string];
    expect(name).toMatch(/^whiteroom-audit-check-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(await blob.text())).toMatchObject({ fleetId: 'f1', result: { valid: true, eventsVerified: 2045 }, integrity: { headSeq: 2045 } });
    expect(api.build).not.toHaveBeenCalled();

    // The signed history is its own file, from the full export.
    api.build.mockResolvedValueOnce({ blob: new Blob(['{}']), events: 2045 });
    await m.click('Download signed export');
    expect(api.build).toHaveBeenCalledTimes(1);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][1]).toMatch(/^whiteroom-audit-f1-\d{4}-\d{2}-\d{2}\.json$/);
    m.root.unmount();
  });

  it('keeps a partial check from reading as a pass, and still offers its report', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockResolvedValueOnce({ valid: null, eventsVerified: 1000, message: '' });
    await m.click('Run check now');
    expect(m.el.textContent).toContain('1,000 events checked so far. Run the check again to continue.');
    await m.click('Download check report');
    expect(JSON.parse(await (api.save.mock.calls[0][0] as Blob).text()).result).toMatchObject({ valid: null, eventsVerified: 1000 });
    m.root.unmount();
  });

  it('keeps the check’s note when its report is downloaded, and confirms the download on its own line', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockResolvedValueOnce({ valid: false, eventsVerified: 12, message: 'Event 13 does not match its recorded hash.' });
    await m.click('Run check now');
    await m.click('Download check report');
    expect(api.save).toHaveBeenCalledTimes(1);
    const lines = [...m.el.querySelectorAll('[role="status"]')].map((e) => e.textContent);
    expect(lines).toEqual(['A problem was found: Event 13 does not match its recorded hash.', 'Downloaded the audit check report.']);
    m.root.unmount();
  });

  it('drops the last report when a re-check starts, so a failed one can’t hand out the old result', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockResolvedValueOnce({ valid: true, complete: true, eventsVerified: 2045, message: '' });
    await m.click('Run check now');
    expect(m.button('Download check report')!.disabled).toBe(false);
    api.verify.mockRejectedValueOnce(new Error('503'));
    await m.click('Run check now');
    expect(m.el.textContent).toContain('The check didn’t run. Try again.');
    expect(m.button('Download check report')!.disabled).toBe(true);
    m.root.unmount();
  });

  it('signs out on a rejected session during the signed export', async () => {
    const m = await mount(h(AuditTrailView));
    api.build.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    await m.click('Download signed export');
    expect(auth.resetSession).toHaveBeenCalled();
    expect(m.el.textContent).not.toContain('The export didn’t download.');
    m.root.unmount();
  });

  it('signs out on a rejected session instead of saying the check failed', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    await m.click('Run check now');
    expect(auth.resetSession).toHaveBeenCalled();
    expect(m.el.textContent).not.toContain('The check didn’t run.');
    m.root.unmount();
  });

  it('drops a check that lands after the fleet changed: no report for the old fleet', async () => {
    let answer: (r: unknown) => void = () => {};
    api.verify.mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    const m = await mount(h(AuditTrailView));
    await act(async () => { m.button('Run check now')!.click(); });
    auth.fleetId = 'f2';
    await m.render(h(AuditTrailView));
    await flush();
    await act(async () => { answer({ valid: true, eventsVerified: 2045, message: '' }); });
    await flush();
    expect(m.button('Download check report')!.disabled).toBe(true);
    // Nor a note: fleet A's answer never shows on fleet B, and B's check button is free.
    expect(m.el.textContent).not.toContain('events check out');
    expect(m.el.querySelector('[role="status"]')).toBeNull();
    expect(m.button('Run check now')!.disabled).toBe(false);
    m.root.unmount();
  });

  it('drops a failure that lands after the fleet changed, and does not sign out for it', async () => {
    let fail: (e: unknown) => void = () => {};
    api.verify.mockImplementationOnce(() => new Promise((_res, rej) => { fail = rej; }));
    const m = await mount(h(AuditTrailView));
    await act(async () => { m.button('Run check now')!.click(); });
    auth.fleetId = 'f2';
    await m.render(h(AuditTrailView));
    await flush();
    await act(async () => { fail(new WhiteRoomApiError('HTTP 401', 401)); });
    await flush();
    expect(auth.resetSession).not.toHaveBeenCalled();
    expect(m.el.textContent).not.toContain('The check didn’t run.');
    m.root.unmount();
  });

  it('never reads green when the engine says the check is not complete', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockResolvedValueOnce({ valid: true, complete: false, eventsVerified: 939, message: '' });
    await m.click('Run check now');
    expect(m.el.textContent).not.toContain('events check out');
    const note = m.el.querySelector('[role="status"]') as HTMLElement;
    expect(note.textContent).toBe('939 events checked so far. Run the check again to continue.');
    expect(note.style.color).toBe('var(--tx2)');
    m.root.unmount();
  });

  it('keeps a check that ran when the summary read after it fails, and offers its report without the summary', async () => {
    const m = await mount(h(AuditTrailView));
    api.verify.mockResolvedValueOnce({ valid: true, complete: true, eventsVerified: 2045, message: '' });
    // Even a 401 on that extra read neither signs out nor says the check didn't run.
    api.integrity.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    await m.click('Run check now');
    expect(m.el.textContent).toContain('All 2,045 events check out.');
    expect(m.el.textContent).not.toContain('The check didn’t run.');
    expect(auth.resetSession).not.toHaveBeenCalled();
    await m.click('Download check report');
    expect(JSON.parse(await (api.save.mock.calls[0][0] as Blob).text())).toMatchObject({ fleetId: 'f1', integrity: null, result: { valid: true } });
    m.root.unmount();
  });

  it('says so on an engine that can’t check the audit trail, where Settings hides the card', async () => {
    api.integrity.mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    const m = await mount(h(AuditTrailView));
    expect(m.el.textContent).toContain('This engine can’t check the audit trail yet.');
    m.root.unmount();
    const s = await mount(h(AuditIntegritySection));
    expect(s.el.textContent).toBe('');
    s.root.unmount();
  });

  it('shows the sign-in form without a fleet session', async () => {
    auth.status = 'unauthenticated'; auth.fleetId = null;
    const m = await mount(h(AuditTrailView));
    expect(m.button('Run check now')).toBeUndefined();
    m.root.unmount();
  });
});

describe('Settings’ audit card', () => {
  it('has no check-report download and treats a rejected session as a failed try', async () => {
    const m = await mount(h(AuditIntegritySection));
    expect(m.button('Download check report')).toBeUndefined();
    expect(m.button('Run check now')).toBeDefined();
    expect(m.button('Download signed export')).toBeDefined();
    api.verify.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    await m.click('Run check now');
    expect(m.el.textContent).toContain('The check didn’t run. Try again.');
    expect(auth.resetSession).not.toHaveBeenCalled();
    m.root.unmount();
  });

  it('never reads green when the engine says the check is not complete', async () => {
    const m = await mount(h(AuditIntegritySection));
    api.verify.mockResolvedValueOnce({ valid: true, complete: false, eventsVerified: 939, message: '' });
    await m.click('Run check now');
    const note = m.el.querySelector('[role="status"]') as HTMLElement;
    expect(note.textContent).toBe('939 events checked so far. Run the check again to continue.');
    expect(note.style.color).toBe('var(--tx2)');
    m.root.unmount();
  });

  it('keeps its own message for a rejected signed export: no sign-out', async () => {
    const m = await mount(h(AuditIntegritySection));
    api.build.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 401', 401));
    await m.click('Download signed export');
    expect(m.el.textContent).toContain('The export didn’t download. Try again.');
    expect(auth.resetSession).not.toHaveBeenCalled();
    m.root.unmount();
  });
});

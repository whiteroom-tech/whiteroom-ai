// @vitest-environment happy-dom
// Audit (the nav's `runs` page, still at /runs): no view, or any older /runs
// query, opens Runs; ?view=trail opens the Audit trail. The trail is Settings'
// audit card with a separate check-report download; Settings' own card is
// unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, isValidElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ fleetId: 'f1' as string | null, status: 'authenticated', resetSession: vi.fn() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => auth }));
const nav = vi.hoisted(() => ({ push: vi.fn(), search: 'show=rules&day=2026-01-02' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => '/runs',
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@/lib/plan-retention', () => ({ planRetentionDays: async () => 90 }));
const api = vi.hoisted(() => ({ verify: vi.fn(), build: vi.fn(), save: vi.fn(), integrity: vi.fn() }));
vi.mock('@/lib/audit-export', async (orig) => ({ ...(await orig<typeof import('@/lib/audit-export')>()), buildAuditExport: api.build }));
vi.mock('@/lib/download', () => ({ saveBlob: api.save }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), auditIntegrity: api.integrity, verifyAudit: api.verify }));
const INFO = (fleetId = 'f1') => ({ fleetId, mode: 'sequenced', headSeq: 2045, verifiedThroughSeq: 939, verifiedAt: null, prunedBeforeTracking: false, legacyEvents: 0, gaps: { count: 0, recent: [] }, anchoring: { enabled: false } });

const { default: RunsPage } = await import('@/app/(citadel)/runs/page');
const { RunsTable } = await import('@/components/runs/RunsTable');
const { AuditTrailView, AuditViewSwitch, auditViewFromParam, auditViewUrl } = await import('@/components/audit/AuditTrailView');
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
    const queries: { [key: string]: string | string[] | undefined }[] = [{}, { show: 'rules', day: '2026-01-02' }, { range: '30d', agent: 'a1' }, { view: 'industry' }, { view: ['trail', 'trail'] }];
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
    expect(auditViewUrl('/runs', 'show=rules&day=2026-01-02', 'trail')).toBe('/runs?show=rules&day=2026-01-02&view=trail');
    expect(auditViewUrl('/runs', 'show=rules&view=trail', 'runs')).toBe('/runs?show=rules');
    expect(auditViewUrl('/runs', 'view=trail', 'runs')).toBe('/runs');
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
    m.root.unmount();
  });

  it('shows the sign-in form without a fleet session', async () => {
    auth.status = 'unauthenticated'; auth.fleetId = null;
    const m = await mount(h(AuditTrailView));
    expect(m.button('Run check now')).toBeUndefined();
    m.root.unmount();
  });
});

describe('Settings’ audit card is unchanged', () => {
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
});

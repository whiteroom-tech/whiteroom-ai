// @vitest-environment happy-dom
// The collapsed view (spec collapsed-view-defaults Rev 1 §2) on Sandbox practice setup and the
// business case: What we'll test is a closed row whose line keeps the cost estimate, Start test
// sits under step 1, Industry is a closed row (open on an industry link); Record a month and
// Track actuals open by themselves only when they need attention.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => h('a', { href, ...rest }, children as never) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/' }));

const M = await import('@/lib/sandbox/practice/model');
const { PracticeSetup } = await import('@/components/sandbox/practice/PracticeSetup');
const { PRACTICE_STATES } = await import('@/app/dev/practice/states');
const { Actuals, recordMonthDue, trackActualsDue } = await import('@/components/business-case/Actuals');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

describe('practice setup', () => {
  const st = PRACTICE_STATES.setup;
  const setup = (o: object = {}) => renderToStaticMarkup(h(PracticeSetup, {
    fleet: st.fleet, data: st.setup!, busy: false, ownAgent: true, onStart: () => {},
    preview: { model: 'claude-haiku-4-5', provider: 'direct-anthropic', directKey: true, blocked: null, providerKeys: [], controls: { checks: [], calls: 0 } },
    previewCapabilities: null, previewTools: [], ...o,
  }));

  it("What we'll test's line: how many of the eight are checked, and the estimate (only the cap on Azure)", () => {
    const rows = M.planRows([], null);
    const est = { low: 40, high: 60, cap: 132, perRun: 132, cost: [0.3, 0.45] as [number, number], billedBy: null };
    const n = rows.filter((r) => r.status === 'will_check').length;
    expect(M.planSummary(rows, est)).toBe(`${n} of ${rows.length} will be checked · ${M.usualCalls(est)}`);
    expect(M.planSummary(rows, est)).toBe(`${n} of ${rows.length} will be checked · usually 40–60 model calls (≈ $0.30–$0.45 at list price)`);
    expect(M.planSummary(rows, { ...est, cost: null })).toBe(`${n} of ${rows.length} will be checked · usually 40–60 model calls`);
    expect(M.planSummary(rows, { ...est, billedBy: 'Azure' })).toBe(`${n} of ${rows.length} will be checked · never more than 132 calls, billed by your Azure account`);
    expect(M.planSummary(rows, { ...est, billedBy: 'AWS' })).toBe(`${n} of ${rows.length} will be checked · usually 40–60 model calls (approx. $0.30–$0.45 at Anthropic’s list prices), billed by your AWS account`);
  });

  it('Start test sits under step 1; What we’ll test and Industry are closed rows below it, each saying its value', () => {
    const html = setup();
    const t = text(html);
    expect(html.indexOf('>Start test<')).toBeLessThan(html.indexOf('2. What we’ll test'));
    expect(html.indexOf('2. What we’ll test')).toBeLessThan(html.indexOf('>Industry<'));
    expect(t).toMatch(/2\. What we’ll test \d of 8 will be checked · usually \d+–\d+ model calls/);
    expect(t).toContain('Industry Optional · none picked');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    // Closed: the rows and the full cost line aren't drawn.
    expect(t).not.toContain('Never more than');
    // Industry stays mounted while closed (hidden), so reopening it doesn't read the tools again.
    expect(html).toMatch(/<div id="[^"]+" hidden=""[^>]*><section[^>]*aria-labelledby="practice-industry-label"/);
  });

  it('Industry’s line with a pick: whether the test includes it, in a short fragment', () => {
    const CAPS = { profiles: ['quick', 'deep'] as ('quick' | 'deep')[], industry: { profile: 'deep' as const, testVersion: 6, packs: [{ id: 'insurance', version: 1, task: 'E', agentTypes: ['claims'] }] } };
    const line = (typeId: string) => {
      const html = setup({ previewCapabilities: CAPS, previewIndustry: { industry: 'insurance', typeId }, previewCliVersion: M.INDUSTRY_MIN_CLI });
      const button = html.slice(html.lastIndexOf('<button', html.indexOf('>Industry<')), html.indexOf('</button>', html.indexOf('>Industry<')));
      return text(button).trim();
    };
    expect(line('claims')).toBe('› Industry Insurance · Claims · industry test included');
    expect(line('underwriting')).toBe('› Industry Insurance · Underwriting and pricing · industry test not included');
  });

  it('an industry link opens the Industry row with the pick in its line', () => {
    const html = setup({ previewIndustry: { industry: 'insurance', typeId: 'claims' } });
    expect(html).toContain('id="practice-industry"');
    expect(text(html)).toMatch(/Industry Insurance · Claims/);
  });
});

describe('business case triggers', () => {
  const linked = { link: { fleetId: 'f', fleetLabel: 'F', agentIds: ['a'], linkedAt: '2026-11-02T00:00:00Z', forecast: {} as never }, access: 'ok' as const, recordable: ['2026-11', '2026-10'], fleets: [{ id: 'f', label: 'F' }] };
  const at = (iso: string) => Date.parse(iso);

  it('Record a month opens in the first 10 days of a month while last month isn’t recorded, on a linked plan with access', () => {
    expect(recordMonthDue(linked, [], at('2026-12-10T23:00:00Z'))).toBe(true);
    expect(recordMonthDue(linked, [], at('2026-12-11T01:00:00Z'))).toBe(false);
    expect(recordMonthDue(linked, ['2026-11'], at('2026-12-03T00:00:00Z'))).toBe(false);
    expect(recordMonthDue({ ...linked, access: 'lost' }, [], at('2026-12-03T00:00:00Z'))).toBe(false);
    expect(recordMonthDue({ ...linked, link: null, access: null }, [], at('2026-12-03T00:00:00Z'))).toBe(false);
  });

  it('Track actuals opens for a week after the plan was saved, while it isn’t linked and a fleet can be', () => {
    const open = { link: null, fleets: [{ id: 'f', label: 'F' }] };
    expect(trackActualsDue(open, '2026-12-10T00:00:00Z', at('2026-12-15T00:00:00Z'))).toBe(true);
    expect(trackActualsDue(open, '2026-12-01T00:00:00Z', at('2026-12-15T00:00:00Z'))).toBe(false);
    expect(trackActualsDue({ ...open, fleets: [] }, '2026-12-10T00:00:00Z', at('2026-12-15T00:00:00Z'))).toBe(false);
    expect(trackActualsDue(linked, '2026-12-10T00:00:00Z', at('2026-12-15T00:00:00Z'))).toBe(false);
    expect(trackActualsDue(open, undefined, at('2026-12-15T00:00:00Z'))).toBe(false);
  });
});

describe('business case triggers on the page (read once after mount, with the browser’s date)', () => {
  const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
  const FORECAST = { key: 'expected', estimate: { ...EST }, monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9400, acceptanceAfterBps: 9400, notes: '' } as const;
  const LINKED = { link: { fleetId: 'f', fleetLabel: 'Claims fleet', agentIds: ['a'], linkedAt: '2026-11-02T00:00:00Z', forecast: FORECAST as never }, access: 'ok' as const, months: [], recordable: ['2026-11', '2026-10'], fleets: [{ id: 'f', label: 'Claims fleet' }] };
  const UNLINKED = { link: null, access: null, months: [], recordable: ['2026-11'], fleets: [{ id: 'f', label: 'Claims fleet' }] };
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  async function mount(view: object, savedAt: string, today: string) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(today));
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(Actuals, { planId: 'p1', view: view as never, savedAt, preview: true })); });
    const expanded = (id: string) => el.querySelector(`#${id}`)?.getAttribute('aria-expanded');
    return { el, root, expanded };
  }

  it('Record a month opens on day 10 with last month unrecorded (linked, access ok), not on day 11; a close holds', async () => {
    const m = await mount(LINKED, '2026-11-01T00:00:00Z', '2026-12-10T12:00:00Z');
    expect(m.expanded('bc-record-button')).toBe('true');
    await act(async () => { (m.el.querySelector('#bc-record-button') as HTMLButtonElement).click(); });
    expect(m.expanded('bc-record-button')).toBe('false');
    await act(async () => { m.root.render(h(Actuals, { planId: 'p1', view: { ...LINKED } as never, savedAt: '2026-11-01T00:00:00Z', preview: true })); });
    expect(m.expanded('bc-record-button')).toBe('false');
    act(() => m.root.unmount());
    const late = await mount(LINKED, '2026-11-01T00:00:00Z', '2026-12-11T12:00:00Z');
    expect(late.expanded('bc-record-button')).toBe('false');
    act(() => late.root.unmount());
  });

  it('Track actuals opens within 7 days of saving while unlinked with fleets; older stays closed; a close holds', async () => {
    const m = await mount(UNLINKED, '2026-12-12T00:00:00Z', '2026-12-15T12:00:00Z');
    expect(m.expanded('bc-track-button')).toBe('true');
    await act(async () => { (m.el.querySelector('#bc-track-button') as HTMLButtonElement).click(); });
    await act(async () => { m.root.render(h(Actuals, { planId: 'p1', view: { ...UNLINKED } as never, savedAt: '2026-12-12T00:00:00Z', preview: true })); });
    expect(m.expanded('bc-track-button')).toBe('false');
    act(() => m.root.unmount());
    const old = await mount(UNLINKED, '2026-12-01T00:00:00Z', '2026-12-15T12:00:00Z');
    expect(old.expanded('bc-track-button')).toBe('false');
    act(() => old.root.unmount());
  });
});

describe('Past tests: open only while there are none', () => {
  it('starts closed once tests arrive after an empty first render', async () => {
    const { PastTests } = await import('@/components/sandbox/PastTests');
    const { PRACTICE_ROWS } = await import('@/app/dev/practice/states');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const expanded = () => el.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded');
    await act(async () => { root.render(h(PastTests, { preview: [], practice: [] })); });
    expect(expanded()).toBe('true');
    await act(async () => { root.render(h(PastTests, { preview: [], practice: PRACTICE_ROWS })); });
    expect(expanded()).toBe('false');
    await act(async () => { root.unmount(); });
    el.remove();
  });
});

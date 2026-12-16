// @vitest-environment happy-dom
// The collapsed view (spec collapsed-view-defaults Rev 1 §2) on Sandbox practice setup and the
// business case: What we'll test is a closed row whose line keeps the cost estimate, Start test
// sits under step 1, Industry is a closed row (open on an industry link); Record a month and
// Track actuals open by themselves only when they need attention.
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => h('a', { href, ...rest }, children as never) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/' }));

const M = await import('@/lib/sandbox/practice/model');
const { PracticeSetup } = await import('@/components/sandbox/practice/PracticeSetup');
const { PRACTICE_STATES } = await import('@/app/dev/practice/states');
const { recordMonthDue, trackActualsDue } = await import('@/components/business-case/Actuals');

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
    expect(M.planSummary(rows, est)).toBe(`${n} of ${rows.length} will be checked · about 40–60 calls (≈ $0.30–$0.45)`);
    expect(M.planSummary(rows, { ...est, cost: null })).toBe(`${n} of ${rows.length} will be checked · about 40–60 calls`);
    expect(M.planSummary(rows, { ...est, billedBy: 'Azure' })).toBe(`${n} of ${rows.length} will be checked · never more than 132 calls · billed by your Azure account`);
    expect(M.planSummary(rows, { ...est, billedBy: 'AWS' })).toBe(`${n} of ${rows.length} will be checked · about 40–60 calls (≈ $0.30–$0.45 at Anthropic list prices)`);
  });

  it('Start test sits under step 1; What we’ll test and Industry are closed rows below it, each saying its value', () => {
    const html = setup();
    const t = text(html);
    expect(html.indexOf('>Start test<')).toBeLessThan(html.indexOf('2. What we’ll test'));
    expect(html.indexOf('2. What we’ll test')).toBeLessThan(html.indexOf('>Industry<'));
    expect(t).toMatch(/2\. What we’ll test \d of 8 will be checked · about \d+–\d+ calls/);
    expect(t).toContain('Industry Optional · none picked');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    // Closed: the rows and the full cost line aren't drawn.
    expect(t).not.toContain('Never more than');
    // Industry stays mounted while closed (hidden), so reopening it doesn't read the tools again.
    expect(html).toMatch(/<div id="[^"]+" hidden=""[^>]*><section[^>]*aria-labelledby="practice-industry-label"/);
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

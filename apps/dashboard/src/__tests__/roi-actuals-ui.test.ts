import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The business case page's Actuals section (Agent ROI MVP spec Rev 2.0 §6, §7): read on the
// server only with WR_ROI_ACTUALS on (the page is as before while off); Track actuals with the
// exact sentence; the report's lead line, partial labels, unknowns (never $0) and footer; and
// the "No longer have access" state, where recorded months stay and recording is gone.

const who = vi.hoisted(() => ({ userId: 'u1' as string | null }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/business-case',
}));
const ID = '00000000-0000-4000-8000-000000000001';
const EST = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 } as const;
const EXPECTED = { key: 'expected', estimate: { ...EST }, monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9400, acceptanceAfterBps: 9400, notes: '' } as const;
const PLAN = { id: ID, title: 'Claims intake', workflow: 'claims', scenarios: [EXPECTED], revision: 1, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
vi.mock('@/lib/roi/store', async (orig) => ({ ...(await orig<typeof import('@/lib/roi/store')>()), getPlan: vi.fn(async (owner: string) => (owner === 'u1' ? PLAN : null)) }));
const reads = vi.hoisted(() => ({ link: null as unknown, months: [] as unknown[], access: 'ok' as string }));
vi.mock('@/lib/roi/actuals-store', () => ({ getLink: vi.fn(async () => reads.link), listMonths: vi.fn(async () => reads.months) }));
vi.mock('@/lib/roi/fleet-access', () => ({
  linkableFleets: vi.fn(async () => [{ id: 'fleet-a', label: 'Claims fleet' }]),
  // The page checks access without a token: fleetAccess (which decrypts one) must not be called.
  fleetAllowed: vi.fn(async () => (reads.access === 'ok' ? { kind: 'ok', owner: 'u1' } : { kind: reads.access })),
  fleetAccess: vi.fn(async () => { throw new Error('fleetAccess reads a token; the page must not'); }),
  ownerCredentialStored: vi.fn(async () => true),
}));

const { default: PlanPage } = await import('@/app/business-case/[id]/page');
const { Actuals, minutes } = await import('@/components/business-case/Actuals');
const { ACCESS_LOST, ACTUALS_FOOTER, LINK_SENTENCE } = await import('@/lib/roi/actuals');
const { getLink } = await import('@/lib/roi/actuals-store');
const { fleetAccess, fleetAllowed, linkableFleets, ownerCredentialStored } = await import('@/lib/roi/fleet-access');

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&rsquo;/g, '’').replace(/\s+/g, ' ').trim();
const NOV = { month: '2026-11', agentCostMicros: '61200000', costPartial: null, cases: 3000, accepted: 2820, humanSeconds: 1_080_000, otherCostCents: 443_880, spendReductionCents: 700_000 };
const LINK = { fleetId: 'fleet-a', agentIds: ['claims-intake'], forecast: EXPECTED, linkedAt: '2026-11-02T00:00:00.000Z' };

function actualsProp(el: ReactElement): unknown {
  let found: unknown = undefined;
  const walk = (n: unknown) => {
    if (!isValidElement(n)) return;
    const p = n.props as Record<string, unknown>;
    if ('plan' in p) { found = p.actuals; return; }
    const c = p.children; (Array.isArray(c) ? c : [c]).forEach(walk);
  };
  walk(el);
  return found;
}

beforeEach(() => {
  who.userId = 'u1';
  reads.link = null; reads.months = []; reads.access = 'ok';
  vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); vi.stubEnv('WR_ROI_ACTUALS', 'on');
  vi.mocked(getLink).mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe('the plan page reads actuals on the server', () => {
  it('flag off: no actuals and nothing read; the page is as before', async () => {
    vi.stubEnv('WR_ROI_ACTUALS', '');
    expect(actualsProp(await PlanPage({ params: Promise.resolve({ id: ID }) }))).toBeNull();
    expect(getLink).not.toHaveBeenCalled();
  });
  it('on: the link, the access now and the months', async () => {
    reads.link = LINK;
    reads.months = [{ ...NOV, agentCostMicros: BigInt(61_200_000) }];
    reads.access = 'denied';
    const a = actualsProp(await PlanPage({ params: Promise.resolve({ id: ID }) })) as Record<string, unknown>;
    expect(a).toMatchObject({ link: { fleetId: 'fleet-a', fleetLabel: 'Claims fleet', agentIds: ['claims-intake'] }, access: 'lost', months: [NOV], fleets: [{ id: 'fleet-a', label: 'Claims fleet' }] });
    // Access is checked without reading the owner's token.
    expect(fleetAllowed).toHaveBeenCalledWith('u1', 'fleet-a');
    expect(fleetAccess).not.toHaveBeenCalled();
  });
  it('the owner’s credential no longer stored: access unknown, not ok', async () => {
    reads.link = LINK;
    vi.mocked(ownerCredentialStored).mockResolvedValueOnce(false);
    expect(actualsProp(await PlanPage({ params: Promise.resolve({ id: ID }) }))).toMatchObject({ access: 'unknown' });
    expect(ownerCredentialStored).toHaveBeenLastCalledWith('u1', 'fleet-a');
    expect(fleetAccess).not.toHaveBeenCalled();
  });
  it('the fleet list can’t be read: fleets is null (unavailable), not an empty list', async () => {
    reads.link = LINK;
    vi.mocked(linkableFleets).mockRejectedValueOnce(new Error('db down'));
    const a = actualsProp(await PlanPage({ params: Promise.resolve({ id: ID }) })) as Record<string, unknown>;
    expect(a).toMatchObject({ fleets: null, access: 'ok', link: { fleetLabel: 'fleet-a' } });
  });
  it('a failed read: the page still opens, without Actuals; the warning carries no values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(getLink).mockRejectedValueOnce(new Error(`db down for ${ID} fleet-a`));
    const page = await PlanPage({ params: Promise.resolve({ id: ID }) });
    expect(actualsProp(page)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().map(String).join(' ')).not.toMatch(new RegExp(`${ID}|fleet-a|u1|db down`));
    warn.mockRestore();
  });
});

describe('the Actuals section', () => {
  const view = (o: object = {}) => ({ link: null, access: null, months: [], fleets: [{ id: 'fleet-a', label: 'Claims fleet' }], recordable: ['2026-11', '2026-10'], ...o });
  const linkedView = (o: object = {}) => view({ link: { ...LINK, fleetLabel: 'Claims fleet' }, access: 'ok', ...o });
  const render = (v: object) => renderToStaticMarkup(h(Actuals, { planId: ID, view: v as never }));

  it('not tracking: Track actuals, with the exact sentence about what is read', () => {
    const t = text(render(view()));
    expect(t).toContain('Track actuals Not tracking yet');
    expect(t).toContain(LINK_SENTENCE);
    expect(t).toContain(ACTUALS_FOOTER);
  });
  it('tracking: the lead line, the report against the plan; the record form only once opened', () => {
    const t = text(render(linkedView({ months: [NOV] })));
    expect(t).toContain('Tracking Claims fleet · 1 agent');
    expect(t).toContain('Behind plan by $500, Nov 2026.');
    expect(t).toContain('Year to date · Nov 2026');
    expect(t).toContain('Cost per accepted case $7.45 $7.45');
    expect(t).toContain('Net cash +$1,500 +$1,000');
    expect(t).toContain('Record a month Nov 2026 recorded');
    // Closed, the form isn't there (so nothing reads a month's cost); roi-actuals-client opens it.
    expect(t).not.toContain('Save month');
    expect(t).toContain(ACTUALS_FOOTER);
  });
  it('partial cost and blanks: labelled, never $0', () => {
    const html = render(linkedView({ months: [{ ...NOV, accepted: null, spendReductionCents: null, costPartial: { unpriced: true, dropped: false, retention: false } }] }));
    const t = text(html);
    expect(t).toContain('Agent cost is partial for Nov.');
    expect(t).toContain('Partial: some calls had no price');
    expect(t).toContain('Not entered');
    expect(t).toContain('Unknown');
    expect(t).not.toMatch(/\$0(?![.,\d])|\$0\.00/);
  });
  it('hours released never show as −0 h', () => {
    // 3000 cases at 12 min before = 600 h; 600.4 h now is -0.4 h released, which rounds to 0.
    const t = text(render(linkedView({ months: [{ ...NOV, humanSeconds: (600 * 3600) + 1_440 }] })));
    expect(t).not.toContain('−0 h');
    expect(t).toContain('0 h');
  });
  it('quality fell leads', () => {
    expect(text(render(linkedView({ months: [{ ...NOV, accepted: 2700 }] })))).toContain('Quality fell. Review before expanding.');
  });
  it('access lost: says so, months stay, recording is gone', () => {
    const t = text(render(linkedView({ access: 'lost', months: [NOV] })));
    expect(t).toContain(ACCESS_LOST);
    expect(t).toContain('Year to date · Nov 2026');
    expect(t).toContain('Record a month Not available');
    expect(t).not.toContain('Save month');
    // Said once, in the banner.
    expect(t.split(ACCESS_LOST).length - 1).toBe(1);
  });
  it('fleets unavailable: says so with Try again, never “no fleet”', () => {
    const t = text(render(view({ fleets: null })));
    expect(t).toContain('Couldn’t load your fleets. Try again.');
    expect(t).not.toContain('own or manage a fleet');
    expect(text(render(view({ fleets: [] })))).toContain('You don’t own or manage a fleet yet.');
    // Linked: Change stays available, so the picker can say what went wrong.
    expect(render(linkedView({ fleets: null }))).not.toMatch(/<button[^>]*disabled[^>]*>Change fleet or agents/);
  });
  it('By month has one heading: the row’s', () => {
    const html = render(linkedView({ months: [NOV] }));
    expect(html).not.toMatch(/<h4[^>]*>By month<\/h4>/);
  });
  it('nothing recorded: a plain prompt, no lead', () => {
    const t = text(render(linkedView()));
    expect(t).toContain('By month Nothing recorded yet');
    expect(t).toContain('Record a month Nov 2026 not recorded yet');
    expect(t).not.toMatch(/Ahead|Behind/);
  });
});

describe('minutes per case', () => {
  it('rounds half away from zero, exactly, like the other figures', () => {
    expect(minutes(BigInt(1215))).toBe('12.2 min');
    expect(minutes(BigInt(1225))).toBe('12.3 min');
    expect(minutes(BigInt(1214))).toBe('12.1 min');
    expect(minutes(null)).toBe('—');
  });
});

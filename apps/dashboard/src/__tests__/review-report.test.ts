// @vitest-environment happy-dom
// A review's report (Rev 10, N7: owner and reviewer download it), and the
// plan line (D5) on the review pages.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ reviewGet: vi.fn(), reviewsList: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn(async () => ({ ok: false, kind: 'hidden', error: 'x' })) }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), reviewGet: api.reviewGet, reviewsList: api.reviewsList }));

const { reviewReportHtml, reviewReportFileName } = await import('@/lib/review-report');
const { REPORT_CSP } = await import('@/lib/sandbox/practice/report');
const { ReviewBodyView, ReviewsList, ReviewView } = await import('@/components/audit/Reviews');
const { PlanLine } = await import('@/components/audit/PlanLine');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { INDUSTRY_PLAN_LINE, INDUSTRY_PLAN_LINE_REVIEWER, PLAN_HREF } = await import('@/lib/industry-plan-words');
const { REQUIRED_REASON, SIGNOFF_NOTE } = await import('@/lib/reviews');
const { REVIEW_STATES, SAMPLE_NAMES } = await import('@/app/dev/industry/review-samples');

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('the review report', () => {
  const NOW = new Date('2026-12-05T15:00:00Z');

  it('holds the rows by question, the state and its reasons, the history with names and exceptions, the industry and version, the digest and the run', () => {
    const d = REVIEW_STATES['review-required'];
    const html = reviewReportHtml(d, SAMPLE_NAMES, NOW);
    expect(html).toContain(`content="${REPORT_CSP}"`);
    expect(html).not.toMatch(/<script/i);
    for (const q of ['Who owns this agent?', 'What can it not do alone?', 'Can it be stopped, or get around the rules?']) expect(html).toContain(q);
    for (const r of [...d.rows.practice, ...d.rows.settings!, ...d.rows.statements]) expect(html).toContain(r.label);
    expect(html).toContain('Review required');
    for (const r of d.reviewRequired) expect(html).toContain(REQUIRED_REASON[r].replace(/’/g, '’'));
    expect(html).toContain('Industry insurance version 1');
    expect(html).toContain(d.review.evidence.digest);
    expect(html).toContain(d.review.practiceRunId);
    expect(html).toContain('Dana Okafor (owner)');
    expect(html).toContain('Exception: Tagged tools are covered by a Block tools rule');
    expect(html).toContain('owner Marcus Lee');
    expect(html).toContain(SIGNOFF_NOTE);
    expect(reviewReportFileName(d.review.id, NOW)).toBe('whiteroom-review-2026-12-05-rv_sample0.html');
  });

  it('escapes what the engine and people wrote', () => {
    const d = REVIEW_STATES['approved-with-exceptions'];
    const evil = { ...d, signoffs: [{ ...d.signoffs[0], exceptions: [{ ...d.signoffs[0].exceptions[0], reason: '<img src=x onerror=alert(1)>' }] }] };
    const html = reviewReportHtml(evil, {}, NOW);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('downloads for the owner and for a reviewer', async () => {
    for (const role of ['owner', 'reviewer'] as const) {
      const onDownload = vi.fn();
      await mount(h(ReviewBodyView, { detail: REVIEW_STATES.approved, role, names: SAMPLE_NAMES, onDownload }));
      await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Download report')!.click(); });
      expect(onDownload).toHaveBeenCalledWith(REVIEW_STATES.approved, SAMPLE_NAMES, { kind: 'hidden' }, {});
      expect(el.textContent).toContain(SIGNOFF_NOTE);
      act(() => root!.unmount());
    }
  });
});

describe('the plan line (D5)', () => {
  it('one line, with the plan link for the owner only', () => {
    const owner = renderToStaticMarkup(h(PlanLine, { line: INDUSTRY_PLAN_LINE, owner: true }));
    expect(owner).toContain('Compliance checks and sign-off are on the Individual plan and above.');
    expect(owner).toContain(`href="${PLAN_HREF}"`);
    expect(owner).toContain('Choose a plan');
    const reviewer = renderToStaticMarkup(h(PlanLine, { line: INDUSTRY_PLAN_LINE_REVIEWER, owner: false }));
    expect(reviewer).not.toContain('href=');
  });

  it('the review page says it below Individual; the reviews list hides, since the view says it once', async () => {
    api.reviewGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE, 'plan_required'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1' }));
    await flush();
    expect(el.querySelector('[data-plan-line]')!.textContent).toBe(`${INDUSTRY_PLAN_LINE} Choose a plan`);
    act(() => root!.unmount());
    api.reviewGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE_REVIEWER, 'plan_required'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_1', reviewer: true }));
    await flush();
    expect(el.querySelector('[data-plan-line]')!.textContent).toBe(INDUSTRY_PLAN_LINE_REVIEWER);
    act(() => root!.unmount());
    api.reviewsList.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE, 'plan_required'));
    await mount(h(ReviewsList, { fleetId: 'f1' }));
    await flush();
    expect(el.textContent).toBe('');
  });

  it('Industry checks and an agent’s review show the line instead of the rows', async () => {
    const { IndustryChecksBody } = await import('@/components/audit/IndustryChecks');
    const { AgentReview } = await import('@/components/agent/AgentReview');
    const { SAMPLE_PACKS } = await import('@/app/dev/industry/sample');
    api.reviewsList.mockResolvedValue({ fleetId: SAMPLE_PACKS.fleetId, reviews: [], limit: 50 });
    const read = vi.fn(async () => ({ ok: false as const, kind: 'plan' as const, error: INDUSTRY_PLAN_LINE }));
    await mount(h(IndustryChecksBody, { fleetId: SAMPLE_PACKS.fleetId, load: { kind: 'ok', data: SAMPLE_PACKS }, onRetry: () => {}, onPacks: () => {}, read }));
    await flush();
    expect(el.querySelector('[data-plan-line]')!.textContent).toBe(`${INDUSTRY_PLAN_LINE} Choose a plan`);
    act(() => root!.unmount());
    await mount(h(AgentReview, { fleetId: 'f1', agentId: 'a1', packId: 'insurance', preview: { ok: false, kind: 'plan', error: INDUSTRY_PLAN_LINE_REVIEWER }, reviewer: true }));
    expect(el.querySelector('[data-plan-line]')!.textContent).toBe(INDUSTRY_PLAN_LINE_REVIEWER);
  });
});

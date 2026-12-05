// @vitest-environment happy-dom
// Change detection (industry checks Phase 3), on the dashboard: the engine's
// `changed` read on its own (an older engine or a bad shape shows nothing new
// and never fails the reply), and each state rendered on the Industry checks
// table, an agent's review and a review's page. A gap never reads as "no change".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { readChangeWatch, readPackStatus, readReviewDetail, reviewsList } = await import('@/lib/whiteroom/client');
const { CHANGE_LIMITS, CHANGE_REASON, GAP_REASON, REQUIRED_REASON, TOOLS_NOT_COMPARED, TOOLS_NOT_COMPARED_WHY, changeReasonText } = await import('@/lib/reviews');
const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { ReviewBody } = await import('@/components/agent/AgentReview');
const { ReviewBodyView } = await import('@/components/audit/Reviews');
const { SAMPLE_WATCHES, sampleReview, sampleStatus, sampleView, withChanges } = await import('@/app/dev/industry/sample');
const { REVIEW_STATES, SAMPLE_REVIEWS } = await import('@/app/dev/industry/review-samples');

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const text = () => el.textContent ?? '';
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.unstubAllGlobals(); });

const BANNED = /certif|complian|meets/i;

describe('reading `changed`', () => {
  it('keeps a good one, and reads anything else as nothing to show', () => {
    expect(readChangeWatch(SAMPLE_WATCHES.changed)).toEqual(SAMPLE_WATCHES.changed);
    expect(readChangeWatch(SAMPLE_WATCHES['not-recorded'])).toEqual(SAMPLE_WATCHES['not-recorded']);
    // An engine before notRecorded: no span.
    const { notRecorded: _, ...older } = SAMPLE_WATCHES['no-change'];
    expect(readChangeWatch(older)).toEqual({ ...older, notRecorded: null });
    for (const bad of [undefined, null, 'x', [], { ...SAMPLE_WATCHES.changed, toolsCompared: 'yes' }, { ...SAMPLE_WATCHES.changed, changedAt: 'soon' },
      { ...SAMPLE_WATCHES.changed, reasons: [{ reason: 1 }] }, { ...SAMPLE_WATCHES.changed, notRecorded: { from: 'x' } }]) expect(readChangeWatch(bad)).toBeNull();
    // A reason or gap this build doesn't know is kept, and reads in general words.
    const newer = { ...SAMPLE_WATCHES.changed, reasons: [{ reason: 'prompt_changed', firstSeenAt: '2026-12-05T09:15:00.000Z' }], notCheckedReason: 'something_new' };
    expect(readChangeWatch(newer)).toMatchObject({ reasons: [{ reason: 'prompt_changed' }], notCheckedReason: 'something_new' });
    expect(changeReasonText('prompt_changed')).toBe('Something about its calls changed since the sign-off.');
  });

  it('an older engine (no `changed`) or a bad one never fails review_get, pack_status or reviews_list', async () => {
    const D = REVIEW_STATES.approved;
    expect(readReviewDetail(D)!.changed).toBeNull();
    expect(readReviewDetail({ ...D, changed: { bogus: true } })!.changed).toBeNull();
    expect(readReviewDetail({ ...D, changed: SAMPLE_WATCHES.changed })!.changed).toEqual(SAMPLE_WATCHES.changed);
    const st = sampleStatus();
    const noField = { ...st, agents: { ...st.agents, items: st.agents.items.map(({ changed: _, ...a }) => a) } };
    expect(readPackStatus(noField)!.agents.items.every((a) => a.changed === null)).toBe(true);
    const withOne = { ...st, agents: { ...st.agents, items: st.agents.items.map((a, i) => ({ ...a, changed: i === 0 ? SAMPLE_WATCHES.changed : 'junk' })) } };
    expect(readPackStatus(withOne)!.agents.items.map((a) => a.changed)).toEqual([SAMPLE_WATCHES.changed, ...st.agents.items.slice(1).map(() => null)]);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ fleetId: 'sample-fleet', reviews: SAMPLE_REVIEWS.map((r, i) => ({ ...r, ...(i === 0 && { changed: SAMPLE_WATCHES['not-checked'] }) })), limit: 50 })));
    const list = await reviewsList('sample-fleet');
    expect(list.reviews.map((r) => r.changed)).toEqual([SAMPLE_WATCHES['not-checked'], ...SAMPLE_REVIEWS.slice(1).map(() => null)]);
  });
});

describe('the words', () => {
  it('say each reason as Review required does, plainly, and never claim more', () => {
    expect(CHANGE_REASON).toEqual({
      model_changed: 'It used a model it didn’t use at sign-off.',
      tools_changed: 'The tools it’s offered changed.',
      tool_key_changed: 'Its tools were read with a new key, so they can’t be compared.',
    });
    for (const r of Object.keys(CHANGE_REASON) as Array<keyof typeof CHANGE_REASON>) expect(REQUIRED_REASON[r]).toBe(CHANGE_REASON[r]);
    for (const w of [...Object.values(CHANGE_REASON), ...Object.values(GAP_REASON), TOOLS_NOT_COMPARED, TOOLS_NOT_COMPARED_WHY, CHANGE_LIMITS]) expect(w).not.toMatch(BANNED);
    expect(CHANGE_LIMITS).toBe('Checked every 15 minutes. A reordered tool list reads as a change.');
  });
});

describe('the Industry checks table', () => {
  it('shows nothing new without `changed` (an older engine or the flag off)', async () => {
    await mount(h(IndustryStatus, { view: sampleView() }));
    expect(el.querySelector('[data-change-cell]')).toBeNull();
    expect(text()).not.toContain('Since sign-off');
    expect(text()).not.toContain(CHANGE_LIMITS);
  });

  it('shows each agent’s change, gap or check, and the limits once', async () => {
    await mount(h(IndustryStatus, { view: withChanges(sampleView()) }));
    const t = text();
    expect(t).toContain('Since sign-off');
    expect(t).toMatch(/Changed since sign-off, Dec 5, 2026/);
    expect(t).toContain(CHANGE_REASON.model_changed);
    expect(t).toContain(CHANGE_REASON.tools_changed);
    expect(t).toMatch(/Not checked since Dec 5/);
    expect(t).toMatch(/Calls weren’t recorded from Dec 4.* to Dec 4/);
    expect(t).toContain(TOOLS_NOT_COMPARED);
    expect(t).toContain('No change seen');
    expect(t.split(CHANGE_LIMITS)).toHaveLength(2);
    // A gap never reads as "No change seen": only the agents with neither a change nor a gap do.
    const cells = [...el.querySelectorAll('[data-change-cell]')].map((c) => c.textContent ?? '');
    expect(cells.filter((c) => c.includes('No change seen'))).toHaveLength(1);
    // Tools not compared: only the model is, so it says so.
    expect(cells.filter((c) => c.includes('No model change seen') && c.includes(TOOLS_NOT_COMPARED))).toHaveLength(1);
    for (const c of cells) if (/Not checked since|weren’t recorded|Changed since/.test(c)) expect(c).not.toContain('No change seen');
    expect(t).not.toMatch(BANNED);
  });
});

describe('an agent’s review', () => {
  it('shows the change with its reasons; nothing without `changed`', async () => {
    await mount(h(ReviewBody, { agentId: 'claims-intake', view: sampleReview('claims-intake') }));
    expect(el.querySelector('[data-change-lines]')).toBeNull();
    act(() => root!.unmount());
    await mount(h(ReviewBody, { agentId: 'claims-intake', view: withChanges(sampleReview('claims-intake')) }));
    const box = el.querySelector('[data-change-lines]')!.textContent!;
    expect(box).toMatch(/Changed since sign-off, Dec 5, 2026/);
    expect(box).toContain(CHANGE_REASON.model_changed);
    expect(box).toContain(CHANGE_LIMITS);
    expect(box).not.toContain('Last checked');
  });

  it('a gap reads Not checked since, with why', async () => {
    await mount(h(ReviewBody, { agentId: 'renewals', view: withChanges(sampleReview('renewals')) }));
    const box = el.querySelector('[data-change-lines]')!.textContent!;
    expect(box).toMatch(/Not checked since Dec 5/);
    expect(box).toContain(GAP_REASON.timed_out);
    expect(box).not.toMatch(/No change/);
  });
});

describe('a review’s page', () => {
  const page = async (state: keyof typeof REVIEW_STATES) => {
    await mount(h(ReviewBodyView, { detail: REVIEW_STATES[state], role: 'owner', now: new Date('2026-12-05T15:00:00Z') }));
    return el.querySelector('[data-change-lines]')?.textContent ?? null;
  };

  it('changed: the date, the reasons, Review required, and when it was last checked', async () => {
    const box = (await page('changed'))!;
    expect(box).toMatch(/Changed since sign-off, Dec 5, 2026/);
    expect(box).toContain(CHANGE_REASON.tools_changed);
    expect(box).toMatch(/Last checked Dec 5/);
    expect(text()).toContain('Review required');
  });

  it('not checked since: the time and why, never "no change"', async () => {
    const box = (await page('not-checked'))!;
    expect(box).toMatch(/Not checked since Dec 5.*\./);
    expect(box).toContain(GAP_REASON.timed_out);
    expect(box).not.toMatch(/No change/);
  });

  it('calls not recorded: their span', async () => {
    expect(await page('not-recorded')).toMatch(/Calls weren’t recorded from Dec 4.* to Dec 4.*, so they weren’t compared\./);
  });

  it('tools not compared: says so, and why', async () => {
    const box = (await page('tools-not-compared'))!;
    expect(box).toContain(`${TOOLS_NOT_COMPARED} ${TOOLS_NOT_COMPARED_WHY}`);
  });

  it('every other state, and an older engine, show nothing new', async () => {
    for (const s of ['approved', 'review-required', 'not-signed-off'] as const) {
      expect(await page(s)).toBeNull();
      act(() => root!.unmount());
    }
    expect(Object.values(GAP_REASON).every((w) => !BANNED.test(w))).toBe(true);
  });
});

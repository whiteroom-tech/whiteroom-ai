// @vitest-environment happy-dom
// A reviewer's views (Rev 10, N7), rendered: Audit › Industry checks offers
// only the packs the fleet has on (pack_status's answer), follows the
// address's `pack`, and shows the server's words when it isn't a reviewer;
// Settings › Reviewers lists, adds and removes, and says when it can't load.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = vi.hoisted(() => ({
  replace: vi.fn(),
  reviewersView: vi.fn(),
  addReviewer: vi.fn(),
  dropReviewer: vi.fn(),
  fleetsIReview: vi.fn(),
  fleet: 'f1' as string | null,
}));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: m.replace }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: m.fleet ? 'authenticated' : 'unauthenticated', fleetId: m.fleet }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/reviewer-actions', () => ({
  reviewersView: m.reviewersView, addReviewer: m.addReviewer, dropReviewer: m.dropReviewer, fleetsIReview: m.fleetsIReview,
}));
// Two packs in the catalog: the reviewer is offered only the one the fleet has on.
vi.mock('@/lib/sandbox/industry/recommend', () => ({
  INDUSTRY_CATALOG: { packs: [{ id: 'insurance', name: 'Insurance' }, { id: 'ria', name: 'RIA' }] },
}));

const { ReviewerIndustryView } = await import('@/components/audit/IndustryChecks');
const { ReviewersSection } = await import('@/components/settings/ReviewersSection');
const { sampleView } = await import('@/app/dev/industry/sample');
type View = import('@/lib/pack-actions').PackStatusView;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const rerender = (node: React.ReactElement) => act(async () => { root!.render(node); });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = (b: Element | undefined) => act(async () => { (b as HTMLElement).click(); });
const choose = async (select: HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(() => {
  m.fleet = 'f1';
  m.replace.mockReset();
  m.reviewersView.mockReset().mockResolvedValue({
    ok: true,
    reviewers: [{ userId: 'mate', email: 'mate@example.com', name: 'Mate', grantedAt: '2026-12-01T00:00:00.000Z', eligible: true }],
    candidates: [{ userId: 'pal', email: 'pal@example.com', name: null }],
  });
  m.addReviewer.mockReset().mockResolvedValue({ ok: true });
  m.dropReviewer.mockReset().mockResolvedValue({ ok: true });
  m.fleetsIReview.mockReset().mockResolvedValue({ ok: true, fleets: [], listed: 0, total: 0 });
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

const onlyInsurance = (fleetId: string, packId: string): Promise<View> => Promise.resolve(packId === 'insurance'
  ? { ...sampleView({ fleetId }), reviewer: true }
  : { ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' });

describe('a reviewer’s Industry checks', () => {
  it('asks pack_status for each pack and offers only the ones the fleet has on', async () => {
    const read = vi.fn(onlyInsurance);
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read }));
    await flush();
    expect(read.mock.calls.map((c) => c[1]).sort()).toEqual(['insurance', 'ria']);
    expect(text()).toContain('evaluated');
    expect([...el.querySelectorAll('button, [role="radio"]')].some((b) => b.textContent === 'RIA')).toBe(false);
  });

  it('asks only the packs the deployment offers, when that is known', async () => {
    const read = vi.fn(onlyInsurance);
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, offered: ['insurance', 'example_unknown'], read }));
    await flush();
    expect(read.mock.calls.map((c) => c[1])).toEqual(['insurance']);
    expect(text()).toContain('evaluated');
  });

  it('a pack the engine doesn’t offer (pack_not_offered) is left out: no banner, no picker, no refusal words', async () => {
    const read = vi.fn(async (fleetId: string, packId: string): Promise<View> => (packId === 'insurance'
      ? { ...sampleView({ fleetId }), reviewer: true }
      : { ok: false, kind: 'unavailable', error: 'This industry isn’t available.', notOffered: true }));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read }));
    await flush();
    expect(text()).toContain('evaluated');
    expect(text()).not.toContain('Couldn’t load');
    expect([...el.querySelectorAll('button, [role="radio"]')].some((b) => b.textContent === 'RIA')).toBe(false);
    // Nothing on but an unoffered pack: the server's own words for the other, never "isn't available".
    act(() => root?.unmount()); el.remove();
    const words = 'Compliance checks aren’t on for this fleet.';
    const none = vi.fn(async (_f: string, packId: string): Promise<View> => (packId === 'insurance'
      ? { ok: false, kind: 'unavailable', error: 'This industry isn’t available.', notOffered: true }
      : { ok: false, kind: 'hidden', error: words }));
    await mount(h(ReviewerIndustryView, { fleetId: 'f8', asked: null, read: none }));
    await flush();
    expect(text()).toContain(words);
    expect(text()).not.toContain('This industry isn’t available.');
  });

  it('says the address’s pack isn’t turned on, instead of showing another', async () => {
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: 'ria', read: vi.fn(onlyInsurance) }));
    await flush();
    expect(text()).toContain('RIA isn’t turned on for this fleet.');
    expect(text()).not.toContain('evaluated');
    // The pack that is on is offered to pick.
    const ins = [...el.querySelectorAll('button, [role="radio"]')].find((b) => b.textContent === 'Insurance') as HTMLElement;
    await click(ins);
    expect(m.replace).toHaveBeenCalledWith('/compliance?fleet=f9&pack=insurance');
  });

  it('says one pack couldn’t load, with Try again for it, beside the view of the other', async () => {
    const read = vi.fn(async (fleetId: string, packId: string): Promise<View> => (packId === 'insurance'
      ? { ...sampleView({ fleetId }), reviewer: true }
      : { ok: false, kind: 'error', error: 'Couldn’t load the compliance checks. Try again.' }));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read }));
    await flush();
    expect(text()).toContain('Couldn’t load the RIA checks.');
    expect(text()).toContain('evaluated');
    read.mockImplementation(async (fleetId: string) => ({ ...sampleView({ fleetId }), reviewer: true }) as View);
    await click(button('Try again'));
    await flush();
    // Only the failed pack is read again.
    expect(read.mock.calls.slice(2).map((c) => c[1])).toEqual(['ria']);
    expect(text()).not.toContain('Couldn’t load the RIA checks.');
  });

  it('says the address’s pack couldn’t load rather than showing another one', async () => {
    const read = vi.fn(async (fleetId: string, packId: string): Promise<View> => (packId === 'insurance'
      ? { ...sampleView({ fleetId }), reviewer: true }
      : { ok: false, kind: 'error', error: 'Couldn’t load the compliance checks. Try again.' }));
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: 'ria', read }));
    await flush();
    expect(text()).toContain('Couldn’t load the RIA checks.');
    expect(text()).not.toContain('isn’t turned on');
    expect(text()).not.toContain('evaluated');
  });

  it('follows the address’s pack, and the chooser changes the address', async () => {
    const read = vi.fn(async (fleetId: string) => ({ ...sampleView({ fleetId }), reviewer: true }) as View);
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: 'insurance', read }));
    await flush();
    const ria = [...el.querySelectorAll('button, [role="radio"]')].find((b) => b.textContent === 'RIA') as HTMLElement;
    expect(ria).toBeTruthy();
    await click(ria);
    expect(m.replace).toHaveBeenCalledWith('/compliance?fleet=f9&pack=ria');
    // The address changing is what moves the view; no new reads are needed.
    const calls = read.mock.calls.length;
    await rerender(h(ReviewerIndustryView, { fleetId: 'f9', asked: 'ria', read }));
    expect(read.mock.calls.length).toBe(calls);
  });

  it('shows the server’s words when the viewer isn’t a reviewer, or the owner must open the fleet again', async () => {
    const words = 'The fleet’s owner needs to open this fleet again before reviewers can read it.';
    await mount(h(ReviewerIndustryView, { fleetId: 'f9', asked: null, read: vi.fn(async (): Promise<View> => ({ ok: false, kind: 'hidden', error: words })) }));
    await flush();
    expect(text()).toContain(words);
    expect(button('Try again')).toBeUndefined();
  });
});

describe('Settings › Reviewers', () => {
  it('lists the owner’s reviewers, adds one picked from the organization and removes one', async () => {
    await mount(h(ReviewersSection));
    await flush();
    expect(text()).toContain('Mate (mate@example.com)');
    await choose(el.querySelector('select[aria-label="Add a reviewer"]') as HTMLSelectElement, 'pal');
    await click(button('Add reviewer'));
    await flush();
    expect(m.addReviewer).toHaveBeenCalledWith('f1', 'pal');
    await click(button('Remove'));
    await flush();
    expect(m.dropReviewer).toHaveBeenCalledWith('f1', 'mate');
    // Read again after each change.
    expect(m.reviewersView).toHaveBeenCalledTimes(3);
  });

  it('says why a change was refused', async () => {
    m.addReviewer.mockResolvedValue({ ok: false, error: 'A reviewer must be a member of your organization.' });
    await mount(h(ReviewersSection));
    await flush();
    await choose(el.querySelector('select[aria-label="Add a reviewer"]') as HTMLSelectElement, 'pal');
    await click(button('Add reviewer'));
    await flush();
    expect(text()).toContain('A reviewer must be a member of your organization.');
  });

  it('shows an error line, with Try again, when the reviewers can’t load, instead of vanishing', async () => {
    m.reviewersView.mockResolvedValueOnce({ ok: false, kind: 'failed', error: 'Couldn’t load the reviewers. Try again.' });
    await mount(h(ReviewersSection));
    await flush();
    expect(text()).toContain('Couldn’t load the reviewers.');
    await click(button('Try again'));
    await flush();
    expect(text()).toContain('Mate (mate@example.com)');
  });

  it('hides for a non-owner who reviews nothing, and lists the fleets a reviewer reviews', async () => {
    m.reviewersView.mockResolvedValue({ ok: false, kind: 'denied', error: 'Only this fleet’s owner can change its controls and settings.' });
    await mount(h(ReviewersSection));
    await flush();
    expect(text()).toBe('');
    act(() => root!.unmount());
    m.fleet = null;
    m.fleetsIReview.mockResolvedValue({ ok: true, fleets: [{ fleetId: 'f9', owner: 'Owner', ownerMustReopen: true }], listed: 1, total: 1 });
    await mount(h(ReviewersSection));
    await flush();
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/compliance?fleet=f9');
    expect(text()).toContain('The owner needs to open this fleet again');
    expect(text()).not.toContain('Showing');
  });

  it('says when the list of fleets you review was cut', async () => {
    m.fleet = null;
    m.fleetsIReview.mockResolvedValue({ ok: true, fleets: [{ fleetId: 'f9', owner: 'Owner', ownerMustReopen: false }], listed: 50, total: 73 });
    await mount(h(ReviewersSection));
    await flush();
    expect(text()).toContain('Showing 50 of 73.');
  });

  it('says when the fleets you review can’t load', async () => {
    m.fleet = null;
    m.fleetsIReview.mockResolvedValue({ ok: false, error: 'Couldn’t load the fleets you review.' });
    await mount(h(ReviewersSection));
    await flush();
    expect(text()).toContain('Couldn’t load the fleets you review.');
  });
});

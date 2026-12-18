// @vitest-environment happy-dom
// Rev 8 step 3: Compliance checks at /compliance. One address builder for
// every link; the owner's page follows the address's pack; a bad review id
// gets the existing "not found", never the list or another review; a fleet
// named in the address is only asked about, never shown in place of a
// refusal; the page and its refusals say "Compliance checks".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, Suspense, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ search: '' }));
const auth = vi.hoisted(() => ({ value: { status: 'authenticated', fleetId: 'f1', needs: null } as Record<string, unknown> }));
const api = vi.hoisted(() => ({ read: vi.fn(), reviewGet: vi.fn(), packsGet: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => auth.value }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: api.read }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  // No evidence framework is offered in these tests: a reviewer's probe for one gets no answer.
  evidenceGet: async () => { throw new Error('not offered'); },
  reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }),
  reviewGet: api.reviewGet,
  packsGet: api.packsGet,
  toolTagsGet: async (fleetId: string) => ({ fleetId, tags: [] }),
  toolsSeen: async () => [],
}));

const { complianceHref, complianceWords, reviewerIndustryHref } = await import('@/lib/packs');
const { reviewPageHref } = await import('@/lib/reviews');
const { default: CompliancePage, metadata } = await import('@/app/(citadel)/compliance/page');
const { IndustryChecksView, IndustryChecksBody } = await import('@/components/audit/IndustryChecks');
const { forgetPacks } = await import('@/hooks/usePacks');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');

const TWO = { ...SAMPLE_PACKS, fleetId: 'f1', available: [...SAMPLE_PACKS.available, { id: 'ria', version: 1, name: 'Advisers' }] };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
let el: HTMLDivElement;
let root: Root;
const render = async (node: ReactElement) => { await act(async () => { root.render(node); }); await flush(); };
const text = () => el.textContent ?? '';
beforeEach(() => {
  forgetPacks(); nav.search = ''; auth.value = { status: 'authenticated', fleetId: 'f1', needs: null };
  for (const f of Object.values(api)) f.mockReset();
  api.read.mockImplementation(async () => sampleView());
  api.packsGet.mockResolvedValue({ ...SAMPLE_PACKS, fleetId: 'f1' });
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); });

describe('the address builder', () => {
  it('builds every form of the address with URLSearchParams', () => {
    expect(complianceHref()).toBe('/compliance');
    expect(complianceHref({})).toBe('/compliance');
    expect(complianceHref({ pack: 'insurance' })).toBe('/compliance?pack=insurance');
    expect(complianceHref({ fleet: 'f9', pack: 'insurance' })).toBe('/compliance?fleet=f9&pack=insurance');
    expect(complianceHref({ review: 'rv_1' })).toBe('/compliance?review=rv_1');
    expect(complianceHref({ pack: 'p', fleet: 'f', review: 'r' })).toBe('/compliance?review=r&fleet=f&pack=p');
    // Empty or missing values are left out, never written as "undefined".
    expect(complianceHref({ pack: '', fleet: null, review: undefined })).toBe('/compliance');
  });

  it('encodes values, so one can never add another parameter or leave the page', () => {
    const href = complianceHref({ fleet: 'f9&review=x', review: 'a/../b#c' });
    expect(href.startsWith('/compliance?')).toBe(true);
    const sp = new URLSearchParams(href.split('?')[1]);
    expect(sp.getAll('fleet')).toEqual(['f9&review=x']);
    expect(sp.getAll('review')).toEqual(['a/../b#c']);
  });

  it('is what the reviewer’s, the review’s and the back links use', () => {
    expect(reviewerIndustryHref('f9')).toBe('/compliance?fleet=f9');
    expect(reviewerIndustryHref('f9', 'insurance')).toBe('/compliance?fleet=f9&pack=insurance');
    expect(reviewPageHref('rv_1')).toBe('/compliance?review=rv_1');
    expect(reviewPageHref('rv_1', 'f9')).toBe('/compliance?review=rv_1&fleet=f9');
  });

  it('says the page’s name in the engine’s own refusals', () => {
    expect(complianceWords('Industry checks need this fleet’s audit trail on the sequenced writer.')).toBe('Compliance checks need this fleet’s audit trail on the sequenced writer.');
    expect(complianceWords('This fleet isn’t saved, so it can’t have industry checks.')).toBe('This fleet isn’t saved, so it can’t have compliance checks.');
    expect(complianceWords('Nothing changed.')).toBe('Nothing changed.');
  });
});

describe('/compliance', () => {
  it('is the existing screen, titled Compliance checks, with no Audit switch', async () => {
    expect(metadata.title).toBe('Compliance checks');
    const page = CompliancePage() as ReactElement<{ children: ReactElement }>;
    expect(page.type).toBe(Suspense);
    expect(page.props.children.type).toBe(IndustryChecksView);
    await render(h(IndustryChecksView));
    expect(el.querySelector('h1')?.textContent).toContain('Compliance checks');
    expect(text()).not.toContain('Audit trail');
    expect(text()).not.toMatch(/Industry checks/i);
    // The same figures as before: the agent table, the four questions and the reviews.
    expect(text()).toContain('agents evaluated');
    expect(el.querySelector('section[aria-label="By question"]')).not.toBeNull();
    expect(text()).toContain('agent-7f3');
  });

  // Two packs on (insurance and ria); `askedPack` is the address's `pack`.
  const body = (askedPack: string | null) => h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...TWO, on: [...TWO.on, { packId: 'ria', packVersion: 1, turnedOnAt: TWO.on[0].turnedOnAt, turnedOnBy: 'user:sample' }] } }, askedPack, onRetry: vi.fn(), onPacks: vi.fn() });

  it('opens the address’s pack for the owner, and the first one on when the address names none or one not shipped', async () => {
    await render(body('ria'));
    expect(api.read).toHaveBeenLastCalledWith('f1', 'ria', undefined, true, true);
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render(body('nope'));
    expect(api.read).toHaveBeenLastCalledWith('f1', 'insurance', undefined, true, true);
    await act(async () => { root.unmount(); }); root = createRoot(el);
    await render(body(null));
    expect(api.read).toHaveBeenLastCalledWith('f1', 'insurance', undefined, true, true);
  });

  it('follows a new pack in the address while the page stays open', async () => {
    await render(body('ria'));
    expect(api.read).toHaveBeenLastCalledWith('f1', 'ria', undefined, true, true);
    await render(body('insurance'));
    expect(api.read).toHaveBeenLastCalledWith('f1', 'insurance', undefined, true, true);
  });

  it('a malformed review id: the existing “not found”, nothing asked, never the list', async () => {
    nav.search = 'review=..%2Fx%3Fy';
    await render(h(IndustryChecksView));
    expect(text()).toContain('There’s no such review in this fleet.');
    expect(api.reviewGet).not.toHaveBeenCalled();
    expect(text()).not.toContain('agent-7f3');
    expect(el.querySelector('a.wr-crumb')?.getAttribute('href')).toBe('/compliance');
  });

  it('an unknown review id: asked once, and the engine’s “not found” shown', async () => {
    const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
    api.reviewGet.mockRejectedValue(new WhiteRoomApiError('HTTP 404', 404, undefined, 'review_not_found'));
    nav.search = 'review=rv_missing';
    await render(h(IndustryChecksView));
    expect(api.reviewGet).toHaveBeenCalledWith('f1', 'rv_missing');
    expect(text()).toContain('There’s no such review in this fleet.');
  });

  it('a fleet in the address the viewer may not read: the server’s refusal, never the session fleet’s data', async () => {
    api.read.mockImplementation(async (fleetId: string) => (fleetId === 'fC'
      ? { ok: false, kind: 'hidden', error: 'You don’t review this fleet.' }
      : sampleView()));
    nav.search = 'fleet=fC&pack=insurance';
    await render(h(IndustryChecksView));
    // Only fleet C is asked about; the session's own fleet (f1) isn't read or shown in its place.
    expect(api.read.mock.calls.every(([f]) => f === 'fC')).toBe(true);
    expect(api.packsGet).not.toHaveBeenCalled();
    expect(text()).toContain('You don’t review this fleet.');
    expect(text()).not.toContain('agent-7f3');
    expect(el.querySelector('h1')?.textContent).toContain('Compliance checks');
  });

  it('a reviewer’s review with a malformed id: not found, with the back link naming their fleet', async () => {
    nav.search = 'fleet=f9&review=%3Cscript%3E';
    await render(h(IndustryChecksView));
    expect(text()).toContain('There’s no such review in this fleet.');
    expect(api.reviewGet).not.toHaveBeenCalled();
    expect(el.querySelector('a.wr-crumb')?.getAttribute('href')).toBe('/compliance?fleet=f9');
  });
});

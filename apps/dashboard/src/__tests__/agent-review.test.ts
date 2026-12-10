// @vitest-environment happy-dom
// One agent's review (Industry checks, Phase 1): loading, couldn't load with
// Try again, "Agent not found", hidden, a reply dropped after a switch, and
// the agent page's ?view=review route.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ search: 'view=review&pack=insurance', agentId: 'renewals' }));
const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/agents/renewals',
  useSearchParams: () => new URLSearchParams(nav.search), useParams: () => ({ agentId: nav.agentId }),
}));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1', resetSession: vi.fn() }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: read }));
const packsGet = vi.hoisted(() => vi.fn());
const agentFootprint = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), packsGet, agentFootprint, reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }) }));
// The agent page's usual view isn't under test here.
vi.mock('@/components/agent/AgentDetail', () => ({ AgentDetail: () => 'agent detail' }));

const { AgentReview } = await import('@/components/agent/AgentReview');
const { sampleReview, SAMPLE_PACKS } = await import('@/app/dev/industry/sample');
const { SAMPLE_FOOTPRINT } = await import('@/app/dev/industry/review-samples');
type View = import('@/lib/pack-actions').PackStatusView;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const review = (agentId: string) => h(AgentReview, { fleetId: 'f1', agentId, packId: 'insurance' });

beforeEach(async () => {
  (await import('@/hooks/usePacks')).forgetPacks();
  read.mockReset(); nav.search = 'view=review&pack=insurance'; nav.agentId = 'renewals';
  packsGet.mockReset().mockImplementation(async (fleetId: string) => ({ ...SAMPLE_PACKS, fleetId }));
  agentFootprint.mockReset().mockImplementation(async (fleetId: string, agentId: string) => ({ ...SAMPLE_FOOTPRINT, fleetId, agentId }));
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

describe('AgentReview', () => {
  it('shows loading until the reply lands, then the review for that agent', async () => {
    let land: (v: View) => void = () => {};
    read.mockImplementation(() => new Promise<View>((r) => { land = r; }));
    await mount(review('renewals'));
    expect(text()).toContain('Loading the review…');
    await flush();
    expect(read).toHaveBeenCalledWith('f1', 'insurance', 'renewals');
    await act(async () => { land(sampleReview('renewals')); });
    expect(text()).toContain('Insurance review of Renewals');
  });

  it('says it couldn’t load, and Try again reads again', async () => {
    let land!: (v: ReturnType<typeof sampleReview>) => void;
    read.mockResolvedValueOnce({ ok: false, kind: 'error', error: 'x' }).mockReturnValueOnce(new Promise((r) => { land = r; }));
    await mount(review('renewals'));
    await flush();
    expect(text()).toContain('Couldn’t load the review.');
    await act(async () => { ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again') as HTMLButtonElement).click(); });
    // While the new read is out, the page says it is loading, not the old failure.
    expect(text()).toContain('Loading the review');
    expect(text()).not.toContain('Couldn’t load the review.');
    await act(async () => { land(sampleReview('renewals')); });
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Insurance review of Renewals');
  });

  it('says "Agent not found" for an id the engine doesn’t know, and shows a hidden reply’s words', async () => {
    read.mockResolvedValueOnce({ ok: false, kind: 'not_found', error: 'Agent not found.' });
    await mount(review('nobody'));
    await flush();
    expect(text()).toContain('Agent not found');
    expect(text()).toContain('There’s no agent called nobody in this fleet.');
    expect(text()).toContain('Back to Overview');
    act(() => root!.unmount());
    read.mockResolvedValueOnce({ ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' });
    await mount(review('renewals'));
    await flush();
    expect(text()).toContain('Compliance checks aren’t on for this fleet.');
  });

  it('drops a reply that lands after the page moved to another agent', async () => {
    const pending: Record<string, (v: View) => void> = {};
    read.mockImplementation((_f: string, _p: string, agentId: string) => new Promise<View>((r) => { pending[agentId] = r; }));
    await mount(review('renewals'));
    await flush();
    await act(async () => { root!.render(review('claims-intake')); });
    await flush();
    await act(async () => { pending.renewals(sampleReview('renewals')); });
    expect(text()).not.toContain('Renewals');
    await act(async () => { pending['claims-intake'](sampleReview('claims-intake')); });
    expect(text()).toContain('Insurance review of Claims intake');
  });
});

describe('a pack the engine doesn’t ship', () => {
  it('says the industry isn’t available, offers no Try again, and asks nothing of pack_status', async () => {
    await mount(h(AgentReview, { fleetId: 'f1', agentId: 'renewals', packId: 'not-a-pack' }));
    await flush();
    expect(text()).toContain('This industry isn’t available.');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('the agent page route', () => {
  it('/agents/[id]?view=review&pack=insurance renders the review', async () => {
    read.mockResolvedValue(sampleReview('renewals'));
    const { default: Page } = await import('@/app/(citadel)/agents/[agentId]/page');
    await mount(h(Page));
    await flush();
    expect(read).toHaveBeenCalledWith('f1', 'insurance', 'renewals');
    expect(text()).toContain('Insurance review of Renewals');
    expect(text()).not.toContain('agent detail');
    // Without the view the page is the agent page, unchanged.
    act(() => root!.unmount());
    nav.search = '';
    await mount(h(Page));
    expect(text()).toBe('agent detail');
  });
});

describe('the footprint on the agent’s review', () => {
  it('reads the owner’s footprint for this agent and shows it under "What does it touch"', async () => {
    read.mockResolvedValue(sampleReview('renewals'));
    await mount(review('renewals'));
    await flush();
    expect(agentFootprint).toHaveBeenCalledWith('f1', 'renewals', undefined);
    const html = el.innerHTML;
    const at = html.indexOf('data-footprint');
    expect(at).toBeGreaterThan(html.indexOf('What does it touch, and where does its data go?'));
    expect(at).toBeLessThan(html.indexOf('What can it not do alone?'));
  });

  it('reads nothing while Industry checks are off for the fleet, and hides on an older engine', async () => {
    packsGet.mockResolvedValue(null);
    await mount(review('renewals'));
    await flush();
    expect(agentFootprint).not.toHaveBeenCalled();
    act(() => root?.unmount());

    packsGet.mockReset().mockImplementation(async (fleetId: string) => ({ ...SAMPLE_PACKS, fleetId }));
    (await import('@/hooks/usePacks')).forgetPacks();
    const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
    agentFootprint.mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    read.mockResolvedValue(sampleReview('renewals'));
    await mount(review('renewals'));
    await flush();
    expect(text()).toContain('Insurance review of Renewals');
    expect(el.querySelector('[data-footprint]')).toBeNull();
  });
});

describe('a reviewer’s review (Rev 10, N7)', () => {
  it('opens a fleet the viewer reviews read-only: no packs list read, no Edit tools, links back name the fleet', async () => {
    read.mockResolvedValue({ ...sampleReview('renewals'), reviewer: true } as View);
    nav.search = 'view=review&pack=insurance&fleet=f9';
    const { default: Page } = await import('@/app/(citadel)/agents/[agentId]/page');
    await mount(h(Page));
    await flush();
    expect(read).toHaveBeenCalledWith('f9', 'insurance', 'renewals');
    expect(packsGet).not.toHaveBeenCalled();
    expect(text()).toContain('Insurance review of Renewals');
    expect(text()).not.toContain('Edit tools');
    // A reviewer reads the footprint on a review linked to the agent, which names the review; this page has none.
    expect(agentFootprint).not.toHaveBeenCalled();
    expect(el.querySelector('[data-footprint]')).toBeNull();
    const back = [...el.querySelectorAll('a')].filter((a) => a.textContent?.includes('Compliance checks'));
    expect(back.length).toBeGreaterThan(0);
    for (const a of back) expect(a.getAttribute('href')).toBe('/compliance?fleet=f9&pack=insurance');
  });

  it('keeps the owner’s view when the address names the session’s own fleet', async () => {
    read.mockResolvedValue(sampleReview('renewals'));
    nav.search = 'view=review&pack=insurance&fleet=f1';
    const { default: Page } = await import('@/app/(citadel)/agents/[agentId]/page');
    await mount(h(Page));
    await flush();
    expect(packsGet).toHaveBeenCalled();
    expect(text()).toContain('Edit tools');
  });
});

describe('the link to the industry test', () => {
  it('sits beside "not checked yet" for the owner, and opens the test set up for this agent', async () => {
    read.mockResolvedValue(sampleReview('claims-intake'));
    await mount(review('claims-intake'));
    await flush();
    const link = el.querySelector('[data-industry-test-link]');
    if (!text().includes('not checked yet')) { expect(link).toBeNull(); return; }
    expect(link?.textContent).toBe('Run the industry test');
    expect(link?.getAttribute('href')).toMatch(/^\/sandbox\/practice\?agent=claims-intake&industry=insurance/);
  });

  it('is not shown to a reviewer', async () => {
    read.mockResolvedValue({ ...sampleReview('claims-intake'), reviewer: true } as View);
    await mount(review('claims-intake'));
    await flush();
    expect(el.querySelector('[data-industry-test-link]')).toBeNull();
  });
});

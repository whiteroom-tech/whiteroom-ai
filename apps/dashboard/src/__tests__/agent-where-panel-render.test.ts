// @vitest-environment happy-dom
// Agent page › Setup › Where it operates, mounted (regulations by agent spec
// Rev 1.4, 7.1 and 7.6): one read and only when a pack is on, the panel going
// away when packs turn off, the retry, a read or a save that lands after the
// page moved to another agent being dropped, the review's Change link
// (#where-it-operates) opening Setup and scrolling, and Setup's closed row
// following the panel. Agents and fleets here are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ agentJurisdictionsGet: vi.fn(), agentJurisdictionsSet: vi.fn() }));
const packs = vi.hoisted(() => ({ load: { kind: 'loading' } as unknown }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), ...api }));
vi.mock('@/hooks/usePacks', () => ({ usePacks: () => ({ load: packs.load, retry: () => {}, set: () => {} }) }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));

const { AgentWherePanel, STALE_NOTE } = await import('@/components/identity/AgentWherePanel');
const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
type WhereLoad = import('@/components/identity/AgentWherePanel').WhereLoad;

const on = (fleetId = 'f1') => ({ kind: 'ok', data: { fleetId, available: [{ id: 'sample_pack', name: 'Sample pack' }], on: ['sample_pack'], tags: [] } });
const off = () => ({ kind: 'ok', data: { fleetId: 'f1', available: [{ id: 'sample_pack', name: 'Sample pack' }], on: [], tags: [] } });

/** A promise the test settles by hand, to order replies. */
function held<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const rerender = (node: React.ReactElement) => act(async () => { root!.render(node); });
const tick = () => new Promise<void>((r) => { setTimeout(r, 0); });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const panel = () => el.querySelector('#where-it-operates');
const now = () => panel()?.querySelector('[data-where-now]')?.textContent ?? null;
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = (b: Element | undefined | null) => act(async () => { (b as HTMLElement).click(); });
const stored = (agentId: string, codes: string[] | null, version: number) => ({ agentId, codes, version });

beforeEach(() => {
  api.agentJurisdictionsGet.mockReset();
  api.agentJurisdictionsSet.mockReset();
  packs.load = on();
  window.location.hash = '';
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.unstubAllGlobals(); });

describe('the panel’s one read', () => {
  it('moving through the state list adds nothing; only Add adds the chosen state', async () => {
    api.agentJurisdictionsGet.mockResolvedValue(stored('a1', ['US-NY'], 1));
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    const list = () => panel()!.querySelector('select') as HTMLSelectElement;
    const chips = () => [...panel()!.querySelectorAll('ul li')].map((li) => li.textContent ?? '');
    const choose = (code: string) => act(async () => { list().value = code; list().dispatchEvent(new Event('change', { bubbles: true })); });
    const before = chips().length;
    expect(button('Add')?.disabled).toBe(true);
    // A keyboard user passes other states on the way: each is a change, none is added.
    await choose('US-CA');
    await choose('US-CO');
    expect(chips().length).toBe(before);
    await click(button('Add'));
    expect(chips().length).toBe(before + 1);
    expect(chips().some((c) => c.includes('Colorado'))).toBe(true);
    expect(chips().some((c) => c.includes('California'))).toBe(false);
    expect(list().value).toBe('');
  });
  it('makes none while the packs list is loading, off, failed, or another fleet’s, and draws nothing', async () => {
    for (const load of [{ kind: 'loading' }, { kind: 'hidden' }, { kind: 'error' }, off(), on('f2')]) {
      packs.load = load;
      await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
      await flush();
      expect(panel()).toBeNull();
      act(() => root?.unmount()); el.remove();
    }
    expect(api.agentJurisdictionsGet).not.toHaveBeenCalled();
  });

  it('reads once when a pack is on, shows what is stored, and tells the page', async () => {
    api.agentJurisdictionsGet.mockResolvedValue(stored('a1', ['US-CO', 'US-NY'], 3));
    const seen: WhereLoad[] = [];
    const onLoad = (l: WhereLoad) => { seen.push(l); };
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1', onLoad }));
    await flush();
    expect(api.agentJurisdictionsGet).toHaveBeenCalledTimes(1);
    expect(api.agentJurisdictionsGet).toHaveBeenCalledWith('f1', 'a1');
    expect(now()).toBe('Colorado, New York');
    expect(seen.at(-1)).toEqual({ kind: 'ok', codes: ['US-CO', 'US-NY'], version: 3 });
    // Drawing again makes no second read.
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1', onLoad }));
    await flush();
    expect(api.agentJurisdictionsGet).toHaveBeenCalledTimes(1);
  });

  it('goes away when the fleet’s packs turn off, and reads again when one is back on', async () => {
    api.agentJurisdictionsGet.mockResolvedValue(stored('a1', ['US'], 2));
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(now()).toBe('Every US state');
    packs.load = off();
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(panel()).toBeNull();
    packs.load = on();
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(now()).toBe('Every US state');
    expect(api.agentJurisdictionsGet).toHaveBeenCalledTimes(2);
  });

  it('an older engine hides it; a failed read says so, and Try again reads once more', async () => {
    api.agentJurisdictionsGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(panel()).toBeNull();
    act(() => root?.unmount()); el.remove();

    api.agentJurisdictionsGet.mockReset();
    api.agentJurisdictionsGet.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503));
    api.agentJurisdictionsGet.mockResolvedValueOnce(stored('a1', null, 0));
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(panel()?.textContent).toContain('Couldn’t load. Try again.');
    expect(panel()?.querySelector('input')).toBeNull();
    await click(button('Try again'));
    await flush();
    expect(api.agentJurisdictionsGet).toHaveBeenCalledTimes(2);
    expect(now()).toBe('Not set');
  });
});

describe('replies that land late', () => {
  it('a read for the agent the page left is dropped: its places never show under the next agent', async () => {
    const first = held<ReturnType<typeof stored>>();
    api.agentJurisdictionsGet.mockImplementation((_f: string, agentId: string) => (agentId === 'a1' ? first.promise : Promise.resolve(stored('a2', ['US-TX'], 1))));
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a2' }));
    await flush();
    expect(now()).toBe('Texas');
    await act(async () => { first.resolve(stored('a1', ['US-NY'], 9)); });
    await flush();
    expect(now()).toBe('Texas');
  });

  it('a save that lands after the page moved on is dropped: the next agent keeps its own list, version and a working Save', async () => {
    const save = held<{ kind: 'saved'; codes: string[] | null; version: number }>();
    api.agentJurisdictionsGet.mockImplementation(async (_f: string, agentId: string) => (agentId === 'a1' ? stored('a1', ['US-NY'], 3) : stored('a2', ['US-TX'], 1)));
    api.agentJurisdictionsSet.mockImplementationOnce(() => save.promise);
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    await click(button('Clear'));
    expect(api.agentJurisdictionsSet).toHaveBeenCalledWith('f1', 'a1', null, 3);
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a2' }));
    await flush();
    expect(now()).toBe('Texas');
    await act(async () => { save.resolve({ kind: 'saved', codes: null, version: 0 }); });
    await flush();
    expect(now()).toBe('Texas');
    expect(panel()?.querySelector('[role=status]')).toBeNull();
    // The next agent's save goes out for that agent, at the version read for it.
    api.agentJurisdictionsSet.mockResolvedValueOnce({ kind: 'saved', codes: null, version: 0 });
    await click(button('Clear'));
    await flush();
    expect(api.agentJurisdictionsSet).toHaveBeenLastCalledWith('f1', 'a2', null, 1);
    expect(now()).toBe('Not set');
    expect(panel()?.querySelector('[role=status]')?.textContent).toBe('Cleared.');
  });

  it('a save that lands after the page went to another agent and came back is dropped: what was read again stays', async () => {
    const save = held<{ kind: 'saved'; codes: string[] | null; version: number }>();
    let a1 = stored('a1', ['US-NY'], 3);
    api.agentJurisdictionsGet.mockImplementation(async (_f: string, agentId: string) => (agentId === 'a1' ? a1 : stored('a2', ['US-TX'], 1)));
    api.agentJurisdictionsSet.mockImplementationOnce(() => save.promise);
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    await click(button('Clear'));
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a2' }));
    await flush();
    // Someone else set it meanwhile; coming back reads that.
    a1 = stored('a1', ['US-NJ'], 7);
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(now()).toBe('New Jersey');
    await act(async () => { save.resolve({ kind: 'saved', codes: null, version: 0 }); });
    await flush();
    expect(now()).toBe('New Jersey');
    expect(panel()?.querySelector('[role=status]')).toBeNull();
    api.agentJurisdictionsSet.mockResolvedValueOnce({ kind: 'saved', codes: null, version: 0 });
    await click(button('Clear'));
    await flush();
    expect(api.agentJurisdictionsSet).toHaveBeenLastCalledWith('f1', 'a1', null, 7);
  });

  it('a save that lands after the packs list turned off and on is dropped the same way', async () => {
    const save = held<{ kind: 'saved'; codes: string[] | null; version: number }>();
    api.agentJurisdictionsGet.mockResolvedValueOnce(stored('a1', ['US-NY'], 3)).mockResolvedValueOnce(stored('a1', ['US-NJ'], 7));
    api.agentJurisdictionsSet.mockImplementationOnce(() => save.promise);
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    await click(button('Clear'));
    packs.load = off();
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    packs.load = on();
    await rerender(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    expect(now()).toBe('New Jersey');
    await act(async () => { save.resolve({ kind: 'saved', codes: null, version: 0 }); });
    await flush();
    expect(now()).toBe('New Jersey');
    expect(button('Clear')?.disabled).toBe(false);
  });

  it('a second press while a save is out sends nothing more', async () => {
    const save = held<{ kind: 'saved'; codes: string[] | null; version: number }>();
    api.agentJurisdictionsGet.mockResolvedValue(stored('a1', ['US-NY'], 3));
    api.agentJurisdictionsSet.mockImplementation(() => save.promise);
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    await click(button('Clear'));
    expect(button('Clear')?.disabled).toBe(true);
    await click(button('Clear'));
    expect(api.agentJurisdictionsSet).toHaveBeenCalledTimes(1);
    await act(async () => { save.resolve({ kind: 'saved', codes: null, version: 0 }); });
    await flush();
    expect(now()).toBe('Not set');
  });

  it('a save someone else got in before: their list is shown with the line that says so', async () => {
    api.agentJurisdictionsGet.mockResolvedValue(stored('a1', ['US-NY'], 3));
    api.agentJurisdictionsSet.mockResolvedValue({ kind: 'stale', stored: { codes: ['US-NJ'], version: 4 } });
    await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
    await flush();
    await click(button('Clear'));
    await flush();
    expect(now()).toBe('New Jersey');
    expect(panel()?.querySelector('[role=status]')?.textContent).toBe(STALE_NOTE);
    // The next save carries the reloaded version, so it can't overwrite blind.
    api.agentJurisdictionsSet.mockResolvedValue({ kind: 'saved', codes: null, version: 0 });
    await click(button('Clear'));
    await flush();
    expect(api.agentJurisdictionsSet).toHaveBeenLastCalledWith('f1', 'a1', null, 4);
  });
});

describe('opened from a review’s Change link', () => {
  it('scrolls to the panel once it is drawn, once; without the hash it doesn’t scroll', async () => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { f(0); return 0; });
    const scrolled = vi.fn();
    const proto = window.HTMLElement.prototype as unknown as { scrollIntoView: () => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function scrollIntoView(this: HTMLElement) { scrolled(this.id); };
    try {
      api.agentJurisdictionsGet.mockResolvedValue(stored('a1', null, 0));
      await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
      await flush();
      expect(scrolled).not.toHaveBeenCalled();
      act(() => root?.unmount()); el.remove();

      // The test DOM may announce a hash change of its own, at a time of its choosing: counts are compared, not fixed.
      window.location.hash = '#where-it-operates';
      await tick();
      await mount(h(AgentWherePanel, { fleetId: 'f1', agentId: 'a1' }));
      await flush();
      await act(async () => { await tick(); });
      const landed = scrolled.mock.calls.length;
      expect(landed).toBeGreaterThan(0);
      // A save redraws the panel and doesn't scroll again.
      api.agentJurisdictionsSet.mockResolvedValue({ kind: 'saved', codes: ['US'], version: 1 });
      await click(panel()?.querySelector('input[type=radio]'));
      await click(button('Save'));
      await flush();
      expect(now()).toBe('Every US state');
      expect(scrolled).toHaveBeenCalledTimes(landed);
      // The link followed again with the page already open: the hash alone changes, and it scrolls again.
      await act(async () => { window.location.hash = ''; await tick(); });
      expect(scrolled).toHaveBeenCalledTimes(landed);
      await act(async () => { window.location.hash = '#where-it-operates'; await tick(); });
      if (scrolled.mock.calls.length === landed) await act(async () => { window.dispatchEvent(new Event('hashchange')); });
      expect(scrolled.mock.calls.length).toBeGreaterThan(landed);
      expect(scrolled.mock.calls.every(([id]) => id === 'where-it-operates')).toBe(true);
    } finally { proto.scrollIntoView = before; }
  });
});

describe('the agent page', () => {
  const page = (where: WhereLoad | undefined, whereSave?: (codes: string[] | null) => { load: WhereLoad; note: null }) => h(AgentDetail, {
    fleetId: 'f1', agentId: 'sample-agent', from: 'home',
    preview: {
      agent: { agentId: 'sample-agent', status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } },
      entries: [], week: { saved: 3_000, rules: { blocks: 0, wouldBlocks: 0 } }, rules: [], identity: [], where, whereSave,
    },
  } as never);
  const setup = () => el.querySelector('#agent-setup-button') as HTMLButtonElement;
  // The page's other panels read on their own; none of that is under test, and nothing leaves the test.
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 }))); });

  it('Setup stays closed and says where the agent operates; a save changes the closed row with it', async () => {
    await mount(page({ kind: 'ok', codes: ['US-CO', 'US-NY'], version: 3 }, (codes) => ({ load: { kind: 'ok', codes, version: codes ? 4 : 0 }, note: null })));
    expect(setup().getAttribute('aria-expanded')).toBe('false');
    expect(setup().textContent).toContain('Where: CO, NY');
    await click(setup());
    await click(button('Clear'));
    expect(setup().textContent).toContain('Where: not set');
    expect(now()).toBe('Not set');
  });

  it('with no panel (an older engine, no pack on), Setup says nothing about it', async () => {
    await mount(page(undefined));
    expect(setup().textContent).not.toContain('Where');
    expect(panel()).toBeNull();
  });

  it('the link followed with the page already open opens Setup too', async () => {
    await mount(page({ kind: 'ok', codes: null, version: 0 }));
    expect(setup().getAttribute('aria-expanded')).toBe('false');
    window.location.hash = '#where-it-operates';
    await act(async () => { window.dispatchEvent(new Event('hashchange')); });
    expect(setup().getAttribute('aria-expanded')).toBe('true');
  });

  it('the #where-it-operates link opens Setup', async () => {
    window.location.hash = '#where-it-operates';
    await mount(page({ kind: 'ok', codes: null, version: 0 }));
    expect(setup().getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('agent-setup-panel')?.hidden).toBe(false);
    expect(now()).toBe('Not set');
  });
});

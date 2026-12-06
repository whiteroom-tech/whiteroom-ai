// @vitest-environment happy-dom
// Overview's table, while the Readiness columns show: which way there is more
// to scroll (for the pinned column's fading edge) and the button that jumps
// to the far columns and back.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { MoreColumns, useTableScroll } = await import('@/components/home/HomeReadiness');

type Api = ReturnType<typeof useTableScroll>;
let root: Root | null = null;
/** A scroll box `client` wide holding a table `scroll` wide. */
async function mount(client: number, scroll: number, on = true) {
  let api!: Api;
  const scrollTo = vi.fn();
  const size = { client, scroll, left: 0 };
  function Probe({ on: isOn }: { on: boolean }) {
    api = useTableScroll(isOn);
    return h('div', { 'data-box': '', ref: (el: HTMLDivElement | null) => {
      if (el) {
        Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => size.client });
        Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => size.scroll });
        Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => size.left, set: (v: number) => { size.left = v; } });
        el.scrollTo = scrollTo as unknown as typeof el.scrollTo;
      }
      api.ref(el);
    } }, h('table'));
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const render = (isOn: boolean) => act(async () => { root!.render(h(Probe, { on: isOn })); });
  await render(on);
  const box = host.querySelector('[data-box]') as HTMLDivElement;
  const scrollBy = (left: number) => act(async () => { size.left = left; box.dispatchEvent(new Event('scroll')); });
  return { get: () => api, scrollTo, scrollBy, render, size, box };
}

afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('useTableScroll', () => {
  it('a table that fits: nothing more either way', async () => {
    const m = await mount(1700, 1700);
    expect(m.get().more).toBeUndefined();
  });

  it('says which way there is more as the table scrolls: right, both, left', async () => {
    const m = await mount(1110, 1760);
    expect(m.get().more).toBe('right');
    await m.scrollBy(300);
    expect(m.get().more).toBe('left right');
    await m.scrollBy(650);
    expect(m.get().more).toBe('left');
    await m.scrollBy(0);
    expect(m.get().more).toBe('right');
  });

  it('jumps to the far columns, and back from them', async () => {
    const m = await mount(1110, 1760);
    act(() => m.get().jump());
    expect(m.scrollTo).toHaveBeenLastCalledWith({ left: 1760, behavior: 'smooth' });
    await m.scrollBy(650);
    act(() => m.get().jump());
    expect(m.scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'smooth' });
  });

  it('does not glide for someone who asked for less motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion') }));
    const m = await mount(1110, 1760);
    act(() => m.get().jump());
    expect(m.scrollTo).toHaveBeenLastCalledWith({ left: 1760, behavior: 'auto' });
  });

  it('works without ResizeObserver', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const m = await mount(1110, 1760);
    expect(m.get().more).toBe('right');
    await m.scrollBy(650);
    expect(m.get().more).toBe('left');
  });

  it('with ResizeObserver, reads again when the box or the table changes size, and stops watching when done', async () => {
    const seen: Array<{ cb: () => void; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
    vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = vi.fn(); constructor(cb: () => void) { seen.push({ cb, observe: this.observe, disconnect: this.disconnect }); } });
    const m = await mount(1110, 1760);
    expect(seen[0].observe).toHaveBeenCalledTimes(2);
    m.size.client = 1800;
    await act(async () => { seen[0].cb(); });
    expect(m.get().more).toBeUndefined();
    await m.render(false);
    expect(seen[0].disconnect).toHaveBeenCalled();
  });

  it('`on` turning false clears it and stops listening', async () => {
    const m = await mount(1110, 1760);
    expect(m.get().more).toBe('right');
    await m.render(false);
    expect(m.get().more).toBeUndefined();
    await m.scrollBy(300);
    expect(m.get().more).toBeUndefined();
  });

  it('off from the start: nothing', async () => {
    const m = await mount(1110, 1760, false);
    expect(m.get().more).toBeUndefined();
  });
});

describe('MoreColumns', () => {
  const html = (more: string | undefined) => renderToStaticMarkup(h(MoreColumns, { more, onJump: () => {} }));

  it('names where it goes: to the three columns while there is more to the right, back otherwise', () => {
    expect(html('right')).toContain('aria-label="Show Owner, Your risk and Compliance checks"');
    expect(html('left right')).toContain('aria-label="Show Owner, Your risk and Compliance checks"');
    expect(html('left')).toContain('aria-label="Back to the first columns"');
    expect(html('right')).toContain('type="button"');
  });

  it('calls onJump when pressed', async () => {
    const onJump = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(h(MoreColumns, { more: 'right', onJump })); });
    act(() => { host.querySelector('button')!.click(); });
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});

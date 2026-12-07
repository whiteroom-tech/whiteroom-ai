// @vitest-environment happy-dom
// The shared Hint (packages/ui): hover and focus tracked apart, one bubble
// open at a time, a scroll closes it except the one keyboard focus causes,
// its listeners go when it closes, and the bubble flips above and keeps off
// the viewport's edges. With children, the anchor is that content.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FOCUS_SCROLL_MS, Hint } from '@whiteroom/ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  el.className = 'wr-shell';
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const tips = () => [...document.querySelectorAll('[role="tooltip"]')];
const fire = (t: EventTarget, e: Event) => act(async () => { t.dispatchEvent(e); });
const enter = (a: Element) => fire(a, new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
const leave = (a: Element) => fire(a, new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
const anchors = () => [...el.querySelectorAll('[role="button"]')] as HTMLElement[];

let now = 1000;
beforeEach(() => { now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(async () => { await act(async () => root?.unmount()); root = null; el?.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

const rect = (r: Partial<DOMRect>) => ({ x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}), ...r }) as DOMRect;

describe('Hint', () => {
  it('keeps the icon form as it was', async () => {
    await mount(h(Hint, { text: 'Some help.' }));
    const a = anchors()[0];
    expect(a.className).toBe('wr-hint');
    expect(a.getAttribute('aria-label')).toBe('What is this? Some help.');
    expect(a.querySelector('svg')).not.toBeNull();
  });

  it('with children: the content is the anchor, with its own name, style and lines', async () => {
    await mount(h(Hint, { text: 'A B', lines: ['A', 'B'], label: 'Cite. A. B', className: 'x' }, 'Cite'));
    const a = anchors()[0];
    expect(a.textContent).toBe('Cite');
    expect(a.className).toBe('x');
    expect(a.getAttribute('aria-label')).toBe('Cite. A. B');
    await act(async () => { a.focus(); });
    expect([...tips()[0].children].map((c) => c.textContent)).toEqual(['A', 'B']);
  });

  it('tracks hover and keyboard focus apart: leaving keeps a focused bubble, blur keeps a hovered one', async () => {
    await mount(h(Hint, { text: 'Help' }, 'x'));
    const a = anchors()[0];
    await act(async () => { a.focus(); });
    await enter(a);
    await leave(a);
    expect(tips()).toHaveLength(1);
    await enter(a);
    await act(async () => { a.blur(); });
    expect(tips()).toHaveLength(1);
    await leave(a);
    expect(tips()).toHaveLength(0);
    // Keyboard focus again after the blur still counts.
    await act(async () => { a.focus(); });
    expect(tips()).toHaveLength(1);
  });

  it('a click’s focus is not keyboard focus: leaving closes the bubble, as before', async () => {
    await mount(h(Hint, { text: 'Help' }));
    const a = anchors()[0];
    await enter(a);
    await fire(a, new PointerEvent('pointerdown', { bubbles: true }));
    await fire(a, new MouseEvent('mousedown', { bubbles: true }));
    await act(async () => { a.focus(); });
    expect(document.activeElement).toBe(a);
    expect(tips()).toHaveLength(1);
    await leave(a);
    expect(tips()).toHaveLength(0);
    // Tabbing back after the blur opens it again.
    await act(async () => { a.blur(); });
    await act(async () => { a.focus(); });
    expect(tips()).toHaveLength(1);
  });

  it('shows one bubble at a time', async () => {
    await mount(h('div', null, h(Hint, { text: 'One' }, 'a'), h(Hint, { text: 'Two' }, 'b')));
    const [a, b] = anchors();
    await act(async () => { a.focus(); });
    expect(tips().map((t) => t.textContent)).toEqual(['One']);
    await enter(b);
    expect(tips().map((t) => t.textContent)).toEqual(['Two']);
    // Focus is still on the first: it doesn't come back on its own.
    await leave(b);
    expect(tips()).toHaveLength(0);
  });

  it('closes on scroll, except the scroll keyboard focus causes; Esc closes', async () => {
    await mount(h(Hint, { text: 'Help' }, 'x'));
    const a = anchors()[0];
    await act(async () => { a.focus(); });
    now += FOCUS_SCROLL_MS - 1;
    await fire(window, new Event('scroll'));
    expect(tips()).toHaveLength(1);
    now += 2;
    await fire(window, new Event('scroll'));
    expect(tips()).toHaveLength(0);
    await enter(a);
    expect(tips()).toHaveLength(1);
    await fire(window, new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(tips()).toHaveLength(0);
  });

  it('a hover never counts as focus: its scroll closes it', async () => {
    await mount(h(Hint, { text: 'Help' }, 'x'));
    await enter(anchors()[0]);
    await fire(window, new Event('scroll'));
    expect(tips()).toHaveLength(0);
  });

  it('removes its listeners when it closes', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    await mount(h(Hint, { text: 'Help' }, 'x'));
    await enter(anchors()[0]);
    const added = add.mock.calls.filter(([t]) => ['scroll', 'resize', 'keydown'].includes(t as string));
    expect(added.map(([t]) => t).sort()).toEqual(['keydown', 'resize', 'scroll']);
    await leave(anchors()[0]);
    for (const [t, fn] of added) expect(remove.mock.calls.some(([rt, rfn]) => rt === t && rfn === fn)).toBe(true);
  });

  it('flips above with no room below, and keeps off the right edge', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tooltip' ? rect({ width: 200, height: 60 }) : rect({ top: 760, bottom: 780, left: 300, right: 380, width: 80, height: 20 });
    });
    await mount(h(Hint, { text: 'Help' }, 'x'));
    await act(async () => { anchors()[0].focus(); });
    const t = tips()[0] as HTMLElement;
    expect(t.style.top).toBe(`${760 - 8 - 60}px`);
    expect(t.style.left).toBe(`${390 - 8 - 200}px`);
    expect(t.style.visibility).toBe('visible');
  });

  it('keeps off the left edge and opens below when there is room', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tooltip' ? rect({ width: 200, height: 60 }) : rect({ top: 100, bottom: 116, left: 2, right: 14, width: 12, height: 16 });
    });
    await mount(h(Hint, { text: 'Help' }));
    await act(async () => { anchors()[0].focus(); });
    const t = tips()[0] as HTMLElement;
    expect(t.style.top).toBe(`${116 + 8}px`);
    expect(t.style.left).toBe('8px');
  });
});

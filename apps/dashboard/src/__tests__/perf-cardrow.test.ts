// @vitest-environment happy-dom
// CardRow and Disclosure (@whiteroom/ui, the collapsed view's closed rows): the default
// own state, the state held outside (`open` + `onToggle`), `keepMounted`, and `bodyId`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { CardRow } = await import('@whiteroom/ui');

let root: Root | null = null;
let el: HTMLElement;
async function render(props: Record<string, unknown>) {
  if (!root) {
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
  }
  await act(async () => { root!.render(h(CardRow, { label: 'Row', ...props } as never, h('p', { className: 'inside' }, 'Body'))); });
}
const btn = () => el.querySelector('button')!;
const body = () => document.getElementById(btn().getAttribute('aria-controls')!)!;
const click = () => act(async () => { btn().click(); });

afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

describe('CardRow', () => {
  it('defaults: closed, own state, body drawn only while open', async () => {
    await render({});
    expect(btn().getAttribute('aria-expanded')).toBe('false');
    expect(body().hidden).toBe(true);
    expect(el.querySelector('.inside')).toBeNull();
    await click();
    expect(btn().getAttribute('aria-expanded')).toBe('true');
    expect(body().hidden).toBe(false);
    expect(el.querySelector('.inside')).not.toBeNull();
    await click();
    expect(el.querySelector('.inside')).toBeNull();
  });

  it('held outside: follows `open`, asks `onToggle`, never toggles itself', async () => {
    const onToggle = vi.fn();
    await render({ open: false, onToggle });
    await click();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(btn().getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.inside')).toBeNull();
    await render({ open: true, onToggle });
    expect(btn().getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.inside')).not.toBeNull();
  });

  it('keepMounted: the body stays in the page, hidden, while closed', async () => {
    await render({ keepMounted: true });
    expect(body().hidden).toBe(true);
    expect(el.querySelector('.inside')).not.toBeNull();
    await click();
    expect(body().hidden).toBe(false);
    await click();
    expect(body().hidden).toBe(true);
    expect(el.querySelector('.inside')).not.toBeNull();
  });

  it('bodyId names the body the button controls; generated when left out', async () => {
    await render({ bodyId: 'bc-x-panel', id: 'bc-x-button' });
    expect(btn().id).toBe('bc-x-button');
    expect(btn().getAttribute('aria-controls')).toBe('bc-x-panel');
    expect(document.getElementById('bc-x-panel')).not.toBeNull();
    act(() => root?.unmount()); root = null; el.remove();
    await render({});
    expect(btn().getAttribute('aria-controls')).toBeTruthy();
    expect(body()).not.toBeNull();
  });
});

describe('the note’s tone and the heading level', () => {
  it('tone puts data-tone on the note (styled once in globals.css), with no inline colour; none without it', async () => {
    await render({ note: 'Couldn’t load', tone: 'bad' });
    const note = () => el.querySelector('.wr-disc__note') as HTMLElement;
    expect([note().getAttribute('data-tone'), note().getAttribute('style')]).toEqual(['bad', null]);
    await render({ note: '2 need a look', tone: 'warn' });
    expect(note().getAttribute('data-tone')).toBe('warn');
    await render({ note: 'All fine' });
    expect(note().hasAttribute('data-tone')).toBe(false);
  });

  it('heading: an h3 by default, an h2 with level 2', async () => {
    await render({ heading: true });
    expect(btn().parentElement!.tagName).toBe('H3');
    await render({ heading: true, level: 2 });
    expect(btn().parentElement!.tagName).toBe('H2');
  });

  it('globals.css styles the toned note as the agent page’s rows: amber or red, weight 600', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${process.cwd()}/src/app/globals.css`, 'utf8');
    expect(css).toContain('.wr-disc__note[data-tone="warn"] { color: var(--warn); font-weight: 600; }');
    expect(css).toContain('.wr-disc__note[data-tone="bad"] { color: var(--bad); font-weight: 600; }');
  });
});

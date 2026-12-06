// @vitest-environment happy-dom
// Controls' row bars in one column (UX spec C3): every bar is drawn at the
// leftmost bar's place by a transform, stops short of its row's own words,
// and is measured again only when the rows or counts change. happy-dom has
// no layout, so the boxes are stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MeterColumn, alignMeters } from '@/app/(citadel)/controls/_components/RuleFigures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rect = (left: number, right: number, top = 0, bottom = 20) => ({ left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
/** Where each bar sits (by its data-at), and where each row's words end (by the text itself). */
let barLeft: Record<string, number> = {};
let wordsEnd: Record<string, { right: number; top?: number; bottom?: number }> = {};
let measured = 0;

beforeEach(() => {
  barLeft = {}; wordsEnd = {}; measured = 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = this.getAttribute('data-at');
    if (at) { measured++; return rect(barLeft[at], barLeft[at] + 64); }
    return rect(0, 800);
  });
  // Range has no layout here: the text of the node it holds says which row it is.
  (Range.prototype as unknown as { getClientRects: () => DOMRect[] }).getClientRects = function (this: Range) {
    const w = wordsEnd[this.startContainer.textContent ?? ''];
    return w ? [rect(0, w.right, w.top ?? 0, w.bottom ?? 20)] : [];
  };
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

const row = (id: string, count = 1) => h('button', { key: id, className: 'ctl-row' },
  h('span', { className: 'ctl-row__main' }, h('span', null, `words-${id}`)),
  h('span', { 'data-count': count, 'data-at': id }));
const bar = (el: Element, id: string) => el.querySelector<HTMLElement>(`[data-at="${id}"]`)!;

describe('alignMeters', () => {
  let root: Root; let el: HTMLElement;
  const render = (ids: string[], signature: string) => act(() => root.render(h(MeterColumn, { signature, children: ids.map((id) => row(id)) })));
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); });
  afterEach(() => act(() => root.unmount()));

  it('moves every bar to the leftmost bar’s place, and leaves that one alone', () => {
    barLeft = { a: 700, b: 820, c: 760 };
    render(['a', 'b', 'c'], 'one');
    expect([bar(el, 'a').style.transform, bar(el, 'b').style.transform, bar(el, 'c').style.transform]).toEqual(['', 'translateX(-120px)', 'translateX(-60px)']);
  });

  it('a bar stops 16px short of its row’s own words on the same line; words on another line don’t hold it', () => {
    barLeft = { a: 700, b: 820, c: 820 };
    // b's words reach 760 beside the bar; c's are as long but on the line above.
    wordsEnd = { 'words-b': { right: 760 }, 'words-c': { right: 760, top: -40, bottom: -20 } };
    render(['a', 'b', 'c'], 'one');
    expect(bar(el, 'b').style.transform).toBe('translateX(-44px)');
    expect(bar(el, 'c').style.transform).toBe('translateX(-120px)');
    // Words that already reach the bar: it stays where it is.
    wordsEnd = { 'words-b': { right: 815 } };
    alignMeters(el);
    expect(bar(el, 'b').style.transform).toBe('');
  });

  it('one bar, or none, is left where it is', () => {
    barLeft = { a: 700 };
    render(['a'], 'one');
    expect(bar(el, 'a').style.transform).toBe('');
  });

  it('measures again when the rows or counts change, from the bars’ own places, and not on other renders', () => {
    barLeft = { a: 700, b: 820 };
    render(['a', 'b'], 'counts-1');
    expect(bar(el, 'b').style.transform).toBe('translateX(-120px)');
    const after = measured;
    // The page renders again with the same rows and counts: nothing is measured.
    render(['a', 'b'], 'counts-1');
    render(['a', 'b'], 'counts-1');
    expect(measured).toBe(after);
    // New counts: a's text is longer now, so its bar sits further left, and b's old shift goes.
    barLeft = { a: 820, b: 820 };
    render(['a', 'b'], 'counts-2');
    expect(measured).toBeGreaterThan(after);
    expect([bar(el, 'a').style.transform, bar(el, 'b').style.transform]).toEqual(['', '']);
    barLeft = { a: 760, b: 800 };
    render(['a', 'b'], 'counts-3');
    expect(bar(el, 'b').style.transform).toBe('translateX(-40px)');
  });
});

// @vitest-environment happy-dom
// Chart interaction (Dashboard UX spec B3): one tab stop, arrows, Home/End,
// Enter to select, Esc to close; hover opens the same bubble; Table view
// shows the same values, in the same format, as the chart's bubble.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BarSeries, ChartCard, GapArea, MeterBar, ProgressRing, SegmentStrip, SplitBar, barFoot, type BarPoint } from '@whiteroom/ui';
import { fmtCount } from '@/lib/format';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLElement;
beforeEach(() => {
  el = document.createElement('div');
  el.className = 'wr-shell';
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const render = (node: React.ReactElement) => act(() => root.render(node));
const key = (target: Element, k: string) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const tip = () => document.querySelector('[role="tooltip"]');
const live = () => el.querySelector('[aria-live="polite"]')?.textContent ?? '';

const BARS: BarPoint[] = [
  { key: 'd1', label: 'Wed, Dec 2', value: 1200 },
  { key: 'd2', label: 'Thu, Dec 3', value: null },
  { key: 'd3', label: 'Fri, Dec 4', value: 34567, foot: 100, marks: ['chart-3'] },
];

describe('onActive (BarSeries)', () => {
  it('names the bar under the pointer or the arrow keys, and null on leave, Esc and blur', () => {
    const onActive = vi.fn();
    render(h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day', onActive }));
    const group = el.querySelector('[role="group"]')!;
    const cols = el.querySelectorAll('.wr-bars__col');
    const over = (c: Element) => act(() => { c.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); });
    const leave = () => act(() => { group.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });

    // Hover.
    over(cols[2]);
    expect(onActive).toHaveBeenLastCalledWith('d3');
    over(cols[0]);
    expect(onActive).toHaveBeenLastCalledWith('d1');
    leave();
    expect(onActive).toHaveBeenLastCalledWith(null);

    // Keyboard, a missing day included.
    key(group, 'ArrowRight');
    expect(onActive).toHaveBeenLastCalledWith('d1');
    key(group, 'ArrowRight');
    expect(onActive).toHaveBeenLastCalledWith('d2');
    key(group, 'End');
    expect(onActive).toHaveBeenLastCalledWith('d3');
    // The pointer leaving doesn't end a keyboard visit.
    const calls = onActive.mock.calls.length;
    leave();
    expect(onActive).toHaveBeenCalledTimes(calls);
    key(group, 'Escape');
    expect(onActive).toHaveBeenLastCalledWith(null);

    key(group, 'Home');
    expect(onActive).toHaveBeenLastCalledWith('d1');
    act(() => { group.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body })); });
    expect(onActive).toHaveBeenLastCalledWith(null);
  });

  it('a chart without onActive behaves as before', () => {
    render(h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day' }));
    key(el.querySelector('[role="group"]')!, 'ArrowRight');
    expect(tip()?.textContent).toContain('Wed, Dec 2');
  });
});

describe('SplitBar tabStop', () => {
  it('is a tab stop by default, and not with tabStop={false}; hover still opens the bubble', () => {
    const parts = [{ label: 'Acted', value: 3, token: 'chart-2' as const }, { label: 'Would have acted', value: 1, token: 'chart-neutral' as const }];
    render(h(SplitBar, { label: 'Rule activity', parts }));
    expect(el.querySelector('.wr-split')!.getAttribute('tabindex')).toBe('0');
    render(h(SplitBar, { label: 'Rule activity', parts, tabStop: false }));
    expect(el.querySelector('.wr-split')!.hasAttribute('tabindex')).toBe(false);
    act(() => { el.querySelector('.wr-split__part')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); });
    expect(tip()?.textContent).toContain('Acted');
    expect(tip()?.textContent).toContain('75%');
  });
});

describe('keyboard', () => {
  it('moves with arrows, jumps with Home/End, selects with Enter, closes with Esc', () => {
    const onSelect = vi.fn();
    render(h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day', onSelect, footName: 'Blocked', markNames: { 'chart-3': 'Flagged' } }));
    const group = el.querySelector('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe('Calls by day');
    expect(group.getAttribute('tabindex')).toBe('0');

    key(group, 'ArrowRight');
    expect(tip()?.textContent).toContain('Wed, Dec 2');
    expect(tip()?.textContent).toContain('1,200');
    expect(live()).toContain('Wed, Dec 2. Total 1,200');
    expect(el.querySelectorAll('.wr-bars__col')[0].className).toContain('is-focus');

    key(group, 'ArrowRight');
    expect(tip()?.textContent).toContain('No data');

    key(group, 'End');
    expect(live()).toBe('Fri, Dec 4. Total 34,567, Blocked 100, Flagged');
    key(group, 'Home');
    expect(live()).toContain('Wed, Dec 2');
    key(group, 'ArrowLeft');
    expect(live()).toContain('Wed, Dec 2');

    key(group, 'Enter');
    expect(onSelect).toHaveBeenCalledWith('d1');

    key(group, 'Escape');
    expect(tip()).toBeNull();
    // A closed bubble has no highlighted point, focus ring or reading, so Enter selects nothing.
    expect(live()).toBe('');
    expect(el.querySelector('.is-focus')).toBeNull();
    key(group, 'Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);

    // Arrow reopens where it was; Space selects like Enter.
    key(group, 'ArrowRight');
    key(group, ' ');
    expect(onSelect).toHaveBeenLastCalledWith('d2');
  });

  it('closes on blur to outside, on Esc anywhere, and stays open when the pointer leaves during keyboard use', () => {
    render(h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day' }));
    const group = el.querySelector('[role="group"]')!;
    const col = el.querySelectorAll('.wr-bars__col')[0];
    const blurTo = (to: Element | null) => act(() => { group.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to })); });

    key(group, 'ArrowRight');
    expect(tip()).not.toBeNull();
    // The pointer leaving doesn't close a bubble the keyboard opened.
    act(() => { col.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });
    expect(tip()).not.toBeNull();
    // A scroll or resize while open only repositions it.
    act(() => { window.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('resize')); });
    expect(tip()).not.toBeNull();
    // Focus moving within the chart keeps it; focus leaving closes it and clears the reading.
    blurTo(col);
    expect(tip()).not.toBeNull();
    blurTo(document.body);
    expect(tip()).toBeNull();
    expect(live()).toBe('');

    // Esc pressed elsewhere on the page closes it too.
    key(group, 'ArrowRight');
    expect(tip()).not.toBeNull();
    key(document.body, 'Escape');
    expect(tip()).toBeNull();
    expect(live()).toBe('');
  });

  it('selects the point that is clicked', () => {
    const onSelect = vi.fn();
    render(h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day', onSelect }));
    act(() => { (el.querySelectorAll('.wr-bars__col')[2] as HTMLElement).click(); });
    expect(onSelect).toHaveBeenCalledWith('d3');
    expect(tip()?.textContent).toContain('Fri, Dec 4');
  });

  it('opens the bubble on hover and closes it when the pointer leaves', () => {
    render(h(GapArea, { days: [{ key: 'a', label: 'Dec 1', upper: 10, lower: 4 }, { key: 'b', label: 'Dec 2', upper: 8, lower: 5 }], format: fmtCount, label: 'Input' }));
    const cols = el.querySelectorAll('.wr-chart__col');
    act(() => { cols[1].dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); });
    expect(tip()?.textContent).toContain('Dec 2');
    expect(tip()?.textContent).toContain('3'); // the gap: 8 - 5
    expect(el.querySelector('.wr-chart__guide')).not.toBeNull();
    // A hover isn't announced.
    expect(live()).toBe('');
    // React derives leave from pointerout with a target outside the chart.
    act(() => { cols[1].dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });
    expect(tip()).toBeNull();
  });

  it('steps between the parts of a split bar', () => {
    render(h(SplitBar, { parts: [{ label: 'Passing', value: 3, token: 'ok' }, { label: 'Failing', value: 1, token: 'bad' }], label: 'Agents by status' }));
    const group = el.querySelector('[role="group"]')!;
    key(group, 'End');
    expect(live()).toBe('Failing. 25% 1');
  });

  it('a dashed part: its hover swatch shows the dashed edge, and arrowing onto it shows the focus ring', () => {
    render(h(SplitBar, { parts: [{ label: 'Watch', value: 8, token: 'chart-neutral' }, { label: 'Off', value: 1, token: 'chart-track', pattern: 'dashed' }], label: 'Rules by mode' }));
    const group = el.querySelector('[role="group"]')!;
    key(group, 'End');
    const off = [...el.querySelectorAll<HTMLElement>('.wr-split__part')][1];
    expect(off.classList.contains('is-focus')).toBe(true);
    // No inline outline on the part: .wr-split__part.is-focus draws the ring.
    expect(off.style.outline).toBe('');
    // Drawn inside the part, where the bar's rounded clip can't cut it off.
    expect(off.style.outlineOffset).toBe('-2px');
    expect([...el.querySelectorAll<HTMLElement>('.wr-split__part')][0].style.outlineOffset).toBe('');
    expect(off.style.border).toContain('dashed');
    const swatch = tip()!.querySelector<HTMLElement>('.wr-chart-key')!;
    expect(swatch.style.border).toContain('dashed');
    expect(swatch.style.background).toContain('--chart-track');
  });

  it('a dashed cell in a segment strip gets the same hover swatch', () => {
    render(h(SegmentStrip, { label: 'Settings', segments: [{ count: 3, token: 'ok', label: 'Passed' }, { count: 2, token: 'chart-track', label: 'Off', pattern: 'dashed' }] }));
    key(el.querySelector('[role="group"]')!, 'End');
    expect(tip()!.querySelector<HTMLElement>('.wr-chart-key')!.style.border).toContain('dashed');
  });

  it('never reads a part just short of whole as 100%', () => {
    render(h(SplitBar, { parts: [{ label: 'Passing', value: 998, token: 'ok' }, { label: 'Failing', value: 2, token: 'bad' }], label: 'Agents by status' }));
    const group = el.querySelector('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toContain('Passing 998 (>99%)');
    expect(group.getAttribute('aria-label')).toContain('Failing 2 (<1%)');
  });

  it('announces a meter and a ring when the keyboard steps onto them', () => {
    render(h(MeterBar, { value: 4, max: 10, label: 'lead-agent' }));
    key(el.querySelector('[role="meter"]')!, 'ArrowRight');
    expect(live()).toContain('lead-agent');
    expect(live()).toContain('of 10');
    // The reading is beside the meter, where a screen reader still hears it.
    expect(el.querySelector('[role="meter"] [aria-live]')).toBeNull();
    render(h(ProgressRing, { value: 3, total: 4, label: 'Passed' }));
    key(el.querySelector('[role="img"]')!, 'ArrowRight');
    expect(live()).toContain('Passed');
    expect(live()).toContain('of 4');
    expect(el.querySelector('[role="img"] [aria-live]')).toBeNull();
  });
});

describe('a foot larger than its bar', () => {
  it('is capped at the bar in the drawing, the bubble, the live text and the table helper', () => {
    const bars: BarPoint[] = [{ key: 'a', label: 'Dec 1', value: 50, foot: 80 }];
    render(h(BarSeries, { bars, format: fmtCount, label: 'Calls', footName: 'Blocked' }));
    expect((el.querySelector('.wr-bars__foot') as HTMLElement).style.height).toBe('100%');
    key(el.querySelector('[role="group"]')!, 'Home');
    expect(tip()?.textContent).toContain('50Blocked');
    expect(live()).toBe('Dec 1. Total 50, Blocked 50');
    expect(barFoot(bars[0])).toBe(50);
    expect(barFoot({ value: null, foot: 3 })).toBeNull();
    expect(barFoot({ value: 4 })).toBe(0);
  });
});

describe('Table view', () => {
  it('swaps the chart for a table with the values the bubble shows', () => {
    render(h(ChartCard<BarPoint>, {
      title: 'Calls by day',
      table: {
        rowKey: (r) => r.key,
        rows: BARS,
        columns: [
          { key: 'day', header: 'Day', width: 'minmax(0,1fr)', render: (r) => r.label },
          { key: 'calls', header: 'Calls', width: '96px', numeric: true, render: (r) => (r.value == null ? 'No data' : fmtCount(r.value)) },
        ],
      },
    }, h(BarSeries, { bars: BARS, format: fmtCount, label: 'Calls by day' })));

    const group = el.querySelector('[role="group"]')!;
    const chartValues: string[] = [];
    for (let i = 0; i < BARS.length; i++) {
      key(group, i === 0 ? 'Home' : 'ArrowRight');
      chartValues.push(tip()!.querySelector('strong')!.textContent!);
    }

    const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Table view')!;
    act(() => toggle.click());
    expect(el.querySelector('[role="group"]')).toBeNull();
    const cells = [...el.querySelectorAll('[role="row"]')].slice(1).map((r) => r.querySelectorAll('[role="cell"]')[1].textContent);
    expect(cells).toEqual(chartValues);
    expect(cells).toEqual(['1,200', 'No data', '34,567']);

    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Chart view')!.click());
    expect(el.querySelector('[role="group"]')).not.toBeNull();
  });
});

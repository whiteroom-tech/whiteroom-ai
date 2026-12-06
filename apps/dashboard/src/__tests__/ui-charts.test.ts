// Chart components in @whiteroom/ui (Dashboard UX spec B3): every chart at
// the data edges (empty, one point, all zeros, very large values, long
// labels, null gaps), plus the pure geometry they share.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BarSeries, ChartCard, GapArea, Legend, MeterBar, ProgressRing, SegmentStrip, SplitBar, StatCard, StatusWord, TrendLine,
  MarkKey, chartColor, partMark, partPaint, tipText,
} from '@whiteroom/ui';
import { allZero, bandPath, linePath, loneIndexes, maxOf, shares, stepIndex } from '@whiteroom/ui/charts/scale';
import { fmtCount, fmtTokens } from '@/lib/format';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const LONG = 'An agent label far longer than any column could ever hold without an ellipsis';
const BIG = 9_876_543_210;
const days = (vals: (number | null)[]) => vals.map((v, i) => ({ key: `d${i}`, label: `Dec ${i + 1}`, value: v }));

describe('scale helpers', () => {
  it('treat NaN, Infinity and null as missing, and cap at the largest value', () => {
    expect(maxOf([1, null, NaN, Infinity, 7])).toBe(7);
    expect(maxOf([])).toBe(0);
    expect(allZero([0, null, 0])).toBe(true);
    expect(allZero([null])).toBe(false);
    expect(allZero([0, 2])).toBe(false);
  });

  it('break a line at a null and leave a lone point for a dot', () => {
    expect(linePath([1, 2, null, 3], 3)).toBe('M12.5 66.67L37.5 33.33');
    expect(loneIndexes([1, 2, null, 3])).toEqual([3]);
    expect(linePath([5], 5)).toBe('');
    expect(loneIndexes([5])).toEqual([0]);
  });

  it('put every value on the baseline when the max is zero', () => {
    expect(linePath([0, 0], 0)).toBe('M25 100L75 100');
  });

  it('close the gap band only where both lines are present', () => {
    expect(bandPath([4, 4, null], [2, 2, 2], 4)).toBe('M16.67 0L50 0L50 50L16.67 50Z');
    expect(bandPath([4], [2], 4)).toBe('');
  });

  it('step the active point by key, clamped to the ends', () => {
    expect(stepIndex('ArrowRight', -1, 5)).toBe(0);
    expect(stepIndex('ArrowLeft', -1, 5)).toBe(4);
    expect(stepIndex('ArrowRight', 4, 5)).toBe(4);
    expect(stepIndex('Home', 3, 5)).toBe(0);
    expect(stepIndex('End', 0, 5)).toBe(4);
    expect(stepIndex('a', 0, 5)).toBeNull();
    expect(stepIndex('End', 0, 0)).toBeNull();
  });

  it('give shares that never add past 1, with the rest of a larger total left over', () => {
    expect(shares([1, 3])).toEqual([0.25, 0.75]);
    expect(shares([1, 1], 4)).toEqual([0.25, 0.25]);
    expect(shares([0, 0])).toEqual([0, 0]);
  });
});

describe('chart colours', () => {
  it('reference the theme tokens, never a raw colour', () => {
    expect(chartColor('chart-1')).toBe('var(--chart-1)');
    expect(chartColor('chart-neutral')).toBe('var(--chart-neutral)');
    expect(chartColor('ok')).toBe('var(--ok)');
  });
});

describe('TrendLine', () => {
  const fmt = fmtCount;
  it('draws nothing for no data', () => {
    expect(html(h(TrendLine, { points: [], format: fmt, label: 'Calls' }))).toBe('');
  });
  it('draws one point as a dot and no line', () => {
    const out = html(h(TrendLine, { points: days([4]), format: fmt, label: 'Calls' }));
    expect(out.match(/wr-chart__dot/g)).toHaveLength(1);
    expect(out).toContain('d=""');
  });
  it('draws all zeros as a flat baseline with "None in this range"', () => {
    const out = html(h(TrendLine, { points: days([0, 0, 0]), format: fmt, label: 'Calls' }));
    expect(out).toContain('None in this range');
    expect(out).toContain('aria-label="Calls. None in this range"');
  });
  it('caps the scale at a very large value', () => {
    const out = html(h(TrendLine, { points: days([1, BIG]), format: fmt, label: 'Calls' }));
    expect(out).toContain('M25 100L75 0');
  });
  it('is one named tab stop, with a gap for a null and a dashed prior period', () => {
    const out = html(h(TrendLine, { points: days([1, null, 3, 4]), prior: [2, 2, 2, 2], format: fmt, label: LONG }));
    expect(out).toContain('role="group"');
    expect(out.match(/tabindex="0"/g)).toHaveLength(1);
    expect(out).toContain(`aria-label="${LONG}"`);
    expect(out).toContain('stroke-dasharray="4 3"');
    expect(out).toContain('M62.5 25L87.5 0');
  });
  it('clamps its height to 36–50px', () => {
    expect(html(h(TrendLine, { points: days([1, 2]), format: fmt, label: 'x', height: 200 }))).toContain('height:50px');
  });
});

describe('GapArea', () => {
  const d = (u: (number | null)[], l: (number | null)[]) => u.map((x, i) => ({ key: `d${i}`, label: i === 0 ? LONG : `Dec ${i + 1}`, upper: x, lower: l[i] }));
  it('draws nothing for no data', () => {
    expect(html(h(GapArea, { days: [], format: fmtTokens, label: 'Input' }))).toBe('');
  });
  it('draws one day as two dots, no band', () => {
    const out = html(h(GapArea, { days: d([5], [3]), format: fmtTokens, label: 'Input' }));
    expect(out.match(/wr-chart__dot/g)).toHaveLength(2);
  });
  it('shows all zeros on the baseline with the caption', () => {
    expect(html(h(GapArea, { days: d([0, 0], [0, 0]), format: fmtTokens, label: 'Input' }))).toContain('None in this range');
  });
  it('formats a very large top value through the given formatter', () => {
    expect(html(h(GapArea, { days: d([BIG, 1], [1, 1]), format: fmtTokens, label: 'Input' }))).toContain('>9876.5M<');
  });
  it('keeps a long label whole in the DOM for the ellipsis and the hover', () => {
    expect(html(h(GapArea, { days: d([5, 6], [3, 2]), format: fmtTokens, label: 'Input' }))).toContain(LONG);
  });
  it('leaves a gap for a null day', () => {
    const out = html(h(GapArea, { days: d([5, null, 6, 7], [3, null, 2, 1]), format: fmtTokens, label: 'Input' }));
    expect(out.match(/wr-chart__dot/g)).toHaveLength(2); // day 0 alone in each line
  });
});

describe('BarSeries', () => {
  it('draws nothing for no data', () => {
    expect(html(h(BarSeries, { bars: [], format: fmtCount, label: 'Calls' }))).toBe('');
  });
  it('draws one bar at full height', () => {
    const out = html(h(BarSeries, { bars: days([7]), format: fmtCount, label: 'Calls' }));
    expect(out.match(/wr-bars__bar"/g)).toHaveLength(1);
    expect(out).toContain('height:100%');
  });
  it('draws no bars for all zeros, with the caption', () => {
    const out = html(h(BarSeries, { bars: days([0, 0]), format: fmtCount, label: 'Calls' }));
    expect(out).not.toContain('wr-bars__bar"');
    expect(out).toContain('None in this range');
  });
  it('scales to the largest value and formats it', () => {
    const out = html(h(BarSeries, { bars: days([BIG, BIG / 2]), format: fmtCount, label: 'Calls' }));
    expect(out).toContain('>9,876,543,210<');
    expect(out).toContain('height:50%');
  });
  it('draws a null as a gap, not a zero bar', () => {
    const out = html(h(BarSeries, { bars: days([2, null, 4]), format: fmtCount, label: 'Calls' }));
    expect(out.match(/wr-bars__bar"/g)).toHaveLength(2);
    expect(out.match(/wr-bars__col/g)).toHaveLength(3);
  });
  it('draws the foot, markers, highlight and selection', () => {
    const out = html(h(BarSeries, {
      bars: [{ key: 'a', label: LONG, value: 10, foot: 4, marks: ['chart-3'] }, { key: 'b', label: 'Dec 2', value: 5 }],
      format: fmtCount, label: 'Calls', highlight: new Set(['b']), selectedKey: 'a', onSelect: () => {},
    }));
    expect(out).toContain('wr-bars__foot');
    expect(out).toContain('height:40%');
    expect(out).toContain('wr-bars__mark');
    expect(out).toMatch(/wr-bars__col[^"]*is-selected/);
    expect(out).toMatch(/wr-bars__col[^"]*is-hl/);
    expect(out).toContain(LONG);
  });
  it('colours a bar by its own token, and the rest by the chart token', () => {
    const out = html(h(BarSeries, { bars: [{ key: 'a', label: 'Dec 1', value: 4, token: 'chart-neutral' }, { key: 'b', label: 'Dec 2', value: 8 }], format: fmtCount, label: 'Calls' }));
    expect(out).toMatch(/wr-bars__bar"[^>]*height:50%;min-height:3px;background:var\(--chart-neutral\)/);
    expect(out).toMatch(/wr-bars__bar"[^>]*height:100%;min-height:3px;background:var\(--chart-1\)/);
  });
  it('writes each value above its bar with showValues, none for zero or missing', () => {
    const bars = [{ key: 'a', label: '1 am', value: 9, marks: ['chart-2' as const] }, { key: 'b', label: '2 am', value: 0 }, { key: 'c', label: '3 am', value: null }, { key: 'd', label: '4 am', value: 1234 }];
    const out = html(h(BarSeries, { bars, format: fmtCount, label: 'Runs', showValues: true }));
    expect([...out.matchAll(/wr-bars__val"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['9', '1,234']);
    expect(html(h(BarSeries, { bars, format: fmtCount, label: 'Runs' }))).not.toContain('wr-bars__val');
  });
});

describe('BarSeries small bars and ticks', () => {
  it('keeps a short bar and its foot visible next to a far busier one', () => {
    const out = html(h(BarSeries, { bars: [{ key: 'a', label: 'Dec 1', value: 60, foot: 2 }, { key: 'b', label: 'Dec 2', value: 1, foot: 1 }, { key: 'c', label: 'Dec 3', value: 2, foot: 0 }], format: fmtCount, label: 'Runs' }));
    const bar = [...out.matchAll(/wr-bars__bar"[^>]*style="([^"]*)"/g)].map((m) => m[1]);
    const foot = [...out.matchAll(/wr-bars__foot"[^>]*style="([^"]*)"/g)].map((m) => m[1]);
    expect(bar).toHaveLength(3);
    expect(bar.every((b) => b.includes('min-height:3px'))).toBe(true);
    // Part of its bar: 2px of its colour under the 2px separator. The whole bar: no separator to hide it.
    expect(foot).toHaveLength(2);
    expect(foot[0]).toContain('min-height:4px');
    expect(foot[0]).not.toContain('border-top');
    expect(foot[1]).toContain('height:100%');
    expect(foot[1]).toContain('min-height:2px');
    expect(foot[1]).toContain('border-top:0');
  });
  it('keeps a value label and a marker clear of a bar drawn at its 3px floor', () => {
    const bars = [{ key: 'a', label: '1 am', value: 300 }, { key: 'b', label: '2 am', value: 1 }, { key: 'c', label: '3 am', value: 2, marks: ['chart-2' as const] }];
    const out = html(h(BarSeries, { bars, format: fmtCount, label: 'Runs', showValues: true }));
    const val = [...out.matchAll(/wr-bars__val"[^>]*style="([^"]*)"/g)].map((m) => m[1].match(/bottom:([^;"]*)/)![1]);
    // From the top of the bar as drawn: its share, or 3px when that is taller.
    expect(val[0]).toBe('calc(max(100%, 3px) + 2px)');
    expect(val[1]).toBe(`calc(max(${(1 / 300) * 100}%, 3px) + 2px)`);
    expect(val[2]).toBe(`calc(max(${(2 / 300) * 100}%, 3px) + 16px)`);
    expect(out).toContain(`bottom:calc(max(${(2 / 300) * 100}%, 3px) + 4px)`);
  });
  it('composes with the shared scale, the percent floor, zero ticks and onActive', () => {
    // 1 of 300 is 0.33% of the plot: minBarPct lifts it to 8%, and the 3px floor stays underneath (the taller wins).
    const bars = [{ key: 'a', label: 'Dec 1', value: 1, foot: 1, token: 'chart-neutral' as const }, { key: 'b', label: 'Dec 2', value: 0 }, { key: 'c', label: 'Dec 3', value: 150, marks: ['chart-2' as const] }];
    const out = html(h(BarSeries, { bars, format: fmtCount, label: 'Runs', max: 300, minBarPct: 8, zeroTicks: true, onActive: () => {}, showValues: true, ticks: [0, 2] }));
    expect(out).toContain('>300<'); // the shared top of the scale
    const bar = [...out.matchAll(/wr-bars__bar"[^>]*style="([^"]*)"/g)].map((m) => m[1]);
    expect(bar).toEqual(['height:8%;min-height:3px;background:var(--chart-neutral)', 'height:50%;min-height:3px;background:var(--chart-1)']);
    // The whole-bar foot keeps no separator; the zero day gets main's baseline tick, and no value label.
    expect(out).toMatch(/wr-bars__foot"[^>]*border-top:0/);
    expect(out.match(/wr-bars__tick"/g)).toHaveLength(1);
    expect([...out.matchAll(/wr-bars__val"[^>]*style="[^"]*bottom:([^;"]*)[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]])).toEqual([['calc(max(8%, 3px) + 2px)', '1'], ['calc(max(50%, 3px) + 16px)', '150']]);
    // `ticks` labels columns under the plot; `zeroTicks` marks zero days inside it. Both show.
    const x = out.slice(out.indexOf('wr-chart__x'));
    expect([...x.matchAll(/grid-column:(\d+) \/ span 1[^>]*>([^<]*)</g)].map((m) => m[2])).toEqual(['Dec 1', 'Dec 3']);
    // Without the percent floor the 3px floor alone holds the bar up.
    expect(html(h(BarSeries, { bars, format: fmtCount, label: 'Runs', max: 300 }))).toContain(`height:${(1 / 300) * 100}%;min-height:3px`);
  });
  it('labels the bars named by ticks, each under its own column', () => {
    const bars = days(Array.from({ length: 30 }, (_, i) => i));
    const out = html(h(BarSeries, { bars, format: fmtCount, label: 'Runs', ticks: [0, 7, 14, 21, 29, 99, -1] }));
    const x = out.slice(out.indexOf('wr-chart__x'));
    expect([...x.matchAll(/grid-column:(\d+) \/ span 1[^>]*>([^<]*)</g)].map((m) => [Number(m[1]), m[2]])).toEqual([[1, 'Dec 1'], [8, 'Dec 8'], [15, 'Dec 15'], [22, 'Dec 22'], [30, 'Dec 30']]);
    expect(out).not.toContain('wr-chart__x--sparse');
    // Without ticks a long series keeps its first, middle and last label.
    expect(html(h(BarSeries, { bars, format: fmtCount, label: 'Runs' }))).toContain('wr-chart__x--sparse');
  });
});

describe('SplitBar', () => {
  const p = (vals: (number | null)[]) => vals.map((v, i) => ({ label: i === 0 ? LONG : `Part ${i}`, value: v, token: 'chart-1' as const }));
  it('draws an empty track for no parts', () => {
    const out = html(h(SplitBar, { parts: [], label: 'Agents' }));
    expect(out).toContain('aria-label="Agents: none"');
    expect(out).not.toContain('wr-split__part');
  });
  it('draws one part across the whole bar', () => {
    const out = html(h(SplitBar, { parts: p([3]), label: 'Agents' }));
    expect(out.match(/wr-split__part/g)).toHaveLength(1);
    expect(out).toContain('(100%)');
  });
  it('draws nothing for parts at zero', () => {
    const out = html(h(SplitBar, { parts: p([0, 0]), label: 'Agents' }));
    expect(out).not.toContain('wr-split__part');
  });
  it('keeps a tiny part visible beside a very large one and reads it as under 1%', () => {
    const out = html(h(SplitBar, { parts: p([BIG, 1]), label: 'Agents', format: fmtCount }));
    expect(out.match(/wr-split__part/g)).toHaveLength(2);
    expect(out).toContain('Part 1 1 (&lt;1%)');
  });
  it('shows the rest of a larger total as track, and names long labels in full', () => {
    const out = html(h(SplitBar, { parts: p([1, 1]), total: 4, label: 'Agents' }));
    expect(out).toContain('wr-split__rest');
    expect(out).toContain(LONG);
  });
});

describe('part patterns', () => {
  it('dashed: the fill with a dashed edge drawn as a border, so the focus outline still shows', () => {
    const paint = partPaint('chart-track', 'dashed');
    expect(paint).toEqual({ background: 'var(--chart-track)', border: '1px dashed var(--chart-neutral)', boxSizing: 'border-box' });
    expect(paint).not.toHaveProperty('outline');
    // The other patterns never set an outline either: .is-focus owns it.
    for (const p of ['solid', 'outline', 'hatch'] as const) expect(partPaint('chart-1', p)).not.toHaveProperty('outline');
    expect(partPaint('chart-1')).toEqual({ background: 'var(--chart-1)' });
  });
  it('each pattern has its own swatch for legends and hovers', () => {
    expect([partMark(), partMark('solid'), partMark('hatch'), partMark('outline'), partMark('dashed')]).toEqual(['block', 'block', 'block', 'outline', 'dashedBlock']);
    const swatch = html(h(MarkKey, { token: 'chart-track', kind: 'dashedBlock' }));
    expect(swatch).toContain('border:1px dashed var(--chart-neutral)');
    expect(swatch).toContain('background:var(--chart-track)');
  });
  it('a split bar’s end parts carry the rounded ends, so an edged last part closes inside the bar', () => {
    const out = html(h(SplitBar, { label: 'Rules by mode', parts: [{ label: 'Enforce', value: 2, token: 'chart-1' }, { label: 'Watch', value: 8, token: 'chart-neutral' }, { label: 'Off', value: 1, token: 'chart-track', pattern: 'dashed' }] }));
    const parts = [...out.matchAll(/class="wr-split__part" style="([^"]*)"/g)].map((m) => m[1]);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain('border-radius:99px 0px 0px 99px');
    expect(parts[1]).not.toContain('border-radius');
    expect(parts[2]).toContain('border-radius:0px 99px 99px 0px');
    expect(parts[2]).toContain('border:1px dashed var(--chart-neutral)');
    // With track after the last part, the bar's own end is the track's: the part stays square.
    const short = html(h(SplitBar, { label: 'x', total: 10, parts: [{ label: 'Off', value: 1, token: 'chart-track', pattern: 'dashed' }] }));
    expect(short).toContain('border-radius:99px 0px 0px 99px');
  });
});

describe('MeterBar', () => {
  it('reads "No data" for a null value and draws no fill', () => {
    const out = html(h(MeterBar, { value: null, max: 10, label: 'lead-agent' }));
    expect(out).toContain('aria-valuetext="No data"');
    expect(out).not.toContain('wr-meter__fill');
  });
  it('draws nothing when the max is zero', () => {
    expect(html(h(MeterBar, { value: 0, max: 0, label: 'x' }))).not.toContain('wr-meter__fill');
    // Valid meter values: max stays above min, and a missing value has no number.
    expect(html(h(MeterBar, { value: 0, max: 0, label: 'x' }))).toContain('aria-valuemax="1"');
    expect(html(h(MeterBar, { value: null, max: 10, label: 'x' }))).not.toContain('aria-valuenow');
    expect(html(h(MeterBar, { value: 4, max: 10, label: 'x' }))).toContain('aria-valuenow="4"');
  });
  it('caps a value over the max at the full track', () => {
    expect(html(h(MeterBar, { value: BIG, max: 10, label: 'x', format: fmtTokens }))).toContain('width:100%');
  });
  it('drops the tab stop when not interactive', () => {
    expect(html(h(MeterBar, { value: 1, max: 2, label: LONG, interactive: false }))).not.toContain('tabindex');
  });
});

describe('SegmentStrip', () => {
  it('draws an empty strip for no segments', () => {
    const out = html(h(SegmentStrip, { segments: [], label: 'Settings' }));
    expect(out).toContain('Settings: none');
    expect(out).toContain('wr-strip__empty');
  });
  it('draws one cell per count, n of t', () => {
    const out = html(h(SegmentStrip, { segments: [{ count: 6, token: 'ok', label: 'Passed' }, { count: 2, token: 'chart-neutral', label: 'Incomplete', pattern: 'outline' }], label: 'Settings' }));
    expect(out.match(/wr-strip__cell/g)).toHaveLength(8);
    expect(out).toContain('6 Passed, 2 Incomplete (of 8)');
  });
  it('skips zero counts', () => {
    expect(html(h(SegmentStrip, { segments: [{ count: 0, token: 'ok', label: 'Passed' }], label: 'S' }))).toContain('wr-strip__empty');
  });
  it('draws one block per segment for very large counts', () => {
    const out = html(h(SegmentStrip, { segments: [{ count: BIG, token: 'ok', label: LONG }, { count: 1, token: 'bad', label: 'x' }], label: 'S' }));
    expect(out.match(/wr-strip__cell/g)).toHaveLength(2);
    expect(out).toContain(LONG);
  });
});

describe('ProgressRing', () => {
  it('shows the null text under an empty ring', () => {
    const out = html(h(ProgressRing, { value: null, total: 4, label: 'Passed', nullText: 'Not checked yet' }));
    expect(out).toContain('Not checked yet');
    expect(out).toContain('aria-label="Passed: Not checked yet"');
    expect(out.match(/<circle/g)).toHaveLength(1);
  });
  it('treats a value that is not a finite number as missing, not as 0', () => {
    for (const bad of [NaN, Infinity]) {
      expect(html(h(ProgressRing, { value: bad, total: 4, label: 'Passed', nullText: 'Not checked yet' }))).toContain('aria-label="Passed: Not checked yet"');
    }
  });
  it('draws 0 of 0 as an empty ring', () => {
    const out = html(h(ProgressRing, { value: 0, total: 0, label: 'Passed' }));
    expect(out).toContain('Passed: 0 of 0');
    expect(out.match(/<circle/g)).toHaveLength(1);
  });
  it('caps a value above the total', () => {
    expect(html(h(ProgressRing, { value: BIG, total: 4, label: LONG }))).toContain(`${LONG}: 4 of 4`);
  });
});

describe('StatusWord', () => {
  it('always shows a word, with the reason under it', () => {
    const out = html(h(StatusWord, { status: 'failing', reason: 'Two settings didn’t pass.' }));
    expect(out).toContain('Failing');
    expect(out).toContain('wr-pill--bad');
    expect(out).toContain('Two settings didn’t pass.');
  });
  it('uses a ring dot for plain statuses and reads an unknown value as Unknown', () => {
    expect(html(h(StatusWord, { status: 'not_checked' }))).toContain('wr-pill__dot--ring');
    expect(html(h(StatusWord, { status: 'nope' as never }))).toContain('Unknown');
  });
});

describe('Legend, ChartCard and StatCard', () => {
  it('pairs each legend word with a swatch in the mark’s pattern', () => {
    const out = html(h(Legend, { items: [{ label: 'With WhiteRoom', token: 'chart-1' }, { label: 'Without, est.', token: 'chart-neutral', kind: 'dashed' }] }));
    expect(out).toContain('With WhiteRoom');
    expect(out).toContain('dashed');
  });
  it('shows each state: loading skeleton, empty text, error with Try again, partial note', () => {
    expect(html(h(ChartCard, { title: 'Calls', state: 'loading' }))).toContain('role="status"');
    expect(html(h(ChartCard, { title: h('b', null, 'Calls'), name: 'Calls by day', state: 'loading' }))).toContain('Loading Calls by day');
    expect(html(h(ChartCard, { title: 'Calls', state: 'empty', emptyText: 'No calls yet.' }))).toContain('No calls yet.');
    const err = html(h(ChartCard, { title: 'Calls', state: 'error', errorText: 'Couldn’t load calls.', onRetry: () => {} }));
    expect(err).toContain('Try again');
    expect(err).toContain('role="alert"');
    const part = html(h(ChartCard, { title: 'Calls', state: 'partial', note: 'Some hours are missing.' }, 'chart'));
    expect(part).toContain('Some hours are missing.');
    expect(part).toContain('chart');
  });
  it('offers Table view only with a table and data', () => {
    const table = { columns: [], rows: [], rowKey: () => '' };
    expect(html(h(ChartCard, { title: 'Calls', table }, 'chart'))).toContain('Table view');
    expect(html(h(ChartCard, { title: 'Calls', table, state: 'empty' }))).not.toContain('Table view');
  });
  it('dims the old chart while refreshing', () => {
    expect(html(h(ChartCard, { title: 'Calls', refreshing: true }, 'chart'))).toContain('opacity:0.55');
  });
  it('puts a trend beside the stat card value', () => {
    const out = html(h(StatCard, { variant: 'card', label: 'Calls', value: '1,204', trend: h('i', null, 'spark') }));
    expect(out).toContain('wr-stat-card__trend');
    expect(html(h(StatCard, { variant: 'card', label: 'Calls', value: '1' }))).not.toContain('wr-stat-card__trend');
  });
  it('reads a point as text for the live region', () => {
    expect(tipText({ label: 'Fri, Dec 4', rows: [{ name: 'Calls', value: '12' }, { name: 'Flagged', value: '' }] })).toBe('Fri, Dec 4. Calls 12, Flagged');
  });
});

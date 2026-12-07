// @vitest-environment happy-dom
// Runs' charts on the shared ChartCard and BarSeries (Dashboard UX spec, C4):
// a titled day card with true bar heights, the busiest count, the flagged foot
// and the rule-activity dot; and the hour card with counts, the rule-activity
// dot, "Showing …" and Back to 30 days. Every value equals what the old strip
// drew for the same counts. On phones both scroll sideways (bars stay
// tappable): where they open, and that a poll never moves the person.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { barFoot } from '@whiteroom/ui';
import { DayStrip } from '@/components/runs/DayStrip';
import { HourStrip } from '@/components/runs/HourStrip';
import { dayBars, hourBars, HOUR_TICKS, tickIndexes } from '@/components/runs/strip';
import { clampSpan, runsDays, stripDays } from '@/lib/runs';
import type { RunDayCount } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const days = (flagged: boolean) => Array.from({ length: 30 }, (_, i) => ({ day: `2026-09-${String(i + 1).padStart(2, '0')}`, runs: i === 20 ? 47 : i % 3, ...(flagged ? { flagged: i === 20 ? 4 : 0 } : {}) }));

async function mount(node: React.ReactElement) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(node); });
  return { el, done: async () => { await act(async () => root.unmount()); el.remove(); } };
}

const cols = (el: Element) => [...el.querySelectorAll<HTMLElement>('.wr-bars__col')];
const bar = (col: Element) => col.querySelector<HTMLElement>('.wr-bars__bar');
const click = (b: Element | null | undefined) => act(async () => { (b as HTMLElement).click(); });
const button = (el: Element, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === text);
/** A Table view's body rows, cell by cell. */
const tableRows = (el: Element) => [...el.querySelectorAll('.wr-table__row:not(.wr-table__row--head)')].map((r) => [...r.children].map((c) => c.textContent));

// What the strip drew before the shared chart (DayStrip.tsx on main at 7af6b219), for the same counts.
const old = {
  max: (ds: RunDayCount[]) => Math.max(0, ...ds.map((d) => d.runs)),
  /** barHeight's share of the busiest day, in percent (it also kept a 3px sliver, and a 1px line for none). */
  pct: (n: number, max: number) => (n ? (n / Math.max(1, max)) * 100 : 0),
  flagged: (d: RunDayCount, known: boolean) => (known && d.flagged ? Math.min(d.flagged, d.runs) : 0),
  rule: (d: RunDayCount) => !!d.ruleActivity,
};

const xLabels = (el: Element) => [...el.querySelectorAll<HTMLElement>('.wr-chart__x > span')].map((s) => [parseInt(s.style.gridColumn, 10), s.textContent]);

describe('date and hour labels', () => {
  it('ticks the first day, every 7th and the last, and every third hour, as the old strips did', () => {
    expect(tickIndexes(30)).toEqual([0, 7, 14, 21, 29]);
    expect(tickIndexes(1)).toEqual([0]);
    expect(HOUR_TICKS).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
  });
  it('puts each label under its own bar, so one is always in view where the chart scrolls', async () => {
    const d = await mount(h(DayStrip, { days: days(false), selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false }));
    expect(xLabels(d.el)).toEqual([[1, 'Tue, Sep 1'], [8, 'Tue, Sep 8'], [15, 'Tue, Sep 15'], [22, 'Tue, Sep 22'], [30, 'Wed, Sep 30']]);
    await d.done();
    const hr = await mount(h(HourStrip, { dayName: 'Sat, Oct 24', hours: [{ hour: 20, runs: 9 }], selected: null, onBack: () => {} }));
    expect(xLabels(hr.el)).toEqual([[1, '12 am'], [4, '3 am'], [7, '6 am'], [10, '9 am'], [13, '12 pm'], [16, '3 pm'], [19, '6 pm'], [22, '9 pm']]);
    await hr.done();
  });
});

describe('day labels where they would overlap (a phone, a larger text size)', () => {
  // Bars `px` wide, labels `w` wide centred under their bar: happy-dom draws nothing, so the label boxes are given.
  function lay(px: number, w: number) {
    return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const col = parseInt(this.style.gridColumn, 10);
      if (!this.parentElement?.classList.contains('wr-chart__x') || !col) return new DOMRect(0, 0, 0, 0);
      const mid = (col - 0.5) * px;
      return new DOMRect(mid - w / 2, 0, w, 16);
    });
  }
  const props = { days: days(false), selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false };

  it('keeps a label a week when they fit', async () => {
    const spy = lay(40, 90);
    const d = await mount(h(DayStrip, props));
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 8, 15, 22, 30]);
    await d.done();
    spy.mockRestore();
  });

  it('labels every two weeks, then only the first and last day, then only the last, as the room shrinks', async () => {
    let spy = lay(12, 90);
    let d = await mount(h(DayStrip, props));
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 15, 30]);
    await d.done(); spy.mockRestore();
    spy = lay(5, 90);
    d = await mount(h(DayStrip, props));
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 30]);
    await d.done(); spy.mockRestore();
    spy = lay(2, 90);
    d = await mount(h(DayStrip, props));
    expect(xLabels(d.el).map(([c]) => c)).toEqual([30]);
    await d.done(); spy.mockRestore();
  });
});

describe('day labels after a resize', () => {
  it('a wider chart (or a smaller text size) goes back to a label a week', async () => {
    // Bars 12px wide first: labels every two weeks. Then the chart is resized to 40px bars.
    let px = 12;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const col = parseInt(this.style.gridColumn, 10);
      if (!this.parentElement?.classList.contains('wr-chart__x') || !col) return new DOMRect(0, 0, 0, 0);
      return new DOMRect((col - 0.5) * px - 45, 0, 90, 16);
    });
    const observers: Array<(entries: Array<{ contentRect: { width: number; height: number } }>) => void> = [];
    const RO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(cb: never) { observers.push(cb); } observe() {} unobserve() {} disconnect() {} } as never;
    const size = (width: number) => act(async () => { for (const cb of observers) cb([{ contentRect: { width, height: 120 } }]); });
    const d = await mount(h(DayStrip, { days: days(false), selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false }));
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 15, 30]);
    await size(360);
    px = 40;
    await size(1200);
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 8, 15, 22, 30]);
    // Narrower again: thinned again.
    px = 12;
    await size(360);
    expect(xLabels(d.el).map(([c]) => c)).toEqual([1, 15, 30]);
    await d.done();
    globalThis.ResizeObserver = RO;
    spy.mockRestore();
  });
});

describe('a quiet day next to a busy one', () => {
  it('still shows the day’s bar, and its one flagged run', async () => {
    const skewed = days(false).map((d, i) => ({ ...d, runs: i === 10 ? 60 : i === 29 ? 1 : i === 28 ? 2 : 0, flagged: i === 29 ? 1 : i === 10 ? 3 : 0 }));
    const { el, done } = await mount(h(DayStrip, { days: skewed, selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: true }));
    const quiet = bar(cols(el)[29])!;
    // 1 of 60 is under 2% of a 72px plot: the bar keeps 3px, as before, and the foot is all of it with no separator over it.
    expect(parseFloat(quiet.style.height)).toBeCloseTo((1 / 60) * 100, 6);
    expect(quiet.style.minHeight).toBe('3px');
    const foot = quiet.querySelector<HTMLElement>('.wr-bars__foot')!;
    expect(foot.style.height).toBe('100%');
    expect(foot.style.minHeight).toBe('2px');
    expect(foot.style.borderTopWidth).toBe('0px');
    expect(foot.style.background).toBe('var(--warn)');
    // An unflagged short bar keeps 3px too; a part-flagged busy bar keeps 2px of amber under its separator.
    expect(bar(cols(el)[28])!.style.minHeight).toBe('3px');
    expect(cols(el)[28].querySelector('.wr-bars__foot')).toBeNull();
    const busy = cols(el)[10].querySelector<HTMLElement>('.wr-bars__foot')!;
    expect(busy.style.minHeight).toBe('4px');
    expect(busy.style.borderTopWidth).toBe('');
    await done();
  });
});

describe('bars for three picked ranges', () => {
  const NOW = new Date(2026, 8, 30, 15, 0).getTime();
  const counts: RunDayCount[] = [
    { day: '2026-09-02', runs: 3, flagged: 1, ruleActivity: 0 },
    { day: '2026-09-12', runs: 47, flagged: 4, ruleActivity: 6 },
    { day: '2026-09-24', runs: 5, flagged: 9, ruleActivity: 2 },
    { day: '2026-09-29', runs: 1, flagged: 0 },
    { day: '2026-09-30', runs: 12, flagged: 2, ruleActivity: 1 },
  ];
  const strip = stripDays(counts, 30, '2026-09-30') as RunDayCount[];
  const ranges: [string, { fromDay: string; toDay: string }][] = [
    ['today', runsDays('today', NOW)],
    ['last 7 days', runsDays('7d', NOW)],
    ['last 30 days', runsDays('30d', NOW)],
    ['custom', { fromDay: '2026-09-10', toDay: '2026-09-25' }],
  ];
  for (const [name, span] of ranges) {
    it(`${name}: runs, flagged, rule activity and the range equal the old strip`, () => {
      const inRange = (d: string) => d >= span.fromDay && d <= span.toDay;
      const bars = dayBars(strip, { flaggedKnown: true, inRange, now: NOW });
      expect(bars.map((b) => b.key)).toEqual(strip.map((d) => d.day));
      expect(bars.map((b) => b.value)).toEqual(strip.map((d) => d.runs));
      expect(bars.map((b) => barFoot(b))).toEqual(strip.map((d) => old.flagged(d, true)));
      expect(bars.map((b) => !!b.marks?.length)).toEqual(strip.map(old.rule));
      expect(bars.map((b) => b.token === 'chart-1')).toEqual(strip.map((d) => inRange(d.day)));
      expect(bars.filter((b) => b.token !== 'chart-1').every((b) => b.token === 'chart-neutral')).toBe(true);
    });
  }
  it('spans come from the page’s own range helpers', () => {
    expect(runsDays('7d', NOW)).toEqual({ fromDay: '2026-09-24', toDay: '2026-09-30' });
    expect(clampSpan('2026-09-10', '2026-09-25', { today: '2026-09-30', oldest: null })).toEqual({ from: '2026-09-10', to: '2026-09-25' });
  });
  it('draws each bar at the old height, with the old busiest count and flagged share', async () => {
    const { el, done } = await mount(h(DayStrip, { days: strip, selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: true }));
    const max = old.max(strip);
    expect(el.querySelector('.wr-chart__ymax')?.textContent).toBe(String(max));
    cols(el).forEach((c, i) => {
      const d = strip[i];
      const want = old.pct(d.runs, max);
      if (!want) { expect(bar(c)).toBeNull(); return; }
      expect(parseFloat(bar(c)!.style.height)).toBeCloseTo(want, 6);
      const foot = c.querySelector<HTMLElement>('.wr-bars__foot');
      const flagged = old.flagged(d, true);
      if (!flagged) expect(foot).toBeNull();
      else expect(parseFloat(foot!.style.height)).toBeCloseTo((flagged / d.runs) * 100, 6);
      expect(!!c.querySelector('.wr-bars__mark')).toBe(old.rule(d));
    });
    await done();
  });
  it('leaves the flagged foot out when the engine doesn’t count it', () => {
    const bars = dayBars(strip, { flaggedKnown: false, inRange: () => true, now: NOW });
    expect(bars.every((b) => b.foot === undefined)).toBe(true);
  });
  it('while the counts load: every day a gap, never a 0 or "None" that isn’t known yet', async () => {
    const none = stripDays([], 30, '2026-09-30') as RunDayCount[];
    const bars = dayBars(none, { flaggedKnown: false, inRange: () => true, pending: true, now: NOW });
    expect(bars.map((b) => b.value)).toEqual(Array(30).fill(null));
    const { el, done } = await mount(h(DayStrip, { days: none, selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false, pending: true }));
    expect(el.querySelectorAll('.wr-bars__col')).toHaveLength(30);
    expect(el.querySelector('.wr-bars__bar')).toBeNull();
    expect(el.textContent).not.toContain('None in this range');
    // Nor a busiest count of 0 that nobody has read yet.
    expect(el.querySelector('.wr-chart__ymax')?.textContent?.trim()).toBe('');
    await click(button(el, 'Table view'));
    expect(tableRows(el)[0]).toEqual(['Tue, Sep 1', '—']);
    await done();
  });
  it('an empty fleet: 30 days of none, no bars and no busiest count, as before', async () => {
    const none = stripDays([], 30, '2026-09-30') as RunDayCount[];
    const bars = dayBars(none, { flaggedKnown: true, inRange: () => true, now: NOW });
    expect(bars).toHaveLength(30);
    expect(bars.every((b) => b.value === 0 && barFoot(b) === 0 && !b.marks)).toBe(true);
    const { el, done } = await mount(h(DayStrip, { days: none, selected: null, inRange: () => true, onPick: () => {}, title: 'Runs per day · last 30 days', legend: 'Last 7 days · 0 runs', flaggedKnown: true }));
    expect(old.max(none)).toBe(0);
    expect(el.querySelectorAll('.wr-bars__col')).toHaveLength(30);
    expect(el.querySelector('.wr-bars__bar')).toBeNull();
    expect(el.textContent).toContain('None in this range');
    // The old strip left "Busiest day" out of the chart's name with no runs.
    expect(el.querySelector('.wr-bars')?.getAttribute('aria-label')).toBe('Runs per day. None in this range');
    await done();
    expect(hourBars([]).map((b) => b.value)).toEqual(Array(24).fill(0));
  });
});

describe('day chart', () => {
  it('has a title, a legend, the busiest count and the flagged segment when known', async () => {
    const pick = vi.fn();
    const { el, done } = await mount(h(DayStrip, { days: days(true), selected: null, inRange: (d: string) => d >= '2026-09-24', onPick: pick, title: 'Runs per day · last 30 days', legend: 'Last 7 days · 60 runs · select a day to see its hours', flaggedKnown: true }));
    expect(el.querySelector('h2')?.textContent).toBe('Runs per day · last 30 days');
    // Back to 30 days puts focus on the title, by this id.
    expect(el.querySelector('#runs-per-day')?.getAttribute('tabindex')).toBe('-1');
    expect(el.textContent).toContain('Last 7 days · 60 runs · select a day to see its hours');
    expect(el.textContent).toContain('Flagged');
    expect(el.textContent).toContain('Earlier');
    expect(el.querySelector('.wr-chart__ymax')?.textContent).toBe('47');
    expect(el.querySelectorAll('.wr-bars__foot')).toHaveLength(1);
    // Busiest-day wording never says "1 runs".
    expect(el.querySelector('.wr-bars')?.getAttribute('aria-label')).toContain('with 47 runs.');
    // In range in the first chart colour, earlier days neutral.
    const drawn = cols(el).map((c) => bar(c)?.style.background);
    expect(drawn.slice(23).filter(Boolean).every((b) => b === 'var(--chart-1)')).toBe(true);
    expect(drawn.slice(0, 23).filter(Boolean).every((b) => b === 'var(--chart-neutral)')).toBe(true);
    const busiest = cols(el)[20];
    expect(bar(busiest)!.style.height).toBe('100%');
    expect(busiest.querySelector<HTMLElement>('.wr-bars__foot')!.style.height).toBe(`${(4 / 47) * 100}%`);
    await click(busiest);
    expect(pick).toHaveBeenCalledWith('2026-09-21');
    // The hover reads the day's counts.
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Mon, Sep 2147Runs4Flagged');
    await done();
  });
  it('picking the picked day again goes back', async () => {
    const pick = vi.fn();
    const { el, done } = await mount(h(DayStrip, { days: days(true), selected: '2026-09-21', inRange: () => true, onPick: pick, title: 't', legend: 'l', flaggedKnown: true }));
    expect(cols(el)[20].className).toContain('is-selected');
    await click(cols(el)[20]);
    expect(pick).toHaveBeenCalledWith(null);
    await done();
  });
  it('leaves out the flagged key and segments on engines that don’t count them', async () => {
    const { el, done } = await mount(h(DayStrip, { days: days(true), selected: null, inRange: () => false, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false }));
    expect(el.textContent).not.toContain('Flagged');
    expect(el.querySelector('.wr-bars__foot')).toBeNull();
    // Nor does the hover claim a flagged count the chart doesn't draw.
    await click(cols(el)[20]);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Mon, Sep 2147Runs');
    await done();
  });
  it('pages with ‹ ›, and keeps them (and says why) when the counts can’t be loaded', async () => {
    const earlier = vi.fn();
    const { el, done } = await mount(h(DayStrip, { days: days(true), selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: true, onEarlier: earlier, note: 'Couldn’t load the runs per day for these days. Retrying…' }));
    expect(el.textContent).toContain('Couldn’t load the runs per day for these days. Retrying…');
    expect(el.querySelector('.wr-bars')).toBeNull();
    const [prev, next] = [el.querySelector('[aria-label="Earlier 30 days"]')!, el.querySelector('[aria-label="Later 30 days"]')!];
    expect(prev.getAttribute('aria-disabled')).toBe('false');
    expect(next.getAttribute('aria-disabled')).toBe('true');
    await click(prev);
    expect(earlier).toHaveBeenCalledTimes(1);
    await done();
  });
  it('Table view lists the same counts as the bars', async () => {
    const withRules = days(true).map((d, i) => ({ ...d, ruleActivity: i === 20 ? 6 : 0 }));
    const { el, done } = await mount(h(DayStrip, { days: withRules, selected: null, inRange: () => true, onPick: () => {}, title: 'Runs per day · last 30 days', legend: 'l', flaggedKnown: true }));
    await click(button(el, 'Table view'));
    const rows = tableRows(el);
    expect(rows).toHaveLength(30);
    expect(rows[20]).toEqual(['Mon, Sep 21', '47', '4', 'Yes']);
    expect(rows[1]).toEqual(['Wed, Sep 2', '1', '0', '—']);
    expect(rows.map((r) => Number(r[1]))).toEqual(withRules.map((d) => d.runs));
    await click(button(el, 'Chart view'));
    expect(cols(el)).toHaveLength(30);
    await done();
  });
});

describe('day chart rule activity', () => {
  it('marks days with rule activity and keys it, when the engine counts it', async () => {
    const withRules = days(false).map((d, i) => ({ ...d, ruleActivity: i === 20 ? 6 : 0 }));
    const { el, done } = await mount(h(DayStrip, { days: withRules, selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false }));
    expect(el.querySelectorAll('.wr-bars__mark')).toHaveLength(1);
    expect(cols(el)[20].querySelector<HTMLElement>('.wr-bars__mark')!.style.background).toBe('var(--chart-2)');
    expect(el.textContent).toContain('Rule activity');
    // All 30 days are in range: no "Earlier" key.
    expect(el.textContent).not.toContain('Earlier');
    await click(cols(el)[20]);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Mon, Sep 2147RunsRule activity');
    await done();
    const one = await mount(h(DayStrip, { days: [{ day: '2026-09-01', runs: 1 }], selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false }));
    expect(one.el.textContent).not.toContain('Rule activity');
    expect(one.el.querySelector('.wr-bars')?.getAttribute('aria-label')).toContain('with 1 run.');
    await one.done();
  });
});

describe('hour chart', () => {
  it('shows counts, marks hours with rule activity, and offers All hours and Back to 30 days', async () => {
    const pick = vi.fn();
    const back = vi.fn();
    const { el, done } = await mount(h(HourStrip, { dayName: 'Sat, Oct 24', hours: [{ hour: 20, runs: 9, ruleActivity: 6 }, { hour: 21, runs: 2, ruleActivity: 0 }], selected: 21, onPick: pick, onBack: back }));
    expect(el.querySelector('h2')?.textContent).toBe('Sat, Oct 24 by hour');
    expect(el.querySelector('#runs-by-hour')?.getAttribute('tabindex')).toBe('-1');
    expect(el.textContent).toContain('Showing 9 pm–10 pm');
    expect(cols(el)).toHaveLength(24);
    expect([...el.querySelectorAll('.wr-bars__val')].map((c) => c.textContent)).toEqual(['9', '2']);
    expect(bar(cols(el)[20])!.style.height).toBe('100%');
    expect(parseFloat(bar(cols(el)[21])!.style.height)).toBeCloseTo((2 / 9) * 100, 6);
    expect(el.querySelectorAll('.wr-bars__mark')).toHaveLength(1);
    expect(el.textContent).toContain('Hour with rule activity');
    expect(el.textContent).toContain('Runs started that hour · select an hour to see its runs');
    expect(cols(el)[21].className).toContain('is-selected');
    // An hour with runs lists them; an hour with none does nothing; the picked hour un-picks.
    await click(cols(el)[20]);
    expect(pick).toHaveBeenLastCalledWith(20);
    pick.mockClear();
    await click(cols(el)[3]);
    expect(pick).not.toHaveBeenCalled();
    await click(cols(el)[21]);
    expect(pick).toHaveBeenLastCalledWith(null);
    pick.mockClear();
    await click(button(el, 'All hours'));
    expect(pick).toHaveBeenCalledWith(null);
    await click(button(el, 'Back to 30 days'));
    expect(back).toHaveBeenCalled();
    await click(button(el, 'Table view'));
    const rows = tableRows(el);
    expect(rows).toHaveLength(24);
    expect(rows[20]).toEqual(['8 pm', '9', 'Yes']);
    expect(rows[21]).toEqual(['9 pm', '2', '—']);
    expect(rows[0]).toEqual(['12 am', '0', '—']);
    await done();
  });
  it('says so when the day has no runs, and hides the rule key without the data', async () => {
    const { el, done } = await mount(h(HourStrip, { dayName: 'Sun, Oct 25', hours: [], selected: null, onBack: () => {} }));
    expect(el.textContent).toContain('No runs that day.');
    expect(button(el, 'Back to 30 days')).toBeTruthy();
    await done();
    const second = await mount(h(HourStrip, { dayName: 'Sun, Oct 25', hours: [{ hour: 3, runs: 1 }], selected: null, onBack: () => {} }));
    expect(second.el.textContent).not.toContain('rule activity');
    // No hour picking on engines that can't list one hour: the bars only show counts.
    expect(second.el.textContent).not.toContain('select an hour');
    expect(cols(second.el)[3].className).not.toContain('is-link');
    await second.done();
  });
});

describe('chart scrolling (phones)', () => {
  const sizes: Record<string, PropertyDescriptor | undefined> = {};
  beforeAll(() => {
    for (const [k, v] of [['scrollWidth', 960], ['clientWidth', 320]] as const) {
      sizes[k] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, k);
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
    }
  });
  afterAll(() => { for (const k of Object.keys(sizes)) if (sizes[k]) Object.defineProperty(HTMLElement.prototype, k, sizes[k]!); });

  it('opens the day chart on the newest day, centres a pick, and stays put across polls', async () => {
    const props = (selected: string | null = null) => ({ days: days(false), selected, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => root.render(h(DayStrip, props())));
    const strip = el.querySelector('.wr-bars__scroll') as HTMLElement;
    expect(strip.scrollLeft).toBe(960);
    strip.scrollLeft = 120;
    await act(async () => root.render(h(DayStrip, props())));
    expect(strip.scrollLeft).toBe(120);
    await act(async () => root.render(h(DayStrip, props('2026-09-10'))));
    expect(strip.scrollLeft).toBe((9.5 / 30) * 960 - 160);
    await act(async () => root.unmount());
    el.remove();
  });

  it('opens the day chart on the newest day again when a failure note clears', async () => {
    const props = (note?: string) => ({ days: days(false), selected: null, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false, note });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => root.render(h(DayStrip, props('Couldn’t load'))));
    expect(el.querySelector('.wr-bars__scroll')).toBeNull();
    await act(async () => root.render(h(DayStrip, props())));
    expect((el.querySelector('.wr-bars__scroll') as HTMLElement).scrollLeft).toBe(960);
    await act(async () => root.unmount());
    el.remove();
  });

  it('opens the hour chart on the busiest hour once per day', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const render = (dayName: string, hours: { hour: number; runs: number }[]) => act(async () => { root.render(h(HourStrip, { dayName, hours, selected: null, onPick: () => {}, onBack: () => {} })); });
    await render('Mon, Oct 26', [{ hour: 18, runs: 5 }, { hour: 9, runs: 1 }]);
    const wrap = el.querySelector('.wr-bars__scroll') as HTMLElement;
    expect(wrap.scrollLeft).toBe((18.5 / 24) * 960 - 160);
    wrap.scrollLeft = 40;
    await render('Mon, Oct 26', [{ hour: 18, runs: 5 }, { hour: 9, runs: 9 }]);
    expect(wrap.scrollLeft).toBe(40);
    await render('Tue, Oct 27', [{ hour: 6, runs: 3 }]);
    expect((el.querySelector('.wr-bars__scroll') as HTMLElement).scrollLeft).toBe((6.5 / 24) * 960 - 160);
    // A day with no runs yet waits, then opens on its first busy hour once one arrives.
    await render('Wed, Oct 28', []);
    expect(el.querySelector('.wr-bars__scroll')).toBeNull();
    await render('Wed, Oct 28', [{ hour: 12, runs: 1 }]);
    expect((el.querySelector('.wr-bars__scroll') as HTMLElement).scrollLeft).toBe((12.5 / 24) * 960 - 160);
    await act(async () => root.unmount());
    el.remove();
  });
  it('reopens on the newest or picked day, and the busiest hour, coming back from Table view', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const dayProps = (selected: string | null) => ({ days: days(false), selected, inRange: () => true, onPick: () => {}, title: 't', legend: 'l', flaggedKnown: false });
    const scroll = () => el.querySelector('.wr-bars__scroll') as HTMLElement;
    await act(async () => root.render(h(DayStrip, dayProps(null))));
    scroll().scrollLeft = 120;
    await click(button(el, 'Table view'));
    expect(el.querySelector('.wr-bars__scroll')).toBeNull();
    await click(button(el, 'Chart view'));
    expect(scroll().scrollLeft).toBe(960);
    await act(async () => root.render(h(DayStrip, dayProps('2026-09-10'))));
    await click(button(el, 'Table view'));
    await click(button(el, 'Chart view'));
    expect(scroll().scrollLeft).toBe((9.5 / 30) * 960 - 160);
    await act(async () => root.render(h(HourStrip, { dayName: 'Mon, Oct 26', hours: [{ hour: 18, runs: 5 }], selected: null, onPick: () => {}, onBack: () => {} })));
    expect(scroll().scrollLeft).toBe((18.5 / 24) * 960 - 160);
    await click(button(el, 'Table view'));
    await click(button(el, 'Chart view'));
    expect(scroll().scrollLeft).toBe((18.5 / 24) * 960 - 160);
    await act(async () => root.unmount());
    el.remove();
  });
});

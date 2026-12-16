'use client';

import { useState } from 'react';
import { BarSeries, ChartCard, Legend, MeterBar, SplitBar, TrendLine, type ChartState, type Column, type LegendItem } from '@whiteroom/ui';
import { hourSplitsDays } from '@/lib/chart-series';
import { fmtCount, fmtTokens, partialMark, plural, usd } from '@/lib/format';
import type { GovernanceTally } from '@/lib/governance';
import { RULE_BAR_WORDS, ruleBarParts, weekSum, type WeekChartDay } from '@/lib/home-week-chart';
import { viewerZone } from '@/lib/zone-time';
import css from './home-charts.module.css';

/** The page-scoped class names (Overview's charts). */
export const homeChartCss = css;

/** "Fri, Dec 4 · 240 calls · 2 flagged": the day in words, with only what is known. */
export function weekDayLine(d: WeekChartDay): string {
  const bits = [d.isToday ? `Today, ${d.title}` : d.title];
  bits.push(d.calls == null ? 'calls not loaded' : `${fmtCount(d.calls)} ${plural(d.calls, 'call')}`);
  if (d.flagged != null) bits.push(`${fmtCount(d.flagged)} flagged`);
  return bits.join(' · ');
}

/** The This week bars' height: two thirds of the 120px they had below the agents, so the first agent row stays on the first screen. */
export const WEEK_PLOT_PX = 80;

/**
 * This week: model calls per day for the last 7 days, today highlighted, with
 * a dot on a day that has flagged runs. `loaded` is false until the week's
 * first read lands; `days` then has gaps for the earlier days when that read
 * failed (`failed`). `todayFailed`: today's own read is failing.
 */
export function ThisWeekCard({ days, loaded, failed, todayFailed = false }: { days: WeekChartDay[]; loaded: boolean; failed: boolean; todayFailed?: boolean }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const today = days[days.length - 1];
  const shown = days.find((d) => d.day === hovered) ?? days.find((d) => d.day === picked) ?? today;
  const anyFlagged = days.some((d) => d.flagged != null);
  // "No calls this week" only when every day is known to be 0: a day that didn't load is never called 0.
  // "Couldn't load" only when a read failed: a day not read yet (just after midnight, until the next read) is still loading.
  const state: ChartState = !loaded ? 'loading' : failed ? 'error'
    : days.some((d) => (d.calls ?? 0) > 0) ? 'ready'
    : days.some((d) => d.calls == null) ? (todayFailed ? 'error' : 'loading') : 'empty';
  const legend: LegendItem[] = [{ label: 'Model calls', token: 'chart-1', kind: 'block' }];
  if (anyFlagged) legend.push({ label: 'Flagged run', token: 'chart-3', kind: 'dot' });
  const columns: Column<WeekChartDay>[] = [
    { key: 'day', header: 'Day', width: 'minmax(140px,1fr)', render: (d) => (d.isToday ? `${d.title} (today)` : d.title) },
    { key: 'calls', header: 'Model calls', width: 'minmax(110px,1fr)', numeric: true, render: (d) => (d.calls == null ? '—' : fmtCount(d.calls)) },
    ...(anyFlagged ? [{ key: 'flagged', header: 'Flagged runs', width: 'minmax(110px,1fr)', numeric: true, render: (d: WeekChartDay) => (d.flagged == null ? '—' : fmtCount(d.flagged)) }] : []),
  ];
  const splits = hourSplitsDays(viewerZone(), Date.now() - 6 * 86_400_000, Date.now());
  return (
    <ChartCard<WeekChartDay>
      // Drawn inside the This week row (the collapsed view), so its own title says what the chart is, one level down.
      title="Model calls per day"
      name="This week"
      headingLevel={3}
      hint={`Model calls on each of the last 7 days, in your time zone. Today's bar is the Model calls figure above and moves with it.${anyFlagged ? ' A dot marks a day with flagged runs.' : ''}${splits ? ' In your time zone an hour can cross midnight: it counts on the day it starts, and the one that runs into today counts as today, as in the figures above.' : ''}`}
      legend={legend}
      table={{ columns, rows: days, rowKey: (d) => d.day }}
      state={state}
      emptyText="No calls this week"
      errorText="Couldn’t load this week. Retrying…"
      height={WEEK_PLOT_PX + 34}
    >
      <p className={`${css.weekLine} wr-home-week__line`}>{weekDayLine(shown)}</p>
      <BarSeries
        bars={days.map((d) => ({ key: d.day, label: d.label, value: d.calls, marks: d.flagged ? ['chart-3' as const] : undefined }))}
        format={fmtCount}
        label="Model calls per day, last 7 days"
        valueName="calls"
        markNames={{ 'chart-3': 'Flagged runs' }}
        highlight={new Set([today.day])}
        selectedKey={picked ?? undefined}
        onSelect={(key) => setPicked((cur) => (cur === key ? null : key))}
        onActive={setHovered}
        height={WEEK_PLOT_PX}
      />
    </ChartCard>
  );
}

/** Whether a tile has a line to draw: the week is loaded and some day is above 0. Without one the tile reads exactly as before. */
export function hasTileTrend(days: WeekChartDay[] | null, field: 'calls' | 'costUsd'): days is WeekChartDay[] {
  return !!days && days.some((d) => (d[field] ?? 0) > 0);
}

/**
 * The 7-day line beside a tile's figure, ending on today's value (the tile's
 * own). Nothing when the week isn't loaded or has nothing to draw: the tile
 * then reads exactly as before.
 */
export function TileTrend({ days, field }: { days: WeekChartDay[]; field: 'calls' | 'costUsd' }) {
  const total = weekSum(days, field);
  const calls = field === 'calls';
  const lower = !calls && days.some((d) => d.partial);
  const totalText = total == null ? '' : calls ? `${fmtCount(total)} in the last 7 days` : `${usd(total)}${partialMark(lower)} in the last 7 days`;
  const name = calls ? 'calls' : lower ? 'spent, or more where calls have no price' : 'spent';
  return (
    <span className={css.spark}>
      <TrendLine
        points={days.map((d) => ({ key: d.day, label: d.isToday ? `Today, ${d.title}` : d.title, value: d[field] }))}
        format={calls ? fmtCount : usd}
        height={36}
        label={`${calls ? 'Model calls' : 'Spend'} per day, last 7 days${totalText ? `: ${totalText}` : ''}`}
        seriesName={totalText ? `${name} · ${totalText}` : name}
      />
    </span>
  );
}

/** The largest value in each of the agent list's bar columns. */
export interface AgentBarMax { input: number; saved: number; rules: number }

/** Input sent against the largest in the list; the number sits beside it as text. */
export function InputMeter({ agentId, value, max }: { agentId: string; value: number; max: number }) {
  return <MeterBar value={value} max={max} token="chart-1" label={`${agentId}, input sent`} format={fmtTokens} interactive={false} />;
}

/** Input saved against the largest in the list, in the saved figure's own colour. */
export function SavedMeter({ agentId, value, max }: { agentId: string; value: number; max: number }) {
  return <MeterBar value={value} max={max} token="ok" label={`${agentId}, input saved, est.`} format={fmtTokens} interactive={false} />;
}

/** Control activity in three parts (rule acted, would have acted, cheaper model), against the busiest agent's. */
export function RuleBar({ agentId, rules, max }: { agentId: string; rules: GovernanceTally; max: number }) {
  const p = ruleBarParts(rules);
  const own = p.acted + p.wouldAct + p.routed;
  // The bar's length is this agent's activity against the busiest agent's; each part's share
  // (hover, screen reader) is of this agent's own activity. Not a tab stop: the row's words give the counts.
  return (
    <span className={css.ruleTrack}>
      <span className={css.ruleFill} style={{ width: `${max > 0 ? Math.min(1, own / max) * 100 : 0}%` }}>
        <SplitBar
          label={`${agentId}, control activity`}
          height={6}
          format={fmtCount}
          tabStop={false}
          parts={[
            { label: RULE_BAR_WORDS.acted, value: p.acted, token: 'chart-2' },
            { label: RULE_BAR_WORDS.wouldAct, value: p.wouldAct, token: 'chart-neutral' },
            { label: RULE_BAR_WORDS.routed, value: p.routed, token: 'chart-3' },
          ]}
        />
      </span>
    </span>
  );
}

/** What the rule bars' colours mean, under the agent list. */
export function RuleBarLegend() {
  return (
    <div className={css.legend}>
      <Legend items={[
        { label: RULE_BAR_WORDS.acted, token: 'chart-2', kind: 'block' },
        { label: RULE_BAR_WORDS.wouldAct, token: 'chart-neutral', kind: 'block' },
        { label: RULE_BAR_WORDS.routed, token: 'chart-3', kind: 'block' },
      ]} />
    </div>
  );
}

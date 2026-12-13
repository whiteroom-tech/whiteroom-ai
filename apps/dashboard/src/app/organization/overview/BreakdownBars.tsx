'use client';

import { useMemo, useState } from 'react';
import { SegmentedControl, SplitBar, Tag } from '@whiteroom/ui';
import {
  barPick, barsOf, BREAK_BY_LABEL, PROVIDERS, PROVIDER_TOKEN,
  type BreakBy, type Metric, type OverviewAgent, type Pick,
} from '@/lib/org-overview';
import { metricText } from './bits';

const SHOWN = 8;

/**
 * Breakdown bars (agent field spec §3.3): one ranked bar per value, split by
 * model provider, sized by the metric. They replace the map and its Fleets
 * and Providers views. A bar picks, as a map box did.
 */
export function BreakdownBars({ agents, fleets, down, metric, onMetric, pick, onPick, label }: {
  agents: OverviewAgent[];
  /** The fleets in view, for a row per fleet even with no calls. */
  fleets: readonly string[];
  down: ReadonlySet<string>;
  metric: Metric;
  onMetric: (m: Metric) => void;
  pick: Pick | null;
  onPick: (p: Pick) => void;
  /** A fleet's name under its id. */
  label: (fleetId: string) => string;
}) {
  const [by, setBy] = useState<BreakBy>('provider');
  const [all, setAll] = useState(false);
  const bars = useMemo(() => barsOf(agents, by, metric, fleets, down), [agents, by, metric, fleets, down]);
  const total = bars.reduce((t, b) => t + b.v, 0) || 1;
  const max = Math.max(1e-9, ...bars.map((b) => b.v));
  const shown = all || bars.length <= SHOWN ? bars : bars.slice(0, SHOWN - 1);
  const rest = bars.length - shown.length;
  const picked = (key: string) => {
    const p = barPick(by, key);
    return !!pick && pick.col === p.col && pick.key === p.key && (p.col !== 'group' || (pick.col === 'group' && pick.by === p.by));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <SegmentedControl<BreakBy> label="Break down by" size={34} value={by} onChange={(v) => { setBy(v); setAll(false); }}
          options={(Object.keys(BREAK_BY_LABEL) as BreakBy[]).map((k) => ({ value: k, label: BREAK_BY_LABEL[k] }))} />
        <SegmentedControl<Metric> label="Size by" size={34} value={metric} onChange={onMetric}
          options={[{ value: 'agents', label: 'Agents' }, { value: 'calls', label: 'Calls' }, { value: 'spend', label: 'Spend' }]} />
      </div>
      {bars.length === 0 ? <p style={{ margin: 0, color: 'var(--tx2)' }}>Nothing to show for this window.</p> : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {shown.map((b) => (
            <button key={b.key} type="button" className="wr-org-bar" aria-pressed={picked(b.key)} disabled={b.down} onClick={() => onPick(barPick(by, b.key))}>
              <span style={{ minWidth: 0 }}>
                <span className={by === 'fleet' || by === 'model' ? 'wr-org-mono' : undefined} style={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}>{b.key}</span>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>
                  {by === 'fleet' ? label(b.key) : `${b.agents} ${b.agents === 1 ? 'agent' : 'agents'}`}
                  {b.inferred > 0 && <Tag tone="muted">{b.inferred === b.agents ? 'Inferred' : `${b.inferred} inferred`}</Tag>}
                </span>
              </span>
              {b.down ? <span style={{ color: 'var(--warn)', fontSize: 'var(--fs-sm)' }}>Not available right now</span> : (
                <SplitBar height={10} total={max} tabStop={false} label={`${b.key} by model provider`} format={(v) => metricText(metric, v, 0)}
                  parts={[...PROVIDERS.filter((p) => b.parts.get(p)).map((p) => ({ label: p, value: b.parts.get(p)!, token: PROVIDER_TOKEN[p] })),
                    ...(b.parts.get('none') ? [{ label: 'No calls', value: b.parts.get('none')!, token: 'chart-neutral' as const }] : [])]} />
              )}
              <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {!b.down && <>
                  <span style={{ display: 'block', fontWeight: 600 }}>{metricText(metric, b.v, b.agents)}</span>
                  <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>
                    {Math.round((b.v / total) * 100)}% of all
                  </span>
                </>}
              </span>
            </button>
          ))}
          {rest > 0 && (
            <button type="button" className="wr-link" onClick={() => setAll(true)} style={{ alignSelf: 'flex-start', background: 'none', border: 0, padding: '10px 0 0', color: 'var(--brand)', fontWeight: 600, font: 'inherit', cursor: 'pointer', minHeight: 40 }}>
              Other {rest}: show all
            </button>
          )}
        </div>
      )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import {
  BarSeries, ChartCard, GapArea, Legend, MeterBar, Panel, ProgressRing, SegmentedControl, SegmentStrip, SplitBar, StatCard, StatusWord, TrendLine,
  COMPLIANCE_STATUS, type BarPoint, type ChartState, type ComplianceStatus, type GapDay, type TrendPoint,
} from '@whiteroom/ui';
import { fmtCount, fmtTokens } from '@/lib/format';

// The Charts section of the UI gallery (Dashboard UX spec B3): every chart
// component in every state, rendered once per theme by the gallery.

const DAY = (i: number) => `Dec ${i + 1}`;
const LONG = 'A label far too long for its column, cut with an ellipsis';
const WAVE = [12, 18, 9, 22, 30, 26, 34];
const trend = (vals: (number | null)[]): TrendPoint[] => vals.map((v, i) => ({ key: `t${i}`, label: DAY(i), value: v }));
const gap = (u: (number | null)[], l: (number | null)[]): GapDay[] => u.map((x, i) => ({ key: `g${i}`, label: DAY(i), upper: x, lower: l[i] }));
const bars = (vals: (number | null)[], label = DAY): BarPoint[] => vals.map((v, i) => ({ key: `b${i}`, label: label(i), value: v }));
const THIRTY = bars(Array.from({ length: 30 }, (_, i) => ((i * 37) % 23) * 1000 + 400));

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 150px) minmax(0, 1fr)', gap: 16, alignItems: 'center' }}>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-sm)', color: 'var(--tx2)', textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</span>
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

const INPUT_TABLE = {
  rowKey: (r: GapDay) => r.key,
  rows: gap([40e6, 52e6, 38e6, null, 61e6, 58e6, 70e6], [22e6, 30e6, 21e6, null, 33e6, 29e6, 35e6]),
  columns: [
    { key: 'day', header: 'Day', width: 'minmax(80px,1fr)', render: (r: GapDay) => r.label },
    { key: 'without', header: 'Without, est.', width: '110px', numeric: true, render: (r: GapDay) => (r.upper == null ? 'No data' : fmtTokens(r.upper)) },
    { key: 'with', header: 'With WhiteRoom', width: '120px', numeric: true, render: (r: GapDay) => (r.lower == null ? 'No data' : fmtTokens(r.lower)) },
  ],
};

export function ChartsBoard() {
  const [state, setState] = useState<ChartState>('ready');
  const [picked, setPicked] = useState<string | undefined>('b4');
  const [refreshing, setRefreshing] = useState(false);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Charts: card states">
        <div style={{ display: 'grid', gap: 12 }}>
          <Row label="state">
            <SegmentedControl<ChartState> label="Chart state" value={state} onChange={setState}
              options={(['ready', 'loading', 'empty', 'error', 'partial'] as const).map((v) => ({ value: v, label: v }))} />
          </Row>
          <Row label="refreshing">
            <SegmentedControl<'no' | 'yes'> label="Refreshing" value={refreshing ? 'yes' : 'no'} onChange={(v) => setRefreshing(v === 'yes')}
              options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} />
          </Row>
        </div>
      </Panel>

      <ChartCard<GapDay>
        title="Input per day"
        hint="Input tokens your agents sent each day, with WhiteRoom and an estimate without it."
        legend={[{ label: 'Without WhiteRoom, est.', token: 'chart-neutral', kind: 'dashed' }, { label: 'With WhiteRoom', token: 'chart-1' }, { label: 'Saved', token: 'chart-1', kind: 'outline' }]}
        table={INPUT_TABLE}
        state={state}
        emptyText="No calls in this range."
        errorText="Couldn’t load input per day."
        onRetry={() => setState('ready')}
        note={state === 'partial' ? 'Some hours couldn’t be read, so totals may be low (+).' : undefined}
        refreshing={refreshing}
      >
        <GapArea days={INPUT_TABLE.rows} format={fmtTokens} label="Input per day, last 7 days" selectedKey="g4" />
      </ChartCard>

      <ChartCard<BarPoint>
        title="Calls by day"
        legend={[{ label: 'Calls', token: 'chart-1', kind: 'block' }, { label: 'Rule acted', token: 'chart-2', kind: 'block' }, { label: 'Flagged', token: 'chart-3', kind: 'dot' }]}
        table={{
          rowKey: (r) => r.key,
          rows: THIRTY,
          columns: [
            { key: 'day', header: 'Day', width: 'minmax(80px,1fr)', render: (r) => r.label },
            { key: 'calls', header: 'Calls', width: '110px', numeric: true, render: (r) => (r.value == null ? 'No data' : fmtCount(r.value)) },
          ],
        }}
        state={state}
        refreshing={refreshing}
      >
        <BarSeries
          bars={THIRTY.map((b, i) => ({ ...b, foot: i % 4 === 0 ? 900 : undefined, marks: i % 9 === 3 ? ['chart-3'] : undefined, value: i === 12 ? null : b.value }))}
          format={fmtCount} label="Calls by day, last 30 days" valueName="Calls" footName="Rule acted" markNames={{ 'chart-3': 'Flagged' }}
          highlight={new Set(['b20', 'b21', 'b22', 'b23', 'b24', 'b25', 'b26'])} selectedKey={picked} onSelect={setPicked}
        />
      </ChartCard>

      <Panel title="Charts: data edges">
        <div style={{ display: 'grid', gap: 14 }}>
          <Row label="trend">
            <div style={{ maxWidth: 220 }}><TrendLine points={trend(WAVE)} prior={[10, 14, 12, 15, 20, 18, 21]} format={fmtCount} label="Calls, last 7 days" /></div>
          </Row>
          <Row label="trend · gaps"><div style={{ maxWidth: 220 }}><TrendLine points={trend([4, 6, null, 8, null, 5, 7])} format={fmtCount} label="Calls with gaps" /></div></Row>
          <Row label="trend · one"><div style={{ maxWidth: 220 }}><TrendLine points={trend([9])} format={fmtCount} label="Calls, one day" /></div></Row>
          <Row label="trend · zeros"><div style={{ maxWidth: 220 }}><TrendLine points={trend([0, 0, 0, 0])} format={fmtCount} label="Calls, all zero" /></div></Row>
          <Row label="trend · empty"><span style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>(draws nothing)</span><TrendLine points={[]} format={fmtCount} label="none" /></Row>
          <Row label="area · one"><GapArea days={gap([5e6], [3e6])} format={fmtTokens} label="Input, one day" height={100} /></Row>
          <Row label="area · zeros"><GapArea days={gap([0, 0, 0], [0, 0, 0])} format={fmtTokens} label="Input, all zero" height={100} /></Row>
          <Row label="area · huge"><GapArea days={gap([9.8e12, 4e9, 7e12], [1e12, 2e9, 3e12])} format={fmtTokens} label="Input, very large" height={100} /></Row>
          <Row label="bars · one"><BarSeries bars={bars([7])} format={fmtCount} label="Calls, one day" height={100} /></Row>
          <Row label="bars · zeros"><BarSeries bars={bars([0, 0, 0, 0])} format={fmtCount} label="Calls, all zero" height={100} /></Row>
          <Row label="bars · long labels"><BarSeries bars={bars([3, 5, 2], () => LONG)} format={fmtCount} label="Calls by agent" height={100} /></Row>
          <Row label="bars · hours"><BarSeries bars={bars(Array.from({ length: 24 }, (_, h) => (h > 7 && h < 20 ? h * 3 : 0)), (h) => `${h}:00`)} format={fmtCount} label="Calls by hour" height={100} /></Row>
          <Row label="bars · values, own colours"><BarSeries bars={bars([3, 9, 0, 5, 2], (i) => `${i + 9} am`).map((b, i) => ({ ...b, token: i < 2 ? 'chart-neutral' as const : undefined, marks: i === 1 ? ['chart-2' as const] : undefined }))} format={fmtCount} label="Runs by hour" height={100} showValues /></Row>
        </div>
      </Panel>

      <Panel title="Charts: parts and counts">
        <div style={{ display: 'grid', gap: 14 }}>
          <Row label="split">
            <SplitBar label="Agents by status" parts={[
              { label: 'Passing', value: 9, token: 'ok' }, { label: 'Needs review', value: 3, token: 'warn' },
              { label: 'Failing', value: 1, token: 'bad' }, { label: 'Not checked', value: 2, token: 'chart-neutral', pattern: 'outline' },
            ]} />
          </Row>
          <Row label="split · total"><SplitBar label="Input" total={100} parts={[{ label: 'With WhiteRoom', value: 45, token: 'chart-1' }, { label: 'Saved', value: 30, token: 'chart-1', pattern: 'hatch' }]} height={16} /></Row>
          <Row label="split · tiny"><SplitBar label="Calls" parts={[{ label: 'Allowed', value: 9_876_543, token: 'chart-1' }, { label: LONG, value: 1, token: 'chart-2' }]} format={fmtCount} /></Row>
          <Row label="split · empty"><SplitBar label="Agents" parts={[]} /></Row>
          <Row label="meter">
            <div style={{ display: 'grid', gap: 8, maxWidth: 360 }}>
              <MeterBar value={820} max={1200} label="lead-agent, calls" />
              <MeterBar value={1200} max={1200} label="scout-agent, calls" token="chart-2" />
              <MeterBar value={0} max={1200} label="writer-agent, calls" />
              <MeterBar value={null} max={1200} label="new-agent, calls" />
            </div>
          </Row>
          <Row label="strip">
            <div style={{ display: 'grid', gap: 8, maxWidth: 240 }}>
              <SegmentStrip label="Settings" segments={[{ count: 6, token: 'ok', label: 'Passed' }, { count: 1, token: 'bad', label: 'Didn’t pass' }, { count: 1, token: 'warn', label: 'Not set up' }]} />
              <SegmentStrip label="Settings" segments={[{ count: 3, token: 'ok', label: 'Passed' }, { count: 5, token: 'chart-neutral', label: 'Incomplete', pattern: 'outline' }]} />
              <SegmentStrip label="Settings" segments={[{ count: 120, token: 'ok', label: 'Passed' }, { count: 30, token: 'bad', label: 'Didn’t pass' }]} />
              <SegmentStrip label="Settings" segments={[]} />
            </div>
          </Row>
          <Row label="ring">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
              <ProgressRing value={3} total={4} label="Agents that passed" />
              <ProgressRing value={4} total={4} label="Agents that passed" token="ok" />
              <ProgressRing value={0} total={0} label="Agents that passed" />
              <ProgressRing value={null} total={4} label="Agents that passed" nullText="Not checked yet" />
            </div>
          </Row>
          <Row label="status">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              {(Object.keys(COMPLIANCE_STATUS) as ComplianceStatus[]).map((s) => <StatusWord key={s} status={s} reason={s === 'failing' ? 'Two settings didn’t pass.' : undefined} />)}
            </div>
          </Row>
          <Row label="legend">
            <Legend items={[{ label: 'This period', token: 'chart-1' }, { label: 'Prior period', token: 'chart-neutral', kind: 'dashed' }, { label: 'Saved', token: 'chart-1', kind: 'outline' }, { label: 'Flagged', token: 'chart-3', kind: 'dot' }]} />
          </Row>
          <Row label="stat + trend">
            <div style={{ maxWidth: 360 }}>
              <StatCard variant="card" label="Calls" value="1,204" sub="last 7 days" trend={<TrendLine points={trend(WAVE)} prior={[10, 14, 12, 15, 20, 18, 21]} format={fmtCount} label="Calls, last 7 days" height={40} />} />
            </div>
          </Row>
        </div>
      </Panel>

      <Panel title="Charts: phone width (360px)">
        <div style={{ width: 360, maxWidth: '100%', display: 'grid', gap: 12 }}>
          <ChartCard title={LONG}>
            <BarSeries bars={THIRTY} format={fmtCount} label="Calls by day, last 30 days" />
          </ChartCard>
        </div>
      </Panel>
    </div>
  );
}

const SIZES = [{ value: 'md', label: 'Text: default' }, { value: 'lg', label: 'Larger' }, { value: 'xl', label: 'Largest' }] as const;
type Size = (typeof SIZES)[number]['value'];

/** Text size for the whole gallery, as the app's Text size setting does it (the root's data-wr-text). Restored on leave. */
export function TextSizeSwitch() {
  const [size, setSize] = useState<Size>('md');
  useEffect(() => {
    const root = document.documentElement;
    const before = root.getAttribute('data-wr-text');
    if (size === 'md') root.removeAttribute('data-wr-text');
    else root.setAttribute('data-wr-text', size);
    return () => { if (before == null) root.removeAttribute('data-wr-text'); else root.setAttribute('data-wr-text', before); };
  }, [size]);
  return <SegmentedControl<Size> label="Text size" value={size} onChange={setSize} options={SIZES.map((s) => ({ value: s.value, label: s.label }))} />;
}

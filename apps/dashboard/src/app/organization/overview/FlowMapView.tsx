'use client';

import { Legend, MeterBar } from '@whiteroom/ui';
import { COLUMNS, MAP_H, MAP_X, NOT_TOLD, OTHER, PROVIDERS, PROVIDER_TOKEN, type ColumnKey, type Provider, type FlowMap, type MapNode, type Metric, type MapPick } from '@/lib/org-overview';
import { metricText, providerColor, valueToken } from './bits';

/**
 * The agent map (spec §3.2.5): four columns, one ribbon per agent per model,
 * coloured by model provider. A box picks a trace; "Other N" opens its column.
 * Below 760px it becomes one bar list per column.
 */
const EMPTY: Record<Metric, string> = {
  agents: 'No calls in this window yet. Agents show here once they call a model through WhiteRoom.',
  calls: 'No calls in this window yet. Agents show here once they call a model through WhiteRoom.',
  spend: 'No spend in this window: the calls made had no list price. Size the map by Agents or Calls.',
};

export function FlowMapView({ map, metric, pick, onPick, onOpen, onRest }: {
  map: FlowMap;
  metric: Metric;
  pick: MapPick | null;
  onPick: (p: MapPick | null) => void;
  onOpen: (col: ColumnKey) => void;
  /** An opened column's leftovers: they're in the table. */
  onRest: () => void;
}) {
  if (map.total === 0) {
    return <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>{EMPTY[metric]}</p>;
  }
  const isOn = (n: MapNode) => !!pick && pick.col === n.col && pick.key === n.key;
  const press = (n: MapNode) => (n.other ? (n.openable ? onOpen(n.col) : onRest()) : onPick(isOn(n) ? null : { col: n.col, key: n.key }));
  const valueText = (n: MapNode) => metricText(metric, n.v, n.agents) + (n.inferred ? ` · ${n.inferred} inferred` : '');
  const nodeClass = (n: MapNode) => ['wr-org-node', n.key === NOT_TOLD && 'wr-org-node--unknown', n.other && 'wr-org-node--other', pick && !isOn(n) && n.picked === 0 && 'wr-org-node--dim'].filter(Boolean).join(' ');
  const boxFill = (n: MapNode) => (n.col === 'provider' && n.key !== OTHER ? providerColor(n.key as Provider) : n.key === NOT_TOLD ? 'var(--tx3)' : 'var(--tx2)');

  return (
    <>
      {/* The hatch lives outside the desktop map so the legend can paint it on a phone too. */}
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <defs>
          <pattern id="wr-org-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" style={{ fill: 'var(--brand)' }} />
            <rect width="3" height="6" style={{ fill: 'var(--card)' }} />
          </pattern>
        </defs>
      </svg>
      <div className="wr-org-map">
        <div className="wr-org-map__inner">
          <div className="wr-org-map__heads">
            {COLUMNS.map((c, i) => (
              <div key={c.key} style={{ position: 'absolute', top: 0, ...(i === 3 ? { right: 0, textAlign: 'right' } : { left: `${MAP_X[i] / 10}%` }) }}>
                <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>{c.label}</div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{c.source}</div>
              </div>
            ))}
          </div>
          <div className="wr-org-map__draw">
            <svg viewBox={`0 0 1000 ${MAP_H}`} preserveAspectRatio="none" width="100%" height={MAP_H} aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'block' }}>
              {map.links.map((l, i) => (
                <path key={i} d={l.d} fill="none" vectorEffect="non-scaling-stroke" className="wr-org-rib"
                  style={{ stroke: providerColor(l.provider), strokeWidth: `${l.width.toFixed(1)}px`, opacity: l.hi ? 0.92 : pick ? 0.12 : 0.55 }} />
              ))}
              {map.nodes.map((n) => (
                <g key={`${n.col}|${n.key}`}>
                  <rect x={MAP_X[n.ci]} y={n.y.toFixed(1)} width="9" height={n.h.toFixed(1)} rx="2" style={{ fill: boxFill(n), opacity: pick && !isOn(n) && n.picked === 0 ? 0.35 : 1 }} />
                  {n.inferred > 0 && <rect x={MAP_X[n.ci]} y={n.y.toFixed(1)} width="9" height={(n.v > 0 ? n.h * n.inferredV / n.v : 0).toFixed(1)} style={{ fill: 'url(#wr-org-hatch)' }} />}
                </g>
              ))}
            </svg>
            {map.nodes.map((n) => (
              <button
                key={`${n.col}|${n.key}`}
                type="button"
                className={nodeClass(n)}
                aria-pressed={n.other ? undefined : isOn(n)}
                aria-label={`${n.label}, ${valueText(n)}${n.other ? (n.openable ? ', show all' : ', listed in the table') : ''}`}
                onClick={() => press(n)}
                style={{ top: n.labelY, ...(n.ci === 3 ? { right: 16, alignItems: 'flex-end', textAlign: 'right' } : { left: `calc(${MAP_X[n.ci] / 10}% + ${n.ci === 0 ? 16 : 14}px)`, alignItems: 'flex-start' }) }}
              >
                <span style={{ fontWeight: 600 }}>{n.label}</span>
                <small>{valueText(n)}</small>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="wr-org-mapm">
        {COLUMNS.map((c) => (
          <div key={c.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>{c.label} <span style={{ fontWeight: 400, fontSize: 'var(--fs-sm)', color: 'var(--tx3)' }}>{c.source}</span></div>
            {map.nodes.filter((n) => n.col === c.key).map((n) => (
              <button key={n.key} type="button" aria-pressed={n.other ? undefined : isOn(n)} onClick={() => press(n)}
                style={{ background: isOn(n) ? 'var(--brand-dim)' : 'none', border: `1px solid ${isOn(n) ? 'var(--brand)' : 'var(--line)'}`, borderRadius: 8, padding: '8px 10px', color: n.key === NOT_TOLD ? 'var(--warn)' : 'var(--tx)', textAlign: 'left', minHeight: 44, font: 'inherit' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{n.label}</span><span style={{ color: 'var(--tx2)' }}>{valueText(n)}</span></span>
                <span style={{ display: 'block', marginTop: 5 }}>
                  <MeterBar value={n.v} max={map.total} token={valueToken(n.col, n.key)} label={n.label} format={() => valueText(n)} interactive={false} />
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', marginTop: 14, alignItems: 'center' }}>
        <Legend items={PROVIDERS.filter((p) => map.nodes.some((n) => n.col === 'provider' && n.key === p)).map((p) => ({ label: p, token: PROVIDER_TOKEN[p] }))} />
        {map.nodes.some((n) => n.inferred > 0) && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, marginLeft: 'auto', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
            <svg width="10" height="16" aria-hidden="true"><rect width="10" height="16" rx="2" fill="url(#wr-org-hatch)" /></svg>
            Inferred from the endpoint, not told by the owner
          </span>
        )}
      </div>
    </>
  );
}

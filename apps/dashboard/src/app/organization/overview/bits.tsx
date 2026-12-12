'use client';

import { chartColor, MarkKey, Tag, type ChartToken } from '@whiteroom/ui';
import { fmtCost, fmtTokens } from '@/lib/format';
import { PROVIDER_TOKEN, SOURCE_LABEL, type Metric, type Provider, type Source } from '@/lib/org-overview';

/**
 * Where a fact comes from, as words (spec §3.6: tags are text, not colour
 * alone). Nothing for 'none': the value already says "Not told yet".
 */
export function SourceTag({ source }: { source: Source }) {
  if (source === 'none') return null;
  return <Tag tone={source === 'seen' ? 'brand' : 'muted'}>{SOURCE_LABEL[source]}</Tag>;
}

export const ProviderDot = ({ provider }: { provider: Provider }) => <MarkKey token={PROVIDER_TOKEN[provider]} kind="dot" />;

export const providerColor = (p: Provider) => chartColor(PROVIDER_TOKEN[p]);
/** A map or list value's colour: its provider's in the provider column, neutral elsewhere. */
export const valueToken = (col: string, key: string): ChartToken => (col === 'provider' && key in PROVIDER_TOKEN ? PROVIDER_TOKEN[key as Provider] : 'chart-neutral');

/** A metric's value as the map and lists print it. */
export function metricText(metric: Metric, v: number, agents: number): string {
  if (metric === 'agents') return `${agents} ${agents === 1 ? 'agent' : 'agents'}`;
  if (metric === 'calls') return `${fmtTokens(v)} calls`;
  return fmtCost(v);
}

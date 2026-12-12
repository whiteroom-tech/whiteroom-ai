'use client';

import { chartColor, Tag } from '@whiteroom/ui';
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

export function ProviderDot({ provider }: { provider: Provider }) {
  return <span aria-hidden="true" className="wr-org-dot" style={{ background: chartColor(PROVIDER_TOKEN[provider]) }} />;
}

export const providerColor = (p: Provider) => chartColor(PROVIDER_TOKEN[p]);

/** A metric's value as the map and lists print it. */
export function metricText(metric: Metric, v: number, agents: number): string {
  if (metric === 'agents') return `${agents} ${agents === 1 ? 'agent' : 'agents'}`;
  if (metric === 'calls') return `${fmtTokens(v)} calls`;
  return fmtCost(v);
}

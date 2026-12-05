'use client';

// The footprint (industry checks Rev 10): one agent's models, tools and the
// places its tools sent to, as WhiteRoom saw them, shown on its review under
// "What does it touch, and where does its data go?". Every line is marked
// "WhiteRoom saw". An inventory: no line passes or fails. The system and data
// columns are the owner's labels, which come later ("Not labeled yet").

import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, DataTable, FONT_MONO, Tag, type Column } from '@whiteroom/ui';
import { agentFootprint, ControlDeniedError, isUnknownAction, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { PLAN_REQUIRED } from '@/lib/industry-plan-words';
import type { AgentFootprint } from '@/lib/whiteroom/types';
import { FOOTPRINT_TITLE, footprintLimits, guardText, incompleteText, modelText, NOT_LABELED, SAW, scopeText, type FootprintLoad } from '@/lib/footprint';
import { formatInZone } from '@/lib/zone-time';

const day = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric' }) || iso;
const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const mono = { fontFamily: FONT_MONO, overflowWrap: 'anywhere' as const, whiteSpace: 'normal' as const };

/**
 * What a footprint read came to (FootprintLoad). Hidden: an engine without the
 * action, a plan or owner check that refused it, a fleet it isn't for, or a
 * review not linked to the agent; the review itself already says why. Any
 * other failure, a sign-in failure included, says it couldn't load.
 */
export function footprintLoadOf(e: unknown): FootprintLoad {
  if (isUnknownAction(e) || e instanceof ControlDeniedError) return { kind: 'hidden' };
  if (e instanceof WhiteRoomApiError && (e.code === PLAN_REQUIRED || e.code === 'not_available' || e.code === 'review_not_found')) return { kind: 'hidden' };
  return { kind: 'error' };
}

/**
 * Reads one agent's footprint. `reviewId`: a reviewer's read names the
 * review linked to the agent. A reply for another agent (it landed after a
 * switch) is dropped. `skip`: nothing is read (no agent yet, or sample data).
 */
export function useFootprint(fleetId: string, agentId: string | null, reviewId?: string, read: typeof agentFootprint = agentFootprint, skip = false) {
  const key = `${fleetId}/${agentId ?? ''}/${reviewId ?? ''}`;
  const [state, setState] = useState<{ key: string; load: FootprintLoad } | null>(null);
  const current = useRef(key);
  current.current = key;
  const load = useCallback(async () => {
    if (skip || !agentId) return;
    const asked = key;
    setState({ key: asked, load: { kind: 'loading' } });
    const next = await read(fleetId, agentId, reviewId).then((footprint): FootprintLoad => ({ kind: 'ok', footprint }), footprintLoadOf);
    if (current.current === asked) setState({ key: asked, load: next });
  }, [fleetId, agentId, reviewId, key, read, skip]);
  useEffect(() => { void load(); }, [load]);
  const none: FootprintLoad = skip || !agentId ? { kind: 'hidden' } : { kind: 'loading' };
  return { load: state?.key === key ? state.load : none, reload: load };
}

const saw = <Tag tone="muted">{SAW}</Tag>;
const notLabeled = <span style={{ ...cap, whiteSpace: 'normal' }}>{NOT_LABELED}</span>;

/** The footprint block for a loaded (or loading) read. Pure, so /dev and the tests render it with sample data. */
export function FootprintSection({ load, onRetry }: { load: FootprintLoad; onRetry?: () => void }) {
  if (load.kind === 'hidden') return null;
  return (
    <div aria-label={FOOTPRINT_TITLE} role="region" data-footprint style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, padding: '14px 20px 16px', borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <h4 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>{FOOTPRINT_TITLE}</h4>
        {saw}
      </div>
      {load.kind === 'loading' ? <p style={cap}>Loading the footprint…</p>
        : load.kind === 'error' ? <Banner variant="error" actions={onRetry && <Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the footprint.</Banner>
          : <FootprintBody f={load.footprint} />}
    </div>
  );
}

function FootprintBody({ f }: { f: AgentFootprint }) {
  const incomplete = incompleteText(f);
  type M = AgentFootprint['models'][number];
  type T = AgentFootprint['tools'][number];
  type D = AgentFootprint['destinations'][number];
  const models: Column<M>[] = [
    { key: 'model', header: 'Provider and model', width: 'minmax(220px, 2fr)', render: (m) => <span style={{ display: 'grid', padding: '6px 0' }}><span>{m.provider}</span><span style={{ ...cap, ...mono }}>{modelText(m)}</span></span> },
    { key: 'calls', header: 'Calls', width: 'minmax(64px, .4fr)', numeric: true, align: 'right', render: (m) => m.calls.toLocaleString('en-US') },
    { key: 'last', header: 'Last seen', width: 'minmax(110px, .7fr)', render: (m) => day(m.lastSeen) },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const tools: Column<T>[] = [
    {
      key: 'tool', header: 'Tool', width: 'minmax(170px, 1.8fr)', render: (t) => (
        <span style={{ display: 'grid', padding: '6px 0', minWidth: 0 }}>
          <span style={mono}>{t.name}</span>
          <span style={{ ...cap, whiteSpace: 'normal' }}>Offered in {t.offered.toLocaleString('en-US')} · asked for in {t.requested.toLocaleString('en-US')}{t.providerRun ? ' · run by the provider' : ''}</span>
        </span>
      ),
    },
    { key: 'guard', header: 'Guarded by', width: 'minmax(110px, 1fr)', render: (t) => <span style={{ whiteSpace: 'normal', color: t.guards.length ? undefined : 'var(--tx2)' }}>{guardText(t.guards)}</span> },
    { key: 'system', header: 'System', width: 'minmax(84px, .6fr)', render: () => notLabeled },
    { key: 'data', header: 'Data', width: 'minmax(84px, .6fr)', render: () => notLabeled },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const places: Column<D>[] = [
    { key: 'place', header: 'Place', width: 'minmax(180px, 1.6fr)', render: (d) => <span style={mono}>{d.domain}</span> },
    { key: 'tool', header: 'Tool', width: 'minmax(140px, 1fr)', render: (d) => <span style={mono}>{d.tool}</span> },
    { key: 'last', header: 'Last seen', width: 'minmax(110px, .7fr)', render: (d) => day(d.lastSeen) },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const cut = (on: boolean, what: string) => (on ? <p style={cap}>Showing the first {what}.</p> : null);
  const label = (text: string) => <span style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>{text}</span>;
  return (
    <>
      <p style={cap}>What this agent used through WhiteRoom. A list, not a check. {scopeText(f)}</p>
      {incomplete && <Banner variant="warn">{incomplete}</Banner>}
      {!f.rulesOn && <p style={cap}>Rules are off for this WhiteRoom server, so no rule guards a tool.</p>}
      {label('Models')}
      <DataTable caption="Models" columns={models} rows={f.models} rowKey={(m) => `${m.provider}\u0000${m.requested}\u0000${m.answered}`} rowHeight={64} empty="No models seen." />
      {cut(f.modelsCut, `${f.models.length} models`)}
      {label('Tools')}
      <DataTable caption="Tools" columns={tools} rows={f.tools} rowKey={(t) => t.name} rowHeight={64} empty="No tools seen." />
      {cut(f.toolsCut, `${f.tools.length} tools`)}
      {label('Places its tools sent to')}
      <DataTable caption="Places its tools sent to" columns={places} rows={f.destinations} rowKey={(d) => `${d.tool}\u0000${d.domain}`} empty="No places seen." />
      {f.destinationsCut && <p style={cap}>Some places may be missing: the list of places is full.</p>}
      <div style={{ display: 'grid', gap: 4 }}>
        {label('What the footprint doesn’t show')}
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 4 }}>
          {footprintLimits(f).map((l) => <li key={l}>{l}</li>)}
        </ul>
      </div>
    </>
  );
}

'use client';

// The footprint (industry checks Rev 10): one agent's models, tools and the
// places its tools sent to, as WhiteRoom saw them, shown on its review under
// "What does it touch, and where does its data go?". Every line is marked
// "WhiteRoom saw". An inventory: no line passes or fails. The system and data
// columns are the owner's labels from the agent register, marked "You told
// us"; a tool with none reads "Not labeled yet". Where the owner gave no
// system and WhiteRoom saw the web addresses a tool was asked to use, the
// System cell shows them, marked "WhiteRoom saw", and the owner can put the
// most recent one in the register's form. It is never saved for them. The
// Data cell does the same with the kinds of data WhiteRoom saw going to a
// tool and coming back; only card numbers and vehicle IDs, which always mean
// one register data type, can go in the form.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, DataTable, FONT_MONO, Tag, type Column } from '@whiteroom/ui';
import { agentFootprint, ControlDeniedError, isUnknownAction, UnsupportedAgentIdError, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { PLAN_REQUIRED } from '@/lib/industry-plan-words';
import type { AgentFootprint, FootprintData, FootprintSeen } from '@/lib/whiteroom/types';
import { dataText, dataTypeLabel, KIND_DATA_TYPE, systemText, TOLD, type DataType, type ToolLabels } from '@/lib/agent-register';
import { count, cutNote, RULES_OFF, seenDay, FOOTPRINT_TITLE, footprintLimits, guardText, incompleteText, tagText, modelText, NOT_LABELED, SAW, scopeText, hasSeen, SEEN_CUT, SEEN_CUT_NONE, SEEN_LIMIT, USE_AS_LABEL, DATA_CUT, DATA_CUT_NONE, DATA_LIMIT, dataLines, hasData, type FootprintLoad } from '@/lib/footprint';

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const mono = { fontFamily: FONT_MONO, overflowWrap: 'anywhere' as const, whiteSpace: 'normal' as const };

/**
 * What a footprint read came to (FootprintLoad). Hidden: an engine without the
 * action, a plan or owner check that refused it, a fleet it isn't for, or a
 * review not linked to the agent; the review itself already says why. Any
 * other failure, a sign-in failure included, says it couldn't load.
 */
export function footprintLoadOf(e: unknown): FootprintLoad {
  if (e instanceof UnsupportedAgentIdError) return { kind: 'hidden', unsupportedId: true };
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

/** What "Use as label" puts in the register's form for one tool: a system, data types, or both. */
export type LabelFill = { system?: string; dataTypes?: DataType[] };
export type UseAsLabel = (tool: string, fill: LabelFill) => void;

const saw = <Tag tone="muted">{SAW}</Tag>;
const notLabeled = <span style={{ ...cap, whiteSpace: 'normal' }}>{NOT_LABELED}</span>;
/** The owner's label for a tool, marked "You told us"; "Not labeled yet" when there is none. */
const toldCell = (text: string | null) => (text
  ? <span style={{ display: 'grid', gap: 2, padding: '6px 0', minWidth: 0 }} data-told><span style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{text}</span><span style={{ ...cap, whiteSpace: 'normal' }}>{TOLD}</span></span>
  : notLabeled);


/**
 * The System cell for a tool the owner hasn't labeled, when the read carries
 * what WhiteRoom saw. The most recent place, "+N" for the rest (the list opens
 * on a tap or a click), marked "WhiteRoom saw". `onUse`: the owner's button.
 * Nothing seen reads "Not labeled yet", as before.
 */
function SeenSystem({ tool, seen, onUse }: { tool: string; seen: FootprintSeen; onUse?: UseAsLabel }) {
  const [first, ...rest] = seen.places;
  if (!first) {
    if (!seen.cut) return <span style={{ ...cap, whiteSpace: 'normal' }} data-seen-system="none">{NOT_LABELED}</span>;
    return <span style={{ display: 'grid', gap: 2, padding: '6px 0', minWidth: 0 }} data-seen-system="none">{notLabeled}<span style={{ ...cap, whiteSpace: 'normal' }} data-seen-cut>{SEEN_CUT_NONE}</span></span>;
  }
  return (
    <span style={{ display: 'grid', gap: 4, padding: '8px 0', minWidth: 0, justifyItems: 'start' }} data-seen-system={rest.length ? 'several' : 'one'}>
      {rest.length === 0 ? <span style={mono} data-seen-place>{first.place}</span> : (
        <details style={{ minWidth: 0, maxWidth: '100%' }}>
          <summary style={{ cursor: 'pointer', whiteSpace: 'normal' }} aria-label={`${first.place} and ${rest.length} more`}>
            <span style={mono} data-seen-place>{first.place}</span> <span style={{ color: 'var(--tx2)', whiteSpace: 'nowrap' }} data-seen-more>+{rest.length}</span>
          </summary>
          <ul style={{ margin: '4px 0 0', padding: 0, listStyle: 'none', display: 'grid', gap: 2 }}>
            {rest.map((p) => <li key={p.place} style={{ ...cap, ...mono }}>{p.place}</li>)}
          </ul>
        </details>
      )}
      {seen.cut && <span style={{ ...cap, whiteSpace: 'normal' }} data-seen-cut>{SEEN_CUT}</span>}
      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        {saw}
        {onUse && <Button size={28} aria-label={`${USE_AS_LABEL}: ${first.place} for ${tool}`} onClick={() => onUse(tool, { system: first.place })}>{USE_AS_LABEL}</Button>}
      </span>
    </span>
  );
}

/**
 * The Data cell for a tool the owner hasn't given data types, when the read
 * carries what WhiteRoom saw: one line per way ("Sent: card numbers"), marked
 * "WhiteRoom saw". `onUse`: the owner's button, only where a kind seen always
 * means one register data type. Nothing seen reads "Not labeled yet".
 */
function SeenData({ tool, data, onUse }: { tool: string; data: FootprintData; onUse?: UseAsLabel }) {
  const lines = dataLines(data);
  if (!lines.length) {
    if (!data.cut) return <span style={{ ...cap, whiteSpace: 'normal' }} data-seen-data="none">{NOT_LABELED}</span>;
    return <span style={{ display: 'grid', gap: 2, padding: '6px 0', minWidth: 0 }} data-seen-data="none">{notLabeled}<span style={{ ...cap, whiteSpace: 'normal' }} data-data-cut>{DATA_CUT_NONE}</span></span>;
  }
  const types = [...new Set(data.kinds.flatMap((k) => { const d = KIND_DATA_TYPE[k.kind]; return d ? [d] : []; }))].sort();
  return (
    <span style={{ display: 'grid', gap: 4, padding: '8px 0', minWidth: 0, justifyItems: 'start' }} data-seen-data={data.kinds.length > 1 ? 'several' : 'one'}>
      {lines.map((l) => <span key={l.way} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} data-data-way={l.way}>{l.text}</span>)}
      {data.cut && <span style={{ ...cap, whiteSpace: 'normal' }} data-data-cut>{DATA_CUT}</span>}
      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        {saw}
        {onUse && types.length > 0 && <Button size={28} aria-label={`${USE_AS_LABEL}: ${types.map(dataTypeLabel).join(', ')} for ${tool}`} onClick={() => onUse(tool, { dataTypes: types })} data-data-use>{USE_AS_LABEL}</Button>}
      </span>
    </span>
  );
}

/** The footprint block for a loaded (or loading) read. Pure, so /dev and the tests render it with sample data. */
export function FootprintSection({ load, onRetry, labels = {}, onUseAsLabel }: {
  load: FootprintLoad; onRetry?: () => void;
  /** The owner's tool labels from the agent register, by tool name. */
  labels?: ToolLabels;
  /**
   * Puts a place WhiteRoom saw into the register's form as that tool's system,
   * or the data types the kinds of data seen always mean as its data types,
   * for the owner to save. Pass it only for the fleet's owner, and only where
   * the register is offered. Absent: no button.
   */
  onUseAsLabel?: UseAsLabel;
}) {
  if (load.kind === 'hidden') return null;
  return (
    <div aria-label={FOOTPRINT_TITLE} role="region" data-footprint style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, padding: '14px 20px 16px', borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <h4 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>{FOOTPRINT_TITLE}</h4>
        {saw}
      </div>
      {load.kind === 'loading' ? <p style={cap}>Loading the footprint…</p>
        : load.kind === 'error' ? <Banner variant="error" actions={onRetry && <Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the footprint.</Banner>
          : <FootprintBody f={load.footprint} labels={labels} onUseAsLabel={onUseAsLabel} />}
    </div>
  );
}

function FootprintBody({ f, labels, onUseAsLabel }: { f: AgentFootprint; labels: ToolLabels; onUseAsLabel?: UseAsLabel }) {
  const incomplete = incompleteText(f);
  // Only when the read carries places or kinds of data seen: without them the table is as it was.
  const seenShown = hasSeen(f);
  const dataShown = hasData(f);
  // With places or data to show, System and Data take room from their neighbours; the table's least width stays the same.
  const w = seenShown && dataShown
    ? { tool: 'minmax(132px, 1.2fr)', guard: 'minmax(86px, .7fr)', system: 'minmax(134px, 1.1fr)', data: 'minmax(134px, 1.4fr)' }
    : dataShown
      ? { tool: 'minmax(148px, 1.4fr)', guard: 'minmax(96px, .8fr)', system: 'minmax(96px, .7fr)', data: 'minmax(146px, 1.6fr)' }
      : seenShown
        ? { tool: 'minmax(148px, 1.6fr)', guard: 'minmax(96px, .9fr)', system: 'minmax(148px, 1.2fr)', data: 'minmax(94px, .8fr)' }
        : { tool: 'minmax(170px, 1.8fr)', guard: 'minmax(110px, 1fr)', system: 'minmax(96px, .7fr)', data: 'minmax(110px, .9fr)' };
  const systemCell = (t: AgentFootprint['tools'][number]) => {
    const told = systemText(Object.hasOwn(labels, t.name) ? labels[t.name] : undefined);
    // The owner's label is the record: with one, what WhiteRoom saw isn't shown beside it.
    return told || !t.seen ? toldCell(told) : <SeenSystem tool={t.name} seen={t.seen} onUse={onUseAsLabel} />;
  };
  const dataCell = (t: AgentFootprint['tools'][number]) => {
    const told = dataText(Object.hasOwn(labels, t.name) ? labels[t.name] : undefined);
    // The owner's data types are the record: with them, what WhiteRoom saw isn't shown beside them.
    return told || !t.data ? toldCell(told) : <SeenData tool={t.name} data={t.data} onUse={onUseAsLabel} />;
  };
  type M = AgentFootprint['models'][number];
  type T = AgentFootprint['tools'][number];
  type D = AgentFootprint['destinations'][number];
  const models: Column<M>[] = [
    { key: 'model', header: 'Provider and model', width: 'minmax(220px, 2fr)', render: (m) => <span style={{ display: 'grid', padding: '6px 0' }}><span>{m.provider}</span><span style={{ ...cap, ...mono }}>{modelText(m)}</span></span> },
    { key: 'calls', header: 'Calls', width: 'minmax(64px, .4fr)', numeric: true, align: 'right', render: (m) => count(m.calls) },
    { key: 'last', header: 'Last seen', width: 'minmax(110px, .7fr)', render: (m) => seenDay(m.lastSeen) },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const tools: Column<T>[] = [
    {
      key: 'tool', header: 'Tool', width: w.tool, render: (t) => { const tag = tagText(t.tags); return (
        <span style={{ display: 'grid', padding: '6px 0', minWidth: 0 }}>
          <span style={mono}>{t.name}</span>
          <span style={{ ...cap, whiteSpace: 'normal' }}>Offered in {count(t.offered)} · asked for in {count(t.requested)}{t.providerRun ? ' · run by the provider' : ''}</span>
          {tag && <span style={{ ...cap, whiteSpace: 'normal' }}>{tag}</span>}
        </span>
      ); },
    },
    { key: 'guard', header: 'Guarded by', width: w.guard, render: (t) => <span style={{ whiteSpace: 'normal', color: t.guards.length ? undefined : 'var(--tx2)' }}>{guardText(t.guards)}</span> },
    { key: 'system', header: 'System', width: w.system, render: systemCell },
    { key: 'data', header: 'Data', width: w.data, render: dataCell },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const places: Column<D>[] = [
    { key: 'place', header: 'Place', width: 'minmax(180px, 1.6fr)', render: (d) => <span style={mono}>{d.domain}</span> },
    { key: 'tool', header: 'Tool', width: 'minmax(140px, 1fr)', render: (d) => <span style={mono}>{d.tool}</span> },
    { key: 'last', header: 'Last seen', width: 'minmax(110px, .7fr)', render: (d) => seenDay(d.lastSeen) },
    { key: 'saw', header: 'Source', width: 'max-content', render: () => saw },
  ];
  const note = (list: 'models' | 'tools' | 'destinations') => { const n = cutNote(f, list); return n ? <p style={cap}>{n}</p> : null; };
  const label = (text: string) => <span style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>{text}</span>;
  return (
    <>
      <p style={cap}>What this agent used through WhiteRoom. A list, not a check. {scopeText(f)}</p>
      {incomplete && <Banner variant="warn">{incomplete}</Banner>}
      {!f.rulesOn && <p style={cap}>{RULES_OFF}</p>}
      {label('Models')}
      <DataTable caption="Models" columns={models} rows={f.models} rowKey={(m) => `${m.provider}\u0000${m.requested}\u0000${m.answered}`} rowHeight={64} empty="No models seen." />
      {note('models')}
      {label('Tools')}
      <DataTable caption="Tools" columns={tools} rows={f.tools} rowKey={(t) => t.name} rowHeight={64} empty="No tools seen." />
      {note('tools')}
      {label('Places its tools sent to')}
      <DataTable caption="Places its tools sent to" columns={places} rows={f.destinations} rowKey={(d) => `${d.tool}\u0000${d.domain}`} empty="No places seen." />
      {note('destinations')}
      <div style={{ display: 'grid', gap: 4 }}>
        {label('What the footprint doesn’t show')}
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 4 }}>
          {footprintLimits(f).map((l) => <li key={l}>{l}</li>)}
          {seenShown && <li data-seen-limit>{SEEN_LIMIT}</li>}
          {dataShown && <li data-data-limit>{DATA_LIMIT}</li>}
        </ul>
      </div>
    </>
  );
}

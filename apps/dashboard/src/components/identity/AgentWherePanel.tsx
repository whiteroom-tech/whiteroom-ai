'use client';

// Agent page › Setup › Where it operates (regulations by agent spec Rev 1.4,
// 7.1): the fleet's owner says where an agent operates, "Every US state" or
// some of 56 listed places. The engine keeps it and says which of a pack's
// regulations then apply; WhiteRoom doesn't decide which laws apply. Shown
// only when the fleet has compliance checks on and the engine has the action:
// an older engine, the feature off, or a viewer who isn't the owner hides it.

import { useEffect, useRef, useState } from 'react';
import { Button, Panel } from '@whiteroom/ui';
import { usePacks } from '@/hooks/usePacks';
import { agentJurisdictionsGet, agentJurisdictionsSet, changeFailureText, isUnknownAction, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { EVERY_STATE, EVERY_STATE_WORDS, NOT_SET, placeName, PLACES, TOLD_LINE, WHERE_PANEL_ID, WHERE_TITLE, whereLong } from '@/lib/where';
import type { PacksLoad } from '@/lib/packs';
import css from './agent-where.module.css';

/** What the read came to. `hidden`: no panel (no pack on, an older engine, off for the fleet, not the owner). */
export type WhereLoad =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ok'; codes: string[] | null; version: number };
type WhereOk = Extract<WhereLoad, { kind: 'ok' }>;
export type WhereNote = { tone: 'ok' | 'warn' | 'bad'; text: string };

export const LOAD_FAILED = 'Couldn’t load. Try again.';
export const STALE_NOTE = 'Someone else changed this. It’s been reloaded.';
export const UNKNOWN_AGENT = 'This agent isn’t known to WhiteRoom yet.';
const SAVE_FAILED = 'Couldn’t save. Try again.';

/** Whether compliance checks are on for the fleet: the panel is for those fleets only. */
export function packOn(load: PacksLoad, fleetId: string): boolean {
  return load.kind === 'ok' && load.data.fleetId === fleetId && load.data.on.length > 0;
}

/** One read. An engine without the action, the feature off for the fleet, or a refusal (not the owner, the plan) hides the panel; any other failure, an expired session included, says so. */
export async function readWhere(fleetId: string, agentId: string, get: typeof agentJurisdictionsGet = agentJurisdictionsGet): Promise<WhereLoad> {
  try {
    const r = await get(fleetId, agentId);
    return { kind: 'ok', codes: r.codes, version: r.version };
  } catch (e) {
    if (isUnknownAction(e)) return { kind: 'hidden' };
    if (e instanceof WhiteRoomApiError && (e.status === 403 || (e.status === 404 && e.code === 'not_available'))) return { kind: 'hidden' };
    return { kind: 'error' };
  }
}

/**
 * A save (`codes` null clears). Returns what to show and the note. A list
 * someone else changed is never overwritten: theirs is shown (from the
 * refusal, else read again) with a line that says so.
 */
export async function saveWhere(
  fleetId: string, agentId: string, codes: string[] | null, current: WhereOk,
  deps: { set: typeof agentJurisdictionsSet; get: typeof agentJurisdictionsGet } = { set: agentJurisdictionsSet, get: agentJurisdictionsGet },
): Promise<{ load: WhereLoad; note: WhereNote | null }> {
  try {
    const r = await deps.set(fleetId, agentId, codes, current.version);
    if (r.kind === 'saved') return { load: { kind: 'ok', codes: r.codes, version: r.version }, note: { tone: 'ok', text: r.codes ? 'Saved.' : 'Cleared.' } };
    const stored = r.stored ?? await deps.get(fleetId, agentId).catch(() => null);
    // The reload failed too: the panel says it couldn't load, with its retry.
    return stored ? { load: { kind: 'ok', codes: stored.codes, version: stored.version }, note: { tone: 'warn', text: STALE_NOTE } } : { load: { kind: 'error' }, note: null };
  } catch (e) {
    if (e instanceof WhiteRoomApiError && e.status === 404 && e.code === 'agent_not_found') return { load: current, note: { tone: 'bad', text: UNKNOWN_AGENT } };
    return { load: current, note: { tone: 'bad', text: changeFailureText(e, SAVE_FAILED) } };
  }
}

const NOTE_COLOR = { ok: 'var(--ok)', warn: 'var(--warn-tx)', bad: 'var(--bad)' } as const;
const same = (a: readonly string[] | null, b: readonly string[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((c, i) => c === b[i]));

/** The choice and the picker. Keyed by what is stored, so a save or a reload starts it again from that. */
function WhereForm({ load, saving, onSave }: { load: WhereOk; saving: boolean; onSave: (codes: string[] | null) => void }) {
  const stored = load.codes;
  const [mode, setMode] = useState<'all' | 'some' | null>(stored ? (stored.includes(EVERY_STATE) ? 'all' : 'some') : null);
  const [picked, setPicked] = useState<string[]>(stored && !stored.includes(EVERY_STATE) ? stored : []);
  const [pending, setPending] = useState('');
  // Sent sorted by code, as the engine stores it, so the same list is never a change.
  const draft = mode === 'all' ? [EVERY_STATE] : mode === 'some' && picked.length > 0 ? [...picked].sort() : null;
  const left = PLACES.filter(([code]) => !picked.includes(code));
  return (
    <div className={css.form}>
      <fieldset className={css.choice} disabled={saving}>
        <legend className="wr-sr-only">{WHERE_TITLE}</legend>
        <label className={css.radio}><input type="radio" name={`${WHERE_PANEL_ID}-mode`} checked={mode === 'all'} onChange={() => setMode('all')} />{EVERY_STATE_WORDS}</label>
        <label className={css.radio}><input type="radio" name={`${WHERE_PANEL_ID}-mode`} checked={mode === 'some'} onChange={() => setMode('some')} />Some states</label>
      </fieldset>
      {mode === 'some' && (
        <div className={css.picker}>
          {picked.length > 0 && (
            <ul className={css.chips} aria-label="States picked">
              {[...picked].sort((a, b) => placeName(a).localeCompare(placeName(b))).map((code) => (
                <li key={code} className={`gov-chip ${css.chip}`}>
                  {placeName(code)}
                  <button type="button" disabled={saving} aria-label={`Remove ${placeName(code)}`} onClick={() => setPicked((p) => p.filter((c) => c !== code))}>&times;</button>
                </li>
              ))}
            </ul>
          )}
          {left.length > 0 && (
            <div className={css.addRow}>
              <span className={`wr-select ${css.add}`}>
                {/* A closed list: only these 56 names, never free text. The Add button adds the chosen one, so moving through the list by keyboard adds nothing. */}
                <select aria-label="Add a state" disabled={saving} value={left.some(([c]) => c === pending) ? pending : ''} onChange={(e) => setPending(e.target.value)}>
                  <option value="">Add a state…</option>
                  {left.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </span>
              <Button disabled={saving || !left.some(([c]) => c === pending)} onClick={() => { setPicked((p) => (p.includes(pending) ? p : [...p, pending])); setPending(''); }}>Add</Button>
            </div>
          )}
        </div>
      )}
      <div className={css.actions}>
        <Button disabled={!draft || same(draft, stored)} busy={saving} busyLabel="Saving…" onClick={() => draft && onSave(draft)}>Save</Button>
        {stored && <button type="button" className={`wr-link ${css.clear}`} disabled={saving} onClick={() => onSave(null)}>Clear</button>}
      </div>
    </div>
  );
}

/** The panel for a loaded read. Pure, so /dev and the tests render it. Nothing while loading or hidden. */
export function WherePanelView({ load, saving = false, note = null, onRetry, onSave }: {
  load: WhereLoad; saving?: boolean; note?: WhereNote | null; onRetry?: () => void; onSave: (codes: string[] | null) => void;
}) {
  if (load.kind === 'loading' || load.kind === 'hidden') return null;
  if (load.kind === 'error') {
    return (
      <Panel id={WHERE_PANEL_ID} title={WHERE_TITLE}>
        <div className={css.failed}>
          <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{LOAD_FAILED}</p>
          {onRetry && <Button size={28} onClick={onRetry}>Try again</Button>}
        </div>
      </Panel>
    );
  }
  return (
    <Panel id={WHERE_PANEL_ID} title={WHERE_TITLE}>
      <div className={css.body}>
        {/* Not set is amber here: the panel only shows when compliance checks are on. */}
        <p className={css.now} data-where-now>{load.codes ? whereLong(load.codes) : <span style={{ color: 'var(--warn-tx)' }}>{NOT_SET}</span>}</p>
        <WhereForm key={`${load.version}/${load.codes?.join(',') ?? ''}`} load={load} saving={saving} onSave={onSave} />
        {note && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: NOTE_COLOR[note.tone] }}>{note.text}</p>}
        <p className="wr-agent-cap" style={{ margin: 0 }}>{TOLD_LINE}</p>
      </div>
    </Panel>
  );
}

/**
 * The panel on the agent page. One read (agent_jurisdictions_get) once the
 * fleet's packs list, which the sidebar already shares, says a pack is on;
 * none otherwise. A read or save that lands after the page moved to another
 * agent is dropped.
 */
export function AgentWherePanel({ fleetId, agentId, onLoad }: {
  fleetId: string; agentId: string;
  /** The read each time it lands or a save changes it, for Setup's closed row. */
  onLoad?: (load: WhereLoad) => void;
}) {
  const packs = usePacks(fleetId);
  const on = packOn(packs.load, fleetId);
  const [load, setLoad] = useState<WhereLoad>({ kind: 'loading' });
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<WhereNote | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => { onLoad?.(load); }, [load, onLoad]);

  // Counts the reads started. A save's reply is kept only if no read started since: the page moved to another
  // agent (even there and back), or the packs list turned off and on, and what is shown was read again.
  const reads = useRef(0);

  useEffect(() => {
    let live = true;
    reads.current += 1;
    setLoad({ kind: 'loading' });
    setNote(null);
    setSaving(false);
    if (!on) return;
    void readWhere(fleetId, agentId).then((l) => { if (live) setLoad(l); });
    return () => { live = false; };
  }, [fleetId, agentId, on, tries]);

  // Opened from a review's Change link (#where-it-operates): once the panel is drawn, it is scrolled to. The page opens Setup.
  // The same when the link is followed with the page already open (the hash alone changes).
  const landed = useRef(false);
  const drawn = load.kind === 'ok' || load.kind === 'error';
  useEffect(() => {
    if (!drawn) return;
    const go = () => {
      if (window.location.hash !== `#${WHERE_PANEL_ID}`) return;
      requestAnimationFrame(() => document.getElementById(WHERE_PANEL_ID)?.scrollIntoView({ block: 'center' }));
    };
    if (!landed.current) { landed.current = true; go(); }
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [drawn]);

  async function save(codes: string[] | null) {
    if (load.kind !== 'ok' || saving) return;
    const asked = reads.current;
    setSaving(true);
    setNote(null);
    const got = await saveWhere(fleetId, agentId, codes, load);
    if (reads.current !== asked) return;
    setLoad(got.load);
    setNote(got.note);
    setSaving(false);
  }

  return <WherePanelView load={on ? load : { kind: 'hidden' }} saving={saving} note={note} onRetry={() => setTries((t) => t + 1)} onSave={(codes) => void save(codes)} />;
}

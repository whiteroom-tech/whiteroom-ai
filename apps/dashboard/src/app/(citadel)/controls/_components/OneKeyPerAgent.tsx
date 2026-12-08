'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SegmentedControl, FONT_MONO } from '@whiteroom/ui';
import { agentKeyReadiness, agentKeyRuleGet, agentKeyRuleSet, agentNamesGet, agentRetire, changeFailureText, isAuthError } from '@/lib/whiteroom/client';
import { MODE_LABEL } from '@/lib/vocab';
import { agentDisplay, credentialWords, looksLikeGateway, signatureIssueLine, type AgentKeyMode, type AgentKeyReadiness, type AgentKeyRuleResult, type ReadinessBlocker } from '@/lib/agent-identity';
import { fmtDay, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import css from './settings.module.css';

/** Agents listed in the closed row; the rest are counted. */
const SHOWN = 5;

/** What One key per agent read, and its two actions: one set, for the setting's row and the closed row under it. */
export type OneKeyState = {
  data: AgentKeyRuleResult | null;
  names: Record<string, string>;
  /** Null: not read (an engine before Enforce), so no Enforce is offered. */
  readiness: AgentKeyReadiness | null;
  note: Note | null;
  busy: boolean;
  change: (mode: AgentKeyMode) => void;
  retire: (agentId: string, retired: boolean) => void;
};

/**
 * Controls › "One key per agent" (gap-closing spec A3/A4). In Watch, calls
 * that came in without the agent's own WhiteRoom key are counted, and
 * nothing is blocked. Off shows the last 7 days, so the owner sees what
 * Watch would count first. Enforce refuses those calls; it opens only once
 * readiness passes, and the engine rechecks it at the switch. Hidden for
 * fleets outside the rule (Sandbox, practice) and on engines without it.
 *
 * The page holds this once and gives it to both places that show it (the
 * Fleet settings row and "One key per agent, by agent"), so its three reads
 * are made once. `enabled`: the reads start once the page's rules are in, as
 * the card's did.
 */
export function useOneKeyPerAgent({ fleetId, authKey, onAuthError, enabled }: { fleetId: string; authKey?: string; onAuthError?: () => void; enabled: boolean }): OneKeyState {
  const [data, setData] = useState<AgentKeyRuleResult | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [readiness, setReadiness] = useState<AgentKeyReadiness | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  // Returns whether it read. A failed read keeps what the card showed, so a
  // blip after a change doesn't hide the switch; the first read failing
  // leaves it hidden (an engine without the rule).
  // The fleet and key each read was made for: a read for an earlier one is dropped when it lands.
  const current = useRef({ fleetId, authKey });
  current.current = { fleetId, authKey };
  const load = useCallback(async (): Promise<boolean> => {
    const asked = { fleetId, authKey };
    const stillCurrent = () => current.current.fleetId === asked.fleetId && current.current.authKey === asked.authKey;
    try {
      // Readiness failing on its own (an older engine) leaves the rest of the card as it was.
      const [rule, named, ready] = await Promise.all([agentKeyRuleGet(fleetId, authKey), agentNamesGet(fleetId, authKey), agentKeyReadiness(fleetId, authKey).catch(() => null)]);
      if (!stillCurrent()) return false;
      setData(rule);
      setNames(named ?? {});
      setReadiness(ready);
      return true;
    } catch (e) {
      if (stillCurrent() && isAuthError(e)) onAuthError?.();
      return false;
    }
  }, [fleetId, authKey, onAuthError]);

  useEffect(() => {
    // Another fleet: nothing of the last one's shows while its own read is out.
    setData(null);
    setNames({});
    setReadiness(null);
    setNote(null);
    setSaving(false);
    if (enabled) void load();
  }, [load, enabled]);

  async function change(mode: AgentKeyMode) {
    if (!data || saving || mode === data.mode) return;
    const asked = { fleetId, authKey };
    setSaving(true);
    setNote(null);
    const got = await changeAgentKeyMode(fleetId, mode, authKey, load, agentKeyRuleSet, readiness?.token);
    // The page moved to another fleet while it saved: nothing of this one's lands on that card.
    if (current.current.fleetId !== asked.fleetId || current.current.authKey !== asked.authKey) return;
    if (got.keepMode) setData((d) => (d ? { ...d, mode } : d));
    setNote(got.note);
    setSaving(false);
  }

  async function retire(agentId: string, retired: boolean) {
    if (saving) return;
    const asked = { fleetId, authKey };
    setSaving(true);
    setNote(null);
    const got = await retireAgent(fleetId, agentId, retired, authKey, load);
    if (current.current.fleetId !== asked.fleetId || current.current.authKey !== asked.authKey) return;
    // Said in the closed row, beside the button that was pressed.
    setNote(got && { ...got, byAgent: true });
    setSaving(false);
  }

  return { data, names, readiness, note, busy: saving, change: (m) => void change(m), retire: (id, r) => void retire(id, r) };
}

/** What an action came to. `byAgent`: from Mark retired or Undo, so it is said in the closed row, not in the setting's row. */
type Note = { ok: boolean; text: string; byAgent?: boolean };
const noteLine = (note: Note) => <p className="ctl-cap" role={note.ok ? 'status' : 'alert'} style={{ margin: 0, color: note.ok ? 'var(--tx2)' : 'var(--bad)' }}>{note.text}</p>;

/**
 * Switches the mode, then reads the card again. `keepMode`: saved, but the
 * read failed, so the card shows the new mode with the counts it had.
 */
export async function changeAgentKeyMode(
  fleetId: string, mode: AgentKeyMode, authKey: string | undefined, reload: () => Promise<boolean>,
  set: typeof agentKeyRuleSet = agentKeyRuleSet, readinessToken?: string,
): Promise<{ note: Note | null; keepMode: boolean }> {
  try {
    await set(fleetId, mode, authKey, mode === 'enforce' ? readinessToken : undefined);
  } catch (e) {
    // Refused (not ready, or changed since the page loaded): the card reads again, so it shows why.
    if (mode === 'enforce') void reload();
    return { keepMode: false, note: { ok: false, text: changeFailureText(e, 'Couldn’t change it. Nothing changed. Try again.') } };
  }
  if (await reload()) return { keepMode: false, note: null };
  return { keepMode: true, note: { ok: true, text: 'Saved. The counts couldn’t be refreshed; reload the page to see them.' } };
}

/** Marks an agent retired (or not), then reads the card again. The note to show, or null. */
export async function retireAgent(
  fleetId: string, agentId: string, retired: boolean, authKey: string | undefined, reload: () => Promise<boolean>,
  call: typeof agentRetire = agentRetire,
): Promise<Note | null> {
  try {
    await call(fleetId, agentId, retired, authKey);
  } catch (e) {
    return { ok: false, text: changeFailureText(e, 'Couldn’t change it. Nothing changed. Try again.') };
  }
  return (await reload()) ? null : { ok: true, text: 'Saved. Reload the page to see it.' };
}

/** The readiness the closed row lists from (agents not seen yet, retired): none in Enforce. Its one line and its body both read this, so they stay in step. */
const readinessShown = (data: AgentKeyRuleResult, readiness: AgentKeyReadiness | null) => (data.mode === 'enforce' ? null : readiness);
const notSeenOf = (r: AgentKeyReadiness | null) => r?.blockers.find((b): b is Extract<ReadinessBlocker, { kind: 'agents_not_seen' }> => b.kind === 'agents_not_seen')?.agentIds ?? [];

/**
 * The setting's row in Fleet settings: the switch, what it does, the count of
 * calls without the agent's own key, where to fix it, and why Enforce isn't
 * open yet. Nothing for a fleet outside the rule, or before the first read.
 */
export function OneKeySetting({ data, note, readiness = null, busy = false, onChange }: {
  data: AgentKeyRuleResult | null; note: Note | null;
  readiness?: AgentKeyReadiness | null; busy?: boolean;
  onChange: (m: AgentKeyMode) => void;
}) {
  // Hidden only outside the rule: without counts the switch still shows.
  if (!data?.applies) return null;
  const s = data.summary;
  const watching = data.mode !== 'off';
  const enforcing = data.mode === 'enforce';
  // Enforce is offered once it's ready, and stays selectable while it's on.
  const canEnforce = enforcing || !!readiness?.ready;
  const when = watching && data.since ? `Since ${fmtDay(data.since)}` : 'In the last 7 days';
  const n = s?.unboundCalls ?? 0;
  const signatureLine = s ? signatureIssueLine(s) : null;
  const blockers = readiness ? readiness.blockers.map((b) => blockerText(b, readiness.observationDays)).filter((t): t is string => !!t) : [];

  return (
    <div className={css.row} role="group" aria-labelledby="one-key-heading">
      <div className={css.what}>
        <h3 id="one-key-heading" className={css.name}>One key per agent <span className={css.now}>· now {MODE_LABEL[data.mode]}</span></h3>
        <p className="ctl-cap" style={{ margin: 0 }}>
          {enforcing
            ? 'Each agent needs its own WhiteRoom key. Calls without one are refused.'
            : 'Each agent needs its own WhiteRoom key. In Watch, calls without one are counted, not blocked.'}
        </p>
        {note && !note.byAgent && noteLine(note)}
        {!s ? (
          <p className="ctl-cap" style={{ margin: 0 }}>The counts aren’t available right now.</p>
        ) : !s.recorded ? (
          <p className="ctl-cap" style={{ margin: 0 }}>Calls aren’t recorded with their key yet. Counts start after the next update.</p>
        ) : n === 0 ? (
          <p className="ctl-cap" style={{ margin: 0 }}>{when}, every call came in on the agent’s own key.</p>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              {when}, <strong>{n.toLocaleString('en-US')}</strong> {n === 1 ? 'call' : 'calls'} came in without the agent’s own key.{' '}
              {/* Agent keys are made on Fleet key (a provider key connected "Only for agent"), not in Settings.
                  Said here, where people act: the provider key can be the same for every agent. */}
              <Link href={`${ROUTES.fleetKey}#provider-keys`} className="wr-link">Create agent keys on Fleet key &rarr;</Link>{' '}
              <span className="ctl-cap">You can use the same provider key for each.</span>
              {looksLikeGateway(s) && <>{' '}<Link href={`${ROUTES.fleetKey}#gateway-keys`} className="wr-link">Agents behind one gateway? Sign their names instead &rarr;</Link></>}
            </p>
            {signatureLine && <p className="ctl-cap" style={{ margin: 0, color: enforcing ? 'var(--bad)' : 'var(--warn-tx)' }}>{signatureLine}</p>}
          </>
        )}
        {/* Why Enforce isn't open yet, while not in Enforce. The agents behind it are in the closed row. */}
        {readiness && !enforcing && (
          <div className="wr-key-ready" role="group" aria-labelledby="one-key-enforce-heading">
            <h4 id="one-key-enforce-heading" className="wr-agent-cap" style={{ margin: 0 }}>Enforce</h4>
            {readiness.ready ? (
              <p className="ctl-cap" style={{ margin: 0 }}>Ready. Calls without the agent’s own key will be refused.</p>
            ) : (
              <>
                <p className="ctl-cap" style={{ margin: 0 }}>Not ready yet. Enforce opens after {readiness.observationDays} days in Watch with every agent on its own key.</p>
                {blockers.length > 0 && <ul className="wr-key-ready__list">{blockers.map((t) => <li key={t}>{t}</li>)}</ul>}
              </>
            )}
          </div>
        )}
      </div>
      <SegmentedControl<AgentKeyMode>
        label="One key per agent"
        value={data.mode}
        onChange={onChange}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'watch', label: 'Watch' },
          ...(readiness || enforcing ? [{ value: 'enforce' as const, label: 'Enforce', disabled: !canEnforce || busy, title: canEnforce ? undefined : 'Not ready yet. The reasons are in this row.' }] : []),
        ]}
      />
    </div>
  );
}

/** The closed row's title, under Fleet settings. */
export const ONE_KEY_BY_AGENT = 'One key per agent, by agent';

/**
 * The closed row's one line: how many agents had calls without their own key
 * ("or more" when the engine cut the list short), then the agents Enforce is
 * still waiting on and the retired ones, each with the action the row holds.
 * Says so when the counts aren't in, rather than a 0.
 */
export function oneKeySummary(data: AgentKeyRuleResult, readiness: AgentKeyReadiness | null): string {
  const s = data.summary;
  const unbound = s?.agents.filter((a) => a.unboundCalls > 0).length ?? 0;
  const first = !s ? 'Counts aren’t available right now'
    : !s.recorded ? 'Calls aren’t recorded with their key yet'
    : s.unboundCalls === 0 && (unbound === 0 || !s.truncated) ? 'Every call came in on the agent’s own key'
    // Calls counted with no agent listed for them: say that, never "0 agents".
    : unbound === 0 ? 'Calls came in without the agent’s own key'
    : `${unbound}${s.truncated ? ' or more' : ''} ${plural(unbound, 'agent', 'agents', s.truncated)} without ${unbound === 1 && !s.truncated ? 'its' : 'their'} own key`;
  // The readiness lists show only while not in Enforce.
  const r = readinessShown(data, readiness);
  const notSeen = notSeenOf(r).length, retired = r?.retired.length ?? 0;
  return [first, ...(notSeen ? [`${notSeen} not seen yet · Mark retired`] : []), ...(retired ? [`${retired} retired · Undo`] : [])].join(' · ');
}

/** An agent as the lists name it: its name (or its id in mono), linked to its page when asked, then its id when it has a name. */
function AgentLabel({ id, names, link = false }: { id: string; names: Record<string, string>; link?: boolean }) {
  const d = agentDisplay(id, names);
  const name = d.name ?? <span style={{ fontFamily: FONT_MONO }}>{d.id}</span>;
  return <>{link ? <Link href={`/agents/${encodeURIComponent(id)}`} className="wr-link">{name}</Link> : name}{d.name && <span className="wr-agent-title__id">{d.id}</span>}</>;
}

/**
 * The closed row's body: each agent with calls that came in without its own
 * key, then the agents not seen on their own key yet (Mark retired) and the
 * retired ones (Undo), while not in Enforce.
 */
export function OneKeyByAgent({ data, names, note = null, readiness = null, busy = false, onRetire = () => {} }: {
  data: AgentKeyRuleResult | null; names: Record<string, string>;
  /** What Mark retired or Undo came to, said here beside them. */
  note?: Note | null;
  readiness?: AgentKeyReadiness | null; busy?: boolean;
  onRetire?: (agentId: string, retired: boolean) => void;
}) {
  if (!data?.applies) return null;
  const s = data.summary;
  const unbound = s?.agents.filter((a) => a.unboundCalls > 0) ?? [];
  const more = unbound.length - SHOWN;
  const r = readinessShown(data, readiness);
  const notSeen = notSeenOf(r);
  return (
    <div className={css.body}>
      {note?.byAgent && noteLine(note)}
      {!s ? (
        <p className="ctl-cap">The counts aren’t available right now.</p>
      ) : !s.recorded ? (
        <p className="ctl-cap">Calls aren’t recorded with their key yet. Counts start after the next update.</p>
      ) : unbound.length === 0 ? (
        <p className="ctl-cap">{s.truncated ? 'More agents not shown.' : s.unboundCalls > 0 ? 'The agents behind these calls aren’t listed.' : 'No agent had a call without its own key.'}</p>
      ) : (
        <>
          <p className="ctl-cap">Calls that came in without the agent’s own key, by agent.</p>
          <ul className="wr-identity-list">
            {unbound.slice(0, SHOWN).map((a) => (
              <li key={a.agentId} className="wr-identity-list__row">
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <AgentLabel id={a.agentId} names={names} link />
                  {a.unboundCredentials.length > 0 && <span className="ctl-cap"> · {a.unboundCredentials.map(credentialWords).join(', ')}</span>}
                </span>
                <span className="ctl-cap">{a.unboundCalls.toLocaleString('en-US')}</span>
              </li>
            ))}
          </ul>
          {(more > 0 || s.truncated) && <p className="ctl-cap">{s.truncated ? 'More agents' : `${more} more ${more === 1 ? 'agent' : 'agents'}`} not shown.</p>}
        </>
      )}
      {notSeen.length > 0 && (
        <>
          <p className="ctl-cap">Not seen on its own key yet. Retire an agent that no longer runs.</p>
          <ul className="wr-identity-list">
            {notSeen.slice(0, SHOWN).map((id) => (
              <li key={id} className="wr-identity-list__row">
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><AgentLabel id={id} names={names} link /></span>
                <button type="button" className="wr-btn wr-btn--secondary wr-btn--h28" disabled={busy} onClick={() => onRetire(id, true)}>Mark retired</button>
              </li>
            ))}
          </ul>
          {notSeen.length > SHOWN && <p className="ctl-cap">{notSeen.length - SHOWN} more not shown.</p>}
        </>
      )}
      {r && r.retired.length > 0 && (
        <ul className="wr-identity-list">
          {r.retired.slice(0, SHOWN).map((a) => (
            <li key={a.agentId} className="wr-identity-list__row">
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><AgentLabel id={a.agentId} names={names} /> <span className="ctl-cap">· Retired</span></span>
              <button type="button" className="wr-btn wr-btn--secondary wr-btn--h28" disabled={busy} onClick={() => onRetire(a.agentId, false)}>Undo</button>
            </li>
          ))}
        </ul>
      )}
      {r && r.retired.length > SHOWN && <p className="ctl-cap">{r.retired.length - SHOWN} more retired not shown.</p>}
    </div>
  );
}

const DAY_MS = 86_400_000;

/** " Ready Nov 27 at the earliest.", or nothing for a time that can't be read. */
function readyBy(ms: number): string {
  const day = Number.isFinite(ms) ? fmtDay(ms) : '';
  return day ? ` Ready ${day} at the earliest.` : '';
}

/** One line per blocker, in plain words. A blocker this build doesn't know isn't shown, but still keeps Enforce closed. */
export function blockerText(b: ReadinessBlocker, days: number): string | null {
  switch (b.kind) {
    case 'not_recorded': return 'Calls aren’t recorded with their key yet.';
    case 'not_watching': return `Turn on Watch first. Enforce opens after ${days} days in Watch.`;
    case 'watch_too_short': return `Watch needs ${days} days.${readyBy(Date.parse(b.readyAt))}`;
    case 'unbound_calls': return `${b.calls.toLocaleString('en-US')} ${b.calls === 1 ? 'call' : 'calls'} in the last ${days} days came in without the agent’s own key.`;
    case 'capture_gaps': {
      return `Some calls weren’t recorded in the last ${days} days.${b.lastAt ? readyBy(Date.parse(b.lastAt) + days * DAY_MS) : ''}`;
    }
    case 'no_gateway_key': return 'Your gateway signed agent names, but it has no signing key now. Add one on Fleet key.';
    // Listed agent by agent below.
    case 'agents_not_seen': return null;
    default: return null;
  }
}

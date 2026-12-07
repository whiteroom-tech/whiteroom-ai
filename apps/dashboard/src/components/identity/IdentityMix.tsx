'use client';

import { useEffect, useState } from 'react';
import { MarkKey, SplitBar, type ChartToken } from '@whiteroom/ui';
import { identityMix, isAuthError } from '@/lib/whiteroom/client';
import { identityLines, percentText, type IdentityLine, type IdentityMixRow } from '@/lib/agent-identity';
import { fmtCount, plural } from '@/lib/format';
import { Disclosure, useTableView } from '@/components/agent/Disclosure';
import css from '@/components/agent/agent-page.module.css';

export type MixState = { kind: 'loading' } | { kind: 'ok'; lines: IdentityLine[] } | { kind: 'failed' };

/**
 * One read: the lines, or failed (signing out on an expired session). Nothing
 * lands once `live` says the run or agent has changed since it was asked.
 */
export async function readIdentityMix(
  fleetId: string, target: { agentId: string } | { runId: string }, authKey: string | undefined,
  live: () => boolean, set: (s: MixState) => void, onAuthError?: (msg: string) => void, read: typeof identityMix = identityMix,
): Promise<void> {
  try {
    const rows = await read(fleetId, target, authKey);
    if (live()) set({ kind: 'ok', lines: identityLines(rows) });
  } catch (e) {
    if (!live()) return;
    set({ kind: 'failed' });
    // An expired session signs out, as every other read on the page does.
    if (isAuthError(e)) onAuthError?.('Session expired. Please sign in again.');
  }
}

/** How a run's or an agent's calls were identified, read again when the run or agent changes. Hidden on engines without identity_mix. */
function useIdentityMix(fleetId: string, target: { agentId: string } | { runId: string }, authKey?: string, preview?: IdentityMixRow[], onAuthError?: (msg: string) => void): MixState {
  const runId = 'runId' in target ? target.runId : null;
  const agentId = 'agentId' in target ? target.agentId : null;
  const [state, setState] = useState<MixState>(preview ? { kind: 'ok', lines: identityLines(preview) } : { kind: 'loading' });
  useEffect(() => {
    if (preview) return;
    let live = true;
    setState({ kind: 'loading' });
    void readIdentityMix(fleetId, runId !== null ? { runId } : { agentId: agentId! }, authKey, () => live, setState, onAuthError);
    return () => { live = false; };
  }, [fleetId, runId, agentId, authKey, preview, onAuthError]);
  return state;
}

/** Agent page: "How it connects" over the last 7 days, one click away; the closed row says the main way and its share. */
export function AgentIdentityPanel({ fleetId, agentId, authKey, preview, onAuthError }: { fleetId: string; agentId: string; authKey?: string; preview?: IdentityMixRow[]; onAuthError?: (msg: string) => void }) {
  return <AgentIdentityView state={useIdentityMix(fleetId, { agentId }, authKey, preview, onAuthError)} />;
}

const CONNECT_TOKENS: ChartToken[] = ['chart-1', 'chart-3', 'chart-neutral', 'chart-2'];
const NO_CALLS = 'No calls in the last 7 days.';

/** What the closed row says: the main way and its share, and how many more ways there are ("Own key 96% · 1 more"). */
export function identitySummary(state: MixState): string {
  if (state.kind !== 'ok') return 'Loading…';
  const [first, ...rest] = state.lines;
  if (!first) return NO_CALLS;
  return `${first.words} ${percentText(first)}${rest.length ? ` · ${rest.length} more` : ''}`;
}

/**
 * The row for a read, closed to start with: "Last 7 days" as main has it,
 * one bar split by how the calls were identified, each way's share printed
 * under it, and a Table view with the same lines as a list. Hidden when the
 * read failed (an engine without identity_mix).
 */
export function AgentIdentityView({ state }: { state: MixState }) {
  const [open, setOpen] = useState(false);
  const [table, toggle] = useTableView();
  if (state.kind === 'failed') return null;
  const lines = state.kind === 'ok' && state.lines.length > 0;
  return (
    <Disclosure id="agent-connects" title="How it connects" summary={identitySummary(state)} open={open} onToggle={() => setOpen((o) => !o)}>
      <div className={css.connectsTop}><span className="wr-agent-cap">Last 7 days</span>{lines && toggle}</div>
      {state.kind === 'loading' ? (
        <div className="wr-agent-cap" aria-busy="true">Loading…</div>
      ) : state.lines.length === 0 ? (
        <div className="wr-agent-cap">{NO_CALLS}</div>
      ) : table ? (
        <>
          <ul className="wr-identity-list" aria-label="How its calls were identified, last 7 days">
            {state.lines.map((l) => (
              <li key={l.words} className="wr-identity-list__row">
                <span>{l.words}</span>
                <span className="wr-agent-cap">{percentText(l)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className={css.connectsRow}>
            <SplitBar
              label="How its calls were identified, last 7 days"
              height={14}
              format={(v) => `${fmtCount(v)} ${plural(v, 'call')}`}
              parts={state.lines.map((l, i) => ({ label: l.words, value: l.calls, token: CONNECT_TOKENS[i % CONNECT_TOKENS.length], shareText: percentText(l), pattern: i >= CONNECT_TOKENS.length ? 'hatch' as const : undefined }))}
            />
          </div>
          <ul className={css.legend2}>
            {state.lines.map((l, i) => (
              <li key={l.words}><MarkKey token={CONNECT_TOKENS[i % CONNECT_TOKENS.length]} kind="block" />{l.words} <b>{percentText(l)}</b></li>
            ))}
          </ul>
        </>
      )}
    </Disclosure>
  );
}

/** Run page: one line, "Identity: Own key", or each way with its share when the run mixed them. */
export function RunIdentityLine({ fleetId, runId, authKey, onAuthError }: { fleetId: string; runId: string; authKey?: string; onAuthError?: (msg: string) => void }) {
  const state = useIdentityMix(fleetId, { runId }, authKey, undefined, onAuthError);
  if (state.kind !== 'ok') return null;
  const text = runIdentityText(state.lines);
  if (!text) return null;
  return (
    <p className="wr-run-models">
      <span className="wr-agent-health__label">Identity</span>{' '}{text}
    </p>
  );
}

/** "Own key", or each way with its share when a run mixed them; null with no calls. */
export function runIdentityText(lines: readonly IdentityLine[]): string | null {
  if (lines.length === 0) return null;
  return lines.length === 1 ? lines[0].words : lines.map((l) => `${l.words} ${percentText(l)}`).join(' · ');
}

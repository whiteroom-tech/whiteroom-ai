'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { FONT_MONO } from '@whiteroom/ui';
import { controlFailure, resumeAgent } from '@/lib/whiteroom/client';
import type { AgentHold, AgentInfo } from '@/lib/whiteroom/types';
import { removedHeld } from '@/lib/home';
import { fmtCount, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';

/**
 * Today's lead line, under the Today heading: only what needs attention, then
 * one link. "2 agents on hold: a (paused) · 3 flagged runs today · Last 7 days →";
 * with nothing on hold or flagged, "Nothing on hold or flagged today · Last 7
 * days →"; on a quiet day, the quiet part instead ("Quiet today · last activity
 * Sun, Dec 13 (2 runs)"). Held agents are named with a link each, to the agent's
 * page (its Resume there asks about a held call); one removed while held has
 * its Resume here, since it has no agent page. A part whose data the engine
 * doesn't send is left out. Today's rule counts are on the Control activity tile.
 */
export function HomeFacts({ agents, holds, holdsKnown, flaggedToday, fleet, onResumed, quiet }: {
  agents: AgentInfo[];
  /** The fleet report's holds, which include agents that were removed while held. */
  holds?: Record<string, AgentHold>;
  holdsKnown: boolean;
  /** Today's flagged runs; null when unknown (older engines). */
  flaggedToday: number | null;
  fleet?: { fleetId: string; authKey?: string };
  onResumed?: () => void;
  /** A quiet day's part ("Quiet today · last activity …"); absent on a day with calls. */
  quiet?: React.ReactNode;
}) {
  const held = agents.filter((a) => a.hold);
  const gone = removedHeld(holds, agents);
  const [resuming, setResuming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resume(agentId: string) {
    if (!fleet) return;
    setResuming(agentId);
    setError(null);
    try {
      await resumeAgent(fleet.fleetId, agentId, fleet.authKey);
      onResumed?.();
    } catch (e) {
      const failure = controlFailure(e);
      setError(
        failure === 'refused' ? (e as Error).message
        : failure === 'sign-out' ? 'Your session expired. Reload the page to sign in again.'
        : `Couldn’t resume ${agentId}. Nothing changed; try again.`,
      );
    } finally {
      setResuming(null);
    }
  }

  const count = held.length + gone.length;
  const parts: React.ReactNode[] = [];
  if (count > 0) {
    parts.push(
      <span key="holds">
        <strong style={{ color: 'var(--warn)' }}>{count} {plural(count, 'agent')} on hold:</strong>{' '}
        {held.map((a, i) => (
          <Fragment key={a.agentId}>
            {i > 0 && ', '}
            <Link prefetch={false} href={`/agents/${encodeURIComponent(a.agentId)}`} className="wr-link"><span style={{ fontFamily: FONT_MONO, fontSize: '.92em' }}>{a.agentId}</span> ({a.hold!.state})</Link>
          </Fragment>
        ))}
        {gone.map(([agentId, hold], i) => (
          <Fragment key={`gone-${agentId}`}>
            {held.length + i > 0 && ', '}
            <span title={`Removed while ${hold.state}. If it registers again, its calls are refused until someone resumes it.`}>
              <span style={{ fontFamily: FONT_MONO, fontSize: '.92em' }}>{agentId}</span> (removed, {hold.state})
            </span>
            {fleet && <> <button type="button" className="wr-facts__btn" disabled={resuming !== null} onClick={() => void resume(agentId)}>{resuming === agentId ? 'Resuming…' : 'Resume'}</button></>}
          </Fragment>
        ))}
      </span>,
    );
  }
  if (flaggedToday) {
    parts.push(<Link prefetch={false} key="flagged" href={`${ROUTES.runs}?show=flagged&range=today`} className="wr-link">{fmtCount(flaggedToday)} flagged {plural(flaggedToday, 'run')} today</Link>);
  }
  if (quiet) parts.push(<span key="quiet">{quiet}</span>);
  else if (parts.length === 0) {
    // Nothing needs attention: say so for what the engine reports.
    const clear = holdsKnown && flaggedToday !== null ? 'Nothing on hold or flagged today' : holdsKnown ? 'No agents on hold' : flaggedToday !== null ? 'Nothing flagged today' : null;
    if (clear) parts.push(<span key="clear">{clear}</span>);
  }
  const week = <Link prefetch={false} href={ROUTES.performance} className="wr-link">Last 7 days &rarr;</Link>;

  return (
    <div className="wr-home-facts">
      <p className="wr-home-facts__line">
        {parts.map((p, i) => <Fragment key={i}>{i > 0 && ' · '}{p}</Fragment>)}
        {parts.length > 0 && ' · '}{week}
      </p>
      {error && <p role="alert" className="wr-home-facts__error">{error}</p>}
    </div>
  );
}

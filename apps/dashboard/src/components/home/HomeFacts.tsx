'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { FONT_MONO } from '@whiteroom/ui';
import { controlFailure, resumeAgent } from '@/lib/whiteroom/client';
import type { AgentHold, AgentInfo } from '@/lib/whiteroom/types';
import { removedHeld } from '@/lib/home';
import { tallyTotal, type GovernanceTally } from '@/lib/governance';
import { fmtCount, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';

/**
 * Today's lead line, under the Today heading: "No agents on hold · 0 flagged
 * runs today · rules caught 0 times today · Last 7 days →". On hold and
 * flagged come first. Held agents are named with a link each, to the agent's
 * page (its Resume there asks about a held call); one removed while held has
 * its Resume here, since it has no agent page. A part whose data the engine
 * doesn't send is left out. On a quiet day the quiet sentence (`quiet`)
 * follows the facts, in the same line.
 */
export function HomeFacts({ agents, holds, holdsKnown, flaggedToday, todayRules, fleet, onResumed, quiet }: {
  agents: AgentInfo[];
  /** The fleet report's holds, which include agents that were removed while held. */
  holds?: Record<string, AgentHold>;
  holdsKnown: boolean;
  /** Today's flagged runs; null when unknown (older engines). */
  flaggedToday: number | null;
  todayRules: GovernanceTally | null;
  fleet?: { fleetId: string; authKey?: string };
  onResumed?: () => void;
  /** A quiet day's sentence, ending in its own link; absent on a day with calls. */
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
  } else if (holdsKnown) {
    parts.push(<span key="holds">No agents on hold</span>);
  }
  if (flaggedToday !== null) {
    const text = `${fmtCount(flaggedToday)} flagged ${plural(flaggedToday, 'run')} today`;
    parts.push(flaggedToday > 0
      ? <Link prefetch={false} key="flagged" href={`${ROUTES.runs}?show=flagged&range=today`} className="wr-link">{text}</Link>
      : <span key="flagged">{text}</span>);
  }
  if (todayRules && tallyTotal(todayRules) > 0) {
    // "Caught" counts each time a rule matched a call (two rules on one call count twice), in Enforce or Watch (the mockup's word,
    // as on Controls: "120 caught this week, 0 blocked"); how many were really
    // blocked is said beside it. Pauses, stops and alerts are other actions.
    const calls = todayRules.blocks + todayRules.wouldBlocks;
    const other = tallyTotal(todayRules) - calls;
    parts.push(<span key="rules">rules caught {fmtCount(calls)} {plural(calls, 'time')} today{calls > 0 && <>, {fmtCount(todayRules.blocks)} blocked</>}{other > 0 && <>, and acted {fmtCount(other)} other {plural(other, 'time')}</>}</span>);
  }
  const week = <Link prefetch={false} href={ROUTES.performance} className="wr-link">Last 7 days &rarr;</Link>;

  return (
    <div className="wr-home-facts">
      <p className="wr-home-facts__line">
        {parts.map((p, i) => <Fragment key={i}>{i > 0 && ' · '}{p}</Fragment>)}
        {quiet ? <>{parts.length > 0 && '. '}{quiet}</> : null}
        {(parts.length > 0 || quiet) && ' · '}{week}
      </p>
      {error && <p role="alert" className="wr-home-facts__error">{error}</p>}
    </div>
  );
}

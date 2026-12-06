'use client';

import Link from 'next/link';
import { StatusWord } from '@whiteroom/ui';
import { dataRiskHref, readinessParts, type Readiness, type ReadinessParts } from '@/lib/home-readiness';
import css from './home-readiness.module.css';

// Overview's Readiness line (Rev 8 section 4.3, UX spec D5): Owner, Your risk
// and Compliance checks, as one line on a card and three cells in the table.
// It says nothing about how the agent is running: that stays where it was.

/** Between two parts; it stays with the part before it when the line wraps. */
const DOT = <span className={css.sep}> · </span>;

const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' ');

/** Owner and Your risk open the agent on Data and Risk, once that page's route exists; plain text until then. */
function ToDataRisk({ agentId, children }: { agentId: string; children: React.ReactNode }) {
  const href = dataRiskHref(agentId);
  return href ? <Link prefetch={false} href={href} className={css.link}>{children}</Link> : <>{children}</>;
}

function Owner({ agentId, owner }: { agentId: string; owner: ReadinessParts['owner'] }) {
  return (
    <ToDataRisk agentId={agentId}>
      <span className={cx(css.value, css.owner, owner.tone === 'muted' && css.muted, owner.tone === 'warn' && css.warn)} title={owner.text}>{owner.text}</span>
    </ToDataRisk>
  );
}

function Risk({ agentId, risk }: { agentId: string; risk: NonNullable<ReadinessParts['risk']> }) {
  return <ToDataRisk agentId={agentId}><span className={cx(css.risk, css[`risk_${risk.rating ?? 'none'}`])}>{risk.text}</span></ToDataRisk>;
}

/** The status word; it opens the agent's review, and its reason shows on hover. Without a review page it is plain. */
function Status({ parts }: { parts: ReadinessParts }) {
  const word = <StatusWord status={parts.status.status} />;
  return (
    <span className={css.status}>
      {parts.reviewHref
        ? <Link prefetch={false} href={parts.reviewHref} className={css.link} title={parts.status.reason ?? undefined}>{word}</Link>
        : word}
    </span>
  );
}

/** A card's line: "Owner: Dana Okafor · Your risk: High · Compliance checks: Needs review". Nothing when the line is off. */
export function ReadinessLine({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  if (readiness.kind === 'off') return null;
  if (readiness.kind === 'loading') return <div className={css.line} data-readiness="loading">Loading owner and checks&hellip;</div>;
  const parts = readinessParts(agentId, readiness);
  return (
    <div className={css.line} data-readiness="ok">
      <span className={cx(css.part, css.ownerPart)}><span>Owner: </span><Owner agentId={agentId} owner={parts.owner} />{DOT}</span>
      {parts.risk && <span className={css.part}><span>Your risk: </span><Risk agentId={agentId} risk={parts.risk} />{DOT}</span>}
      <span className={css.part}><span>Compliance checks: </span><Status parts={parts} /></span>
    </div>
  );
}

/** Whether the table has the columns, and whether Your risk is one of them (hidden when its read failed). */
export function readinessColumns(readiness: Readiness): { shown: boolean; risk: boolean } {
  return { shown: readiness.kind !== 'off', risk: readiness.kind === 'loading' || (readiness.kind === 'ok' && readiness.register !== 'failed') };
}

/** The table's header cells, after Score and before Actions. */
export function ReadinessHead({ readiness }: { readiness: Readiness }) {
  const cols = readinessColumns(readiness);
  if (!cols.shown) return null;
  return <><th scope="col" className={css.cell}>Owner</th>{cols.risk && <th scope="col" className={css.cell}>Your risk</th>}<th scope="col" className={css.cell}>Compliance checks</th></>;
}

/** One row's cells: the same three values as the card's line. */
export function ReadinessCells({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  const cols = readinessColumns(readiness);
  if (!cols.shown) return null;
  if (readiness.kind !== 'ok') {
    const wait = <span className={css.muted} aria-label="Loading">&hellip;</span>;
    return <><td className={css.cell}>{wait}</td>{cols.risk && <td className={css.cell}>{wait}</td>}<td className={css.cell}>{wait}</td></>;
  }
  const parts = readinessParts(agentId, readiness);
  return (
    <>
      <td className={css.cell}><Owner agentId={agentId} owner={parts.owner} /></td>
      {parts.risk && <td className={css.cell}><Risk agentId={agentId} risk={parts.risk} /></td>}
      <td className={css.cell}><Status parts={parts} /></td>
    </>
  );
}

/** Classes for the table and its scroll box while the columns show: the ⋯ column stays pinned at the right edge. */
export function readinessTableClass(readiness: Readiness): { table: string; box: string } {
  return readinessColumns(readiness).shown ? { table: ` ${css.wide}`, box: ` ${css.box}` } : { table: '', box: '' };
}

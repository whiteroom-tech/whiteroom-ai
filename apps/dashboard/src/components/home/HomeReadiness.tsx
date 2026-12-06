'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { StatusWord } from '@whiteroom/ui';
import { dataRiskHref, readinessParts, type Readiness, type ReadinessParts } from '@/lib/home-readiness';
import css from './home-readiness.module.css';

// Overview's Readiness line (Rev 8 section 4.3, UX spec D5): Owner, Your risk
// and Compliance checks, as two rows on a card and three cells in the table.
// It says nothing about how the agent is running: that stays where it was.

const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' ');

/** Between Owner and Your risk; hidden on a narrow card, where each has a row of its own. */
const DOT = <span className={css.sep}> · </span>;

/** Owner and Your risk open the agent on Data and Risk; plain text if that page has no route. */
function ToDataRisk({ agentId, label, children }: { agentId: string; label?: string; children: React.ReactNode }) {
  const href = dataRiskHref(agentId);
  return href ? <Link prefetch={false} href={href} className={css.link} title={label}>{children}</Link> : <>{children}</>;
}

/** The owner: a person's name may be shortened to fit; the words after it, and "You, the owner", never are. */
function Owner({ agentId, owner }: { agentId: string; owner: ReadinessParts['owner'] }) {
  const tone = cx(css.value, owner.tone === 'muted' && css.muted, owner.tone === 'warn' && css.warn);
  return (
    <ToDataRisk agentId={agentId} label={owner.named ? `${owner.text}${owner.note ?? ''}` : undefined}>
      <span className={cx(tone, owner.named ? css.name : css.fixed)}>{owner.text}</span>
      {owner.note && <span className={cx(tone, css.fixed)}>{owner.note}</span>}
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

/**
 * A card's two rows: "Owner: Dana Okafor · Your risk: High" and "Compliance checks: Needs review".
 * The same height while the reads are out. Nothing when the line is off.
 */
export function ReadinessLine({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  if (readiness.kind === 'off') return null;
  if (readiness.kind === 'loading') return <div className={css.line} data-readiness="loading"><div className={css.rows}><div className={css.row}>Loading owner and checks&hellip;</div></div></div>;
  const parts = readinessParts(agentId, readiness);
  return (
    <div className={css.line} data-readiness="ok">
      <div className={css.rows}>
        <div className={cx(css.row, css.first)}>
          <span className={cx(css.part, parts.owner.named && css.ownerNamed)}><span>Owner: </span><Owner agentId={agentId} owner={parts.owner} />{parts.risk && DOT}</span>
          {parts.risk && <span className={css.part}><span>Your risk: </span><Risk agentId={agentId} risk={parts.risk} /></span>}
        </div>
        <div className={css.row}>
          <span className={css.part}><span>Compliance checks: </span><Status parts={parts} /></span>
        </div>
      </div>
    </div>
  );
}

const OWNER = `${css.cell} ${css.cOwner}`;
const RISK = `${css.cell} ${css.cRisk}`;
const CHECKS = `${css.cell} ${css.cChecks}`;

/** Whether the table has the columns, and whether Your risk is one of them (hidden when its read failed). */
export function readinessColumns(readiness: Readiness): { shown: boolean; risk: boolean } {
  return { shown: readiness.kind !== 'off', risk: readiness.kind === 'loading' || (readiness.kind === 'ok' && readiness.register !== 'failed') };
}

/** The table's header cells, after Score and before Actions. */
export function ReadinessHead({ readiness }: { readiness: Readiness }) {
  const cols = readinessColumns(readiness);
  if (!cols.shown) return null;
  return <><th scope="col" className={OWNER}>Owner</th>{cols.risk && <th scope="col" className={RISK}>Your risk</th>}<th scope="col" className={CHECKS}>Compliance checks</th></>;
}

/** One row's cells: the same three values as the card's line. */
export function ReadinessCells({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  const cols = readinessColumns(readiness);
  if (!cols.shown) return null;
  if (readiness.kind !== 'ok') {
    const wait = <span className={css.muted} role="img" aria-label="Loading">&hellip;</span>;
    return <><td className={OWNER}>{wait}</td>{cols.risk && <td className={RISK}>{wait}</td>}<td className={CHECKS}>{wait}</td></>;
  }
  const parts = readinessParts(agentId, readiness);
  return (
    <>
      <td className={OWNER}><span className={css.cellOwner}><Owner agentId={agentId} owner={parts.owner} /></span></td>
      {parts.risk && <td className={RISK}><Risk agentId={agentId} risk={parts.risk} /></td>}
      <td className={CHECKS}><Status parts={parts} /></td>
    </>
  );
}

/** Classes for the table and its scroll box while the columns show: the ⋯ column stays pinned at the right edge. */
export function readinessTableClass(readiness: Readiness): { table: string; box: string } {
  return readinessColumns(readiness).shown ? { table: ` ${css.wide}`, box: ` ${css.box}` } : { table: '', box: '' };
}

/**
 * The table's sideways scroll, while the columns show: which way there is more
 * (for the pinned column's fading edge), and a jump to the far columns and back.
 * `more` is undefined when the whole table fits.
 */
export function useTableScroll(on: boolean): { ref: (el: HTMLDivElement | null) => void; more: string | undefined; jump: () => void } {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [more, setMore] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!el || !on) { setMore(undefined); return; }
    const read = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore(left && right ? 'left right' : right ? 'right' : left ? 'left' : undefined);
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    watch?.observe(el);
    if (el.firstElementChild) watch?.observe(el.firstElementChild);
    return () => { el.removeEventListener('scroll', read); watch?.disconnect(); };
  }, [el, on]);
  const jump = useCallback(() => {
    if (!el) return;
    const toEnd = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // No glide for someone who has asked for less motion.
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: toEnd ? el.scrollWidth : 0, behavior: still ? 'auto' : 'smooth' });
  }, [el]);
  return { ref: setEl, more, jump };
}

/** In the pinned header cell: brings Owner, Your risk and Compliance checks into view, then goes back. Shown only while the table scrolls sideways. */
export function MoreColumns({ more, onJump }: { more: string | undefined; onJump: () => void }) {
  const toEnd = !!more && more.includes('right');
  const label = toEnd ? 'Show Owner, Your risk and Compliance checks' : 'Back to the first columns';
  return (
    <button type="button" className={css.more} aria-label={label} title={label} onClick={onJump}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {toEnd ? <path d="m6 6 6 6-6 6M13 6l6 6-6 6" /> : <path d="m18 6-6 6 6 6M11 6l-6 6 6 6" />}
      </svg>
    </button>
  );
}

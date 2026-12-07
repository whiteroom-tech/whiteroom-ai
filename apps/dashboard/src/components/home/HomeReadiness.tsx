'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { COMPLIANCE_STATUS, Icon } from '@whiteroom/ui';
import { readinessParts, type Readiness, type ReadinessParts } from '@/lib/home-readiness';
import css from './home-readiness.module.css';

// Overview's compliance mark (Rev 8 section 4.3, UX spec D5; one compact mark
// by the founder's decision): the agent's Compliance checks status as a dot
// and a word, beside its run status on a card and in the table's Checks
// column. Its owner and the owner's own risk rating are in the mark's bubble,
// on hover or keyboard focus. It says nothing about how the agent is running.

const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' ');
const GAP = 8;
const EDGE = 8;

/** The owner as words: "Dana Okafor, no longer eligible". */
const ownerText = (owner: ReadinessParts['owner']) => `${owner.text}${owner.note ?? ''}`;

/** Everything the mark says, for a screen reader and for a card too narrow for the word. */
export function markLabel(parts: ReadinessParts): string {
  const word = (COMPLIANCE_STATUS[parts.status.status] ?? COMPLIANCE_STATUS.unknown).word;
  return [`Compliance checks: ${word}`, parts.why, `Owner: ${ownerText(parts.owner)}`, parts.risk && `Your risk: ${parts.risk.text}`]
    .filter(Boolean).map((s) => String(s).replace(/\.$/, '')).join('. ') + '.';
}

/** The bubble's lines: why the status is what it is, then Owner, then Your risk. */
function BubbleLines({ parts }: { parts: ReadinessParts }) {
  return (
    <>
      {parts.why && <span>{parts.why}</span>}
      <span><span className={css.label}>Owner: </span><span className={cx(parts.owner.tone === 'warn' && css.amber, parts.owner.tone === 'muted' && css.quiet)}>{ownerText(parts.owner)}</span></span>
      {parts.risk && <span><span className={css.label}>Your risk: </span>{parts.risk.text}</span>}
    </>
  );
}

/**
 * Opens the bubble on hover or keyboard focus; closes on leave, blur or Esc.
 * The bubble is fixed and in a portal, so no card or table box can cut it
 * off: below the mark, above it when there is no room, and it follows the
 * mark when the page scrolls (as it does when focus moves to a mark off screen).
 */
function useBubble() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const id = useId();

  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = bubble.current?.getBoundingClientRect();
    if (!a || !b) return;
    let top = a.bottom + GAP;
    if (top + b.height > window.innerHeight - EDGE && a.top - GAP - b.height >= EDGE) top = a.top - GAP - b.height;
    setPos({ top, left: Math.max(EDGE, Math.min(a.left, window.innerWidth - EDGE - b.width)) });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); window.removeEventListener('keydown', onKey); };
  }, [open, place]);

  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  const ref = useCallback((el: HTMLElement | null) => { anchor.current = el; }, []);
  const on = { ref, onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide, 'aria-describedby': open ? id : undefined };
  const render = (children: React.ReactNode) => open && typeof document !== 'undefined' && createPortal(
    <span ref={bubble} id={id} role="tooltip" className={css.bubble} style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}>{children}</span>,
    // Inside the mark's own themed shell, so the bubble gets that theme's colours.
    anchor.current?.closest('.wr-shell') ?? document.body,
  );
  return { on, render };
}

/**
 * The mark's shape, one per group of statuses, so the groups differ without colour and without the word:
 * a filled circle (Failing), a filled triangle (Needs setup, Needs review, Passing with exceptions),
 * a tick (Passing), a ring (Unknown, Not checked, Not signed off). All the same size.
 */
function Shape({ tone }: { tone: 'ok' | 'warn' | 'bad' | 'muted' }) {
  return (
    <svg className={css.dot} data-shape={tone} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      {tone === 'bad' && <circle cx="5" cy="5" r="4.5" fill="currentColor" />}
      {tone === 'warn' && <path d="M5 .6 9.7 9.2H.3Z" fill="currentColor" />}
      {tone === 'ok' && <path d="M1.2 5.4 3.9 8 8.8 2.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />}
      {tone === 'muted' && <circle cx="5" cy="5" r="3.75" fill="none" stroke="currentColor" strokeWidth="1.5" />}
    </svg>
  );
}

/** The mark itself. A link to the agent's review when there is one; otherwise it still takes focus, for its bubble. */
function Mark({ agentId, readiness }: { agentId: string; readiness: Extract<Readiness, { kind: 'ok' }> }) {
  const parts = readinessParts(agentId, readiness);
  const s = COMPLIANCE_STATUS[parts.status.status] ?? COMPLIANCE_STATUS.unknown;
  const bubble = useBubble();
  const inner = (
    <>
      <Shape tone={s.tone} />
      {parts.owner.tone === 'warn' && <span className={css.flag} title="Owner no longer eligible" aria-hidden="true"><Icon name="alert" size={13} /></span>}
      <span className={css.word} aria-hidden="true">{s.word}</span>
    </>
  );
  const shared = { className: cx(css.mark, css[s.tone], !parts.reviewHref && css.plain), 'aria-label': markLabel(parts), 'data-readiness': 'ok', 'data-status': parts.status.status, ...bubble.on };
  return (
    <>
      {parts.reviewHref
        ? <Link prefetch={false} href={parts.reviewHref} {...shared}>{inner}</Link>
        : <span tabIndex={0} role="img" {...shared}>{inner}</span>}
      {bubble.render(<BubbleLines parts={parts} />)}
    </>
  );
}

/** While the reads are out: a faint ring in the mark's place. */
const LOADING = <span className={cx(css.mark, css.muted, css.plain, css.wait)} role="img" aria-label="Loading compliance checks" data-readiness="loading"><Shape tone="muted" /></span>;

/** On a card, after the run status. Nothing when it's off. Takes no room of its own, so the card is laid out as without it. */
export function ReadinessMark({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  if (readiness.kind === 'off') return null;
  return <span className={css.slot}>{readiness.kind === 'ok' ? <Mark agentId={agentId} readiness={readiness} /> : LOADING}</span>;
}

/** The table's header cell, after Score and before Actions. */
export function ReadinessHead({ readiness }: { readiness: Readiness }) {
  return readiness.kind === 'off' ? null : <th scope="col" className={css.cell}>Checks</th>;
}

/** One row's cell: the same mark as on the card. */
export function ReadinessCell({ agentId, readiness }: { agentId: string; readiness: Readiness }) {
  if (readiness.kind === 'off') return null;
  return <td className={css.cell}>{readiness.kind === 'ok' ? <Mark agentId={agentId} readiness={readiness} /> : LOADING}</td>;
}

/** The table's class while the Checks column shows: slightly tighter cells, so nine columns fit where eight did. */
export function readinessTableClass(readiness: Readiness): string {
  return readiness.kind === 'off' ? '' : ` ${css.checks}`;
}

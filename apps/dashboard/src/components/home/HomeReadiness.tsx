'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { COMPLIANCE_STATUS, Icon, type ComplianceStatus } from '@whiteroom/ui';
import { dataRiskHref, readinessParts, type Readiness, type ReadinessParts } from '@/lib/home-readiness';
import css from './home-readiness.module.css';

// Overview's compliance mark (Rev 8 section 4.3, UX spec D5; one compact mark
// by the founder's decision): the agent's Compliance checks status as a shape
// and a word, beside its run status on a card and in the table's Checks
// column. Its popover (hover, keyboard focus, or a first tap on a touch
// screen) says the status, why, the owner and the owner's own risk rating,
// and links to the review and to Data and Risk. It says nothing about how the
// agent is running.

const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' ');
const GAP = 6;
const EDGE = 8;
/** How long the popover waits before closing, so the pointer can cross from the mark to it. */
export const POPOVER_CLOSE_MS = 150;

type Tone = 'ok' | 'warn' | 'bad' | 'muted';
const statusOf = (status: ComplianceStatus) => COMPLIANCE_STATUS[status] ?? COMPLIANCE_STATUS.unknown;

/** The owner as words: "Dana Okafor, no longer eligible". */
const ownerText = (owner: ReadinessParts['owner']) => `${owner.text}${owner.note ?? ''}`;

/** Everything the mark says, once, for a screen reader. */
export function markLabel(parts: ReadinessParts): string {
  return [`Compliance checks: ${statusOf(parts.status.status).word}`, parts.why, `Owner: ${ownerText(parts.owner)}`, parts.risk && `Your risk: ${parts.risk}`]
    .filter(Boolean).map((s) => String(s).replace(/\.$/, '')).join('. ') + '.';
}

/**
 * The mark's shape, one per group of statuses, so the groups differ without colour and without the word:
 * a filled circle (Failing), a filled triangle (Needs setup, Needs review, Passing with exceptions),
 * a tick (Passing), a diamond outline (Unknown, Not checked, Not signed off; not the run status's ring).
 * `wait`: a faint dot while the reads are out. All the same size.
 */
function Shape({ tone }: { tone: Tone | 'wait' }) {
  return (
    <svg className={css.shape} data-shape={tone} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      {tone === 'bad' && <circle cx="5" cy="5" r="4.5" fill="currentColor" />}
      {tone === 'warn' && <path d="M5 .6 9.7 9.2H.3Z" fill="currentColor" />}
      {tone === 'ok' && <path d="M1.2 5.4 3.9 8 8.8 2.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />}
      {tone === 'muted' && <path d="M5 1 9 5 5 9 1 5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
      {tone === 'wait' && <circle cx="5" cy="5" r="3" fill="currentColor" opacity="0.4" />}
    </svg>
  );
}

/** Beside the mark when the owner no longer counts as the agent's contact: an amber "!" in a circle, unlike any status shape. */
const OwnerSign = () => <span className={css.sign} data-owner-sign="" aria-hidden="true"><Icon name="alertCircle" size={12} /></span>;

/** What the popover holds: the status, why, Owner, Your risk, and where to go. */
function PopoverBody({ agentId, parts }: { agentId: string; parts: ReadinessParts }) {
  const s = statusOf(parts.status.status);
  return (
    <>
      <span className={cx(css.popHead, css[s.tone])}><Shape tone={s.tone} />{s.word}</span>
      {parts.why && <span>{parts.why}</span>}
      <span><span className={css.label}>Owner: </span><span className={cx(parts.owner.tone === 'warn' && css.amber, parts.owner.tone === 'muted' && css.quiet)}>{ownerText(parts.owner)}</span></span>
      {parts.risk && <span><span className={css.label}>Your risk: </span>{parts.risk}</span>}
      <span className={css.popLinks}>
        {parts.reviewHref && <Link prefetch={false} href={parts.reviewHref} className="wr-link">Open review →</Link>}
        <Link prefetch={false} href={dataRiskHref(agentId)} className="wr-link">Open in Data and Risk →</Link>
      </span>
    </>
  );
}

/**
 * The mark's popover. Open while the pointer is over the mark or the popover,
 * while either holds keyboard focus, or after a tap pinned it; closed by Esc,
 * a press anywhere else, or focus and pointer both leaving. On a touch screen
 * the first tap opens it instead of following the mark's link. Tab goes from
 * the mark into the popover's links and back out to the mark. It is fixed and
 * in a portal, so no card or table box can cut it off, and it follows the
 * mark when the page scrolls.
 */
function usePopover(toggles: boolean) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const on = useRef({ hover: false, over: false, focus: false, inside: false, pinned: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef('');
  /** Tab has already been through the popover's links: the next Tab leaves the mark. */
  const visited = useRef(false);

  const sync = useCallback(() => {
    const f = on.current;
    const next = f.hover || f.over || f.focus || f.inside || f.pinned;
    if (!next) visited.current = false;
    setOpen(next);
  }, []);
  const now = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = null; sync(); }, [sync]);
  const soon = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; sync(); }, POPOVER_CLOSE_MS); }, [sync]);
  const shut = useCallback(() => { on.current = { hover: false, over: false, focus: false, inside: false, pinned: false }; now(); }, [now]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = pop.current?.getBoundingClientRect();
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Focus goes back to the mark, which stays closed until it is hovered, focused or pressed again.
      if (pop.current?.contains(document.activeElement)) anchor.current?.focus();
      shut();
    };
    const onPress = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (anchor.current?.contains(t) || pop.current?.contains(t))) return;
      shut();
    };
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, [open, place, shut]);

  const links = () => [...(pop.current?.querySelectorAll<HTMLElement>('a[href], button') ?? [])];
  const trigger = {
    ref: useCallback((el: HTMLElement | null) => { anchor.current = el; }, []),
    onMouseEnter: () => { on.current.hover = true; now(); },
    onMouseLeave: () => { on.current.hover = false; soon(); },
    onFocus: () => { on.current.focus = true; now(); },
    onBlur: () => { on.current.focus = false; soon(); },
    onPointerDown: (e: React.PointerEvent) => { lastPointer.current = e.pointerType; },
    onClick: (e: React.MouseEvent) => {
      const touch = lastPointer.current === 'touch' || lastPointer.current === 'pen';
      // A touch screen has no hover: the first tap opens the popover; its links, or a second tap, go on.
      if (touch && !on.current.pinned) { e.preventDefault(); on.current.pinned = true; now(); return; }
      // Without a review to open, pressing the mark opens and closes the popover.
      if (toggles) { on.current.pinned = !on.current.pinned; now(); }
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Tab' || e.shiftKey || !open || visited.current) return;
      const first = links()[0];
      if (!first) return;
      e.preventDefault();
      visited.current = true;
      first.focus();
    },
  };
  const render = (label: string, children: React.ReactNode) => open && typeof document !== 'undefined' && createPortal(
    <div
      ref={pop} role="group" aria-label={label} className={css.popover} data-readiness-popover=""
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
      onMouseEnter={() => { on.current.over = true; now(); }}
      onMouseLeave={() => { on.current.over = false; soon(); }}
      onFocus={() => { on.current.inside = true; now(); }}
      onBlur={() => { on.current.inside = false; soon(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const all = links();
        const edge = e.shiftKey ? all[0] : all.at(-1);
        // Past either end, focus returns to the mark; from there Tab moves on through the page.
        if (document.activeElement === edge) { e.preventDefault(); anchor.current?.focus(); }
      }}
    >
      {children}
    </div>,
    // Inside the mark's own themed shell, so the popover gets that theme's colours.
    anchor.current?.closest('.wr-shell') ?? document.body,
  );
  return { trigger, render };
}

/** How wide the word is, roughly: which card widths have room for it (see the CSS). */
const wordSize = (word: string) => (word.length <= 8 ? css.short : word.length <= 15 ? css.medium : css.long);

/**
 * The mark itself: the shape, the word where there is room, and the owner sign.
 * A link to the agent's review when there is one (a mouse click or Enter goes
 * straight there); otherwise a button that opens its popover.
 */
function Mark({ agentId, readiness }: { agentId: string; readiness: Extract<Readiness, { kind: 'ok' }> }) {
  const parts = readinessParts(agentId, readiness);
  const s = statusOf(parts.status.status);
  const popover = usePopover(!parts.reviewHref);
  const amber = parts.owner.tone === 'warn';
  const inner = (
    <>
      <Shape tone={s.tone} />
      <span className={css.word} aria-hidden="true">{s.word}</span>
      {amber && <OwnerSign />}
    </>
  );
  const shared = { className: cx(css.mark, css[s.tone], wordSize(s.word), amber && css.flagged), 'aria-label': markLabel(parts), 'data-readiness': 'ok', 'data-status': parts.status.status, ...popover.trigger };
  return (
    <>
      {parts.reviewHref
        ? <Link prefetch={false} href={parts.reviewHref} {...shared}>{inner}</Link>
        : <button type="button" {...shared}>{inner}</button>}
      {popover.render(`Compliance checks, ${agentId}`, <PopoverBody agentId={agentId} parts={parts} />)}
    </>
  );
}

/** While the reads are out: a faint dot in the mark's place. */
const LOADING = <span className={cx(css.mark, css.muted)} role="img" aria-label="Loading compliance checks" data-readiness="loading"><Shape tone="wait" /></span>;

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

const KEY: Array<{ tone: Tone; statuses: ComplianceStatus[] }> = [
  { tone: 'bad', statuses: ['failing'] },
  { tone: 'warn', statuses: ['needs_setup', 'needs_review', 'passing_with_exceptions'] },
  { tone: 'ok', statuses: ['passing'] },
  { tone: 'muted', statuses: ['not_signed_off', 'not_checked', 'unknown'] },
];

/** Under the table, only while the Checks column shows its shapes without their words: what each shape stands for. */
export function ChecksKey({ readiness }: { readiness: Readiness }) {
  if (readiness.kind === 'off') return null;
  return (
    <ul className={cx('wr-legend', css.key)} aria-label="Checks column shapes" data-checks-key="">
      {KEY.map((k) => <li key={k.tone}><span className={cx(css.keyShape, css[k.tone])}><Shape tone={k.tone} /></span>{k.statuses.map((st) => COMPLIANCE_STATUS[st].word).join(', ')}</li>)}
    </ul>
  );
}

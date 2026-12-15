/**
 * Shared Performance-page primitives, moved out of page.tsx so the Diagnosis
 * components use the same badge and card. Badge also knows "resolved".
 */
import { useId, useState } from 'react';
import type React from 'react';
import { MODE_LABEL } from '@/lib/vocab';

export const CARD: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 14, padding: 20, marginBottom: 24 };
export const H3: React.CSSProperties = { fontSize: 'var(--fs-card)', lineHeight: 1.45, fontWeight: 600, color: 'var(--tx)', margin: 0 };

/** A status, quiet: a coloured mark, then the word in the text colour. */
export function Badge({ status, label }: { status: string; label?: string }) {
  const mark: Record<string, string> = {
    // Open is neutral: a recommendation still to look at isn't good news.
    open: 'var(--tx2)',
    snoozed: 'var(--warn)',
    dismissed: 'var(--tx3)',
    reported_implemented: 'var(--info)',
    resolved: 'var(--ok)',
    expired: 'var(--tx3)',
    evaluating: 'var(--info)',
    validated: 'var(--ok)',
    collecting: 'var(--info)',
    evaluated: 'var(--ok)',
    inconclusive: 'var(--warn)',
    regressed: 'var(--bad)',
    unavailable: 'var(--tx3)',
    awaiting_metadata: 'var(--info)',
  };
  if (status === 'not_started') return null;
  return (
    <span className="wr-pbadge" style={{ '--mark': mark[status] ?? 'var(--tx3)' } as React.CSSProperties}>
      {label ?? status.replace(/_/g, ' ')}
    </span>
  );
}

export function Btn({ label, onClick, loading, accent }: { label: string; onClick: () => void; loading: boolean; accent?: boolean }) {
  return (
    <button onClick={onClick} disabled={loading} style={{
      fontSize: 'var(--fs-sm)', fontWeight: 600, padding: '4px 10px', borderRadius: 8, cursor: loading ? 'wait' : 'pointer',
      background: accent ? 'var(--brand-dim)' : 'transparent', color: accent ? 'var(--brand)' : 'var(--tx3)',
      border: `1px solid ${accent ? 'var(--brand)' : 'var(--line)'}`, opacity: loading ? 0.5 : 1,
    }}>{label}</button>
  );
}

/**
 * A row that folds a section open (the mockup's disclosure): chevron, label,
 * and a quiet note on the right. Closed by default; the body follows it.
 */
export function Disclosure({ label, note, open, onToggle, controls, first = false, id, heading = false, keepMounted = false, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  /** The id of the body it shows. */
  controls: string;
  /** The card's first row: no rule above it. */
  first?: boolean;
  /** The row's own id, for a link or a focus that lands on it. */
  id?: string;
  /** The row stands for a section: its button sits in an h3, so heading navigation still finds it while closed. */
  heading?: boolean;
  /** The body stays in the page while closed (hidden), so its typing is kept and print can show it. Default false: drawn only while open. */
  keepMounted?: boolean;
  children: React.ReactNode;
}) {
  const button = (
    <button type="button" id={id} className={first ? 'wr-disc wr-disc--first' : 'wr-disc'} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <span className="wr-disc__chev" aria-hidden="true">›</span>
      <span>{label}</span>
      {note && <span className="wr-disc__note">{note}</span>}
    </button>
  );
  return (
    <>
      {heading ? <h3 className="wr-disc__h">{button}</h3> : button}
      <div id={controls} hidden={!open} className="wr-disc__body">{(open || keepMounted) && children}</div>
    </>
  );
}

/** A rule's mode, as Controls shows it: filled "Enforce", hollow-dot "Watch", dashed "Off". */
export function ModeTag({ mode }: { mode: 'off' | 'watch' | 'enforce' }) {
  return <span className={`wr-mtag${mode === 'enforce' ? ' wr-mtag--block' : mode === 'off' ? ' wr-mtag--off' : ''}`}>{MODE_LABEL[mode]}</span>;
}

/**
 * A closed row in a section's card (the collapsed view): a `.wr-pcard` holding one Disclosure,
 * closed unless `startOpen` (tests and the dev preview). Its body is drawn only while open, unless
 * `keepMounted`. Pass `open` and `onToggle` to hold its state outside (a form that opens it on an error).
 */
export function CardRow({ label, note, startOpen = false, className, heading = false, id, cardId, open, onToggle, keepMounted = false, bodyId, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  startOpen?: boolean;
  /** Added to `wr-pcard`, for the row's own styles. */
  className?: string;
  /** The row stands for a section: its button sits in an h3. */
  heading?: boolean;
  /** The row's own id (on its button). */
  id?: string;
  /** The card's id, for a link or a scroll that lands on it. */
  cardId?: string;
  /** Held outside: open now. With `onToggle`. */
  open?: boolean;
  onToggle?: () => void;
  /** The body stays in the page while closed (hidden). */
  keepMounted?: boolean;
  /** The body's id; generated when left out. */
  bodyId?: string;
  children: React.ReactNode;
}) {
  const [own, setOwn] = useState(startOpen);
  const auto = useId();
  const isOpen = open ?? own;
  return (
    <div id={cardId} className={`wr-pcard${className ? ` ${className}` : ''}`}>
      <Disclosure first heading={heading} id={id} label={label} note={note} open={isOpen} onToggle={onToggle ?? (() => setOwn((v) => !v))} controls={bodyId ?? auto} keepMounted={keepMounted}>{children}</Disclosure>
    </div>
  );
}

/**
 * One section of the collapsed view as one card: its title (with an optional quiet line
 * and links on the right), then closed rows. A row that is its own `.wr-pcard` sits flush inside it.
 */
export function PerfCard({ id, title, aside, className, children }: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`wr-pgroup${className ? ` ${className}` : ''}`}>
      <div className="wr-pgroup__hd">
        <h2 id={id} className="wr-section-head__title">{title}</h2>
        {aside && <span className="wr-cap wr-pgroup__aside">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

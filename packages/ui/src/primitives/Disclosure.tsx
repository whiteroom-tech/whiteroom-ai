'use client';

// The collapsed view's closed rows (the dashboard standard): Disclosure is one row that
// folds a body open; CardRow is a closed row in its own card. Styles are the global
// wr-disc* and wr-pcard classes in the dashboard's globals.css.
import { useId, useState } from 'react';
import type React from 'react';

/** A closed row's note that needs a look: amber (`warn`) or red (`bad`), as the agent page's rows say it. */
export type RowTone = 'warn' | 'bad';

/**
 * A row that folds a section open (the mockup's disclosure): chevron, label,
 * and a quiet note on the right. Closed by default; the body follows it.
 */
export function Disclosure({ label, note, tone, open, onToggle, controls, first = false, id, heading = false, level = 3, keepMounted = false, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  /** The note needs a look: said in amber or red, bolder. */
  tone?: RowTone;
  open: boolean;
  onToggle: () => void;
  /** The id of the body it shows. */
  controls: string;
  /** The card's first row: no rule above it. */
  first?: boolean;
  /** The row's own id, for a link or a focus that lands on it. */
  id?: string;
  /** The row stands for a section: its button sits in a heading (h3, or h2 with `level`), so heading navigation still finds it while closed. */
  heading?: boolean;
  /** With `heading`: the heading's level. Default 3 (a row inside a section); 2 for a row that is a page's section itself; 4 for a row under a section's own h3. */
  level?: 2 | 3 | 4;
  /** The body stays in the page while closed (hidden), so its typing is kept and print can show it. Default false: drawn only while open. */
  keepMounted?: boolean;
  children: React.ReactNode;
}) {
  const button = (
    <button type="button" id={id} className={first ? 'wr-disc wr-disc--first' : 'wr-disc'} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <span className="wr-disc__chev" aria-hidden="true">›</span>
      <span>{label}</span>
      {note && <span className="wr-disc__note" data-tone={tone}>{note}</span>}
    </button>
  );
  return (
    <>
      {heading ? (level === 2 ? <h2 className="wr-disc__h">{button}</h2> : level === 4 ? <h4 className="wr-disc__h">{button}</h4> : <h3 className="wr-disc__h">{button}</h3>) : button}
      <div id={controls} hidden={!open} className="wr-disc__body">{(open || keepMounted) && children}</div>
    </>
  );
}

/**
 * A closed row in a section's card (the collapsed view): a `.wr-pcard` holding one Disclosure,
 * closed unless `startOpen` (tests and the dev preview). Its body is drawn only while open, unless
 * `keepMounted`. Pass `open` and `onToggle` to hold its state outside (a form that opens it on an error).
 */
export function CardRow({ label, note, tone, startOpen = false, className, heading = false, level = 3, id, cardId, open, onToggle, keepMounted = false, bodyId, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  /** The note needs a look: said in amber or red, bolder. */
  tone?: RowTone;
  startOpen?: boolean;
  /** Added to `wr-pcard`, for the row's own styles. */
  className?: string;
  /** The row stands for a section: its button sits in a heading (h3, or h2 with `level`). */
  heading?: boolean;
  /** With `heading`: h3 by default, or h2 for a row that is a page's section itself. */
  level?: 2 | 3;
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
      <Disclosure first heading={heading} level={level} id={id} label={label} note={note} tone={tone} open={isOpen} onToggle={onToggle ?? (() => setOwn((v) => !v))} controls={bodyId ?? auto} keepMounted={keepMounted}>{children}</Disclosure>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';

/** Whether `text` runs past `maxLines` lines (or as many characters as that many full lines), so FoldedText folds it. */
export function isFolded(text: string, maxLines = 20): boolean {
  return text.split('\n').length > maxLines || text.length > maxLines * 100;
}

/** The part a folded text shows: its first `maxLines` lines, cut at the same character budget. */
function foldedPart(text: string, maxLines: number): string {
  return text.split('\n').slice(0, maxLines).join('\n').slice(0, maxLines * 100);
}

/**
 * Text shown exactly as given, in monospace: escaped by React (never HTML),
 * long values wrap. Past `maxLines` lines it folds behind "Show all";
 * `onShowAll` runs once when the reader opens it, so a caller can wait for
 * that before offering an action on what the text says.
 */
export function FoldedText({ text, maxLines = 20, label, onShowAll }: {
  text: string;
  maxLines?: number;
  /** What the text is, for "Show all" (e.g. "approve_payment arguments"). */
  label?: string;
  onShowAll?: () => void;
}) {
  const folds = isFolded(text, maxLines);
  const [open, setOpen] = useState(false);
  const cut = folds && !open;
  const pre = useRef<HTMLPreElement>(null);
  // "Show all" goes away once used: focus moves to the text it opened, not off the page.
  useEffect(() => { if (open) pre.current?.focus(); }, [open]);
  return (
    <div className="wr-folded">
      <pre ref={pre} tabIndex={folds ? -1 : undefined} className="wr-folded__text">{cut ? `${foldedPart(text, maxLines)}\n…` : text}</pre>
      {cut && (
        <button type="button" className="wr-btn wr-btn--secondary wr-btn--h28" aria-label={label ? `Show all of ${label}` : undefined}
          onClick={() => { setOpen(true); onShowAll?.(); }}>
          Show all
        </button>
      )}
    </div>
  );
}

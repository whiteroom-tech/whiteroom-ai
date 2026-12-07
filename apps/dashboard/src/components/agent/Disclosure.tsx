'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@whiteroom/ui';
import css from './agent-page.module.css';

/**
 * A section one click away: a heading that is a real button (aria-expanded)
 * and says the section's value now, so a closed row still reads. The body
 * stays mounted while closed, so its reads and any typing in it are kept;
 * nothing about open or closed is stored between visits.
 */
export function Disclosure({ id, title, summary, tone, open, onToggle, flush = false, children }: {
  id: string;
  title: string;
  /** The current value, beside the title. */
  summary: React.ReactNode;
  tone?: 'warn';
  open: boolean;
  onToggle: () => void;
  /** The body draws its own padding (rows edge to edge). */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`wr-panel ${css.dz}`} data-tone={tone}>
      <h2 className={css.dzH}>
        <button type="button" id={`${id}-button`} className={css.dzb} aria-expanded={open} aria-controls={`${id}-panel`} onClick={onToggle}>
          <span className={css.chev} aria-hidden="true">›</span>
          <span className={css.dzt}>{title}</span>
          <span className={css.sum}>{summary}</span>
        </button>
      </h2>
      <div id={`${id}-panel`} className={flush ? css.dzFlush : css.dzBody} hidden={!open}>{children}</div>
    </section>
  );
}

/** "Table view" / "Chart view" for a chart drawn outside a ChartCard: the same words and button as the card's own. */
export function TableToggle({ on, onToggle, ref }: { on: boolean; onToggle: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  return <Button ref={ref} size={28} variant="ghost" className={css.tv} aria-pressed={on} onClick={onToggle}>{on ? 'Chart view' : 'Table view'}</Button>;
}

/**
 * Table view for one chart: whether it is on, and its button. The button can
 * sit in a different place in each view, so after a press the keyboard is put
 * back on it: focus never falls to the page.
 */
export function useTableView(): [boolean, React.ReactNode] {
  const [on, setOn] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    button.current?.focus();
  }, [on]);
  return [on, <TableToggle key="table-view" ref={button} on={on} onToggle={() => { pressed.current = true; setOn((v) => !v); }} />];
}

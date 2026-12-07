'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@whiteroom/ui';
import css from './agent-page.module.css';

/**
 * A row one click away: a heading that is a real button (aria-expanded) and
 * says the row's value now, so a closed row still reads. A row that needs
 * attention says its value in amber, or in red when its content is red. The
 * body stays mounted while closed, so its reads and any typing in it are
 * kept (`keepMounted` false drops it instead); nothing about open or closed
 * is stored between visits.
 */
export function Disclosure({ id, title, summary, tone, open, onToggle, flush = false, actions, keepMounted = true, buttonTitle, children }: {
  id: string;
  title: string;
  /** The current value, beside the title. */
  summary: React.ReactNode;
  tone?: 'warn' | 'bad';
  open: boolean;
  onToggle: () => void;
  /** The body draws its own padding (rows edge to edge). */
  flush?: boolean;
  /** Controls that show while the row is closed. They sit beside the heading's button, never inside it. */
  actions?: React.ReactNode;
  /** False: the body is drawn only while open, for a row that must hold nothing while closed. Default true. */
  keepMounted?: boolean;
  /** A tooltip on the heading's button. */
  buttonTitle?: string;
  children: React.ReactNode;
}) {
  const heading = (
    <h2 className={css.dzH}>
      <button type="button" id={`${id}-button`} className={css.dzb} aria-expanded={open} aria-controls={`${id}-panel`} title={buttonTitle} onClick={onToggle}>
        <span className={css.chev} aria-hidden="true">›</span>
        <span className={css.dzt}>{title}</span>
        <span className={css.sum}>{summary}</span>
      </button>
    </h2>
  );
  return (
    <section className={`wr-panel ${css.dz}`} data-tone={tone}>
      {/* A row that takes actions always has the slot, filled or not: the heading's button is never remounted, so the keyboard stays on it. */}
      {actions !== undefined ? <div className={css.dzHead}>{heading}<div className={css.dzActions}>{actions}</div></div> : heading}
      <div id={`${id}-panel`} className={flush ? css.dzFlush : css.dzBody} hidden={!open}>{(open || keepMounted) && children}</div>
    </section>
  );
}

const TABLE_ICON = <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6.5h12M2 9.8h12M6.5 6.5V13" /></svg>;
const CHART_ICON = <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M3.5 13V8M8 13V3.5M12.5 13V6" /></svg>;

/**
 * Table view for one chart: whether it is on, and its button. With `icon`
 * (what the chart shows, e.g. "Input saved") the button is an icon with that
 * in its name and a tooltip, so a tile carries no extra words; otherwise it
 * says "Table view" / "Chart view". The button can sit in a different place
 * in each view, so after a press the keyboard is put back on it: focus never
 * falls to the page.
 */
export function useTableView(icon?: string): [boolean, React.ReactNode] {
  const [on, setOn] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    button.current?.focus();
  }, [on]);
  const press = () => { pressed.current = true; setOn((v) => !v); };
  const words = on ? 'Chart view' : 'Table view';
  return [on, icon
    ? <button key="table-view" ref={button} type="button" className={css.tvi} aria-pressed={on} aria-label={`${words}: ${icon}`} title={words} onClick={press}>{on ? CHART_ICON : TABLE_ICON}</button>
    : <Button key="table-view" ref={button} size={28} variant="ghost" className={css.tv} aria-pressed={on} onClick={press}>{words}</Button>];
}

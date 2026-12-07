'use client';

import { useEffect, useRef, useState } from 'react';
import { pageRange, pageSpan } from './paging';
import css from './Pager.module.css';

/**
 * Brings the element's top into view if it is outside what its scrolling box shows. Only that box
 * is moved (scrollIntoView would also shift every clipped ancestor, the app's frame included).
 */
export function showTop(el: HTMLElement): void {
  const top = el.getBoundingClientRect().top;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) {
      const box = p.getBoundingClientRect();
      if (top < box.top || top > Math.min(box.bottom, window.innerHeight)) p.scrollTop += top - box.top;
      return;
    }
  }
  if (top < 0 || top > window.innerHeight) window.scrollBy(0, top);
}

/**
 * Previous / Next for a long list, with "13–24 of 47" between them, and First / Last once there
 * are more than two pages. Nothing is rendered while the list fits on one page. `page` counts
 * from 0 and is shown held inside the pages there are, so a list that shrinks never shows an
 * empty page.
 *
 * A button with nowhere to go is aria-disabled, not disabled: it stays in the tab order and keeps
 * focus, so pressing Next onto the last page doesn't drop focus to the top of the document. Each
 * button is named with what it brings ("Next 4 agents"). After a press the new range is announced
 * (polite), and the top of the list is scrolled into view only if it is off-screen. `anchorId`:
 * the element that marks the list's top (its heading, say); without it, the table the pager sits
 * in, or its parent. `jump`: one more way to a page, said in words under the buttons.
 */
export function Pager({ page, total, per, onPage, label, one, anchorId, jump }: {
  page: number;
  /** Rows in the whole list, after any filter. */
  total: number;
  /** Rows a page shows. */
  per: number;
  onPage: (page: number) => void;
  /** What is paged, many and one: "Agents" and "agent". */
  label: string;
  one: string;
  anchorId?: string;
  jump?: { text: string; page: number } | null;
}) {
  const span = pageSpan(total, page, per);
  const nav = useRef<HTMLElement>(null);
  // The range said aloud, set by a press only: a list that refreshes on its own stays quiet.
  const [said, setSaid] = useState<{ n: number; text: string }>({ n: 0, text: '' });
  useEffect(() => {
    if (!said.n) return;
    const el = (anchorId && document.getElementById(anchorId)) || nav.current?.closest<HTMLElement>('[role="table"],[role="grid"]') || nav.current?.parentElement;
    if (el) showTop(el);
  }, [said.n, anchorId]);

  if (span.pages <= 1) return null;
  const go = (to: number) => {
    if (to < 0 || to >= span.pages || to === span.page) return;
    setSaid((s) => ({ n: s.n + 1, text: `Showing ${pageRange(pageSpan(total, to, per))}` }));
    onPage(to);
  };
  const many = label.toLowerCase();
  const count = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
  const first = span.page === 0;
  const last = span.page >= span.pages - 1;
  const lastSpan = pageSpan(total, span.pages - 1, per);
  const ends = span.pages > 2;
  const button = (name: string, off: boolean, to: number, children: React.ReactNode, key: string) => (
    <button type="button" data-pager-button={key} className={`wr-btn wr-btn--secondary wr-btn--h32 ${css.btn}`} aria-label={name} aria-disabled={off || undefined} onClick={() => go(to)}>{children}</button>
  );
  // The widest this list's range gets, in digits: its last page.
  const widest = `${pageRange({ from: lastSpan.total, to: lastSpan.total, total: lastSpan.total }).length}ch`;
  return (
    <nav ref={nav} aria-label={`${label} pages`} data-pager className={css.pager} style={{ ['--pager-range' as string]: widest }}>
      {ends && button(`First ${count(Math.min(per, span.total))}`, first, 0, <span aria-hidden="true">«</span>, 'first')}
      {button(first ? `Previous ${many}` : `Previous ${count(per)}`, first, span.page - 1, <><span aria-hidden="true">‹</span> Previous</>, 'previous')}
      <span data-pager-range className={css.range}>{pageRange(span)}</span>
      {button(last ? `Next ${many}` : `Next ${count(Math.min(per, span.total - span.to))}`, last, span.page + 1, <>Next <span aria-hidden="true">›</span></>, 'next')}
      {ends && button(`Last ${count(lastSpan.to - lastSpan.from + 1)}`, last, span.pages - 1, <span aria-hidden="true">»</span>, 'last')}
      {jump && jump.page !== span.page && <span className={css.jump}><button type="button" data-pager-jump className={css.link} onClick={() => go(jump.page)}>{jump.text}</button></span>}
      {/* Said only while it is the range shown: after a filter or sort moves the list, the next press is announced afresh. */}
      <span role="status" aria-live="polite" className="wr-sr-only">{said.text === `Showing ${pageRange(span)}` ? said.text : ''}</span>
    </nav>
  );
}

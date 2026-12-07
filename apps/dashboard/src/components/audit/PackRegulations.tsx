'use client';

// "Regulations in this pack" on Compliance checks: each source the pack
// cites, in full, where it applies, and the rows that cite it (one click
// away). And SourceCite: a "Relates to" citation in an agent's review whose
// full name and place show on hover or keyboard focus. Only the engine's
// pack_status reply: no claim about which agents a regulation applies to.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { questionTileId } from '@/lib/packs';
import { citedBy, NOT_CITED, packRegulations, WHERE_NOT_STATED } from '@/lib/pack-regulations';
import type { PackCheckResult, PackSource } from '@/lib/whiteroom/types';
import css from './pack-regulations.module.css';

/** The quiet line under the list. */
export const REGULATIONS_NOTE = 'Every row applies to every agent. Which regulations apply to which agents isn’t set yet.';

export function PackRegulations({ sources, checks, questions }: {
  sources: Record<string, PackSource>;
  checks: Pick<PackCheckResult, 'id' | 'label' | 'question' | 'refs'>[];
  /** The questions that have a tile on the page: a row under one links to it. */
  questions: string[];
}) {
  const list = packRegulations(sources, checks);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const base = useId();
  if (list.length === 0) return null;
  const toggle = (key: string) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  return (
    <section aria-labelledby={`${base}-h`} className={`wr-panel ${css.panel}`} data-pack-regulations>
      <h2 id={`${base}-h`} className={css.title}>Regulations in this pack</h2>
      <ul className={css.list}>
        {list.map((r, i) => {
          const id = `${base}-${i}`;
          const shown = open.has(r.key);
          return (
            <li key={r.key} className={css.row} data-regulation={r.key}>
              <span className={css.what}>
                <strong className={r.listed ? css.name : `${css.name} ${css.key}`}>{r.name}</strong>
                <span className={css.where}>{r.where ?? WHERE_NOT_STATED}</span>
              </span>
              {r.checks.length === 0 ? <span className={css.none}>{NOT_CITED}</span> : (
                <button type="button" className={css.toggle} aria-expanded={shown} aria-controls={id} onClick={() => toggle(r.key)}>
                  <span className={css.chev} aria-hidden="true">›</span>{citedBy(r.checks.length)}
                </button>
              )}
              {r.checks.length > 0 && (
                <ul id={id} className={css.checks} hidden={!shown}>
                  {/* Only while open: closed, the row labels aren't on the page. */}
                  {shown && r.checks.map((c) => (
                    <li key={c.id}>
                      {c.question !== null && questions.includes(c.question) ? <a href={`#${questionTileId(c.question)}`} className="wr-link">{c.label}</a> : c.label}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <p className={css.note}>{REGULATIONS_NOTE}</p>
    </section>
  );
}

const GAP = 6;
const EDGE = 8;
const MAX_W = 320;

/**
 * One citation's text, with its source's full name and where it applies on
 * hover or keyboard focus (the bubble Hint uses, in a portal so no panel
 * clips it). No detail (a key the pack doesn't list): plain text.
 */
export function SourceCite({ detail, children }: { detail: string | null; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const id = useId();
  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = bubble.current?.getBoundingClientRect();
    if (!a || !b) return;
    let top = a.bottom + GAP;
    if (top + b.height > window.innerHeight - EDGE && a.top - GAP - b.height >= EDGE) top = a.top - GAP - b.height;
    const left = Math.max(EDGE, Math.min(a.left, window.innerWidth - EDGE - b.width));
    setPos({ top, left });
  }, []);
  useLayoutEffect(() => { if (open) place(); else setPos(null); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    // Follows its citation on scroll and resize: focusing one off screen scrolls it in, which mustn't close it.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, place]);
  if (!detail) return <>{children}</>;
  return (
    <>
      <span ref={anchor} tabIndex={0} className={css.cite} data-source-cite aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
        {children}
      </span>
      {open && typeof document !== 'undefined' && createPortal(
        <span ref={bubble} id={id} role="tooltip" className="wr-hint__bubble"
          style={{ maxWidth: MAX_W, top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}>
          {detail}
        </span>,
        anchor.current?.closest('.wr-shell') ?? document.body,
      )}
    </>
  );
}

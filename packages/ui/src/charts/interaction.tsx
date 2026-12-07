'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { chartColor, partPaint, type ChartToken, type MarkKind } from './tokens';
import { colX, stepIndex, valY } from './scale';

const GAP = 8;
const EDGE = 8;
const MAX_W = 280;

/** One line of a hover bubble: a key in the mark's style, the value, then the series name. */
export type TipRow = { name: string; value: string; token?: ChartToken; kind?: MarkKind };

/** Where the hover bubble sits by default: above its point (the usual), or below it, e.g. when a chart's big figure sits above the bars. */
export type TipPlacement = 'above' | 'below';

/** What the bubble and the screen reader get for a point: its label ("Fri, Dec 4") and every value there. */
export type TipContent = { label: string; rows: TipRow[]; note?: string };

/** The plain-text reading of a point, for aria-live and aria-label. */
export function tipText(t: TipContent): string {
  const rows = t.rows.map((r) => (r.value ? `${r.name} ${r.value}` : r.name)).join(', ');
  return [t.label, rows, t.note].filter(Boolean).join('. ');
}

/** A short stroke (lines), a small square (bars and parts), an empty square (outline) or a dot, in the series colour. */
export function MarkKey({ token, kind = 'solid', size = 12 }: { token: ChartToken; kind?: MarkKind; size?: number }) {
  const c = chartColor(token);
  if (kind === 'dot') return <span aria-hidden="true" className="wr-chart-key" style={{ width: 8, height: 8, borderRadius: 99, background: c }} />;
  if (kind === 'block') return <span aria-hidden="true" className="wr-chart-key" style={{ width: size * 0.75, height: size * 0.75, borderRadius: 2, background: c }} />;
  if (kind === 'dashedBlock') return <span aria-hidden="true" className="wr-chart-key" style={{ width: size, height: size * 0.75, borderRadius: 2, ...partPaint(token, 'dashed') }} />;
  if (kind === 'outline') return <span aria-hidden="true" className="wr-chart-key" style={{ width: size, height: size * 0.75, borderRadius: 2, boxShadow: `inset 0 0 0 2px ${c}` }} />;
  return <span aria-hidden="true" className="wr-chart-key" style={{ width: size + 4, height: 0, borderTop: `2px ${kind === 'dashed' ? 'dashed' : 'solid'} ${c}` }} />;
}

/**
 * The hover bubble: the same look and portal as `Hint` (.wr-hint__bubble on
 * the nearest .wr-shell, position: fixed), above its anchor, flipping below
 * when there's no room and shifting away from the viewport edges. With
 * `placement="below"` it prefers below and flips above. Names and labels
 * render as text nodes, never HTML.
 */
export function ChartTip({ anchor, content, id, placement = 'above' }: { anchor: HTMLElement | null; content: TipContent | null; id: string; placement?: TipPlacement }) {
  const bubble = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchor?.getBoundingClientRect();
    const b = bubble.current?.getBoundingClientRect();
    if (!a || !b || !content) { setPos(null); return; }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const above = a.top - GAP - b.height;
    const below = a.bottom + GAP;
    let top: number;
    if (placement === 'below') top = below + b.height <= vh - EDGE || above < EDGE ? below : above;
    else top = above < EDGE && below + b.height <= vh - EDGE ? below : above;
    let left = a.left + a.width / 2 - b.width / 2;
    left = Math.max(EDGE, Math.min(left, vw - EDGE - b.width));
    setPos({ top, left });
  }, [anchor, content, placement]);

  if (!content || !anchor || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={bubble}
      id={id}
      role="tooltip"
      className="wr-hint__bubble wr-chart-tip"
      style={{ maxWidth: MAX_W, top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
    >
      <div className="wr-chart-tip__label">{content.label}</div>
      {content.rows.map((r, i) => (
        <div key={i} className="wr-chart-tip__row">
          {r.token && <MarkKey token={r.token} kind={r.kind} />}
          {r.value && <strong>{r.value}</strong>}
          <span>{r.name}</span>
        </div>
      ))}
      {content.note && <div className="wr-chart-tip__note">{content.note}</div>}
    </div>,
    anchor.closest('.wr-shell') ?? document.body,
  );
}

/**
 * Hover, touch and keyboard for a chart of `n` points (README › Charts,
 * "Interaction"). The chart is one tab stop; arrows move between points,
 * Home and End jump to the ends, Enter or Space selects (with `onSelect`),
 * Esc closes the bubble. Pointer: entering a point opens its bubble, a tap
 * selects it. The point under focus gets `focused` for its 2px brand ring,
 * and its reading goes to an aria-live region.
 */
export function useChartPoints({ n, tip, onSelect, onActive, tipPlacement }: {
  n: number;
  tip: (i: number) => TipContent;
  onSelect?: (i: number) => void;
  /** Told the point under the pointer or the arrow keys as it changes, and -1 when the bubble closes (leave, blur, Esc). */
  onActive?: (i: number) => void;
  /** Where the bubble prefers to sit; default above. */
  tipPlacement?: TipPlacement;
}) {
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const [kbd, setKbd] = useState(false);
  const cols = useRef<(HTMLElement | null)[]>([]);
  const tipId = useId();
  const activeCb = useRef(onActive);
  useEffect(() => { activeCb.current = onActive; });
  const closed = () => activeCb.current?.(-1);

  // A shorter series (new data) never leaves the index pointing past the end.
  const at = active >= n ? -1 : active;

  // While open, a scroll or resize moves the bubble with its point (a
  // keyboard step can scroll a long series sideways); Esc anywhere closes it.
  const [, reposition] = useState(0);
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => reposition((t) => t + 1)); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setKbd(false); activeCb.current?.(-1); } };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const show = useCallback((i: number, viaKeyboard: boolean) => {
    setActive(i);
    setOpen(true);
    setKbd(viaKeyboard);
    activeCb.current?.(i);
    if (viaKeyboard) cols.current[i]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, []);

  const frameProps = {
    tabIndex: n > 0 ? 0 : -1,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); setKbd(false); closed(); return; }
      if ((e.key === 'Enter' || e.key === ' ') && onSelect && open && at >= 0) {
        e.preventDefault();
        onSelect(at);
        return;
      }
      const next = stepIndex(e.key, at, n);
      if (next == null) return;
      e.preventDefault();
      show(next, true);
    },
    onBlur: (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setOpen(false); setKbd(false); closed(); }
    },
    onPointerLeave: () => { if (!kbd) { setOpen(false); setActive(-1); closed(); } },
    'aria-describedby': open && at >= 0 ? tipId : undefined,
  };

  /** Props for point `i`'s hit area (a column, a bar, a part). */
  const pointProps = (i: number) => ({
    ref: (el: HTMLElement | null) => { cols.current[i] = el; },
    onPointerEnter: () => show(i, false),
    onClick: () => { show(i, false); onSelect?.(i); },
  });

  const content = open && at >= 0 ? tip(at) : null;
  return {
    active: at,
    focused: kbd && at >= 0 ? at : -1,
    frameProps,
    pointProps,
    tipNode: <ChartTip anchor={at >= 0 ? cols.current[at] ?? null : null} content={content} id={tipId} placement={tipPlacement} />,
    // Announced only for keyboard moves; a hover isn't read out.
    live: kbd && at >= 0 ? tipText(tip(at)) : '',
  };
}

/**
 * The 2px brand ring on the keyboard-focused point of a line chart: on the
 * point, or along the guide line when the point is a gap.
 */
export function FocusRing({ i, n, value, max }: { i: number; n: number; value: number | null; max: number }) {
  if (i < 0) return null;
  const left = `${colX(i, n)}%`;
  if (value == null) return <span aria-hidden="true" className="wr-chart__colring" style={{ left }} />;
  return <span aria-hidden="true" className="wr-chart__ring" style={{ left, top: `${valY(value, max)}%` }} />;
}

/** Visually hidden text (for aria-live readings). */
export function SrOnly({ children, live }: { children: React.ReactNode; live?: boolean }) {
  return <span className="wr-sr-only" aria-live={live ? 'polite' : undefined}>{children}</span>;
}

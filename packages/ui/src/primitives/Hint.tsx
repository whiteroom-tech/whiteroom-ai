'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';

const GAP = 8;
// In rem, so the bubble grows with the text size (A+, A++) instead of taking more
// lines: 17.5rem is 280px at the default size. A bubble of listed lines (a
// review's "Relates to" sources) gets more room, so each source stays on a line
// or two. Never wider than the window.
const MAX_W = 'min(17.5rem, calc(100vw - 16px))';
const MAX_W_LINES = 'min(26rem, calc(100vw - 16px))';
const EDGE = 8;
/** A scroll this soon after keyboard focus is the browser bringing the anchor into view: the bubble follows it instead of closing. */
export const FOCUS_SCROLL_MS = 100;

/** The one open bubble's close: opening another closes it, so only one shows at a time. */
let closeOpen: (() => void) | null = null;

/**
 * The ⓘ next to a label (README › Labels and hover help). Opens on hover or
 * keyboard focus, closes on leave, blur or Esc. Focus a click brings counts
 * as hover only, so leaving closes it. The bubble renders in a portal
 * on document.body with position: fixed, so no panel's overflow can clip it;
 * it opens below, flips above when there's no room, and shifts away from the
 * viewport edges. A scroll or resize closes it, except the scroll keyboard
 * focus itself causes. Only one bubble is open at a time.
 *
 * With `children`, the anchor is that content (text that carries more on
 * hover or focus) instead of the icon: `label` is its accessible name,
 * `className` its style, and `lines` (when given) are the bubble's lines in
 * place of `text`. The bubble starts at the anchor's left edge.
 */
export function Hint({ text, size = 13, children, label, className, lines }: {
  text: string;
  size?: number;
  children?: React.ReactNode;
  label?: string;
  className?: string;
  lines?: string[];
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || focused;
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const icon = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const focusAt = useRef(-Infinity);
  /** A press on the anchor: the focus it brings is the pointer's, not the keyboard's, so leaving still closes the bubble. */
  const pressed = useRef(false);
  const id = useId();
  const anchored = children !== undefined;

  const place = useCallback(() => {
    const a = icon.current?.getBoundingClientRect();
    const b = bubble.current?.getBoundingClientRect();
    if (!a || !b) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = a.bottom + GAP;
    if (top + b.height > vh - EDGE && a.top - GAP - b.height >= EDGE) top = a.top - GAP - b.height;
    let left = anchored ? a.left : a.left + a.width / 2 - 16;
    left = Math.min(left, vw - EDGE - b.width);
    left = Math.max(left, EDGE);
    setPos({ top, left });
  }, [anchored]);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = () => { setHovered(false); setFocused(false); };
    if (closeOpen && closeOpen !== close) closeOpen();
    closeOpen = close;
    const onScroll = () => { if (performance.now() - focusAt.current < FOCUS_SCROLL_MS) place(); else close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      if (closeOpen === close) closeOpen = null;
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, place]);

  return (
    <>
      <span
        ref={icon}
        tabIndex={0}
        role="button"
        aria-label={label ?? `What is this? ${text}`}
        aria-describedby={open ? id : undefined}
        className={className ?? 'wr-hint'}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onPointerDown={() => { pressed.current = true; }}
        onMouseDown={() => { pressed.current = true; }}
        onFocus={() => {
          const byPointer = pressed.current;
          pressed.current = false;
          if (byPointer) return;
          focusAt.current = performance.now();
          setFocused(true);
        }}
        onBlur={() => { pressed.current = false; setFocused(false); }}
      >
        {anchored ? children : <Icon name="info" size={size} />}
      </span>
      {open && typeof document !== 'undefined' && createPortal(
        <span
          ref={bubble}
          id={id}
          role="tooltip"
          className="wr-hint__bubble"
          style={{ maxWidth: lines ? MAX_W_LINES : MAX_W, top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
        >
          {lines ? lines.map((l, i) => <span key={i} style={{ display: 'block' }}>{l}</span>) : text}
        </span>,
        // Inside the icon's own themed shell, so the bubble gets that theme's
        // tokens; document.body otherwise.
        icon.current?.closest('.wr-shell') ?? document.body,
      )}
    </>
  );
}

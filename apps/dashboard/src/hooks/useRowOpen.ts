'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** What needs a row's attention: one cause, or several side by side. A falsy cause is calm; a count of failures is one cause. */
export type Attention = AttentionCause | readonly AttentionCause[];
type AttentionCause = boolean | number | string | null | undefined;

/** Each cause that isn't calm, by its place: "0:2" is the first cause at 2 (its second failure). */
export function attentionTokens(a: Attention): string[] {
  const causes = Array.isArray(a) ? a : [a as AttentionCause];
  return causes.flatMap((c, i) => (c ? [`${i}:${String(c)}`] : []));
}

/**
 * A closed row of the collapsed view and when it opens. The one open rule for every page's rows: attention only ever
 * opens a row, never shuts it, so acting inside a row (Try again, Remove one, Enforce) never closes it under the pointer.
 * - on arrival or a later jump, when the address's #id names it (`anchors`: its own id and
 *   any id inside it or on a wrapper), including a click on a link to the #id it already has;
 * - when something new needs attention: a cause turns on (a failure's note: actions clear it before a retry, so a
 *   second failure turns it on again) or a count goes up, even after the person closed it. While nothing new comes, a row they closed stays
 *   closed, and a cause clearing never opens it.
 * Never remembered between visits. The third value sets it outright, for a row its own action opens or closes (Add department, a link made).
 */
export function useRowOpen(anchors: string[], attention: Attention = false): [boolean, () => void, (open: boolean) => void] {
  const causes = attentionTokens(attention).join('|');
  // Already needing attention on the first render: open from the first paint (the server's markup too), not after it.
  const [open, setOpen] = useState(causes !== '');
  const seen = useRef<string[]>(causes ? causes.split('|') : []);
  const key = anchors.join(' ');

  useEffect(() => {
    const ids = key.split(' ').filter(Boolean);
    if (ids.length === 0) return;
    const named = (hash: string) => { try { return ids.includes(decodeURIComponent(hash.slice(1))); } catch { return false; } };
    const fromHash = () => { if (named(window.location.hash)) setOpen(true); };
    // A link to the #id the address already has fires no hashchange.
    const onClick = (e: MouseEvent) => {
      // Opened in another tab or window: this page doesn't move.
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href*="#"]') as HTMLAnchorElement | null;
      if (a && (!a.target || a.target === '_self') && a.pathname === window.location.pathname && named(a.hash)) setOpen(true);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('hashchange', fromHash);
      document.removeEventListener('click', onClick);
    };
  }, [key]);

  // Runs only when it changes, so a row closed by hand stays closed until something new needs it.
  useEffect(() => {
    const now = causes ? causes.split('|') : [];
    if (now.some((t) => !seen.current.includes(t))) setOpen(true);
    seen.current = now;
  }, [causes]);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  return [open, toggle, setOpen];
}

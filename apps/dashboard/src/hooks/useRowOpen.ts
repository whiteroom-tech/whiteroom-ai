'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A closed row of the collapsed view (Settings, Fleet key) and when it opens:
 * - on arrival or a later jump, when the address's #id names it (`anchors`: its own id and
 *   any id inside it or on a wrapper), including a click on a link to the #id it already has;
 * - while it needs attention (`attention`), until the person closes it themselves.
 * Never remembered between visits.
 */
export function useRowOpen(anchors: string[], attention = false): [boolean, () => void] {
  const [open, setOpen] = useState(false);
  // Closed or opened by hand: attention no longer opens it.
  const touched = useRef(false);
  const key = anchors.join(' ');

  useEffect(() => {
    const ids = key.split(' ');
    const named = (hash: string) => { try { return ids.includes(decodeURIComponent(hash.slice(1))); } catch { return false; } };
    const fromHash = () => { if (named(window.location.hash)) setOpen(true); };
    // A link to the #id the address already has fires no hashchange.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href*="#"]') as HTMLAnchorElement | null;
      if (a && a.pathname === window.location.pathname && named(a.hash)) setOpen(true);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('hashchange', fromHash);
      document.removeEventListener('click', onClick);
    };
  }, [key]);

  useEffect(() => { if (attention && !touched.current) setOpen(true); }, [attention]);

  const toggle = useCallback(() => { touched.current = true; setOpen((o) => !o); }, []);
  return [open, toggle];
}

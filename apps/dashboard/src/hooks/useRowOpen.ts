'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * A closed row of the collapsed view (Settings, Fleet key) and when it opens:
 * - on arrival or a later jump, when the address's #id names it (`anchors`: its own id and
 *   any id inside it or on a wrapper), including a click on a link to the #id it already has;
 * - when it comes to need attention (`attention` turns truthy, or a count of failures goes up), even
 *   after the person closed it; while it stays so, a row they closed stays closed.
 * Never remembered between visits.
 */
export function useRowOpen(anchors: string[], attention: boolean | number = false): [boolean, () => void] {
  const [open, setOpen] = useState(false);
  const key = anchors.join(' ');

  useEffect(() => {
    const ids = key.split(' ');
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
  useEffect(() => { if (attention) setOpen(true); }, [attention]);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  return [open, toggle];
}

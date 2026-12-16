'use client';

import { useContext } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isNavActive } from '@/lib/routes';
import { NAV, NavIcon, navFor, type NavKey } from '@/components/nav-items';
import { BusinessCaseOn } from '@/lib/business-case-nav';

/**
 * On phones, the four pages people check most sit in the tab bar, in the
 * sidebar's order; More opens the menu with the rest.
 */
export const TAB_KEYS: readonly NavKey[] = ['home', 'controls', 'performance', 'runs'];
const ITEMS = NAV.flatMap((g) => g.items);
export const TABS = TAB_KEYS.map((k) => ITEMS.find((i) => i.key === k)!);
// Only lights More when the page is one of these. More opens the sidebar
// itself, which hides items the fleet can't use (navFor), so the phone shows
// exactly what the sidebar shows.
export const MORE = ITEMS.filter((i) => !TAB_KEYS.includes(i.key));

/**
 * The phone bottom tab bar (shown below 720px by globals.css). More toggles
 * the sidebar, which holds the Risk and Compliance and Setup pages and the account menu.
 */
export function PhoneTabBar({ menuOpen, onMore }: { menuOpen: boolean; onMore: () => void }) {
  const pathname = usePathname();
  // Only a page the menu offers lights More, by the sidebar's own rule (navFor). Compliance
  // checks and Data and Risk are always in it on their own page (useNavCaps), so only the
  // app-wide switches decide here: Business case is left out while WR_ROI_NAV is off.
  const shown = navFor({ compliance: true, dataRisk: true, businessCase: useContext(BusinessCaseOn) }).flatMap((g) => g.items);
  const moreActive = shown.some((i) => !TAB_KEYS.includes(i.key) && isNavActive(pathname, i.href, i.also));
  return (
    <nav className="wr-tabbar" aria-label="Main pages">
      {TABS.map((item) => {
        const active = !menuOpen && isNavActive(pathname, item.href, item.also);
        return (
          <Link key={item.key} href={item.href} aria-current={active ? 'page' : undefined} className={`wr-tabbar__item${active ? ' is-active' : ''}`}>
            <NavIcon name={item.key} size={20} />
            <span>{item.short ?? item.label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        aria-expanded={menuOpen}
        aria-controls="wr-main-nav"
        onClick={onMore}
        className={`wr-tabbar__item${menuOpen || moreActive ? ' is-active' : ''}`}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none' }}>
          <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
        </svg>
        <span>More</span>
      </button>
    </nav>
  );
}

// The fleet app's pages, shared by the sidebar and the phone tab bar.
import { ROUTES } from '@/lib/routes';

// 24-unit line icons, stroke 2 (README › Global shell › Icons).
export const ICON_PATHS = {
  home: 'M3 11l9-8 9 8v10a1 1 0 01-1 1h-5v-7h-6v7H4a1 1 0 01-1-1z',
  runs: 'M4 6h16M4 12h16M4 18h10',
  performance: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
  // A briefcase: the business case for an agent.
  businessCase: 'M4 7h16v12H4zM9 7V5h6v2M4 12h16',
  controls: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  // A table in a frame with a warning mark: what each agent touches, and how risky it is.
  dataRisk: 'M4 5h16v14H4zM4 10h16M9 10v9M14.5 13.5v2M14.5 17.2v.01',
  compliance: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2M9 14l2 2 4-4',
  sandbox: 'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.3 7l8.7 5 8.7-5M12 22V12',
  fleetKey: 'M15 7a4 4 0 11-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0115 7zM16 10h.01',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z',
};

export type NavKey = keyof typeof ICON_PATHS;

interface NavItem {
  key: NavKey;
  href: string;
  label: string;
  /** Native tooltip in plain words (README › Labels and hover help). */
  tip: string;
  /** Shorter label for the phone tab bar, when the full one won't fit. */
  short?: string;
  /** Extra paths that count as this page, e.g. old routes. */
  also?: string[];
  /** Shown only when the fleet can use it (NavCaps). */
  needs?: keyof NavCaps;
}

/** What the fleet can use, as far as the nav needs to know (hooks/useNavCaps). */
export interface NavCaps {
  /** Compliance checks: the engine ships a pack for this fleet and the viewer owns it, its read failed, or the page is open. */
  compliance: boolean;
  /** Data and Risk: the viewer owns this fleet (its packs read went through or failed), or the page is open. */
  dataRisk: boolean;
  /** Business case: WR_ROI_NAV is on with the planner (root layout, BusinessCaseOn). */
  businessCase: boolean;
}

type NavGroup = { group: string | null; items: NavItem[] };

/** Every page, in the sidebar's groups, top to bottom. The first has no heading: the two pages people open most. */
export const NAV: NavGroup[] = [
  {
    group: null,
    items: [
      { key: 'home', href: ROUTES.home, label: 'Overview', tip: 'Does anything need you, and what is the fleet doing right now', also: ['/fleet'] },
      { key: 'controls', href: ROUTES.controls, label: 'Controls', tip: 'Rules for your agents, and what they do when one is broken' },
    ],
  },
  {
    group: 'Monitor',
    items: [
      { key: 'performance', href: ROUTES.performance, label: 'Performance and Cost', short: 'Performance', tip: 'Cost, savings, errors and unusual behaviour over time' },
      { key: 'runs', href: ROUTES.runs, label: 'Audit', tip: 'Every run by every agent, and the check and download of your audit trail' },
      { key: 'businessCase', href: ROUTES.businessCase, label: 'Business case', tip: 'Will an agent pay for itself, and is it doing so', needs: 'businessCase' },
    ],
  },
  {
    group: 'Risk and Compliance',
    items: [
      { key: 'dataRisk', href: ROUTES.dataRisk, label: 'Data and Risk', tip: 'What each agent touches, and how risky it is', needs: 'dataRisk' },
      { key: 'compliance', href: ROUTES.compliance, label: 'Compliance checks', tip: 'Each agent against your industry’s checks, and its sign-off', needs: 'compliance' },
    ],
  },
  {
    group: 'Setup',
    items: [
      { key: 'sandbox', href: ROUTES.sandbox, label: 'Sandbox', tip: 'Try an agent on a test task before it touches real work' },
      { key: 'fleetKey', href: ROUTES.fleetKey, label: 'Fleet key', tip: 'Your WhiteRoom fleet key and proxy address, needed to connect an agent' },
      { key: 'settings', href: ROUTES.settings, label: 'Settings', tip: 'Profile, plan, alerts and sign-in' },
    ],
  },
];

/** The groups this fleet's nav shows: an item that needs something the fleet can't use is left out, and an empty group with it. */
export function navFor(caps: NavCaps): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.needs || caps[i.needs]) })).filter((g) => g.items.length > 0);
}

export function NavIcon({ name, size = 15 }: { name: NavKey; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

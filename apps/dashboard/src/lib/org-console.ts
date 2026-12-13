// The org console (spec §3, §6.0): four tabs on /organization, behind a flag
// until all five build phases pass. With the flag off the page is today's.
import { canManage, type OrgRole } from '@/lib/org-roles';
import { ORG_WINDOWS, type OrgWindow } from '@/lib/org-window';

/** On in staging only until the production release (spec §6.3). */
export function orgConsoleOn(): boolean {
  return process.env.WR_ORG_CONSOLE === 'on';
}

/** The agent field Overview (agent field spec): on in staging first, prod on go. Read on the server only. */
export function orgOverviewV2On(): boolean {
  return process.env.WR_ORG_OVERVIEW_V2 === 'on';
}

export const ORG_TABS = ['overview', 'controls', 'risk', 'people'] as const;
export type OrgTab = (typeof ORG_TABS)[number];

export const ORG_TAB_LABELS: Record<OrgTab, string> = {
  overview: 'Overview',
  controls: 'Controls',
  risk: 'Risk and compliance',
  people: 'People and fleets',
};

/** The tabs this role sees: a member sees only People and fleets (members list and Leave), as today. */
export function tabsFor(role: OrgRole | null): readonly OrgTab[] {
  return role && canManage(role) ? ORG_TABS : ['people'];
}

/** `?tab=`: an unknown or unseen tab falls back to the role's first. */
export function pickTab(raw: string | string[] | undefined, role: OrgRole | null): OrgTab {
  const seen = tabsFor(role);
  return typeof raw === 'string' && (seen as readonly string[]).includes(raw) ? (raw as OrgTab) : seen[0];
}

/** `?w=`: 1, 7 or 30 days; 7 when absent or anything else. */
export function pickWindow(raw: string | string[] | undefined): OrgWindow {
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  return (ORG_WINDOWS as readonly number[]).includes(n) ? (n as OrgWindow) : 7;
}

/** The /organization link for a tab, keeping the window when it isn't the default. */
export function tabHref(tab: OrgTab, w: OrgWindow = 7, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ tab, ...(w === 7 ? {} : { w: String(w) }), ...extra });
  return `/organization?${q}`;
}

/**
 * What a member's org owners and admins see once the member accepts (spec D3),
 * as it ends "…see …". Used by the invite card and the one-time notice, so the
 * two say the same.
 */
export const ORG_SHARES = 'the agent fleets you own: their usage, agent names, the models they call and where they run, risk ratings, compliance gaps and control settings';

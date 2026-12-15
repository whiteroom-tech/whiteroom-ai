// Where each page lives. Nav, links and redirects read these instead of
// hard-coding paths, so a route rename happens in one place.
export const ROUTES = {
  home: '/home',
  runs: '/runs',
  performance: '/performance',
  controls: '/controls',
  dataRisk: '/data-risk',
  compliance: '/compliance',
  sandbox: '/sandbox',
  practiceTest: '/sandbox/practice',
  /** The connection test, for fleets the pre-flight refuses: /sandbox without the redirect (§7 Redirect). */
  connectionTest: '/sandbox?connection=1',
  /** The pre-flight's sample report: made-up results, nothing runs (§7 Demo). */
  practiceDemo: '/sandbox/practice?demo=1',
  fleetKey: '/fleet-key',
  settings: '/settings',
  organization: '/organization',
  /** Business cases (Agent ROI MVP §5): outside the fleet layout, no fleet needed. */
  businessCase: '/business-case',
  businessCaseNew: '/business-case/new',
  /** The calculator's hand-off (§4): reachable without a session. */
  businessCaseImport: '/business-case/import',
  signOut: '/auth/sign-out',
} as const;

/** Whether `pathname` is `href` or a page under it (not just a shared prefix). */
export function isUnder(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/');
}

/** Nav highlighting: the item's own path, or one of its extra paths. */
export function isNavActive(pathname: string, href: string, also: readonly string[] = []): boolean {
  return isUnder(pathname, href) || also.some((p) => isUnder(pathname, p));
}

/**
 * Old paths, redirected with the query string kept (README › Information
 * architecture). 307 for now; proxy.ts explains why. Exact paths only:
 * /agents/[agentId] becomes Agent detail, so only the bare /agents moves.
 *
 * /controls used to be the Sandbox and is now Controls; an old bookmark to it
 * lands on Controls on purpose (call it out in release notes).
 */
export const LEGACY_REDIRECTS: Record<string, string> = {
  '/agents': ROUTES.home,
  '/governance': ROUTES.controls,
  '/dashboard': ROUTES.fleetKey,
};

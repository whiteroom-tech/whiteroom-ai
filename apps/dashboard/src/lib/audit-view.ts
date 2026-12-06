// Audit's views (/runs). A plain module: the server page reads the view, and
// the client switch writes it.

import { ROUTES } from '@/lib/routes';

export type AuditView = 'runs' | 'trail';

/**
 * `?view=trail` is the Audit trail; anything else (no param included) is
 * Runs, so old /runs links still open it. `?view=industry` moved to
 * Compliance checks: the page reads it first (complianceRedirectOf).
 */
export function auditViewFromParam(v: string | string[] | undefined): AuditView {
  return v === 'trail' ? v : 'runs';
}

/**
 * Where an old `/runs?view=industry…` address now lives: Compliance checks,
 * with every other value kept as it came (`pack`, `fleet`, `review` and any
 * other), so a bookmark, a Sandbox link or a Slack or Teams alert opens the
 * same page. Null for any other view. The values are only carried: the page
 * checks the viewer's access to the fleet and the review as it always has.
 */
export function complianceRedirectOf(params: { [key: string]: string | string[] | undefined }): string | null {
  if (params.view !== 'industry') return null;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === 'view' || v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) sp.append(k, one);
  }
  const qs = sp.toString();
  return qs ? `${ROUTES.compliance}?${qs}` : ROUTES.compliance;
}

/** The address for `view`: the path with its other query kept, so Runs' filters survive a trip to another view. */
export function auditViewUrl(path: string, search: string, view: AuditView): string {
  const sp = new URLSearchParams(search);
  if (view === 'runs') sp.delete('view'); else sp.set('view', view);
  const qs = sp.toString();
  return qs ? `${path}?${qs}` : path;
}

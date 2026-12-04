// Audit's views (/runs). A plain module: the server page reads the view, and
// the client switch writes it.

export type AuditView = 'runs' | 'trail' | 'industry';

/**
 * `?view=trail` is the Audit trail and `?view=industry` Industry checks;
 * anything else (no param included) is Runs, so old /runs links still open it.
 */
export function auditViewFromParam(v: string | string[] | undefined): AuditView {
  return v === 'trail' || v === 'industry' ? v : 'runs';
}

/** The address for `view`: the path with its other query kept, so Runs' filters survive a trip to another view. */
export function auditViewUrl(path: string, search: string, view: AuditView): string {
  const sp = new URLSearchParams(search);
  if (view === 'runs') sp.delete('view'); else sp.set('view', view);
  const qs = sp.toString();
  return qs ? `${path}?${qs}` : path;
}

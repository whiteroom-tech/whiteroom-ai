'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SegmentedControl } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AuditIntegritySection } from '@/components/settings/AuditIntegritySection';

export type AuditView = 'runs' | 'trail';

/** `?view=trail` is the Audit trail; anything else (no param included) is Runs, so old /runs links still open it. */
export function auditViewFromParam(v: string | string[] | undefined): AuditView {
  return v === 'trail' ? 'trail' : 'runs';
}

/** The address for `view`: the path with its other query kept, so Runs' filters survive a trip to the trail. */
export function auditViewUrl(path: string, search: string, view: AuditView): string {
  const sp = new URLSearchParams(search);
  if (view === 'trail') sp.set('view', 'trail'); else sp.delete('view');
  const qs = sp.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Audit's views. A pick is a new history entry, so Back returns to the last view. */
export function AuditViewSwitch({ view }: { view: AuditView }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <SegmentedControl<AuditView> label="View" value={view} size={26}
      onChange={(v) => { if (v !== view) router.push(auditViewUrl(path, params.toString(), v)); }}
      options={[{ value: 'runs', label: 'Runs' }, { value: 'trail', label: 'Audit trail' }]} />
  );
}

/**
 * Audit › Audit trail: what Settings' Audit trail card shows, with the same
 * card. Run the check, download its report, download the signed history:
 * three separate actions. Settings keeps its own card for account closing.
 */
export function AuditTrailView() {
  const auth = useFleetAuth();
  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  return (
    <div className="wr-runs-page">
      <PageHeader title="Audit" fleetId={auth.fleetId} />
      <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 24, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        <div className="wr-runs-filters"><AuditViewSwitch view="trail" /></div>
        <AuditIntegritySection checkReport onAuthError={() => auth.resetSession('Your session expired. Please sign in again.')} />
      </div>
    </div>
  );
}

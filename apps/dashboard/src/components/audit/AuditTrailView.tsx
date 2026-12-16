'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SegmentedControl } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AuditIntegritySection } from '@/components/settings/AuditIntegritySection';
import { auditViewUrl, type AuditView } from '@/lib/audit-view';
import { ComplianceEvents } from '@/components/audit/ComplianceEvents';

/** Audit's views: Runs and the Audit trail. A pick is a new history entry, so Back returns to the last view. */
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
 * Below them, the owner's Compliance events (Rev 8, section 6).
 */
export function AuditTrailView() {
  const auth = useFleetAuth();
  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  const signOut = () => auth.resetSession('Your session expired. Sign in again.');
  return (
    <div className="wr-runs-page">
      <PageHeader title="Audit" fleetId={auth.fleetId} />
      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        <div className="wr-runs-filters"><AuditViewSwitch view="trail" /></div>
        <AuditIntegritySection checkReport unsupportedLine="This WhiteRoom version can’t check the audit trail yet." onAuthError={signOut} />
        {auth.fleetId && <ComplianceEvents key={auth.fleetId} fleetId={auth.fleetId} onAuthError={signOut} />}
      </div>
    </div>
  );
}

'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SegmentedControl } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AuditIntegritySection } from '@/components/settings/AuditIntegritySection';
import { auditViewUrl, type AuditView } from '@/lib/audit-view';
import { usePacks } from '@/hooks/usePacks';
import type { PacksLoad } from '@/lib/packs';

/**
 * Audit's views. A pick is a new history entry, so Back returns to the last
 * view. Industry checks is offered only when the engine ships a pack for this
 * fleet and the viewer owns it, or when that read failed (the view then says
 * it couldn't load); an older engine never shows it. `packs`: a read the page
 * already has, so the switch doesn't read again. For anyone who isn't the
 * fleet's owner, packs_get stops at the BFF's owner check (control-auth) and
 * never reaches the engine. The tab is the last one, so it appears after the
 * read without moving the others.
 */
export function AuditViewSwitch({ view, packs }: { view: AuditView; packs?: PacksLoad }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const auth = useFleetAuth();
  const own = usePacks(packs || auth.status !== 'authenticated' ? null : auth.fleetId);
  const load = packs ?? own.load;
  const industry = view === 'industry' || load.kind === 'ok' || load.kind === 'error';
  return (
    <SegmentedControl<AuditView> label="View" value={view} size={26}
      onChange={(v) => { if (v !== view) router.push(auditViewUrl(path, params.toString(), v)); }}
      options={[{ value: 'runs', label: 'Runs' }, { value: 'trail', label: 'Audit trail' }, ...(industry ? [{ value: 'industry' as const, label: 'Industry checks' }] : [])]} />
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
        <AuditIntegritySection checkReport unsupportedLine="This engine can’t check the audit trail yet." onAuthError={() => auth.resetSession('Your session expired. Please sign in again.')} />
      </div>
    </div>
  );
}

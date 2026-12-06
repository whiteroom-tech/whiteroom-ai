'use client';

import { useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/citadel/PageChrome';
import { DataRiskPage, OtherFleet } from '@/components/data-risk/DataRiskView';
import { DATA_RISK_TITLE, dataRiskHref } from '@/lib/data-risk-view';
import { SAMPLE_FLEET, SAMPLE_USER, samplePacks, sampleReads, type SampleFootprints, type SampleState } from './sample';

const STATES: SampleState[] = ['owner', 'reviewer', 'free', 'hidden', 'pack-off', 'not-offered', 'older-engine', 'older-engine-pack-off', 'no-elsewhere', 'register-unread', 'ratings-unread', 'empty', 'list-error', 'packs-error', 'loading'];
const FOOTPRINTS: SampleFootprints[] = ['ok', 'slow', 'failed', 'loading'];

/**
 * ?state=owner|reviewer|free|hidden|pack-off|not-offered|older-engine|older-engine-pack-off|no-elsewhere|register-unread|ratings-unread|empty|list-error|packs-error|loading
 * (older-engine: no footprint action and no names; no-elsewhere: footprints without the count of places kept under another agent).
 * &agents=<n>: how many agents, 10 by default (25 fills a page; 1000 pages).
 * &footprints=slow|failed|loading: each footprint read takes 1.5 s, fails, or never answers; &delay=<ms> for any other pace.
 * &agent=<id>: the selected agent. &other=reviewer|own|other: a fleet named in the address that isn't the one signed in to.
 * Nothing is fetched, and a save stays in the page.
 */
export function DataRiskPreview() {
  const q = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const state = (STATES as string[]).includes(q.get('state') ?? '') ? q.get('state') as SampleState : 'owner';
  const footprints = (FOOTPRINTS as string[]).includes(q.get('footprints') ?? '') ? q.get('footprints') as SampleFootprints : 'ok';
  const agents = Math.min(Math.max(Number(q.get('agents')) || 10, 0), 1000);
  const delay = Math.min(Math.max(Number(q.get('delay')) || 0, 0), 10_000);
  const sample = useMemo(() => sampleReads({ state, agents, footprints, delay }), [state, agents, footprints, delay]);
  const other = q.get('other');
  if (other) {
    return (
      <AppShell>
        <OtherFleet fleetId="another-sample-fleet" access={async () => (other === 'reviewer'
          ? { ok: false, kind: 'reviewer', error: '' } : other === 'own' ? { ok: true, fleetId: 'another-sample-fleet' } : { ok: false, kind: 'hidden', error: '' })} />
      </AppShell>
    );
  }
  return (
    <AppShell>
      <div className="wr-runs-page">
        <PageHeader title={DATA_RISK_TITLE} fleetId={SAMPLE_FLEET} />
        <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 24, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
          <DataRiskPage key={`${state}/${agents}/${footprints}/${delay}`} fleetId={SAMPLE_FLEET} userId={SAMPLE_USER} packs={samplePacks(state)} onRetryPacks={() => {}}
            selectedParam={q.get('agent')} onSelect={(id) => router.replace(dataRiskHref(pathname, q, id), { scroll: false })}
            reads={sample.reads} readRegister={sample.readRegister}
            registerDeps={{ save: async (_f, _a, input) => ({ ok: true, entry: input as never, updatedAt: '2026-12-06T12:00:00.000Z' }), note: async () => {} }} />
        </div>
      </div>
    </AppShell>
  );
}

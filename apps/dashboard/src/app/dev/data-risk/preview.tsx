'use client';

import { useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { DataRiskPage, DataRiskShell, OtherFleet } from '@/components/data-risk/DataRiskView';
import { dataRiskHref } from '@/lib/data-risk-view';
import { SAMPLE_FLEET, SAMPLE_USER, samplePacks, sampleReads, type SampleFootprints, type SampleState } from './sample';

const STATES: SampleState[] = ['owner', 'reviewer', 'free', 'hidden', 'pack-off', 'not-offered', 'older-engine', 'older-engine-pack-off', 'no-elsewhere', 'register-unread', 'ratings-unread', 'empty', 'list-error', 'packs-error', 'loading'];
const FOOTPRINTS: SampleFootprints[] = ['ok', 'slow', 'failed', 'loading'];

/**
 * ?state=owner|reviewer|free|hidden|pack-off|not-offered|older-engine|older-engine-pack-off|no-elsewhere|register-unread|ratings-unread|empty|list-error|packs-error|loading
 * (older-engine: no footprint action and no names; no-elsewhere: footprints without the count of places kept under another agent).
 * &agents=<n>: how many agents, 10 by default (25 fills a page; 1000 pages).
 * &footprints=slow|failed|loading: each footprint read takes 1.5 s, fails, or never answers; &delay=<ms> for any other pace.
 * &seen=1: quote-assist's footprint carries the places its tools were asked to use (each state of the System cell; open it with &agent=quote-assist).
 * &data=1: quote-assist's footprint carries the kinds of data seen per tool (each state of the Data cell; with &seen=1 both).
 * &long=1: some generated agents have long ids with spaces, as a staging fleet's do.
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
  const seen = q.get('seen') === '1';
  const data = q.get('data') === '1';
  const long = q.get('long') === '1';
  const sample = useMemo(() => sampleReads({ state, agents, footprints, delay, seen, data, long }), [state, agents, footprints, delay, seen, data, long]);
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
      <DataRiskShell fleetId={SAMPLE_FLEET}>
        <DataRiskPage key={`${state}/${agents}/${footprints}/${delay}/${seen}/${data}/${long}`} fleetId={SAMPLE_FLEET} userId={SAMPLE_USER} packs={samplePacks(state)} onRetryPacks={() => {}}
          selectedParam={q.get('agent')} onSelect={(id) => router.replace(dataRiskHref(pathname, q, id), { scroll: false })}
          reads={sample.reads} readRegister={sample.readRegister}
          registerDeps={{ save: async (_f, _a, input) => ({ ok: true, entry: input as never, updatedAt: '2026-12-06T12:00:00.000Z' }), note: async () => {} }} />
      </DataRiskShell>
    </AppShell>
  );
}

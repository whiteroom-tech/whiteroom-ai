'use client';

import { AppShell } from '@/components/AppShell';
import { ThemedShell } from '@/components/ThemedShell';
import { ImportView } from '@/components/business-case/ImportView';
import { PlanEditor } from '@/components/business-case/PlanEditor';
import { PlanList } from '@/components/business-case/PlanList';
import { SandboxOpensLater } from '@/components/sandbox/SandboxEntry';
import type { ActualsView, MonthWire } from '@/lib/roi/actuals';
import type { Estimate } from '@/lib/roi/calc';
import type { PlanWire } from '@/lib/roi/client';
import { scenarioFrom } from '@/lib/roi/plan';
import { summarize } from '@/lib/roi/results';
import type { BusinessCaseState } from './states';


const CLAIMS: Estimate = { version: 1, preset: 'claims', monthlyCases: 3000, beforeMin100: 1200, afterMin100: 600, rateCents: 5000, monthlyCents: 450000, setupCents: 1800000 };
const AT = '2026-12-15T15:00:00.000Z';
const plan = (id: string, title: string, s: PlanWire['scenarios']): PlanWire => ({ id, title, workflow: s[0].estimate.preset, revision: 3, createdAt: AT, updatedAt: AT, scenarios: s });

const SAMPLE = plan('00000000-0000-4000-8000-000000000001', 'Claims intake pilot', [
  { ...scenarioFrom(CLAIMS), monthlyLaborReductionCents: 750000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9400, notes: 'Overtime falls once the backlog clears.' },
  { ...scenarioFrom(CLAIMS, 'conservative'), monthlyLaborReductionCents: 375000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9400 },
  { ...scenarioFrom({ ...CLAIMS, afterMin100: 500 }, 'upside'), monthlyLaborReductionCents: 1050000, acceptanceBeforeBps: 9500, acceptanceAfterBps: 9500 },
]);
const LIST = [
  SAMPLE,
  plan('00000000-0000-4000-8000-000000000002', 'Client service requests', [scenarioFrom({ ...CLAIMS, preset: 'client_service', monthlyCases: 1200, beforeMin100: 1500, afterMin100: 900, rateCents: 6500, monthlyCents: 340000, setupCents: 1600000 })]),
  plan('00000000-0000-4000-8000-000000000003', 'Support tickets', [{ ...scenarioFrom({ ...CLAIMS, preset: 'support', monthlyCases: 4500, beforeMin100: 800, afterMin100: 600, rateCents: 3600, monthlyCents: 510000, setupCents: 1200000 }), monthlyLaborReductionCents: 300000 }]),
].map((p) => ({ ...p, summary: summarize(p) }));

// Monthly actuals (Agent ROI §6) with made-up months; the forecast is SAMPLE's Expected scenario.
const FLEETS = [{ id: 'fleet-claims', label: 'Claims fleet' }, { id: 'fleet-service', label: 'Client service' }];
const RECORDABLE = ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06'];
const month = (m: string, o: Partial<MonthWire> = {}): MonthWire => ({
  month: m, agentCostMicros: '61200000', costPartial: null, cases: 3000, accepted: 2830, humanSeconds: 1_116_000, otherCostCents: 443_880, spendReductionCents: 720_000, ...o,
});
const LINK = { fleetId: 'fleet-claims', fleetLabel: 'Claims fleet', agentIds: ['claims-intake', 'claims-review'], linkedAt: '2026-10-02T15:00:00.000Z', forecast: { ...SAMPLE.scenarios[0], acceptanceBeforeBps: 9400 } };
const ACTUALS: Record<'actuals-new' | 'actuals' | 'actuals-partial' | 'actuals-lost', ActualsView> = {
  'actuals-new': { link: null, access: null, months: [], fleets: FLEETS, recordable: RECORDABLE },
  actuals: { link: LINK, access: 'ok', months: [month('2026-10', { cases: 2600, accepted: 2470, humanSeconds: 1_040_000, spendReductionCents: 610_000 }), month('2026-09', { cases: 2400, accepted: 2280, humanSeconds: 1_000_000 })], fleets: FLEETS, recordable: RECORDABLE },
  'actuals-partial': { link: LINK, access: 'ok', months: [month('2026-11', { accepted: 2700, costPartial: { unpriced: true, dropped: true, retention: false } }), month('2026-10', { spendReductionCents: null })], fleets: FLEETS, recordable: RECORDABLE },
  'actuals-lost': { link: LINK, access: 'lost', months: [month('2026-11'), month('2026-10')], fleets: [], recordable: RECORDABLE },
};

// Renders as a signed-in person without a real session: nothing is fetched or saved.
export function BusinessCasePreview({ state }: { state: BusinessCaseState }) {
  if (state === 'import-signed-out') {
    return <ThemedShell><ImportView signedIn={false} signUpOpen={false} preview={{ kind: 'signed_out', estimate: CLAIMS }} /></ThemedShell>;
  }
  return (
    <AppShell>
      {state === 'plan' && <PlanEditor plan={SAMPLE} preview />}
      {state in ACTUALS && <PlanEditor plan={SAMPLE} preview actuals={ACTUALS[state as keyof typeof ACTUALS]} />}
      {state === 'new' && <PlanEditor plan={null} preview />}
      {state === 'list' && <PlanList plans={LIST} preview />}
      {state === 'empty' && <PlanList plans={[]} preview />}
      {state === 'sandbox' && <SandboxOpensLater opensAt="2026-12-16T05:30:00.000Z" businessCases />}
      {(state === 'import' || state === 'import-nothing') && (
        <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
          <ImportView signedIn signUpOpen preview={state === 'import' ? { kind: 'estimate', estimate: CLAIMS } : { kind: 'nothing' }} />
        </div>
      )}
    </AppShell>
  );
}

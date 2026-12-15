'use client';

import { AppShell } from '@/components/AppShell';
import { ThemedShell } from '@/components/ThemedShell';
import { ImportView } from '@/components/business-case/ImportView';
import { PlanEditor } from '@/components/business-case/PlanEditor';
import { PlanList } from '@/components/business-case/PlanList';
import { SandboxOpensLater } from '@/components/sandbox/SandboxEntry';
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

// Renders as a signed-in person without a real session: nothing is fetched or saved.
export function BusinessCasePreview({ state }: { state: BusinessCaseState }) {
  if (state === 'import-signed-out') {
    return <ThemedShell><ImportView signedIn={false} signUpOpen={false} preview={{ kind: 'signed_out', estimate: CLAIMS }} /></ThemedShell>;
  }
  return (
    <AppShell>
      {state === 'plan' && <PlanEditor plan={SAMPLE} preview />}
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

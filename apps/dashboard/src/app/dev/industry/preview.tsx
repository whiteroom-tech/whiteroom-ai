'use client';

import { useSearchParams } from 'next/navigation';
import { Toggle } from '@whiteroom/ui';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AuditViewSwitch } from '@/components/audit/AuditTrailView';
import { IndustryStatus } from '@/components/audit/IndustryChecks';
import { ToolTags } from '@/components/audit/ToolTags';
import { AgentReview } from '@/components/agent/AgentReview';
import { SAMPLE_AGENTS, SAMPLE_FLEET, SAMPLE_PACKS, sampleReview, sampleView } from './sample';

/** ?review=<agent id> shows that agent's review; otherwise the Industry checks view. Nothing is fetched. */
export function IndustryPreview() {
  const review = useSearchParams().get('review');
  if (review && SAMPLE_AGENTS.some((a) => a.agentId === review)) {
    return (
      <AppShell>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: 1 }}>
          <AgentReview fleetId={SAMPLE_FLEET} agentId={review} packId="insurance" preview={sampleReview(review)} />
        </div>
      </AppShell>
    );
  }
  return (
    <AppShell>
      <div className="wr-runs-page">
        <PageHeader title="Audit" fleetId={SAMPLE_FLEET} />
        <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 24, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
          <div className="wr-runs-filters"><AuditViewSwitch view="industry" packs={{ kind: 'ok', data: SAMPLE_PACKS }} /></div>
          <IndustryStatus view={sampleView()} toggle={<Toggle checked label="Insurance checks" onChange={() => {}} />}
            tools={<ToolTags fleetId={SAMPLE_FLEET} agents={SAMPLE_AGENTS.map((a) => a.agentId)} preview={{ tools: ['deny_claim', 'cancel_policy'], version: 3, seen: ['deny_claim', 'read_claim', 'save_note'] }} />} />
        </div>
      </div>
    </AppShell>
  );
}

'use client';

import { useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/citadel/PageChrome';
import { EvidencePanel } from '@/components/audit/Evidence';
import { PackChooser } from '@/components/audit/IndustryChecks';
import type { EvidenceCounts, EvidenceFact, EvidenceRequest, EvidenceView } from '@/lib/evidence';

/**
 * The SOC 2 view on made-up data. ?role=reviewer: as a fleet's reviewer.
 * ?state=first: before a scope is saved. ?open=<request id>: that row open.
 * ?agents=<n>: a fleet of that many agents (2 to 5,000), for the scope's long list.
 * Saves go to the real route, which a preview has none of, so they fail.
 */
const FLEET = 'sample-fleet';
const AGENTS = ['claims-assistant', 'claims-intake', 'document-intake', 'payout-prep', 'policy-lookup', 'renewal-notices'];

const FACTS: EvidenceFact[] = [
  { check: 'own_key_enforced', label: 'One key per agent is on Enforce', status: 'not_set_up', reason: 'One key per agent is off.', fix: 'Turn on One key per agent in Settings, watch it for 7 days, then switch it to Enforce.', limits: ['Shows identity is enforced at WhiteRoom, not how keys are stored.'], agents: null },
  { check: 'agent_named', label: 'Each agent has a display name', status: 'not_passed', reason: 'Some agents have no display name.', fix: 'Name the agent on its page.', limits: [], agents: { total: 6, notPassed: ['claims-intake', 'document-intake', 'payout-prep'], more: 0 } },
  { check: 'tools_tagged', label: 'Tools that can change records are tagged', status: 'passed', reason: null, fix: null, limits: ['WhiteRoom sees the tools an agent was offered, not what a tool did.'], agents: { total: 6, notPassed: [], more: 0 } },
];

const SECTIONS: Array<[string, Array<[string, string, string[]?]>]> = [
  ['CC1', [['Ethics', 'Compliance'], ['Oversight', 'Board liaison'], ['Responsibility', 'Service owner', ['agent_named']], ['Competence', 'People lead'], ['Accountability', 'Compliance']]],
  ['CC2', [['Quality of information', 'Platform', ['agent_named']], ['Internal communication', 'Security'], ['External communication', 'Customer operations']]],
  ['CC3', [['Objectives', 'Service owner'], ['Risk analysis', 'Risk'], ['Fraud', 'Risk'], ['Changed risks', 'Risk']]],
  ['CC4', [['Evaluations', 'Assurance'], ['Deficiencies', 'Assurance']]],
  ['CC5', [['Risk treatments', 'Security', ['tools_tagged']], ['Technology controls', 'Platform', ['own_key_enforced']], ['Policy implementation', 'Compliance']]],
  ['CC6', [['Logical access', 'IAM', ['own_key_enforced', 'agent_named']], ['Credential lifecycle', 'IAM'], ['Least privilege', 'IAM', ['tools_tagged']], ['Physical entry', 'Facilities'], ['Asset disposal', 'IT'], ['External boundaries', 'Security'], ['Data transfer', 'Data owner'], ['Malicious software', 'Security']]],
  ['CC7', [['Vulnerability detection', 'Security'], ['Anomaly monitoring', 'SecOps'], ['Event assessment', 'SecOps'], ['Incident response', 'SecOps'], ['Recovery', 'Operations']]],
  ['CC8', [['Controlled changes', 'Engineering']]],
  ['CC9', [['Disruption mitigation', 'Operations'], ['Supplier risk', 'Procurement']]],
];
// A spread of states: the first section done, then work at each stage.
const STATES: EvidenceRequest['state'][] = ['reviewed', 'reviewed', 'reviewed', 'reviewed', 'reviewed', 'awaiting_review', 'stale', 'incomplete'];

function requests(): EvidenceRequest[] {
  const rows: EvidenceRequest[] = [];
  for (const [section, list] of SECTIONS) list.forEach(([title, ownerRole, live = []], i) => {
    const state = rows.length < STATES.length ? STATES[rows.length] : live.includes('own_key_enforced') ? 'gap' : 'incomplete';
    const written = state !== 'incomplete';
    rows.push({
      id: `${section}.${i + 1}`, own: false, title, ownerRole, procedure: `Compare the ${title.toLowerCase()} record with what the control says.`, live, state,
      reasons: state === 'gap' ? [{ code: 'fact_not_passed', check: 'own_key_enforced' }] : state === 'incomplete' ? [{ code: 'no_control' }] : [],
      owner: written ? 'Dana Lee' : null, dueDate: null, controlVersion: written ? 1 : 0,
    });
  });
  rows.push({ id: 'own:VND-1', own: true, title: 'Vendor review is current', ownerRole: null, procedure: null, live: [], state: 'awaiting_review', reasons: [], owner: 'Dana Lee', dueDate: null, controlVersion: 1 });
  return rows;
}

function counts(rows: EvidenceRequest[]): EvidenceCounts {
  const c: EvidenceCounts = { gap: 0, incomplete: 0, stale: 0, awaiting_review: 0, reviewed: 0, total: 0 };
  for (const r of rows) if (r.state !== 'not_applicable') { c[r.state] += 1; c.total += 1; }
  return c;
}

function sample(first: boolean, criterion: string | undefined, many: number): EvidenceView {
  const ids = many > 0 ? Array.from({ length: many }, (_, i) => `${AGENTS[i % AGENTS.length]}-${String(i).padStart(4, '0')}`) : AGENTS;
  const rows = requests(), named = ids.map((id, i) => ({ id, name: i % 2 ? null : id.replace(/-/g, ' ') }));
  const one = criterion ? rows.find((r) => r.id === criterion) : undefined;
  return {
    fleetId: FLEET,
    framework: { id: 'soc2', name: 'SOC 2', categories: [{ id: 'CC', label: 'Security' }], requests: 33, withFacts: 7, vendor: { name: 'WhiteRoom', line: 'WhiteRoom’s controls are documented and it is preparing for a SOC 2 Type 1 report. No report has been issued.' } },
    scope: first ? null : {
      rev: 2, status: 'on', createdBy: 'owner', createdAt: '2026-12-10T09:00:00.000Z', agentsIn: ids.slice(0, -1), agentsOut: [{ id: ids[ids.length - 1], reason: 'Test agent, no production tools' }],
      body: { systemName: 'Sample claims service', service: 'Takes in claims and prepares payouts for a person to approve.', targetDate: '2026-12-31', providers: [{ name: 'Anthropic', subservice: true, method: 'carve_out', note: '' }], ownRequests: [{ id: 'VND-1', title: 'Vendor review is current' }], reviewDays: null, notApplicable: [] },
    },
    agents: { expected: named, hash: 'a'.repeat(64), new: [], in: named.slice(0, -1) },
    limits: { agentsIn: 2000, agentsOut: 2000, outReason: 100 },
    settingsReadAt: '2026-12-18T15:04:00.000Z', agentsScannedAt: '2026-12-18T15:00:00.000Z',
    coverage: { windowDays: 30, callsNotRecorded: 0, unnamedCalls: 0, recordingOn: true, scanLimitHit: false, scanTimedOut: false, retiredSeenCalling: [], knownAgents: { status: 'reconciled', why: [] }, activity: { status: 'no_gaps_found', why: [] } },
    counts: counts(rows.filter((r) => !r.own)), ownCounts: counts(rows.filter((r) => r.own)),
    facts: first ? [] : FACTS, requests: first ? [] : rows,
    ...(one && {
      request: {
        ...one, factsDigest: one.controlVersion ? 'd'.repeat(64) : null, lastDecisionId: one.state === 'reviewed' ? 4 : null, earlierDecisions: 0,
        control: one.controlVersion ? { version: 1, preparedBy: 'owner', createdAt: '2026-12-10T10:00:00.000Z', body: { description: 'Each agent is named and has one owner who answers for it.', frequency: 'Monthly', owner: 'Dana Lee', dueDate: null, reliesOn: one.live, refs: [{ label: 'Agent register export', id: 'REC-1041', date: '2026-12-09' }] } } : null,
        decisions: one.state === 'reviewed' || one.state === 'stale' ? [{ id: 4, controlVersion: 1, outcome: 'accepted' as const, actor: 'reviewer', reason: null, decidedAt: '2026-12-15T12:00:00.000Z', current: one.state === 'reviewed' }] : [],
      },
    }),
  };
}

export function EvidencePreview() {
  const q = useSearchParams();
  const reviewer = q.get('role') === 'reviewer', first = q.get('state') === 'first';
  const n = Math.floor(Number(q.get('agents')) || 0), many = n < 2 ? 0 : Math.min(5000, n);
  const read = useCallback(async (_fleet: string, _framework: string, criterion?: string) => sample(first, criterion, many), [first, many]);
  const chooser = (
    <PackChooser packs={[{ id: 'insurance', name: 'Insurance' }, { id: 'investment', name: 'Investment firms' }]} frameworks={[{ id: 'soc2', name: 'SOC 2' }]} value="soc2" onChange={() => {}} />
  );
  return (
    <AppShell>
      <div className="wr-runs-page">
        <PageHeader title="Compliance checks" fleetId={FLEET} badge={reviewer ? <span className="wr-agent-cap">Reviewer</span> : undefined} />
        <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
          <EvidencePanel key={`${reviewer}/${first}/${many}`} fleetId={FLEET} framework={{ id: 'soc2', name: 'SOC 2' }} chooser={chooser} reviewer={reviewer} criterion={q.get('open')} read={read} />
        </div>
      </div>
    </AppShell>
  );
}

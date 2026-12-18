// A fleet's SOC 2 evidence as the engine sends it, for tests: one request in
// each state, one of the owner's own, and the packet made from the same rows.
import type { EvidenceControl, EvidenceCounts, EvidenceRequest, EvidenceRequestDetail, EvidenceState, EvidenceView, SignedPacket } from '@/lib/evidence';
import type { TestSigner } from './export-engine';

const FACTS: EvidenceView['facts'] = [
  { check: 'tagged_tools_blocked', label: 'Tagged tools are covered by a Block tools rule', status: 'not_passed', reason: 'send_payout isn’t blocked.', fix: 'Add the tools to a Block tools rule.', limits: ['WhiteRoom withholds the model’s reply. It can’t show whether a payout happened.'], agents: { total: 2, notPassed: ['claims-assistant'], more: 0 } },
  { check: 'agent_named', label: 'Each agent has a display name', status: 'passed', reason: null, fix: 'Name the agent on its page.', limits: [], agents: { total: 2, notPassed: [], more: 0 } },
];
const row = (id: string, title: string, state: EvidenceState, extra: Partial<EvidenceRequest> = {}): EvidenceRequest => ({
  id, own: false, title, ownerRole: 'Security', procedure: `Check ${title.toLowerCase()} against the record.`, live: [], state, reasons: [], owner: null, dueDate: null, controlVersion: state === 'incomplete' ? 0 : 1, ...extra,
});
const REQUESTS: EvidenceRequest[] = [
  row('CC6.3', 'Access changes', 'gap', { live: ['tagged_tools_blocked'], reasons: [{ code: 'fact_not_passed', check: 'tagged_tools_blocked' }], owner: 'Dana Lee', dueDate: '2026-12-22' }),
  row('CC7.2', 'Monitoring', 'incomplete', { reasons: [{ code: 'no_control' }] }),
  row('CC3.4', 'Change risk', 'stale'),
  row('CC2.1', 'Quality of information', 'awaiting_review', { live: ['agent_named'] }),
  row('CC1.1', 'Ethics', 'reviewed'),
  row('own:VND-1', 'Vendor review is current', 'awaiting_review', { own: true, ownerRole: null, procedure: null }),
];
const counts = (rows: EvidenceRequest[]): EvidenceCounts => {
  const c: EvidenceCounts = { gap: 0, incomplete: 0, stale: 0, awaiting_review: 0, reviewed: 0, total: 0 };
  for (const r of rows) if (r.state !== 'not_applicable') { c[r.state]++; c.total++; }
  return c;
};
const CONTROL: EvidenceControl = { version: 1, preparedBy: 'owner', createdAt: '2026-12-10T10:00:00.000Z', body: { description: 'Every tool that can move money is tagged and blocked.', frequency: 'Monthly', owner: 'Dana Lee', dueDate: '2026-12-22', reliesOn: ['tagged_tools_blocked'], refs: [{ label: 'Permissions report', id: 'REC-1041', date: '2026-12-09' }] } };

/** evidence_get's reply. `change` edits it before it is returned. */
export function sampleEvidence(change: (v: EvidenceView) => void = () => {}): EvidenceView {
  const v: EvidenceView = {
    fleetId: 'f1',
    framework: { id: 'soc2', name: 'SOC 2', categories: [{ id: 'CC', label: 'Security' }], requests: 33, withFacts: 7, vendor: { name: 'WhiteRoom', line: 'WhiteRoom’s controls are documented and it is preparing for a SOC 2 Type 1 report. No report has been issued.' } },
    scope: {
      rev: 3, status: 'on', createdBy: 'owner', createdAt: '2026-12-10T09:00:00.000Z', agentsIn: ['claims-assistant', 'document-intake'], agentsOut: [{ id: 'claims-sandbox-bot', reason: 'Test agent, no production tools' }],
      body: { systemName: 'Northstar claims service', service: 'Takes in claims and prepares payouts for a person to approve.', targetDate: '2026-12-31', providers: [{ name: 'Anthropic', subservice: true, method: 'carve_out', note: '' }, { name: 'Claims ledger', subservice: false, method: null, note: 'Internal' }], ownRequests: [{ id: 'VND-1', title: 'Vendor review is current' }], reviewDays: null, notApplicable: [] },
    },
    agents: { expected: [{ id: 'claims-assistant', name: 'Claims assistant' }, { id: 'document-intake', name: null }, { id: 'claims-sandbox-bot', name: null }], hash: 'a'.repeat(64), new: [], in: [{ id: 'claims-assistant', name: 'Claims assistant' }, { id: 'document-intake', name: null }] },
    settingsReadAt: '2026-12-18T15:04:00.000Z', agentsScannedAt: '2026-12-18T15:00:00.000Z',
    coverage: { windowDays: 30, callsNotRecorded: 14, unnamedCalls: 0, recordingOn: true, scanLimitHit: false, scanTimedOut: false, retiredSeenCalling: [], knownAgents: { status: 'reconciled', why: [] }, activity: { status: 'incomplete', why: ['calls_not_recorded'] } },
    counts: counts(REQUESTS.filter((r) => !r.own)), ownCounts: counts(REQUESTS.filter((r) => r.own)),
    facts: FACTS, requests: REQUESTS.map((r) => ({ ...r })),
  };
  change(v);
  return v;
}

/** One request in full, as evidence_get gives it with `criterion`. */
export function sampleDetail(id: string, change: Partial<EvidenceRequestDetail> = {}): EvidenceRequestDetail {
  const r = REQUESTS.find((x) => x.id === id)!;
  const reviewed = r.state === 'reviewed' || r.state === 'stale';
  return {
    ...r, control: r.controlVersion ? { ...CONTROL, body: { ...CONTROL.body, reliesOn: r.live } } : null, factsDigest: r.controlVersion ? 'd'.repeat(64) : null,
    decisions: reviewed ? [{ id: 4, controlVersion: 1, outcome: 'accepted', actor: 'reviewer', reason: null, decidedAt: '2026-12-15T12:00:00.000Z', current: r.state === 'reviewed' }] : [],
    lastDecisionId: reviewed ? 4 : null, earlierDecisions: 0, ...change,
  };
}

/** The packet for the sample, really signed the engine's way: over { kind, schema, ...export, signedAt }. */
export function samplePacket(signer: TestSigner, change: (e: Record<string, unknown>) => Record<string, unknown> = (e) => e, kind = 'evidence_packet'): { file: string; signed: SignedPacket } {
  const v = sampleEvidence();
  const { knownAgents, activity, ...coverage } = v.coverage;
  const request = (r: EvidenceRequest) => {
    const d = sampleDetail(r.id);
    return { id: r.id, title: r.title, ownerRole: r.ownerRole, procedure: r.procedure, state: r.state, reasons: r.reasons, control: d.control && { version: d.control.version, preparedBy: d.control.preparedBy, createdAt: d.control.createdAt, ...d.control.body }, facts: r.live.map((check) => ({ check, reliedOn: true })), decisions: d.decisions, earlierDecisions: 0 };
  };
  const exp: Record<string, unknown> = {
    format: 'evidence-packet/v1', framework: { id: 'soc2', name: 'SOC 2', catalogVersion: 'TSC2017-POF2022/m1' },
    manifest: { fleetId: 'f1', scopeRev: 3, scopeStatus: 'on', scopeDigest: 'c'.repeat(64), targetDate: '2026-12-31', agentsScannedAt: '2026-12-18T15:05:00.000Z', settingsReadAt: '2026-12-18T15:05:01.000Z', generatedAt: '2026-12-18T15:05:02.000Z', counts: v.counts, ownCounts: v.ownCounts, knownAgents, activityCoverage: activity, limits: { agents: 500, bytes: 2097152, decisionsPerRequest: 5 }, complete: false },
    scope: { systemName: { tag: 'DC1', value: v.scope!.body.systemName }, service: { tag: 'DC1', value: v.scope!.body.service }, agentsIn: { tag: 'DC3', value: v.agents.in }, agentsOut: { tag: 'DC3', value: v.scope!.agentsOut }, providers: { tag: 'DC7', value: v.scope!.body.providers }, vendor: v.framework.vendor, reviewDays: null, newAgents: [] },
    facts: v.facts, requests: v.requests.filter((r) => !r.own).map(request), ownRequests: v.requests.filter((r) => r.own).map(request), notApplicable: [], coverage,
    statements: ['Facts are as WhiteRoom observed them at the times above, not as of the target date.', 'Prepared by management for review. No CPA opinion is expressed.'],
  };
  const signature = { kind, schema: 1, ...signer.sign({ kind, schema: 1, ...exp }) };
  const file = JSON.stringify({ export: change(exp), signature });
  return { file, signed: JSON.parse(file) as SignedPacket };
}

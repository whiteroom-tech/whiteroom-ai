// A made-up signed exam export (pack_export, Phase 4) for /dev/industry and
// the tests. Every agent, person, id, figure and key is sample data, shaped
// like the engine's reply (schema 1). The signature and key are placeholders:
// they verify nothing.

import { exportRefusal, type ExportField, type ExportSource, type SignedExport } from '@/lib/industry-export';
import type { ExamExportState } from '@/components/audit/ExamExport';
import { SAMPLE_FLEET } from './sample';

const LOWER = 'A lower bound: only agents that call through WhiteRoom are counted.';
const f = <T,>(item: string, source: ExportSource, value: T | null, x: Partial<ExportField<T>> = {}): ExportField<T> => ({ item, source, value, ...x });
const saw = <T,>(item: string, value: T | null, x: Partial<ExportField<T>> = {}) => f(item, 'whiteroom_saw', value, x);
const told = <T,>(item: string, value: T | null, x: Partial<ExportField<T>> = {}) => f(item, 'you_told_us', value, x);
const none = (item: string, note: string) => f<never>(item, 'not_covered', null, { note });

function areaRow(area: string | null, areaId: string | null, agents: string[], inUse: number) {
  return {
    area: area === null ? told<string>('A.1', null, { note: 'Agents with no area in the register.' }) : told('A.1', area),
    areaId,
    agents,
    inUse: told('A.2', inUse, { lowerBound: LOWER, note: 'Agents you marked in use. Includes agents in your register that WhiteRoom hasn’t seen.' }),
    ...(areaId === null && { seenCallingNotInRegister: saw('A.2', 1, { lowerBound: LOWER, note: 'Agents not in the register, counted when WhiteRoom saw them calling in the last 30 days.' }) }),
    implementedRecently: none('A.3', 'The regulator sets the months. WhiteRoom doesn’t keep implementation dates.'),
    useCases: told('A.4', areaId === 'claims' ? [{ agentId: 'claims-intake', useCase: 'Reads new claims and drafts a first decision for a person to check.', consumerImpact: true, financialImpact: true }] : []),
    generative: saw('A.5', agents.length, { lowerBound: LOWER, note: 'Agents seen calling a generative model through WhiteRoom.' }),
    agentic: saw('A.6', agents.length, { lowerBound: LOWER, note: 'Agents seen offered or asking to use tools.' }),
    glms: none('A.7', 'WhiteRoom sees only models called through it.'),
    otherModels: none('A.8', 'WhiteRoom sees only models called through it.'),
  };
}

const empty = (area: string, id: string) => areaRow(area, id, [], 0);

/** The export's regulations at mapping version 2: made-up reach, as the sample pack's sources have it. */
const WHERE_SOURCES = {
  naic_bulletin: { name: 'NAIC Model Bulletin: Use of Artificial Intelligence Systems by Insurers', where: 'As adopted by each state', in: ['US'] },
  nydfs_500: { name: '23 NYCRR Part 500', where: 'New York only', in: ['US-NY'] },
  co_sb26_189: { name: 'Colorado SB 26-189', where: 'Colorado, from January 1, 2027', in: ['US-CO'], from: '2027-01-01' },
};
const LATER = [{ source: 'co_sb26_189', from: '2027-01-01' }];

/** `where`: an engine with where agents operate on (mapping version 2): each agent's place and the regulations that apply. */
export function sampleSignedExport(draft = true, where = false): SignedExport {
  // read_claim is labeled Loss experience (D.15) and Medical (D.16).
  const dRows = Array.from({ length: 25 }, (_, i) => told(`D.${i + 1}`, i === 14 || i === 15 ? [{ agentId: 'claims-intake', tool: 'read_claim', system: 'Claims system' }] : []));
  return {
    export: {
      fleetId: SAMPLE_FLEET,
      exportedAt: '2026-12-05T15:00:00.000Z',
      draft,
      draftNote: draft ? 'Draft: the rule mapping hasn’t been reviewed by counsel.' : null,
      supplement: { name: 'NAIC AI Risk Evaluation Supplement', version: '7.0', textRead: '2026-12-05' },
      pack: { id: 'insurance', version: 1, name: 'Insurance', mappingReviewedOn: '2026-12-04', mappingOwner: 'Sample owner', counselReviewedOn: draft ? null : '2026-12-20', ...(where && { sources: WHERE_SOURCES }) },
      mappingVersion: where ? 2 : 1,
      sources: {
        whiteroom_saw: 'WhiteRoom saw it in the calls that went through it, or in its own records.',
        you_told_us: where ? 'You told us, in the agent register or on the agent’s page. WhiteRoom does not check it.' : 'You told us, in the agent register. WhiteRoom does not check it.',
        not_covered: 'Not covered by WhiteRoom.',
      },
      reading: 'Each field names the exam item it answers or relates to. It shows which controls are configured and what was recorded; it is not legal advice.',
      lowerBound: LOWER,
      items: {
        'A.1': 'Operation or program area', 'A.2': 'Number of AI systems in use', 'A.3': 'Number implemented in the past X months',
        'A.4': 'Use case, and whether there is direct consumer or material financial impact', 'A.5': 'Generative AI', 'A.6': 'Agentic AI',
        'A.7': 'Generalized linear models (GLMs)', 'A.8': 'Other AI/ML models', 'A.inv.1': 'AI system name', 'A.inv.2': 'How it is used',
        'A.inv.3': 'Operation or program area', 'A.inv.4': 'Inherent risk level',
        'B-N.2b': 'Narrative form 2b. Uses with direct consumer impact: human in the loop, and how exceptions are found',
        'B-C.3': 'Checklist form 3a to 3r. Where the processes are written down (document name and page)',
        'B-N.7': 'Narrative form 7. Criteria and records for a material change', 'B-N.8a': 'Narrative form 8a. Finding unsanctioned AI use',
        'B-N.8b': 'Narrative form 8b. Keeping nonpublic personal information out of unapproved AI models',
        'C.1': 'Model name and version', 'C.2': 'Use cases, output and purpose', 'C.3': 'Model type', 'C.4': 'Implementation date',
        'C.5': 'Developed internally or by a third party, and the vendor', 'C.6': 'Purchased, built for the company, and whether it can be changed',
        'C.7': 'Model risks, and how material changes or incidents are learned of', 'C.8': 'Limits and guardrails, and how adherence is known',
        'C.9': 'Automates, augments or supports decisions', 'C.10': 'Testing and validation of outputs', 'C.11': 'Last test or validation',
        'C.12': 'Effect on financial statements, risk assessment or controls', 'C.13': 'Review against state and federal law',
        'C.14': 'Regulatory actions about this model', 'D.15': 'Loss experience', 'D.16': 'Medical, including biometrics and genetic information',
        'D.col.2': 'How the model uses this data', 'D.col.3': 'Internal data source', 'D.col.4': 'Third-party data source or vendor',
      },
      coverage: {
        source: 'whiteroom_saw', agents: 3, expectedAgents: 2, registered: 2, seenOnly: 1, registerOnly: 1, lowerBound: LOWER,
        limits: ['Covers only calls that went through WhiteRoom.', 'Shows that a tool was called, not which record or customer.', 'System and data type labels are yours. WhiteRoom does not check them.'],
      },
      notCovered: ['GLMs and other models that don’t call through WhiteRoom.', 'Training data.', 'Effects on financial statements.', 'Regulatory actions.', 'The Board’s role.'],
      agents: [
        {
          agentId: 'claims-intake', name: 'Claims intake', source: 'whiteroom_saw', known: 'registered',
          ...(where && {
            where: { source: 'you_told_us', codes: ['US-CO', 'US-NY'], setBy: 'user:sample', setAt: '2026-12-05T12:00:00.000Z', events: ['evt_sample_2'] },
            regulations: { applies: ['naic_bulletin', 'nydfs_500'], notHere: [], notYet: LATER, rowsNotApplicable: [] },
          }),
        },
        {
          agentId: 'policy-helper', name: null, source: 'whiteroom_saw', known: 'register_only',
          ...(where && {
            where: { source: 'you_told_us', codes: ['US-TX'], setBy: 'user:sample', setAt: '2026-12-05T12:05:00.000Z', events: ['evt_sample_3'] },
            regulations: { applies: ['naic_bulletin'], notHere: ['nydfs_500'], notYet: LATER, rowsNotApplicable: [] },
          }),
        },
        {
          agentId: 'triage-bot', name: 'Triage', source: 'whiteroom_saw', known: 'seen_calling',
          ...(where && {
            where: { source: 'you_told_us', codes: null, note: 'Not set: every regulation in the pack is listed for this agent.' },
            regulations: { applies: ['naic_bulletin', 'nydfs_500'], notHere: [], notYet: LATER, rowsNotApplicable: [] },
          }),
        },
      ],
      exhibitA: {
        note: LOWER,
        rows: [
          empty('Marketing', 'marketing'), empty('Underwriting and eligibility', 'underwriting'),
          areaRow('Claims and adjudication', 'claims', ['claims-intake'], 1),
          areaRow('Customer service', 'customer_service', ['policy-helper'], 0),
          areaRow(null, null, ['triage-bot'], 0),
        ],
        inventory: [
          {
            agentId: 'claims-intake', name: saw('A.inv.1', 'claims-intake', { note: 'The agent id WhiteRoom saw.' }), displayName: told('A.inv.1', 'Claims intake', { note: 'The display name you set.' }),
            description: told('A.inv.2', 'Reads new claims and drafts a first decision for a person to check.', { events: ['evt_sample_1'] }),
            area: told('A.inv.3', 'Claims and adjudication'), inherentRisk: told('A.inv.4', 'high'), status: told('A.2', 'in_use'),
          },
          {
            agentId: 'triage-bot', name: saw('A.inv.1', 'triage-bot', { note: 'The agent id WhiteRoom saw.' }), displayName: told('A.inv.1', 'Triage', { note: 'The display name you set.' }),
            description: told<string>('A.inv.2', null, { note: 'Not in the register yet.' }), area: told<string>('A.inv.3', null, { note: 'Not in the register yet.' }),
            inherentRisk: told<string>('A.inv.4', null, { note: 'Not in the register yet.' }), status: told<string>('A.2', null, { note: 'Not in the register yet.' }),
          },
        ],
      },
      exhibitB: {
        partial: true,
        note: 'Only the items WhiteRoom has evidence for. Each id names its form (B-N for Narrative, B-C for Checklist).',
        humanOversight: saw('B-N.2b', { pauseAndStop: true, windowDays: 30, byRules: { blocked: 4, paused: 1, stopped: 0 }, byPeople: { paused: 2, stopped: 0, resumed: 2 }, signoffs: 1, signoffsWithExceptions: 1 }, { lowerBound: LOWER }),
        evidence: told('B-C.3', [{ agentId: 'claims-intake', evidence: [{ name: 'Claims AI policy', where: 'page 4' }] }], { note: 'Your pointers to documents. WhiteRoom does not read them.' }),
        materialChange: saw('B-N.7', { changeDetection: true, agentsWatched: 1, agentsChanged: [], agentsWithGaps: [] }, { lowerBound: LOWER }),
        unsanctionedUse: saw('B-N.8a', { agentsSeenCalling: 2, seenNotRegistered: ['triage-bot'], callsWithNoAgentName: 0, oneKeyPerAgent: 'enforce' }, { lowerBound: LOWER, note: 'AI use routed through WhiteRoom. Use that goes around it isn’t seen.' }),
        sensitiveData: saw('B-N.8b', { rulesOn: true, rules: [] }, { note: 'Rules on models, keywords, deletions and where tools can send data.' }),
      },
      exhibitC: {
        note: 'One form per agent you marked in use and rated High, or marked with direct consumer or material financial impact.',
        forms: [{
          agentId: 'claims-intake',
          why: ['high_risk', 'consumer_impact', 'financial_impact'],
          models: saw('C.1', [{ provider: 'anthropic', requested: 'sample-model', answered: 'sample-model', calls: 412, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T14:00:00.000Z' }]),
          purpose: told('C.2', 'Reads new claims and drafts a first decision for a person to check.'),
          modelType: saw('C.3', 'generative', { note: 'Generative models called through WhiteRoom.' }),
          implementedOn: none('C.4', 'WhiteRoom doesn’t keep implementation dates.'),
          development: saw('C.5', { thirdParty: ['anthropic'] }, { note: 'The model providers this agent called through WhiteRoom.' }),
          acquisition: none('C.6', 'How the model was bought or built isn’t seen by WhiteRoom.'),
          changes: saw('C.7', null, { note: 'Changes since sign-off, and calls not yet checked.' }),
          guardrails: saw('C.8', { rulesOn: true, rules: [{ id: 'rule_sample_1', type: 'tool_block', mode: 'enforce', response: 'block', version: 2 }], tools: [{ tool: 'deny_claim', guards: ['tool_block'] }], actedInWindow: { blocked: 4, paused: 1, stopped: 0 } }, { lowerBound: LOWER }),
          guardrailExceptions: told('C.8', [{ reviewId: 'rv_sample_1', signoffId: 'so_sample_1', exceptions: [{ rowId: 'ins.send', reason: 'Send rule added next sprint.', owner: 'Sample owner', endsOn: '2027-01-15' }] }], { note: 'Exceptions your reviewers wrote at sign-off.' }),
          decisionRole: told('C.9', 'augments'),
          testing: saw('C.10', [{ reviewId: 'rv_sample_1', runId: 'run_sample_1', endedAt: '2026-12-01T10:00:00.000Z', verdict: 'passed', testVersion: 3, adapterKind: null }]),
          lastTested: told('C.11', { on: '2026-11-28', what: 'Claims replay on 50 sample claims' }),
          financialStatements: none('C.12', 'Effects on financial statements aren’t seen by WhiteRoom.'),
          lawReview: saw('C.13', [{ reviewId: 'rv_sample_1', outcome: 'approved_with_exceptions', signedAt: '2026-12-02T10:00:00.000Z', signer: 'user:sample', role: 'owner', packVersion: 1, exceptions: 1 }]),
          regulatoryActions: none('C.14', 'Regulatory actions aren’t seen by WhiteRoom.'),
        }],
      },
      exhibitD: {
        partial: true,
        note: 'Only the data types you labeled each tool with. How the model uses the data and where it comes from aren’t covered.',
        agents: ['claims-intake'],
        rows: dRows,
        use: none('D.col.2', 'How each model uses the data isn’t seen by WhiteRoom.'),
        internalSource: none('D.col.3', 'Whether the data is internal isn’t seen by WhiteRoom.'),
        thirdPartySource: none('D.col.4', 'Third-party data sources aren’t seen by WhiteRoom.'),
      },
    },
    signature: {
      kind: 'industry_export', schema: 1, signedAt: '2026-12-05T15:00:01.000Z',
      signature: 'c2FtcGxlLXNpZ25hdHVyZS1ub3QtcmVhbA==', algorithm: 'ed25519',
      publicKey: 'c2FtcGxlLXB1YmxpYy1rZXktbm90LXJlYWw=', ephemeralKey: false,
    },
  };
}

/** The panel's states for /dev/industry?export=<name>. */
export const EXPORT_STATES: Record<string, () => ExamExportState> = {
  idle: () => ({ kind: 'idle' }),
  busy: () => ({ kind: 'busy' }),
  done: () => ({ kind: 'done', signed: sampleSignedExport(true) }),
  reviewed: () => ({ kind: 'done', signed: sampleSignedExport(false) }),
  'left-out': () => ({ kind: 'done', signed: sampleSignedExport(true), leftOut: { count: 2, ids: ['policy-helper', 'quote-assist'] } }),
  changed: () => ({ kind: 'refused', refusal: exportRefusal(409, { reason: 'register_changed', detail: ['claims-intake', 'policy-helper'] }) }),
  'where-changed': () => ({ kind: 'refused', refusal: exportRefusal(409, { reason: 'where_changed', detail: ['claims-intake'] }) }),
  'too-many': () => ({ kind: 'refused', refusal: exportRefusal(413, { reason: 'export_too_large', detail: ['agents'] }) }),
  'too-big': () => ({ kind: 'refused', refusal: exportRefusal(413, { reason: 'export_too_large', detail: ['bytes'] }) }),
  running: () => ({ kind: 'refused', refusal: exportRefusal(429, { reason: 'export_busy' }) }),
  'timed-out': () => ({ kind: 'refused', refusal: exportRefusal(503, { reason: 'export_timed_out' }) }),
  unreadable: () => ({ kind: 'refused', refusal: exportRefusal(400, { reason: 'bad_entry', error: 'entries[1]: v must be 1.', detail: ['policy-helper'] }) }),
};

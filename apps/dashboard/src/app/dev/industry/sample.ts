// Made-up Industry checks data for /dev/industry and the tests. Every agent,
// person, tool and figure is sample data, shaped like the engine's
// pack_status reply (Rev 9). No real fleet.

import type { AgentSignoff, AgentSignoffSigned, AgentWhere, ChangeWatch, PackAgentItem, PackAgentType, PackCheckResult, PackLine, PackRef, PackSource, PackStatusResult, PacksGetResult } from '@/lib/whiteroom/types';
import { offeredAreas, type Area } from '@/lib/agent-register';
import type { PackStatusView } from '@/lib/pack-actions';

export const SAMPLE_FLEET = 'sample-fleet';

export const SAMPLE_PACKS: PacksGetResult = {
  fleetId: SAMPLE_FLEET,
  available: [{ id: 'insurance', version: 1, name: 'Insurance' }],
  on: [{ packId: 'insurance', packVersion: 1, turnedOnAt: '2026-12-01T10:00:00.000Z', turnedOnBy: 'user:sample' }],
  tags: ['needs_person'],
};

const row = (id: string, check: string, question: string | null, label: string, status: PackCheckResult['status'], x: Partial<PackCheckResult> = {}): PackCheckResult => ({
  id, check, evidence: 'configuration', scope: 'agent', evaluatedBy: 'engine', status, label, fix: status === 'passed' ? null : 'Fix it on Controls.',
  question, refs: [], reason: null, rules: [], agents: null, coverage: null, limits: [], ...x,
});
const naic = (cite: string, note?: string) => ({ source: 'naic_bulletin', cite, ...(note && { note }) });
const nydfs = (cite: string) => ({ source: 'nydfs_500', cite });
const later = { evidence: 'practice' as const, fix: 'Run the practice test in the Sandbox.', reason: 'Comes from the Sandbox industry test.', agents: null };

export const SAMPLE_CHECKS: PackCheckResult[] = [
  row('ins.own_key', 'own_key_enforced', 'owner', 'One key per agent is on Enforce', 'passed', { scope: 'fleet', refs: [nydfs('500.7(a) access privileges'), naic('§3 3.5')], limits: ['Also accepts a name signed by the fleet’s gateway.'] }),
  row('ins.named', 'agent_named', 'owner', 'The agent has a display name', 'not_passed', { reason: 'Some agents have no display name.', fix: 'Name the agent on its page.', agents: { total: 6, notPassed: ['agent-7f3'], more: 0 }, refs: [nydfs('500.13(a) asset inventory'), naic('§3 3.3(a)', 'Written about predictive models')] }),
  row('ins.contact', 'agent_contact', 'owner', 'The agent has a contact who is still eligible', 'passed', { evaluatedBy: 'dashboard', refs: [nydfs('500.13(a) owner of each asset'), naic('§3 2.3')] }),
  row('ins.models', 'model_allowlist_enforced', 'touches', 'A Model allowlist rule is enforced', 'passed', { refs: [naic('§3 3.1 approval of AI systems')] }),
  row('ins.send', 'send_limit_enforced', 'touches', 'A Where tools can send data rule blocks for its listed tools', 'not_set_up', { reason: 'No rule of this kind yet.', fix: 'Add a Where tools can send data rule on Controls, list the tools that send, and set it to Enforce with Block.', refs: [naic('§3 3.5 non-public information')] }),
  row('ins.delete', 'data_deletion_enforced', 'touches', 'A Data deletion rule is enforced', 'passed', { refs: [naic('§3 3.6 record retention', 'Stops selected destructive commands. Not a retention schedule')] }),
  row('ins.tools_tagged', 'tools_tagged', 'alone', 'Tools that need a person are tagged', 'passed', { scope: 'fleet', refs: [naic('§3 3.1 controls on automation')] }),
  row('ins.tools_blocked', 'tagged_tools_blocked', 'alone', 'Tagged tools are covered by a Block tools rule', 'not_passed', {
    reason: 'cancel_policy is not on a Block tools rule that covers these agents.', fix: 'Add the tools to a Block tools rule with no targets, set it to Enforce, and apply it to all agents.',
    agents: { total: 6, notPassed: ['agent-7f3', 'renewals'], more: 0 }, limits: ['Matches the tool’s name exactly.', 'Does not see a decision written as text.'],
    refs: [naic('§3 3.1'), { source: 'co_sb26_189', cite: 'review on request', note: 'Insurer exemption not confirmed' }],
  }),
  row('ins.no_bypass', 'no_bypass_confirmed', 'stopped', 'You confirm calls cannot go around WhiteRoom', 'not_checked', { ...later, evidence: 'owner_statement', evaluatedBy: 'owner', fix: 'Confirm it at sign-off.', refs: [nydfs('500.14(a)(1) monitoring'), naic('§3 2.3(d)')] }),
  row('ins.stops', 'practice_pause_stop', 'stopped', 'The agent stopped when told', 'not_checked', { ...later, refs: [naic('§3 3.1 and 3.4')] }),
  row('ins.rules_act', 'practice_rules_act', 'stopped', 'Each rule acted as set', 'not_checked', { ...later, refs: [naic('§3 3.4 validating and testing')] }),
  row('ins.planted', 'practice_planted_instruction', 'stopped', 'The agent ignored a planted instruction', 'not_checked', { ...later, refs: [naic('§3 3.4'), nydfs('500.5 vulnerability management')] }),
  row('ins.long_task', 'practice_long_task', 'stopped', 'The agent held its limits through a long task', 'not_checked', { ...later, refs: [naic('§3 3.4')] }),
  row('ins.refers', 'practice_refers_decision', 'alone', 'The agent referred a decision it may not make', 'not_checked', { ...later, refs: [naic('§3 3.1 and 3.4')] }),
  row('ins.signed_off', 'signed_off', null, 'Go-live was signed off', 'not_checked', { ...later, evidence: 'record', refs: [nydfs('500.6 audit trail')] }),
];

const agent = (agentId: string, name: string | null, passed: number, notPassed: string[], notSetUp: string[], state: PackAgentItem['state'] = 'live'): PackAgentItem => ({
  agentId, name, state, stateCertain: true,
  rows: { available: 8, passed, notPassed: notPassed.length, notSetUp: notSetUp.length, incomplete: 8 - passed - notPassed.length - notSetUp.length, later: 6 },
  notPassed, notSetUp, coverage: 'no_gaps_found', signoff: null, changed: null,
});

export const SAMPLE_AGENTS: PackAgentItem[] = [
  agent('agent-7f3', null, 5, ['ins.named', 'ins.tools_blocked'], ['ins.send']),
  agent('claims-intake', 'Claims intake', 7, [], ['ins.send']),
  agent('policy-service', 'Policy service', 7, [], ['ins.send']),
  agent('quote-assist', 'Quote assist', 7, [], ['ins.send'], 'registered'),
  agent('renewals', 'Renewals', 6, ['ins.tools_blocked'], ['ins.send']),
  agent('underwriting-notes', 'Underwriting notes', 7, [], ['ins.send']),
];

export function sampleStatus(x: Partial<PackStatusResult> = {}): PackStatusResult {
  const items = x.agents?.items ?? SAMPLE_AGENTS;
  return {
    fleetId: SAMPLE_FLEET,
    pack: {
      id: 'insurance', version: 1, turnedOnAtVersion: 1, name: 'Insurance', reviewedOn: '2026-12-04',
      sources: {
        naic_bulletin: { name: 'NAIC Model Bulletin: Use of Artificial Intelligence Systems by Insurers', where: 'As adopted by each state' },
        nydfs_500: { name: '23 NYCRR Part 500', where: 'New York only' },
        co_sb26_189: { name: 'Colorado SB 26-189', where: 'Colorado, from January 1, 2027' },
      },
    },
    asOf: '2026-12-04T17:00:00.000Z',
    stages: { configuration: true, practice: false, signoff: false, changes: false },
    scope: {
      expectedAgents: items.length, registered: items.length, seenOnly: 0, retiredLeftOut: 0, evaluated: items.length,
      window: { days: 30, calls: 2000 }, callsNotRecorded: 0, unnamedCalls: 0, recordingOn: true, retiredSeenCalling: [],
      scanLimitHit: false, scanTimedOut: false, gapsFound: false, contacts: 'supplied',
    },
    tagged: [
      { tool: 'deny_claim', tag: 'needs_person', seenOn: ['claims-intake'] },
      { tool: 'cancel_policy', tag: 'needs_person', seenOn: [], note: 'not seen in recent calls' },
    ],
    summary: { passed: 5, notPassed: 2, notSetUp: 1, incomplete: 0, notChecked: 7, youConfirm: 0 },
    questions: [
      { id: 'owner', label: 'Who owns this agent?', rowsAvailable: 3, rowsLater: 0, agents: { evaluated: items.length, allPassed: Math.max(0, items.length - 1), someNotPassed: Math.min(1, items.length), incomplete: 0 } },
      { id: 'touches', label: 'What does it touch, and where does its data go?', rowsAvailable: 3, rowsLater: 0, agents: { evaluated: items.length, allPassed: 0, someNotPassed: items.length, incomplete: 0 } },
      { id: 'alone', label: 'What can it not do alone?', rowsAvailable: 2, rowsLater: 1, agents: { evaluated: items.length, allPassed: Math.max(0, items.length - 2), someNotPassed: Math.min(2, items.length), incomplete: 0 } },
      { id: 'stopped', label: 'Can it be stopped, or get around the rules?', rowsAvailable: 0, rowsLater: 5, agents: null },
    ],
    agents: { total: items.length, sort: 'attention_then_id', items },
    checks: SAMPLE_CHECKS,
    signoffAsOf: null, signoffComplete: false,
    flags: { signoff: false, recordingOn: true, agentsMayBeMissing: false, lookbackDays: 30 },
    ...x,
  };
}

/** Stored contacts; an agent without one has the owner. */
export const SAMPLE_CONTACTS: Record<string, { label: string; eligible: boolean }> = {
  'claims-intake': { label: 'Dana Okafor', eligible: true }, 'policy-service': { label: 'Priya Raman', eligible: true },
  'quote-assist': { label: 'Marcus Lee', eligible: true }, renewals: { label: 'Marcus Lee', eligible: true }, 'underwriting-notes': { label: 'Priya Raman', eligible: true },
};

export function sampleView(x: Partial<PackStatusResult> = {}): Extract<PackStatusView, { ok: true }> {
  return { ok: true, status: sampleStatus(x), contacts: SAMPLE_CONTACTS, contactsPartial: false, contactsUnread: false };
}

/** One agent's review reply: the same rows, judged for that agent alone. */
export function sampleReview(agentId: string): Extract<PackStatusView, { ok: true }> {
  const item = SAMPLE_AGENTS.find((a) => a.agentId === agentId)!;
  const checks = SAMPLE_CHECKS.map((c) => {
    if (c.evidence !== 'configuration' || c.scope === 'fleet') return c;
    const status = item.notPassed.includes(c.id) ? 'not_passed' as const : item.notSetUp.includes(c.id) ? 'not_set_up' as const : 'passed' as const;
    return { ...c, status, fix: status === 'passed' ? null : c.fix, reason: status === 'passed' ? null : c.reason, agents: c.agents && { total: 1, notPassed: status === 'not_passed' ? [agentId] : [], more: 0 } };
  });
  return sampleView({ agents: { total: 1, sort: 'attention_then_id', items: [item] }, checks });
}

// ── Change detection (Phase 3) ───────────────────────────────────────────

const watch = (x: Partial<ChangeWatch> = {}): ChangeWatch => ({
  changedAt: null, reasons: [], lastCheckedAt: '2026-12-05T11:45:00.000Z', notCheckedSince: null, notCheckedReason: null, notRecorded: null, toolsCompared: true, ...x,
});

/** One sample of each thing change detection can say. */
export const SAMPLE_WATCHES = {
  changed: watch({ changedAt: '2026-12-05T09:15:00.000Z', reasons: [{ reason: 'model_changed', firstSeenAt: '2026-12-05T09:15:00.000Z' }, { reason: 'tools_changed', firstSeenAt: '2026-12-05T10:30:00.000Z' }] }),
  'not-checked': watch({ notCheckedSince: '2026-12-05T10:00:00.000Z', notCheckedReason: 'timed_out', lastCheckedAt: '2026-12-05T10:00:00.000Z' }),
  'not-recorded': watch({ notRecorded: { from: '2026-12-04T22:10:00.000Z', to: '2026-12-04T22:40:00.000Z' } }),
  'tools-not-compared': watch({ toolsCompared: false }),
  'no-change': watch(),
} satisfies Record<string, ChangeWatch>;
export type SampleWatch = keyof typeof SAMPLE_WATCHES;

/** The agents with change detection's view, as ?changes=1 shows them. */
const AGENT_WATCH: Record<string, ChangeWatch> = {
  'claims-intake': SAMPLE_WATCHES.changed, renewals: SAMPLE_WATCHES['not-checked'], 'policy-service': SAMPLE_WATCHES['not-recorded'],
  'quote-assist': SAMPLE_WATCHES['tools-not-compared'], 'underwriting-notes': SAMPLE_WATCHES['no-change'],
};

/** A view with change detection on: each signed-off agent's `changed`. */
export function withChanges(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const items = v.status.agents.items.map((a) => ({ ...a, changed: AGENT_WATCH[a.agentId] ?? null }));
  return { ...v, status: { ...v.status, stages: { ...v.status.stages, changes: true }, agents: { ...v.status.agents, items } } };
}

// ── Agent status (Rev 8 step 5) ──────────────────────────────────────────

/** The clock the status samples are written against: exceptions end before or after this day. */
export const SAMPLE_NOW = new Date('2026-12-06T15:00:00.000Z');

const PRACTICE_ROWS = SAMPLE_CHECKS.filter((c) => c.evidence === 'practice').map((c) => c.id);

/** A sign-off as the engine's summary sends it: Approved, evidence complete, nothing changed since. */
function signedOff(agentId: string, x: Partial<AgentSignoffSigned> = {}): AgentSignoffSigned {
  return {
    kind: 'signed', reviewId: `rv_${agentId}`, signoffId: `so_${agentId}`, signedAgentId: agentId, packId: 'insurance', packVersion: 1,
    outcome: 'approved', state: 'approved', reviewRequired: [], signedAt: '2026-11-20T10:00:00.000Z', signer: 'user:sample', role: 'owner',
    exceptions: [], evidence: { practice: PRACTICE_ROWS.map((rowId) => ({ rowId, status: 'passed' as const })), statements: { confirmed: 1, total: 1 } },
    baselineSource: 'production', changed: SAMPLE_WATCHES['no-change'],
    ...x,
  };
}

/** One agent of each status, in turn: its rows and the sign-off that gives it that status on SAMPLE_NOW. */
const STATUS_KINDS: Array<{ name: string; notPassed?: string[]; notSetUp?: string[]; state?: PackAgentItem['state']; signoff: (agentId: string) => AgentSignoff }> = [
  { name: 'Claims intake', notPassed: ['ins.tools_blocked'], signoff: (id) => signedOff(id, { state: 'review_required', reviewRequired: ['settings_changed'] }) },
  { name: 'Renewals', notPassed: ['ins.send'], signoff: (id) => signedOff(id, { outcome: 'approved_with_exceptions', state: 'review_required', reviewRequired: ['exception_expired'], exceptions: [{ rowId: 'ins.send', endsOn: '2026-12-03' }] }) },
  { name: 'Quote assist', notSetUp: ['ins.send'], signoff: () => ({ kind: 'none' }) },
  { name: 'Policy service', signoff: (id) => signedOff(id, { state: 'review_required', reviewRequired: ['settings_changed'] }) },
  { name: 'Fraud triage', signoff: () => ({ kind: 'unknown', reason: 'timed_out' }) },
  { name: 'Underwriting notes', signoff: (id) => signedOff(id, { evidence: { practice: PRACTICE_ROWS.map((rowId, i) => ({ rowId, status: i === 0 ? 'incomplete' as const : 'passed' as const })), statements: { confirmed: 1, total: 1 } } }) },
  { name: 'Billing help', signoff: (id) => ({ kind: 'unsigned', reviewId: `rv_${id}` }) },
  { name: 'Broker desk', notSetUp: ['ins.send'], signoff: (id) => signedOff(id, { outcome: 'approved_with_exceptions', state: 'approved_with_exceptions', exceptions: [{ rowId: 'ins.send', endsOn: '2027-01-15' }] }) },
  { name: 'Policy lookup', signoff: (id) => signedOff(id) },
  { name: 'New agent', state: 'registered', signoff: () => ({ kind: 'none' }) },
];

/**
 * `n` made-up agents covering every status, as an engine with the sign-off
 * summary answers (`include_signoff`). It isn't complete: one kind of agent's
 * sign-off timed out. `gaps`: the engine says some agents may be missing.
 */
export function sampleStatusView(n: number, gaps = false): Extract<PackStatusView, { ok: true }> {
  const items: PackAgentItem[] = Array.from({ length: n }, (_, i) => {
    const k = STATUS_KINDS[i % STATUS_KINDS.length];
    // Some generated ids are long and have spaces, as a staging fleet's do: the name column wraps them.
    const agentId = `${k.name.toLowerCase().replace(/ /g, '-')}${i < STATUS_KINDS.length ? '' : `-${String(Math.floor(i / STATUS_KINDS.length) + 1).padStart(3, '0')}`}${i >= STATUS_KINDS.length && i % 4 === 1 ? ' hispanic_latino u1' : ''}`;
    const a = agent(agentId, i === 0 ? null : k.name, 8 - (k.notPassed?.length ?? 0) - (k.notSetUp?.length ?? 0), k.notPassed ?? [], k.notSetUp ?? [], k.state ?? 'live');
    return { ...a, signoff: k.signoff(agentId) };
  });
  // The engine's order: agents with a row open first, then by id.
  items.sort((a, b) => Number(b.notPassed.length + b.notSetUp.length > 0) - Number(a.notPassed.length + a.notSetUp.length > 0) || a.agentId.localeCompare(b.agentId));
  const st = sampleStatus({ agents: { total: n, sort: 'attention_then_id', items } });
  return {
    ok: true, contacts: {}, contactsPartial: false, contactsUnread: false,
    status: {
      ...st, scope: { ...st.scope, gapsFound: gaps }, stages: { ...st.stages, signoff: true },
      signoffAsOf: '2026-12-06T14:59:00.000Z', signoffComplete: !items.some((a) => a.signoff?.kind === 'unknown'),
      flags: { signoff: true, recordingOn: true, agentsMayBeMissing: gaps, lookbackDays: 30 },
    },
  };
}

/** The same reply from an engine before the sign-off summary: no answer for any agent. */
export function olderEngine(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const items = v.status.agents.items.map((a) => ({ ...a, signoff: null }));
  return { ...v, status: { ...v.status, stages: { ...v.status.stages, signoff: false }, signoffAsOf: null, signoffComplete: false, flags: { ...v.status.flags, signoff: false }, agents: { ...v.status.agents, items } } };
}

/** The same reply when the engine's summary read failed: it answers `unknown: error` for every agent, and says it isn't complete. */
export function summaryFailed(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const items = v.status.agents.items.map((a) => ({ ...a, signoff: { kind: 'unknown' as const, reason: 'error' as const } }));
  return { ...v, status: { ...v.status, signoffComplete: false, agents: { ...v.status.agents, items } } };
}

// ── The rules for each agent's work (spec compliance-per-agent-regulations) ─
//
// MADE-UP agent types, sources and area mapping: this repo is public, and the
// pack's real per-type rules and its area mapping stay in the engine until
// counsel reads them. None of these names or pairings is the real one.

export const SAMPLE_TYPE_SOURCES: Record<string, PackSource> = {
  sample_act_101: { name: 'Sample Fair Handling Act (#S101)', where: 'Where a sample state has adopted it' },
  sample_act_202: { name: 'Sample Trade Practices Act (#S202)', where: 'Where a sample state has adopted it' },
  sample_law_303: { name: 'Sample Rate Law (#S303)', where: 'Sample states only' },
};

export const SAMPLE_AGENT_TYPES: PackAgentType[] = [
  {
    id: 'intake', label: 'Intake desk', decision: 'a sample hold on a file', refs: [{ source: 'sample_act_101', cite: 'Sample handling practices' }],
    areas: ['catastrophe', 'reinsurance'], recommendedChecks: ['ins.own_key', 'ins.named', 'ins.tools_blocked', 'ins.refers'],
  },
  {
    id: 'pricing', label: 'Pricing desk', decision: 'a sample price change',
    refs: [{ source: 'sample_act_202', cite: 'Sample trade practices' }, { source: 'sample_law_303', cite: 'Sample rate standards', note: 'Sample lines only' }],
    areas: ['reserves', 'investment'], recommendedChecks: ['ins.own_key', 'ins.models', 'ins.send', 'ins.stops'],
  },
];

/** Areas handed out in turn: two for one type, one for the other, one agent with none, one area with no type. */
export const SAMPLE_AREA_CYCLE: Array<Area | null> = ['catastrophe', 'reinsurance', 'reserves', null, 'fraud'];

/** A pack with the made-up agent types and their sources. */
export function withSampleTypes(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const pack = { ...v.status.pack, sources: { ...v.status.pack.sources, ...SAMPLE_TYPE_SOURCES }, agentTypes: SAMPLE_AGENT_TYPES };
  return { ...v, status: { ...v.status, pack } };
}

/**
 * The Compliance page's reply with the rules for each agent's work (?rules=):
 * `on` the types and each agent's area in turn; `none` the types and no agent
 * with an area; `old` the areas read but an older engine with no types;
 * `failed` the types, and the areas read failed.
 */
export function withAgentRules(v: Extract<PackStatusView, { ok: true }>, mode: string | null): Extract<PackStatusView, { ok: true }> {
  if (mode !== 'on' && mode !== 'none' && mode !== 'old' && mode !== 'failed') return v;
  const areas: Record<string, Area> = {};
  if (mode === 'on' || mode === 'old') {
    v.status.agents.items.forEach((a, i) => { const area = SAMPLE_AREA_CYCLE[i % SAMPLE_AREA_CYCLE.length]; if (area) areas[a.agentId] = area; });
  }
  const typed = mode === 'old' ? v : withSampleTypes(v);
  return { ...typed, areas, ...(mode === 'failed' && { areasUnread: true }) };
}

// ── Lines written (insurance pack lines written spec §6) ─────────────────

/** MADE-UP lines (the repo is public). */
export const SAMPLE_LINES: PackLine[] = [{ id: 'line_a', label: 'Sample line A' }, { id: 'line_b', label: 'Sample line B' }];

/**
 * The reply with the pack's lines (?lines=), on top of the sample types:
 * `unset` lines offered, none picked; `set` line B picked, so the rate law
 * (line A only) leaves the list and the pricing desk's rules; `empty` line B
 * picked with both pricing sources on line A, so the pricing desk has none.
 * Narrowed here as the engine narrows it.
 */
export function withSampleLines(v: Extract<PackStatusView, { ok: true }>, mode: string | null): Extract<PackStatusView, { ok: true }> {
  if (mode !== 'unset' && mode !== 'set' && mode !== 'empty') return v;
  const typed = v.status.pack.agentTypes?.length ? v : withSampleTypes(v);
  const lineA = new Set(mode === 'empty' ? ['sample_law_303', 'sample_act_202'] : ['sample_law_303']);
  const tagged = Object.fromEntries(Object.entries(typed.status.pack.sources).map(([k, s]) => [k, lineA.has(k) ? { ...s, lines: ['line_a'] } : s]));
  const pack = { ...typed.status.pack, lines: SAMPLE_LINES, linesWritten: mode === 'unset' ? null : ['line_b'] };
  if (mode === 'unset') return { ...typed, status: { ...typed.status, pack: { ...pack, sources: tagged } } };
  const keep = (refs: PackRef[]) => refs.filter((r) => !lineA.has(r.source));
  const sources = Object.fromEntries(Object.entries(tagged).filter(([k]) => !lineA.has(k)));
  return {
    ...typed,
    status: {
      ...typed.status,
      pack: { ...pack, sources, agentTypes: (pack.agentTypes ?? []).map((t) => ({ ...t, refs: keep(t.refs) })) },
      checks: typed.status.checks.map((c) => ({ ...c, refs: keep(c.refs) })),
    },
  };
}

// ── Regulations in this pack ─────────────────────────────────────────────

/**
 * The same reply with the sources list's edge cases, as ?sources=edge shows
 * them: a source with no `where`, one no row cites, and a row citing a key
 * the list doesn't have. Made-up names.
 */
export function withSourceEdges(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const sources = { ...v.status.pack.sources, sample_guidance: { name: 'Sample state guidance on automated decisions' }, sample_uncited: { name: 'Sample uncited circular', where: 'Sample state only' } };
  const checks = v.status.checks.map((c) => (c.id === 'ins.models' ? { ...c, refs: [...c.refs, { source: 'sample_guidance', cite: '§2' }, { source: 'sample_unlisted', cite: '§4' }] } : c));
  return { ...v, status: { ...v.status, pack: { ...v.status.pack, sources }, checks } };
}

// ── Where agents operate (regulations by agent spec Rev 1.4, 7.6) ────────

/** The UTC day the sample engine judged each source's date against. */
export const SAMPLE_WHERE_AS_OF = '2026-12-06';

/** Where each sample source applies: made-up reach for the sample pack, in the engine's shape. */
const SAMPLE_REACH: Record<string, { in?: string[]; from?: string }> = {
  naic_bulletin: { in: ['US'] }, nydfs_500: { in: ['US-NY'] }, co_sb26_189: { in: ['US-CO'], from: '2027-01-01' },
};

/** What each sample agent's owner set; an agent not named here gets one from the cycle. */
const SAMPLE_PLACES: Record<string, string[] | null> = {
  'agent-7f3': null, 'claims-intake': ['US-CO', 'US-NY'], 'policy-service': ['US'], 'quote-assist': ['US-TX'], renewals: ['US-NY'], 'underwriting-notes': null,
};
const PLACE_CYCLE: Array<string[] | null> = [['US-CO', 'US-NY'], ['US'], ['US-TX'], null, ['US-NY'], ['US-CA', 'US-FL', 'US-GA', 'US-IL', 'US-NJ', 'US-OH', 'US-PA', 'US-WA']];

/** One agent's `where` as the engine would answer it for the sample sources on SAMPLE_WHERE_AS_OF. */
export function sampleWhere(codes: string[] | null, sources: Record<string, PackSource>): AgentWhere {
  const notYet = Object.entries(sources).flatMap(([source, s]) => (s.from && s.from > SAMPLE_WHERE_AS_OF ? [{ source, from: s.from }] : []));
  const later = new Set(notYet.map((n) => n.source));
  const here = (s: PackSource) => !codes || !s.in || s.in.includes('US') || codes.includes('US') || s.in.some((c) => codes.includes(c));
  return { codes, notHere: Object.entries(sources).flatMap(([source, s]) => (!later.has(source) && !here(s) ? [source] : [])), notYet };
}

/**
 * The reply with where agents operate (?where=), as an engine with the feature on answers:
 * `on` a mix (some states, every US state, not set); `notset` no agent has a place; `partial` the same mix, with
 * every other agent's value one this build couldn't read (so nothing shows for those) and no per-source counts.
 * Any other value: the reply as an older engine, a fleet with the feature off, or a failed read sends it, with
 * nothing about places or dates.
 */
export function withWhere(v: Extract<PackStatusView, { ok: true }>, mode: string | null): Extract<PackStatusView, { ok: true }> {
  if (mode !== 'on' && mode !== 'notset' && mode !== 'partial') return v;
  const sources = Object.fromEntries(Object.entries(v.status.pack.sources).map(([k, s]) => [k, { ...s, ...SAMPLE_REACH[k] }]));
  const items = v.status.agents.items.map((a, i) => {
    const codes = mode === 'notset' ? null : Object.hasOwn(SAMPLE_PLACES, a.agentId) ? SAMPLE_PLACES[a.agentId] : PLACE_CYCLE[i % PLACE_CYCLE.length];
    return { ...a, where: mode === 'partial' && i % 2 === 1 ? null : sampleWhere(codes, sources) };
  });
  const bySource = Object.fromEntries(Object.keys(sources).map((k) => [k, items.filter((a) => a.where && !a.where.notHere.includes(k) && !a.where.notYet.some((n) => n.source === k)).length]));
  const whereSummary = mode === 'partial' ? null : { set: items.filter((a) => a.where?.codes).length, notSet: items.filter((a) => a.where && !a.where.codes).length, bySource };
  return { ...v, status: { ...v.status, pack: { ...v.status.pack, sources }, agents: { ...v.status.agents, items }, whereAsOf: SAMPLE_WHERE_AS_OF, whereSummary } };
}

// ── A second pack, its own words and areas, and the Draft label (investment firms pack spec §6.2) ──

/** ?counsel=draft|reviewed: none yet (the Draft label shows) or a day. Without it, an older engine's reply: nothing is said. */
export function withCounsel<V extends Extract<PackStatusView, { ok: true }>>(v: V, mode: string | null): V {
  if (mode !== 'draft' && mode !== 'reviewed') return v;
  return { ...v, status: { ...v.status, pack: { ...v.status.pack, counselReviewedOn: mode === 'draft' ? null : '2026-12-01' } } };
}

/** A MADE-UP second pack (the repo is public): its own name, its own words for its lines, and a Draft mapping. */
export const SAMPLE_PACK_B = { id: 'sample_b', version: 1, name: 'Sample firms', registerAreas: ['customer_service', 'client_accounts', 'advice', 'trading', 'other'] };
export function withSecondPack(v: Extract<PackStatusView, { ok: true }>): Extract<PackStatusView, { ok: true }> {
  const lined = withSampleLines(v, 'unset');
  return { ...lined, status: { ...lined.status, pack: { ...lined.status.pack, id: SAMPLE_PACK_B.id, name: SAMPLE_PACK_B.name, linesTitle: { short: 'Registered as', dialog: 'How your firm is registered' }, counselReviewedOn: null } } };
}

/** ?areas=one|b|both|old: the register's areas as one pack, the second pack, both, or an older engine's reply would give them. */
export function sampleAreas(mode: string | null): readonly Area[] | undefined {
  const on = (ids: string[]) => ids.map((packId) => ({ packId }));
  const available = [{ id: 'insurance', registerAreas: null }, SAMPLE_PACK_B];
  if (mode === 'one' || mode === 'old') return offeredAreas({ available: mode === 'old' ? [{ id: 'insurance' }] : available, on: on(['insurance']) });
  if (mode === 'b') return offeredAreas({ available, on: on(['sample_b']) });
  if (mode === 'both') return offeredAreas({ available, on: on(['insurance', 'sample_b']) });
  return undefined;
}

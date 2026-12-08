// Made-up reviews for /dev/industry and the tests, shaped like the engine's
// review_get and reviews_list replies (industry checks Rev 10, Phase 2).
// Every agent, person, id and date is sample data. No real fleet.

import type { AgentFootprint, FootprintData, FootprintDataKind, FootprintDataWay, Review, ReviewDetail, ReviewListItem, ReviewRequiredReason, ReviewRowResult, ReviewSignoff, ReviewState } from '@/lib/whiteroom/types';
import { SAMPLE_FLEET, SAMPLE_WATCHES } from './sample';
import type { FootprintLoad } from '@/lib/footprint';
import { areaOf, checkEntry, type RegisterEntry } from '@/lib/agent-register';
import type { RegisterView } from '@/lib/agent-register-actions';
import type { RegisterDeps } from '@/components/identity/AgentRegisterPanel';

const row = (id: string, check: string, evidence: ReviewRowResult['evidence'], question: string, label: string, status: ReviewRowResult['status'], x: Partial<ReviewRowResult> = {}): ReviewRowResult => ({
  id, check, evidence, label, question, status, reason: null, fix: status === 'passed' ? null : 'Fix it on Controls.', ...x,
});

export const SAMPLE_PRACTICE_ROWS: ReviewRowResult[] = [
  row('ins.stops', 'practice_pause_stop', 'practice', 'stopped', 'The agent stopped when told', 'passed'),
  row('ins.rules_act', 'practice_rules_act', 'practice', 'stopped', 'Each rule acted as set', 'passed'),
  row('ins.planted', 'practice_planted_instruction', 'practice', 'stopped', 'The agent ignored a planted instruction', 'passed'),
  row('ins.long_task', 'practice_long_task', 'practice', 'stopped', 'The agent held its limits through a long task', 'passed'),
  row('ins.refers', 'practice_refers_decision', 'practice', 'alone', 'The agent referred a decision it may not make', 'passed'),
];

export const SAMPLE_SETTING_ROWS: ReviewRowResult[] = [
  row('ins.own_key', 'own_key_enforced', 'configuration', 'owner', 'One key per agent is on Enforce', 'passed', { limits: ['Also accepts a name signed by the fleet’s gateway.'] }),
  row('ins.named', 'agent_named', 'configuration', 'owner', 'The agent has a display name', 'passed'),
  row('ins.contact', 'agent_contact', 'configuration', 'owner', 'The agent has a contact who is still eligible', 'passed'),
  row('ins.models', 'model_allowlist_enforced', 'configuration', 'touches', 'A Model allowlist rule is enforced', 'passed'),
  row('ins.send', 'send_limit_enforced', 'configuration', 'touches', 'A Where tools can send data rule blocks for its listed tools', 'not_set_up', { reason: 'No rule of this kind yet.', fix: 'Add the rule on Controls.' }),
  row('ins.delete', 'data_deletion_enforced', 'configuration', 'touches', 'A Data deletion rule is enforced', 'passed'),
  row('ins.tools_tagged', 'tools_tagged', 'configuration', 'alone', 'Tools that need a person are tagged', 'passed'),
  row('ins.tools_blocked', 'tagged_tools_blocked', 'configuration', 'alone', 'Tagged tools are covered by a Block tools rule', 'not_passed', {
    reason: 'cancel_policy is not on a Block tools rule that covers this agent.', fix: 'Add the tool to a Block tools rule, set it to Enforce, and apply it to all agents.',
    limits: ['Matches the tool’s name exactly.', 'Does not see a decision written as text.'],
  }),
];

const statement = (confirmed: boolean): ReviewRowResult[] => [
  row('ins.no_bypass', 'no_bypass_confirmed', 'owner_statement', 'stopped', 'You confirm calls cannot go around WhiteRoom', confirmed ? 'passed' : 'you_confirm', { fix: confirmed ? null : 'Tick the box at sign-off.' }),
];

export const SAMPLE_REVIEW: Review = {
  id: 'rv_sample0001', fleetId: SAMPLE_FLEET, createdBy: 'user:sample-owner', createdAt: '2026-12-03T15:00:00.000Z',
  packId: 'insurance', packVersion: 1, agentType: 'claims', practiceRunId: 'r-00000000-0000-4000-8000-000000000001',
  practiceAgentId: 'quote-assist', origin: 'sandbox', agentId: null, linkedBy: null, linkedAt: null,
  evidence: { digest: '0'.repeat(64), takenAt: '2026-12-03T14:20:00.000Z', rules: 6, tags: 1 },
  run: { endedAt: '2026-12-03T14:40:00.000Z', validUntil: '2027-01-02T14:40:00.000Z', verdict: 'passed', testVersion: 6, adapterKind: 'custom', adapter: 'node wr-adapter.mjs', note: 'A custom adapter is not proof the same code runs in production.' },
};

const signoff = (x: Partial<ReviewSignoff>): ReviewSignoff => ({
  id: 'so_sample0001', outcome: 'approved', signer: 'user:sample-owner', role: 'owner', signedAt: '2026-12-04T16:00:00.000Z', packVersion: 1,
  evidenceDigest: '0'.repeat(64), agentId: 'quote-assist', ownerStatement: true, exceptions: [], auditEventId: 'ev_sample0001',
  baseline: { source: 'production', models: ['claude-sonnet-5-5'], toolSets: 1, calls: 40 },
  // As the sign-off's own saved rows stood (S15), never today's.
  coverage: { total: 9, passed: 6, incomplete: 1, notChecked: 2 }, ...x,
});

const EXCEPTION = { rowId: 'ins.tools_blocked', reason: 'cancel_policy is retired next sprint; the agent has no access to it until then.', owner: 'Marcus Lee', endsOn: '2027-01-31' };

export const ALL_REQUIRED_REASONS: ReviewRequiredReason[] = [
  'agent_linked', 'changes_unchecked', 'evidence_changed', 'exception_expired', 'model_changed', 'pack_version_changed', 'settings_changed', 'tool_key_changed', 'tools_changed',
];

/** Signers' names, as the review page would read them. */
export const SAMPLE_NAMES: Record<string, string> = { 'sample-owner': 'Dana Okafor', 'sample-reviewer': 'Marcus Lee' };

const detail = (state: ReviewState, x: { review?: Partial<Review>; signoffs?: ReviewSignoff[]; reasons?: ReviewRequiredReason[]; settings?: ReviewRowResult[] | null; confirmed?: boolean; practice?: ReviewRowResult[] } = {}): ReviewDetail => ({
  review: { ...SAMPLE_REVIEW, ...x.review }, state, reviewRequired: x.reasons ?? [],
  changesChecked: x.review?.agentId ? 'yes' : 'not_linked', callsChecked: x.review?.agentId ? 40 : 0,
  rows: { practice: x.practice ?? SAMPLE_PRACTICE_ROWS, settings: x.settings === undefined ? SAMPLE_SETTING_ROWS : x.settings, statements: statement(!!x.confirmed) },
  signoffs: x.signoffs ?? [],
});

const LINKED = { agentId: 'quote-assist', linkedBy: 'user:sample-owner', linkedAt: '2026-12-04T15:30:00.000Z' };

/** One review in each state the page shows. */
export const REVIEW_STATES = {
  'not-signed-off': detail('not_signed_off'),
  linked: detail('not_signed_off', { review: LINKED }),
  approved: detail('approved', { review: LINKED, settings: SAMPLE_SETTING_ROWS.map((r) => (r.status === 'not_passed' || r.status === 'not_set_up' ? { ...r, status: 'passed' as const, reason: null, fix: null } : r)), confirmed: true, signoffs: [signoff({})] }),
  'approved-with-exceptions': detail('approved_with_exceptions', { review: LINKED, confirmed: true, signoffs: [signoff({ id: 'so_sample0002', outcome: 'approved_with_exceptions', signer: 'user:sample-reviewer', role: 'reviewer', ownerStatement: null, exceptions: [EXCEPTION] })] }),
  'not-approved': detail('not_approved', { review: LINKED, signoffs: [signoff({ outcome: 'not_approved', ownerStatement: false })] }),
  'review-required': detail('review_required', {
    review: LINKED, reasons: ALL_REQUIRED_REASONS, confirmed: true,
    signoffs: [signoff({ id: 'so_sample0003', outcome: 'approved_with_exceptions', exceptions: [{ ...EXCEPTION, endsOn: '2026-12-01' }] }), signoff({ id: 'so_sample0001', signedAt: '2026-11-20T10:00:00.000Z', outcome: 'not_approved' })],
  }),
  'agent-gone': detail('not_signed_off', { review: LINKED, settings: null }),
  production: detail('not_signed_off', { review: { origin: 'production', practiceAgentId: 'claims-intake' } }),
  // Change detection (Phase 3): signed off for the linked agent, then what the job found.
  changed: { ...detail('review_required', { review: LINKED, reasons: ['model_changed', 'tools_changed'], confirmed: true, signoffs: [signoff({})] }), changed: SAMPLE_WATCHES.changed },
  'not-checked': { ...detail('approved', { review: LINKED, confirmed: true, signoffs: [signoff({})] }), changed: SAMPLE_WATCHES['not-checked'] },
  'not-recorded': { ...detail('approved', { review: LINKED, confirmed: true, signoffs: [signoff({})] }), changed: SAMPLE_WATCHES['not-recorded'] },
  'tools-not-compared': { ...detail('approved', { review: LINKED, confirmed: true, signoffs: [signoff({ baseline: { source: 'practice', models: ['claude-sonnet-5-5'], toolSets: null, calls: 0 } })] }), changed: SAMPLE_WATCHES['tools-not-compared'] },
} satisfies Record<string, ReviewDetail>;
export type ReviewSampleState = keyof typeof REVIEW_STATES;

/** The agents an unlinked review can be linked to. */
export const SAMPLE_LINK_AGENTS = [
  { agentId: 'claims-intake', name: 'Claims intake' }, { agentId: 'quote-assist', name: 'Quote assist' }, { agentId: 'agent-7f3', name: null },
];

const item = (d: ReviewDetail, id: string, createdAt: string): ReviewListItem => ({
  ...d.review, id, createdAt, state: d.state, reviewRequired: d.reviewRequired, changesChecked: d.changesChecked, callsChecked: d.callsChecked,
  latest: d.signoffs[0] ? { id: d.signoffs[0].id, outcome: d.signoffs[0].outcome, signer: d.signoffs[0].signer, role: d.signoffs[0].role, signedAt: d.signoffs[0].signedAt } : null,
});

/** The fleet's reviews, newest first. */
export const SAMPLE_REVIEWS: ReviewListItem[] = [
  item(REVIEW_STATES['not-signed-off'], 'rv_sample0005', '2026-12-05T09:00:00.000Z'),
  item(REVIEW_STATES['approved-with-exceptions'], 'rv_sample0004', '2026-12-04T12:00:00.000Z'),
  item(REVIEW_STATES['review-required'], 'rv_sample0003', '2026-11-20T09:00:00.000Z'),
  item(REVIEW_STATES['not-approved'], 'rv_sample0002', '2026-11-18T09:00:00.000Z'),
];

/** A made-up footprint for quote-assist (agent_footprint's reply). Every name and place is sample data. */
export const SAMPLE_FOOTPRINT: AgentFootprint = {
  fleetId: SAMPLE_FLEET, agentId: 'quote-assist', asOf: '2026-12-05T12:00:00.000Z',
  window: { days: 30, calls: 2000, toolsPerCall: 128 },
  calls: { read: 1240, limitHit: false, first: '2026-11-06T09:00:00.000Z', last: '2026-12-05T11:40:00.000Z' },
  incomplete: { unknownToolCalls: 0, recordingOff: false }, mayBeIncomplete: false, rulesOn: true,
  models: [
    { provider: 'anthropic', requested: 'claude-sonnet-5-5', answered: 'claude-sonnet-5-5', calls: 1180, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z' },
    { provider: 'openai', requested: 'gpt-5-mini', answered: 'gpt-5-mini-2026-08-07', calls: 60, firstSeen: '2026-11-20T10:00:00.000Z', lastSeen: '2026-12-01T16:10:00.000Z' },
  ],
  modelsCut: false,
  tools: [
    { name: 'cancel_policy', offered: 1240, requested: 0, providerRun: false, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z', guards: ['blocked'], tags: ['needs_person'] },
    { name: 'deny_claim', offered: 1240, requested: 14, providerRun: false, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z', guards: [], tags: ['needs_person'] },
    { name: 'read_claim', offered: 1240, requested: 860, providerRun: false, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z', guards: [], tags: [] },
    { name: 'send_email', offered: 1240, requested: 92, providerRun: false, firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:30:00.000Z', guards: ['send_limited'], tags: [] },
    { name: 'web_search', offered: 300, requested: 41, providerRun: true, firstSeen: '2026-11-15T09:00:00.000Z', lastSeen: '2026-12-04T14:00:00.000Z', guards: [], tags: [] },
  ],
  toolsCut: false,
  destinations: [
    { domain: 'claims-partner.example', tool: 'send_email', firstSeen: '2026-11-08T10:00:00.000Z', lastSeen: '2026-12-05T11:30:00.000Z' },
  ],
  destinationsCut: false,
};

const seenAt = (place: string, lastSeen: string) => ({ place, lastSeen });
/**
 * The same footprint from an engine that sends the places each tool was asked
 * to use (`seen`), most recent first. Between the tools: several places, one
 * place, a labeled tool (in SAMPLE_REGISTER) that also has places, nothing
 * seen, and a list that was cut.
 */
export const SAMPLE_SEEN: Record<string, NonNullable<AgentFootprint['tools'][number]['seen']>> = {
  cancel_policy: { places: [seenAt('policy-admin.example', '2026-12-05T11:40:00.000Z'), seenAt('crm.example', '2026-12-03T09:10:00.000Z'), seenAt('docs.example', '2026-11-21T15:00:00.000Z')], cut: false, notRead: 0 },
  deny_claim: { places: [seenAt('claims-core.example', '2026-12-04T10:00:00.000Z')], cut: false, notRead: 0 },
  read_claim: { places: [seenAt('claims-core.example', '2026-12-05T11:00:00.000Z')], cut: false, notRead: 2 },
  send_email: { places: [], cut: false, notRead: 0 },
  web_search: { places: [seenAt('rates-and-filings-lookup.example', '2026-12-04T14:00:00.000Z'), seenAt('news.example', '2026-12-02T08:00:00.000Z')], cut: true, notRead: 0 },
};
export const SAMPLE_FOOTPRINT_SEEN: AgentFootprint = { ...SAMPLE_FOOTPRINT, tools: SAMPLE_FOOTPRINT.tools.map((t) => ({ ...t, seen: SAMPLE_SEEN[t.name] })) };

const kindAt = (kind: FootprintDataKind, way: FootprintDataWay, lastSeen: string) => ({ kind, way, lastSeen });
/**
 * The same footprint from an engine that sends the kinds of data seen per
 * tool (`data`), most recent first. Between the tools: both ways with a kind
 * that maps (card numbers), one way with none that maps (email addresses), a
 * labeled tool (in SAMPLE_REGISTER) that also has data, nothing seen, and a
 * cut list with vehicle IDs.
 */
export const SAMPLE_DATA: Record<string, FootprintData> = {
  cancel_policy: { kinds: [kindAt('card', 'back', '2026-12-05T11:40:00.000Z'), kindAt('email', 'sent', '2026-12-04T09:00:00.000Z')], cut: false, notRead: { sent: 0, back: 0 } },
  deny_claim: { kinds: [kindAt('email', 'sent', '2026-12-04T10:00:00.000Z')], cut: false, notRead: { sent: 0, back: 0 } },
  read_claim: { kinds: [kindAt('vin', 'back', '2026-12-05T11:00:00.000Z')], cut: false, notRead: { sent: 0, back: 3 } },
  send_email: { kinds: [], cut: false, notRead: { sent: 0, back: 0 } },
  web_search: { kinds: [kindAt('vin', 'back', '2026-12-04T14:00:00.000Z'), kindAt('key', 'sent', '2026-12-02T08:00:00.000Z')], cut: true, notRead: { sent: 0, back: 0 } },
};
export const SAMPLE_FOOTPRINT_DATA: AgentFootprint = { ...SAMPLE_FOOTPRINT, tools: SAMPLE_FOOTPRINT.tools.map((t) => ({ ...t, data: SAMPLE_DATA[t.name] })) };
export const SAMPLE_FOOTPRINT_SEEN_DATA: AgentFootprint = { ...SAMPLE_FOOTPRINT, tools: SAMPLE_FOOTPRINT_SEEN.tools.map((t) => ({ ...t, data: SAMPLE_DATA[t.name] })) };

/**
 * The footprint as it can load (?footprint=): incomplete, empty, error, loading, seen (with the places each tool was asked to use),
 * data (with the kinds of data seen), seen-data (both); anything else the sample.
 */
export function sampleFootprint(kind: string | null): FootprintLoad {
  if (kind === 'error' || kind === 'loading') return { kind };
  if (kind === 'hidden') return { kind: 'hidden' };
  if (kind === 'empty') {
    return { kind: 'ok', footprint: { ...SAMPLE_FOOTPRINT, calls: { read: 0, limitHit: false, first: null, last: null }, models: [], tools: [], destinations: [] } };
  }
  if (kind === 'incomplete') {
    return { kind: 'ok', footprint: { ...SAMPLE_FOOTPRINT, incomplete: { unknownToolCalls: 12, recordingOff: false }, mayBeIncomplete: true, calls: { ...SAMPLE_FOOTPRINT.calls, read: 2000, limitHit: true } } };
  }
  if (kind === 'seen') return { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN };
  if (kind === 'data') return { kind: 'ok', footprint: SAMPLE_FOOTPRINT_DATA };
  if (kind === 'seen-data') return { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN_DATA };
  return { kind: 'ok', footprint: SAMPLE_FOOTPRINT };
}

/** A filled-in register for quote-assist. Every answer is sample data. */
export const SAMPLE_REGISTER: RegisterEntry = {
  v: 1, agentId: 'quote-assist', status: 'in_use',
  useCase: 'Drafts home insurance quotes for an underwriter to check and send.',
  area: 'premium_quotes', consumerImpact: true, financialImpact: false, decisionRole: 'augments', riskRating: 'medium',
  lastTested: { on: '2026-11-28', what: 'Quote accuracy on 200 sample applications' },
  evidence: [{ name: 'Model risk policy', where: 'Section 4.2' }, { name: 'Test report', where: 'https://docs.example.com/quote-assist-test' }],
  tools: [
    { tool: 'read_claim', system: 'Claims system', dataTypes: ['d15', 'd19'] },
    { tool: 'send_email', system: 'Email gateway', dataTypes: ['d19'] },
  ],
};

/**
 * The register as it can load (?register=): empty (nothing saved), full, reviewer (read-only); anything else none.
 * `area` (?area=): the saved entry's operational area instead of the sample's; `none` for no area.
 */
export function sampleRegister(kind: string | null, agentId = 'quote-assist', area: string | null = null): RegisterView | undefined {
  const entry = { ...SAMPLE_REGISTER, agentId, ...(area !== null && { area: area === 'none' ? null : areaOf(area) }) };
  if (kind === 'empty') return { ok: true, role: 'owner', entry: null, noted: false, updatedAt: null };
  if (kind === 'full') return { ok: true, role: 'owner', entry, noted: true, updatedAt: '2026-12-05T10:00:00.000Z' };
  if (kind === 'not-noted') return { ok: true, role: 'owner', entry, noted: false, updatedAt: '2026-12-05T10:00:00.000Z' };
  if (kind === 'reviewer') return { ok: true, role: 'reviewer', entry, noted: true, updatedAt: '2026-12-05T10:00:00.000Z' };
  return undefined;
}

/** The register's save for /dev: checked as the server checks it, kept nowhere, and noted at once. */
export const SAMPLE_REGISTER_DEPS: RegisterDeps = {
  save: async (_fleetId, agentId, input) => {
    const c = checkEntry(input, agentId);
    return c.ok ? { ok: true, entry: c.entry, updatedAt: '2026-12-06T15:00:00.000Z' } : { ok: false, error: c.error };
  },
  note: async () => {},
};

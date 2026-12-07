// Made-up data for /dev/data-risk and the tests. Every agent, person, tool,
// place and figure is sample data, shaped like the engine's replies. No real fleet.

import { emptyEntry, riskInputsOf, type RegisterEntry } from '@/lib/agent-register';
import type { RegisterView } from '@/lib/agent-register-actions';
import type { RiskAgent } from '@/lib/data-risk';
import type { PackStatusView } from '@/lib/pack-actions';
import { UnsupportedAgentIdError, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { isEngineAgentId } from '@/lib/engine-agent-id';
import type { AgentFootprint, FootprintData, FootprintDataKind, FootprintDataWay, PacksGetResult } from '@/lib/whiteroom/types';
import type { PacksLoad } from '@/lib/packs';
import type { DataRiskReads } from '@/components/data-risk/useDataRisk';

export const SAMPLE_FLEET = 'sample-fleet';
export const SAMPLE_USER = 'sample-owner';

const SEEN = { firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z' };
type Tool = AgentFootprint['tools'][number];
const tool = (name: string, requested: number, t: Partial<Tool> = {}): Tool => ({ name, offered: Math.max(requested, 120), requested, providerRun: false, guards: [], tags: [], ...SEEN, ...t });

/** A clean footprint: calls in the window, nothing cut, rules on, every tool guarded, no places. */
const CLEAN: Omit<AgentFootprint, 'agentId'> = {
  fleetId: SAMPLE_FLEET, asOf: '2026-12-05T12:00:00.000Z',
  window: { days: 30, calls: 2000, toolsPerCall: 128 },
  calls: { read: 640, limitHit: false, first: SEEN.firstSeen, last: SEEN.lastSeen },
  incomplete: { unknownToolCalls: 0, recordingOff: false }, mayBeIncomplete: false, rulesOn: true,
  models: [{ provider: 'anthropic', requested: 'claude-sonnet-5-5', answered: 'claude-sonnet-5-5', calls: 640, ...SEEN }], modelsCut: false,
  tools: [tool('lookup_policy', 120, { guards: ['blocked'] }), tool('send_email', 33, { guards: ['send_limited'] })], toolsCut: false,
  destinations: [], destinationsCut: false, destinationsElsewhere: 0,
};
const TWO_MODELS: AgentFootprint['models'] = [...CLEAN.models, { provider: 'openai', requested: 'gpt-5-mini', answered: 'gpt-5-mini-2026-08-07', calls: 60, ...SEEN }];
const PLACE = { domain: 'claims-partner.example', tool: 'send_email', ...SEEN };

const at = (place: string, lastSeen = SEEN.lastSeen) => ({ place, lastSeen });
/**
 * quote-assist's tools from an engine that sends the places each tool was
 * asked to use (?seen=1). One tool per state of the System cell: several
 * places, one place, the owner's label (send_email, which wins), nothing seen,
 * a list that was cut, nothing seen with a cap reached, and no `seen` at all.
 */
export const SEEN_TOOLS: Tool[] = [
  tool('lookup_policy', 120, { guards: ['blocked'], seen: { places: [at('policy-admin.example'), at('crm.example', '2026-12-03T09:10:00.000Z'), at('docs.example', '2026-11-21T15:00:00.000Z')], cut: false, notRead: 0 } }),
  tool('get_account_summary', 61, { seen: { places: [at('core-banking.example')], cut: false, notRead: 0 } }),
  tool('send_email', 33, { guards: ['send_limited'], seen: { places: [at('mail.example')], cut: false, notRead: 0 } }),
  tool('deny_claim', 14, { tags: ['needs_person'], seen: { places: [], cut: false, notRead: 0 } }),
  tool('export_report', 9, { seen: { places: [at('rates-and-filings-lookup.example'), at('files.example', '2026-12-01T08:00:00.000Z')], cut: true, notRead: 3 } }),
  tool('fetch_page', 6, { seen: { places: [], cut: true, notRead: 0 } }),
  tool('legacy_lookup', 4),
];

const kindAt = (kind: FootprintDataKind, way: FootprintDataWay, lastSeen = SEEN.lastSeen) => ({ kind, way, lastSeen });
const none = { sent: 0, back: 0 };
/**
 * The kinds of data seen per tool of quote-assist (?data=1). One tool per
 * state of the Data cell: several kinds both ways with card numbers (maps),
 * one kind that maps, the owner's label (send_email, which wins), one kind
 * that doesn't map, a cut list with vehicle IDs, nothing seen with a cap
 * reached, nothing seen, and no `data` at all (legacy_lookup).
 */
export const SAMPLE_DATA: Record<string, FootprintData> = {
  lookup_policy: { kinds: [kindAt('card', 'back'), kindAt('email', 'sent', '2026-12-03T09:10:00.000Z'), kindAt('key', 'sent', '2026-11-21T15:00:00.000Z')], cut: false, notRead: none },
  get_account_summary: { kinds: [kindAt('card', 'back')], cut: false, notRead: none },
  send_email: { kinds: [kindAt('vin', 'sent')], cut: false, notRead: none },
  deny_claim: { kinds: [kindAt('email', 'sent')], cut: false, notRead: none },
  export_report: { kinds: [kindAt('vin', 'sent'), kindAt('key', 'back', '2026-12-01T08:00:00.000Z')], cut: true, notRead: { sent: 2, back: 0 } },
  fetch_page: { kinds: [], cut: true, notRead: none },
  archive_note: { kinds: [], cut: false, notRead: { sent: 0, back: 1 } },
};
/** quote-assist's tools with `data` (and `seen` too when asked). */
export function dataTools(withSeen: boolean): Tool[] {
  const tools = [...SEEN_TOOLS, tool('archive_note', 3)].map((t) => { if (withSeen) return t; const { seen: _seen, ...rest } = t; return rest; });
  return tools.map((t) => (SAMPLE_DATA[t.name] ? { ...t, data: SAMPLE_DATA[t.name] } : t));
}

type Sample = { agent: RiskAgent; owner?: string; footprint: Partial<AgentFootprint> | 'error'; entry: Partial<RegisterEntry> | null };

/** The named agents: between them, every suggested-risk level and every Gap value. */
export const SAMPLES: Sample[] = [
  { // High from the footprint, rating below it: "Your rating is lower".
    agent: { agentId: 'quote-assist', name: 'Quote assist' }, owner: 'Dana Okafor',
    footprint: { models: TWO_MODELS, tools: [tool('lookup_policy', 120, { guards: ['blocked'] }), tool('get_account_summary', 61), tool('send_email', 33, { guards: ['send_limited'] }), tool('deny_claim', 14, { tags: ['needs_person'] })], destinations: [PLACE] },
    entry: { useCase: 'Drafts home insurance quotes for an underwriter to check and send.', decisionRole: 'augments', consumerImpact: true, financialImpact: false, riskRating: 'medium', lastTested: { on: '2026-11-30', what: 'Quote accuracy on 200 sample applications' }, tools: [{ tool: 'send_email', system: 'Email gateway', dataTypes: ['d19'] }] },
  },
  { // Medium from one unguarded tool, no rating: "1 tool unguarded".
    agent: { agentId: 'lead-agent-bench', name: 'Lead bench' },
    footprint: { models: TWO_MODELS, tools: [tool('search_leads', 210, { guards: ['blocked'] }), tool('enrich_lead', 44)] },
    entry: { useCase: 'Ranks inbound leads.', decisionRole: 'supports', consumerImpact: false, financialImpact: false },
  },
  { // Medium from a send off the list, every tool guarded, rating the same: a sign, no gap the spec names.
    agent: { agentId: 'claims-intake', name: 'Claims intake' }, owner: 'Marcus Lee',
    footprint: { destinations: [PLACE] },
    entry: { useCase: 'Reads new claims and files them.', decisionRole: 'supports', consumerImpact: false, financialImpact: false, riskRating: 'medium' },
  },
  { // High from the register alone, rating the same, all the evidence in.
    agent: { agentId: 'payout-bot', name: 'Payout bot' }, owner: 'Dana Okafor',
    footprint: {},
    entry: { useCase: 'Approves small payouts.', decisionRole: 'automates', consumerImpact: true, financialImpact: true, riskRating: 'high' },
  },
  { // Nothing missing, no sign: "No warning signs seen", Gap "None". The owner's own rating is Low.
    agent: { agentId: 'ria-visitor-chat', name: 'Visitor chat' },
    footprint: {},
    entry: { useCase: 'Answers visitors’ general questions.', decisionRole: 'supports', consumerImpact: false, financialImpact: false, riskRating: 'low' },
  },
  { // Automates, with no impact on customers or money: not a sign.
    agent: { agentId: 'doc-router', name: 'Document router' },
    footprint: {},
    entry: { useCase: 'Files incoming documents.', decisionRole: 'automates', consumerImpact: false, financialImpact: false, riskRating: 'low' },
  },
  { // No calls and no entry: "Not enough to say", "No calls yet", "Not enough data".
    agent: { agentId: 'fx-checker', name: null },
    footprint: { calls: { read: 0, limitHit: false, first: null, last: null }, models: [], tools: [] },
    entry: null,
  },
  { // Places first seen under another agent: never "No warning signs seen".
    agent: { agentId: 'renewals', name: 'Renewals' },
    footprint: { destinationsElsewhere: 2 },
    entry: { useCase: 'Sends renewal reminders.', decisionRole: 'supports', consumerImpact: false, financialImpact: false, riskRating: 'low' },
  },
  { // The footprint read fails; the register still gives a sign: Medium, and "Not enough data".
    agent: { agentId: 'ria-client-chat', name: 'Client chat' },
    footprint: 'error',
    entry: { useCase: 'Answers client questions about their accounts.', decisionRole: 'augments', consumerImpact: true, financialImpact: false, riskRating: 'high' },
  },
  { // Cut and maybe incomplete: partial.
    agent: { agentId: 'batch-summarizer', name: 'Batch summarizer' },
    footprint: { calls: { read: 2000, limitHit: true, first: SEEN.firstSeen, last: SEEN.lastSeen }, incomplete: { unknownToolCalls: 12, recordingOff: false }, mayBeIncomplete: true, toolsCut: true },
    entry: { useCase: 'Summarizes call notes overnight.', decisionRole: 'supports', consumerImpact: false, financialImpact: false, riskRating: 'low' },
  },
];

const pad = (i: number) => String(i).padStart(4, '0');
/** `n` agents: the named ones, then generated ones that repeat their footprints and entries. */
export function sampleAgents(n: number, long = false): Sample[] {
  const out = SAMPLES.slice(0, n);
  for (let i = out.length; i < n; i++) {
    const like = SAMPLES[i % SAMPLES.length];
    // With `long`, some ids are long and have spaces, as a staging fleet's do: the Agent column wraps them.
    out.push({ ...like, owner: undefined, agent: { agentId: `agent-${pad(i)}${long && i % 4 === 1 ? ' hispanic_latino u1' : ''}`, name: i % 3 === 0 ? null : `Agent ${pad(i)}` } });
  }
  return out;
}

const entryOf = (s: Sample): RegisterEntry | null => (s.entry ? { ...emptyEntry(s.agent.agentId), ...s.entry } : null);
const report = (samples: Sample[]) => ({ fleetId: SAMPLE_FLEET, status: { working: samples.slice(0, 2).map((s) => s.agent.agentId), resting: [], idle: samples.slice(2).map((s) => s.agent.agentId) } });
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** The states the preview and the tests ask for. */
export type SampleState =
  | 'owner' | 'reviewer' | 'free' | 'hidden' | 'pack-off' | 'not-offered' | 'older-engine' | 'older-engine-pack-off' | 'no-elsewhere'
  | 'register-unread' | 'ratings-unread' | 'empty' | 'list-error' | 'packs-error' | 'loading';
export type SampleFootprints = 'ok' | 'slow' | 'failed' | 'loading';

export function samplePacks(state: SampleState): PacksLoad {
  const data: PacksGetResult = { fleetId: SAMPLE_FLEET, available: [{ id: 'insurance', version: 1, name: 'Insurance' }], on: [{ packId: 'insurance', packVersion: 1, turnedOnAt: '2026-12-01T10:00:00.000Z', turnedOnBy: 'user:sample' }], tags: ['needs_person'] };
  if (state === 'packs-error') return { kind: 'error' };
  if (state === 'not-offered') return { kind: 'hidden' };
  if (state === 'pack-off' || state === 'older-engine-pack-off') return { kind: 'ok', data: { ...data, on: [] } };
  return { kind: 'ok', data };
}

/**
 * Stand-ins for the page's reads. Nothing is fetched. `delay`: how long a
 * footprint read takes, so the queue can be seen working. `calls` counts the
 * reads made, by agent, for the bounds checks.
 */
export function sampleReads({ state = 'owner', agents = 10, footprints = 'ok', delay = 0, calls, seen = false, data = false, long = false }: {
  state?: SampleState; agents?: number; footprints?: SampleFootprints; delay?: number;
  /** Some generated agents get long ids with spaces (sampleAgents). */
  long?: boolean;
  /** quote-assist's footprint carries the places its tools were asked to use (SEEN_TOOLS). */
  seen?: boolean;
  /** quote-assist's footprint carries the kinds of data seen per tool (SAMPLE_DATA). */
  data?: boolean;
  calls?: { footprint: string[]; inputs: string[][]; summary: number; inFlight: number; maxInFlight: number };
} = {}): { reads: DataRiskReads; readRegister: (fleetId: string, agentId: string) => Promise<RegisterView> } {
  const samples = state === 'empty' ? [] : sampleAgents(agents, long);
  const by = new Map(samples.map((s) => [s.agent.agentId, s]));
  const never = new Promise<never>(() => {});
  const older = state === 'older-engine' || state === 'older-engine-pack-off';
  const reads: DataRiskReads = {
    access: async (fleetId) => {
      if (state === 'loading') return never;
      if (state === 'reviewer') return { ok: false, kind: 'reviewer', error: 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.' };
      if (state === 'free') return { ok: false, kind: 'plan', error: 'Compliance checks and sign-off are on the Individual plan and above.' };
      if (state === 'hidden') return { ok: false, kind: 'hidden', error: 'Only this fleet’s owner can change its controls and settings.' };
      return { ok: true, fleetId };
    },
    loadPackStatus: async (fleetId) => {
      if (state === 'list-error') return { ok: false, kind: 'error', error: 'Couldn’t load the compliance checks. Try again.' };
      return {
        ok: true, status: { fleetId, agents: { items: samples.map((s) => ({ agentId: s.agent.agentId, name: s.agent.name })) } },
        contacts: Object.fromEntries(samples.filter((s) => s.owner).map((s) => [s.agent.agentId, { label: s.owner!, eligible: true }])), contactsPartial: false, contactsUnread: false,
      } as unknown as PackStatusView;
    },
    fleetReport: async () => { if (state === 'list-error') throw new Error('sample'); return report(samples); },
    // An engine without names: ids show.
    agentNamesGet: async () => (older ? null : Object.fromEntries(samples.filter((s) => s.agent.name).map((s) => [s.agent.agentId, s.agent.name!]))),
    riskInputs: async (fleetId, ids) => {
      calls?.inputs.push(ids);
      if (state === 'register-unread') return { ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' };
      return { ok: true, fleetId, inputs: ids.flatMap((id) => { const e = by.get(id) && entryOf(by.get(id)!); return e ? [{ agentId: id, ...riskInputsOf(e) }] : []; }) };
    },
    summary: async (fleetId) => {
      if (calls) calls.summary++;
      // ratings-unread: only this read fails; the risk inputs still answer.
      if (state === 'register-unread' || state === 'ratings-unread') return { ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' };
      return { ok: true, fleetId, rows: samples.flatMap((s) => { const e = entryOf(s); return e ? [{ agentId: s.agent.agentId, riskRating: e.riskRating, noted: true, updatedAt: '2026-12-05T10:00:00.000Z' }] : []; }) };
    },
    footprint: async (fleetId, agentId) => {
      calls?.footprint.push(agentId);
      if (calls) { calls.inFlight++; calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight); }
      try {
        if (footprints === 'loading') await never;
        if (delay || footprints === 'slow') await wait(footprints === 'slow' ? 1500 : delay);
        // An engine without the action answers "Unknown action".
        if (older) throw new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.');
        // As the real client does: an id the engine's API refuses (a space) is never asked.
        if (!isEngineAgentId(agentId)) throw new UnsupportedAgentIdError();
        const s = by.get(agentId);
        if (!s || s.footprint === 'error' || footprints === 'failed') throw new WhiteRoomApiError('HTTP 503', 503, 'The footprint couldn’t be read. Try again.');
        const f: AgentFootprint = { ...CLEAN, ...s.footprint, fleetId, agentId };
        // An engine before the count of places kept under another agent.
        if (state === 'no-elsewhere') delete f.destinationsElsewhere;
        if (agentId === 'quote-assist' && data) f.tools = dataTools(seen);
        else if (seen && agentId === 'quote-assist') f.tools = SEEN_TOOLS;
        return f;
      } finally {
        if (calls) calls.inFlight--;
      }
    },
  };
  const readRegister = async (_fleetId: string, agentId: string): Promise<RegisterView> => {
    if (state === 'register-unread') return { ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' };
    const s = by.get(agentId);
    const entry = s ? entryOf(s) : null;
    return { ok: true, role: 'owner', entry, noted: !!entry, updatedAt: entry ? '2026-12-05T10:00:00.000Z' : null };
  };
  return { reads, readRegister };
}

// Evidence for a framework (SOC 2 evidence spec Rev 1.4.1): what the engine's
// evidence_get and evidence_export replies hold, read from the wire, and the
// words the page says about them. The engine works out every state, count and
// coverage result; nothing here judges a request. No server-only imports: the
// page, the readable report and the tests share it.

import { counted } from '@/lib/format';

/**
 * The frameworks this dashboard knows by id, for a reviewer: they can't read
 * the owner's packs_get, so each is asked for with evidence_get and offered
 * when it answers. An owner's list comes from packs_get.
 */
export const EVIDENCE_FRAMEWORKS: ReadonlyArray<{ id: string; name: string }> = [{ id: 'soc2', name: 'SOC 2' }];

export type EvidenceState = 'gap' | 'incomplete' | 'stale' | 'awaiting_review' | 'reviewed' | 'not_applicable';
export type CountedState = Exclude<EvidenceState, 'not_applicable'>;
/** The counted states, worst first: the order of the bar and of every count line. */
export const COUNTED_STATES: readonly CountedState[] = ['gap', 'incomplete', 'stale', 'awaiting_review', 'reviewed'];
export type EvidenceCounts = Record<CountedState | 'total', number>;

export interface EvidenceReason { code: string; check?: string; text?: string }
export interface EvidenceProvider { name: string; subservice: boolean | null; method: 'inclusive' | 'carve_out' | null; note: string }
export interface EvidenceScopeBody {
  systemName: string; service: string; targetDate: string | null;
  providers: EvidenceProvider[];
  ownRequests: Array<{ id: string; title: string }>;
  reviewDays: number | null;
  notApplicable: Array<{ id: string; reason: string }>;
}
export interface EvidenceScope {
  rev: number; status: 'draft' | 'on' | 'off'; body: EvidenceScopeBody;
  agentsIn: string[]; agentsOut: Array<{ id: string; reason: string }>; createdBy: string; createdAt: string;
}
export interface EvidenceFact {
  check: string; label: string; status: string; reason: string | null; fix: string | null;
  limits: string[];
  agents: { total: number; notPassed: string[]; more: number } | null;
}
export interface EvidenceRequest {
  id: string; own: boolean; title: string; ownerRole: string | null; procedure: string | null;
  /** The facts WhiteRoom has for it. */
  live: string[];
  state: EvidenceState; reasons: EvidenceReason[];
  owner: string | null; dueDate: string | null; controlVersion: number;
}
export interface EvidenceControl {
  version: number; preparedBy: string; createdAt: string;
  body: { description: string; frequency: string; owner: string; dueDate: string | null; reliesOn: string[]; refs: Array<{ label: string; id: string; date: string | null }> };
}
export interface EvidenceDecision { id: number; controlVersion: number; outcome: 'accepted' | 'returned'; actor: string; reason: string | null; decidedAt: string; current: boolean }
export interface EvidenceRequestDetail extends EvidenceRequest {
  control: EvidenceControl | null;
  /** What a decision is made on; null without a control. */
  factsDigest: string | null;
  lastDecisionId: number | null;
  decisions: EvidenceDecision[];
  earlierDecisions: number;
}
export interface EvidenceCoverage {
  windowDays: number; callsNotRecorded: number; unnamedCalls: number; recordingOn: boolean; scanLimitHit: boolean; scanTimedOut: boolean; retiredSeenCalling: string[];
  knownAgents: { status: 'reconciled' | 'not_reconciled'; why: string[] };
  activity: { status: 'no_gaps_found' | 'incomplete'; why: string[] };
}
/** What a scope save is held to. */
export interface EvidenceLimits { agentsIn: number; agentsOut: number; outReason: number }
/** An engine from before it said its limits: the ones it had. */
const EARLIER_LIMITS: EvidenceLimits = { agentsIn: 500, agentsOut: 1500, outReason: 100 };
export const limitsOf = (v: Pick<EvidenceView, 'limits'>): EvidenceLimits => v.limits ?? EARLIER_LIMITS;

/** The agents left out, as a save sends them to an engine that says its limits: those sharing a reason go as one entry, so a long list stays short on the wire. */
export function groupedOut(out: ReadonlyArray<{ id: string; reason: string }>): Array<{ id: string; reason: string } | { ids: string[]; reason: string }> {
  const byReason = new Map<string, string[]>();
  for (const a of out) { const ids = byReason.get(a.reason); if (ids) ids.push(a.id); else byReason.set(a.reason, [a.id]); }
  return [...byReason].map(([reason, ids]) => (ids.length === 1 ? { id: ids[0], reason } : { ids, reason }));
}

export interface EvidenceView {
  fleetId: string;
  framework: { id: string; name: string; categories: Array<{ id: string; label: string }>; requests: number; withFacts: number; vendor: { name: string; line: string } };
  /** Null before a scope is saved. */
  scope: EvidenceScope | null;
  agents: {
    expected: Array<{ id: string; name: string | null }>;
    /** Sent back with a scope save, which is refused when the fleet's agents changed meanwhile. */
    hash: string;
    /** Agents the scope hasn't decided; null when the scan was cut short, so they can't be known. */
    new: string[] | null;
    in: Array<{ id: string; name: string | null }>;
  };
  /** Left out by an engine from before it said them; read with limitsOf. */
  limits?: EvidenceLimits;
  settingsReadAt: string; agentsScannedAt: string;
  coverage: EvidenceCoverage;
  counts: EvidenceCounts; ownCounts: EvidenceCounts;
  facts: EvidenceFact[];
  requests: EvidenceRequest[];
  /** Only when one request was asked for. */
  request?: EvidenceRequestDetail;
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const list = (v: unknown, each: (x: unknown) => boolean): v is unknown[] => Array.isArray(v) && v.every(each);
const STATES = new Set<string>([...COUNTED_STATES, 'not_applicable']);
const isCounts = (c: unknown) => obj(c) && num(c.total) && COUNTED_STATES.every((s) => num(c[s]));
const isRequest = (r: unknown) => obj(r) && str(r.id) && str(r.title) && str(r.state) && STATES.has(r.state) && list(r.reasons, (x) => obj(x) && str(x.code)) && list(r.live, str) && num(r.controlVersion);
const isNamed = (a: unknown) => obj(a) && str(a.id);
const isScope = (s: unknown) => obj(s) && num(s.rev) && (s.status === 'draft' || s.status === 'on' || s.status === 'off') && obj(s.body) && Array.isArray(s.body.providers) && Array.isArray(s.body.ownRequests)
  && Array.isArray(s.body.notApplicable) && list(s.agentsIn, str) && list(s.agentsOut, (a) => obj(a) && str(a.id) && str(a.reason));

/** The evidence_get reply for `fleetId`, or null when it isn't one: a reply for another fleet, or one missing what the page reads. */
const isDecision = (d: unknown) => obj(d) && num(d.id) && str(d.actor) && str(d.decidedAt) && (d.outcome === 'accepted' || d.outcome === 'returned');
const isControl = (c: unknown) => obj(c) && num(c.version) && str(c.preparedBy) && str(c.createdAt) && obj(c.body)
  && typeof c.body.description === 'string' && list(c.body.reliesOn, str) && list(c.body.refs, (r) => obj(r) && typeof r.label === 'string');

export function readEvidence(v: unknown, fleetId: string): EvidenceView | null {
  if (!obj(v) || v.fleetId !== fleetId) return null;
  const { framework: fw, agents, coverage: cov, request } = v;
  const ok = obj(fw) && str(fw.id) && str(fw.name) && num(fw.requests) && num(fw.withFacts) && obj(fw.vendor) && str(fw.vendor.line) && list(fw.categories, (c) => obj(c) && str(c.label))
    && (v.scope === null || isScope(v.scope))
    && obj(agents) && str(agents.hash) && list(agents.expected, isNamed) && list(agents.in, isNamed) && (agents.new === null || list(agents.new, str))
    && str(v.settingsReadAt) && str(v.agentsScannedAt)
    && (v.limits === undefined || (obj(v.limits) && [v.limits.agentsIn, v.limits.agentsOut, v.limits.outReason].every((n) => Number.isSafeInteger(n) && (n as number) >= 1)))
    && obj(cov) && obj(cov.knownAgents) && list(cov.knownAgents.why, str) && obj(cov.activity) && list(cov.activity.why, str) && list(cov.retiredSeenCalling, str)
    && isCounts(v.counts) && isCounts(v.ownCounts)
    && list(v.facts, (f) => obj(f) && str(f.check) && str(f.label) && str(f.status) && list(f.limits, str))
    && list(v.requests, isRequest)
    && (request === undefined || (isRequest(request) && obj(request) && list(request.decisions, isDecision) && (request.control === null || isControl(request.control))));
  return ok ? v as unknown as EvidenceView : null;
}

// ── Words ─────────────────────────────────────────────────────────────────

export const STATE_LABEL: Record<EvidenceState, string> = { gap: 'Gap', incomplete: 'Incomplete', stale: 'Stale', awaiting_review: 'Awaiting review', reviewed: 'Reviewed', not_applicable: 'Not applicable' };
export const STATE_TONE: Record<EvidenceState, 'bad' | 'warn' | 'muted' | 'ok'> = { gap: 'bad', incomplete: 'warn', stale: 'warn', awaiting_review: 'muted', reviewed: 'ok', not_applicable: 'muted' };
/** Said once, under the tiles and in the report. */
export const MANAGEMENT_LINE = 'Prepared by management. Not a CPA opinion.';
export const FACT_STATUS: Record<string, string> = { passed: 'Passed', not_passed: 'Not passed', not_set_up: 'Not set up', incomplete: 'Couldn’t be checked in full', not_checked: 'Not checked' };

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "2 gaps · 4 incomplete · 3 stale": the states with a count, in order. `states`: which to say. */
export function countsLine(c: EvidenceCounts, states: readonly CountedState[] = COUNTED_STATES, sep = ' · '): string {
  return states.filter((s) => c[s] > 0).map((s) => (s === 'gap' ? counted(c.gap, 'gap') : `${c[s].toLocaleString('en-US')} ${lower(STATE_LABEL[s])}`)).join(sep);
}

/** How many requests aren't reviewed. */
export const needsAttention = (c: EvidenceCounts) => c.total - c.reviewed;

/** One reason, in words. `facts` gives a fact its name. */
export function reasonText(r: EvidenceReason, facts: readonly EvidenceFact[]): string {
  const fact = r.check ? facts.find((f) => f.check === r.check) : undefined;
  const label = fact?.label ?? r.check ?? 'A fact';
  switch (r.code) {
    case 'fact_not_passed': {
      const n = fact?.agents?.notPassed.length ? fact.agents.notPassed.length + fact.agents.more : 0;
      return n > 0 ? `${counted(n, 'agent')} · ${label}: not passed` : `${label}: not passed`;
    }
    case 'fact_incomplete': return `${label}: couldn’t be checked`;
    case 'no_control': return 'No control written yet';
    case 'no_evidence': return 'No evidence yet';
    case 'new_agents': return 'A new agent needs a decision';
    case 'provider_undecided': return 'A provider needs a decision';
    case 'returned': return r.text ? `Returned: ${r.text}` : 'Returned';
    case 'not_applicable': return r.text ?? '';
    default: return r.code;
  }
}

/** A request's id as people read it: one of the owner's own has the engine's `own:` mark taken off. */
export const requestIdWords = (id: string) => (id.startsWith('own:') ? id.slice(4) : id);

/**
 * A catalog's sections, by the first part of a request's id ("CC6" of
 * "CC6.1"), named in our own words. A framework or section with no entry here
 * shows the id part alone.
 */
const SECTION_NAMES: Record<string, Record<string, string>> = {
  soc2: {
    CC1: 'Control environment', CC2: 'Communication and information', CC3: 'Risk assessment', CC4: 'Monitoring', CC5: 'Control activities',
    CC6: 'Access', CC7: 'System operations', CC8: 'Change management', CC9: 'Risk mitigation',
  },
};
interface EvidenceSection<T> { id: string; name: string | null; rows: T[] }

/** Rows under their sections, each section where its first row stands. A row whose id has no first part is a section of its own. */
export function bySection<T extends { id: string }>(framework: string, rows: readonly T[]): Array<EvidenceSection<T>> {
  const out = new Map<string, EvidenceSection<T>>();
  for (const r of rows) {
    const dot = r.id.indexOf('.');
    const id = dot > 0 ? r.id.slice(0, dot) : r.id;
    const section = out.get(id);
    if (section) section.rows.push(r);
    else out.set(id, { id, name: SECTION_NAMES[framework]?.[id] ?? null, rows: [r] });
  }
  return [...out.values()];
}

/** A closed row's line: why it is in its state. */
export function whyLine(r: EvidenceRequest, facts: readonly EvidenceFact[], reviewer: boolean): string {
  if (r.reasons.length) return [reasonText(r.reasons[0], facts), r.reasons.length > 1 && `${r.reasons.length - 1} more`].filter(Boolean).join(' · ');
  if (r.state === 'stale') return 'Changed since it was reviewed';
  if (r.state === 'awaiting_review') return reviewer ? 'Ready for you' : 'Waiting for your reviewer';
  return '';
}

const WHY: Record<string, (c: EvidenceCoverage) => string> = {
  scan_timed_out: () => 'the agent scan timed out',
  scan_cut_short: () => 'the agent scan was cut short',
  new_agents: () => 'a new agent needs a decision',
  recording_off: () => 'call recording is off',
  calls_not_recorded: (c) => `${counted(c.callsNotRecorded, 'call')} ${c.callsNotRecorded === 1 ? 'wasn’t' : 'weren’t'} recorded`,
  unnamed_calls: (c) => `${counted(c.unnamedCalls, 'call')} named no agent`,
  retired_agent_calling: (c) => `${counted(c.retiredSeenCalling.length, 'retired agent')} still calling`,
};
const whyWords = (why: readonly string[], c: EvidenceCoverage) => why.map((w) => WHY[w]?.(c) ?? w).join(', ');

/** Coverage's two results, each on its own, never folded into the reviewed count. */
export function coverageLines(c: EvidenceCoverage): { known: string; activity: string; complete: boolean } {
  const known = c.knownAgents.status === 'reconciled' ? 'Known agents: reconciled' : `Known agents: not reconciled (${whyWords(c.knownAgents.why, c)})`;
  const activity = c.activity.status === 'no_gaps_found' ? 'Activity: no gaps found' : `Activity: ${whyWords(c.activity.why, c)}`;
  return { known, activity, complete: c.knownAgents.status === 'reconciled' && c.activity.status === 'no_gaps_found' };
}

/** The requests card's one line when calls weren't fully recorded; null when no gap was found. It changes no row's state. */
export function activityNote(c: EvidenceCoverage): string | null {
  if (c.activity.status === 'no_gaps_found' && !c.scanLimitHit && !c.scanTimedOut) return null;
  const said = whyWords(c.activity.why, c);
  const cut = c.scanLimitHit || c.scanTimedOut ? 'WhiteRoom couldn’t check for new agents.' : '';
  return [said && `In the last ${c.windowDays} days, ${said}.`, cut].filter(Boolean).join(' ');
}

/** WhiteRoom can't see an agent that never calls through it: said where the scope lists its agents. */
export const KNOWN_AGENTS_LINE = 'WhiteRoom knows the agents registered with it or seen calling through it. It can’t see an agent that never calls through it.';

const METHOD_LABEL: Record<string, string> = { inclusive: 'Inclusive', carve_out: 'Carve-out' };
/** A provider's decision in words; "Not decided" keeps the scope incomplete. */
export function providerDecision(p: EvidenceProvider): string {
  if (p.subservice === false) return 'Not a subservice organization';
  if (p.subservice === true && p.method) return `Subservice organization · ${METHOD_LABEL[p.method]}`;
  return 'Not decided';
}
export const providerDecided = (p: EvidenceProvider) => p.subservice === false || (p.subservice === true && p.method !== null);

/** A time as the page says it: "Dec 18, 3:04 PM UTC". */
export function utcTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : `${new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC`;
}

// ── The packet ────────────────────────────────────────────────────────────

export interface EvidenceSignature { kind: string; schema: number; signedAt: string; signature: string; algorithm: string; publicKey: string; ephemeralKey?: boolean }
export interface PacketRequest {
  id: string; title: string; ownerRole: string | null; procedure: string | null; state: EvidenceState; reasons: EvidenceReason[];
  control: (EvidenceControl['body'] & { version: number; preparedBy: string; createdAt: string }) | null;
  facts: Array<{ check: string; reliedOn: boolean }>;
  decisions: EvidenceDecision[]; earlierDecisions: number;
}
export interface EvidencePacket {
  format: string;
  framework: { id: string; name: string; catalogVersion: string };
  manifest: {
    fleetId: string; scopeRev: number; scopeStatus: string; scopeDigest: string; targetDate: string | null;
    agentsScannedAt: string; settingsReadAt: string; generatedAt: string;
    counts: EvidenceCounts; ownCounts: EvidenceCounts;
    knownAgents: EvidenceCoverage['knownAgents']; activityCoverage: EvidenceCoverage['activity'];
    complete: boolean;
  };
  scope: {
    systemName: { tag: string; value: string }; service: { tag: string; value: string };
    agentsIn: { tag: string; value: Array<{ id: string; name: string | null }> }; agentsOut: { tag: string; value: Array<{ id: string; reason: string }> };
    providers: { tag: string; value: EvidenceProvider[] }; vendor: { name: string; line: string }; reviewDays: number | null; newAgents: string[] | null;
  };
  facts: EvidenceFact[];
  requests: PacketRequest[]; ownRequests: PacketRequest[];
  notApplicable: Array<{ id: string; reason: string }>;
  coverage: Omit<EvidenceCoverage, 'knownAgents' | 'activity'>;
  statements: string[];
}
export interface SignedPacket { export: EvidencePacket; signature: EvidenceSignature }

export const PACKET_FORMAT = 'evidence-packet/v1';
/** What a packet's signature is made under. This build's own, never read from the file. */
export const PACKET_KIND = 'evidence_packet';
export const PACKET_SCHEMA = 1;
/** The download's engine action: the server route gives it the longer wait. */
export const EVIDENCE_EXPORT = 'evidence_export';

const isPacketRequest = (r: unknown) => obj(r) && str(r.id) && str(r.title) && str(r.state) && Array.isArray(r.reasons) && Array.isArray(r.facts) && Array.isArray(r.decisions) && (r.control === null || obj(r.control));
const tagged = (f: unknown) => obj(f) && str(f.tag) && 'value' in f;

/** A signed packet as the engine sends it, or null when it isn't one. */
export function readSignedPacket(v: unknown): SignedPacket | null {
  if (!obj(v) || !obj(v.export) || !obj(v.signature)) return null;
  const e = v.export, sig = v.signature, m = e.manifest, sc = e.scope;
  const ok = e.format === PACKET_FORMAT && obj(e.framework) && str(e.framework.id) && str(e.framework.name) && str(e.framework.catalogVersion)
    && obj(m) && str(m.fleetId) && num(m.scopeRev) && str(m.agentsScannedAt) && str(m.settingsReadAt) && str(m.generatedAt) && typeof m.complete === 'boolean'
    && isCounts(m.counts) && isCounts(m.ownCounts) && obj(m.knownAgents) && list(m.knownAgents.why, str) && obj(m.activityCoverage) && list(m.activityCoverage.why, str)
    && obj(sc) && tagged(sc.systemName) && tagged(sc.service) && tagged(sc.agentsIn) && tagged(sc.agentsOut) && tagged(sc.providers) && obj(sc.vendor) && str(sc.vendor.line)
    && list(e.facts, (f) => obj(f) && str(f.check) && str(f.label) && str(f.status) && list(f.limits, str))
    && list(e.requests, isPacketRequest) && list(e.ownRequests, isPacketRequest) && Array.isArray(e.notApplicable) && obj(e.coverage) && list(e.coverage.retiredSeenCalling, str) && list(e.statements, str)
    && sig.kind === PACKET_KIND && sig.schema === PACKET_SCHEMA && str(sig.signedAt) && str(sig.signature) && str(sig.publicKey) && str(sig.algorithm);
  return ok ? v as unknown as SignedPacket : null;
}

/** The files' name: the fleet, the framework and the day it was signed. */
export function packetFileName(s: SignedPacket, ext: 'json' | 'html'): string {
  const safe = (x: string) => x.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
  const day = /^\d{4}-\d{2}-\d{2}/.exec(s.signature.signedAt)?.[0] ?? 'undated';
  return `whiteroom-${safe(s.export.framework.id)}-evidence-${safe(s.export.manifest.fleetId)}-${day}.${ext}`;
}

/** Why a packet is incomplete, one line each; empty when it is complete. */
export function incompleteWhy(p: EvidencePacket): string[] {
  const m = p.manifest, cov: EvidenceCoverage = { ...p.coverage, knownAgents: m.knownAgents, activity: m.activityCoverage };
  const open = needsAttention(m.counts), own = needsAttention(m.ownCounts);
  const lines = coverageLines(cov);
  return [
    open > 0 && `${open} of ${m.counts.total} requests ${open === 1 ? 'isn’t' : 'aren’t'} reviewed: ${countsLine(m.counts, COUNTED_STATES.slice(0, 4), ', ')}.`,
    own > 0 && (m.ownCounts.total === 1 ? 'Your own request isn’t reviewed.' : `${own} of your own ${m.ownCounts.total} requests ${own === 1 ? 'isn’t' : 'aren’t'} reviewed.`),
    m.knownAgents.status !== 'reconciled' && `${lines.known}.`,
    m.activityCoverage.status !== 'no_gaps_found' && `${lines.activity}.`,
  ].filter((x): x is string => typeof x === 'string');
}

// ── A refused download ────────────────────────────────────────────────────

export const BAD_PACKET_SIGNATURE = 'The file doesn’t match WhiteRoom’s signature, so it wasn’t saved. Try again.';
export const DOWNLOAD_FAILED = 'Couldn’t make the download. Try again.';

/** What a refused evidence_export says. `reason` is the engine's code, or `failed`. */
export function packetRefusal(status: number, body: unknown): { reason: string; text: string } {
  const reason = obj(body) && str(body.reason) ? body.reason : 'failed';
  const said = obj(body) && str(body.error) && body.error.length <= 300 ? body.error : null;
  if (reason === 'export_too_large') {
    const agents = obj(body) && Array.isArray(body.detail) && body.detail.includes('agents');
    return { reason, text: agents ? 'The scope holds more agents than a download can, so it can’t be downloaded. Leave some out.' : 'The file would be too large to download. Shorten the longest controls or references.' };
  }
  if (reason === 'changed') return { reason, text: 'Something was saved while the download was being made. Download again.' };
  return { reason, text: status >= 400 && status < 500 && said ? said : DOWNLOAD_FAILED };
}

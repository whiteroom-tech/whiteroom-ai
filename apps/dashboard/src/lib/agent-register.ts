// The agent register (industry checks Phase 4, contract in
// specs/industry-phase4-contract.md): what the owner tells us about an agent,
// shown as "You told us" and never checked by WhiteRoom. One entry per agent,
// kept in the dashboard's database (migration 021). Its hash goes to the
// engine's audit trail on each save; the text never does.
//
// The types, fixed lists, words and the strict check every save goes through.
// No server-only imports: the panel and the footprint use the lists and words.

import type { FootprintDataKind } from '@/lib/whiteroom/types';
import { isEngineAgentId } from '@/lib/engine-agent-id';

/** Exhibit A's operational areas, in its order: the list when no pack that is on sends its own. */
export const BASE_AREAS = [
  'marketing', 'premium_quotes', 'underwriting', 'ratemaking', 'claims',
  'customer_service', 'utilization_management', 'fraud', 'investment',
  'reserves', 'catastrophe', 'reinsurance', 'other',
] as const;
/** Every area a pack can list: Exhibit A's, then the ones other packs add (investment firms pack spec §4.3). */
export const AREAS = [...BASE_AREAS, 'client_accounts', 'advice', 'trading', 'account_opening', 'money_movement'] as const;
export type Area = (typeof AREAS)[number];

export const AREA_LABEL: Record<Area, string> = {
  marketing: 'Marketing',
  premium_quotes: 'Premium quotes and discounts',
  underwriting: 'Underwriting and eligibility',
  ratemaking: 'Ratemaking, rate classification, schedule rating and premium audits',
  claims: 'Claims and adjudication',
  customer_service: 'Customer service',
  utilization_management: 'Utilization management, review and prior authorization',
  fraud: 'Fraud, waste and abuse',
  investment: 'Investment and capital management',
  reserves: 'Reserves and valuations',
  catastrophe: 'Catastrophe triage',
  reinsurance: 'Reinsurance',
  other: 'Other',
  client_accounts: 'Client accounts',
  advice: 'Advice and recommendations',
  trading: 'Trading and orders',
  account_opening: 'Account opening',
  money_movement: 'Money movement',
};

/**
 * The areas the register offers: the union over the packs that are on, each
 * pack's own list or Exhibit A's when it sends none (an older engine, or
 * insurance), each area once, in AREAS order. No pack on, or no packs read:
 * Exhibit A's. An id this build doesn't know is left out.
 */
export function offeredAreas(packs: { available: ReadonlyArray<{ id: string; registerAreas?: readonly string[] | null }>; on: ReadonlyArray<{ packId: string }> } | null): readonly Area[] {
  const on = packs ? packs.available.filter((p) => packs.on.some((o) => o.packId === p.id)) : [];
  if (!on.length) return BASE_AREAS;
  const want = new Set<string>(on.flatMap((p) => (p.registerAreas ? [...p.registerAreas] : [...BASE_AREAS])));
  return AREAS.filter((a) => want.has(a));
}

/** Exhibit D's data types, refs 1–25, in its order. */
export const DATA_TYPE_LABELS = [
  'Aerial imagery', 'Age, gender, ethnicity or race', 'Insurance or risk score', 'Crime statistics',
  'Criminal convictions (not auto-related)', 'Driving behavior', 'Education level', 'Face or body detection or analysis',
  'Geocoding', 'Geo-demographics', 'Household composition', 'Image or video analysis', 'Income', 'Job history',
  'Loss experience', 'Medical, including biometrics and genetic information', 'Natural catastrophe hazard',
  'Online social media', 'Personal financial information', 'Reasonable accommodations or policy changes',
  'Telematics or usage-based insurance', 'Vehicle data, including VIN', 'Voice analysis', 'Weather', 'Other',
] as const;
/** Exhibit D's refs 1–25 as the contract names them. */
export const DATA_TYPES = ['d01', 'd02', 'd03', 'd04', 'd05', 'd06', 'd07', 'd08', 'd09', 'd10', 'd11', 'd12', 'd13', 'd14', 'd15', 'd16', 'd17', 'd18', 'd19', 'd20', 'd21', 'd22', 'd23', 'd24', 'd25'] as const;
export type DataType = (typeof DATA_TYPES)[number];
const DATA_TYPE_SET: ReadonlySet<string> = new Set(DATA_TYPES);
export const dataTypeLabel = (d: DataType): string => DATA_TYPE_LABELS[DATA_TYPES.indexOf(d)] ?? d;
export const isDataType = (v: unknown): v is DataType => typeof v === 'string' && DATA_TYPE_SET.has(v);

/**
 * The kinds of data WhiteRoom sees that always mean one Exhibit D type: card
 * numbers are personal financial information (d19), vehicle IDs are vehicle
 * data (d22). Nothing else maps, so nothing else is offered as a label.
 */
export const KIND_DATA_TYPE: Readonly<Partial<Record<FootprintDataKind, DataType>>> = { card: 'd19', vin: 'd22' };

/**
 * An agent id the engine takes: its ID_PATTERN (performance/run-id.ts) and
 * not one of its reserved keys (concepts/safe-key.ts). An entry for any other
 * id could never be recorded in the audit trail, and would stop the fleet's
 * export, so it isn't saved.
 */
export const isRegisterAgentId = isEngineAgentId;
export const BAD_AGENT_ID = 'The register needs an agent id of letters, numbers and _ - . : @ only.';

export const STATUSES = ['in_use', 'in_development', 'retired'] as const;
export type RegisterStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<RegisterStatus, string> = { in_use: 'In use', in_development: 'In development', retired: 'Retired' };

export const DECISION_ROLES = ['automates', 'augments', 'supports'] as const;
export type DecisionRole = (typeof DECISION_ROLES)[number];
export const DECISION_ROLE_LABEL: Record<DecisionRole, string> = { automates: 'Automates', augments: 'Augments', supports: 'Supports' };

export const RISK_RATINGS = ['low', 'medium', 'high'] as const;
export type RiskRating = (typeof RISK_RATINGS)[number];
export const RISK_LABEL: Record<RiskRating, string> = { low: 'Low', medium: 'Medium', high: 'High' };

export interface RegisterTool { tool: string; system: string; dataTypes: DataType[] }
export interface RegisterEvidence { name: string; where: string }

export interface RegisterEntry {
  v: 1;
  agentId: string;
  status: RegisterStatus;
  useCase: string;
  area: Area | null;
  consumerImpact: boolean | null;
  financialImpact: boolean | null;
  decisionRole: DecisionRole | null;
  riskRating: RiskRating | null;
  lastTested: { on: string; what: string } | null;
  evidence: RegisterEvidence[];
  tools: RegisterTool[];
}

/** The contract's bounds. */
export const LIMITS = { useCase: 500, testedWhat: 200, evidence: 10, evidenceName: 120, evidenceWhere: 300, tools: 500, tool: 200, system: 80 } as const;

/** The server's cap: the most agents one risk inputs read takes, and the most footprints Data and Risk reads for one view. Not the page size (lib/agent-paging.ts). */
export const RISK_INPUTS_MAX = 25;

/** The marks and words the panel, the footprint and the report share. */
export const TOLD = 'You told us';
export const REGISTER_TITLE = 'Register';
export const REGISTER_NOTE = 'What you tell us about this agent. Each answer is marked “You told us”. WhiteRoom doesn’t check it.';
export const REGISTER_NOTE_REVIEWER = 'What the owner told us about this agent. WhiteRoom doesn’t check it.';
export const NOT_NOTED = 'Saved. This WhiteRoom server can’t add it to the audit trail yet.';
export const NOTE_FAILED = 'Saved, but it isn’t in the audit trail yet.';
/** The engine answered 404 agent_not_found: it doesn't know the agent yet (never registered, no production call). */
export const NOTE_AGENT_NOT_FOUND = 'Saved, but not in the audit trail yet: WhiteRoom hasn’t seen this agent. Save again after it makes a call.';

/** An empty entry for an agent with none: every "You told us" field blank. */
export function emptyEntry(agentId: string): RegisterEntry {
  return { v: 1, agentId, status: 'in_use', useCase: '', area: null, consumerImpact: null, financialImpact: null, decisionRole: null, riskRating: null, lastTested: null, evidence: [], tools: [] };
}

const KEYS = ['v', 'agentId', 'status', 'useCase', 'area', 'consumerImpact', 'financialImpact', 'decisionRole', 'riskRating', 'lastTested', 'evidence', 'tools'] as const;
// Control characters: newlines and tabs are allowed only in the two longer texts.
const CONTROL = /\p{Cc}/u;
const CONTROL_BUT_LINES = /[^\P{Cc}\n\t]/u;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Looks like a link: a scheme and "//", or a scheme that runs script or reads files. */
const LINKISH = /^[a-z][a-z0-9+.-]*:\/\/|^(javascript|data|vbscript|file|blob):/i;

type Check = { ok: true; entry: RegisterEntry } | { ok: false; error: string };
const fail = (error: string): Check => ({ ok: false, error });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const nullOr = <T>(v: unknown, test: (x: unknown) => x is T): v is T | null => v === null || test(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/** A real calendar date, not after `today` (YYYY-MM-DD, UTC). */
function isPastDate(s: string, today: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1900 && s <= today;
}

/** A link must be https, with a host and no spaces; anything else is free text (a page or section). */
export const isHttpsLink = (where: string): boolean => /^https:\/\/[^\s/?#]+([/?#]\S*)?$/i.test(where);

/**
 * The entry as stored and hashed, or why it can't be saved. Strict: exactly
 * the contract's keys at every level, each of its type, inside its bound.
 * Normalized, so the same answers always give the same hash: texts trimmed,
 * blank evidence rows and tool rows with no label dropped, tools sorted by name, data types sorted.
 * `today` (YYYY-MM-DD) bounds "Last tested"; one day's slack covers time zones.
 */
export function checkEntry(input: unknown, agentId: string, today = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)): Check {
  if (!isObj(input) || !exactKeys(input, KEYS)) return fail('That register entry isn’t in the expected form.');
  const e = input;
  if (e.v !== 1) return fail('That register entry isn’t in the expected form.');
  if (e.agentId !== agentId) return fail('That register entry is for another agent.');
  if (!oneOf(STATUSES, e.status)) return fail('Pick a status.');
  if (typeof e.useCase !== 'string') return fail('Use case must be text.');
  const useCase = e.useCase.trim();
  if (useCase.length > LIMITS.useCase) return fail(`Use case can be at most ${LIMITS.useCase} characters.`);
  if (CONTROL_BUT_LINES.test(useCase)) return fail('Use case has a character that can’t be saved.');
  if (!nullOr(e.area, (v): v is Area => oneOf(AREAS, v))) return fail('Pick an operational area from the list.');
  if (!nullOr(e.consumerImpact, isBool) || !nullOr(e.financialImpact, isBool)) return fail('Impact is Yes, No or not answered.');
  if (!nullOr(e.decisionRole, (v): v is DecisionRole => oneOf(DECISION_ROLES, v))) return fail('Pick a role in decisions from the list.');
  if (!nullOr(e.riskRating, (v): v is RiskRating => oneOf(RISK_RATINGS, v))) return fail('Pick Low, Medium or High.');

  let lastTested: RegisterEntry['lastTested'] = null;
  if (e.lastTested !== null) {
    const t = e.lastTested;
    if (!isObj(t) || !exactKeys(t, ['on', 'what']) || typeof t.on !== 'string' || typeof t.what !== 'string') return fail('Last tested needs a date and what was tested.');
    const what = t.what.trim();
    if (!isPastDate(t.on, today)) return fail('Last tested needs a real date, not in the future.');
    if (what.length > LIMITS.testedWhat) return fail(`What was tested can be at most ${LIMITS.testedWhat} characters.`);
    if (CONTROL_BUT_LINES.test(what)) return fail('What was tested has a character that can’t be saved.');
    lastTested = { on: t.on, what };
  }

  if (!Array.isArray(e.evidence)) return fail('Evidence must be a list.');
  if (e.evidence.length > LIMITS.evidence) return fail(`Up to ${LIMITS.evidence} pieces of evidence.`);
  const evidence: RegisterEvidence[] = [];
  for (const x of e.evidence as unknown[]) {
    if (!isObj(x) || !exactKeys(x, ['name', 'where']) || typeof x.name !== 'string' || typeof x.where !== 'string') return fail('Each piece of evidence needs a name and where to find it.');
    const name = x.name.trim();
    const where = x.where.trim();
    // A row left blank (Add evidence, then nothing typed) says nothing: dropped, like an empty tool label.
    if (!name && !where) continue;
    if (!name || !where) return fail('Each piece of evidence needs a name and where to find it.');
    if (name.length > LIMITS.evidenceName) return fail(`An evidence name can be at most ${LIMITS.evidenceName} characters.`);
    if (where.length > LIMITS.evidenceWhere) return fail(`Where to find evidence can be at most ${LIMITS.evidenceWhere} characters.`);
    if (CONTROL.test(name) || CONTROL.test(where)) return fail('Evidence has a character that can’t be saved.');
    if (LINKISH.test(where) && !isHttpsLink(where)) return fail('An evidence link must start with https:// and have no spaces.');
    evidence.push({ name, where });
  }

  if (!Array.isArray(e.tools)) return fail('Tool labels must be a list.');
  if (e.tools.length > LIMITS.tools) return fail(`Up to ${LIMITS.tools} tools can be labeled.`);
  const tools: RegisterTool[] = [];
  const seen = new Set<string>();
  for (const x of e.tools as unknown[]) {
    if (!isObj(x) || !exactKeys(x, ['tool', 'system', 'dataTypes']) || typeof x.tool !== 'string' || typeof x.system !== 'string' || !Array.isArray(x.dataTypes)) {
      return fail('Each tool label needs a tool, a system and data types.');
    }
    const tool = x.tool.trim();
    const system = x.system.trim();
    if (!tool) return fail('A tool label needs the tool’s name.');
    if (tool.length > LIMITS.tool) return fail(`A tool name can be at most ${LIMITS.tool} characters.`);
    if (system.length > LIMITS.system) return fail(`A system can be at most ${LIMITS.system} characters.`);
    if (CONTROL.test(tool) || CONTROL.test(system)) return fail('A tool label has a character that can’t be saved.');
    if (seen.has(tool)) return fail(`${tool} is labeled twice.`);
    seen.add(tool);
    if (!x.dataTypes.every((d) => typeof d === 'string' && DATA_TYPE_SET.has(d))) return fail('Pick data types from the list.');
    const dataTypes = [...new Set(x.dataTypes as DataType[])].sort();
    if (dataTypes.length !== x.dataTypes.length) return fail('A data type is picked twice.');
    // A row with nothing in it says nothing: dropped, so clearing a label removes it.
    if (!system && !dataTypes.length) continue;
    tools.push({ tool, system, dataTypes });
  }
  tools.sort((a, b) => (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0));

  return {
    ok: true,
    entry: {
      v: 1, agentId, status: e.status, useCase, area: e.area, consumerImpact: e.consumerImpact, financialImpact: e.financialImpact,
      decisionRole: e.decisionRole, riskRating: e.riskRating, lastTested, evidence, tools,
    },
  };
}

/** A tool's label as the footprint shows it, keyed by tool name. */
export type ToolLabels = Record<string, { system: string; dataTypes: DataType[] }>;
export function toolLabelsOf(entry: RegisterEntry | null | undefined): ToolLabels {
  const out: ToolLabels = Object.create(null);
  for (const t of entry?.tools ?? []) out[t.tool] = { system: t.system, dataTypes: t.dataTypes };
  return out;
}

/** "Claims system", or null when not given. */
export const systemText = (l: ToolLabels[string] | undefined): string | null => (l?.system ? l.system : null);
/** "Loss experience, Income", or null when none picked. */
export const dataText = (l: ToolLabels[string] | undefined): string | null => (l?.dataTypes.length ? l.dataTypes.map(dataTypeLabel).join(', ') : null);

/** One agent's line in the fleet register summary (Rev 8, section 4.4): its rating, whether the engine has recorded the entry, and when it was last saved. */
export interface RegisterSummaryRow { agentId: string; riskRating: RiskRating | null; noted: boolean; updatedAt: string }

/** The data types that make a tool's label sensitive for the suggested risk: medical (d16) and personal financial (d19). */
export const SENSITIVE_DATA_TYPES: readonly DataType[] = ['d16', 'd19'];

/**
 * What the suggested risk reads from one register entry (Rev 8, section 8.5):
 * role in decisions and the two impact answers (null: not answered), and the
 * names of the tools the owner labelled with medical or personal financial
 * data. Nothing else from the entry.
 */
export interface RiskInputs {
  decisionRole: DecisionRole | null;
  consumerImpact: boolean | null;
  financialImpact: boolean | null;
  sensitiveTools: string[];
}
export interface RiskInputsRow extends RiskInputs { agentId: string }

/** A stored rating, or null for anything that isn't one of the three. */
export const ratingOf = (v: unknown): RiskRating | null => (oneOf(RISK_RATINGS, v) ? v : null);
/** A stored area, checked against the list: anything else reads as no area (readRegister casts without checking). */
export const areaOf = (v: unknown): Area | null => (oneOf(AREAS, v) ? v : null);

/**
 * The risk inputs in an entry (or in the four fields read from one). Strict:
 * a value that isn't the contract's reads as not answered, and a tool row
 * that isn't in the contract's form is left out, so an odd stored row can
 * never add a warning sign or stand in for an answer.
 */
export function riskInputsOf(entry: unknown): RiskInputs {
  const e = isObj(entry) ? entry : {};
  const sensitive = new Set<string>();
  for (const t of Array.isArray(e.tools) ? (e.tools as unknown[]) : []) {
    if (!isObj(t) || typeof t.tool !== 'string' || !t.tool || !Array.isArray(t.dataTypes)) continue;
    if (t.dataTypes.some((d) => (SENSITIVE_DATA_TYPES as readonly unknown[]).includes(d))) sensitive.add(t.tool);
  }
  return {
    decisionRole: oneOf(DECISION_ROLES, e.decisionRole) ? e.decisionRole : null,
    consumerImpact: isBool(e.consumerImpact) ? e.consumerImpact : null,
    financialImpact: isBool(e.financialImpact) ? e.financialImpact : null,
    sensitiveTools: [...sensitive].sort(),
  };
}

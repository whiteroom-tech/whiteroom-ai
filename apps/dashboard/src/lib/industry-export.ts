// The exam export (industry checks Phase 4, PR 3): the engine's signed
// pack_export reply, its words on screen, and how a refusal reads. A plain
// module: no server-only imports, so the page, the BFF and the tests share it.
//
// The engine's reply is the source of truth for the shape
// (concepts/industry-export.ts and docs/openapi.yaml in the engine repo).
// Every field that answers an exam item names the item and its source.

export type ExportSource = 'whiteroom_saw' | 'you_told_us' | 'not_covered';

/** One field that answers or relates to an exam item ("A.2", "C.8", "B-N.7", "D.15"). */
export interface ExportField<T = unknown> {
  item: string;
  source: ExportSource;
  value: T | null;
  note?: string;
  lowerBound?: string;
  events?: string[];
}

type Told<T> = ExportField<T>;

export interface ExportRule { id: string; type: string; mode: string; response?: string | null; version?: number; appliesTo?: 'all' | { agents: number } }

export interface ExhibitARow {
  area: ExportField<string>;
  areaId: string | null;
  agents: string[];
  inUse: ExportField<number>;
  seenCallingNotInRegister?: ExportField<number>;
  implementedRecently: ExportField<never>;
  useCases: Told<Array<{ agentId: string; useCase: string; consumerImpact: boolean | null; financialImpact: boolean | null }>>;
  generative: ExportField<number>;
  agentic: ExportField<number>;
  glms: ExportField<never>;
  otherModels: ExportField<never>;
}

export interface ExhibitAInventory {
  agentId: string;
  name: ExportField<string>;
  displayName: ExportField<string>;
  description: ExportField<string>;
  area: ExportField<string>;
  inherentRisk: ExportField<string>;
  status: ExportField<string>;
}

export interface ExhibitCForm {
  agentId: string;
  why: string[];
  [field: string]: unknown;
}

/** The export as the engine lays it out (schema 1). Only what the page reads is typed closely. */
export interface IndustryExport {
  fleetId: string;
  exportedAt: string;
  draft: boolean;
  draftNote: string | null;
  supplement: { name: string; version: string; textRead: string };
  pack: { id: string; version: number; name: string; mappingReviewedOn?: string; mappingOwner?: string; counselReviewedOn: string | null };
  mappingVersion: number;
  sources: Partial<Record<ExportSource, string>>;
  reading?: string;
  lowerBound: string;
  items: Record<string, string>;
  coverage: { agents: number; limits?: string[]; lowerBound?: string; [k: string]: unknown };
  notCovered: string[];
  rules: { rulesOn: boolean; items: ExportRule[] };
  agents: Array<{ agentId: string; name: string | null; [k: string]: unknown }>;
  exhibitA: { note?: string; rows: ExhibitARow[]; inventory: ExhibitAInventory[] };
  exhibitB: { partial: true; note?: string; humanOversight: ExportField; evidence: ExportField; materialChange: ExportField; unsanctionedUse: ExportField; sensitiveData: ExportField };
  exhibitC: { note?: string; forms: ExhibitCForm[] };
  exhibitD: { partial: true; note?: string; agents: string[]; rows: ExportField<Array<{ agentId: string; tool: string; system: string }>>[]; use: ExportField; internalSource: ExportField; thirdPartySource: ExportField };
}

export interface IndustrySignature {
  kind: 'industry_export';
  schema: 1;
  signedAt: string;
  signature: string;
  algorithm: string;
  publicKey: string;
  ephemeralKey: boolean;
}

export interface SignedExport { export: IndustryExport; signature: IndustrySignature }

// ── Words on screen ───────────────────────────────────────────────────────

export const DOWNLOAD_EXPORT = 'Download exam export';
export const EXPORT_LINE = 'A signed file for an exam, laid out like the NAIC AI Risk Evaluation Supplement. It marks what WhiteRoom saw and what you told us.';
export const DRAFT_LINE = 'Draft: the rule mapping hasn’t been reviewed by counsel.';
export const SOURCE_LABEL: Record<ExportSource, string> = {
  whiteroom_saw: 'WhiteRoom saw',
  you_told_us: 'You told us',
  not_covered: 'Not covered',
};
export const SIGNED_RECORD_LINE = 'The JSON file is the signed record. This page is a readable copy of it.';
export const DOWNLOADED_LINE = 'Downloaded. The JSON file is the signed record. The readable copy is made from it, to read or print.';
export const EXPORT_TOO_LARGE = 'The export is too big to sign: at most 500 agents and 2 MB.';

// ── The reply ─────────────────────────────────────────────────────────────

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const SOURCES = new Set<string>(['whiteroom_saw', 'you_told_us', 'not_covered']);
export const isExportField = (v: unknown): v is ExportField => obj(v) && typeof v.item === 'string' && typeof v.source === 'string' && SOURCES.has(v.source) && 'value' in v;

/** The reply, when it is a signed industry export this build can show; else null. */
export function readSignedExport(v: unknown): SignedExport | null {
  if (!obj(v) || !obj(v.export) || !obj(v.signature)) return null;
  const s = v.signature;
  if (s.kind !== 'industry_export' || s.schema !== 1 || typeof s.signedAt !== 'string' || typeof s.signature !== 'string'
    || typeof s.algorithm !== 'string' || typeof s.publicKey !== 'string' || typeof s.ephemeralKey !== 'boolean') return null;
  const e = v.export;
  const a = e.exhibitA, b = e.exhibitB, c = e.exhibitC, d = e.exhibitD;
  if (typeof e.fleetId !== 'string' || typeof e.exportedAt !== 'string' || typeof e.draft !== 'boolean' || !obj(e.pack) || !obj(e.supplement)
    || !obj(e.items) || !obj(e.coverage) || !Array.isArray(e.notCovered) || !obj(e.rules) || !Array.isArray(e.agents)) return null;
  if (!obj(a) || !Array.isArray(a.rows) || !Array.isArray(a.inventory) || !obj(b) || !obj(c) || !Array.isArray(c.forms) || !obj(d) || !Array.isArray(d.rows)) return null;
  if (!a.rows.every((r) => obj(r) && isExportField(r.area) && isExportField(r.inUse))) return null;
  if (!d.rows.every(isExportField)) return null;
  return v as unknown as SignedExport;
}

/** The file's name: the fleet, the pack and the day it was signed. */
export function exportFileName(s: SignedExport, ext: 'json' | 'html'): string {
  const safe = (x: string) => x.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
  return `whiteroom-exam-export-${safe(s.export.fleetId)}-${safe(s.export.pack.id)}-${s.signature.signedAt.slice(0, 10)}.${ext}`;
}

// ── A refusal ─────────────────────────────────────────────────────────────

export type ExportRefusal = { reason: string; text: string; agents?: string[] };

/** Agents listed by name in a refusal before "and N more". */
const NAMED = 5;

function agentList(ids: string[]): string {
  const shown = ids.slice(0, NAMED).join(', ');
  return ids.length > NAMED ? `${shown} and ${ids.length - NAMED} more` : shown;
}

/**
 * What the owner reads for a refused export, from the status and the body
 * the engine (or the BFF) answered. `detail` is a list of agent ids for
 * register_changed, and ["agents"] or ["bytes"] for export_too_large.
 */
export function exportRefusal(status: number, body: unknown): ExportRefusal {
  const b = obj(body) ? body : {};
  const reason = typeof b.reason === 'string' ? b.reason : typeof b.code === 'string' ? b.code : '';
  const detail = Array.isArray(b.detail) ? b.detail.filter((x): x is string => typeof x === 'string') : [];
  const error = typeof b.error === 'string' && b.error.length <= 300 ? b.error : '';
  if (reason === 'register_changed') {
    const one = detail.length === 1;
    return {
      reason,
      agents: detail,
      text: detail.length
        ? `The register for ${agentList(detail)} changed since ${one ? 'it was' : 'they were'} saved. Open ${one ? 'that agent' : 'each agent'}, save ${one ? 'its' : 'their'} register again, then download.`
        : 'The register changed since it was saved. Open each agent, save its register again, then download.',
    };
  }
  if (reason === 'export_too_large') {
    if (detail.includes('agents')) return { reason, text: 'The export is too big: it covers at most 500 agents.' };
    if (detail.includes('bytes')) return { reason, text: 'The export is too big to sign: at most 2 MB.' };
    return { reason, text: EXPORT_TOO_LARGE };
  }
  if (reason === 'export_busy') return { reason, text: 'Another export is running. Try again in a minute.' };
  if (reason === 'export_timed_out') return { reason, text: 'The export took too long. Try again in a minute: it picks up where it stopped.' };
  if (reason === 'plan_required') return { reason, text: error || 'Exam exports need the Individual plan or above.' };
  if (reason === 'pack_off') return { reason, text: 'Turn these checks on before you download an export.' };
  if (reason === 'not_available') return { reason, text: 'Exam exports aren’t available for this fleet.' };
  if (reason === 'control_denied' || status === 403) return { reason: reason || 'owner_only', text: 'Only the fleet’s owner can download the exam export.' };
  if (status === 400 && /unknown action/i.test(error)) return { reason: 'unknown_action', text: 'This WhiteRoom server can’t make exam exports yet.' };
  return { reason: reason || 'failed', text: 'Couldn’t make the export. Try again.' };
}

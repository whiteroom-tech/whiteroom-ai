// The exam export (industry checks Phase 4, PR 3): the engine's signed
// pack_export reply, its words on screen, and how a refusal reads. A plain
// module: no server-only imports, so the page, the BFF and the tests share it.
//
// The engine's reply is the source of truth for the shape
// (concepts/industry-export.ts and docs/openapi.yaml in the engine repo).
// Every field that answers an exam item names the item and its source.

import { SAW } from '@/lib/footprint';
import { TOLD } from '@/lib/agent-register';
import { readCodes } from '@/lib/where';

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

export interface ExhibitARow {
  area: ExportField<string>;
  areaId: string | null;
  agents: string[];
  inUse: ExportField<number>;
  seenCallingNotInRegister?: ExportField<number>;
  implementedRecently: ExportField<never>;
  useCases: ExportField<Array<{ agentId: string; useCase: string; consumerImpact: boolean | null; financialImpact: boolean | null }>>;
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

/**
 * The export as the engine lays it out (schema 1): only the parts the
 * readable copy reads. The rest of the reply (the fleet's rules, each agent's
 * footprint and sign-offs) is in the saved JSON, untouched.
 */
export interface IndustryExport {
  fleetId: string;
  exportedAt: string;
  draft: boolean;
  draftNote: string | null;
  supplement: { name: string; version: string; textRead: string };
  pack: {
    id: string; version: number; name: string; mappingReviewedOn?: string; mappingOwner?: string; counselReviewedOn: string | null;
    /** The pack's regulations by id, from mapping version 2 (regulations by agent spec 4.3). Read with exportSourceName. */
    sources?: unknown;
  };
  mappingVersion: number;
  sources: Partial<Record<ExportSource, string>>;
  reading?: string;
  lowerBound: string;
  items: Record<string, string>;
  coverage: { agents: number; limits?: string[]; lowerBound?: string; [k: string]: unknown };
  notCovered: string[];
  /** From mapping version 2 each entry may carry `where` and `regulations` (read with exportWhereOf: a value this build can't read is left out). */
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
  whiteroom_saw: SAW,
  you_told_us: TOLD,
  not_covered: 'Not covered',
};
export const BAD_SIGNATURE_TEXT = 'The export doesn’t match WhiteRoom’s signature, so it wasn’t saved. Try again.';
export const WHERE_CHANGED_TEXT = 'Where an agent operates changed while the export ran. Export again.';
export const SIGNED_RECORD_LINE = 'The JSON file is the signed record. This page is a readable copy of it.';
export const DOWNLOADED_LINE = 'Downloaded. The JSON file is the signed record; the readable copy is for reading or printing.';
/**
 * The engine's export bounds (EXPORT_LIMITS in its concepts/industry-export.ts): at most this many agents and bytes
 * signed. The BFF's request cap is the same 2 MB (the engine's WR_BODY_MAX_BYTES default). Every message here reads them.
 */
export const EXPORT_LIMITS = { agents: 500, bytes: 2 * 1024 * 1024 } as const;
const MB = `${EXPORT_LIMITS.bytes / (1024 * 1024)} MB`;
export const EXPORT_TOO_LARGE = `The export is too big to sign: at most ${EXPORT_LIMITS.agents} agents and ${MB}.`;

// ── The reply ─────────────────────────────────────────────────────────────

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const SOURCES = new Set<string>(['whiteroom_saw', 'you_told_us', 'not_covered']);
export const isExportField = (v: unknown): v is ExportField => obj(v) && typeof v.item === 'string' && typeof v.source === 'string' && SOURCES.has(v.source) && 'value' in v;

const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);
const optStr = (v: unknown) => v === undefined || str(v);

/** The signature block: its kind, schema, time, signature, algorithm and key. */
function isSignature(s: unknown): boolean {
  return obj(s) && s.kind === 'industry_export' && s.schema === 1 && str(s.signedAt) && str(s.signature)
    && str(s.algorithm) && str(s.publicKey) && typeof s.ephemeralKey === 'boolean';
}

/** Every field the readable copy reads, with the type it reads it as, so a reply it can't show is refused rather than half drawn. */
function isExport(e: unknown): boolean {
  if (!obj(e)) return false;
  const { pack, supplement, coverage, exhibitA: a, exhibitB: b, exhibitC: c, exhibitD: d } = e;
  if (!str(e.fleetId) || !str(e.exportedAt) || typeof e.draft !== 'boolean' || !num(e.mappingVersion) || !str(e.lowerBound) || !optStr(e.reading)) return false;
  if (!obj(pack) || !str(pack.id) || !str(pack.name) || !num(pack.version)) return false;
  if (!obj(supplement) || !str(supplement.name) || !str(supplement.version)) return false;
  if (!obj(e.items) || !Object.values(e.items).every(str) || !obj(e.sources) || !Object.values(e.sources).every(str)) return false;
  if (!obj(coverage) || !num(coverage.agents) || !(coverage.limits === undefined || strs(coverage.limits)) || !strs(e.notCovered)) return false;
  if (!Array.isArray(e.agents) || !e.agents.every((x) => obj(x) && str(x.agentId) && (x.name === null || str(x.name)))) return false;
  if (!obj(a) || !optStr(a.note) || !Array.isArray(a.rows) || !Array.isArray(a.inventory)) return false;
  if (!a.rows.every((r) => obj(r) && strs(r.agents) && isExportField(r.area) && isExportField(r.inUse))) return false;
  if (!a.inventory.every((x) => obj(x) && str(x.agentId))) return false;
  if (!obj(b) || !optStr(b.note) || !obj(c) || !optStr(c.note) || !Array.isArray(c.forms)) return false;
  if (!c.forms.every((f) => obj(f) && str(f.agentId) && strs(f.why))) return false;
  if (!obj(d) || !optStr(d.note) || !Array.isArray(d.rows) || !d.rows.every(isExportField)) return false;
  return isExportField(d.use) && isExportField(d.internalSource) && isExportField(d.thirdPartySource);
}

/** The reply, when it is a signed industry export this build can show; else null. */
export function readSignedExport(v: unknown): SignedExport | null {
  if (!obj(v) || !isSignature(v.signature) || !isExport(v.export)) return null;
  return v as unknown as SignedExport;
}

// ── Where each agent operates (mapping version 2) ─────────────────────────

/** One agent's place and regulations in the export, as the readable copy shows them. */
export interface ExportWhere {
  /** null: not set. */
  codes: string[] | null;
  /** The engine's words for an agent with nothing set. */
  note: string | null;
  /** Regulation ids, as the engine listed them; null when the entry has no readable `regulations`. */
  regulations: { applies: string[]; notHere: string[]; notYet: Array<{ source: string; from: string }> } | null;
}

/**
 * An export agent's `where` and `regulations`, read on their own: null when the
 * entry has no `where` (mapping version 1, an older engine) or one this build
 * can't read. Never fails the export: the JSON file is the signed record.
 */
export function exportWhereOf(agent: unknown): ExportWhere | null {
  if (!obj(agent) || !obj(agent.where)) return null;
  const w = agent.where;
  const codes = w.codes === null ? null : readCodes(w.codes);
  if (w.source !== 'you_told_us' || (w.codes !== null && !codes)) return null;
  const r = agent.regulations;
  const ok = obj(r) && strs(r.applies) && strs(r.notHere) && Array.isArray(r.notYet) && r.notYet.every((x) => obj(x) && str(x.source) && str(x.from));
  return {
    codes, note: str(w.note) && w.note.length <= 300 ? w.note : null,
    regulations: ok ? { applies: [...(r.applies as string[])], notHere: [...(r.notHere as string[])], notYet: (r.notYet as Array<{ source: string; from: string }>).map((x) => ({ source: x.source, from: x.from })) } : null,
  };
}

/** A regulation's name from the export's `pack.sources`, else its id. */
export function exportSourceName(sources: unknown, id: string): string {
  const s = obj(sources) && Object.hasOwn(sources, id) ? sources[id] : null;
  return obj(s) && str(s.name) && s.name.trim() ? s.name.trim() : id;
}

/** The header that tells the page which registers weren't in the export: never in the signed body. */
export const LEFT_OUT_HEADER = 'x-wr-register-left-out';
/** Agent ids named in the header at most; the count is always given. */
export const LEFT_OUT_NAMED = 20;

/** "3:a1,a2,a3": how many were left out, then the first LEFT_OUT_NAMED ids (each id URI-encoded; read with leftOutOf). */
export function leftOutHeader(ids: readonly string[]): string {
  return `${ids.length}:${ids.slice(0, LEFT_OUT_NAMED).map(encodeURIComponent).join(',')}`;
}

/** The left-out header read back: how many registers weren't in the export, and the first ids. Null when there is none or it can't be read. */
export function leftOutOf(header: string | null): LeftOut | null {
  const m = header ? /^(\d{1,4}):(.*)$/.exec(header) : null;
  if (!m) return null;
  const count = Number(m[1]);
  let ids: string[];
  try {
    ids = m[2] ? m[2].split(',').map(decodeURIComponent) : [];
  } catch {
    return null;
  }
  return count > 0 && ids.length <= Math.min(count, LEFT_OUT_NAMED) ? { count, ids } : null;
}

export interface LeftOut { count: number; ids: string[] }

/** What the owner reads when some registers weren't in the export. */
export function leftOutText(l: LeftOut): string {
  const names = l.ids.length ? agentList(l.ids, l.count) : `${l.count} agents`;
  const one = l.count === 1;
  return `Not in this file: the register for ${names}. WhiteRoom hasn’t recorded ${one ? 'its' : 'their'} last save, so ${one ? 'its' : 'their'} “You told us” answers are blank. Open ${one ? 'it' : 'each one'} and save again. An agent WhiteRoom hasn’t seen stays blank until it makes a call.`;
}

/** The file's name: the fleet, the pack and the day it was signed. */
export function exportFileName(s: SignedExport, ext: 'json' | 'html'): string {
  const safe = (x: string) => x.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
  const day = /^\d{4}-\d{2}-\d{2}/.exec(s.signature.signedAt)?.[0] ?? 'undated';
  return `whiteroom-exam-export-${safe(s.export.fleetId)}-${safe(s.export.pack.id)}-${day}.${ext}`;
}

// ── A refusal ─────────────────────────────────────────────────────────────

export type ExportRefusal = { reason: string; text: string; agents?: string[] };

/** Agents listed by name in a refusal before "and N more". */
const NAMED = 5;

function agentList(ids: string[], total = ids.length): string {
  const named = ids.slice(0, NAMED);
  const shown = named.join(', ');
  return total > named.length ? `${shown} and ${total - named.length} more` : shown;
}

/**
 * What the owner reads for a refused export, from the status and the body
 * the engine (or the BFF) answered. `detail` is a list of agent ids for
 * register_changed (where_changed sends them too; its text is fixed, so they are not read), ["agents"] or ["bytes"] for export_too_large, and the
 * agent id the BFF added to a bad_entry refusal (namedBadEntry).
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
  // A save to where an agent operates landed while the export ran: nothing to fix, only to ask again.
  if (reason === 'where_changed') return { reason, text: WHERE_CHANGED_TEXT };
  if (reason === 'export_too_large') {
    if (detail.includes('agents')) return { reason, text: `The export is too big: it covers at most ${EXPORT_LIMITS.agents} agents.` };
    if (detail.includes('bytes')) return { reason, text: `The export is too big to sign: at most ${MB}.` };
    return { reason, text: EXPORT_TOO_LARGE };
  }
  // The engine makes one export at a time for everyone, so the owner may have nothing running.
  if (reason === 'export_busy') return { reason, text: 'WhiteRoom is making another export. Try again in a minute.' };
  if (reason === 'bad_entry') {
    const one = detail[0];
    return one
      ? { reason, agents: [one], text: `The register for ${one} can’t be read. Open it and save it again.` }
      : { reason, text: 'One agent’s register can’t be read. Open it and save it again.' };
  }
  if (reason === 'export_timed_out') return { reason, text: 'The export took too long. Try again in a minute: it picks up where it stopped.' };
  if (reason === 'plan_required') return { reason, text: error || 'Exam exports need the Individual plan or above.' };
  if (reason === 'pack_off') return { reason, text: 'Turn these checks on before you download an export.' };
  if (reason === 'not_available') return { reason, text: 'Exam exports aren’t available for this fleet.' };
  if (reason === 'control_denied' || reason === 'owner_only') return { reason, text: 'Only the fleet’s owner can download the exam export.' };
  // Any other refusal (a fleet not linked to this account, say) in the server's own words, when it sends some.
  if (status === 403 && error) return { reason: reason || 'refused', text: error };
  if (status === 400 && /unknown action/i.test(error)) return { reason: 'unknown_action', text: 'This WhiteRoom server can’t make exam exports yet.' };
  return { reason: reason || 'failed', text: 'Couldn’t make the export. Try again.' };
}

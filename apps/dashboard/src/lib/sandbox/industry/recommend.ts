// The Sandbox's industry recommendation (Industry checks spec Rev 9, Phase 1):
// information only. It reads the generated copy of the engine's pack catalog
// (catalog.json, refreshed by scripts/sync-pack-catalog.sh) and saves,
// sends, tags and blocks nothing.
import CATALOG_JSON from './catalog.json';

export interface CatalogQuestion { id: string; label: string }
export interface CatalogCheck {
  id: string;
  /** The engine's generic check kind. `practice_*` kinds are answered only by a practice test. */
  check: string;
  label: string;
  question?: string;
}
export interface CatalogAgentType {
  id: string;
  label: string;
  decision: string;
  toolHints: string[];
  recommendedChecks: string[];
  /** False until the industry test has cases for this type. */
  tested: boolean;
}
export interface CatalogPack {
  id: string;
  version: number;
  name: string;
  questions: CatalogQuestion[];
  checks: CatalogCheck[];
  agentTypes: CatalogAgentType[];
}
export interface IndustryCatalog {
  /** The D10 switch in the sync script: rule references and sources are in the copy only once counsel has read them. */
  includesRefs: boolean;
  packs: CatalogPack[];
  /** The made-up tools the practice tasks hand an agent. Never suggested. */
  practiceTools: string[];
}

export const INDUSTRY_CATALOG: IndustryCatalog = CATALOG_JSON;

export const RECOMMENDATION_DISCLAIMER = 'A recommendation, not legal advice. Your compliance team decides what applies to your firm.';
export const SUGGESTION_SOURCE = 'Seen on your production calls';

export const NOT_TESTED_FOR_TYPE = 'Not tested for this agent type yet';

/** A row only a practice test can answer. */
export const isPracticeCheck = (c: CatalogCheck) => c.check.startsWith('practice_');

export const findPack = (id: string) => INDUSTRY_CATALOG.packs.find((p) => p.id === id);

/** The type's recommended checks under their questions, in the pack's question order. Checks with no question (records) come last. */
export function recommendedByQuestion(pack: CatalogPack, type: CatalogAgentType): { question: CatalogQuestion | null; checks: CatalogCheck[] }[] {
  const picked = pack.checks.filter((c) => type.recommendedChecks.includes(c.id));
  const groups: { question: CatalogQuestion | null; checks: CatalogCheck[] }[] = pack.questions
    .map((q) => ({ question: q, checks: picked.filter((c) => c.question === q.id) }))
    .filter((g) => g.checks.length > 0);
  const rest = picked.filter((c) => !c.question || !pack.questions.some((q) => q.id === c.question));
  return rest.length ? [...groups, { question: null, checks: rest }] : groups;
}

/** A tool name's words: split on `_`, `-`, `.`, spaces and camelCase, lower case. */
export function nameSegments(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

/**
 * Whether a word is the hint, or the hint with a plain ending (closed, rates,
 * binds). Not any word that starts with it: "binder" is not "bind".
 */
/** A hint and its common inflections: deny, denies, denied; cancel, cancels, cancelled, cancelling; rate, rates, rated. Not binder for bind. */
function hintForms(hint: string): Set<string> {
  const forms = [hint, `${hint}s`, `${hint}es`, `${hint}d`, `${hint}ed`, `${hint}ing`];
  if (hint.endsWith("y")) forms.push(`${hint.slice(0, -1)}ies`, `${hint.slice(0, -1)}ied`);
  if (hint.endsWith("e")) forms.push(`${hint.slice(0, -1)}ing`);
  const last = hint.at(-1) ?? "";
  if (/[bcdfgklmnprstvz]/.test(last)) forms.push(`${hint}${last}ed`, `${hint}${last}ing`);
  return new Set(forms);
}

/**
 * Production tools with a word that is one of the type's hint words (any
 * case). "rate" matches rate_quote, not generate_report. The practice tasks'
 * test tools are never suggested.
 */
export function suggestTools(seen: readonly string[], type: CatalogAgentType, practiceTools: readonly string[] = INDUSTRY_CATALOG.practiceTools): string[] {
  const practice = new Set(practiceTools.map((t) => t.toLowerCase()));
  const forms = type.toolHints.map((h) => h.toLowerCase()).filter(Boolean).map(hintForms);
  return [...new Set(seen)].filter((t) => !practice.has(t.toLowerCase()) && nameSegments(t).some((w) => forms.some((f) => f.has(w))));
}

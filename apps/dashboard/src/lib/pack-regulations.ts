// The regulations a compliance pack cites, one entry per source, for the
// "Regulations in this pack" list on Compliance checks and the full name
// behind each "Relates to" citation in an agent's review. Only what the
// engine's pack_status reply says: the pack's sources (name, where it
// applies) and the rows that cite each one. Nothing here says which agents a
// regulation applies to: that mapping doesn't exist yet. A plain module.

import type { PackCheckResult, PackSource } from '@/lib/whiteroom/types';

/** A row that cites a source: its label, and its question (null for a row with none, such as a record row). */
export interface CitingCheck { id: string; label: string; question: string | null }

export interface PackRegulation {
  /** The source's key in the pack. */
  key: string;
  /** The full name, or the key itself when the pack's sources don't list it. */
  name: string;
  /** Where it applies, as the pack says; null when it doesn't say. */
  where: string | null;
  /** False: a row cites a key the pack's sources don't list. */
  listed: boolean;
  /** Each row citing it once, in the pack's row order. */
  checks: CitingCheck[];
}

/** Shown when a source has no `where`. */
export const WHERE_NOT_STATED = 'Where it applies isn’t stated';
/** Shown for a listed source no row cites. */
export const NOT_CITED = 'Not cited by any check';

/** "Cited by 1 check", "Cited by 3 checks". */
export function citedBy(n: number): string {
  return `Cited by ${n} ${n === 1 ? 'check' : 'checks'}`;
}

const whereOf = (s: PackSource | undefined): string | null => (s?.where?.trim() ? s.where.trim() : null);

/**
 * Every source the pack lists, plus any key a row cites that the list
 * doesn't have, each with the rows citing it (a row citing one source twice
 * counts once). Sorted by how many rows cite it, most first, then by name.
 */
export function packRegulations(sources: Record<string, PackSource>, checks: Pick<PackCheckResult, 'id' | 'label' | 'question' | 'refs'>[]): PackRegulation[] {
  const by = new Map<string, PackRegulation>();
  for (const [key, s] of Object.entries(sources)) {
    by.set(key, { key, name: s.name?.trim() || key, where: whereOf(s), listed: true, checks: [] });
  }
  for (const c of checks) {
    for (const key of new Set(c.refs.map((r) => r.source))) {
      let reg = by.get(key);
      if (!reg) { reg = { key, name: key, where: null, listed: false, checks: [] }; by.set(key, reg); }
      reg.checks.push({ id: c.id, label: c.label, question: c.question });
    }
  }
  return [...by.values()].sort((a, b) => b.checks.length - a.checks.length || a.name.localeCompare(b.name));
}

/** A citation's full name and where it applies, for its hover text; null for a key the pack doesn't list. */
export function sourceDetail(sources: Record<string, PackSource>, key: string): string | null {
  const s = Object.hasOwn(sources, key) ? sources[key] : undefined;
  if (!s) return null;
  return `${s.name?.trim() || key} · ${whereOf(s) ?? WHERE_NOT_STATED}`;
}

// Where an agent operates (regulations by agent spec Rev 1.4, Phase 1): the
// closed list of places an owner can pick, the words for them, and how the
// engine's answer for one agent reads. The owner says where; the engine says
// which of the pack's regulations then apply. Nothing here decides that a
// second time. A plain module: no server-only imports.

import type { AgentWhere, PackAgentItem, PackSource } from '@/lib/whiteroom/types';

/** Every US state and territory, as one choice. It stands alone in a list. */
export const EVERY_STATE = 'US';

/** The 56 places an owner can pick: the 50 states, DC and five territories, by name. */
export const PLACES: ReadonlyArray<readonly [code: string, name: string]> = [
  ['US-AL', 'Alabama'], ['US-AK', 'Alaska'], ['US-AS', 'American Samoa'], ['US-AZ', 'Arizona'], ['US-AR', 'Arkansas'], ['US-CA', 'California'],
  ['US-CO', 'Colorado'], ['US-CT', 'Connecticut'], ['US-DE', 'Delaware'], ['US-DC', 'District of Columbia'], ['US-FL', 'Florida'], ['US-GA', 'Georgia'],
  ['US-GU', 'Guam'], ['US-HI', 'Hawaii'], ['US-ID', 'Idaho'], ['US-IL', 'Illinois'], ['US-IN', 'Indiana'], ['US-IA', 'Iowa'], ['US-KS', 'Kansas'],
  ['US-KY', 'Kentucky'], ['US-LA', 'Louisiana'], ['US-ME', 'Maine'], ['US-MD', 'Maryland'], ['US-MA', 'Massachusetts'], ['US-MI', 'Michigan'],
  ['US-MN', 'Minnesota'], ['US-MS', 'Mississippi'], ['US-MO', 'Missouri'], ['US-MT', 'Montana'], ['US-NE', 'Nebraska'], ['US-NV', 'Nevada'],
  ['US-NH', 'New Hampshire'], ['US-NJ', 'New Jersey'], ['US-NM', 'New Mexico'], ['US-NY', 'New York'], ['US-NC', 'North Carolina'], ['US-ND', 'North Dakota'],
  ['US-MP', 'Northern Mariana Islands'], ['US-OH', 'Ohio'], ['US-OK', 'Oklahoma'], ['US-OR', 'Oregon'], ['US-PA', 'Pennsylvania'], ['US-PR', 'Puerto Rico'],
  ['US-RI', 'Rhode Island'], ['US-SC', 'South Carolina'], ['US-SD', 'South Dakota'], ['US-TN', 'Tennessee'], ['US-TX', 'Texas'], ['US-VI', 'U.S. Virgin Islands'],
  ['US-UT', 'Utah'], ['US-VT', 'Vermont'], ['US-VA', 'Virginia'], ['US-WA', 'Washington'], ['US-WV', 'West Virginia'], ['US-WI', 'Wisconsin'], ['US-WY', 'Wyoming'],
];

const NAME = new Map(PLACES);

export const WHERE_TITLE = 'Where it operates';
/** The Setup panel's id on the agent page: the review's Change link lands on it. */
export const WHERE_PANEL_ID = 'where-it-operates';
export const EVERY_STATE_WORDS = 'Every US state';
export const NOT_SET = 'Not set';
/** Under the Setup panel. */
export const TOLD_LINE = 'You told us. WhiteRoom doesn’t decide which laws apply.';
/** A citation for a place the agent doesn't operate in. */
export const NOT_HERE_WORDS = 'not where this agent operates';
/** The review's line when nothing is set. */
export const REVIEW_NOT_SET = 'Where it operates: not set. Every regulation is listed.';

/** A place's name ("New York"); a code this build doesn't list reads as it came. */
export const placeName = (code: string): string => NAME.get(code) ?? code;
/** A place's short form ("NY"). */
export const placeShort = (code: string): string => (code.startsWith('US-') ? code.slice(3) : code);

/**
 * A list of places as this build can show it, sorted by code: "US" alone, or
 * one to 56 listed places, none twice. Anything else is null (not a list).
 */
export function readCodes(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > PLACES.length) return null;
  if (!v.every((c): c is string => typeof c === 'string')) return null;
  if (v.length === 1 && v[0] === EVERY_STATE) return [EVERY_STATE];
  if (!v.every((c) => NAME.has(c)) || new Set(v).size !== v.length) return null;
  return [...v].sort();
}

/** Places a short line names before "and N more". */
const SHORT_MAX = 6;

/** "CO, NY" in the order given (the first six then "and 3 more" for a list of nine), "Every US state", or "Not set". */
export function whereShort(codes: readonly string[] | null): string {
  if (!codes) return NOT_SET;
  if (codes.includes(EVERY_STATE)) return EVERY_STATE_WORDS;
  const named = codes.slice(0, SHORT_MAX).map(placeShort).join(', ');
  return codes.length > SHORT_MAX ? `${named} and ${codes.length - SHORT_MAX} more` : named;
}

/** "Colorado, New York" in the order given, "Every US state", or "Not set". */
export function whereLong(codes: readonly string[] | null): string {
  if (!codes) return NOT_SET;
  return codes.includes(EVERY_STATE) ? EVERY_STATE_WORDS : codes.map(placeName).join(', ');
}

/** Setup's closed row: "CO, NY", "every US state" or "not set" (after "Where:"). */
export function whereSummary(codes: readonly string[] | null): string {
  const s = whereShort(codes);
  return codes && !codes.includes(EVERY_STATE) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** A UTC day as the screen says it: "Jan 1, 2027". */
export function dayWords(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(t) ? day : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export const fromWords = (day: string) => `From ${dayWords(day)}`;

export type SourceAnswer = { answer: 'applies' } | { answer: 'not_here' } | { answer: 'not_yet'; from: string };

/**
 * Whether a source applies to one agent, for display: the engine's answer in
 * the agent's `where`, read as it came. A source it doesn't list applies.
 * Not yet in force is said before the place, as the engine's rule does.
 */
export function sourceApplies(where: AgentWhere | null | undefined, source: string): SourceAnswer {
  if (!where) return { answer: 'applies' };
  const later = where.notYet.find((n) => n.source === source);
  if (later) return { answer: 'not_yet', from: later.from };
  return where.notHere.includes(source) ? { answer: 'not_here' } : { answer: 'applies' };
}

/** The words after a citation that doesn't apply to this agent; null when it applies. */
export function answerWords(a: SourceAnswer): string | null {
  return a.answer === 'not_here' ? NOT_HERE_WORDS : a.answer === 'not_yet' ? `from ${dayWords(a.from)}` : null;
}

/** A source's "From Jan 1, 2027", only while that day is after the engine's `asOf` day. */
export function sourceFrom(source: PackSource | undefined, asOf: string | null | undefined): string | null {
  return asOf && source?.from && source.from > asOf ? fromWords(source.from) : null;
}

/** "Applies to 4 of 6 agents", from the engine's summary; null when it has no count for the source. */
export function appliesTo(summary: { set: number; notSet: number; bySource: Record<string, number> } | null | undefined, source: string): string | null {
  if (!summary || !Object.hasOwn(summary.bySource, source)) return null;
  const total = summary.set + summary.notSet;
  return `Applies to ${summary.bySource[source].toLocaleString('en-US')} of ${total.toLocaleString('en-US')} ${total === 1 ? 'agent' : 'agents'}`;
}

// -- The Compliance checks filter --

/** The filter's value for agents with nothing set. */
export const FILTER_NOT_SET = 'not_set';

export interface WhereFilterOption { value: string; label: string; count: number }

/**
 * The filter's choices over one reply: each place an agent names, by name,
 * then "Not set". An agent in every US state counts under each place. Empty
 * when the reply says nothing about where agents operate.
 */
export function whereFilterOptions(items: readonly Pick<PackAgentItem, 'where'>[]): WhereFilterOption[] {
  const known = items.filter((a) => a.where);
  if (known.length === 0) return [];
  const everywhere = known.filter((a) => a.where!.codes?.includes(EVERY_STATE)).length;
  const by = new Map<string, number>();
  for (const a of known) for (const c of a.where!.codes ?? []) if (c !== EVERY_STATE) by.set(c, (by.get(c) ?? 0) + 1);
  const places = [...by].map(([value, n]) => ({ value, label: placeName(value), count: n + everywhere })).sort((a, b) => a.label.localeCompare(b.label));
  const notSet = known.filter((a) => a.where!.codes === null).length;
  return [...places, ...(notSet > 0 ? [{ value: FILTER_NOT_SET, label: NOT_SET, count: notSet }] : [])];
}

/** Whether an agent is listed under a filter value. An agent the reply says nothing about is never listed under one. */
export function whereMatches(where: AgentWhere | null | undefined, value: string): boolean {
  if (!where) return false;
  if (value === FILTER_NOT_SET) return where.codes === null;
  return !!where.codes && (where.codes.includes(EVERY_STATE) || where.codes.includes(value));
}

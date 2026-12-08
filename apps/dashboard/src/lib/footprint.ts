// The footprint's words (industry checks Rev 10, the footprint): one agent's
// models, tools and places as WhiteRoom saw them, shown on its review and in
// the downloaded report. An inventory: no line passes or fails. The system and
// data-type columns are the owner's labels from the agent register (Phase 4),
// marked "You told us"; a tool with none reads "Not labeled yet" (a dash on
// the page, the words in the report). No
// server-only imports.

import type { AgentFootprint, FootprintData, FootprintDataKind, FootprintDataWay, FootprintGuard, FootprintTag } from '@/lib/whiteroom/types';
import { formatInZone } from '@/lib/zone-time';

/** The pack question the footprint sits under. */
export const FOOTPRINT_QUESTION = 'touches';
export const FOOTPRINT_TITLE = 'Footprint';
export const SAW = 'WhiteRoom saw';
export const NOT_LABELED = 'Not labeled yet';
/** In a report downloaded before the footprint loaded, or after its read failed. */
export const FOOTPRINT_UNAVAILABLE = 'The footprint couldn’t be loaded, so it isn’t in this report. Download again once it shows.';

export const GUARD_LABEL: Record<FootprintGuard, string> = {
  blocked: 'Blocked',
  send_limited: 'Send-limited',
};

/** A tag is the owner's label, not a guard: nothing at runtime pauses the call or asks a person. */
export const TAG_LABEL: Record<FootprintTag, string> = { needs_person: 'needs a person' };

/** A tool's tags in words: "Tagged: needs a person", or null for none. */
export function tagText(tags: readonly FootprintTag[]): string | null {
  return tags.length ? `Tagged: ${tags.map((t) => TAG_LABEL[t]).join(', ')}` : null;
}

/** What guards a tool, in words: "Nothing" when no rule stops it. */
export function guardText(guards: readonly FootprintGuard[]): string {
  return guards.length ? guards.map((g) => GUARD_LABEL[g]).join(' · ') : 'Nothing';
}

/** A last-seen date as the footprint shows it, on the page and in the report: "Dec 5, 2026". */
export const seenDay = (iso: string): string => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric' }) || iso;

/** A count as the footprint shows it: "1,240". */
export const count = (n: number): string => n.toLocaleString('en-US');

/** "claude-haiku-4-5 → claude-haiku-4-5-20251001", or one name when they match. */
export function modelText(m: AgentFootprint['models'][number]): string {
  const asked = m.requested ?? 'No model named';
  if (!m.answered || m.answered === m.requested) return asked;
  return `${asked} → ${m.answered}`;
}

/** Why it may be incomplete, in one line; null when nothing says so. */
export function incompleteText(f: AgentFootprint): string | null {
  if (!f.mayBeIncomplete) return null;
  const parts: string[] = [];
  if (f.incomplete.recordingOff) parts.push('Call recording is off.');
  const n = f.incomplete.unknownToolCalls;
  if (n > 0) parts.push(`WhiteRoom couldn’t read the tools in ${count(n)} ${n === 1 ? 'reply' : 'replies'}.`);
  return `May be incomplete. ${parts.join(' ')}`.trim();
}

/** What the footprint covers: "From 1,240 calls in the last 30 days." */
export function scopeText(f: AgentFootprint): string {
  const n = f.calls.read;
  if (n === 0) return `No calls through WhiteRoom in the last ${f.window.days} days.`;
  const latest = f.calls.limitHit ? `the latest ${count(n)} calls` : `${count(n)} ${n === 1 ? 'call' : 'calls'}`;
  return `From ${latest} in the last ${f.window.days} days.`;
}

/** The caveats the page and the report both show: rules off, and each list that was cut. */
export const RULES_OFF = 'Rules are off for this WhiteRoom server, so no rule guards a tool.';
export function cutNote(f: AgentFootprint, list: 'models' | 'tools' | 'destinations'): string | null {
  if (list === 'models') return f.modelsCut ? `Showing the first ${count(f.models.length)} models.` : null;
  if (list === 'tools') return f.toolsCut ? `Showing the first ${count(f.tools.length)} tools.` : null;
  return f.destinationsCut ? 'Some places may be missing: the list of places is full.' : null;
}

/** Where the owner has no data types and a kind of data seen always means one: the button that puts those data types in the register's form. */
export const USE_AS_LABEL = 'Use as label';
/** Under a tool's name, on the page and in the report: "Used in 3 of 1,240 calls". */
export function toolLine(t: Pick<AgentFootprint['tools'][number], 'offered' | 'requested' | 'providerRun'>): string {
  return `Used in ${count(t.requested)} of ${count(t.offered)} ${t.offered === 1 ? 'call' : 'calls'}${t.providerRun ? ' · run by the provider' : ''}`;
}
/** Above the places seen for a tool, in its System cell. */
export const SEEN_HEADING = 'Web addresses in its input';
/** Beside the places seen for a tool when a cap was reached. */
export const SEEN_CUT = 'There may be more.';
/** The same, for a tool with no place shown. */
export const SEEN_CUT_NONE = 'Places may be missing.';
/** Added to "What the footprint doesn't show" when the read carries places seen. */
export const SEEN_LIMIT = 'Web addresses are those found in what the model asked a tool to do, for named agents only. They may be data the tool records rather than a system it reaches, and a tool can reach a system that never shows here.';
/** Whether the read carries places seen for any tool (absent: off for the fleet, an older engine, or a reviewer's read). */
export const hasSeen = (f: Pick<AgentFootprint, 'tools'>): boolean => f.tools.some((t) => t.seen !== undefined);

/** The kinds of data seen, in a line of the Data cell: "card numbers, email addresses". */
export const DATA_KIND_TEXT: Record<FootprintDataKind, string> = { key: 'access keys', email: 'email addresses', card: 'card numbers', vin: 'vehicle IDs' };
export const DATA_WAY_TEXT: Record<FootprintDataWay, string> = { sent: 'Sent', back: 'Returned' };
/** Beside the kinds of data seen for a tool when a cap was reached. */
export const DATA_CUT = SEEN_CUT;
/** The same, for a tool with no kind shown. */
export const DATA_CUT_NONE = 'Data seen may be missing.';
/** Added to "What the footprint doesn't show" when the read carries the kinds of data seen. */
export const DATA_LIMIT = 'Data seen covers four kinds in what a named agent’s tools were sent and returned: access keys, email addresses, card numbers and vehicle IDs. A tool can handle other data that never shows here.';
/** Whether the read carries the kinds of data seen for any tool (absent: off for the fleet, an older engine, or a reviewer's read). */
export const hasData = (f: Pick<AgentFootprint, 'tools'>): boolean => f.tools.some((t) => t.data !== undefined);
/** One line per way, sent first: "Sent: card numbers, email addresses". Kinds in the order given (most recent first). */
export function dataLines(d: FootprintData): Array<{ way: FootprintDataWay; text: string }> {
  return (['sent', 'back'] as const).flatMap((way) => {
    const kinds = [...new Set(d.kinds.filter((k) => k.way === way).map((k) => k.kind))];
    return kinds.length ? [{ way, text: `${DATA_WAY_TEXT[way]}: ${kinds.map((k) => DATA_KIND_TEXT[k]).join(', ')}` }] : [];
  });
}

/**
 * The read without the places and kinds of data seen, for a page that shows
 * the footprint as the downloaded report does (a review's page). The same
 * load when there are none.
 */
export function withoutSeen(load: FootprintLoad): FootprintLoad {
  if (load.kind !== 'ok' || (!hasSeen(load.footprint) && !hasData(load.footprint))) return load;
  return { kind: 'ok', footprint: { ...load.footprint, tools: load.footprint.tools.map((t) => { if (t.seen === undefined && t.data === undefined) return t; const { seen: _seen, data: _data, ...rest } = t; return rest; }) } };
}

/** What the footprint doesn't show, in plain words. */
export function footprintLimits(f: Pick<AgentFootprint, 'window'>): string[] {
  return [
    'Only calls that went through WhiteRoom.',
    'That a tool was called, not which record or customer.',
    'Places only for tools on a “Where tools can send data” rule, and only places not on its list. If two agents sent to the same place, only the first is shown.',
    `Up to the latest ${count(f.window.calls)} calls in ${f.window.days} days, and ${count(f.window.toolsPerCall)} tools per call. Not seen doesn’t mean not used.`,
    'System and data type are the owner’s labels, marked “You told us”. WhiteRoom doesn’t check them.',
  ];
}

/**
 * What a footprint read came to, kept apart: an engine without the action, a
 * plan or owner check that refused it, a fleet it isn't for, or a review not
 * linked to the agent (`hidden`: the block doesn't show); a failed or unreadable reply (`error`: says so, with
 * Try again); or the footprint.
 */
/** hidden `unsupportedId`: the agent's id is one the engine's API refuses, so it was never asked. */
export type FootprintLoad = { kind: 'loading' } | { kind: 'hidden'; unsupportedId?: true } | { kind: 'error' } | { kind: 'ok'; footprint: AgentFootprint };

/**
 * What the downloaded report carries: the footprint once loaded; 'unavailable'
 * while it is still loading or its read failed (the report says so); null when
 * there is none to show (no linked agent, or an engine, plan or role without it).
 */
export function reportFootprint(load: FootprintLoad | undefined): AgentFootprint | 'unavailable' | null {
  if (load?.kind === 'ok') return load.footprint;
  return load?.kind === 'loading' || load?.kind === 'error' ? 'unavailable' : null;
}

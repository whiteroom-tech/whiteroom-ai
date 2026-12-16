// Data and Risk, the page's words and small rules (sidebar and Readiness spec
// Rev 8, sections 8.1 and 8.4 to 8.6; UX spec D2 and D4). The suggestion and
// the Gap themselves are in lib/suggested-risk.ts. No server-only imports.

import { pageOfIndex } from '@whiteroom/ui/paging';
import { AGENTS_PER_PAGE } from '@/lib/agent-paging';
import type { RiskRating } from '@/lib/agent-register';
import type { RiskAgent } from '@/lib/data-risk';
import { count, type FootprintLoad } from '@/lib/footprint';
import { AGENT_ID_UNSUPPORTED } from '@/lib/engine-agent-id';
import { PLANS } from '@/lib/plans';
import { hasGap, unguardedTools, type Gap, type SuggestedLevel } from '@/lib/suggested-risk';
import { packOnPick, type PacksLoad } from '@/lib/packs';

export const DATA_RISK_TITLE = 'Data and Risk';
export const DATA_RISK_LEAD = 'What each agent touches, and how risky it is. From calls that went through WhiteRoom.';
export const SEEN_USING_NOTE = '“Seen using” is what WhiteRoom saw, not a full list of the agent’s data.';
export const ORDER_NOTE = 'Once this page has loaded, checked agents with a gap come first. The order covers this page only.';
/** A fleet read whole: the order runs across its pages. */
export const ORDER_NOTE_ALL = 'Checked agents with a gap come first, on every page.';
/** A fleet read whole, before that order is in use (still loading, or the viewer hasn't been back to page 1). */
export const ORDER_NOTE_WAITING = 'By name for now. Once page 1 has loaded, checked agents with a gap come first, on every page.';
export const NO_AGENTS = 'No agents connected yet. They appear here on their first call through WhiteRoom.';
/** Rev 8, section 8.4, word for word. */
export const REVIEWER_LINE = 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.';
export const OWNER_ONLY_LINE = 'Data and Risk is for the fleet’s owner.';
export const DATA_RISK_PLAN_LINE = `Data and Risk is on the ${PLANS.starter.name} plan and above.`;
/** The list is the registered agents only (section 8.5). The checks are named as the screen names them. */
export const REGISTERED_ONLY_OFF = 'Registered agents only while compliance checks are off.';
export const REGISTERED_ONLY_NOT_OFFERED = 'Registered agents only. Compliance checks aren’t available for this fleet.';
export const REGISTER_UNREAD = 'Couldn’t read the register, so the suggestions use calls only.';
/** Only the ratings read failed: the suggestions still use the register's answers. */
export const RATINGS_UNREAD = 'Couldn’t read your risk ratings, so the Gap can’t compare them. Suggestions still use the register.';
export const FOOTPRINT_NEEDS_NEWER = 'The footprint needs a newer WhiteRoom server.';
/** An engine without the footprint. The second sentence only when a register is read. */
export function needsNewerServerLine(registerRead: boolean): string {
  return `Footprints need a newer WhiteRoom server.${registerRead ? ' Suggestions use the register only.' : ''}`;
}
export const OWN_FLEET_LINE = 'This is one of your own fleets. Open it to see Data and Risk.';
export const SCROLL_NOTE = 'Scroll the table sideways for Owner, Your risk and Seen using.';
export const DIFFERENT_THINGS = 'Your rating and ours measure different things. A difference is worth a look, not a mistake.';
export const NOT_RATED = 'Not rated';

/**
 * Which pack the agent list reads from, from the shared packs read:
 * - `wait`: not read yet.
 * - `error`: the read failed. That is not "not offered": the page says so.
 * - `on`: a pack is on; the list is every evaluated agent.
 * - `off`: packs are offered and none is on. `not_offered`: none for this fleet, or an engine without them.
 */
export type PackChoice = { kind: 'wait' } | { kind: 'error' } | { kind: 'on'; packId: string } | { kind: 'off' } | { kind: 'not_offered' };
export function packChoice(load: PacksLoad, fleetId: string, stored: string | null = null): PackChoice {
  if (load.kind === 'loading') return { kind: 'wait' };
  if (load.kind === 'error') return { kind: 'error' };
  // Hidden for a viewer who isn't the owner reads as not offered here; the server's access check then says who they are.
  if (load.kind === 'hidden') return { kind: 'not_offered' };
  // A list read for another fleet is never used.
  if (load.data.fleetId !== fleetId) return { kind: 'wait' };
  // The person's last pick for this fleet, when it is on and offered; else the first one on.
  const on = packOnPick(load.data, stored);
  return on ? { kind: 'on', packId: on } : load.data.available.length ? { kind: 'off' } : { kind: 'not_offered' };
}

/** The page an agent is on, or 0 when it isn't in the list. */
export function pageOfAgent(agents: readonly RiskAgent[], agentId: string | null, per = AGENTS_PER_PAGE): number {
  return pageOfIndex(agentId ? agents.findIndex((a) => a.agentId === agentId) : -1, per);
}

const nameOf = (a: RiskAgent) => a.name ?? a.agentId;
/** The list's base order: by name, then id. Pages are cut from this, so a page never changes as footprints load. */
export function byName(agents: readonly RiskAgent[]): RiskAgent[] {
  return [...agents].sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0));
}

/**
 * One page's rows in Rev 8's order: checked agents with a gap first, then the
 * other checked agents, and agents still loading last; by name inside each.
 * Only this page's rows are ordered, so sorting never needs a footprint the
 * page hasn't read. The page applies it once (settledOrder), not per render.
 */
export function orderRows<T extends { agent: RiskAgent; level: SuggestedLevel; gap: Gap }>(rows: readonly T[]): T[] {
  const rank = (r: T) => (r.level === 'checking' ? 2 : hasGap(r.gap) ? 0 : 1);
  // Array.prototype.sort is stable: rows arrive by name and keep that order inside a rank.
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** Nothing on the page is still loading: every row has its suggestion and its Gap. */
export function pageSettled(rows: readonly { level: SuggestedLevel; gap: Gap }[]): boolean {
  return rows.every((r) => r.level !== 'checking' && r.gap.kind !== 'checking');
}

const n = (k: number, one: string, many: string) => `${count(k)} ${k === 1 ? one : many}`;

/**
 * "2 models · 5 tools · 1 place off the list", or "No calls yet". Null while
 * loading (the row shows a placeholder). Tools are every tool the footprint
 * lists, as its Tools table does. A list the engine cut reads "5+".
 */
export function seenUsingText(load: FootprintLoad): string | null {
  if (load.kind === 'loading') return null;
  if (load.kind === 'error') return 'Couldn’t load';
  if (load.kind === 'hidden') return load.unsupportedId ? AGENT_ID_UNSUPPORTED : 'Not available';
  const f = load.footprint;
  if (f.calls.read === 0) return 'No calls yet';
  const plus = (text: string, cut: boolean) => (cut ? text.replace(/^(\S+)/, '$1+') : text);
  const parts = [plus(n(f.models.length, 'model', 'models'), f.modelsCut), plus(n(f.tools.length, 'tool', 'tools'), f.toolsCut)];
  if (f.destinations.length > 0) parts.push(plus(n(f.destinations.length, 'place off the list', 'places off the list'), f.destinationsCut));
  return parts.join(' · ');
}

/**
 * The Footprint row on Data and Risk (collapsed view Rev 1): its closed line, "2 models · 5 tools · 1 place off the
 * list", with "N unguarded" and "may be incomplete" when so, and whether it opens by itself: the footprint may be
 * incomplete, a tool asked for has no rule guarding it (as the Gap counts it: none while rules are off), a place is
 * off the list, or the read failed (its Try again is inside; said in red).
 */
export function footprintRow(load: FootprintLoad): { line: string; attention: boolean; tone?: 'warn' | 'bad' } {
  if (load.kind === 'loading') return { line: 'Loading…', attention: false };
  if (load.kind === 'error') return { line: 'Couldn’t load', attention: true, tone: 'bad' };
  if (load.kind === 'hidden') return { line: 'Not available', attention: false };
  const f = load.footprint;
  // No calls read: nothing to count. A read that may be incomplete still says so, and opens.
  if (f.calls.read === 0) return f.mayBeIncomplete ? { line: 'No calls yet · may be incomplete', attention: true, tone: 'warn' } : { line: 'No calls yet', attention: false };
  const plus = (text: string, cut: boolean) => (cut ? text.replace(/^(\S+)/, '$1+') : text);
  const unguarded = unguardedTools(f).length;
  const parts = [
    plus(n(f.models.length, 'model', 'models'), f.modelsCut),
    plus(n(f.tools.length, 'tool', 'tools'), f.toolsCut),
    plus(n(f.destinations.length, 'place off the list', 'places off the list'), f.destinationsCut),
  ];
  if (unguarded > 0) parts.push(`${count(unguarded)} unguarded`);
  if (f.mayBeIncomplete) parts.push('may be incomplete');
  const attention = f.mayBeIncomplete || unguarded > 0 || f.destinations.length > 0;
  return attention ? { line: parts.join(' · '), attention, tone: 'warn' } : { line: parts.join(' · '), attention };
}

/**
 * The agent Data and Risk opens on when the address names none: once the rows have settled in their gap-first
 * order, the first row with a gap, else the top row. Null with no rows.
 */
export function firstPick<T extends { agent: RiskAgent; gap: Gap }>(ordered: readonly T[]): string | null {
  return (ordered.find((r) => hasGap(r.gap)) ?? ordered[0])?.agent.agentId ?? null;
}

/** The owner's rating and the suggestion name different levels: only High and Medium are compared, and only with a rating. */
export function ratingDiffers(level: SuggestedLevel, rating: RiskRating | null): boolean {
  return rating !== null && (level === 'high' || level === 'medium') && rating !== level;
}

/** The address of an agent on Data and Risk. */
export function dataRiskHref(base: string, params: URLSearchParams | { toString(): string }, agentId: string): string {
  const q = new URLSearchParams(params.toString());
  q.set('agent', agentId);
  return `${base}?${q.toString()}`;
}

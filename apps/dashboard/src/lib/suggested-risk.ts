// Suggested risk for Data and Risk (sidebar and Readiness spec Rev 8, sections
// 8.2, 8.3 and 8.5): what WhiteRoom suggests from an agent's footprint ("WhiteRoom
// saw") and the few register answers it reads ("You told us"), the Gap beside
// the owner's own rating, and the bounded order footprints load in.
//
// Plain functions of what was read: nothing here reads the engine, and the
// suggestion never changes the owner's rating, the register or a sign-off.
// It is a first guess, always said as "Suggested". No server-only imports.

import { RISK_INPUTS_MAX, type RiskInputs, type RiskRating } from '@/lib/agent-register';
import { count, type FootprintLoad } from '@/lib/footprint';
import type { AgentFootprint } from '@/lib/whiteroom/types';

/** What the suggestion says. `no_signs` is not a low rating: it says what was seen, not how risky the agent is. */
export type SuggestedLevel = 'high' | 'medium' | 'no_signs' | 'not_enough' | 'checking';

export const SUGGESTED_LABEL: Record<SuggestedLevel, string> = {
  high: 'High',
  medium: 'Medium',
  no_signs: 'No warning signs seen',
  not_enough: 'Not enough to say',
  checking: 'Checking',
};

/**
 * What the register read came to for one agent, kept apart:
 * - `loading`: not read yet.
 * - `not_offered`: this fleet has no register to read (industry checks off or not offered).
 * - `failed`: the risk inputs read failed.
 * - `ok`: read; `inputs` is null when the agent has no entry.
 */
export type RegisterRead =
  | { kind: 'loading' }
  | { kind: 'not_offered' }
  | { kind: 'failed' }
  | { kind: 'ok'; inputs: RiskInputs | null };

export type RiskSignId = 'needs_person_not_blocked' | 'automates_decisions' | 'sensitive_tool_sent' | 'sent_off_list' | 'tool_unguarded' | 'affects_people';

/** One warning sign found. `tool`: the tool the reason names, so a screen can set it in mono. */
export interface RiskSign {
  id: RiskSignId;
  level: 'high' | 'medium';
  reason: string;
  tool?: string;
}

export interface SuggestedRisk {
  level: SuggestedLevel;
  /** High or Medium: the first sign's reason. Not enough to say: the first thing missing. Otherwise null. */
  reason: string | null;
  /** Every sign found, High before Medium, in the spec's order. */
  signs: RiskSign[];
  /** Tools the agent asked for that no rule guards, from a loaded footprint. */
  unguarded: number;
  /**
   * The first piece of evidence missing, whatever the level: a sign found
   * with the footprint failed, cut, from an older engine or with no calls is
   * still short of the full picture. Null when nothing is missing, and while checking.
   */
  missing: string | null;
}

export const NEEDS_NEWER_SERVER = 'Needs a newer WhiteRoom server';

/** The engine keeps a tool's name on a place cut to this length (its STORED_TOOL_MAX), so a labelled tool is matched cut the same way. */
const STORED_TOOL_MAX = 128;

const bytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const times = (n: number) => `${count(n)} ${n === 1 ? 'time' : 'times'}`;

/** The tools the model asked to run. WhiteRoom doesn't see whether one ran. Most asked for first. */
function askedFor(f: AgentFootprint): AgentFootprint['tools'] {
  return f.tools.filter((t) => t.requested > 0).sort((a, b) => b.requested - a.requested || bytes(a.name, b.name));
}

/**
 * Tools asked for with no guard at all. The engine's own `guards`: Watch-mode
 * rules and provider-run tools a rule can't stop are already left out. None
 * while rules are off for the server: the engine then sends no guard for any
 * tool, which says nothing about one tool. "Rules are off" is the message.
 */
export function unguardedTools(f: AgentFootprint): string[] {
  if (!f.rulesOn) return [];
  return askedFor(f).filter((t) => t.guards.length === 0).map((t) => t.name);
}

function footprintSigns(f: AgentFootprint, register: RiskInputs | null): RiskSign[] {
  const out: RiskSign[] = [];
  const asked = askedFor(f);
  // A tag is not a guard, and send_limited is not blocked: only `blocked` stops the tool.
  const person = asked.find((t) => t.tags.includes('needs_person') && !t.guards.includes('blocked'));
  if (person) {
    out.push({ id: 'needs_person_not_blocked', level: 'high', tool: person.name, reason: `${person.name} needs a person, was asked for ${times(person.requested)}, and no rule blocks it.` });
  }
  // Matched by the tool's name as recorded, never by a label's words.
  const sensitive = new Set((register?.sensitiveTools ?? []).flatMap((t) => [t, t.slice(0, STORED_TOOL_MAX)]));
  const sent = f.destinations.find((d) => sensitive.has(d.tool));
  if (sent) {
    out.push({ id: 'sensitive_tool_sent', level: 'high', tool: sent.tool, reason: `${sent.tool}, which you labelled as handling sensitive data, was seen asking to send to a place not on the list.` });
  }
  // Seen asking to send includes calls WhiteRoom blocked: a risk signal, not proof data left.
  if (f.destinations.length > 0) out.push({ id: 'sent_off_list', level: 'medium', reason: 'A tool was seen asking to send to a place not on the list.' });
  const open = unguardedTools(f)[0];
  if (open !== undefined) out.push({ id: 'tool_unguarded', level: 'medium', tool: open, reason: `${open} has no rule guarding it.` });
  return out;
}

function registerSigns(r: RiskInputs): RiskSign[] {
  const affects = r.consumerImpact === true || r.financialImpact === true;
  if (!affects) return [];
  const out: RiskSign[] = [{ id: 'affects_people', level: 'medium', reason: 'You told us it affects customers or money.' }];
  if (r.decisionRole === 'automates') out.unshift({ id: 'automates_decisions', level: 'high', reason: 'You told us it automates decisions that affect customers or money.' });
  return out;
}

/** The spec's order: High before Medium, and within a level the table's rows top to bottom. */
const SIGN_ORDER: RiskSignId[] = ['needs_person_not_blocked', 'automates_decisions', 'sensitive_tool_sent', 'sent_off_list', 'tool_unguarded', 'affects_people'];

/** The first thing missing for "No warning signs seen", in the spec's order; null when nothing is. */
function firstMissing(footprint: FootprintLoad, register: RegisterRead): string | null {
  if (footprint.kind === 'hidden' && footprint.unsupportedId) return 'The footprint isn’t available for this agent id.';
  if (footprint.kind !== 'ok') return 'The footprint couldn’t be loaded.';
  const f = footprint.footprint;
  // Absent is never read as 0: an engine without the count can't rule out places kept under another agent.
  if (f.destinationsElsewhere === undefined) return NEEDS_NEWER_SERVER;
  if (f.calls.read === 0) return `No calls in the last ${f.window.days} days.`;
  if (f.calls.limitHit || f.modelsCut || f.toolsCut || f.destinationsCut) return 'The footprint was cut short.';
  if (f.incomplete.recordingOff) return 'Call recording is off.';
  if (f.mayBeIncomplete) return 'The footprint may be incomplete.';
  if (!f.rulesOn) return 'Rules are off for this WhiteRoom server.';
  if (f.destinationsElsewhere > 0) {
    return seenElsewhere(f.destinationsElsewhere);
  }
  if (register.kind === 'not_offered') return 'This fleet has no register.';
  if (register.kind !== 'ok') return 'The register couldn’t be read.';
  if (!register.inputs) return 'No register entry yet.';
  if (register.inputs.decisionRole === null) return 'The register doesn’t give its role in decisions.';
  if (register.inputs.consumerImpact === null || register.inputs.financialImpact === null) return 'The register doesn’t say whether it affects customers or money.';
  return null;
}

/**
 * The suggested risk for one agent (Rev 8, section 8.2).
 *
 * Step 1: any warning sign counts, even with other evidence missing, and the
 * highest wins. A sign from the register alone counts with no calls and no
 * footprint. Step 2, with no sign: "No warning signs seen" only when nothing
 * is missing; otherwise "Not enough to say" with the first thing missing.
 * While either read is still loading it is "Checking".
 */
export function suggestedRisk(footprint: FootprintLoad, register: RegisterRead): SuggestedRisk {
  if (footprint.kind === 'loading' || register.kind === 'loading') return { level: 'checking', reason: null, signs: [], unguarded: 0, missing: null };
  const inputs = register.kind === 'ok' ? register.inputs : null;
  const f = footprint.kind === 'ok' ? footprint.footprint : null;
  const signs = [...(f ? footprintSigns(f, inputs) : []), ...(inputs ? registerSigns(inputs) : [])]
    .sort((a, b) => SIGN_ORDER.indexOf(a.id) - SIGN_ORDER.indexOf(b.id));
  const unguarded = f ? unguardedTools(f).length : 0;
  const missing = firstMissing(footprint, register);
  if (signs.length) return { level: signs[0].level, reason: signs[0].reason, signs, unguarded, missing };
  return missing === null ? { level: 'no_signs', reason: null, signs, unguarded, missing } : { level: 'not_enough', reason: missing, signs, unguarded, missing };
}

/** "2 places off the list were first seen under another agent." */
const seenElsewhere = (n: number): string =>
  `${count(n)} ${n === 1 ? 'place off the list was' : 'places off the list were'} first seen under another agent.`;

/**
 * The line the footprint shows the owner when places were first seen under
 * another agent (Rev 8, section 8.2). Null for none, for a reviewer and for
 * an engine without the count: a reviewer learns nothing about other agents.
 */
export function elsewhereLine(f: Pick<AgentFootprint, 'destinationsElsewhere'>, role: 'owner' | 'reviewer'): string | null {
  const n = f.destinationsElsewhere;
  if (role !== 'owner' || n === undefined || n <= 0) return null;
  return `${seenElsewhere(n)} This agent’s tools may have sent there too.`;
}

// ── Gap (sections 8.1 and 8.3) ────────────────────────────────────────────

const RATING_RANK: Record<RiskRating, number> = { low: 1, medium: 2, high: 3 };

/** The owner's rating sits below the suggestion: suggested High with Medium or Low, or suggested Medium with Low. Never compared for any other suggestion, or with no rating. */
export function ratingIsLower(level: SuggestedLevel, rating: RiskRating | null): boolean {
  if (rating === null || (level !== 'high' && level !== 'medium')) return false;
  return RATING_RANK[rating] < RATING_RANK[level];
}

/**
 * The Gap column for one agent.
 * - `rating_lower`: "Your rating is lower". `unguarded` is carried too, for a screen that wants both.
 * - `unguarded`: tools asked for with no guard, when the rating isn't lower.
 * - `none`: only ever with "No warning signs seen".
 * - `not_enough`: evidence is missing. Also for a High or Medium suggestion (a register sign, say) when the
 *   rating isn't lower, no tool is seen unguarded and the footprint or the register is short: "Not enough data".
 * - `checking`: still loading.
 * - `unnamed`: a High or Medium suggestion with all the evidence in, where the rating isn't lower (or isn't set)
 *   and no tool is unguarded. The spec gives this case no words and "None" is kept for "No warning signs seen", so it has no text here.
 */
export type Gap =
  | { kind: 'rating_lower'; unguarded: number }
  | { kind: 'unguarded'; tools: number }
  | { kind: 'none' }
  | { kind: 'not_enough' }
  | { kind: 'checking' }
  | { kind: 'unnamed' };

export function gapOf(suggested: Pick<SuggestedRisk, 'level' | 'unguarded' | 'missing'>, rating: RiskRating | null): Gap {
  if (suggested.level === 'checking') return { kind: 'checking' };
  if (suggested.level === 'no_signs') return { kind: 'none' };
  if (suggested.level === 'not_enough') return { kind: 'not_enough' };
  if (ratingIsLower(suggested.level, rating)) return { kind: 'rating_lower', unguarded: suggested.unguarded };
  if (suggested.unguarded > 0) return { kind: 'unguarded', tools: suggested.unguarded };
  return suggested.missing !== null ? { kind: 'not_enough' } : { kind: 'unnamed' };
}

/** The Gap column's words; null where the spec gives none (still checking, or `unnamed`). */
export function gapText(gap: Gap): string | null {
  if (gap.kind === 'rating_lower') return 'Your rating is lower';
  if (gap.kind === 'unguarded') return `${count(gap.tools)} ${gap.tools === 1 ? 'tool' : 'tools'} unguarded`;
  if (gap.kind === 'none') return 'None';
  if (gap.kind === 'not_enough') return 'Not enough data';
  return null;
}

/** A gap worth a look: these rows sort first. */
export const hasGap = (gap: Gap): boolean => gap.kind === 'rating_lower' || gap.kind === 'unguarded';

// ── Bounded footprint loading (section 8.5) ───────────────────────────────

/**
 * Footprint reads in flight at once. Each reads up to 2,000 calls and the
 * engine has 15 database connections, so the lower of the spec's "two or three".
 */
export const FOOTPRINTS_AT_ONCE = 2;

export interface FootprintPlan {
  /** The agents still to read, in order: the selected agent, then the visible rows top to bottom. */
  order: string[];
  atOnce: number;
}

/**
 * Which footprints to read for one view of the page, and in what order: the
 * selected agent first, then the visible rows, each once. Never more than a
 * page of rows plus the selected agent, however many rows are passed, so a
 * page load can't scan the fleet. `settled`: agents whose read already
 * finished for this fleet (loaded or failed), which aren't read again.
 */
export function footprintLoadPlan(view: { selected: string | null; visible: readonly string[]; settled?: Iterable<string> }): FootprintPlan {
  const settled = new Set(view.settled ?? []);
  // RISK_INPUTS_MAX caps footprints as well as risk inputs: a view never reads more agents than one risk inputs read takes.
  const wanted = [...(view.selected ? [view.selected] : []), ...view.visible.slice(0, RISK_INPUTS_MAX)];
  const order = [...new Set(wanted)].filter((id) => id && !settled.has(id));
  return { order, atOnce: FOOTPRINTS_AT_ONCE };
}

/**
 * The reads to start now: the next agents in the plan's order, up to what
 * `atOnce` leaves free. Every read in flight takes a place, including one
 * for a row that has since left the plan (its queue place was dropped, but
 * the engine is still working on it).
 */
export function nextFootprintLoads(plan: FootprintPlan, state: { inFlight: Iterable<string>; settled: Iterable<string> }): string[] {
  const inFlight = new Set(state.inFlight);
  const settled = new Set(state.settled);
  const free = Math.max(0, plan.atOnce - inFlight.size);
  return plan.order.filter((id) => !inFlight.has(id) && !settled.has(id)).slice(0, free);
}

/**
 * The calls to start now on an engine that reads many agents' footprints in one call, each a list of agents. The
 * selected agent is asked for on its own first, so its panels never wait on the rest (also when it is selected
 * while a call that holds it is still out); the others go in one call, `max` agents at most. Every call in flight
 * takes one of the plan's places, as a read for one agent does.
 */
export function nextFootprintCalls(plan: FootprintPlan, state: { selected: string | null; inFlight: ReadonlyArray<readonly string[]> }, max: number): string[][] {
  const { selected, inFlight } = state;
  const out: string[][] = [];
  let free = Math.max(0, plan.atOnce - inFlight.length);
  if (free > 0 && selected && plan.order.includes(selected) && !inFlight.some((c) => c.length === 1 && c[0] === selected)) {
    out.push([selected]);
    free--;
  }
  const asked = new Set(inFlight.flat());
  const rest = plan.order.filter((id) => id !== selected && !asked.has(id)).slice(0, max);
  if (free > 0 && rest.length) out.push(rest);
  return out;
}

/** Whose view a read was asked for: the signed-in user, the fleet and the agent. */
export interface FootprintAsk { userId: string; fleetId: string; agentId: string }

/** Whether a reply still belongs on screen: same user, same fleet, and an agent the view still shows (selected or visible). A reply for an old fleet, agent or session is dropped. */
export function keepsFootprintReply(asked: FootprintAsk, now: { userId: string; fleetId: string; selected: string | null; visible: readonly string[] }): boolean {
  return asked.userId === now.userId && asked.fleetId === now.fleetId && (asked.agentId === now.selected || now.visible.includes(asked.agentId));
}

// Agent status on Compliance checks (sidebar and Readiness build spec Rev 8,
// section 9.2): one word per agent, worked out from what pack_status says of
// its settings now and the engine's sign-off summary (9.3). Pure: no reads, no
// clock of its own. The first rule that matches wins.
//
// Missing data is Unknown or Not checked, never Passing. The status never
// hides a failing setting: the Review column shows those whatever this says.

import { counted } from '@/lib/format';
import { changeReasonText, requiredReasonText } from '@/lib/reviews';
import type { AgentSignoffSigned, PackAgentItem, PackStatusResult } from '@/lib/whiteroom/types';

export type Standing =
  | 'failing' | 'needs_setup' | 'needs_review' | 'unknown' | 'not_checked' | 'not_signed_off' | 'passing_with_exceptions' | 'passing';

/** The table's sort, and the count line's order: what needs someone first. */
export const STANDING_ORDER: readonly Standing[] = [
  'failing', 'needs_setup', 'needs_review', 'unknown', 'not_checked', 'not_signed_off', 'passing_with_exceptions', 'passing',
];

export const STANDING_LABEL: Record<Standing, string> = {
  failing: 'Failing',
  needs_setup: 'Needs setup',
  needs_review: 'Needs review',
  unknown: 'Unknown',
  not_checked: 'Not checked',
  not_signed_off: 'Not signed off',
  passing_with_exceptions: 'Passing with exceptions',
  passing: 'Passing',
};

/** The colour that goes with the word (never without it). `plain` statuses show a ring, the others a filled dot. */
export const STANDING_TONE: Record<Standing, 'ok' | 'warn' | 'bad' | 'plain'> = {
  failing: 'bad', needs_setup: 'warn', needs_review: 'warn', unknown: 'plain', not_checked: 'plain', not_signed_off: 'plain',
  passing_with_exceptions: 'warn', passing: 'ok',
};

/** The reasons that are the same every time. The rest carry a count or a date. */
export const STANDING_REASON = {
  signoffUnread: 'Sign-off couldn’t be read',
  notApproved: 'Not approved',
  recordingOff: 'Call recording is off',
  recordingUnread: 'Call recording couldn’t be read',
  signedForAnother: 'Signed off for another agent',
  changed: 'Changed since sign-off',
  callsNotChecked: 'Calls not checked yet',
  callsNotRecorded: 'Some calls weren’t recorded',
  signAgain: 'Sign off again now it has calls',
  cantCompareTools: 'This server can’t compare tools',
  neverChecked: 'Not checked yet',
  watchOff: 'Change watch is off',
  noRecentCalls: 'No recent calls',
  practiceIncomplete: 'Practice test incomplete',
  statementsOpen: 'Statements not confirmed',
  notSignedOff: 'Not signed off',
} as const;

export interface AgentStanding {
  status: Standing;
  /** One short line under the word; null when there is nothing to add (Passing). */
  reason: string | null;
  /** Which of the eight rules matched (9.2's table). */
  rule: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
}

/** What the rules read beside the agent's own row: the pack shown, two of the reply's flags, and today. */
export interface StandingContext {
  pack: { id: string; version: number };
  /** null: the reply didn't say. Never read as on. */
  recordingOn: boolean | null;
  /** For "No calls in the last <n> days"; null when the reply didn't say. */
  lookbackDays: number | null;
  /** Today as a UTC day (YYYY-MM-DD), the way the engine compares an exception's end date. */
  today: string;
}

export function standingContext(status: Pick<PackStatusResult, 'pack' | 'flags'>, now: Date): StandingContext {
  return {
    pack: { id: status.pack.id, version: status.pack.version },
    recordingOn: status.flags.recordingOn, lookbackDays: status.flags.lookbackDays,
    today: now.toISOString().slice(0, 10),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 3" for a UTC day, with the year when it isn't today's: the day as stored, in no time zone. */
function dayText(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}${day.slice(0, 4) === today.slice(0, 4) ? '' : `, ${y}`}`;
}

/** The engine's sentence as one short line: its first sentence, without the full stop. */
const line = (sentence: string) => sentence.split('. ')[0].replace(/\.$/, '');

type Agent = Pick<PackAgentItem, 'agentId' | 'state' | 'rows' | 'notPassed' | 'notSetUp' | 'signoff'>;

/** The summary's sign-off when it is for this agent, this pack and this version of it. Else it backs nothing. */
function currentSignoff(agent: Agent, ctx: StandingContext): AgentSignoffSigned | null {
  const s = agent.signoff;
  return s?.kind === 'signed' && s.signedAgentId === agent.agentId && s.packId === ctx.pack.id && s.packVersion === ctx.pack.version ? s : null;
}

/** Rows of `ids` (out of the engine's count) that no live exception covers. A count with no id to match is never covered. */
function uncovered(ids: readonly string[], count: number, covered: ReadonlySet<string>): { ids: string[]; count: number } {
  const all = [...new Set(ids)];
  const open = all.filter((id) => !covered.has(id));
  return { ids: open, count: Math.max(open.length, count - (all.length - open.length)) };
}

/** The settings counts as rules 2 and 3 say them. */
const didntPass = (n: number) => `${counted(n, 'setting')} didn’t pass`;
const notSetUp = (n: number) => `${counted(n, 'setting')} not set up`;

/** Why a signed agent needs a fresh look (rule 4), or null. */
function reviewReason(agent: Agent, s: AgentSignoffSigned, current: boolean, ctx: StandingContext): string | null {
  if (ctx.recordingOn === false) return STANDING_REASON.recordingOff;
  if (s.state === 'review_required') return line(requiredReasonText(s.reviewRequired[0] ?? ''));
  // The engine says both of these as Review required. Said here too, so a sign-off that isn't this agent's, or holds a lapsed exception, never backs a pass.
  if (!current) return s.signedAgentId !== agent.agentId ? STANDING_REASON.signedForAnother : line(requiredReasonText('pack_version_changed'));
  if (s.outcome === 'approved_with_exceptions' && s.exceptions.some((e) => e.endsOn < ctx.today)) return line(requiredReasonText('exception_expired'));
  // A watch that is off (null) is rule 5's, not "never checked".
  const w = s.changed;
  if (!w) return null;
  if (w.reasons.length) return line(changeReasonText(w.reasons[0].reason));
  if (w.changedAt !== null) return STANDING_REASON.changed;
  if (w.notCheckedSince !== null) return w.notCheckedReason === 'recording_off' ? STANDING_REASON.recordingOff : STANDING_REASON.callsNotChecked;
  if (w.notRecorded !== null) return STANDING_REASON.callsNotRecorded;
  if (!w.toolsCompared) return s.baselineSource === 'practice' ? STANDING_REASON.signAgain : STANDING_REASON.cantCompareTools;
  if (w.lastCheckedAt === null) return STANDING_REASON.neverChecked;
  return null;
}

/**
 * One agent's status. `agent` is a pack_status row as readPackStatus returned
 * it (its `signoff` already checked field by field).
 */
export function agentStanding(agent: Agent, ctx: StandingContext): AgentStanding {
  const s = agent.signoff;
  // 1. No summary (an older engine, or not asked), one the engine or the dashboard couldn't read.
  if (!s || s.kind === 'unknown') return { status: 'unknown', reason: STANDING_REASON.signoffUnread, rule: 1 };

  const current = currentSignoff(agent, ctx);
  // An exception counts only from the current sign-off, only when that was Approved with exceptions, and only through its end date.
  const exceptions = current?.outcome === 'approved_with_exceptions' ? current.exceptions : [];
  const live = exceptions.filter((e) => e.endsOn >= ctx.today);
  const covered = new Set(live.map((e) => e.rowId));

  // 2. Not approved, or a setting didn't pass that no exception covers.
  if (current?.outcome === 'not_approved') return { status: 'failing', reason: STANDING_REASON.notApproved, rule: 2 };
  const failed = uncovered(agent.notPassed, agent.rows.notPassed, covered);
  if (failed.count > 0) {
    const lapsed = exceptions.filter((e) => e.endsOn < ctx.today && failed.ids.includes(e.rowId)).map((e) => e.endsOn).sort().at(-1);
    return { status: 'failing', reason: lapsed ? `Exception expired ${dayText(lapsed, ctx.today)}` : didntPass(failed.count), rule: 2 };
  }

  // 3. A setting isn't set up that no exception covers.
  const unset = uncovered(agent.notSetUp, agent.rows.notSetUp, covered);
  if (unset.count > 0) return { status: 'needs_setup', reason: notSetUp(unset.count), rule: 3 };

  // 4. Signed, and something asks for a fresh look.
  if (s.kind === 'signed') {
    const why = reviewReason(agent, s, current !== null, ctx);
    if (why) return { status: 'needs_review', reason: why, rule: 4 };
  }

  // 5. Something WhiteRoom couldn't check.
  const notChecked = (reason: string): AgentStanding => ({ status: 'not_checked', reason, rule: 5 });
  if (agent.rows.incomplete > 0) return notChecked(`${counted(agent.rows.incomplete, 'setting')} not checked`);
  if (ctx.recordingOn !== true) return notChecked(ctx.recordingOn === false ? STANDING_REASON.recordingOff : STANDING_REASON.recordingUnread);
  if (s.kind === 'signed' && s.changed === null) return notChecked(STANDING_REASON.watchOff);
  if (agent.state === 'registered') return notChecked(ctx.lookbackDays === null ? STANDING_REASON.noRecentCalls : `No calls in the last ${counted(ctx.lookbackDays, 'day')}`);
  if (s.kind === 'signed') {
    // A practice row is done when it passed or a live exception covers it.
    if (s.evidence.practice.some((p) => p.status !== 'passed' && !covered.has(p.rowId))) return notChecked(STANDING_REASON.practiceIncomplete);
    if (s.evidence.statements.confirmed < s.evidence.statements.total) return notChecked(STANDING_REASON.statementsOpen);
  }

  // 6. Everything above is clean, and nobody has signed.
  if (s.kind !== 'signed') return { status: 'not_signed_off', reason: STANDING_REASON.notSignedOff, rule: 6 };

  // 7. Approved with exceptions, and every open row is covered.
  if (s.outcome === 'approved_with_exceptions') {
    // Rule 4 has already taken a sign-off whose exceptions have all ended, so one is live here.
    const until = live.map((e) => e.endsOn).sort()[0] ?? ctx.today;
    return { status: 'passing_with_exceptions', reason: `${counted(live.length, 'exception')}, until ${dayText(until, ctx.today)}`, rule: 7 };
  }

  // 8. Approved, and everything checked out.
  return { status: 'passing', reason: null, rule: 8 };
}

/**
 * The reason to show under the status word, or null. Left out when it would
 * only repeat the word, or when it is the settings count and the Review column
 * beside it says the same number. A count that differs (a live exception
 * covers some rows) stays, and so does every other reason.
 */
export function shownReason({ agent, standing }: StandingRow<Agent>): string | null {
  const { reason, rule, status } = standing;
  if (!reason || reason === STANDING_LABEL[status]) return null;
  if (rule === 2 && reason === didntPass(agent.rows.notPassed)) return null;
  if (rule === 3 && reason === notSetUp(agent.rows.notSetUp)) return null;
  return reason;
}

export interface StandingRow<A extends Agent = PackAgentItem> { agent: A; standing: AgentStanding }

/** The table's order: by status (STANDING_ORDER), then by agent id. */
export function compareStanding(a: StandingRow<Agent>, b: StandingRow<Agent>): number {
  return STANDING_ORDER.indexOf(a.standing.status) - STANDING_ORDER.indexOf(b.standing.status)
    || (a.agent.agentId < b.agent.agentId ? -1 : a.agent.agentId > b.agent.agentId ? 1 : 0);
}

/** Every evaluated agent with its status, in the table's order. `now`: the clock, passed in. */
export function fleetStandings(status: Pick<PackStatusResult, 'pack' | 'flags' | 'agents'>, now: Date): StandingRow[] {
  const ctx = standingContext(status, now);
  return status.agents.items.map((agent) => ({ agent, standing: agentStanding(agent, ctx) })).sort(compareStanding);
}

/** How many agents have each status. Over every evaluated agent, never one page of the table. */
export function standingCounts(rows: ReadonlyArray<{ standing: AgentStanding }>): Record<Standing, number> {
  const counts = Object.fromEntries(STANDING_ORDER.map((s) => [s, 0])) as Record<Standing, number>;
  for (const r of rows) counts[r.standing.status]++;
  return counts;
}

export const AGENTS_MAY_BE_MISSING = 'Some agents may not be counted.';
export const SIGNOFFS_UNREAD = 'Some sign-offs couldn’t be read.';

export interface CountLine {
  /** Agents with a status: the evaluated set, which is not always the whole fleet. */
  evaluated: number;
  /** One part per status that has agents, in STANDING_ORDER. Each filters the table. */
  parts: Array<{ status: Standing; label: string; count: number }>;
  /** What to say under the line: agents that may be missing, sign-offs that couldn't be read. */
  notes: string[];
}

/** The count line: "6 agents evaluated · Failing 2 · Needs review 1 · Needs setup 3", as data. */
export function countLine(status: Pick<PackStatusResult, 'flags' | 'signoffComplete'>, rows: ReadonlyArray<{ standing: AgentStanding }>): CountLine {
  const counts = standingCounts(rows);
  return {
    evaluated: rows.length,
    parts: STANDING_ORDER.filter((s) => counts[s] > 0).map((s) => ({ status: s, label: STANDING_LABEL[s], count: counts[s] })),
    notes: [...(status.flags.agentsMayBeMissing ? [AGENTS_MAY_BE_MISSING] : []), ...(status.signoffComplete ? [] : [SIGNOFFS_UNREAD])],
  };
}

/** The count line's filter: rows with the picked status, or every row when none is picked. */
export function standingFilter(picked: Standing | null): (row: { standing: AgentStanding }) => boolean {
  return (row) => picked === null || row.standing.status === picked;
}

// Pure helpers for Home: agent status and progress
// lines, plain-language activity rows, live-feed rows and today's window.
// No React, so the wording rules can be unit-tested directly.

import type { AgentState, TagTone } from '@whiteroom/ui';
import type { AgentHold, AgentInfo, AuditEntry, FleetHourlyDataPoint, FleetReport, ShiftMeasures } from '@/lib/whiteroom/types';
import { deriveDisplayStatus } from '@/lib/fleet-helpers';
import { fmtDay, fmtLength, fmtTime, fmtWhen, plural, usd, HOUR_MS } from '@/lib/format';
import { dayKey, startOfDay } from '@/lib/zone-time';
import { classifyAction, eventModel, prettyToolName, shortArg } from '@/lib/activity';
import { MODE_LABEL } from '@/lib/vocab';

// ── Agents ───────────────────────────────────────────────────────────────

const STATE_OF: Record<string, AgentState> = {
  working: 'working',
  resting: 'resting',
  idle: 'idle',
  handover_out: 'handover',
  stale: 'stale',
  disconnected: 'disconnected',
};

/** Home's note when some agents were named from their prompt: agents sharing a prompt count as one. Null when none were. */
export function inferredNameNote(agents: Pick<AgentInfo, 'nameInferred'>[]): string | null {
  const n = agents.filter((a) => a.nameInferred).length;
  if (n === 0) return null;
  return `${n === 1 ? '1 agent has' : `${n} agents have`} no name set, so WhiteRoom named ${plural(n, 'it', 'them')} from ${plural(n, 'its', 'their')} instructions. Agents with the same instructions count as one. Give each agent its own name with the x-whiteroom-agent header.`;
}

export function agentState(a: Pick<AgentInfo, 'status' | 'minutesRemaining' | 'hold'> & { stale?: boolean; disconnected?: boolean }): AgentState {
  if (a.hold) return a.hold.state;
  return STATE_OF[deriveDisplayStatus(a.status, a.stale, a.minutesRemaining, a.disconnected)] ?? 'idle';
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;
/** How long a run has gone: "9.4 min" under an hour, else "25 h 25 min" (fmtLength), never 1525.2 min. */
export const runMinutes = (minutes: number): string => {
  // Rounded to what is shown before picking the form, so 59.96 reads "1 h 00 min", never "60 min".
  const shown = oneDecimal(Math.max(0, minutes));
  return shown < 60 ? `${shown} min` : fmtLength(minutes * 60);
};

/**
 * The agent's shift under way, or null when it has none (audit M14). Older
 * engines send no currentShift and, for an agent not working or resting,
 * lifetime totals in the shift fields: those never count as a shift.
 */
export function currentShift(a: AgentInfo): ShiftMeasures | null {
  if (a.currentShift !== undefined) return a.currentShift;
  if (a.status !== 'working' && a.status !== 'resting') return null;
  return { watchNumber: a.watchNumber || 1, tokensUsed: a.tokensUsed || 0, tasksCompleted: a.tasksCompleted || 0, minutesWorked: a.minutesWorked || 0 };
}

/** "1 task", "5 tasks". */
export const taskWord = (n: number) => `${n} ${plural(n, 'task')}`;

/**
 * The card's run line in parts, so the run number can link to the run and the
 * table can show just the tasks: "Run #8 · 62 tasks · 9.4 min so far" while
 * working, "Last run #41 · 5 tasks · waiting for work" otherwise. `tasks` is
 * null when there's no run yet; `run` too, or when the run has no number.
 */
export function runLine(a: AgentInfo, state: AgentState = agentState(a)): { label: string; run: number | null; tasks: string | null; status: string } {
  const shift = currentShift(a);
  const held = state === 'paused' || state === 'stopped';
  const waiting = held ? 'waiting to be resumed' : 'waiting for work';
  const busy = state === 'working' || state === 'handover';
  // A run number of 0 (or none) has no run page to link to: the line is said without it.
  const num = (n: number | undefined) => (n && n > 0 ? n : null);
  if (shift && busy) return { label: 'Run', run: num(shift.watchNumber), tasks: taskWord(shift.tasksCompleted), status: `${runMinutes(shift.minutesWorked)} so far` };
  const last = shift ?? a.lastShift;
  if (!last) return { label: 'No run yet', run: null, tasks: null, status: waiting };
  return { label: 'Last run', run: num(last.watchNumber), tasks: taskWord(last.tasksCompleted), status: waiting };
}

/** What follows the run number: "5 tasks · waiting for work". */
export function runRest(r: ReturnType<typeof runLine>): string {
  return r.tasks ? `${r.tasks} · ${r.status}` : r.status;
}

// Needs-you items come first once P2 ships; until then working agents lead.
const RANK: Record<AgentState, number> = {
  paused: 0, stopped: 0, stale: 1, disconnected: 1,
  working: 2, handover: 2, pausing: 2, stopping: 2, resuming: 2,
  resting: 3, idle: 4,
};

export function sortAgents<T extends AgentInfo>(agents: T[]): T[] {
  return [...agents].sort((x, y) => RANK[agentState(x)] - RANK[agentState(y)] || x.agentId.localeCompare(y.agentId));
}

/** Counts for the strip's "1 on hold · 7 waiting for work" sub-caption, most important first. */
export function stateSummary(agents: AgentInfo[]): string {
  const group: Partial<Record<AgentState, string>> = {
    paused: 'on hold', stopped: 'on hold', stale: 'not reporting', disconnected: 'disconnected', resting: 'waiting for work', idle: 'waiting for work',
  };
  const counts = new Map<string, number>();
  agents.forEach((a) => { const g = group[agentState(a)]; if (g) counts.set(g, (counts.get(g) ?? 0) + 1); });
  return ['on hold', 'not reporting', 'disconnected', 'waiting for work'].filter((g) => counts.get(g)).map((g) => `${counts.get(g)} ${g}`).join(' · ');
}

// ── Agent details between fan-outs ───────────────────────────────────────

const REPORT_BUCKETS = ['working', 'resting', 'idle', 'handover_out'] as const;

/** Every agent id in the report, with the status bucket it's in. */
export function reportStatuses(report: Pick<FleetReport, 'status'>): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of REPORT_BUCKETS) for (const id of report.status[s] ?? []) out.set(id, s);
  return out;
}

/**
 * The agents to show from the report plus the last fetched details. Every
 * agent in the report appears with the report's fresh status, even one that
 * joined since the last fetch (shown with what the report knows).
 */
export function overlayStatuses(report: Pick<FleetReport, 'status'>, cached: AgentInfo[]): AgentInfo[] {
  const byId = new Map(cached.map((d) => [d.agentId, d]));
  return [...reportStatuses(report)].map(([id, status]) => ({ ...(byId.get(id) ?? { agentId: id }), agentId: id, status }));
}

/**
 * Combine one fan-out's lookups (null where a lookup failed) with the last
 * good details. A failed agent keeps its previous detail under the report's
 * fresh status, or just the status if it has none yet. `complete` is false
 * when any lookup failed, so the caller retries sooner (afterFanOut) instead of
 * waiting out the throttle.
 */
export function mergeFanOut(
  statuses: Map<string, string>,
  results: (AgentInfo | null)[],
  previous: AgentInfo[],
): { details: AgentInfo[]; complete: boolean } {
  const prev = new Map(previous.map((d) => [d.agentId, d]));
  const ids = [...statuses.keys()];
  const details = ids.map((id, i) => {
    const got = results[i];
    if (got) return { ...got, agentId: id };
    return { ...(prev.get(id) ?? { agentId: id }), agentId: id, status: statuses.get(id) ?? 'idle' };
  });
  return { details, complete: results.every(Boolean) };
}

// Without agentDetails in the report, details come from one checkWatch per
// agent. Doing that every 10s tick is an N+1 storm, so a complete fan-out
// waits a minute; a partial one retries sooner, backing off so one agent whose
// lookup keeps failing can't bring the storm back.
export const FANOUT_INTERVAL_MS = 60_000;
const FANOUT_RETRY_MS = 10_000;

export interface FanOutClock {
  /** Earliest time the next fan-out may run. */
  nextAt: number;
  /** Partial fan-outs in a row since the last complete one. */
  failures: number;
}

export const FANOUT_START: FanOutClock = { nextAt: 0, failures: 0 };

/**
 * Whether this poll should fan out. A new agent (one the cached details don't
 * cover) is fetched at once, but only after a complete fan-out: if lookups
 * are already failing, it waits for the backoff like the rest.
 */
export function fanOutDue(clock: FanOutClock, now: number, unknownAgents: boolean): boolean {
  return now >= clock.nextAt || (unknownAgents && clock.failures === 0);
}

/** The clock after a fan-out: a minute when complete, else 10s, 20s, 40s, then a minute. */
export function afterFanOut(clock: FanOutClock, now: number, complete: boolean): FanOutClock {
  if (complete) return { nextAt: now + FANOUT_INTERVAL_MS, failures: 0 };
  const failures = clock.failures + 1;
  return { nextAt: now + Math.min(FANOUT_INTERVAL_MS, FANOUT_RETRY_MS * 2 ** (failures - 1)), failures };
}

/** Whether the report has agents the cached details don't cover yet. */
export function hasUnknownAgents(report: Pick<FleetReport, 'status'>, cached: AgentInfo[]): boolean {
  const known = new Set(cached.map((d) => d.agentId));
  return [...reportStatuses(report).keys()].some((id) => !known.has(id));
}

// ── Activity ─────────────────────────────────────────────────────────────

export interface ActivityRow {
  key: string;
  time: string;
  text: string;
  tag?: { label: string; tone: TagTone };
}

const TAGS: Record<string, { label: string; tone: TagTone }> = {
  handover_out: { label: 'Saved progress', tone: 'ho' },
  handover: { label: 'Saved progress', tone: 'ho' },
  handover_in: { label: 'Continued', tone: 'ho' },
  self_handover: { label: 'Smaller context', tone: 'ho' },
  agent_paused: { label: 'Paused', tone: 'warn' },
  governance_block: { label: 'Blocked', tone: 'block' },
  governance_would_block: { label: MODE_LABEL.watch, tone: 'muted' },
  unnamed_call_refused: { label: 'Refused', tone: 'warn' },
  unclean_stop: { label: 'Gap', tone: 'warn' },
  possible_gap: { label: 'Gap', tone: 'warn' },
  calls_not_recorded: { label: 'Gap', tone: 'warn' },
};


/** Who an event is about. Handovers can carry only fromAgent / toAgent. */
export function eventAgent(e: AuditEntry): string {
  return String(e.agentId ?? e.fromAgent ?? e.toAgent ?? '').trim();
}

/** "2:15 pm" in the viewer's time zone, from an ISO string or epoch ms. */
export function clock(ts: unknown): string {
  return fmtTime(typeof ts === 'number' ? ts : String(ts ?? ''));
}

/** "2:15 pm" today, else "Oct 27, 2:15 pm": a feed reaching back days never reads as today. */
export function feedClock(ts: unknown, now: number = Date.now()): string {
  const t = typeof ts === 'number' ? ts : String(ts ?? '');
  const time = fmtTime(t);
  if (!time || dayKey(new Date(t).getTime()) === dayKey(now)) return time;
  return `${fmtDay(t, now)}, ${time}`;
}

/** Epoch ms of an ISO string or epoch-ms timestamp; NaN when unreadable. */
function epochMs(ts: unknown): number {
  return typeof ts === 'number' ? ts : Date.parse(String(ts ?? ''));
}

/**
 * One fleet event in plain words. Agent ids stay exactly as stored (the
 * shared feed capitalises them; the redesign's copy rules don't).
 */
export function activityRow(e: AuditEntry, now: number = Date.now(), opts: { agentShown?: boolean } = {}): ActivityRow {
  const m = eventModel(e, now);
  // Fleet-level events (WhiteRoom itself) name no agent.
  const subject = m.type === 'governance_rule_changed' || m.who === 'Controls' ? 'Controls:' : m.who === 'WhiteRoom' ? 'WhiteRoom' : eventAgent(e) || 'An agent';
  // On a page already about one agent (its page, one of its runs), its own events skip its name: "Finished "fetch_page"".
  const own = opts.agentShown && subject !== 'Controls:' && subject !== 'WhiteRoom';
  const text = own ? m.said.charAt(0).toUpperCase() + m.said.slice(1) : `${subject} ${m.said}`;
  return { key: m.key, time: clock(e.timestamp), text, tag: TAGS[m.type] };
}

/** Epoch ms of an event; 0 for an unreadable timestamp, so it sorts last instead of breaking the sort. */
function eventTime(e: AuditEntry): number {
  const t = epochMs(e.timestamp);
  return Number.isNaN(t) ? 0 : t;
}

/** The newest `n` events, newest first. An event from before today shows its date, not a time that reads as today's. */
export function latestActivity(entries: AuditEntry[], n = 4, now: number = Date.now(), opts: { agentShown?: boolean } = {}): ActivityRow[] {
  return [...entries]
    .sort((a, b) => eventTime(b) - eventTime(a))
    .slice(0, n)
    .map((e) => ({ ...activityRow(e, now, opts), time: fmtWhen(eventTime(e) || '', now) }));
}

// ── Live feed ────────────────────────────────────────────────────────────

export type LiveKind = 'web' | 'tool' | 'file' | 'reply';
export type LiveFilter = 'all' | 'web' | 'tools' | 'replies';

/** One tool call, or one result handed back to the model, in an expanded row. */
export interface LiveStep {
  /** "Read", "Searched", ... for calls; "Returned" for results. */
  label: string;
  /** The tool, in words: "fetch page". Empty for results. */
  tool: string;
  /** The real argument or result text, untrimmed. */
  text: string;
  /** A result that came back as an error or a refusal (fetch error, robots.txt). */
  failed: boolean;
}

export interface LiveRow {
  key: string;
  time: string;
  agent: string;
  kind: LiveKind;
  /** One line; the full detail is in calls/results/reply. */
  summary: string;
  /** Tool calls the agent made in this step. */
  calls: LiveStep[];
  /** Results of its earlier calls that came in with this step: page text, errors. */
  results: LiveStep[];
  /** A reply's full text. */
  reply: string;
  tokens: number | null;
}

// Matched against whole words of the tool name (read_web_page → read, web,
// page), so save_lead or open_ticket aren't taken for files and
// pagerduty_alert isn't taken for the web.
const WEB_WORDS = new Set(['web', 'http', 'https', 'url', 'fetch', 'browse', 'browser', 'navigate', 'google', 'scrape', 'crawl', 'website', 'webpage']);
const FILE_WORDS = new Set(['file', 'files', 'fs', 'dir', 'directory', 'folder']);

function words(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function kindOf(toolName: string): LiveKind {
  const w = words(toolName);
  if (w.some((x) => WEB_WORDS.has(x))) return 'web';
  if (w.some((x) => FILE_WORDS.has(x))) return 'file';
  return 'tool';
}

/** The slice of rows on `page`, with the page clamped to what exists. */
export function pageWindow<T>(rows: T[], page: number, size: number): { page: number; rows: T[]; from: number; to: number } {
  const last = Math.max(0, Math.ceil(rows.length / size) - 1);
  const p = Math.min(Math.max(0, page), last);
  const slice = rows.slice(p * size, p * size + size);
  return { page: p, rows: slice, from: slice.length ? p * size + 1 : 0, to: p * size + slice.length };
}

const FAILED_RESULT = /\[(?:fetch error|blocked|error)\b|^(?:error|failed)\b/i;

/** JSON arguments as "url: https://… · depth: 2"; anything else as it came. */
export function readableArgs(args: unknown): string {
  const s = String(args ?? '').trim();
  if (!/^\{/.test(s)) return s;
  try {
    const o = JSON.parse(s) as Record<string, unknown>;
    const parts = Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
    return parts.length ? parts.join('  ·  ') : '';
  } catch {
    return s;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Page text arrives HTML-escaped ("&amp;"); show the characters. Rendered as text, never as HTML. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

function step(d: { name?: unknown; args?: unknown }): LiveStep {
  const result = /^tool_result$/i.test(String(d.name ?? ''));
  // Only results (page text) arrive escaped; a call's args are shown as sent.
  const text = result ? decodeEntities(String(d.args ?? '').trim()) : readableArgs(d.args);
  return {
    label: !result && kindOf(String(d.name ?? '')) === 'web' ? 'Opened' : classifyAction(d.name).label,
    tool: result ? '' : prettyToolName(d.name),
    text,
    failed: result && FAILED_RESULT.test(text),
  };
}

/**
 * One live-feed entry as a row. The engine stores replies as a task named
 * "reply: <text>" and tool work as details [{ name, args }]; earlier results
 * come first, then this step's calls; the first call decides the row's kind.
 */
export function liveRow(e: AuditEntry, now: number = Date.now()): LiveRow {
  const name = String(e.taskName ?? '');
  const details = Array.isArray(e.details) ? e.details : [];
  // null and '' would read as 0 through Number(); treat them as unknown.
  const rawTokens: unknown = e.tokensUsed;
  const tokens = rawTokens == null || rawTokens === '' || !Number.isFinite(Number(rawTokens)) ? null : Number(rawTokens);
  const base = { key: String(e.id ?? `${e.timestamp}-${name}`), time: feedClock(e.timestamp, now), agent: eventAgent(e), tokens, reply: '' };
  if (/^reply:/i.test(name) && details.length === 0) {
    const reply = decodeEntities(name.replace(/^reply:\s*/i, ''));
    return { ...base, kind: 'reply', summary: `“${reply}”`, calls: [], results: [], reply };
  }
  // The engine lists the results of the agent's earlier calls before the
  // calls it made this step; the summary is about the calls.
  const calls = details.filter((d) => !/^tool_result$/i.test(String(d?.name ?? '')));
  const results = details.filter((d) => /^tool_result$/i.test(String(d?.name ?? ''))).map(step);
  const first = calls[0];
  if (!first) return { ...base, kind: 'tool', summary: name || 'Model call', calls: [], results };
  const kind = kindOf(first.name);
  const arg = shortArg(first.args);
  const more = calls.length > 1 ? ` · +${calls.length - 1} more` : '';
  // Say what happened without repeating the tool's name: "Opened <url>",
  // "Read <path>", or "<tool>: <argument>" when the name is the only clue.
  const summary =
    kind === 'web' && arg ? `Opened ${arg.replace(/^url:\s*/i, '')}`
    : kind === 'file' && arg ? `${classifyAction(first.name).label} ${arg}`
    : `${prettyToolName(first.name)}${arg ? `: ${arg}` : ''}`;
  return { ...base, kind, summary: `${summary}${more}`, calls: calls.map(step), results };
}

/** Whether a row has more to show than its one line. */
export function liveExpandable(r: LiveRow): boolean {
  return r.calls.length > 0 || r.results.length > 0 || r.reply.length > 120;
}

/**
 * The live feed reloads on the header's Refresh, but only while revealed.
 * Every signal is marked handled, even while hidden, so revealing after a
 * hidden Refresh loads once (from reveal) rather than twice.
 */
export function onRefreshSignal(open: boolean, signal: number, handled: number): { load: boolean; handled: number } {
  return { load: open && signal !== handled, handled: signal };
}

export function matchesFilter(row: LiveRow, f: LiveFilter): boolean {
  if (f === 'all') return true;
  if (f === 'web') return row.kind === 'web';
  if (f === 'replies') return row.kind === 'reply';
  return row.kind === 'tool' || row.kind === 'file';
}

// ── Today (UTC) ──────────────────────────────────────────────────────────

/**
 * The hour that holds the viewer's local midnight. Hourly points are whole UTC
 * hours, so in a half-hour zone (India) "today" starts at the top of that hour,
 * up to 30 minutes early; whole-hour zones start exactly at midnight.
 */
export function localTodayStart(now: number = Date.now()): number {
  return Math.floor(startOfDay(dayKey(now)) / HOUR_MS) * HOUR_MS;
}

/**
 * Minutes before the viewer's midnight that today's figures can include: 0 in
 * whole-hour zones, 30 in India, 15 in Nepal. The hour that holds midnight is
 * counted whole, so a call in it is never dropped and the day is never called
 * quiet while that hour has calls; Home says so when this is above 0.
 */
export function todayLeadMinutes(now: number = Date.now()): number {
  return Math.round((startOfDay(dayKey(now)) - localTodayStart(now)) / 60_000);
}

/** Hours to ask for so the window reaches back to the start of the viewer's today. */
export function hoursSinceLocalMidnight(now: number = Date.now()): number {
  return Math.max(1, Math.ceil((now - localTodayStart(now)) / HOUR_MS));
}

/** Calls and spend since the viewer's midnight, from hourly points; `partial` when some calls have no price on file or were dropped. */
export function todayTotals(hourly: FleetHourlyDataPoint[], now: number = Date.now()): { calls: number; costUsd: number; partial: boolean } {
  return hourTotals(hourly, localTodayStart(now));
}

/** Calls and spend in hourly points from `since` on. */
export function hourTotals(hourly: FleetHourlyDataPoint[], since = 0): { calls: number; costUsd: number; partial: boolean } {
  return hourly
    .filter((h) => Date.parse(h.hour) >= since)
    .reduce<{ calls: number; costUsd: number; partial: boolean }>((t, h) => ({ calls: t.calls + (h.calls || 0), costUsd: t.costUsd + (h.costMicros || 0) / 1e6, partial: t.partial || (h.unpricedAttempts ?? 0) > 0 || (h.droppedAttempts ?? 0) > 0 }), { calls: 0, costUsd: 0, partial: false });
}

// ── Money ────────────────────────────────────────────────────────────────

/** The engine reports savings as a string like "$1.7805"; null when there are none. */
export function parseUsd(s: unknown): number | null {
  const n = parseFloat(String(s ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Home's "Saved by WhiteRoom": handover savings plus the prompt caching WhiteRoom added (never the agents' own), the same sum
 * Performance's Savings card shows for its range. Older engines send only the
 * handover figure (cache null). partial: some saved tokens or cache reads had no price.
 */
export interface SavedByWhiteRoom { usd: number; handover: number; cache: number | null; partial: boolean; agentCache: number | null }
export function savedByWhiteRoom(e: { estimatedCostSaved: string; cacheCostSaved?: string; totalCostSaved?: string; agentCacheCostSaved?: string; unpricedTokensSaved?: number; unpricedCacheReadTokens?: number }): SavedByWhiteRoom | null {
  const handover = parseUsd(e.estimatedCostSaved) ?? 0;
  const total = parseUsd(e.totalCostSaved);
  // A missing or non-positive total falls back to handover savings alone.
  const usd = total ?? (handover > 0 ? handover : null);
  if (usd == null) return null;
  return { usd, handover, cache: total == null ? null : parseUsd(e.cacheCostSaved) ?? 0, partial: !!e.unpricedTokensSaved || !!e.unpricedCacheReadTokens, agentCache: parseUsd(e.agentCacheCostSaved) };
}

/** The Spend card's ⓘ line: where "Saved by WhiteRoom" comes from, and how it relates to Performance. */
export function savedByWhiteRoomHint(s: SavedByWhiteRoom): string {
  const plus = s.partial ? '+' : '';
  // The cache part is the total less handovers, in shown cents, so the line
  // always adds up ($8.984 + $2.094 would otherwise read $8.98 + $2.09 = $11.08).
  const cents = (n: number) => Math.round(n * 100);
  const cacheCents = s.cache == null ? 0 : Math.max(0, cents(s.usd) - cents(s.handover));
  const parts = cacheCents === 0
    ? `${usd(s.handover)} from smaller context`
    : `${usd(s.handover)} from smaller context + ${usd(cacheCents / 100)} from caching WhiteRoom added`;
  const own = s.agentCache != null && s.agentCache > 0 ? ` Your agents' own caching saved a further ${usd(s.agentCache)}, which isn't counted.` : '';
  return `Saved by WhiteRoom: est. ${usd(s.usd)}${plus} = ${parts}, across everything stored.${own} Performance and Cost shows the same sum for the last 24h, 3d or 7d.${s.partial ? ' "+" means some tokens had no price on file.' : ''}`;
}

/** Holds whose agent is no longer registered (removed while held), oldest first. */
export function removedHeld(holds: Record<string, AgentHold> | undefined, agents: { agentId: string }[]): [string, AgentHold][] {
  if (!holds) return [];
  const present = new Set(agents.map((a) => a.agentId));
  return Object.entries(holds).filter(([id]) => !present.has(id)).sort((a, b) => a[1].at.localeCompare(b[1].at));
}

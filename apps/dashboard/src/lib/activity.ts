// Plain-English vocabulary, tool-call classification and paging for the fleet
// activity feed. Pure functions only — no React, no DOM — so the rendering
// rules can be unit-tested directly.
//
// Everything here is defensive about its input: audit entries come off the wire
// and a single malformed one must degrade to a readable row, never throw and
// blank the whole feed.
//
// Ported from whiteroom-ai-whiteroom's apps/dashboard/lib/activity.ts. That
// version keys colors off @whiteroom/ui's CSS-variable design tokens
// (--success, --border, etc.), which this app doesn't define — TONE_VAR/
// TONE_BG below use this app's own theme tokens from app/globals.css instead.

import type { AuditEntry, ToolDetail } from '@/lib/whiteroom/types';
import { blockedByPhrase, occurrences, ruleLabel } from '@/lib/governance';
import { fmtCount, HOUR_MS, plural, timeAgo } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { addDays, dayKey, formatInZone } from '@/lib/zone-time';

export type { AuditEntry, ToolDetail };

type Tone = 'task' | 'handover' | 'start' | 'rest' | 'idle' | 'block' | 'wouldBlock';

/** Accent per tone, as theme tokens so every tone reads in light and dark. */
const TONE_VAR: Record<Tone, string> = {
  task: 'var(--ok)',
  handover: 'var(--ho)',
  start: 'var(--info)',
  rest: 'var(--info)',
  idle: 'var(--tx2)',
  block: 'var(--bad)',
  wouldBlock: 'var(--warn)',
};

const TONE_BG: Record<Tone, string> = {
  task: 'var(--ok-bg)',
  handover: 'var(--ho-bg)',
  start: 'var(--info-bg)',
  rest: 'var(--info-bg)',
  idle: 'var(--sunk)',
  block: 'var(--bad-bg)',
  wouldBlock: 'var(--warn-bg)',
};

interface EventCopy {
  icon: string;
  tone: Tone;
  /** Three-letter manifest code. */
  code: string;
  say: (e: AuditEntry) => string;
  /** Headline subject when the event isn't about one agent. A function answers per event; undefined from it means the agent. */
  who?: string | ((e: AuditEntry) => string | undefined);
  /** Where to fix it, shown after the headline. */
  link?: { href: string; label: string };
}

/** A payload count worth printing: a whole number above zero, else null. */
function positiveCount(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** Capitalised agent name. Agents are identified by id in this app. */
function agentName(id: unknown): string {
  const s = String(id ?? '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'An agent';
}

/** Why a call kept its model, where Model routing gives a reason an owner can act on. */
function keptWhy(reason: unknown): string {
  if (reason === 'careful_tool' || reason === 'skip_careful_tool') return ": it offers a tool on this rule's list";
  if (reason === 'careful_tool_unknown' || reason === 'skip_careful_tool_unknown') return ": its tools couldn't be read, so it stayed on that model";
  return '';
}

const EVENT_COPY: Record<string, EventCopy> = {
  task_complete: { icon: '✅', tone: 'task', code: 'TSK', say: (e) => `finished "${e.taskName || 'a task'}"` },
  watch_start: { icon: '▶', tone: 'start', code: 'ON', say: () => 'started a run' },
  watch_end: { icon: '⏹', tone: 'start', code: 'OFF', say: () => 'ended the run' },
  handover_out: { icon: '🔄', tone: 'handover', code: 'H/O', say: () => 'saved its progress' },
  handover_in: { icon: '🔄', tone: 'handover', code: 'H/I', say: () => 'continued its work' },
  handover: { icon: '🔄', tone: 'handover', code: 'H/O', say: () => 'saved its progress' },
  self_handover: { icon: '🔄', tone: 'handover', code: 'H/O', say: () => 'made its context smaller' },
  rest_start: { icon: '💤', tone: 'rest', code: 'RST', say: () => 'paused for a moment' },
  rest_end: { icon: '☀', tone: 'rest', code: 'UP', say: () => 'started again' },
  alarm: { icon: '⏰', tone: 'rest', code: 'BEL', say: () => 'started again' },
  register: { icon: '➕', tone: 'idle', code: 'REG', say: () => 'joined the fleet' },
  agent_paused: { icon: '⏸', tone: 'rest', code: 'PAU', say: () => 'was paused' },
  agent_resumed: { icon: '▶', tone: 'start', code: 'RES', say: () => 'was resumed' },
  // Hold for approval (spec Rev 7.1 §4, §5.6 R7-3). "Claimed" is WhiteRoom handing the approved reply over, never proof the agent got it.
  held_call_claimed: { icon: '▶', tone: 'start', code: 'APR', say: () => 'approved reply claimed' },
  held_call_withheld: { icon: '⚠', tone: 'wouldBlock', code: 'APR', say: () => 'approval withdrawn before delivery' },
  held_call_unused: { icon: '•', tone: 'idle', code: 'APR', say: () => "approved call wasn't used" },
  held_call_expired: { icon: '•', tone: 'idle', code: 'APR', say: () => 'held call expired' },
  held_call_dropped: { icon: '•', tone: 'idle', code: 'APR', say: () => 'held call dropped' },
  governance_block: { icon: '⛔', tone: 'block', code: 'BLK', say: (e) => `was blocked by ${governancePhrase(e)}` },
  governance_would_block: { icon: '⚠', tone: 'wouldBlock', code: 'W/B', say: (e) => `would have been blocked by ${governancePhrase(e)}` },
  // Model routing (Watch): nothing was blocked or caught.
  governance_would_route: { icon: '↘', tone: 'idle', code: 'RTE', say: () => 'made a call that could use a cheaper model' },
  governance_route: { icon: '↘', tone: 'idle', code: 'RTE', say: () => 'made a call that went to a cheaper model' },
  // Said when it happens, where the reason is one the owner set up: the count of such calls comes later, and not at all if the agent stops.
  route_decided: { icon: '↘', tone: 'idle', code: 'RTE', say: (e) => (keptWhy(e.reason) ? `kept the model it asked for${keptWhy(e.reason)}` : 'had its run checked by Model routing') },
  route_skipped: { icon: '↘', tone: 'idle', code: 'RTE', say: (e) => `made a call that kept the model it asked for${keptWhy(e.reason)}` },
  route_target_unavailable: { icon: '↘', tone: 'wouldBlock', code: 'RTE', say: () => 'had a cheaper model refuse a call, which its own model then took' },
  // Suspended for one agent's runs, or (no agent on the event) for the rule's calls as a whole.
  route_suspended: { icon: '↘', tone: 'wouldBlock', code: 'RTE', who: (e) => (e.agentId ? undefined : 'Controls'), say: (e) => (e.agentId ? 'had its Model routing rule suspend itself' : `Model routing suspended itself${String(e.reason) === 'routed_failures' ? ': too many calls on the cheaper models were failing' : ''}`) },
  governance_rule_changed: { icon: '⚙', tone: 'idle', code: 'GOV', who: 'Controls', say: (e) => String(e.message ?? `${ruleLabel(e.ruleType)} changed`) },
  // Calls WhiteRoom couldn't tie to an agent while the fleet has Pause/Stop or
  // an Enforce rule on. Fleet-level: there's no agent to name.
  unnamed_call_refused: {
    icon: '⚠', tone: 'wouldBlock', code: 'UNN', who: 'WhiteRoom',
    say: () => 'refused calls from an agent it couldn’t identify (controls are on in this fleet)',
    link: { href: ROUTES.fleetKey, label: 'How to name an agent' },
  },
  // Handover health (engine events from Agent Diagnosis Phase 0). Worded so
  // they need neither "watch" nor "shift"; every value comes from the payload.
  handover_loop_detected: {
    icon: '🔁', tone: 'wouldBlock', code: 'H/L',
    say: (e) => {
      const limit = positiveCount(e.newLimit);
      const to = limit !== null ? ` (up to ${fmtCount(limit)} tokens)` : '';
      return String(e.reason ?? '') === 'repeated_work'
        ? `kept redoing work it had already done, so WhiteRoom gave it more room${to} to finish`
        : `ran out of room after a call or two, so WhiteRoom gave it more room${to} to keep working`;
    },
  },
  handover_deferred: {
    icon: '⏸', tone: 'handover', code: 'H/D',
    // Each event is one wait of one call, so the count never changes the text.
    say: (e) => String(e.reason ?? '') === 'reply_cut_off'
      ? 'had a reply cut off at its output limit, so WhiteRoom gave it one more call to finish that step'
      : 'got one more call to finish a step',
  },
  handover_limit_lowered: {
    icon: '↘', tone: 'idle', code: 'H/R',
    say: (e) => {
      const limit = positiveCount(e.newLimit);
      return `stopped redoing earlier work, so WhiteRoom gave it less room${limit !== null ? ` (${fmtCount(limit)} tokens)` : ''}`;
    },
  },
  handover_summary_failed: {
    icon: '⚠', tone: 'wouldBlock', code: 'SUM',
    say: () => "couldn't save all of its progress",
  },
  handover_results_truncated: {
    icon: '✂', tone: 'wouldBlock', code: 'CUT',
    say: (e) => {
      const n = positiveCount(e.results);
      return `had ${n === null ? 'tool results' : `${n} tool ${plural(n, 'result')}`} too large to keep, so some were cut`;
    },
  },
  // Handover delivery and goals (compression spec §6.3, §6.5, §14.4).
  handover_delivery_abandoned: {
    icon: '⚠', tone: 'wouldBlock', code: 'NTS',
    say: () => 'had too much saved progress to send in full, so some was left out',
  },
  handover_notes_resealed: {
    icon: '•', tone: 'idle', code: 'NTS',
    say: () => 'had its saved progress cleaned and re-secured by WhiteRoom',
  },
  handover_chain_abandoned: {
    icon: '⚠', tone: 'wouldBlock', code: 'NTS',
    say: () => "couldn't get its saved progress back",
  },
  // The event names no keyword and holds no content, so neither is shown.
  handover_notes_dropped: {
    icon: '⚠', tone: 'wouldBlock', code: 'NTS',
    say: () => 'had its saved progress dropped because it held a keyword a rule blocks',
  },
  goal_set: {
    icon: '◎', tone: 'idle', code: 'GOL',
    say: (e) => (e.cleared ? 'had its goal cleared' : 'got a new goal from its owner'),
  },
  run_started: { icon: '▶', tone: 'start', code: 'RUN', say: () => 'was started on a new task' },
  data_settings_changed: {
    icon: '◎', tone: 'idle', code: 'SET', who: 'WhiteRoom',
    say: () => 'data and privacy settings were changed for this fleet',
  },
  // Audit integrity (Phase 1 spec H6). Fleet-level: the subject is WhiteRoom.
  unclean_stop: {
    icon: '⚠', tone: 'wouldBlock', code: 'GAP', who: 'WhiteRoom',
    say: (e) => `restarted unexpectedly; events ${windowText(e)} may be missing`,
  },
  // Calls made while WhiteRoom couldn't save their records. Fleet-level
  // wording: the subject is WhiteRoom, and the agent is named when known.
  calls_not_recorded: {
    icon: '⚠', tone: 'wouldBlock', code: 'GAP', who: 'WhiteRoom',
    say: (e) => `couldn’t record ${notRecordedText(e.calls)}${typeof e.agentId === 'string' && e.agentId ? ` from ${e.agentId}` : ''}`,
  },
  possible_gap: {
    icon: '⚠', tone: 'wouldBlock', code: 'GAP', who: 'WhiteRoom',
    say: (e) => `couldn't confirm every event was saved; some ${windowText(e)} may be missing`,
  },
  state_recovered: {
    icon: '↺', tone: 'idle', code: 'REC', who: 'WhiteRoom',
    say: (e) => `caught up after a database interruption (${windowText(e, 'range')})`,
  },
  lost_completion: { icon: '⚠', tone: 'wouldBlock', code: 'LST', say: () => "had a call finish during an update that couldn't be counted" },
  handover_unrecorded: { icon: '🔄', tone: 'handover', code: 'H/U', say: () => "saved its progress while records couldn't be written; it was recorded later" },
  observations_batch: {
    icon: '✅', tone: 'task', code: 'TSK',
    say: (e) => { const n = positiveCount(e.count); return `finished ${n === null ? 'several' : n} calls (grouped during a slowdown)`; },
  },
  fleet_reset: { icon: '↺', tone: 'idle', code: 'RST', who: 'WhiteRoom', say: () => "reset the fleet's counters; history is kept" },
  fleet_created: { icon: '•', tone: 'idle', code: 'NEW', who: 'WhiteRoom', say: () => 'started tracking history' },
  fleet_sequenced: { icon: '•', tone: 'idle', code: 'NEW', who: 'WhiteRoom', say: () => 'started tracking history' },
};

/** How many calls an event says weren't recorded: "3 calls", "1 call", or "some calls" when the count isn't readable. */
export function notRecordedText(calls: unknown): string {
  const n = positiveCount(calls);
  return n === null ? 'some calls' : `${fmtCount(n)} ${n === 1 ? 'call' : 'calls'}`;
}

/** "between 3:41 and 3:44 pm", or "3:41–3:44 pm", from an event's from/to. */
function windowText(e: AuditEntry, style: 'between' | 'range' = 'between'): string {
  const t = (v: unknown) => {
    const d = new Date(String(v ?? ''));
    return Number.isFinite(d.getTime()) ? formatInZone(d, { hour: 'numeric', minute: '2-digit' }).toLowerCase() : null;
  };
  const from = t(e.from), to = t(e.to);
  if (!from || !to) return style === 'between' ? 'around then' : 'times unknown';
  return style === 'between' ? `between ${from} and ${to}` : `${from}–${to}`;
}

/**
 * "the spend cap ×3": the rule, why when it adds something, and how many calls it stands for.
 * A Data deletion event adds the engine's own words for the tool and the kind of delete
 * ("run_sql was asked to drop a table"); they never hold the command. So do the
 * procedure rules ("Use verify_identity before approve_payment"): a list's
 * values are never in them, only a max and the number asked for.
 */
function governancePhrase(e: AuditEntry): string {
  const n = occurrences(e);
  const times = n > 1 ? ` ×${n}` : '';
  const what = (e.ruleType === 'data_deletion' || e.ruleType === 'step_order' || e.ruleType === 'arg_limit') && typeof e.message === 'string' && e.message ? `: ${e.message.replace(/\.$/, '')}` : '';
  return `${blockedByPhrase(e.ruleType, e.reason, true)}${times}${what}`;
}

/** Unknown or absent types degrade to readable prose rather than throwing. */
function humanizeType(type: unknown): string {
  const s = String(type ?? '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  return s ? s.toLowerCase() : 'recorded an event';
}

export function relTime(timestamp: unknown, now: number = Date.now()): string {
  const ms = new Date(String(timestamp ?? '')).getTime();
  if (!Number.isFinite(ms)) return '';
  // Within a day, the shared wording; older events show their date instead.
  if (now - ms < 23.5 * HOUR_MS) return timeAgo(ms, now);
  return formatInZone(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function clockTime(timestamp: unknown): string {
  const d = new Date(String(timestamp ?? ''));
  if (!Number.isFinite(d.getTime())) return '--:--';
  return formatInZone(d, { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function feedDayLabel(timestamp: unknown, now: number = Date.now()): string {
  const d = new Date(String(timestamp ?? ''));
  if (!Number.isFinite(d.getTime())) return '';
  const day = dayKey(d.getTime());
  const today = dayKey(now);
  if (day === today) return 'TODAY';
  if (day === addDays(today, -1)) return 'YESTERDAY';
  return formatInZone(d, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
}

// ── Tool calls → plain English ───────────────────────────
interface ActionKind {
  icon: string;
  label: string;
  /** Present participle, for "Alpha is <ing> …" captions. */
  ing: string;
}

interface ActionRule extends ActionKind {
  test: RegExp;
}

// Order matters — first match wins, so the specific patterns run before the
// broad ones. `query_database` must read as "Looked up", not "Searched".
const ACTION_RULES: ActionRule[] = [
  { test: /^tool_result$/i, icon: '↩️', label: 'Returned', ing: 'Returning' },
  { test: /voice|speak|tts|audio|transcri|dial|phone/i, icon: '🎙️', label: 'Spoke', ing: 'Speaking' },
  { test: /send|email|mail|message|slack|notify|post/i, icon: '📤', label: 'Sent', ing: 'Sending' },
  { test: /write|create|edit|update|save|draft|append/i, icon: '✏️', label: 'Wrote', ing: 'Writing' },
  { test: /sql|db|database|firestore|table|record|sheet/i, icon: '🗄️', label: 'Looked up', ing: 'Looking up' },
  { test: /search|google|web|browse|query|lookup|find/i, icon: '🔍', label: 'Searched', ing: 'Searching' },
  { test: /run|exec|bash|shell|script|code|compile|test/i, icon: '⚙️', label: 'Ran', ing: 'Running' },
  { test: /plan|think|reason|decide|analy|review/i, icon: '💭', label: 'Thought about', ing: 'Thinking about' },
  { test: /read|open|get|fetch|load|file|doc|view/i, icon: '📄', label: 'Read', ing: 'Reading' },
];

const ACTION_FALLBACK: ActionKind = { icon: '🔧', label: 'Used', ing: 'Using' };

export function classifyAction(name: unknown): ActionKind {
  const n = String(name ?? '');
  for (const rule of ACTION_RULES) {
    if (rule.test.test(n)) return { icon: rule.icon, label: rule.label, ing: rule.ing };
  }
  return ACTION_FALLBACK;
}

export function prettyToolName(name: unknown): string {
  const s = String(name ?? '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return s || 'a tool';
}

/** Pull something human out of a tool-argument blob, which is often JSON. */
export function shortArg(args: unknown): string {
  let s = String(args ?? '').trim();
  if (!s) return '';
  if (/^[[{]/.test(s)) {
    try {
      const parsed: unknown = JSON.parse(s);
      if (parsed && typeof parsed === 'object') {
        const first = Object.values(parsed as Record<string, unknown>).find(
          (v): v is string => typeof v === 'string' && v.trim() !== '',
        );
        if (first) s = first;
      }
    } catch {
      // not JSON — fall through and use the raw string
    }
  }
  s = s.replace(/\s+/g, ' ').trim();
  // Expanded rows are the one place granular detail matters (which site was
  // visited, which system answered) — keep enough to show it; the Tech
  // toggle still has the full raw string.
  return s.length > 220 ? `${s.slice(0, 220)}…` : s;
}

// ── Row model ────────────────────────────────────────────
export interface EventModel {
  entry: AuditEntry;
  type: string;
  key: string;
  details: ToolDetail[];
  canExpand: boolean;
  who: string;
  said: string;
  icon: string;
  code: string;
  tone: Tone;
  accent: string;
  accentBg: string;
  rel: string;
  clock: string;
  watch: string;
  link?: { href: string; label: string };
}

/** Stable per-entry key. Falls back when taskId is absent (most non-task events). */
export function eventKey(e: AuditEntry): string {
  return String(e.taskId || e.id || `${String(e.type ?? 'e')}_${String(e.timestamp ?? '')}`);
}

export function eventModel(e: AuditEntry, now: number = Date.now()): EventModel {
  const type = String(e.type ?? '');
  const copy = EVENT_COPY[type];
  const tone: Tone = copy ? copy.tone : 'idle';
  const details = Array.isArray(e.details) ? e.details : [];
  return {
    entry: e,
    type,
    key: eventKey(e),
    details,
    canExpand: details.length > 0,
    who: (typeof copy?.who === 'function' ? copy.who(e) : copy?.who) ?? agentName(e.agentId),
    said: copy ? copy.say(e) : humanizeType(type),
    icon: copy ? copy.icon : '•',
    code: copy ? copy.code : 'LOG',
    tone,
    accent: TONE_VAR[tone],
    accentBg: TONE_BG[tone],
    rel: relTime(e.timestamp, now),
    clock: clockTime(e.timestamp),
    // The shift number, as Runs shows it ("#12"); the UI says shift, not watch.
    watch: e.watchNumber != null ? `#${e.watchNumber}` : '',
    link: copy?.link,
  };
}

/** Sub-line beneath the headline: when it happened and how much it did. */
export function eventSubtitle(m: EventModel): string {
  const bits: string[] = [];
  if (m.rel) bits.push(m.rel);
  if (m.canExpand) bits.push(`${m.details.length} ${plural(m.details.length, 'action')}`);
  return bits.join(' · ');
}

/** The raw line shown only when the technical toggle is on. */
export function technicalLine(m: EventModel): string {
  const e = m.entry;
  const bits: string[] = [];
  if (m.type) bits.push(m.type);
  if (e.agentId) bits.push(String(e.agentId));
  if (e.watchNumber != null) bits.push(`run #${e.watchNumber}`);
  if (Number.isFinite(Number(e.tokensUsed))) bits.push(`${Number(e.tokensUsed).toLocaleString()} tokens`);
  if (Number.isFinite(Number(e.minutesSpent))) bits.push(`${Number(e.minutesSpent)} min spent`);
  if (Number.isFinite(Number(e.remaining))) bits.push(`${Number(e.remaining)} min remaining`);
  if (e.taskId) bits.push(`id ${e.taskId}`);
  if (e.ruleType) bits.push(`rule ${String(e.ruleType)}`);
  if (e.reason) bits.push(`reason ${String(e.reason)}`);
  if (e.model) bits.push(`model ${String(e.model)}`);
  if (e.occurrences != null && occurrences(e) > 1) bits.push(`${occurrences(e)} calls`);
  return bits.join(' · ');
}

// ── Paging ───────────────────────────────────────────────
export const PAGE_SIZE = 20;

export function pageCount(total: number, size: number = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

export function clampPage(page: number, total: number, size: number = PAGE_SIZE): number {
  return Math.min(Math.max(0, Math.floor(page) || 0), pageCount(total, size) - 1);
}

/** Newest first. Entries arriving out of order must not scramble the feed. */
export function sortNewestFirst(entries: AuditEntry[]): AuditEntry[] {
  return [...entries].sort((a, b) => {
    const ta = new Date(String(a?.timestamp ?? '')).getTime() || 0;
    const tb = new Date(String(b?.timestamp ?? '')).getTime() || 0;
    return tb - ta;
  });
}

export function pageSlice<T>(items: T[], page: number, size: number = PAGE_SIZE): T[] {
  const start = clampPage(page, items.length, size) * size;
  return items.slice(start, start + size);
}

const FEED_VARIANTS = ['log', 'tape', 'manifest'] as const;
export type FeedVariant = (typeof FEED_VARIANTS)[number];

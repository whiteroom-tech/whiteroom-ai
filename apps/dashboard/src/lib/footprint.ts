// The footprint's words (industry checks Rev 10, the footprint): one agent's
// models, tools and places as WhiteRoom saw them, shown on its review and in
// the downloaded report. An inventory: no line passes or fails. The system and
// data-type columns are the owner's labels, which come with the register
// (Phase 4); until then they read "Not labeled yet". No server-only imports.

import type { AgentFootprint, FootprintGuard } from '@/lib/whiteroom/types';
import { WhiteRoomApiError, isUnknownAction, ControlDeniedError } from '@/lib/whiteroom/client';
import { PLAN_REQUIRED } from '@/lib/industry-plan-words';

/** The pack question the footprint sits under. */
export const FOOTPRINT_QUESTION = 'touches';
export const FOOTPRINT_TITLE = 'Footprint';
export const SAW = 'WhiteRoom saw';
export const NOT_LABELED = 'Not labeled yet';
/** In a report downloaded before the footprint loaded, or after its read failed. */
export const FOOTPRINT_UNAVAILABLE = 'The footprint couldn’t be loaded, so it isn’t in this report. Download again once it shows.';

export const GUARD_LABEL: Record<FootprintGuard, string> = {
  blocked: 'Blocked',
  needs_person: 'Needs a person',
  send_limited: 'Send-limited',
};

/** What guards a tool, in words: "Nothing" when no rule or tag does. */
export function guardText(guards: readonly FootprintGuard[]): string {
  return guards.length ? guards.map((g) => GUARD_LABEL[g]).join(' · ') : 'Nothing';
}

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
  if (n > 0) parts.push(`WhiteRoom couldn’t read the tools in ${n.toLocaleString('en-US')} ${n === 1 ? 'reply' : 'replies'}.`);
  return `May be incomplete. ${parts.join(' ')}`.trim();
}

/** What the footprint covers: "From 1,240 calls in the last 30 days." */
export function scopeText(f: AgentFootprint): string {
  const n = f.calls.read;
  if (n === 0) return `No calls through WhiteRoom in the last ${f.window.days} days.`;
  const latest = f.calls.limitHit ? `the latest ${n.toLocaleString('en-US')} calls` : `${n.toLocaleString('en-US')} ${n === 1 ? 'call' : 'calls'}`;
  return `From ${latest} in the last ${f.window.days} days.`;
}

/** What the footprint doesn't show, in plain words. */
export function footprintLimits(f: Pick<AgentFootprint, 'window'>): string[] {
  return [
    'Only calls that went through WhiteRoom.',
    'That a tool was called, not which record or customer.',
    'Places only for tools on a “Where tools can send data” rule, and only places not on its list. A place shows under the first agent seen sending there.',
    `Up to the latest ${f.window.calls.toLocaleString('en-US')} calls in ${f.window.days} days, and 128 tools per call. Not seen doesn’t mean not used.`,
    'System and data type will be your own labels. WhiteRoom won’t check them.',
  ];
}

/**
 * What a footprint read came to, kept apart: an engine without the action, a
 * plan or owner check that refused it, a fleet it isn't for, or a review not
 * linked to the agent (`hidden`: the block doesn't show); a failed or unreadable reply (`error`: says so, with
 * Try again); or the footprint.
 */
export type FootprintLoad = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'error' } | { kind: 'ok'; footprint: AgentFootprint };

export function footprintLoadOf(e: unknown): FootprintLoad {
  // Not this viewer's to read, said already by the review itself (its plan line, or its own refusal).
  if (isUnknownAction(e) || e instanceof ControlDeniedError) return { kind: 'hidden' };
  if (e instanceof WhiteRoomApiError && (e.code === PLAN_REQUIRED || e.code === 'not_available' || e.code === 'review_not_found')) return { kind: 'hidden' };
  // Anything else, a sign-in failure included, says it couldn't load: never a silent gap.
  return { kind: 'error' };
}

/**
 * What the downloaded report carries: the footprint once loaded; 'unavailable'
 * while it is still loading or its read failed (the report says so); null when
 * there is none to show (no linked agent, or an engine, plan or role without it).
 */
export function reportFootprint(load: FootprintLoad | undefined): AgentFootprint | 'unavailable' | null {
  if (load?.kind === 'ok') return load.footprint;
  return load?.kind === 'loading' || load?.kind === 'error' ? 'unavailable' : null;
}

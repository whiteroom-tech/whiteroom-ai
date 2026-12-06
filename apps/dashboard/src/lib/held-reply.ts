// Hold for approval: what the Resume dialog and the agent page say (spec
// Rev 7.1 §4, §5.6). Pure functions; nothing here keeps a held call.

import type { AgentHold, AgentInfo, GovernanceRule, ToolListParams } from '@/lib/whiteroom/types';
import type { HeldReplyConflict } from '@/lib/whiteroom/client';
import { fmtTime } from '@/lib/format';
import { addDays, dayKey, formatInZone } from '@/lib/zone-time';

/** Control and format characters (bidi marks, zero-widths, tags, BOM), as the engine's own check lists them. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A tool's name as text, without control or bidirectional characters. `changed`: some were taken out. */
export function cleanToolName(name: string): { text: string; changed: boolean } {
  const text = name.replace(HIDDEN, '');
  return { text, changed: text !== name };
}

/**
 * Arguments and model text as they're shown: every character as sent, with
 * control and bidirectional ones written out (‮) so none can reorder or
 * hide what's on screen. Line breaks and tabs stay.
 */
export function visibleText(text: string): string {
  return text.replace(HIDDEN, (ch) => (ch === '\n' || ch === '\t' ? ch : `\\u${ch.codePointAt(0)!.toString(16).padStart(4, '0')}`));
}

/** The Approve button: it names the tool when there's one call. */
export function approveLabel(calls: ReadonlyArray<{ name: string }>): string {
  const name = calls.length === 1 ? cleanToolName(calls[0].name).text : '';
  return name ? `Approve ${name} and resume` : 'Approve and resume';
}

/**
 * Whether Resume asks the engine for the kept call first: only where
 * check_watch says the fleet supports it and a call is kept, unapproved, on a
 * pause. Anything else is a plain Resume, as before.
 */
export function asksForHeldCall(agent: Pick<AgentInfo, 'hold' | 'heldReplies' | 'heldReply'>): boolean {
  return agent.heldReplies === 'supported' && agent.hold?.state === 'paused' && !!agent.heldReply && !agent.heldReply.approved;
}

/** A pause a rule made: the only hold that can have a kept call. */
export function pausedByRule(hold: AgentHold | null | undefined): boolean {
  return hold?.state === 'paused' && hold.by.startsWith('rule:');
}

/** "3:13 pm", "3:13 pm tomorrow", or "3:13 pm on Dec 9", in the viewer's time zone. '' for an unreadable time. */
export function untilWords(iso: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  const time = fmtTime(iso);
  if (Number.isNaN(at) || !time) return '';
  const day = dayKey(at);
  if (day === dayKey(now)) return time;
  if (day === addDays(dayKey(now), 1)) return `${time} tomorrow`;
  return `${time} on ${formatInZone(at, { month: 'short', day: 'numeric' })}`;
}

/**
 * What the agent page's hold banner adds (§4): a call is kept until a time, or
 * the pausing rule has the option and nothing was kept. '' otherwise, and
 * always on a fleet where the engine doesn't report the feature.
 */
export function heldBannerLine(agent: Pick<AgentInfo, 'hold' | 'heldReplies' | 'heldReply'>, rules: readonly GovernanceRule[] | null, now: number = Date.now()): string {
  if (agent.heldReplies === undefined || !pausedByRule(agent.hold)) return '';
  if (agent.heldReply && !agent.heldReply.approved) {
    const until = untilWords(agent.heldReply.expiresAt, now);
    return until ? ` · holding a call for approval until ${until}` : ' · holding a call for approval';
  }
  if (agent.heldReply) return '';
  const rule = rules?.find((r) => `rule:${r.id}` === agent.hold!.by);
  return rule?.ruleType === 'tool_list' && (rule.params as ToolListParams).resumeApproves === true
    ? ' · this call can’t be approved, so Resume won’t let it through.' : '';
}

/** What the dialog does after the engine refused an approval, once the agent's hold now is known. */
export type AfterConflict =
  /** Close the dialog and say this. */
  | { kind: 'close'; message: string }
  /** Still paused: say this and offer a plain Resume. */
  | { kind: 'plain'; note: string };

/** Why the kept call can't be approved any more (409 `changed`). */
export function changedNote(why: string | undefined): string {
  if (why === 'call') return 'This call changed. Check it again.';
  if (why === 'rules') return 'A rule changed since this call was held.';
  if (why === 'run') return 'The agent’s task changed.';
  return 'The agent’s hold changed.';
}

/**
 * The §4 results for a refused approval whose kept call is no longer offered:
 * still paused asks "Resume anyway?"; stopped and not held close the dialog.
 */
export function afterConflict(agentId: string, c: Pick<HeldReplyConflict, 'reason' | 'why' | 'disposition' | 'resumed'>, hold: AgentHold | null): AfterConflict {
  if (c.resumed) return { kind: 'close', message: 'Resumed; the held call was withdrawn.' };
  if (c.reason === 'already_resumed') return { kind: 'close', message: `Someone already resumed ${agentId}.` };
  if (hold?.state === 'stopped') return { kind: 'close', message: `${agentId} was stopped.` };
  if (!hold) {
    // Not held: the call went out on another window's approval, or someone resumed without it.
    return { kind: 'close', message: c.reason === 'gone' && c.disposition === 'used' ? 'Already released.' : `Someone already resumed ${agentId}.` };
  }
  return { kind: 'plain', note: `${c.reason === 'gone' ? 'The held call is gone.' : changedNote(c.why)} Resume anyway?` };
}

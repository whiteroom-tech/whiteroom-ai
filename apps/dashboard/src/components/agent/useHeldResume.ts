'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { checkWatch, controlFailure, heldReplyApprove, heldReplyGet, type HeldReplyConflict, type HeldReplyGetResult } from '@/lib/whiteroom/client';
import { afterConflict, changedNote } from '@/lib/held-reply';
import type { HeldBusy, HeldPhase } from '@/components/agent/HeldResumeDialog';

const CHECK_FAILED = 'Couldn’t check for a held call. Try again.';
const APPROVE_FAILED = 'Couldn’t approve. Try again.';
const MAYBE_SAVED = 'The change may not have been saved.';

/** What led to a reload of the dialog: the engine's refusal, or a failure with what to say about it. Null: the first check. */
type After = { conflict: HeldReplyConflict } | { note: string; unsure?: true } | null;

/**
 * The Resume dialog's state for one agent (Hold for approval spec §2, §4):
 * asks the engine for the kept call, approves it, and reloads after every
 * refusal so a call is never offered again once the engine dropped it. The
 * call lives in this state only: it's dropped when the dialog closes, the
 * fleet or agent changes, or the page goes. A plain Resume is always the
 * caller's own (`resumePlain`), so it behaves as it does without the dialog.
 */
export function useHeldResume({ fleetId, agentId, authKey, resumePlain, onClosed, onFailure, returnFocus }: {
  fleetId: string;
  agentId: string;
  authKey?: string;
  /** The caller's plain Resume, naming the hold that was seen when the engine gave its version. */
  resumePlain: (expectedHoldVersion?: number | null) => void;
  /** The dialog closed with something to say. `resumed`: the agent was resumed. */
  onClosed: (message: string, resumed: boolean) => void;
  /** A sign-in or owner-only refusal: the caller's to show, as for any control action. */
  onFailure: (e: unknown) => void;
  /** Puts focus back on what opened the dialog. */
  returnFocus?: () => void;
}) {
  const [phase, setPhase] = useState<HeldPhase | null>(null);
  const [busy, setBusy] = useState<HeldBusy>(null);
  // Each ask and each close takes a new number, so a late answer to an earlier one is dropped.
  const seq = useRef(0);
  const version = useRef<number | null | undefined>(undefined);
  const after = useRef<After>(null);
  const cb = useRef({ resumePlain, onClosed, onFailure, returnFocus });
  cb.current = { resumePlain, onClosed, onFailure, returnFocus };

  const drop = useCallback(() => { seq.current++; after.current = null; setPhase(null); setBusy(null); }, []);
  // Nothing of the call outlives the fleet, the agent or the page.
  useEffect(() => drop, [fleetId, agentId, drop]);

  const close = useCallback(() => { drop(); cb.current.returnFocus?.(); }, [drop]);

  /**
   * Still paused with nothing to approve: offers a plain Resume, naming the
   * hold as it is now. The hold is read again first: a Stop, or no hold, closes
   * the dialog instead, and Resume is never offered without a version to name.
   */
  const offerPlain = useCallback(async (note: string, my: number) => {
    setBusy('check');
    const now = await checkWatch(agentId, fleetId, authKey).catch(() => null);
    if (my !== seq.current) return;
    if (now) {
      const next = afterConflict(agentId, { reason: 'gone', resumed: false }, now.hold ?? null);
      if (next.kind === 'close') { close(); cb.current.onClosed(next.message, false); return; }
      if (typeof now.holdVersion === 'number') version.current = now.holdVersion;
    }
    // The read failed: the version last seen still names a hold, so a changed one is refused by the engine.
    if (typeof version.current !== 'number') { close(); cb.current.onClosed(CHECK_FAILED, false); return; }
    setBusy(null);
    setPhase({ kind: 'plain', note });
  }, [agentId, fleetId, authKey, close]);

  const settle = useCallback(async (next: ReturnType<typeof afterConflict>, resumed: boolean, my: number) => {
    if (next.kind === 'close') { close(); cb.current.onClosed(next.message, resumed); return; }
    await offerPlain(next.note, my);
  }, [close, offerPlain]);

  const load = useCallback(async (why: After) => {
    const my = ++seq.current;
    after.current = why;
    setBusy('check');
    let got: HeldReplyGetResult;
    try {
      got = await heldReplyGet(fleetId, agentId, authKey);
    } catch (e) {
      if (my !== seq.current) return;
      if (controlFailure(e) !== 'failed') { close(); cb.current.onFailure(e); return; }
      got = { kind: 'unavailable', error: null };
    }
    if (my !== seq.current) return;
    setBusy(null);
    if (got.kind === 'unavailable') { setPhase({ kind: 'failed', note: why && 'note' in why ? why.note : CHECK_FAILED }); return; }
    if (got.held) {
      version.current = got.held.holdVersion;
      setPhase({ kind: 'review', held: got.held, note: !why ? null : 'note' in why ? why.note : changedNote(why.conflict.why) });
      return;
    }
    // Nothing kept. On the first check Resume happens at once, as it always has.
    if (!why) { close(); cb.current.resumePlain(version.current); return; }
    // The approval got no answer at all and the agent is no longer held: it may have been this approval that resumed it.
    if ('note' in why && why.unsure && !got.hold) { close(); cb.current.onClosed(MAYBE_SAVED, false); return; }
    // A 503 changed nothing: whatever the agent's state is now, someone else made it so.
    await settle(afterConflict(agentId, 'note' in why ? { reason: 'gone', resumed: false } : why.conflict, got.hold), false, my);
  }, [fleetId, agentId, authKey, close, settle]);

  /** Opens the dialog and asks for the kept call. `expectedHoldVersion`: check_watch's, for a plain Resume. */
  const open = useCallback((expectedHoldVersion?: number | null) => {
    version.current = expectedHoldVersion;
    setPhase({ kind: 'loading' });
    void load(null);
  }, [load]);

  const approve = useCallback(async () => {
    if (phase?.kind !== 'review' || busy) return;
    const my = ++seq.current;
    setBusy('approve');
    let res: Awaited<ReturnType<typeof heldReplyApprove>>;
    // No answer came back (network, timeout, a 5xx that isn't the engine's 503): the approval may or may not have landed.
    let unsure = false;
    try {
      res = await heldReplyApprove(fleetId, agentId, phase.held.approvalId, phase.held.replyDigest, authKey);
    } catch (e) {
      if (my !== seq.current) return;
      if (controlFailure(e) !== 'failed') { close(); cb.current.onFailure(e); return; }
      res = { kind: 'unavailable', error: null };
      unsure = true;
    }
    if (my !== seq.current) return;
    if (res.kind === 'approved') { close(); cb.current.onClosed(`Approved. ${agentId} resumed.`, true); return; }
    if (res.kind === 'unknown') { close(); cb.current.onClosed(MAYBE_SAVED, false); return; }
    // The engine was briefly down: state is read again before anything is offered.
    if (res.kind === 'unavailable') { await load({ note: res.error ?? APPROVE_FAILED, ...(unsure && { unsure: true as const }) }); return; }
    if (res.resumed || res.reason === 'already_resumed') { await settle(afterConflict(agentId, res, null), res.resumed, my); return; }
    // Gone, and the engine said what holds the agent now: no second read needed.
    if (res.reason === 'gone' && res.hold !== undefined) { await settle(afterConflict(agentId, res, res.hold), false, my); return; }
    await load({ conflict: res });
  }, [phase, busy, fleetId, agentId, authKey, close, load, settle]);

  /** "Resume without it", or "Resume" once the call is gone: the caller's plain Resume. */
  const resume = useCallback(() => {
    if (busy) return;
    const expected = version.current;
    close();
    cb.current.resumePlain(expected);
  }, [busy, close]);

  const retry = useCallback(() => {
    if (busy) return;
    const why = after.current;
    if (!why) setPhase({ kind: 'loading' });
    void load(why);
  }, [busy, load]);

  return { open, dialog: { agentId, phase, busy, onApprove: () => void approve(), onResume: resume, onRetry: retry, onCancel: close } };
}

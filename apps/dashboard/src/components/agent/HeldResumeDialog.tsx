'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, FoldedText, isFolded } from '@whiteroom/ui';
import { DialogFrame } from '@/components/citadel/DialogFrame';
import type { HeldReply } from '@/lib/whiteroom/types';
import { approveLabel, cleanToolName, visibleText } from '@/lib/held-reply';

/** What the dialog is showing. Null: closed, and nothing of the held call is kept. */
export type HeldPhase =
  /** Asking the engine for the kept call. */
  | { kind: 'loading' }
  /** The kept call, with Approve and resume, Resume without it and Cancel. `note`: what just happened, if anything. */
  | { kind: 'review'; held: HeldReply; note: string | null }
  /** Nothing left to approve and the agent is still paused: `note` ends "Resume anyway?". */
  | { kind: 'plain'; note: string }
  /** The engine couldn't be asked: `note` says so, with Try again and Resume without it. */
  | { kind: 'failed'; note: string };

export type HeldBusy = 'approve' | 'resume' | 'check' | null;

/** The calls in the kept reply. Approve waits (`onReady`) until every folded argument has been opened. */
function HeldCalls({ held, onReady }: { held: HeldReply; onReady: (ready: boolean) => void }) {
  // By position, never by the model's call id: ids can repeat, and one "Show all" must not count for another call.
  const folded = held.calls.flatMap((c, i) => (isFolded(visibleText(c.arguments)) ? [i] : []));
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const ready = folded.every((i) => opened.has(i));
  useEffect(() => { onReady(ready); }, [ready, onReady]);
  return (
    <>
      <p style={{ margin: 0 }}>It wanted to run:</p>
      <ul className="wr-held__calls">
        {held.calls.map((c, i) => {
          const name = cleanToolName(c.name);
          return (
            <li key={i}>
              <div className="wr-held__tool">
                <span className="wr-held__name">{name.text || 'Unnamed tool'}</span>
                {name.changed && <span className="wr-held__flag">Hidden characters removed</span>}
              </div>
              <FoldedText text={visibleText(c.arguments)} label={`${name.text || 'Unnamed tool'} arguments`} onShowAll={() => setOpened((o) => new Set(o).add(i))} />
            </li>
          );
        })}
      </ul>
      {held.text.trim() && (
        <details className="wr-held__said">
          <summary>What the agent said</summary>
          <pre className="wr-folded__text">{visibleText(held.text)}</pre>
        </details>
      )}
    </>
  );
}

/**
 * Resume on a rule's pause that kept the held call (Hold for approval spec
 * §4): every call in the reply with its arguments as text, then Approve and
 * resume, Resume without it, or Cancel. Focus starts on Cancel, Enter does
 * nothing until a button is focused on purpose, and what happened is said in
 * a status region. It holds the call only while open.
 */
export function HeldResumeDialog({ agentId, phase, busy, onApprove, onResume, onRetry, onCancel }: {
  agentId: string;
  phase: HeldPhase | null;
  busy: HeldBusy;
  onApprove: () => void;
  /** A plain Resume: "Resume without it", or "Resume" once the call is gone. */
  onResume: () => void;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Whether a key or pointer has moved focus since it was put on Cancel.
  const deliberate = useRef(false);
  const lastShown = useRef<string | null>(null);
  // Approve never carries over to a call that hasn't been shown: ready is kept for the one call it was said of.
  const shown = phase?.kind === 'review' ? `${phase.held.approvalId}/${phase.held.replyDigest}` : null;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const ready = shown !== null && readyFor === shown;
  const setReady = useCallback((r: boolean) => setReadyFor(r ? shown : null), [shown]);

  const kind = phase?.kind ?? null;
  // Acting disables the buttons, which drops focus; a check that's only loading keeps Cancel in reach.
  const acting = busy === 'approve' || busy === 'resume' || (busy === 'check' && kind !== 'loading');
  // What is on screen: the phase, and in review which call. A different call starts over on Cancel, so a second Enter can't approve it.
  const showing = kind && `${kind}/${shown ?? ''}`;
  useEffect(() => {
    if (!showing) { lastShown.current = null; return; }
    if (acting) return;
    const at = document.activeElement;
    const inside = !!at && at !== document.body && !!wrap.current?.contains(at);
    if (lastShown.current !== showing || !inside) { deliberate.current = false; cancel.current?.focus(); }
    lastShown.current = showing;
  }, [showing, acting]);
  // Approve is off only because an argument is still folded: said beside the buttons, where it's always in view.
  const mustOpen = phase?.kind === 'review' && !ready && phase.held.calls.some((c) => isFolded(visibleText(c.arguments)));

  const note = phase && phase.kind !== 'loading' ? phase.note : null;
  return (
    <DialogFrame open={!!phase} busy={acting} onCancel={onCancel} labelledBy="held-resume-title">
      {phase && (
        <div
          ref={wrap}
          className="wr-held"
          onPointerDownCapture={() => { deliberate.current = true; }}
          onKeyDownCapture={(e) => {
            if (e.key === 'Tab' || e.key.startsWith('Arrow')) deliberate.current = true;
            else if (e.key === 'Enter' && !deliberate.current) e.preventDefault();
          }}
        >
          <h2 id="held-resume-title" className="wr-held__title">Resume {agentId}?</h2>
          {phase.kind === 'loading' && <p className="wr-held__body" style={{ margin: 0 }}>Checking for a held call…</p>}
          {phase.kind === 'review' && (
            <div className="wr-held__body">
              <HeldCalls key={shown} held={phase.held} onReady={setReady} />
            </div>
          )}
          <p role="status" className="wr-held__note">{note}</p>
          {mustOpen && <p className="wr-held__hint">Open every argument to approve.</p>}
          <div className="wr-dialog-actions wr-held__actions">
            <Button ref={cancel} size={36} disabled={acting} onClick={onCancel}>Cancel</Button>
            {phase.kind === 'failed' && (
              <>
                <Button size={36} disabled={acting} busy={busy === 'resume'} busyLabel="Resuming…" onClick={onResume}>Resume without it</Button>
                <Button variant="primary" size={36} disabled={acting} onClick={onRetry}>Try again</Button>
              </>
            )}
            {phase.kind === 'plain' && <Button variant="primary" size={36} disabled={acting} busy={busy === 'resume'} busyLabel="Resuming…" onClick={onResume}>Resume</Button>}
            {phase.kind === 'review' && (
              <>
                <Button size={36} disabled={acting} busy={busy === 'resume'} busyLabel="Resuming…" onClick={onResume}>Resume without it</Button>
                <Button variant="primary" size={36} disabled={acting || !ready} busy={busy === 'approve'} busyLabel="Approving…" onClick={onApprove}>{approveLabel(phase.held.calls)}</Button>
              </>
            )}
          </div>
        </div>
      )}
    </DialogFrame>
  );
}

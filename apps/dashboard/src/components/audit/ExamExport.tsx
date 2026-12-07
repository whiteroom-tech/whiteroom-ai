'use client';

// Compliance checks › Exam export (Phase 4, PR 3). The fleet's owner
// downloads the signed exam export: the engine's pack_export reply, saved as
// JSON exactly as it came. A readable copy (HTML, made from the same reply)
// can be saved next to it, to open, print or save as PDF. Owner only (P4-2)
// and on the Industry checks plan (P4-1): the page shows this panel only in
// the owner's view once the checks have loaded, and the BFF and the engine
// check both again.

import { useState } from 'react';
import Link from 'next/link';
import { Banner, Button, Panel } from '@whiteroom/ui';
import { packExport } from '@/lib/whiteroom/client';
import { saveBlob } from '@/lib/download';
import { reviewHref } from '@/lib/packs';
import { DOWNLOAD_EXPORT, DRAFT_LINE, EXPORT_LINE, DOWNLOADED_LINE, exportFileName, LEFT_OUT_NAMED, leftOutText, type LeftOut, type ExportRefusal, type SignedExport } from '@/lib/industry-export';
import { examExportHtml } from '@/lib/exam-export-report';

export type ExamExportState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; signed: SignedExport; leftOut?: LeftOut | null; readableFailed?: boolean }
  | { kind: 'refused'; refusal: ExportRefusal };

/** The call or the browser's save failed outright. */
const SAVE_FAILED = 'Couldn’t make the export. Try again.';

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;

/** Saves the readable copy of a signed export. */
export function saveReadableCopy(signed: SignedExport, save: typeof saveBlob = saveBlob, leftOut: LeftOut | null = null, linesWritten: string | null = null): void {
  save(new Blob([examExportHtml(signed, leftOut, linesWritten)], { type: 'text/html' }), exportFileName(signed, 'html'));
}

/** The panel, with the download wired. `run` and `save` are swapped in the tests. */
export function ExamExportPanel({ fleetId, packId, run = packExport, save = saveBlob, linesWritten = null }: {
  fleetId: string; packId: string; run?: typeof packExport; save?: typeof saveBlob;
  /** The lines the fleet writes, as words, for the readable copy's header. Not part of the signed export. */
  linesWritten?: string | null;
}) {
  const [state, setState] = useState<ExamExportState>({ kind: 'idle' });
  async function download() {
    if (state.kind === 'busy') return;
    setState({ kind: 'busy' });
    // Whatever fails (the call, or the browser saving the file), the panel leaves busy and can be tried again.
    try {
      const got = await run(fleetId, packId);
      if (!got.ok) {
        const { ok: _ok, ...refusal } = got;
        setState({ kind: 'refused', refusal });
        return;
      }
      // The signed file, unchanged: what the engine signed is what is saved.
      save(new Blob([got.file], { type: 'application/json' }), exportFileName(got.signed, 'json'));
      setState({ kind: 'done', signed: got.signed, leftOut: got.leftOut });
    } catch {
      setState({ kind: 'refused', refusal: { reason: 'failed', text: SAVE_FAILED } });
    }
  }
  function readable(done: Extract<ExamExportState, { kind: 'done' }>) {
    try {
      saveReadableCopy(done.signed, save, done.leftOut ?? null, linesWritten);
      setState({ ...done, readableFailed: false });
    } catch {
      setState({ ...done, readableFailed: true });
    }
  }
  return <ExamExportView state={state} packId={packId} onDownload={() => void download()} onReadable={readable} />;
}

/** "Open <id>" for each agent named (at most LEFT_OUT_NAMED, the most the BFF's header names), to its review, where the register is saved. */
function AgentLinks({ ids, packId }: { ids: readonly string[]; packId: string }) {
  if (!ids.length) return null;
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6 }}>
      {ids.slice(0, LEFT_OUT_NAMED).map((id) => (
        <Link key={id} href={reviewHref(id, packId)} className="wr-link" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>Open {id}</Link>
      ))}
    </span>
  );
}

/** The panel for a state. Pure, so /dev and the tests render each one. */
export function ExamExportView({ state, packId, onDownload, onReadable }: {
  state: ExamExportState; packId: string; onDownload: () => void; onReadable: (done: Extract<ExamExportState, { kind: 'done' }>) => void;
}) {
  return (
    <Panel title="Exam export">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }} data-exam-export={state.kind}>
        <p style={{ margin: 0, fontSize: 'var(--fs-md)' }}>{EXPORT_LINE}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <Button variant="primary" size={32} busy={state.kind === 'busy'} busyLabel="Preparing…" onClick={onDownload}>{DOWNLOAD_EXPORT}</Button>
          {state.kind === 'done' && <Button size={32} onClick={() => onReadable(state)}>Download readable copy</Button>}
        </div>
        {state.kind === 'busy' && <p style={cap}>This can take up to half a minute.</p>}
        {state.kind === 'done' && (
          <>
            {state.signed.export.draft && <p data-draft style={{ margin: 0, fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--warn-tx)' }}>{DRAFT_LINE}</p>}
            <p style={cap}>{DOWNLOADED_LINE}</p>
            {state.leftOut && (
              <Banner variant="warn">
                <span data-left-out>{leftOutText(state.leftOut)}</span>
                <AgentLinks ids={state.leftOut.ids} packId={packId} />
              </Banner>
            )}
            {state.readableFailed && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>Couldn’t save the readable copy. Try again.</p>}
          </>
        )}
        {state.kind === 'refused' && (
          <Banner variant={state.refusal.reason === 'export_busy' || state.refusal.reason === 'export_timed_out' ? 'warn' : 'error'}>
            <span data-refusal={state.refusal.reason}>{state.refusal.text}</span>
            {state.refusal.agents && <AgentLinks ids={state.refusal.agents} packId={packId} />}
          </Banner>
        )}
      </div>
    </Panel>
  );
}

'use client';

// Compliance checks › Exam export (Phase 4, PR 3). The fleet's owner
// downloads the signed exam export: the engine's pack_export reply, saved as
// JSON exactly as it came. A readable copy (HTML, made from the same reply)
// can be saved next to it, to open, print or save as PDF. Owner only (P4-2)
// and on the Industry checks plan (P4-1): the page shows this panel only in
// the owner's view once the checks have loaded, and the BFF and the engine
// check both again. A closed row on the page (dashboard polish spec §5.3).

import { useState } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { packExport } from '@/lib/whiteroom/client';
import { saveBlob } from '@/lib/download';
import { counted } from '@/lib/format';
import { reviewHref } from '@/lib/packs';
import { SIGNATURE_LINE, type SignatureCheck } from '@/lib/export-verify';
import { DOWNLOAD_EXPORT, DRAFT_LINE, EXPORT_LINE, DOWNLOADED_LINE, exportFileName, LEFT_OUT_NAMED, leftOutText, type LeftOut, type ExportRefusal, type SignedExport } from '@/lib/industry-export';
import { examExportHtml } from '@/lib/exam-export-report';

export type ExamExportState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; signed: SignedExport; leftOut?: LeftOut | null; readableFailed?: boolean; signature?: Exclude<SignatureCheck, 'bad'> }
  | { kind: 'refused'; refusal: ExportRefusal };

/** The call or the browser's save failed outright. */
const SAVE_FAILED = 'Couldn’t make the export. Try again.';

const BUSY_LINE = 'This can take up to half a minute.';
/** The closed row's line before any download: the first words of EXPORT_LINE, which the open row gives in full. */
const EXPORT_SHORT = 'A signed file for an exam';

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;

/** Saves the readable copy of a signed export. */
export function saveReadableCopy(signed: SignedExport, save: typeof saveBlob = saveBlob, leftOut: LeftOut | null = null, linesWritten: string | null = null): void {
  save(new Blob([examExportHtml(signed, leftOut, linesWritten)], { type: 'text/html' }), exportFileName(signed, 'html'));
}

/**
 * The row, with the download wired. `run` and `save` are swapped in the tests.
 * Closed until the viewer opens it, or until their download lands a result or
 * a refusal, which is shown inside it.
 */
export function ExamExportPanel({ fleetId, packId, run = packExport, save = saveBlob, linesWritten = null }: {
  fleetId: string; packId: string; run?: typeof packExport; save?: typeof saveBlob;
  /** The lines the fleet writes, as words, for the readable copy's header. Not part of the signed export. */
  linesWritten?: string | null;
}) {
  const [state, setState] = useState<ExamExportState>({ kind: 'idle' });
  const [open, setOpen] = useState(false);
  const land = (next: ExamExportState) => { setState(next); setOpen(true); };
  async function download() {
    if (state.kind === 'busy') return;
    setState({ kind: 'busy' });
    // Whatever fails (the call, or the browser saving the file), the panel leaves busy and can be tried again.
    try {
      const got = await run(fleetId, packId);
      if (!got.ok) {
        const { ok: _ok, ...refusal } = got;
        land({ kind: 'refused', refusal });
        return;
      }
      // The signed file, unchanged: what the engine signed is what is saved.
      save(new Blob([got.file], { type: 'application/json' }), exportFileName(got.signed, 'json'));
      land({ kind: 'done', signed: got.signed, leftOut: got.leftOut, signature: got.signature });
    } catch {
      land({ kind: 'refused', refusal: { reason: 'failed', text: SAVE_FAILED } });
    }
  }
  function readable(done: Extract<ExamExportState, { kind: 'done' }>) {
    try {
      saveReadableCopy(done.signed, save, done.leftOut ?? null, linesWritten);
      setState({ ...done, readableFailed: false });
    } catch {
      land({ ...done, readableFailed: true });
    }
  }
  return <ExamExportView state={state} packId={packId} open={open} onToggle={() => setOpen((o) => !o)} onDownload={() => void download()} onReadable={readable} />;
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

const READABLE_FAILED = 'Couldn’t save the readable copy. Try again.';
/** A refusal that clears by waiting is amber; any other is red. */
const refusalTone = (r: ExportRefusal) => (r.reason === 'export_busy' || r.reason === 'export_timed_out' || r.reason === 'where_changed' ? 'warn' : 'bad');

/** The closed row's line: what the export is, or what the last download came to, in the colour its content has. */
function exportSummary(state: ExamExportState): { text: string; tone?: 'warn' | 'bad' } {
  if (state.kind === 'busy') return { text: BUSY_LINE };
  if (state.kind === 'refused') return { text: state.refusal.text, tone: refusalTone(state.refusal) };
  if (state.kind === 'idle') return { text: EXPORT_SHORT };
  if (state.readableFailed) return { text: READABLE_FAILED, tone: 'bad' };
  // The banner inside names them; the closed row says how many.
  if (state.leftOut) return { text: `Downloaded. ${counted(state.leftOut.count, 'register')} not in this file.${state.signed.export.draft ? ` ${DRAFT_LINE}` : ''}`, tone: 'warn' };
  return state.signed.export.draft ? { text: `Downloaded. ${DRAFT_LINE}`, tone: 'warn' } : { text: 'Downloaded.' };
}

/** The row for a state. Pure, so /dev and the tests render each one. Both downloads sit in its header, so they show while it is closed. */
export function ExamExportView({ state, packId, open, onToggle, onDownload, onReadable }: {
  state: ExamExportState; packId: string; open: boolean; onToggle: () => void; onDownload: () => void; onReadable: (done: Extract<ExamExportState, { kind: 'done' }>) => void;
}) {
  const summary = exportSummary(state);
  return (
    <Disclosure id="exam-export" title="Exam export" summary={summary.text} tone={summary.tone} open={open} onToggle={onToggle}
      actions={<>
        <Button variant="primary" size={32} busy={state.kind === 'busy'} busyLabel="Preparing…" onClick={onDownload}>{DOWNLOAD_EXPORT}</Button>
        {state.kind === 'done' && <Button size={32} onClick={() => onReadable(state)}>Download readable copy</Button>}
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }} data-exam-export={state.kind}>
        <p style={{ margin: 0, fontSize: 'var(--fs-md)' }}>{EXPORT_LINE}</p>
        {state.kind === 'busy' && <p style={cap}>{BUSY_LINE}</p>}
        {state.kind === 'done' && (
          <>
            {state.signed.export.draft && <p data-draft style={{ margin: 0, fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--warn-tx)' }}>{DRAFT_LINE}</p>}
            <p style={cap}>{DOWNLOADED_LINE}{state.signature ? ` ${SIGNATURE_LINE[state.signature]}` : ''}</p>
            {state.leftOut && (
              <Banner variant="warn">
                <span data-left-out>{leftOutText(state.leftOut)}</span>
                <AgentLinks ids={state.leftOut.ids} packId={packId} />
              </Banner>
            )}
            {state.readableFailed && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{READABLE_FAILED}</p>}
          </>
        )}
        {state.kind === 'refused' && (
          <Banner variant={refusalTone(state.refusal) === 'warn' ? 'warn' : 'error'}>
            <span data-refusal={state.refusal.reason}>{state.refusal.text}</span>
            {state.refusal.agents && <AgentLinks ids={state.refusal.agents} packId={packId} />}
          </Banner>
        )}
      </div>
    </Disclosure>
  );
}

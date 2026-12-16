'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@whiteroom/ui';
import { SettingsCard, type SettingsRow } from '@/components/settings/SettingsCard';
import { auditIntegrity, isAuthError, verifyAudit, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { AuditExportProblem, buildAuditExport } from '@/lib/audit-export';
import { SIGNATURE_LINE } from '@/lib/export-verify';
import { saveBlob } from '@/lib/download';
import type { AuditIntegrity, VerifyAuditResult } from '@/lib/whiteroom/types';
import { saveAuditCheckReport } from '@/lib/audit-check-report';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { fmtCount, fmtTime, timeAgo, plural } from '@/lib/format';
import { AUDIT_KEPT } from '@/lib/plans';

/**
 * Settings › Audit trail (Phase 1 spec H2): how much of the fleet's
 * audit trail has been checked, any recorded gaps, a check on demand and the
 * signed export of the whole history. Always shown, so a link to
 * #audit-integrity lands on it: without a fleet session it says to sign in.
 * Audit › Audit trail renders it too, with `checkReport`, `onAuthError` and
 * `unsupportedLine`. Settings passes none of them, so it has no report
 * download, a rejected session reads as a failed try, and an engine without
 * the check hides the card. The check itself is shared by both.
 */
export function AuditIntegritySection({ preview, checkReport = false, onAuthError, unsupportedLine, row = false }: {
  preview?: AuditIntegrity;
  /** Settings: a closed row (the collapsed view), open while a gap is recorded or the last check is stale. */
  row?: boolean;
  /** Audit trail view: after a check, offer its report (result and integrity summary) as its own download. */
  checkReport?: boolean;
  /** A rejected session: the page signs out, as its own loads do. Left out, it reads as a failed try. */
  onAuthError?: () => void;
  /** Said when the engine can't check the audit trail. Left out, the section hides, as on Settings. */
  unsupportedLine?: string;
} = {}) {
  const auth = useFleetAuth();
  // /dev/settings: a sample check, nothing fetched.
  const fleetId = preview ? preview.fleetId : auth.fleetId;
  const authStatus = auth.status;
  const [info, setInfo] = useState<AuditIntegrity | null>(preview ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [busy, setBusy] = useState<'check' | 'export' | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad' | 'neutral'; text: string; check?: boolean } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Failed checks and downloads so far: each opens Settings' row, even after it was closed.
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (note?.tone === 'bad') setFailures((n) => n + 1); }, [note]);
  // The last check, for its report. Kept only for the fleet it ran on.
  const [report, setReport] = useState<{ fleetId: string; at: number; result: VerifyAuditResult; info: AuditIntegrity | null } | null>(null);
  // The report was saved: its own line, so the check's note (a problem found, say) stays.
  const [reportSaved, setReportSaved] = useState(false);
  // The fleet shown now: an export still running for another one stops and saves nothing.
  const fleetRef = useRef(fleetId);
  // Which download is current: an older one finishing late can't touch a newer one's state.
  const exportRef = useRef(0);
  useEffect(() => {
    fleetRef.current = fleetId;
    return () => {
      // Leaving a fleet cancels its download, so the next fleet's button is free at once.
      fleetRef.current = null;
      exportRef.current++;
      // A check still running for the old fleet is dropped when it lands, so its busy state and note go too.
      setBusy(null);
      setProgress(null);
      setNote(null);
      setReport(null);
      setReportSaved(false);
    };
  }, [fleetId]);

  // After a check, unless the fleet changed meanwhile.
  const reload = useCallback(async (id: string) => {
    const i = await auditIntegrity(id);
    setInfo((cur) => (cur?.fleetId === id ? i : cur));
    return i;
  }, []);

  useEffect(() => {
    if (preview) return;
    setInfo(null);
    setLoadFailed(false);
    setUnsupported(false);
    if (authStatus !== 'authenticated' || !fleetId) return;
    let live = true;
    auditIntegrity(fleetId).then((i) => { if (live) setInfo(i); }, (e: unknown) => {
      if (!live) return;
      // An engine without audit integrity can't be fixed by a reload: the section stays hidden.
      if (e instanceof WhiteRoomApiError && e.status === 400 && e.reason === 'Unknown action.') setUnsupported(true);
      else setLoadFailed(true);
    });
    return () => { live = false; };
  }, [fleetId, authStatus, preview]);

  // Settings' closed row; #audit-integrity is the wrapper's id there.
  const asRow = (r: Omit<SettingsRow, 'anchors'>): SettingsRow | undefined => (row ? { ...r, anchors: ['audit-integrity', 'audit-integrity-status'] } : undefined);

  if (unsupported) {
    if (!unsupportedLine) return null;
    return (
      <SettingsCard id="audit" title="Audit trail" sub={AUDIT_SUB} row={asRow({ note: unsupportedLine })}>
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: 0 }}>{unsupportedLine}</p>
      </SettingsCard>
    );
  }
  if (!info) {
    const signedOut = authStatus === 'unauthenticated' || (authStatus === 'authenticated' && !fleetId);
    const line = signedOut
      ? 'Sign in to your fleet to download the audit trail.'
      : loadFailed ? 'Couldn’t load the audit trail. Reload the page to try again.' : 'Loading the audit trail…';
    return (
      <SettingsCard id="audit" title="Audit trail" sub={AUDIT_SUB} row={asRow({ note: line, warn: loadFailed })}>
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: 0 }}>{line}</p>
      </SettingsCard>
    );
  }

  async function check() {
    // /dev/settings: nothing is checked.
    if (preview) { setNote({ tone: 'neutral', text: 'Preview: nothing was checked.' }); return; }
    const id = fleetId!;
    // A check that lands after the fleet changed says and keeps nothing.
    const current = () => fleetRef.current === id;
    setBusy('check');
    setNote(null);
    // A new check replaces the last one's report, so a failed re-check can't hand out the old result.
    setReport(null);
    setReportSaved(false);
    try {
      const r = await verifyAudit(id);
      const at = Date.now();
      // The summary read after it is extra: if it fails, the check still ran, and its report says so without one.
      const i = await reload(id).catch(() => null);
      if (!current()) return;
      // Green only for a whole pass: an engine that says the check isn't complete is part-way, whatever it found so far.
      if (r.valid === true && r.complete !== false) setNote({ tone: 'ok', text: `All ${fmtCount(r.eventsVerified)} events check out${r.cached ? ' (checked in the last minute)' : ''}.` });
      else if (r.valid === false) setNote({ tone: 'bad', text: `A problem was found: ${r.message}` });
      // Part-way isn't a pass: no green until every event is checked.
      else setNote({ tone: 'neutral', text: `${fmtCount(r.eventsVerified)} events checked so far. Run the check again to continue.` });
      if (checkReport) setReport({ fleetId: id, at, result: r, info: i });
    } catch (e) {
      if (!current()) return;
      if (onAuthError && isAuthError(e)) { onAuthError(); return; }
      setNote({ tone: 'bad', text: 'The check didn’t run. Try again.' });
    } finally {
      if (current()) setBusy(null);
    }
  }

  async function download() {
    if (preview) { setNote({ tone: 'neutral', text: 'Preview: nothing was downloaded.' }); return; }
    const id = fleetId!;
    const run = ++exportRef.current;
    const current = () => exportRef.current === run && fleetRef.current === id;
    setBusy('export');
    setNote(null);
    setProgress(null);
    try {
      const file = await buildAuditExport(id, (done, total) => {
        if (current()) setProgress({ done, total });
      }, { isCancelled: () => !current() });
      if (!file || !current()) return;
      saveBlob(file.blob, `whiteroom-audit-${id}-${new Date().toISOString().slice(0, 10)}.json`);
      // Green only when the signature was checked here and holds.
      setNote(file.events !== null
        ? { tone: file.signature === 'verified' ? 'ok' : 'neutral', text: `Downloaded ${fmtCount(file.events)} events. ${SIGNATURE_LINE[file.signature]}` }
        // The older export: signed, but only the most recent events.
        : { tone: 'neutral', text: `Downloaded the shorter signed export, with the most recent events only. ${SIGNATURE_LINE[file.signature]}` });
    } catch (e) {
      if (!current()) return;
      if (onAuthError && isAuthError(e)) { onAuthError(); return; }
      // The history itself didn't add up: trying again won't help, a check will say more.
      if (e instanceof AuditExportProblem) setNote({ tone: 'bad', text: `The export found a problem with the audit trail: ${e.plain}.`, check: true });
      else setNote({ tone: 'bad', text: 'The export didn’t download. Try again.' });
    } finally {
      if (exportRef.current === run) {
        setBusy(null);
        setProgress(null);
      }
    }
  }

  /** The last check's report: its result and the integrity summary. Not the signed history. */
  function downloadReport() {
    if (!report || report.fleetId !== fleetRef.current) return;
    saveAuditCheckReport(report);
    setReportSaved(true);
  }

  /** Stops the download in progress: it saves nothing. */
  function cancelDownload() {
    exportRef.current++;
    setBusy(null);
    setProgress(null);
  }

  const tracked = info.mode === 'sequenced';
  const checked = coverageLine(info.verifiedThroughSeq, info.headSeq, info.verifiedAt ? timeAgo(info.verifiedAt) : null);
  const gaps = info.gaps.count === 0
    ? 'nothing recorded missing'
    : `${info.gaps.count} ${plural(info.gaps.count, 'gap')} recorded where events may be missing`;

  // A recorded gap or a stale check opens the row: Run check now is inside.
  const gapFound = info.gaps.count > 0;
  const stale = auditCheckStale(info);
  const attention = gapFound || stale;
  return (
    <SettingsCard id="audit" title="Audit trail" sub={AUDIT_SUB} row={asRow({ note: tracked ? `${checked} · ${gaps}` : 'History tracking hasn’t started', warn: attention, attention: [failures, gapFound, stale] })}>
      {tracked ? (
        <p id="audit-integrity-status" style={{ fontSize: 'var(--fs-md)', margin: '0 0 6px' }}><strong style={{ fontWeight: 600 }}>{checked}</strong> · {gaps}</p>
      ) : (
        <p style={{ fontSize: 'var(--fs-md)', margin: '0 0 6px' }}>History tracking hasn’t started for this fleet yet.</p>
      )}
      {info.gaps.recent.length > 0 && (
        <ul style={{ margin: '0 0 6px', paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          {info.gaps.recent.map((g, i) => (
            <li key={i}>{g.from && g.to ? `${fmtTime(g.from)} – ${fmtTime(g.to)}` : 'Time unknown'}: events may be missing</li>
          ))}
        </ul>
      )}
      {info.prunedBeforeTracking && (
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: '0 0 6px' }}>Events before tracking started aren’t covered.</p>
      )}
      <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: '0 0 14px', maxWidth: '62ch' }}>
        Not yet provable outside WhiteRoom’s own records. Kept for {AUDIT_KEPT}.
      </p>
      {tracked && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="primary" busy={busy === 'check'} busyLabel="Checking…" onClick={() => void check()}>Run check now</Button>
          {/* The label stays put while it works, so the button doesn't change width; progress has its own line. */}
          {checkReport && <Button disabled={!report || busy === 'check'} onClick={downloadReport}>Download check report</Button>}
          <Button disabled={busy === 'export'} aria-busy={busy === 'export' || undefined} onClick={() => void download()}>Download signed export</Button>
          {busy === 'export' && <Button variant="ghost" onClick={cancelDownload}>Cancel</Button>}
        </div>
      )}
      {busy === 'export' && <p role="status" className="wr-audit-progress" style={{ margin: '10px 0 0', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{exportLabel(progress)}</p>}
      {note && (
        <p role="status" style={{ margin: '10px 0 0', fontSize: 'var(--fs-sm)', color: note.tone === 'ok' ? 'var(--ok)' : note.tone === 'bad' ? 'var(--bad)' : 'var(--tx2)' }}>
          {note.text}
          {note.check && <> <button type="button" className="wr-link" disabled={busy !== null} onClick={() => void check()} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Run check now.</button></>}
        </p>
      )}
      {reportSaved && <p role="status" style={{ margin: '6px 0 0', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Downloaded the audit check report.</p>}
    </SettingsCard>
  );
}

/** A check older than this reads as stale on Settings. */
export const AUDIT_CHECK_STALE_MS = 7 * 86_400_000;

/** The audit trail's last complete check is over a week old. */
export function auditCheckStale(i: AuditIntegrity, now: number = Date.now()): boolean {
  // Never checked is a new fleet's first hour (the engine checks hourly), not stale.
  if (i.mode !== 'sequenced' || !i.verifiedAt) return false;
  return now - Date.parse(i.verifiedAt) > AUDIT_CHECK_STALE_MS;
}

const AUDIT_SUB = 'Every event is linked to the one before it, so a changed or deleted event shows up when checked.';

/**
 * How much of the history the last complete check covered: "939 of 2,045
 * events checked (45%) · 2 hours ago". "All" only when it reached the newest
 * event, so a partial check never reads as a pass.
 */
export function coverageLine(verifiedThrough: number, head: number, when: string | null): string {
  if (!when) return 'Not checked yet';
  if (verifiedThrough >= head) return head > 0 ? `All ${fmtCount(head)} events checked · ${when}` : `Checked · nothing recorded yet · ${when}`;
  const pct = Math.min(99, Math.floor((verifiedThrough / Math.max(1, head)) * 100));
  return `${fmtCount(verifiedThrough)} of ${fmtCount(head)} events checked (${pct}%) · ${when}`;
}

/** The line under the buttons while a download works: how many events are in so far. */
export function exportLabel(p: { done: number; total: number } | null): string {
  if (!p || p.total === 0) return 'Preparing…';
  return `Preparing… ${fmtCount(p.done)} of ${fmtCount(p.total)} events`;
}

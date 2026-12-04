'use client';

import { useState } from 'react';
import { Button, SelectChip } from '@whiteroom/ui';
import { DialogFrame } from '@/components/citadel/DialogFrame';
import { saveBlob } from '@/lib/download';
import type { AuditIntegrity, VerifyAuditResult } from '@/lib/whiteroom/types';
import { dayLabel, exportDays, zoneName, type ExportSpan } from '@/lib/runs';

/**
 * Runs › Export .xlsx: which days (yesterday, last 7, last 30), which agents,
 * and the time zone the file uses. Download hands the choice back; the page
 * builds the file and says how it went.
 */
export function ExportRunsDialog({ open, agents, initialAgent, shown, busy, error, onDownload, onDownloadSigned, signedBusy = false, onCancel }: {
  open: boolean;
  /** When the page shows something narrower than a preset (a day, an hour, a filter): what it shows, offered first. */
  shown?: string | null;
  agents: string[];
  initialAgent: string;
  busy: boolean;
  /** Why the last try failed, shown in the dialog. */
  error: string | null;
  onDownload: (choice: { span: ExportSpan; agent: string }) => void;
  /** The same days and agents as a signed log of their calls (.json). Left out, the button isn't shown. */
  onDownloadSigned?: (choice: { span: ExportSpan; agent: string }) => void;
  /** A signed log is being fetched. Cancel still works: it stops the download. */
  signedBusy?: boolean;
  onCancel: () => void;
}) {
  const first: ExportSpan = shown ? 'shown' : '7d';
  const [span, setSpan] = useState<ExportSpan>(first);
  const [agent, setAgent] = useState(initialAgent);
  const now = Date.now();
  const md = (d: string) => dayLabel(d, now, false).replace(/^\w+, /, '');
  const y = exportDays('yesterday', now);
  const w = exportDays('7d', now);
  const m = exportDays('30d', now);
  const options: { value: ExportSpan; label: string; sub: string }[] = [
    ...(shown ? [{ value: 'shown' as const, label: 'What’s shown now', sub: shown }] : []),
    { value: 'yesterday', label: 'Yesterday', sub: dayLabel(y.fromDay, now, false) },
    { value: '7d', label: 'Last 7 days', sub: `${md(w.fromDay)} – ${md(w.toDay)}` },
    { value: '30d', label: 'Last 30 days', sub: `${md(m.fromDay)} – ${md(m.toDay)}` },
  ];
  return (
    <DialogFrame open={open} busy={busy} onCancel={onCancel} onOpen={() => { setSpan(first); setAgent(initialAgent); }} labelledBy="export-runs-title">
      <form method="dialog" className="wr-runs-dialog" onSubmit={(e) => { e.preventDefault(); onDownload({ span, agent }); }}>
        <h2 id="export-runs-title" className="wr-runs-dialog__title">Export runs</h2>
        <fieldset className="wr-runs-dialog__set">
          <legend className="wr-runs-dialog__label">Which days</legend>
          {options.map((o) => (
            <label key={o.value} className="wr-runs-opt">
              <input type="radio" name="export-span" value={o.value} checked={span === o.value} onChange={() => setSpan(o.value)} />
              <span>{o.label}<br /><span className="wr-runs-dialog__sub">{o.sub}</span></span>
            </label>
          ))}
        </fieldset>
        <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
          {/* The select carries the same name for screen readers. */}
          <span className="wr-runs-dialog__label" aria-hidden="true">Agents</span>
          <SelectChip label="Agents" value={agent} onChange={setAgent} options={[{ value: 'all', label: 'All agents' }, ...agents.map((a) => ({ value: a, label: a }))]} />
        </div>
        <p className="wr-runs-dialog__sub" style={{ margin: 0 }}>Times are in your time zone ({zoneName()}). Each row is one run, with its spend and anything your rules caught.</p>
        {onDownloadSigned && (
          <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
            <Button onClick={() => onDownloadSigned({ span, agent })} busy={signedBusy} busyLabel="Preparing…" disabled={busy}>Download signed log (.json)</Button>
            <span className="wr-runs-dialog__sub">Every call for these days, signed by WhiteRoom.</span>
          </div>
        )}
        {error && <p role="alert" style={{ margin: 0, color: 'var(--bad)', fontSize: 'var(--fs-sm)' }}>{error}</p>}
        <div className="wr-dialog-actions wr-runs-dialog__actions">
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} busyLabel="Preparing…" disabled={signedBusy}>Download .xlsx</Button>
        </div>
      </form>
    </DialogFrame>
  );
}

/**
 * The audit check report (Audit › Audit trail): the check's result and the
 * integrity summary read after it, the file Runs' old "Check audit trail"
 * dialog saved. A different file from the signed history, never named as one.
 */
export function saveAuditCheckReport({ fleetId, at, result, info }: { fleetId: string; at: number; result: VerifyAuditResult; info: AuditIntegrity | null }) {
  const checkedAt = new Date(at).toISOString();
  const report = { fleetId, checkedAt, result, integrity: info };
  saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `whiteroom-audit-check-${checkedAt.slice(0, 10)}.json`);
}

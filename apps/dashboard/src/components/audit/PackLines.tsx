'use client';

// Compliance checks › Lines written (insurance pack lines written spec §6):
// the lines of business the fleet writes. Picked lines narrow the regulations
// listed; the checks stay the same. The owner changes it here; a reviewer sees
// the words only.
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@whiteroom/ui';
import { DialogFrame } from '@/components/citadel/DialogFrame';
import { changeFailureText, packLinesSet } from '@/lib/whiteroom/client';
import { linesWords, linesWrittenText } from '@/lib/packs';
import type { PackLine, PackLinesTitle } from '@/lib/whiteroom/types';

export const LINES_DIALOG_NOTE = 'Only the regulations for these lines are listed. The checks stay the same.';

/** The ids to send for the boxes ticked: null (not set) when every line is ticked, so a line the pack adds later shows. */
export function linesToSave(lines: readonly PackLine[], ticked: ReadonlySet<string>): string[] | null {
  const ids = lines.map((l) => l.id).filter((id) => ticked.has(id));
  return ids.length === lines.length ? null : ids;
}

export function PackLines({ lines, written, owner, onSave, title }: {
  lines: PackLine[];
  written: string[] | null;
  /** The pack's words for its lines; unset or null: "Lines written" / "Lines you write". */
  title?: PackLinesTitle | null;
  /** With both, the owner gets Change; without, the words only (a reviewer). */
  owner?: { fleetId: string; packId: string; onSaved: () => void };
  /** Tests and /dev: stands in for the engine call. */
  onSave?: (lines: string[] | null) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  // Saving disables every control, which drops focus; a failed save puts it back on Cancel, inside the dialog.
  useEffect(() => { if (error) cancel.current?.focus(); }, [error]);
  if (lines.length === 0) return null;
  const words = linesWords(title);

  const start = () => { setTicked(new Set(written ?? lines.map((l) => l.id))); setError(null); setOpen(true); };
  const flip = (id: string) => setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    if (!owner || ticked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const next = linesToSave(lines, ticked);
      await (onSave ? onSave(next) : packLinesSet(owner.fleetId, owner.packId, next));
      setOpen(false);
      owner.onSaved();
    } catch (e) {
      setError(changeFailureText(e, 'Couldn’t save the lines. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <span data-lines-written style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
        <span>{words.short}: <span style={{ color: 'var(--tx)' }}>{linesWrittenText(lines, written)}</span></span>
        {owner && <button type="button" className="wr-link" onClick={start} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', cursor: 'pointer' }}>Change</button>}
      </span>
      {owner && (
        <DialogFrame open={open} busy={busy} onCancel={() => setOpen(false)} labelledBy={titleId}>
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ padding: 22, display: 'grid', gap: 14 }}>
            <h2 id={titleId} style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--tx)' }}>{words.dialog}</h2>
            <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
              <legend className="wr-sr-only">{words.dialog}</legend>
              {lines.map((l) => (
                <label key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-md)', color: 'var(--tx)' }}>
                  <input type="checkbox" checked={ticked.has(l.id)} onChange={() => flip(l.id)} disabled={busy} />
                  {l.label}
                </label>
              ))}
            </fieldset>
            <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{LINES_DIALOG_NOTE}</p>
            {error && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{error}</p>}
            <div className="wr-dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button ref={cancel} size={36} disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" size={36} disabled={ticked.size === 0} busy={busy} busyLabel="Saving…">Save</Button>
            </div>
          </form>
        </DialogFrame>
      )}
    </>
  );
}

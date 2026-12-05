// What change detection found since a sign-off (industry checks Phase 3):
// "Changed since sign-off", a gap ("Not checked since", calls not recorded)
// and whether tools are compared. A gap never reads as "no change". Shown
// only when the engine sends `changed`; an older engine sends none.

import type { ChangeWatch } from '@/lib/whiteroom/types';
import { CHANGE_LIMITS, changeReasonText, gapReasonText, TOOLS_NOT_COMPARED, TOOLS_NOT_COMPARED_WHY } from '@/lib/reviews';
import { formatInZone } from '@/lib/zone-time';

const day = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric' });
const time = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const small = { fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const warn = { fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)', fontWeight: 600 } as const;

/** Whether a gap means the calls aren't all compared. */
const hasGap = (w: ChangeWatch) => w.notCheckedSince !== null || w.notRecorded !== null;

/**
 * A short cell for the Industry checks table: the change or gap, or what was
 * checked. "No change seen" only with no gap and a check done.
 */
export function ChangeCell({ watch }: { watch: ChangeWatch | null }) {
  if (!watch) return null;
  return (
    <span data-change-cell style={{ display: 'grid', gap: 2, padding: '6px 0', whiteSpace: 'normal' }}>
      {watch.changedAt && <span style={warn}>Changed since sign-off, {day(watch.changedAt)}</span>}
      {watch.changedAt && watch.reasons.map((r) => <span key={r.reason} style={small}>{changeReasonText(r.reason)}</span>)}
      {watch.notCheckedSince && <span style={warn}>Not checked since {time(watch.notCheckedSince)}</span>}
      {watch.notRecorded && <span style={small}>Calls weren’t recorded from {time(watch.notRecorded.from)} to {time(watch.notRecorded.to)}</span>}
      {!watch.toolsCompared && <span style={small}>{TOOLS_NOT_COMPARED}</span>}
      {!watch.changedAt && !hasGap(watch) && <span style={small}>{watch.lastCheckedAt ? 'No change seen' : 'Not checked yet'}</span>}
    </span>
  );
}

/**
 * The lines for an agent's review or a review's page: the change with its
 * reasons, any gap with why, whether tools are compared, and the limits.
 * `lastChecked`: also when the calls were last checked.
 */
export function ChangeLines({ watch, lastChecked = false }: { watch: ChangeWatch | null | undefined; lastChecked?: boolean }) {
  if (!watch) return null;
  const gapWhy = gapReasonText(watch.notCheckedReason);
  return (
    <div data-change-lines style={{ display: 'grid', gap: 4 }}>
      {watch.changedAt && (
        <div>
          <div style={warn}>Changed since sign-off, {day(watch.changedAt)}</div>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18, ...small, display: 'grid', gap: 2 }}>
            {watch.reasons.map((r) => <li key={r.reason}>{changeReasonText(r.reason)}</li>)}
          </ul>
        </div>
      )}
      {watch.notCheckedSince && <div style={small}><span style={warn}>Not checked since {time(watch.notCheckedSince)}.</span>{gapWhy && ` ${gapWhy}`}</div>}
      {watch.notRecorded && <div style={small}>Calls weren’t recorded from {time(watch.notRecorded.from)} to {time(watch.notRecorded.to)}, so they weren’t compared.</div>}
      {!watch.toolsCompared && <div style={small}>{TOOLS_NOT_COMPARED} {TOOLS_NOT_COMPARED_WHY}</div>}
      {lastChecked && <div style={small}>{watch.lastCheckedAt ? `Last checked ${time(watch.lastCheckedAt)}.` : 'Not checked yet.'}</div>}
      <div style={small}>{CHANGE_LIMITS}</div>
    </div>
  );
}

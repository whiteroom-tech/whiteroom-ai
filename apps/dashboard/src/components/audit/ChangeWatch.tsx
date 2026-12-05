// Change detection since a sign-off (industry checks Phase 3). Shown only
// when the engine sends `changed`. A gap, or a check gone stale, never reads
// as "no change".

import { useSyncExternalStore } from 'react';
import type { ChangeWatch } from '@/lib/whiteroom/types';
import { CHANGE_LIMITS, changeReasonText, gapReasonText, reviewDay as day, reviewTime as time, TOOLS_NOT_COMPARED, TOOLS_NOT_COMPARED_WHY } from '@/lib/reviews';

/** A check older than this reads "Not checked since": the job runs every 15 minutes. */
export const STALE_CHECK_MS = 60 * 60_000;
export const STALE_CHECK_WHY = 'WhiteRoom hasn’t checked its calls in over an hour.';

const small = { fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const warn = { fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)', fontWeight: 600 } as const;

/**
 * Now, to the minute, for the stale rule, read again every minute so an open
 * page goes stale on time. The server render has none (null), so hydration
 * matches; until the clock is known nothing reads "No change seen".
 */
const everyMinute = (tick: () => void) => {
  const t = setInterval(tick, 60_000);
  return () => clearInterval(t);
};
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
function useNow(given?: number): number | null {
  const now = useSyncExternalStore(everyMinute, minuteNow, () => null);
  return given ?? now;
}

const hasGap = (w: ChangeWatch) => w.notCheckedSince !== null || w.notRecorded !== null;
const isStale = (w: ChangeWatch, now: number | null) => now !== null && w.lastCheckedAt !== null && now - Date.parse(w.lastCheckedAt) > STALE_CHECK_MS;
const reasonTexts = (w: ChangeWatch) => [...new Set(w.reasons.map((r) => changeReasonText(r.reason)))];
const noChange = (w: ChangeWatch) => (w.toolsCompared ? 'No change seen' : 'No model change seen');

/**
 * `stale`: the last check is over an hour old and nothing else says so;
 * `clear`: nothing is flagged, and the clock is known, so it can be said.
 */
function standing(w: ChangeWatch, now: number | null) {
  const stale = isStale(w, now) && !w.notCheckedSince;
  return { stale, clear: now !== null && !w.changedAt && !hasGap(w) && !stale };
}

/** The Industry checks table's cell. `now`: tests. */
export function ChangeCell({ watch, now: given }: { watch: ChangeWatch | null; now?: number }) {
  const now = useNow(given);
  if (!watch) return null;
  const { stale, clear } = standing(watch, now);
  return (
    <span data-change-cell style={{ display: 'grid', gap: 2, padding: '6px 0', whiteSpace: 'normal' }}>
      {watch.changedAt && <span style={warn}>Changed since sign-off, {day(watch.changedAt)}</span>}
      {watch.changedAt && reasonTexts(watch).map((t) => <span key={t} style={small}>{t}</span>)}
      {watch.notCheckedSince && <span style={warn}>Not checked since {time(watch.notCheckedSince)}</span>}
      {stale && <span style={warn}>Not checked since {time(watch.lastCheckedAt!)}</span>}
      {watch.notRecorded && <span style={small}>Calls weren’t recorded from {time(watch.notRecorded.from)} to {time(watch.notRecorded.to)}</span>}
      {!watch.toolsCompared && <span style={small}>{TOOLS_NOT_COMPARED}</span>}
      {clear && <span style={small}>{watch.lastCheckedAt ? noChange(watch) : 'Not checked yet'}</span>}
      {watch.lastCheckedAt && !stale && <span style={small}>Last checked {time(watch.lastCheckedAt)}</span>}
    </span>
  );
}

/**
 * An agent's review or a review's page: the change and its reasons, any gap
 * and why, and the limits. `lastChecked`: also when calls were last checked,
 * as "No change seen · last checked <time>" when nothing is flagged.
 */
export function ChangeLines({ watch, lastChecked = false, now: given }: { watch: ChangeWatch | null | undefined; lastChecked?: boolean; now?: number }) {
  const now = useNow(given);
  if (!watch) return null;
  const gapWhy = gapReasonText(watch.notCheckedReason);
  const { stale, clear } = standing(watch, now);
  return (
    <div data-change-lines style={{ display: 'grid', gap: 4 }}>
      {watch.changedAt && (
        <div>
          <div style={warn}>Changed since sign-off, {day(watch.changedAt)}</div>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18, ...small, display: 'grid', gap: 2 }}>
            {reasonTexts(watch).map((t) => <li key={t}>{t}</li>)}
          </ul>
        </div>
      )}
      {watch.notCheckedSince && <div style={small}><span style={warn}>Not checked since {time(watch.notCheckedSince)}.</span>{gapWhy && ` ${gapWhy}`}</div>}
      {stale && <div style={small}><span style={warn}>Not checked since {time(watch.lastCheckedAt!)}.</span> {STALE_CHECK_WHY}</div>}
      {watch.notRecorded && <div style={small}>Calls weren’t recorded from {time(watch.notRecorded.from)} to {time(watch.notRecorded.to)}, so they weren’t compared.</div>}
      {!watch.toolsCompared && <div style={small}>{TOOLS_NOT_COMPARED} {TOOLS_NOT_COMPARED_WHY}</div>}
      {lastChecked && (
        <div style={small}>
          {!watch.lastCheckedAt ? 'Not checked yet.' : clear ? `${noChange(watch)} · last checked ${time(watch.lastCheckedAt)}.` : stale ? null : `Last checked ${time(watch.lastCheckedAt)}.`}
        </div>
      )}
      <div style={small}>{CHANGE_LIMITS}</div>
    </div>
  );
}

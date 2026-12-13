// The org Overview's live pulses, the parts that are plain functions (org
// overview agent field spec §4.2): which buckets of a reply are new, the
// pulses they make, the calls in the last minute, and agents the page doesn't
// know yet. The hook in app/organization/overview/useOrgLive.ts polls and plays them.
import { keyOf } from '@/lib/org-overview';

/** The engine's reply, as /api/organization/activity passes it on (engine concepts/org-activity.ts). agentId null: calls that named no agent. */
export interface LiveBucket { fleetId: string; agentId: string | null; at: string; calls: number; blocked: number }
export interface LiveRecent { fleetId: string; agentId: string | null; last: string }
/** `truncated`: the engine left rows out past its cap, so counts are at least what they say. */
export interface LiveReply { asOf: string; buckets: LiveBucket[]; recent: LiveRecent[]; truncated: boolean }
export interface Pulse { key: string; blocked: boolean }

export const BUCKET_MS = 10_000;
/** Calls are written a moment after they end (a 500 ms flush, sometimes more): a bucket counts as full this long after it closes. */
export const SETTLE_MS = 3_000;
export const POLL_MS = 15_000;
/** Back off on errors: 15, then 30, then 60 s. */
export const BACKOFF_MS = [15_000, 30_000, 60_000] as const;
/** Activity's top band in live mode: a call in the last 5 minutes (the engine's `recent`). */
export const LIVE_NOW_MS = 5 * 60_000;
/** Only calls this recent ping: older ones (after a hidden tab or a back-off) aren't news. */
export const PLAY_WITHIN_MS = 2 * POLL_MS;
/** The most pulses one reply plays; the rest still count in the live line. */
export const MAX_PULSES = 600;

export interface Replay {
  /** Start of the newest bucket accounted for (ms): later replies play only newer full buckets, so none twice. */
  seen: number;
  pulses: Pulse[];
  /** Calls in the last six full buckets, counted back from the reply's time. */
  lastMinute: number;
}

/**
 * What a reply adds, for the fleets in view. A bucket is full once it closed
 * SETTLE_MS before `asOf`; later ones wait. On the first reply (`seen` null)
 * nothing plays, and even the bucket filling then is skipped: a pulse means a
 * call since the page opened.
 */
export function replay(buckets: readonly LiveBucket[], asOf: string, seen: number | null, inView: (fleetId: string) => boolean = () => true): Replay {
  const end = Date.parse(asOf);
  // The newest full bucket's start.
  const lastFull = Math.floor((end - SETTLE_MS) / BUCKET_MS) * BUCKET_MS - BUCKET_MS;
  const full = buckets.filter((b) => inView(b.fleetId) && Date.parse(b.at) <= lastFull);
  const lastMinute = full.filter((b) => Date.parse(b.at) > lastFull - 6 * BUCKET_MS).reduce((n, b) => n + b.calls, 0);
  if (seen === null) return { seen: Math.floor(end / BUCKET_MS) * BUCKET_MS, pulses: [], lastMinute };

  const pulses: Pulse[] = [];
  const from = Math.max(seen, end - PLAY_WITHIN_MS - BUCKET_MS);
  // Oldest first, so the field plays them in the order they happened.
  for (const b of full.filter((b) => Date.parse(b.at) > from).sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const k = keyOf(b.fleetId, b.agentId);
    for (let i = 0; i < b.calls && pulses.length < MAX_PULSES; i++) pulses.push({ key: k, blocked: i < b.blocked });
  }
  return { seen: Math.max(seen, lastFull), pulses, lastMinute };
}

/** Per agent key, its last call (ms), from the reply's `recent`. */
export function lastSeenOf(recent: readonly LiveRecent[]): Map<string, number> {
  return new Map(recent.map((r) => [keyOf(r.fleetId, r.agentId), Date.parse(r.last)]));
}

/** Agents in the feed, in the fleets in view, that the page doesn't list (first called after it loaded). */
export function newAgents(lastSeen: ReadonlyMap<string, number>, known: ReadonlySet<string>, inView: (fleetId: string) => boolean): number {
  let n = 0;
  for (const k of lastSeen.keys()) if (!known.has(k) && inView(k.slice(0, k.indexOf('\u0000')))) n++;
  return n;
}

export const nextDelay = (failures: number) => (failures === 0 ? POLL_MS : BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1]);

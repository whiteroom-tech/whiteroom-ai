// The org Overview's live pulses, the parts that are plain functions (org
// overview agent field spec §4.2): which buckets of a reply are new, the
// pulses they make, the calls in the last minute, and agents the page doesn't
// know yet. The hook in app/organization/overview/useOrgLive.ts polls and plays them.
import { keyOf } from '@/lib/org-overview';

/** A reply row from /api/organization/activity. */
export interface LiveBucket { fleetId: string; agentId: string | null; at: string; calls: number; blocked: number }
export interface Pulse { key: string; blocked: boolean }

export const BUCKET_MS = 10_000;
export const POLL_MS = 15_000;
/** Back off on errors: 15, then 30, then 60 s. */
export const BACKOFF_MS = [15_000, 30_000, 60_000] as const;
/** Activity's top band in live mode: a call in the last 5 minutes. */
export const LIVE_NOW_MS = 5 * 60_000;
/** The most pulses one reply plays; the rest still count in the live line. */
export const MAX_PULSES = 600;

export interface Replay {
  /** Start of the newest bucket played (ms): later replies play only newer full buckets, so none twice. */
  seen: number;
  pulses: Pulse[];
  /** The sum of the last six full buckets. */
  lastMinute: number;
  /** Per agent key: the end of its newest bucket with a call (ms). */
  lastSeen: Map<string, number>;
}

/**
 * What a reply adds. Buckets still filling (ending after `asOf`) wait for the
 * next reply. On the first reply (`seen` null) nothing is played: a pulse
 * means a call just now, not one from before the page opened.
 */
export function replay(buckets: readonly LiveBucket[], asOf: string, seen: number | null): Replay {
  const end = Date.parse(asOf);
  const full = buckets.filter((b) => Date.parse(b.at) + BUCKET_MS <= end);
  const newest = full.reduce((m, b) => Math.max(m, Date.parse(b.at)), seen ?? -Infinity);
  const lastSeen = new Map<string, number>();
  for (const b of buckets) {
    if (b.calls <= 0) continue;
    const k = keyOf(b.fleetId, b.agentId);
    lastSeen.set(k, Math.max(lastSeen.get(k) ?? 0, Math.min(Date.parse(b.at) + BUCKET_MS, end)));
  }
  const lastMinute = full.filter((b) => Date.parse(b.at) > newest - 6 * BUCKET_MS).reduce((n, b) => n + b.calls, 0);
  if (seen === null) return { seen: Number.isFinite(newest) ? newest : end - BUCKET_MS, pulses: [], lastMinute, lastSeen };

  const pulses: Pulse[] = [];
  // Oldest first, so the field plays them in the order they happened.
  for (const b of [...full].filter((b) => Date.parse(b.at) > seen).sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const k = keyOf(b.fleetId, b.agentId);
    for (let i = 0; i < b.calls && pulses.length < MAX_PULSES; i++) pulses.push({ key: k, blocked: i < b.blocked });
  }
  return { seen: newest, pulses, lastMinute, lastSeen };
}

/** Agents in the feed that the page doesn't list (first called after it loaded), leaving out fleets the snapshot capped. */
export function newAgents(lastSeen: ReadonlyMap<string, number>, known: ReadonlySet<string>, capped: ReadonlySet<string>): number {
  let n = 0;
  for (const k of lastSeen.keys()) if (!known.has(k) && !capped.has(k.slice(0, k.indexOf('\u0000')))) n++;
  return n;
}

export const nextDelay = (failures: number) => (failures === 0 ? POLL_MS : BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1]);

// The org Overview's live activity (org overview agent field spec §4.2): the
// engine's calls per agent in 10 s buckets over the last 70 s, and each
// agent's last call in the last 5 minutes.
//
// Server-only and NOT a 'use server' module: it takes fleet ids. Its caller,
// app/api/organization/activity, passes only the fleet ids
// getManagedOrgFleets returned for that request: an owner or admin, fleets
// active members own, the Overview page's rule; a department's manager, its
// people's. A cached or shared read may hold more; only those come back.
import 'server-only';

import { PROXY_URL } from '@/lib/whiteroom/client';
import type { LiveBucket, LiveRecent, LiveReply } from '@/lib/org-live';

type OrgActivity = LiveReply;

/** The engine refuses more than this in one request. */
const ENGINE_BATCH = 200;
/** One engine read per org this often, whoever asks (every owner and admin with the tab open). */
export const ACTIVITY_TTL_MS = 5_000;
const MAX_CACHED_ORGS = 1_000;
/** Per signed-in account a minute: one open tab polls 4 times a minute. */
export const ACTIVITY_READS_PER_MINUTE = 10;

/** `reply` null: the engine couldn't answer; that's kept as long, so an outage gets one read per org, not one per poll. */
const cache = new Map<string, { at: number; ids: Set<string>; reply: OrgActivity | null }>();
/** Reads in progress, per org: callers that miss together share one. */
const inFlight = new Map<string, { ids: Set<string>; read: Promise<OrgActivity | null> }>();

/**
 * The org's activity, from the per-org cache when fresh and it covers every
 * fleet asked about. Only the fleets asked about come back, whatever the
 * cached reply held. Null when the engine couldn't answer.
 */
export async function fetchOrgActivity(
  orgId: string,
  fleetIds: readonly string[],
  { timeoutMs = 5_000, now = Date.now() }: { timeoutMs?: number; now?: number } = {},
): Promise<OrgActivity | null> {
  const ids = [...new Set(fleetIds)];
  const asked = new Set(ids);
  const keep = (r: OrgActivity): OrgActivity => ({ asOf: r.asOf, truncated: r.truncated, buckets: r.buckets.filter((b) => asked.has(b.fleetId)), recent: r.recent.filter((b) => asked.has(b.fleetId)) });
  if (!ids.length) return { asOf: new Date(now).toISOString(), buckets: [], recent: [], truncated: false };

  const hit = cache.get(orgId);
  if (hit && now - hit.at < ACTIVITY_TTL_MS && ids.every((id) => hit.ids.has(id))) return hit.reply && keep(hit.reply);

  const pending = inFlight.get(orgId);
  if (pending && ids.every((id) => pending.ids.has(id))) {
    const r = await pending.read;
    return r && keep(r);
  }
  const read = readEngine(orgId, ids, asked, timeoutMs, now);
  inFlight.set(orgId, { ids: asked, read });
  try {
    const r = await read;
    return r && keep(r);
  } finally {
    if (inFlight.get(orgId)?.read === read) inFlight.delete(orgId);
  }
}

async function readEngine(orgId: string, ids: string[], asked: Set<string>, timeoutMs: number, now: number): Promise<OrgActivity | null> {
  const secret = process.env.WR_ENTITLEMENT_SYNC_SECRET;
  if (!secret) return null;
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += ENGINE_BATCH) batches.push(ids.slice(i, i + ENGINE_BATCH));
  const replies = await Promise.all(batches.map((b) => fetchBatch(b, secret, timeoutMs)));
  if (replies.some((r) => !r)) {
    remember(orgId, { at: now, ids: asked, reply: null });
    return null;
  }
  const reply: OrgActivity = {
    asOf: replies.map((r) => r!.asOf).sort()[0],
    buckets: replies.flatMap((r) => r!.buckets),
    recent: replies.flatMap((r) => r!.recent),
    truncated: replies.some((r) => r!.truncated),
  };
  remember(orgId, { at: now, ids: asked, reply });
  return reply;
}

/** Keeps a read's reply unless a read started later has already landed: a slow older read never replaces newer data. */
function remember(orgId: string, v: { at: number; ids: Set<string>; reply: OrgActivity | null }): void {
  const cur = cache.get(orgId);
  if (cur && cur.at > v.at) return;
  cache.delete(orgId);
  cache.set(orgId, v);
  while (cache.size > MAX_CACHED_ORGS) cache.delete(cache.keys().next().value!);
}

async function fetchBatch(fleetIds: string[], secret: string, timeoutMs: number): Promise<OrgActivity | null> {
  try {
    // No retry: the next poll is the retry.
    const res = await fetch(`${PROXY_URL}/internal/org-activity`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-wr-sync-secret': secret },
      body: JSON.stringify({ fleetIds }),
      cache: 'no-store',
    });
    if (!res.ok) {
      console.error(`[org-activity] HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as { asOf?: unknown; buckets?: unknown; recent?: unknown; truncated?: unknown };
    // Times must parse: one that doesn't would stall the client's replay without a word.
    const time = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
    if (!time(body.asOf) || !Array.isArray(body.buckets) || !Array.isArray(body.recent)) return null;
    const asked = new Set(fleetIds);
    // Only what was asked for, and only the fields the client uses: a reply can't widen either.
    const ours = (b: Record<string, unknown>): b is Record<string, unknown> & { fleetId: string; agentId: string | null } =>
      typeof b.fleetId === 'string' && asked.has(b.fleetId) && (b.agentId === null || typeof b.agentId === 'string');
    const buckets = (body.buckets as Array<Record<string, unknown>>).flatMap((b): LiveBucket[] =>
      ours(b) && time(b.at) && Number.isFinite(b.calls) && Number.isFinite(b.blocked)
        ? [{ fleetId: b.fleetId, agentId: b.agentId, at: b.at, calls: Number(b.calls), blocked: Number(b.blocked) }]
        : []);
    const recent = (body.recent as Array<Record<string, unknown>>).flatMap((b): LiveRecent[] =>
      ours(b) && time(b.last) ? [{ fleetId: b.fleetId, agentId: b.agentId, last: b.last }] : []);
    return { asOf: body.asOf, buckets, recent, truncated: body.truncated === true };
  } catch {
    console.error('[org-activity] request failed');
    return null;
  }
}

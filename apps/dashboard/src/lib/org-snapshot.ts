// The org console's read of what its fleets' agents do (org console spec §5.2).
//
// Server-only and NOT a 'use server' module: it takes arbitrary fleet ids, so
// as a server action it would let anyone read any fleet. Its caller, the
// Overview tab (next phase, P2b, in app/organization/page.tsx), must pass only
// the `org.fleets` ids getMyOrganization({ ownedOnly: true }) returned for this
// request, and only for an owner or admin (canManage): fleets active members own.
import 'server-only';

import { db } from '@/lib/db';
import { PROXY_URL } from '@/lib/whiteroom/client';
import { withEngineReadRetry } from '@/lib/whiteroom/engine-retry';
import type { OrgWindow } from '@/lib/org-window';

// The engine's own types for /internal/org-snapshot (engine concepts/org-snapshot.ts).

/**
 * A control's mode as it acts now. `alert`: its strongest rule is on Enforce
 * but only alerts (the notify response), so no call is stopped; the fleet's
 * Controls page tags it Alert only. An engine that predates it says enforce.
 */
export type GovMode = 'off' | 'watch' | 'alert' | 'enforce';
export type ServedTag = 'seen' | 'fleet_setting';
/** `tokens`: input + output tokens in the window (engines with org baseline rules; absent from older ones). */
export interface SnapshotModel { provider: string; model: string | null; maker: string; servedFrom: string; servedTag: ServedTag; calls: number; costMicros: number; tokens?: number }
/** agentId null: calls that named no agent ("Unnamed agent"). lastCallHour null: known but idle in the window. */
export interface SnapshotAgent { agentId: string | null; lastCallHour: string | null; models: SnapshotModel[] }
export interface SnapshotControl { ruleType: string; mode: GovMode; rules: number; blocked: number; flagged: number; changed: number }
/**
 * One org baseline rule as it stands in the fleet now, with what it did in the
 * window: `blocked` counts blocks, pauses and stops; `flagged` would-acts (Watch)
 * and alerts (engines with org rules; absent from older ones).
 */
export interface SnapshotOrgRule { orgRuleId: string; ruleId: string; mode: 'off' | 'watch' | 'enforce'; version: number; blocked: number; flagged: number }
export interface SnapshotPack { packId: string; regulations: Array<{ id: string; name: string }>; notApplying: Record<string, string[]> }
export type SnapshotFleet =
  | { fleetId: string; exists: false }
  | { fleetId: string; exists: true; agents: SnapshotAgent[]; truncated: boolean; controls: SnapshotControl[]; agentKey: GovMode; packs: SnapshotPack[]; orgRules?: SnapshotOrgRule[] };
/** A fleet the engine answered for. */
export type LiveFleet = Extract<SnapshotFleet, { exists: true }>;

export interface OrgSnapshot {
  fleets: Map<string, SnapshotFleet>;
  /** Fleets whose batch failed: shown as "Not available right now", never as quiet. */
  unavailable: string[];
  /** The oldest engine answer used, ISO; null when nothing arrived. */
  asOf: string | null;
}

/** The engine refuses more than this in one request. */
const ENGINE_BATCH = 200;
/** Per fleet and window. Only engine numbers are cached; who may see which fleet is read fresh every request. */
export const SNAPSHOT_TTL_MS = 60_000;
export const MAX_CACHED = 5_000;

const cache = new Map<string, { at: number; asOf: string; fleet: SnapshotFleet }>();
const key = (w: OrgWindow, fleetId: string) => `${w}:${fleetId}`;

/** Stores an answer, at most MAX_CACHED: a Map keeps insertion order, so the oldest go first. */
function remember(k: string, v: { at: number; asOf: string; fleet: SnapshotFleet }): void {
  cache.delete(k);
  cache.set(k, v);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
}

/**
 * The snapshot for these fleets, from the per-fleet cache where fresh, else
 * from the engine in batches of 200 at once. A batch that fails leaves its
 * fleets in `unavailable`; the rest still show.
 */
export async function fetchOrgSnapshot(
  fleetIds: readonly string[],
  windowDays: OrgWindow,
  { timeoutMs = 10_000, now = Date.now() }: { timeoutMs?: number; now?: number } = {},
): Promise<OrgSnapshot> {
  const ids = [...new Set(fleetIds)];
  const fleets = new Map<string, SnapshotFleet>();
  const unavailable: string[] = [];
  let asOf: string | null = null;
  const older = (t: string) => { if (!asOf || t < asOf) asOf = t; };

  const missing: string[] = [];
  for (const id of ids) {
    const hit = cache.get(key(windowDays, id));
    if (hit && now - hit.at < SNAPSHOT_TTL_MS) {
      fleets.set(id, hit.fleet);
      older(hit.asOf);
    } else missing.push(id);
  }

  const secret = process.env.WR_ENTITLEMENT_SYNC_SECRET;
  if (missing.length && !secret) return { fleets, unavailable: missing, asOf };

  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += ENGINE_BATCH) batches.push(missing.slice(i, i + ENGINE_BATCH));
  const replies = await Promise.all(batches.map((b) => fetchBatch(b, windowDays, secret!, timeoutMs)));

  batches.forEach((batch, i) => {
    const reply = replies[i];
    if (!reply) { unavailable.push(...batch); return; }
    older(reply.asOf);
    const asked = new Set(batch);
    for (const f of reply.fleets) {
      // Only what was asked for: a reply can't widen the set.
      if (!asked.has(f.fleetId)) continue;
      fleets.set(f.fleetId, f);
      remember(key(windowDays, f.fleetId), { at: now, asOf: reply.asOf, fleet: f });
    }
    for (const id of batch) if (!fleets.has(id)) unavailable.push(id);
  });
  return { fleets, unavailable, asOf };
}

async function fetchBatch(
  fleetIds: string[],
  windowDays: OrgWindow,
  secret: string,
  timeoutMs: number,
): Promise<{ asOf: string; fleets: SnapshotFleet[] } | null> {
  try {
    // A read: a brief engine gap is asked about again, all within the one timeout.
    const signal = AbortSignal.timeout(timeoutMs);
    const res = await withEngineReadRetry(() => fetch(`${PROXY_URL}/internal/org-snapshot`, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-wr-sync-secret': secret },
      body: JSON.stringify({ fleetIds, windowDays }),
      cache: 'no-store',
    }), { deadline: Date.now() + timeoutMs });
    if (!res.ok) {
      console.error(`[org-snapshot] HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as { asOf?: unknown; fleets?: unknown };
    if (typeof body.asOf !== 'string' || !Array.isArray(body.fleets)) return null;
    return { asOf: body.asOf, fleets: body.fleets as SnapshotFleet[] };
  } catch {
    console.error('[org-snapshot] request failed');
    return null;
  }
}

/**
 * The models each fleet's agents asked for lately (engine /internal/org-models,
 * the last 7 days: org-baseline-card-view ORG_MODELS_DAYS), for the org baseline's allowlist starting value. Same
 * secret, batching and stance as the snapshot: the caller passes only fleets
 * the viewer may see. Null when the engine couldn't be read; a fleet the
 * engine didn't answer for is left out.
 */
export async function fetchOrgModels(fleetIds: readonly string[], { timeoutMs = 10_000 }: { timeoutMs?: number } = {}): Promise<Map<string, string[]> | null> {
  const ids = [...new Set(fleetIds)];
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const secret = process.env.WR_ENTITLEMENT_SYNC_SECRET;
  if (!secret) return null;
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += ENGINE_BATCH) batches.push(ids.slice(i, i + ENGINE_BATCH));
  const replies = await Promise.all(batches.map(async (batch) => {
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      const res = await withEngineReadRetry(() => fetch(`${PROXY_URL}/internal/org-models`, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'x-wr-sync-secret': secret },
        body: JSON.stringify({ fleetIds: batch }),
        cache: 'no-store',
      }), { deadline: Date.now() + timeoutMs });
      if (!res.ok) {
        console.error(`[org-models] HTTP ${res.status}`);
        return null;
      }
      const body = (await res.json()) as { fleets?: unknown };
      return Array.isArray(body.fleets) ? { batch, fleets: body.fleets as unknown[] } : null;
    } catch {
      console.error('[org-models] request failed');
      return null;
    }
  }));
  if (replies.some((r) => !r)) return null;
  for (const reply of replies) {
    const asked = new Set(reply!.batch);
    for (const f of reply!.fleets) {
      const { fleetId, models } = (f ?? {}) as { fleetId?: unknown; models?: unknown };
      // Only what was asked for: a reply can't widen the set.
      if (typeof fleetId !== 'string' || !asked.has(fleetId) || !Array.isArray(models)) continue;
      out.set(fleetId, models.filter((m): m is string => typeof m === 'string' && m.length > 0));
    }
  }
  return out;
}

/** What the org sees of an agent's register entry: no tools, data types or evidence locations (spec §5.2). */
export interface OrgRegisterRow {
  fleetId: string;
  agentId: string;
  status: string | null;
  riskRating: string | null;
  decisionRole: string | null;
  lastTestedOn: string | null;
  evidenceCount: number;
}

/** The register entries of these fleets, minimal fields only, in one read. */
export async function readOrgRegister(fleetIds: readonly string[]): Promise<OrgRegisterRow[]> {
  if (fleetIds.length === 0) return [];
  const { rows } = await db().query(
    `SELECT fleet_id AS "fleetId", agent_id AS "agentId",
            entry->>'status' AS status, entry->>'riskRating' AS "riskRating", entry->>'decisionRole' AS "decisionRole",
            entry->'lastTested'->>'on' AS "lastTestedOn",
            CASE WHEN jsonb_typeof(entry->'evidence') = 'array' THEN jsonb_array_length(entry->'evidence') ELSE 0 END AS "evidenceCount"
     FROM agent_register WHERE fleet_id = ANY($1)`,
    [[...fleetIds]],
  );
  return rows as OrgRegisterRow[];
}

/** Where an agent runs and its platform, as its fleet's owner told us (agent_setup, migration 023). */
export interface OrgSetupRow {
  fleetId: string;
  agentId: string;
  runsOn: string | null;
  platform: string | null;
  note: string | null;
}

/** The agent setup answers of these fleets, in one read. */
export async function readOrgSetup(fleetIds: readonly string[]): Promise<OrgSetupRow[]> {
  if (fleetIds.length === 0) return [];
  const { rows } = await db().query(
    `SELECT fleet_id AS "fleetId", agent_id AS "agentId", runs_on AS "runsOn", platform, note FROM agent_setup WHERE fleet_id = ANY($1)`,
    [[...fleetIds]],
  );
  return rows as OrgSetupRow[];
}

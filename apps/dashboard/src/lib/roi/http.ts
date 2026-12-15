import 'server-only';
import { randomUUID } from 'node:crypto';
import { auth } from '@/auth';
import { takeAccountRequest } from '@/lib/ip-rate-limit';
import { checkSameOrigin } from '@/lib/origin-check';
import { readCapped } from '@/lib/read-capped';
import { roiActualsOn, roiPlannerOn } from './flag';
import { PLAN_BODY_MAX_BYTES } from './plan';
import { scenarioResults, summarize, toWire } from './results';
import type { StoredPlan } from './store';

// What every /api/roi route shares (MVP spec Rev 2.0 §9): the flag, the session, the
// same-origin check on writes, no-store, and errors as {code, field, requestId} that never
// echo the input. Nothing here touches billing, trials or fleets.

const NO_STORE = { 'Cache-Control': 'no-store' };

export type ErrorCode = 'not_found' | 'unauthenticated' | 'bad_origin' | 'invalid' | 'too_large' | 'stale_revision' | 'plan_limit'
  // Monthly actuals: the fleet can't be read by this person now; the plan has no fleet; the
  // engine couldn't give the month's cost; the month is older than the fleet's history; the
  // access check itself couldn't run.
  | 'fleet_access' | 'not_linked' | 'cost_unavailable' | 'out_of_history' | 'access_unavailable'
  // Too many engine-backed reads from this account this minute.
  | 'rate_limited';

export function fail(status: number, code: ErrorCode, field: string | null = null, extra: Record<string, unknown> = {}): Response {
  return Response.json({ code, field, requestId: randomUUID(), ...extra }, { status, headers: NO_STORE });
}

export function ok(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/**
 * The signed-in owner, or the response to send instead: 404 while the planner is off (as if
 * the route weren't there), 401 without a session, 403 for a cross-site write.
 */
export async function plannerUser(write: boolean): Promise<{ userId: string } | { error: Response }> {
  if (!roiPlannerOn()) return { error: fail(404, 'not_found') };
  const userId = (await auth().catch(() => null))?.user?.id;
  if (!userId) return { error: fail(401, 'unauthenticated') };
  if (write && (await checkSameOrigin())) return { error: fail(403, 'bad_origin') };
  return { userId };
}

/**
 * Engine-backed reads (a month's cost, a fleet's agents) per signed-in account a minute, as
 * Home's readiness reads are counted: a person picking months and fleets uses a handful.
 */
export const ROI_ENGINE_READS_PER_MINUTE = 30;

/** Counts one engine-backed read for this account; the 429 to send once it is over the limit. */
export function engineReadLimit(userId: string): Response | null {
  const taken = takeAccountRequest(`roi-engine:${userId}`, ROI_ENGINE_READS_PER_MINUTE);
  if (taken.ok) return null;
  return Response.json({ code: 'rate_limited', field: null, requestId: randomUUID() }, {
    status: 429, headers: { ...NO_STORE, 'Retry-After': String(taken.retryAfterSeconds) },
  });
}

/** plannerUser for the monthly actuals routes: 404 unless WR_ROI_ACTUALS is on as well. */
export async function actualsUser(write: boolean): Promise<{ userId: string } | { error: Response }> {
  if (!roiActualsOn()) return { error: fail(404, 'not_found') };
  return plannerUser(write);
}

/** The JSON body, capped; a parse failure is 422 with no field. */
export async function readJson(req: Request, maxBytes: number = PLAN_BODY_MAX_BYTES): Promise<{ body: unknown } | { error: Response }> {
  const raw = await readCapped(req, maxBytes);
  if (raw === 'too_large') return { error: fail(413, 'too_large') };
  if (raw === 'unreadable') return { error: fail(422, 'invalid') };
  try {
    return { body: JSON.parse(new TextDecoder().decode(raw)) };
  } catch {
    return { error: fail(422, 'invalid') };
  }
}

/** A plan as the API sends it: the stored inputs and results recomputed here. */
export function planJson(p: StoredPlan) {
  if (p.unreadable) {
    return { id: p.id, title: p.title, workflow: p.workflow, revision: p.revision, createdAt: p.createdAt, updatedAt: p.updatedAt, unreadable: true, scenarios: [], results: null, summary: null };
  }
  const doc = { scenarios: p.scenarios };
  return {
    id: p.id, title: p.title, workflow: p.workflow, revision: p.revision, createdAt: p.createdAt, updatedAt: p.updatedAt,
    scenarios: p.scenarios,
    results: toWire(scenarioResults(doc)),
    summary: summarize(doc),
  };
}

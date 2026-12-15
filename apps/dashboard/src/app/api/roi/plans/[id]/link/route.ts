// A business case's fleet link (Agent ROI MVP spec Rev 2.0 §6, §7, §9). Owner only: another
// person's plan id is 404. Linking needs the person's access to the fleet now (they own it, or
// manage it), and every agent must be one of that fleet's. The Expected scenario as saved is
// frozen as the forecast; linking again sets a new one. Behind WR_ROI_ACTUALS.
//
// GET: the fleets this person may link (no query), or one fleet's agents (?fleetId=), for the picker.
import { isEngineAgentId } from '@/lib/engine-agent-id';
import { MAX_LINKED_AGENTS } from '@/lib/roi/actuals';
import { linkPlan } from '@/lib/roi/actuals-store';
import { fleetAccess, linkableFleets } from '@/lib/roi/fleet-access';
import { actualsUser, engineReadLimit, fail, ok, readJson } from '@/lib/roi/http';
import { fleetAgentIds } from '@/lib/roi/month-cost';
import { getPlan } from '@/lib/roi/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const LINK_BODY_MAX_BYTES = 16 * 1024;
const isFleetId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 256;

export async function GET(req: Request, { params }: Ctx) {
  const who = await actualsUser(false);
  if ('error' in who) return who.error;
  if (!(await getPlan(who.userId, (await params).id))) return fail(404, 'not_found');
  const fleetId = new URL(req.url).searchParams.get('fleetId');
  if (fleetId === null) return ok({ fleets: await linkableFleets(who.userId).catch(() => []) });
  if (!isFleetId(fleetId)) return fail(422, 'invalid', 'fleetId');
  const access = await fleetAccess(who.userId, fleetId);
  if (access.kind === 'denied') return fail(403, 'fleet_access', 'fleetId');
  if (access.kind === 'unavailable') return fail(503, 'access_unavailable');
  const limited = engineReadLimit(who.userId);
  if (limited) return limited;
  const agents = await fleetAgentIds(fleetId, access.token);
  if (!agents) return fail(503, 'access_unavailable');
  // Only ids the engine's API takes can be read back each month.
  return ok({ agents: agents.filter(isEngineAgentId).sort() });
}

export async function POST(req: Request, { params }: Ctx) {
  const who = await actualsUser(true);
  if ('error' in who) return who.error;
  const read = await readJson(req, LINK_BODY_MAX_BYTES);
  if ('error' in read) return read.error;
  const body = read.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(422, 'invalid');
  const extra = Object.keys(body).find((k) => k !== 'fleetId' && k !== 'agentIds');
  if (extra !== undefined) return fail(422, 'invalid', extra);
  const { fleetId, agentIds } = body as Record<string, unknown>;
  if (!isFleetId(fleetId)) return fail(422, 'invalid', 'fleetId');
  if (!Array.isArray(agentIds) || agentIds.length < 1 || agentIds.length > MAX_LINKED_AGENTS) return fail(422, 'invalid', 'agentIds');
  for (let i = 0; i < agentIds.length; i++) {
    if (!isEngineAgentId(agentIds[i]) || agentIds.indexOf(agentIds[i]) !== i) return fail(422, 'invalid', `agentIds[${i}]`);
  }

  const plan = await getPlan(who.userId, (await params).id);
  if (!plan) return fail(404, 'not_found');
  const access = await fleetAccess(who.userId, fleetId);
  if (access.kind === 'denied') return fail(403, 'fleet_access', 'fleetId');
  if (access.kind === 'unavailable') return fail(503, 'access_unavailable');
  const limited = engineReadLimit(who.userId);
  if (limited) return limited;
  const known = await fleetAgentIds(fleetId, access.token);
  if (!known) return fail(503, 'access_unavailable');
  const bad = (agentIds as string[]).findIndex((a) => !known.includes(a));
  if (bad >= 0) return fail(422, 'invalid', `agentIds[${bad}]`);

  // The forecast is the Expected scenario as stored, never anything the request sent.
  const link = await linkPlan(who.userId, plan.id, fleetId, agentIds as string[], plan.scenarios[0]);
  if (!link) return fail(404, 'not_found');
  return ok({ fleetId: link.fleetId, agentIds: link.agentIds, linkedAt: link.linkedAt });
}

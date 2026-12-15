import 'server-only';
import { isCompletedMonth } from './actuals';
import { getLink, type PlanLink } from './actuals-store';
import { fleetAccess } from './fleet-access';
import { fail } from './http';
import { readMonthCost, type MonthCost } from './month-cost';

// What the two month routes share (Agent ROI MVP spec Rev 2.0 §6, §7, §9): the month must have
// ended, the plan must be the person's and linked, their access to its fleet is checked again
// now, and the agent cost is read on the server. Every refusal has a code and a safe field.

type Gate = { link: PlanLink & { forecast: NonNullable<PlanLink['forecast']> }; token: string } | { error: Response };

export async function linkedMonthGate(userId: string, planId: string, month: string): Promise<Gate> {
  if (!isCompletedMonth(month)) return { error: fail(422, 'invalid', 'month') };
  const link = await getLink(userId, planId);
  if (link === undefined) return { error: fail(404, 'not_found') };
  if (link === null || !link.forecast) return { error: fail(409, 'not_linked') };
  const access = await fleetAccess(userId, link.fleetId);
  // Access lost: months already recorded stay readable on the page; no new cost is read or saved.
  if (access.kind === 'denied') return { error: fail(403, 'fleet_access') };
  if (access.kind === 'unavailable') return { error: fail(503, 'access_unavailable') };
  return { link: { ...link, forecast: link.forecast }, token: access.token };
}

/** The month's agent cost, or the refusal to send. */
export async function monthCostOrFail(link: PlanLink, token: string, month: string): Promise<{ cost: Extract<MonthCost, { kind: 'ok' }> } | { error: Response }> {
  const cost = await readMonthCost(link.fleetId, token, link.agentIds, month);
  if (cost.kind === 'unavailable') return { error: fail(503, 'cost_unavailable') };
  if (cost.kind === 'out_of_history') return { error: fail(422, 'out_of_history', 'month') };
  return { cost };
}

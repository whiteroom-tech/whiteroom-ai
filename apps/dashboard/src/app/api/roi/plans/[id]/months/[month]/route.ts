// Records one ended month of a linked business case (Agent ROI MVP spec Rev 2.0 §6, §9). The
// entered numbers are checked strictly (unknown fields refused); the agent cost is read from
// WhiteRoom here and copied into the month, never taken from the request. Owner only; with the
// fleet's access lost, recording is refused (403 fleet_access) while recorded months stay
// readable. Behind WR_ROI_ACTUALS.
import { checkMonthEntry, MONTH_BODY_MAX_BYTES, monthToWire } from '@/lib/roi/actuals';
import { saveMonth } from '@/lib/roi/actuals-store';
import { actualsUser, engineReadLimit, fail, ok, readJson } from '@/lib/roi/http';
import { linkedMonthGate, monthCostOrFail } from '@/lib/roi/month-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; month: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const who = await actualsUser(true);
  if ('error' in who) return who.error;
  const { id, month } = await params;
  const read = await readJson(req, MONTH_BODY_MAX_BYTES);
  if ('error' in read) return read.error;
  const entry = checkMonthEntry(read.body);
  if (!entry.ok) return fail(422, 'invalid', entry.field || null);
  const gate = await linkedMonthGate(who.userId, id, month);
  if ('error' in gate) return gate.error;
  const limited = engineReadLimit(who.userId);
  if (limited) return limited;
  const cost = await monthCostOrFail(gate.link, gate.token, month);
  if ('error' in cost) return cost.error;
  const saved = await saveMonth(who.userId, id, gate.link, month, entry.value, cost.cost, who.userId);
  // The plan was linked again (another fleet or agents) or deleted while this was read.
  if (!saved) return fail(409, 'not_linked');
  return ok(monthToWire(saved));
}

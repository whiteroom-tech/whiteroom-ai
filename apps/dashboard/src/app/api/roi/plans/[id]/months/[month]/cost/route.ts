// A linked business case's agent model cost for one ended month, read from WhiteRoom now
// (Agent ROI MVP spec Rev 2.0 §6, §9), with what it leaves out. Shown on the record form
// before saving; the save reads it again and never takes the browser's figure. Owner only,
// with the person's fleet access checked again. Behind WR_ROI_ACTUALS.
import { defaultOtherCents } from '@/lib/roi/actuals';
import { actualsUser, ok } from '@/lib/roi/http';
import { linkedMonthGate, monthCostOrFail } from '@/lib/roi/month-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; month: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const who = await actualsUser(false);
  if ('error' in who) return who.error;
  const { id, month } = await params;
  const gate = await linkedMonthGate(who.userId, id, month);
  if ('error' in gate) return gate.error;
  const read = await monthCostOrFail(gate.link, gate.token, month);
  if ('error' in read) return read.error;
  return ok({
    month,
    agentCostMicros: read.cost.costMicros.toString(),
    costPartial: read.cost.partial,
    defaultOtherCents: defaultOtherCents(gate.link.forecast, read.cost.costMicros),
  });
}

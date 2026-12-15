// Business cases, list and create (Agent ROI MVP spec Rev 2.0 §9). Owner from the session only.
import { checkPlanDoc } from '@/lib/roi/plan';
import { decodeCursor, createPlan, listPlans, LIST_MAX } from '@/lib/roi/store';
import { fail, ok, planJson, plannerUser, readJson } from '@/lib/roi/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const who = await plannerUser(false);
  if ('error' in who) return who.error;
  const params = new URL(req.url).searchParams;
  const rawLimit = params.get('limit');
  const limit = rawLimit === null ? undefined : Number(rawLimit);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > LIST_MAX)) return fail(422, 'invalid', 'limit');
  const rawCursor = params.get('cursor');
  const cursor = rawCursor === null ? null : decodeCursor(rawCursor);
  if (rawCursor !== null && !cursor) return fail(422, 'invalid', 'cursor');
  const { plans, next } = await listPlans(who.userId, { limit, cursor });
  return ok({ plans: plans.map(planJson), next });
}

export async function POST(req: Request) {
  const who = await plannerUser(true);
  if ('error' in who) return who.error;
  const read = await readJson(req);
  if ('error' in read) return read.error;
  const doc = checkPlanDoc(read.body);
  if (!doc.ok) return fail(422, 'invalid', doc.field);
  const made = await createPlan(who.userId, doc.value);
  if (made.kind === 'limit') return fail(409, 'plan_limit');
  return ok(planJson(made.plan), 201);
}

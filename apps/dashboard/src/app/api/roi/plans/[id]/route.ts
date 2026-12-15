// One business case: read, save over a revision, delete (Agent ROI MVP spec Rev 2.0 §9).
// Owner only: any other id, or another person's, is 404.
import { checkPlanDoc } from '@/lib/roi/plan';
import { deletePlan, getPlan, savePlan } from '@/lib/roi/store';
import { fail, ok, planJson, plannerUser, readJson } from '@/lib/roi/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const who = await plannerUser(false);
  if ('error' in who) return who.error;
  const plan = await getPlan(who.userId, (await params).id);
  return plan ? ok(planJson(plan)) : fail(404, 'not_found');
}

export async function PUT(req: Request, { params }: Ctx) {
  const who = await plannerUser(true);
  if ('error' in who) return who.error;
  const read = await readJson(req);
  if ('error' in read) return read.error;
  const body = read.body as Record<string, unknown> | null;
  const revision = body && typeof body === 'object' ? body.revision : undefined;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > 2_147_483_647) return fail(422, 'invalid', 'revision');
  const doc = checkPlanDoc(body, ['revision']);
  if (!doc.ok) return fail(422, 'invalid', doc.field);
  const saved = await savePlan(who.userId, (await params).id, revision, doc.value);
  if (saved.kind === 'missing') return fail(404, 'not_found');
  if (saved.kind === 'stale') return fail(409, 'stale_revision', 'revision', { revision: saved.revision });
  return ok(planJson(saved.plan));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const who = await plannerUser(true);
  if ('error' in who) return who.error;
  return (await deletePlan(who.userId, (await params).id)) ? new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }) : fail(404, 'not_found');
}

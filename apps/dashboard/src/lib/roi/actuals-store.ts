import 'server-only';
import { db } from '@/lib/db';
import { checkCostPartial, monthDate, type CostPartial, type MonthEntry, type MonthRecord } from './actuals';
import { checkScenario, type Scenario } from './plan';
import { isPlanId } from './store';

// A business case's fleet link and recorded months (migration 029, Agent ROI MVP spec Rev 2.0
// §6, §8). Owner-scoped like store.ts: every statement names the owner from the session, so
// another person's plan id finds nothing. Parameterized queries only; nothing logged about a
// plan or its numbers.

export interface PlanLink {
  fleetId: string;
  agentIds: string[];
  /** The Expected scenario as frozen at link time; null if the stored copy no longer passes the checks. */
  forecast: Scenario | null;
  linkedAt: string;
}

interface LinkRow { fleet_id: string | null; agent_ids: string[] | null; forecast: unknown; linked_at: Date | null }

function toLink(r: LinkRow): PlanLink | null {
  if (!r.fleet_id || !r.agent_ids || !r.linked_at) return null;
  const f = checkScenario(r.forecast, 'forecast');
  return { fleetId: r.fleet_id, agentIds: r.agent_ids, forecast: f.ok ? f.value : null, linkedAt: new Date(r.linked_at).toISOString() };
}

/** The plan's link: undefined when the owner has no such plan, null when it isn't linked. */
export async function getLink(ownerId: string, planId: string): Promise<PlanLink | null | undefined> {
  if (!isPlanId(planId)) return undefined;
  const { rows } = await db().query<LinkRow>(
    `SELECT fleet_id, agent_ids, forecast, linked_at FROM roi_plans WHERE id = $1 AND owner_user_id = $2`,
    [planId, ownerId],
  );
  return rows[0] ? toLink(rows[0]) : undefined;
}

/** Links (or links again: a new forecast) the owner's plan. False when there is no such plan. */
export async function linkPlan(ownerId: string, planId: string, fleetId: string, agentIds: string[], forecast: Scenario): Promise<PlanLink | null> {
  if (!isPlanId(planId)) return null;
  const { rows } = await db().query<LinkRow>(
    `UPDATE roi_plans SET fleet_id = $3, agent_ids = $4::text[], forecast = $5::jsonb, linked_at = now()
      WHERE id = $1 AND owner_user_id = $2
      RETURNING fleet_id, agent_ids, forecast, linked_at`,
    [planId, ownerId, fleetId, agentIds, JSON.stringify(forecast)],
  );
  return rows[0] ? toLink(rows[0]) : null;
}

interface MonthRow {
  month: string; agent_cost_micros: string; cost_partial: unknown; cases: number; accepted: number | null;
  human_seconds: string; other_cost_cents: string; spend_reduction_cents: string | null;
}

const MONTH_COLUMNS = `to_char(m.month, 'YYYY-MM') AS month, m.agent_cost_micros, m.cost_partial, m.cases, m.accepted,
  m.human_seconds, m.other_cost_cents, m.spend_reduction_cents`;

function toMonth(r: MonthRow): MonthRecord {
  return {
    month: r.month,
    agentCostMicros: BigInt(r.agent_cost_micros),
    costPartial: checkCostPartial(r.cost_partial),
    cases: Number(r.cases),
    accepted: r.accepted === null ? null : Number(r.accepted),
    humanSeconds: Number(r.human_seconds),
    otherCostCents: Number(r.other_cost_cents),
    spendReductionCents: r.spend_reduction_cents === null ? null : Number(r.spend_reduction_cents),
  };
}

/** The owner's recorded months for a plan, newest first. Readable whatever the fleet access now. */
export async function listMonths(ownerId: string, planId: string): Promise<MonthRecord[]> {
  if (!isPlanId(planId)) return [];
  const { rows } = await db().query<MonthRow>(
    `SELECT ${MONTH_COLUMNS} FROM roi_months m JOIN roi_plans p ON p.id = m.plan_id
      WHERE m.plan_id = $1 AND p.owner_user_id = $2 ORDER BY m.month DESC`,
    [planId, ownerId],
  );
  return rows.map(toMonth);
}

/**
 * Saves a month (a second save of the same month replaces it), with the agent cost the server
 * just read. Only while the plan is still linked as it was when that cost was read: the same
 * fleet and agents. Null when that isn't so (linked again in between, or deleted).
 */
export async function saveMonth(
  ownerId: string, planId: string, readFor: { fleetId: string; agentIds: string[] }, month: string, entry: MonthEntry,
  cost: { costMicros: bigint; partial: CostPartial | null }, recordedBy: string,
): Promise<MonthRecord | null> {
  if (!isPlanId(planId)) return null;
  const { rows } = await db().query<MonthRow>(
    `WITH saved AS (
       INSERT INTO roi_months AS m (plan_id, month, agent_cost_micros, cost_partial, cases, accepted, human_seconds, other_cost_cents, spend_reduction_cents, recorded_by)
       SELECT p.id, $4::date, $5::bigint, $6::jsonb, $7, $8, $9::bigint, $10::bigint, $11::bigint, $12
         FROM roi_plans p WHERE p.id = $1 AND p.owner_user_id = $2 AND p.fleet_id = $3 AND p.agent_ids = $13::text[]
       ON CONFLICT (plan_id, month) DO UPDATE SET
         agent_cost_micros = EXCLUDED.agent_cost_micros, cost_partial = EXCLUDED.cost_partial, cases = EXCLUDED.cases,
         accepted = EXCLUDED.accepted, human_seconds = EXCLUDED.human_seconds, other_cost_cents = EXCLUDED.other_cost_cents,
         spend_reduction_cents = EXCLUDED.spend_reduction_cents, recorded_by = EXCLUDED.recorded_by, updated_at = now()
       RETURNING m.*
     )
     SELECT ${MONTH_COLUMNS} FROM saved m`,
    [planId, ownerId, readFor.fleetId, monthDate(month), cost.costMicros.toString(), cost.partial ? JSON.stringify(cost.partial) : null,
      entry.cases, entry.accepted, String(entry.humanSeconds), String(entry.otherCostCents),
      entry.spendReductionCents === null ? null : String(entry.spendReductionCents), recordedBy, readFor.agentIds],
  );
  return rows[0] ? toMonth(rows[0]) : null;
}

export interface LinkedPlan { id: string; title: string; link: PlanLink; month: MonthRecord | null }

/** The owner's linked plans, newest first, each with `month` if recorded: the Performance row's read. */
export async function linkedPlans(ownerId: string, month: string): Promise<LinkedPlan[]> {
  const { rows } = await db().query<LinkRow & { id: string; title: string } & Partial<MonthRow> & { has_month: boolean }>(
    `SELECT p.id, p.title, p.fleet_id, p.agent_ids, p.forecast, p.linked_at, m.plan_id IS NOT NULL AS has_month,
            ${MONTH_COLUMNS}
       FROM roi_plans p LEFT JOIN roi_months m ON m.plan_id = p.id AND m.month = $2::date
      WHERE p.owner_user_id = $1 AND p.fleet_id IS NOT NULL
      ORDER BY p.updated_at DESC, p.id DESC`,
    [ownerId, monthDate(month)],
  );
  return rows.flatMap((r) => {
    const link = toLink(r);
    if (!link) return [];
    return [{ id: r.id, title: r.title, link, month: r.has_month ? toMonth(r as unknown as MonthRow) : null }];
  });
}

import 'server-only';

// Org baseline rules (spec Rev 2, §5.2): the stored rule model and its plain
// reads, shared by the saves (org-baseline.ts) and the sync
// (org-baseline-sync.ts). Imports nothing from either, so both can use it.

import { db } from '@/lib/db';
import { isCovered, type OrgRuleType } from '@/lib/org-baseline-params';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export type OrgRuleMode = 'off' | 'watch' | 'enforce';
export type OrgRuleResponse = 'notify' | 'block' | 'pause' | 'stop';

/** One org rule as stored (org_rules, migration 025); a department's rule (department_rules, 026) has the same shape. */
export interface OrgRule {
  id: string;
  ruleType: OrgRuleType;
  params: Record<string, unknown>;
  mode: OrgRuleMode;
  response: OrgRuleResponse | null;
  alsoNotify: boolean;
  version: number;
  changedBy: string | null;
  changedAt: string;
}

/** One rule's result, as kept in org_rule_status.rules. `version`: the org rule's; `engineVersion`: the fleet rule's, as the engine said. */
export interface RuleResult { orgRuleId: string; ruleType: string; version: number; ruleId?: string; engineVersion?: number; error?: string }

export const ORG_RULE_COLUMNS = `r.id, r.rule_type, r.params, r.mode, r.response, r.also_notify, r.version, r.changed_by, r.changed_at`;

export function orgRuleOf(r: Record<string, unknown>): OrgRule {
  return {
    id: String(r.id),
    ruleType: r.rule_type as OrgRuleType,
    params: (r.params && typeof r.params === 'object' ? r.params : {}) as Record<string, unknown>,
    mode: r.mode as OrgRuleMode,
    response: (r.response ?? null) as OrgRuleResponse | null,
    alsoNotify: r.also_notify === true,
    version: Number(r.version),
    changedBy: (r.changed_by as string | null) ?? null,
    changedAt: new Date(r.changed_at as string).toISOString(),
  };
}

/** Bumps the org's baseline_gen from the global sequence. Call inside the transaction that made the change. */
export async function bumpOrgGen(q: Queryable, orgId: string): Promise<void> {
  await q.query(`UPDATE organizations SET baseline_gen = nextval('org_baseline_gen') WHERE id = $1`, [orgId]);
}

export async function readOrgRules(orgId: string, q: Queryable = db()): Promise<OrgRule[]> {
  const { rows } = await q.query(`SELECT ${ORG_RULE_COLUMNS} FROM org_rules r WHERE r.org_id = $1 ORDER BY r.rule_type`, [orgId]);
  return rows.map(orgRuleOf);
}

/**
 * The rules of the department this member is in (department_rules, migration
 * 026), each with whether its saver still has an account. Read whatever
 * WR_ORG_DEPARTMENTS says (department managers MVP §5.5): a sync that left
 * them out would take them off the fleet.
 */
export async function memberDepartmentRules(orgId: string, userId: string, q: Queryable = db()): Promise<Array<OrgRule & { actorExists: boolean }>> {
  const { rows } = await q.query(
    `SELECT ${ORG_RULE_COLUMNS}, (u.id IS NOT NULL) AS actor_exists
       FROM org_department_members m
       JOIN department_rules r ON r.org_id = m.org_id AND r.department_id = m.department_id
       LEFT JOIN users u ON u.id = r.changed_by
      WHERE m.org_id = $1 AND m.user_id = $2 ORDER BY r.rule_type`,
    [orgId, userId],
  );
  return rows.map((r) => ({ ...orgRuleOf(r), actorExists: r.actor_exists === true }));
}

/** Every department's rules in the org, by department id: one read, never one per fleet. */
export async function readDepartmentRules(orgId: string, q: Queryable = db()): Promise<Map<string, OrgRule[]>> {
  const { rows } = await q.query(`SELECT r.department_id, ${ORG_RULE_COLUMNS} FROM department_rules r WHERE r.org_id = $1 ORDER BY r.rule_type`, [orgId]);
  const out = new Map<string, OrgRule[]>();
  for (const r of rows) out.set(r.department_id as string, [...(out.get(r.department_id as string) ?? []), orgRuleOf(r)]);
  return out;
}

export async function readOrgExclusions(orgId: string, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query(`SELECT fleet_id FROM org_fleet_exclusions WHERE org_id = $1 ORDER BY fleet_id`, [orgId]);
  return rows.map((r) => r.fleet_id as string);
}

/**
 * Of these fleets, all owned by active members of the org, the ones its
 * baseline covers (isCovered). Reads nothing when every one is a Sandbox fleet.
 */
export async function coveredAmong(orgId: string, fleetIds: readonly string[], q: Queryable = db()): Promise<string[]> {
  const ids = [...new Set(fleetIds)].filter((f) => isCovered(f, true, false));
  if (!ids.length) return [];
  const { rows } = await q.query(`SELECT fleet_id FROM org_fleet_exclusions WHERE org_id = $1 AND fleet_id = ANY($2::text[])`, [orgId, ids]);
  const out = new Set(rows.map((r) => String(r.fleet_id)));
  return ids.filter((f) => isCovered(f, true, out.has(f)));
}

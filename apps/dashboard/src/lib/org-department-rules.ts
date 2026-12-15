import 'server-only';

// A department's rules (department managers MVP spec Rev 1.1, §3.2, §5.4):
// the org baseline's five kinds, one of each per department, sitting beside
// the org's rules on the department's fleets. Stricter only. Server-only and
// NOT a 'use server' module: these take a department as an argument. Writes go
// through organizations.ts's mutateDepartment(), which locks the org and its
// member rows and re-reads, under that lock, that the caller is an org owner
// or admin or this department's manager. The callable surface is
// lib/org-baseline-actions.ts.

import { db } from '@/lib/db';
import { deptRuleProblem } from '@/lib/org-baseline-card-view';
import { orgRuleInput, snapshot, SOMEONE_CHANGED } from '@/lib/org-baseline';
import { ORG_RULE_TYPES } from '@/lib/org-baseline-params';
import { bumpOrgGen, coveredAmong, ORG_RULE_COLUMNS, orgRuleOf, readOrgRules, type OrgRule } from '@/lib/org-rules-model';
import { logOrgAction, mutateDepartment, orgFleets, OrgError, type MutationContext } from '@/lib/organizations';

/**
 * Saves rules for one department: each only if its version is still the one
 * the caller saw, all or none. Off takes the department's rule away (`remove`);
 * Watch and Enforce must be stricter than the org's rule when that is on
 * (deptRuleProblem). Sets a new baseline_gen and writes the org's audit log
 * (who, their role then, the department and its name then, each rule's id,
 * before and after) in the same transaction. The caller syncs its fleets after.
 */
export async function saveDepartmentRules(ctx: MutationContext, rawDepartmentId: unknown, raw: unknown): Promise<{ departmentId: string; rules: OrgRule[] }> {
  if (typeof rawDepartmentId !== 'string' || !rawDepartmentId || rawDepartmentId.length > 64) throw new OrgError('Choose a department.');
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > ORG_RULE_TYPES.length) throw new OrgError('Choose the rules to save.');
  const inputs = raw.map(orgRuleInput);
  if (new Set(inputs.map((i) => i.ruleType)).size !== inputs.length) throw new OrgError('Each rule once.');
  if (inputs.some((i) => !i.remove && i.mode === 'off')) throw new OrgError('Choose Watch or Enforce.');

  return mutateDepartment(ctx, rawDepartmentId, async (q, department, role) => {
    const org = new Map((await readOrgRules(ctx.orgId, q)).map((r) => [r.ruleType, r]));
    const { rows } = await q.query(`SELECT ${ORG_RULE_COLUMNS} FROM department_rules r WHERE r.org_id = $1 AND r.department_id = $2 FOR UPDATE`, [ctx.orgId, department.id]);
    const existing = new Map(rows.map(orgRuleOf).map((r) => [r.ruleType, r]));
    const changes: Array<{ ruleType: string; ruleId: string; before: unknown; after: unknown }> = [];

    for (const input of inputs) {
      const was = existing.get(input.ruleType);
      if ((was?.version ?? null) !== input.version) throw new OrgError(SOMEONE_CHANGED);
      if (input.remove) {
        await q.query(`DELETE FROM department_rules WHERE department_id = $1 AND rule_type = $2`, [department.id, input.ruleType]);
        changes.push({ ruleType: input.ruleType, ruleId: was!.id, before: snapshot(was!), after: null });
        continue;
      }
      const problem = deptRuleProblem(input.ruleType, org.get(input.ruleType) ?? null, input.params);
      if (problem) throw new OrgError(problem);
      const values = [ctx.orgId, department.id, input.ruleType, JSON.stringify(input.params), input.mode, input.response, input.alsoNotify, ctx.actor.id];
      const { rows: [saved] } = was
        ? await q.query(
          `UPDATE department_rules SET params = $4, mode = $5, response = $6, also_notify = $7, changed_by = $8, changed_at = now(), version = version + 1
            WHERE org_id = $1 AND department_id = $2 AND rule_type = $3 RETURNING id`,
          values,
        )
        : await q.query(
          `INSERT INTO department_rules (org_id, department_id, rule_type, params, mode, response, also_notify, changed_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          values,
        );
      changes.push({ ruleType: input.ruleType, ruleId: saved.id as string, before: was ? snapshot(was) : null, after: snapshot(input) });
    }

    await bumpOrgGen(q, ctx.orgId);
    await logOrgAction(q, ctx, 'department_rules.save', null, { departmentId: department.id, department: department.name, role, changes });
    const { rows: now } = await q.query(`SELECT ${ORG_RULE_COLUMNS} FROM department_rules r WHERE r.department_id = $1 ORDER BY r.rule_type`, [department.id]);
    return { departmentId: department.id, rules: now.map(orgRuleOf) };
  });
}

/** The fleets a department's rules go on: those its active people own, covered by the org's baseline (not left out, not Sandbox). */
export async function departmentFleetIds(orgId: string, departmentId: string): Promise<string[]> {
  const { rows } = await db().query(`SELECT user_id FROM org_department_members WHERE org_id = $1 AND department_id = $2`, [orgId, departmentId]);
  const people = new Set(rows.map((r) => r.user_id as string));
  return coveredAmong(orgId, (await orgFleets(orgId, true)).filter((f) => people.has(f.user_id)).map((f) => f.fleet_id));
}

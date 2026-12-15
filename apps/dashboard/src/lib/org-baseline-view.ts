'use server';

// The fleet's Controls page, about its org rules (org baseline spec §3.3):
// whether the feature is on, which organization sets them ("Set by <org>"),
// and who to name on the history lines of the org's changes. Labels are
// worked out here, so no org member's account id goes to the browser beyond
// the ones the fleet's own history already names. Only for an account
// holding the fleet (owner or linked). Kept in its own 'use server' file: the
// Controls page imports it. With WR_ORG_DEPARTMENTS on (department managers
// MVP §3.3), also which rules the owner's department sets, who manages it,
// and whether a change of its is still being applied.

import { auth } from '@/auth';
import { fleetOwners } from '@/lib/control-auth';
import { holdsFleet } from '@/lib/control-actions';
import { db } from '@/lib/db';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { ORG_SYNC_ACTION, validFleetId } from '@/lib/org-baseline-params';
import { PENDING_MS } from '@/lib/org-baseline-card-view';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { getActiveMembership } from '@/lib/org-membership';

/**
 * Who set an org-managed rule: the org, or a department. `manager`: the
 * department's managers, the viewer left out (null when no one else does);
 * `you`: the viewer manages it.
 */
export interface RuleSource { kind: 'org' | 'department'; name: string; manager: string | null; you?: true }

export interface OrgBaselineView {
  /** WR_ORG_BASELINE. */
  on: boolean;
  /** The organization the fleet's owner is in now; null when none, or it couldn't be read. */
  orgName: string | null;
  /**
   * For each account the page asked about that made an org sync on this
   * fleet, how its history lines name it: "Priya Shah (org admin)" (an owner
   * or admin of the org now), "Priya Shah" (no longer one), "An org admin"
   * (no name), or "Your organization" (the fleet's own owner: the Controls
   * page putting the org's rules right, or taking them off on leaving).
   * With departments on, "Dana Lee (Claims manager)" for a department's manager.
   */
  labels: Record<string, string>;
  /** Departments on: who set each org-managed rule, by its orgRuleId. Empty otherwise: every such rule is the org's. */
  sources?: Record<string, RuleSource>;
  /** Departments on: the owner's department, while a change of its is still being applied to this fleet. */
  updating?: string | null;
}

const OFF: OrgBaselineView = { on: false, orgName: null, labels: {} };
const UNKNOWN: OrgBaselineView = { on: true, orgName: null, labels: {} };
const MAX_ACTORS = 50;

/** Never throws. With the flag off, reads nothing. */
export async function readOrgBaselineView(fleetId: unknown, actorIds: unknown = []): Promise<OrgBaselineView> {
  if (!orgBaselineOn()) return OFF;
  try {
    const userId = (await auth())?.user?.id;
    if (!userId || !validFleetId(fleetId)) return UNKNOWN;
    if (!(await holdsFleet(userId, fleetId))) return UNKNOWN;
    const owner = (await fleetOwners([fleetId])).get(fleetId) ?? null;
    const org = owner ? await getActiveMembership(owner) : null;
    const departments = orgDepartmentsOn() && !!org;
    const asked = Array.isArray(actorIds)
      ? [...new Set(actorIds.filter((a): a is string => typeof a === 'string' && !!a && a.length <= 100))].slice(0, MAX_ACTORS)
      : [];
    const labels: Record<string, string> = {};
    if (asked.length) {
      // Only accounts that synced this fleet's org rules: anyone else isn't the org's to name here.
      const { rows } = await db().query(
        `SELECT DISTINCT c.user_id, NULLIF(u.name, '') AS name,
                EXISTS (SELECT 1 FROM organization_members a
                         WHERE a.org_id = $3 AND a.user_id = c.user_id AND a.status = 'active' AND a.role IN ('owner', 'admin')) AS admin${departments ? `,
                (SELECT d.name FROM org_department_members dm JOIN org_departments d ON d.org_id = dm.org_id AND d.id = dm.department_id
                  WHERE dm.org_id = $3 AND dm.user_id = c.user_id AND dm.is_manager) AS manages` : ''}
           FROM control_actions c LEFT JOIN users u ON u.id = c.user_id
          WHERE c.fleet_id = $1 AND c.action = $4 AND c.user_id = ANY($2::text[])`,
        [fleetId, asked, org?.orgId ?? null, ORG_SYNC_ACTION],
      );
      for (const r of rows) {
        const id = String(r.user_id);
        const role = r.admin ? 'org admin' : r.manages ? `${r.manages} manager` : null;
        labels[id] = id === owner ? 'Your organization'
          : r.name ? `${r.name}${role ? ` (${role})` : ''}`
          : r.manages && !r.admin ? `The ${role}` : 'An org admin';
      }
    }
    const orgName = org ? String(org.orgName) : null;
    return { on: true, orgName, labels, ...(departments && await departmentView(org.orgId, orgName!, owner!, fleetId, userId)) };
  } catch {
    return UNKNOWN;
  }
}

/**
 * Who set each of the fleet's org-managed rules, and whether its department's change is still on its way. Two reads, never one per rule.
 * Department rules only among the ids the dashboard's own sync record for this fleet holds (org_rule_status: its rules and its `on`
 * list), never ids the browser sends: a holder learns of no department whose rules aren't on their fleet, and of none before its
 * first sync. Any department's, not only the owner's: after a move, the old department's rules stay on the fleet until its next
 * sync, and still name it.
 */
async function departmentView(orgId: string, orgName: string, owner: string, fleetId: string, viewer: string): Promise<Pick<OrgBaselineView, 'sources' | 'updating'>> {
  const [{ rows }, { rows: pending }] = await Promise.all([
    db().query(
      `WITH on_fleet AS (
         SELECT jsonb_array_elements(s.rules)->>'orgRuleId' AS id FROM org_rule_status s
          WHERE s.org_id = $1 AND s.fleet_id = $3 AND jsonb_typeof(s.rules) = 'array'
         UNION
         SELECT jsonb_array_elements_text(s.on_ids) FROM org_rule_status s
          WHERE s.org_id = $1 AND s.fleet_id = $3 AND jsonb_typeof(s.on_ids) = 'array'
       )
       SELECT r.id, 'org' AS kind, NULL::text AS name, NULL::text[] AS managers, false AS you FROM org_rules r WHERE r.org_id = $1
       UNION ALL
       SELECT r.id, 'department', d.name,
              -- The email when no name: members already see active members' emails on People and fleets.
              ARRAY(SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM org_department_members x JOIN users u ON u.id = x.user_id
                     WHERE x.org_id = d.org_id AND x.department_id = d.id AND x.is_manager AND x.user_id <> $2 ORDER BY 1),
              EXISTS (SELECT 1 FROM org_department_members x
                       WHERE x.org_id = d.org_id AND x.department_id = d.id AND x.is_manager AND x.user_id = $2)
         FROM department_rules r
         JOIN org_departments d ON d.org_id = r.org_id AND d.id = r.department_id
        WHERE r.org_id = $1 AND r.id IN (SELECT id FROM on_fleet)`,
      [orgId, viewer, fleetId],
    ),
    // Pending since a save of the department's rules: its own fan-out marks the fleet right after the save.
    db().query(
      `SELECT d.name FROM org_rule_status s
         JOIN org_department_members m ON m.org_id = s.org_id AND m.user_id = $2
         JOIN org_departments d ON d.org_id = m.org_id AND d.id = m.department_id
        WHERE s.org_id = $1 AND s.fleet_id = $3 AND s.status = 'pending' AND s.updated_at > now() - make_interval(secs => $4)
          AND EXISTS (SELECT 1 FROM organization_audit_log l WHERE l.org_id = s.org_id AND l.action = 'department_rules.save'
                       AND l.details->>'departmentId' = d.id AND l.created_at BETWEEN s.updated_at - interval '1 minute' AND s.updated_at)`,
      [orgId, owner, fleetId, PENDING_MS / 1000],
    ),
  ]);
  const sources: Record<string, RuleSource> = {};
  for (const r of rows) {
    const managers = ((r.managers ?? []) as Array<string | null>).filter(Boolean);
    sources[String(r.id)] = r.kind === 'department'
      ? { kind: 'department', name: String(r.name), manager: managers.length ? managers.join(', ') : null, ...(r.you && { you: true as const }) }
      : { kind: 'org', name: orgName, manager: null };
  }
  return { sources, updating: pending[0] ? String(pending[0].name) : null };
}

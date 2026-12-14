'use server';

// The fleet's Controls page, about its org rules (org baseline spec §3.3):
// whether the feature is on, which organization sets them ("Set by <org>"),
// and who to name on the history lines of the org's changes. Labels are
// worked out here, so no org member's account id goes to the browser beyond
// the ones the fleet's own history already names. Only for an account
// holding the fleet (owner or linked). Kept in its own 'use server' file: the
// Controls page imports it.

import { auth } from '@/auth';
import { fleetOwners } from '@/lib/control-auth';
import { holdsFleet } from '@/lib/control-actions';
import { db } from '@/lib/db';
import { orgBaselineOn } from '@/lib/org-baseline-flag';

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
   */
  labels: Record<string, string>;
}

const OFF: OrgBaselineView = { on: false, orgName: null, labels: {} };
const UNKNOWN: OrgBaselineView = { on: true, orgName: null, labels: {} };
const MAX_ACTORS = 50;

/** Never throws. With the flag off, reads nothing. */
export async function readOrgBaselineView(fleetId: unknown, actorIds: unknown = []): Promise<OrgBaselineView> {
  if (!orgBaselineOn()) return OFF;
  try {
    const userId = (await auth())?.user?.id;
    if (!userId || typeof fleetId !== 'string' || !fleetId || fleetId.length > 200) return UNKNOWN;
    if (!(await holdsFleet(userId, fleetId))) return UNKNOWN;
    const owner = (await fleetOwners([fleetId])).get(fleetId) ?? null;
    const org = owner
      ? (await db().query(
        `SELECT o.id, o.name FROM organization_members m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND m.status = 'active'`,
        [owner],
      )).rows[0]
      : undefined;
    const asked = Array.isArray(actorIds)
      ? [...new Set(actorIds.filter((a): a is string => typeof a === 'string' && !!a && a.length <= 100))].slice(0, MAX_ACTORS)
      : [];
    const labels: Record<string, string> = {};
    if (asked.length) {
      // Only accounts that synced this fleet's org rules: anyone else isn't the org's to name here.
      const { rows } = await db().query(
        `SELECT DISTINCT c.user_id, NULLIF(u.name, '') AS name,
                EXISTS (SELECT 1 FROM organization_members a
                         WHERE a.org_id = $3 AND a.user_id = c.user_id AND a.status = 'active' AND a.role IN ('owner', 'admin')) AS admin
           FROM control_actions c LEFT JOIN users u ON u.id = c.user_id
          WHERE c.fleet_id = $1 AND c.action = 'org_rules_sync' AND c.user_id = ANY($2::text[])`,
        [fleetId, asked, org?.id ?? null],
      );
      for (const r of rows) {
        const id = String(r.user_id);
        labels[id] = id === owner ? 'Your organization'
          : r.name ? `${r.name}${r.admin ? ' (org admin)' : ''}`
          : 'An org admin';
      }
    }
    return { on: true, orgName: org ? String(org.name) : null, labels };
  } catch {
    return UNKNOWN;
  }
}

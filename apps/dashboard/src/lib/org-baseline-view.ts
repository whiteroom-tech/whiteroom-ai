'use server';

// The fleet's Controls page, about its org rules (org baseline spec §3.3): is
// the feature on, which organization sets them ("Set by <org>"), and who in it
// may change them, so a history line can say "(org admin)". Read once per
// fleet opened. Only for an account holding the fleet (owner or linked).
// Kept in its own 'use server' file: the Controls page imports it.

import { auth } from '@/auth';
import { fleetOwners } from '@/lib/control-auth';
import { holdsFleet } from '@/lib/control-actions';
import { db } from '@/lib/db';
import { orgBaselineOn } from '@/lib/org-baseline-flag';

export interface OrgBaselineView {
  /** WR_ORG_BASELINE: off, the page shows every rule as it does today. */
  on: boolean;
  /** The organization the fleet's owner is in; null when none, or it couldn't be read. */
  orgName: string | null;
  /** Its owners' and admins' account ids, matched against the engine's "user:<id>". */
  admins: string[];
}

const OFF: OrgBaselineView = { on: false, orgName: null, admins: [] };
const UNKNOWN: OrgBaselineView = { on: true, orgName: null, admins: [] };

/** Never throws. With the flag off, asks nothing. */
export async function readOrgBaselineView(fleetId: unknown): Promise<OrgBaselineView> {
  if (!orgBaselineOn()) return OFF;
  try {
    const userId = (await auth())?.user?.id;
    if (!userId || typeof fleetId !== 'string' || !fleetId || fleetId.length > 200) return UNKNOWN;
    if (!(await holdsFleet(userId, fleetId))) return UNKNOWN;
    const owner = (await fleetOwners([fleetId])).get(fleetId);
    if (!owner) return UNKNOWN;
    const { rows } = await db().query(
      `SELECT o.name,
              ARRAY(SELECT a.user_id FROM organization_members a
                     WHERE a.org_id = o.id AND a.status = 'active' AND a.role IN ('owner', 'admin')) AS admins
         FROM organization_members m JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = $1 AND m.status = 'active'`,
      [owner],
    );
    const r = rows[0];
    return r ? { on: true, orgName: String(r.name), admins: Array.isArray(r.admins) ? r.admins.map(String) : [] } : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

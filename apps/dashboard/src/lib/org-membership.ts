import 'server-only';

// The caller's active membership, and (orgAccess) their department. Its own module so the org baseline sync can
// read it without importing organizations.ts, which imports the sync.

import { db } from '@/lib/db';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { canManage, type OrgRole } from '@/lib/org-roles';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export interface Membership {
  orgId: string;
  orgName: string;
  role: OrgRole;
}

export async function getActiveMembership(userId: string, q: Queryable = db()): Promise<Membership | null> {
  const { rows } = await q.query(
    `SELECT m.org_id, o.name, m.role
     FROM organization_members m
     JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = $1 AND m.status = 'active'`,
    [userId],
  );
  const r = rows[0];
  return r ? { orgId: r.org_id, orgName: r.name, role: r.role } : null;
}

/** What the caller may see in their org (department managers MVP §5.6): their active membership, their department there and whether they manage it. */
export interface OrgAccess extends Membership {
  department: { id: string; name: string } | null;
  manages: boolean;
}

/**
 * The caller's active membership with their department, read fresh. With
 * WR_ORG_DEPARTMENTS off, no department: the department tables aren't read.
 * Lists are narrowed by the callers, never inside orgFleets().
 */
export async function orgAccess(userId: string, q: Queryable = db()): Promise<OrgAccess | null> {
  if (!orgDepartmentsOn()) {
    const m = await getActiveMembership(userId, q);
    return m && { ...m, department: null, manages: false };
  }
  const { rows } = await q.query(
    `SELECT m.org_id, o.name, m.role, d.id AS department_id, d.name AS department, dm.is_manager
       FROM organization_members m
       JOIN organizations o ON o.id = m.org_id
       LEFT JOIN org_department_members dm ON dm.org_id = m.org_id AND dm.user_id = m.user_id
       LEFT JOIN org_departments d ON d.org_id = dm.org_id AND d.id = dm.department_id
      WHERE m.user_id = $1 AND m.status = 'active'`,
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    orgId: r.org_id, orgName: r.name, role: r.role,
    department: r.department_id ? { id: String(r.department_id), name: String(r.department) } : null,
    manages: !!r.department_id && r.is_manager === true,
  };
}

/** The department whose console this caller sees: theirs, when they manage it and aren't an org owner or admin (who see the whole org). */
export function managedDepartment(access: OrgAccess | null): { id: string; name: string } | null {
  return access && access.manages && !canManage(access.role) ? access.department : null;
}

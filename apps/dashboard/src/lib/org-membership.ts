import 'server-only';

// The caller's active membership. Its own module so the org baseline sync can
// read it without importing organizations.ts, which imports the sync.

import { db } from '@/lib/db';
import type { OrgRole } from '@/lib/org-roles';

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

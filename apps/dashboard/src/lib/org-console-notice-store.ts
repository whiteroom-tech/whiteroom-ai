import 'server-only';

// The org console notice's rows (migration 024). Who is asking is decided by
// the caller (org-console-notice); this file only reads and deletes.

import { db } from '@/lib/db';

/**
 * The org's name when this member still has the notice to see, or null. One
 * read by primary key; it writes nothing. A member who has since left the org
 * isn’t shown it; their row stays, unused.
 */
export async function noticeFor(userId: string): Promise<{ orgName: string } | null> {
  const { rows } = await db().query(
    `SELECT o.name FROM org_console_notice n
       JOIN organization_members m ON m.org_id = n.org_id AND m.user_id = n.user_id AND m.status = 'active'
       JOIN organizations o ON o.id = n.org_id
     WHERE n.user_id = $1`,
    [userId],
  );
  return rows[0] ? { orgName: rows[0].name as string } : null;
}

/** The member has seen it: it won't show again. */
export async function dismissNotice(userId: string): Promise<void> {
  await db().query('DELETE FROM org_console_notice WHERE user_id = $1', [userId]);
}

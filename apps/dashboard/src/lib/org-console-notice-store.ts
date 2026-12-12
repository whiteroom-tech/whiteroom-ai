import 'server-only';

// The org console notice's rows (migration 024). Who is asking is decided by
// the caller (org-console-notice); this file only reads and deletes.

import { db } from '@/lib/db';

/**
 * The org's name when this member still has the notice to see, or null. A
 * row left by a member who has since left the org is cleared, not shown.
 */
export async function noticeFor(userId: string): Promise<{ orgName: string } | null> {
  await db().query(
    `DELETE FROM org_console_notice n WHERE n.user_id = $1 AND NOT EXISTS (
       SELECT 1 FROM organization_members m WHERE m.org_id = n.org_id AND m.user_id = n.user_id AND m.status = 'active')`,
    [userId],
  );
  const { rows } = await db().query(
    'SELECT o.name FROM org_console_notice n JOIN organizations o ON o.id = n.org_id WHERE n.user_id = $1',
    [userId],
  );
  return rows[0] ? { orgName: rows[0].name as string } : null;
}

/** The member has seen it: it won't show again. */
export async function dismissNotice(userId: string): Promise<void> {
  await db().query('DELETE FROM org_console_notice WHERE user_id = $1', [userId]);
}

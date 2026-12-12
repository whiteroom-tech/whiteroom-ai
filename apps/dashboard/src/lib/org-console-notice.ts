'use server';

// The org console's one-time notice (spec Rev 2, decision O1; migration 024).
// A member who was in an organization when the console arrived is told once
// what its owners and admins can now see. The row is deleted as it is read,
// so the notice shows on one page view only, even with two tabs open. Asked
// from the browser after the page mounts (a server action is a POST), so a
// prefetch never uses it up.

import { auth } from '@/auth';
import { db } from '@/lib/db';
import { orgConsoleOn } from '@/lib/org-console';

/** The org's name when this member still has the notice to see, or null. Never throws: no notice is the safe answer. */
export async function takeOrgConsoleNotice(): Promise<{ orgName: string } | null> {
  if (!orgConsoleOn()) return null;
  const userId = (await auth().catch(() => null))?.user?.id;
  if (!userId) return null;
  try {
    // A member who has since left still has the row taken, and gets no notice.
    const { rows } = await db().query(
      `WITH taken AS (DELETE FROM org_console_notice WHERE user_id = $1 RETURNING org_id)
       SELECT o.name FROM taken
         JOIN organization_members m ON m.org_id = taken.org_id AND m.user_id = $1 AND m.status = 'active'
         JOIN organizations o ON o.id = taken.org_id`,
      [userId],
    );
    return rows[0] ? { orgName: rows[0].name as string } : null;
  } catch {
    return null;
  }
}

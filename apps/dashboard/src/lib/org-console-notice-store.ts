import 'server-only';

// The org console notice's rows (migration 024), and the org baseline's
// (kind 'baseline', migration 025). Who is asking is decided by the caller
// (org-console-notice); this file only reads and deletes.

import { db } from '@/lib/db';
import { orgBaselineOn } from '@/lib/org-baseline-flag';

export type NoticeKind = 'console' | 'baseline';

/**
 * Which rows a kind is. The kind column comes with migration 025, applied
 * before WR_ORG_BASELINE goes on: until then there are only console rows,
 * and none is named, so a dashboard deployed ahead of 025 still works.
 */
function kindFilter(kind: NoticeKind): { sql: string; params: string[] } | null {
  if (kind === 'baseline' && !orgBaselineOn()) return null;
  return orgBaselineOn() ? { sql: ' AND n.kind = $2', params: [kind] } : { sql: '', params: [] };
}

/**
 * The org's name when this member still has the notice to see, or null. One
 * read by primary key; it writes nothing. A member who has since left the org
 * isn’t shown it; their row stays, unused.
 */
export async function noticeFor(userId: string, kind: NoticeKind = 'console'): Promise<{ orgName: string } | null> {
  const k = kindFilter(kind);
  if (!k) return null;
  const { rows } = await db().query(
    `SELECT o.name FROM org_console_notice n
       JOIN organization_members m ON m.org_id = n.org_id AND m.user_id = n.user_id AND m.status = 'active'
       JOIN organizations o ON o.id = n.org_id
     WHERE n.user_id = $1${k.sql}`,
    [userId, ...k.params],
  );
  return rows[0] ? { orgName: rows[0].name as string } : null;
}

/** The member has seen it: it won't show again. */
export async function dismissNotice(userId: string, kind: NoticeKind = 'console'): Promise<void> {
  const k = kindFilter(kind);
  if (!k) return;
  await db().query(`DELETE FROM org_console_notice n WHERE n.user_id = $1${k.sql}`, [userId, ...k.params]);
}

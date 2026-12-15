import 'server-only';

// The org console notice's rows (migration 024), the org baseline's
// (kind 'baseline', migration 025) and a department's (kind 'department', 026). Who is asking is decided by the caller
// (org-console-notice); this file only reads and deletes.

import { db } from '@/lib/db';
import { coveredAmong } from '@/lib/org-rules-model';

export type NoticeKind = 'console' | 'baseline' | 'department';

/**
 * Whether org_console_notice has its kind column (migration 025). Once seen
 * it stays; until then it's asked again at most once a minute. Not tied to
 * WR_ORG_BASELINE: with the column there, a console read or Got it touches
 * console rows only, whatever the flag.
 */
let hasKind: boolean | null = null;
let askedAt = 0;
async function kindColumn(): Promise<boolean> {
  if (hasKind) return true;
  if (hasKind === false && Date.now() - askedAt < 60_000) return false;
  const { rows } = await db().query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'org_console_notice' AND column_name = 'kind'`,
  );
  hasKind = rows.length > 0;
  askedAt = Date.now();
  return hasKind;
}

/** For tests: forget what was seen. */
export async function forgetKindColumn(): Promise<void> {
  hasKind = null;
}

/** Which rows a kind is; null: there are none of that kind (baseline rows before 025). */
async function kindFilter(kind: NoticeKind): Promise<{ sql: string; params: string[] } | null> {
  if (await kindColumn()) return { sql: ' AND n.kind = $2', params: [kind] };
  return kind === 'console' ? { sql: '', params: [] } : null;
}

/**
 * The org's name when this member still has the notice to see, or null. One
 * read by primary key; it writes nothing. A member who has since left the org
 * isn’t shown it; their row stays, unused.
 */
export async function noticeFor(userId: string, kind: NoticeKind = 'console'): Promise<{ orgName: string } | null> {
  const k = await kindFilter(kind);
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
  const k = await kindFilter(kind);
  if (!k) return;
  await db().query(`DELETE FROM org_console_notice n WHERE n.user_id = $1${k.sql}`, [userId, ...k.params]);
}

/**
 * The org baseline notice (decision O1): the org's name and how many rules it
 * sets, when this member still has it to see. Null when there's no notice,
 * the org has no rules any more, or none of the member's fleets takes them
 * (no fleet they own outside Sandbox that an admin hasn't left out): the
 * notice would claim rules that don't apply. Reads only; writes nothing.
 */
export async function baselineNoticeFor(userId: string): Promise<{ orgName: string; rules: number } | null> {
  const k = await kindFilter('baseline');
  if (!k) return null;
  const { rows } = await db().query(
    `SELECT o.id, o.name, (SELECT count(*)::int FROM org_rules r WHERE r.org_id = n.org_id) AS rules
       FROM org_console_notice n
       JOIN organization_members m ON m.org_id = n.org_id AND m.user_id = n.user_id AND m.status = 'active'
       JOIN organizations o ON o.id = n.org_id
     WHERE n.user_id = $1${k.sql}`,
    [userId, ...k.params],
  );
  const r = rows[0];
  if (!r || !(Number(r.rules) > 0)) return null;
  return (await hasCoveredFleet(userId, String(r.id))) ? { orgName: r.name as string, rules: Number(r.rules) } : null;
}

/** Whether the org's rules reach any fleet this member (active in the org, per the caller) owns. */
async function hasCoveredFleet(userId: string, orgId: string): Promise<boolean> {
  const { rows } = await db().query(
    `SELECT fleet_id FROM user_fleets WHERE user_id = $1 AND fleet_id IS NOT NULL
     UNION SELECT fleet_id FROM users WHERE id = $1 AND fleet_id IS NOT NULL`,
    [userId],
  );
  const candidates = await coveredAmong(orgId, rows.map((x) => String(x.fleet_id)));
  if (!candidates.length) return false;
  // Loaded here: the console notice's reads don't need the sign-in code it brings.
  const { fleetOwners } = await import('@/lib/control-auth');
  const owners = await fleetOwners(candidates);
  return candidates.some((f) => owners.get(f) === userId);
}

/**
 * The department notice (department managers MVP §3.3): the member's
 * department now and who manages it (each by name, else email), while they
 * have it to see. Null when there's no notice row; `managers` empty while no
 * one else manages their department yet (the row stays, so it shows once
 * someone does). Reads only.
 * Asked only with WR_ORG_DEPARTMENTS on, so 026 is there.
 */
export async function departmentNoticeFor(userId: string): Promise<{ department: string; managers: string[] } | null> {
  const { rows } = await db().query(
    `SELECT d.name,
            ARRAY(SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM org_department_members x JOIN users u ON u.id = x.user_id
                   WHERE x.org_id = d.org_id AND x.department_id = d.id AND x.is_manager AND x.user_id <> $1
                   ORDER BY lower(COALESCE(NULLIF(u.name, ''), u.email))) AS managers
       FROM org_console_notice n
       JOIN organization_members m ON m.org_id = n.org_id AND m.user_id = n.user_id AND m.status = 'active'
       JOIN org_department_members dm ON dm.org_id = n.org_id AND dm.user_id = n.user_id
       JOIN org_departments d ON d.org_id = dm.org_id AND d.id = dm.department_id
      WHERE n.user_id = $1 AND n.kind = 'department'`,
    [userId],
  );
  if (!rows[0]) return null;
  return { department: rows[0].name as string, managers: ((rows[0].managers ?? []) as Array<string | null>).filter((x): x is string => !!x) };
}

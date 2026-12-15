import 'server-only';

// Departments (department managers MVP spec Rev 1.1, §3.1 and §5.4): an org
// owner or admin groups the org's active members into departments and marks
// managers. Server-only and NOT a 'use server' module: these take an
// organization as an argument. Writes go through organizations.ts's mutate(),
// which locks the org and its member rows and re-reads the caller's role under
// that lock (owners and admins only). The callable surface is
// lib/organization-actions.ts.
//
// A department's rules come with phase M2. A change here that alters what a
// fleet gets (a member placed, moved or taken out; a department deleted) sets
// a new baseline_gen and re-syncs the affected members' fleets, but only when a
// department involved has rules: otherwise no fleet's list changes.

import { db } from '@/lib/db';
import { ownedFleetIds, syncOrgFleets } from '@/lib/org-baseline-sync';
import { bumpOrgGen } from '@/lib/org-rules-model';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { logOrgAction, mutate, OrgError, type MutationContext } from '@/lib/organizations';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export const NAME_MAX = 80;

export interface DepartmentPerson { userId: string; isManager: boolean }
/** `rules`: how many rules it sets (department_rules); the page words a move or delete by it. */
export interface Department { id: string; name: string; people: DepartmentPerson[]; rules: number }

/** The org's departments, by name, each with its people. */
export async function readDepartments(orgId: string, q: Queryable = db()): Promise<Department[]> {
  const [{ rows: depts }, { rows: people }] = await Promise.all([
    q.query(
      `SELECT d.id, d.name, (SELECT count(*)::int FROM department_rules r WHERE r.department_id = d.id) AS rules
         FROM org_departments d WHERE d.org_id = $1 ORDER BY lower(d.name), d.id`,
      [orgId],
    ),
    q.query(`SELECT user_id, department_id, is_manager FROM org_department_members WHERE org_id = $1`, [orgId]),
  ]);
  return depts.map((d) => ({
    id: d.id as string,
    name: d.name as string,
    people: people.filter((p) => p.department_id === d.id).map((p) => ({ userId: p.user_id as string, isManager: p.is_manager === true })),
    rules: Number(d.rules),
  }));
}

/** A department of this org, by name, and whether this member is marked its manager; null when there's no such department. */
export async function departmentMark(orgId: string, departmentId: string, userId: string): Promise<{ name: string; manages: boolean } | null> {
  const { rows } = await db().query(
    `SELECT d.name, EXISTS (SELECT 1 FROM org_department_members m WHERE m.org_id = d.org_id AND m.department_id = d.id AND m.user_id = $3 AND m.is_manager) AS manages
       FROM org_departments d WHERE d.org_id = $1 AND d.id = $2`,
    [orgId, departmentId, userId],
  );
  return rows[0] ? { name: rows[0].name as string, manages: rows[0].manages === true } : null;
}

function nameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new OrgError('Enter a name.');
  if (name.length > NAME_MAX) throw new OrgError(`Keep it to ${NAME_MAX} characters.`);
  return name;
}

const idOf = (raw: unknown, what: string): string => {
  if (typeof raw !== 'string' || !raw || raw.length > 64) throw new OrgError(what);
  return raw;
};

/** A unique-name clash, worded for the person: the index ignores case. */
async function nameTaken<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new OrgError(`${name} already exists.`);
    throw err;
  }
}

/** The department, locked, if it is this org's. */
async function lockDepartment(q: Queryable, orgId: string, id: string): Promise<{ id: string; name: string }> {
  const { rows } = await q.query(`SELECT id, name FROM org_departments WHERE org_id = $1 AND id = $2 FOR UPDATE`, [orgId, id]);
  if (!rows[0]) throw new OrgError('That department no longer exists. Reload.');
  return { id: rows[0].id as string, name: rows[0].name as string };
}

/** Whether any of these departments has a rule: only then does a move change what a fleet gets. */
async function anyRules(q: Queryable, departmentIds: ReadonlyArray<string | null>): Promise<boolean> {
  const ids = departmentIds.filter((d): d is string => !!d);
  if (!ids.length) return false;
  const { rows } = await q.query(`SELECT 1 FROM department_rules WHERE department_id = ANY($1::text[]) LIMIT 1`, [ids]);
  return rows.length > 0;
}

/** How long a department change's own sync may hold its request; a fleet not reached is put right by self-heal. */
const RESYNC_MS = 20_000;

/** After the commit: the moved people's fleets get their new list, in one fan-out under one deadline. Never throws. */
async function resync(orgId: string, userIds: readonly string[], by: string): Promise<void> {
  if (!orgBaselineOn()) return;
  try {
    const fleets = (await Promise.all(userIds.map((u) => ownedFleetIds(u)))).flat();
    await syncOrgFleets(orgId, fleets, { deadline: Date.now() + RESYNC_MS, by });
  } catch (err) {
    console.error(`[org-departments] re-sync failed: ${(err as Error).message}`);
  }
}

export async function createDepartment(ctx: MutationContext, rawName: unknown): Promise<string> {
  const name = nameOf(rawName);
  return nameTaken(name, () => mutate(ctx, async (q) => {
    const { rows } = await q.query(`INSERT INTO org_departments (org_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`, [ctx.orgId, name, ctx.actor.id]);
    const id = rows[0].id as string;
    await logOrgAction(q, ctx, 'department.create', null, { departmentId: id, name });
    return id;
  }));
}

export async function renameDepartment(ctx: MutationContext, rawId: unknown, rawName: unknown): Promise<void> {
  const id = idOf(rawId, 'Choose a department.');
  const name = nameOf(rawName);
  await nameTaken(name, () => mutate(ctx, async (q) => {
    const was = await lockDepartment(q, ctx.orgId, id);
    if (was.name === name) return;
    await q.query(`UPDATE org_departments SET name = $3 WHERE org_id = $1 AND id = $2`, [ctx.orgId, id, name]);
    // A rename changes no fleet's rules: no new number, no sync.
    await logOrgAction(q, ctx, 'department.rename', null, { departmentId: id, from: was.name, to: name });
  }));
}

/** Its people stay in the org with no department; its rules come off their fleets. */
export async function deleteDepartment(ctx: MutationContext, rawId: unknown): Promise<void> {
  const id = idOf(rawId, 'Choose a department.');
  const { people, hadRules } = await mutate(ctx, async (q) => {
    const was = await lockDepartment(q, ctx.orgId, id);
    const { rows } = await q.query(`SELECT user_id FROM org_department_members WHERE org_id = $1 AND department_id = $2`, [ctx.orgId, id]);
    const hadRules = await anyRules(q, [id]);
    await q.query(`DELETE FROM org_departments WHERE org_id = $1 AND id = $2`, [ctx.orgId, id]);
    if (hadRules && orgBaselineOn()) await bumpOrgGen(q, ctx.orgId);
    await logOrgAction(q, ctx, 'department.delete', null, { departmentId: id, name: was.name, people: rows.length });
    return { people: rows.map((r) => r.user_id as string), hadRules };
  });
  if (hadRules) await resync(ctx.orgId, people, ctx.actor.id);
}

/**
 * Puts an active member in a department, moves them, or (null) takes them
 * out. Moving a manager ends their management of the old department.
 */
export async function placeMember(ctx: MutationContext, rawUserId: unknown, rawDepartmentId: unknown): Promise<void> {
  const userId = idOf(rawUserId, 'No such member.');
  const to = rawDepartmentId === null || rawDepartmentId === '' ? null : idOf(rawDepartmentId, 'Choose a department.');
  const changed = await mutate(ctx, async (q, members) => {
    // Read under the member-row locks: someone invited, or who just left, can't be placed.
    const member = members.find((m) => m.user_id === userId);
    if (!member) throw new OrgError('No such member.');
    if (member.status !== 'active') throw new OrgError('They can be placed once they join.');
    const { rows } = await q.query(`SELECT department_id, is_manager FROM org_department_members WHERE org_id = $1 AND user_id = $2`, [ctx.orgId, userId]);
    const from = (rows[0]?.department_id as string | undefined) ?? null;
    if (from === to) return false;
    const toDept = to ? await lockDepartment(q, ctx.orgId, to) : null;
    if (to) {
      await q.query(
        `INSERT INTO org_department_members (org_id, user_id, department_id, added_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, user_id) DO UPDATE SET department_id = EXCLUDED.department_id, is_manager = false, added_by = EXCLUDED.added_by, created_at = now()`,
        [ctx.orgId, userId, to, ctx.actor.id],
      );
      // Their one-time notice of who manages their department (§3.3): again with each move, even if they'd dismissed it.
      await q.query(
        `INSERT INTO org_console_notice (user_id, org_id, kind) VALUES ($1, $2, 'department')
         ON CONFLICT (user_id, kind) DO UPDATE SET org_id = EXCLUDED.org_id, created_at = now()`,
        [userId, ctx.orgId],
      );
    } else {
      await q.query(`DELETE FROM org_department_members WHERE org_id = $1 AND user_id = $2`, [ctx.orgId, userId]);
    }
    const rulesMove = await anyRules(q, [from, to]);
    if (rulesMove && orgBaselineOn()) await bumpOrgGen(q, ctx.orgId);
    await logOrgAction(q, ctx, 'department.member', { userId, email: member.email }, {
      from, to, toName: toDept?.name ?? null, wasManager: rows[0]?.is_manager === true,
    });
    return rulesMove;
  });
  if (changed) await resync(ctx.orgId, [userId], ctx.actor.id);
}

/** Marks or unmarks a department's manager. Changes no fleet's rules: no new number, no sync. */
export async function setManager(ctx: MutationContext, rawUserId: unknown, isManager: unknown): Promise<void> {
  const userId = idOf(rawUserId, 'No such member.');
  if (typeof isManager !== 'boolean') throw new OrgError('Choose on or off.');
  await mutate(ctx, async (q, members) => {
    const member = members.find((m) => m.user_id === userId && m.status === 'active');
    if (!member) throw new OrgError('No such member.');
    const { rows } = await q.query(
      `UPDATE org_department_members SET is_manager = $3 WHERE org_id = $1 AND user_id = $2 AND is_manager <> $3 RETURNING department_id`,
      [ctx.orgId, userId, isManager],
    );
    if (!rows[0]) {
      const placed = (await q.query(`SELECT 1 FROM org_department_members WHERE org_id = $1 AND user_id = $2`, [ctx.orgId, userId])).rows.length > 0;
      if (!placed) throw new OrgError('Put them in a department first.');
      return;
    }
    await logOrgAction(q, ctx, 'department.manager', { userId, email: member.email }, { departmentId: rows[0].department_id, isManager });
  });
}

// Server-only, and NOT a 'use server' module — same reasoning as lib/admin.ts.
// Almost everything here takes an organization id or a user id as an argument,
// and as server actions those would let any signed-in user read or rewrite any
// organization. The callable surface is lib/organization-actions.ts, which
// derives the organization from the caller's own membership (or requires a
// WhiteRoom admin) before calling in here.
import 'server-only';

import { auth } from '@/auth';
import { db } from '@/lib/db';
import { logAdminAction, requireAdmin } from '@/lib/admin';
import { fleetCountSql, resolvePlan } from '@/lib/entitlements';
import { effectivePlan, freePlanMode, type PlanId } from '@/lib/plans';
import { fetchFleetUsage, type FleetUsage } from '@/lib/fleet-usage';
import { canManage, isOrgRole, ORG_ROLES, type OrgRole } from '@/lib/org-roles';
import { fleetOwners } from '@/lib/control-auth';
import { afterMembershipChange } from '@/lib/org-baseline-sync';
import { getActiveMembership, managedDepartment, orgAccess, type Membership } from '@/lib/org-membership';
import { bumpOrgGen } from '@/lib/org-rules-model';
import { orgBaselineOn } from '@/lib/org-baseline-flag';

export { ORG_ROLES, isOrgRole, canManage, type OrgRole };
export { getActiveMembership, type Membership };

/**
 * A refusal whose message is safe to show the caller — "that person is already
 * a member", "an organization needs an owner". Anything else thrown from here
 * is reported generically by the action layer.
 */
export class OrgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrgError';
  }
}

/** A department manager whose mark has gone (department managers MVP §5.6): "You no longer manage Claims. Reload." */
export class NotManagerError extends OrgError {
  constructor(department: string) {
    super(`You no longer manage ${department}. Reload.`);
    this.name = 'NotManagerError';
  }
}

/** The caller is not allowed to do this at all. Reported as a bare "Not allowed." */
export class OrgAccessError extends Error {
  constructor() {
    super('Not allowed.');
    this.name = 'OrgAccessError';
  }
}

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export interface OrgActor {
  id: string;
  email: string | null;
}

/** The signed-in user, read back from the database so a deleted account is refused. */
export async function currentActor(): Promise<OrgActor> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) throw new OrgAccessError();
  const { rows } = await db().query(`SELECT id, email FROM users WHERE id = $1`, [userId]);
  if (rows.length === 0) throw new OrgAccessError();
  return { id: rows[0].id, email: rows[0].email ?? null };
}

// -- Reads --

export interface OrgMemberRow {
  userId: string;
  email: string | null;
  name: string | null;
  role: OrgRole;
  status: 'invited' | 'active';
  invitedAt: string;
  acceptedAt: string | null;
  /** Null when the viewer may not see other members' fleets. */
  fleetCount: number | null;
}

export interface OrgFleetRow extends FleetUsage {
  ownerUserId: string;
  ownerEmail: string | null;
}

export interface OrgAuditEntry {
  id: string;
  actorEmail: string | null;
  action: string;
  targetEmail: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface OrgDetail {
  id: string;
  name: string;
  createdAt: string;
  members: OrgMemberRow[];
  /** Null when the viewer may not see fleets. Empty when there are none. */
  fleets: OrgFleetRow[] | null;
  /** Null when the engine could not be reached, or fleets weren't asked for. */
  usageWindowDays: number | null;
  audit: OrgAuditEntry[] | null;
}

/**
 * Every fleet belonging to an active member of this organization.
 *
 * Same two sources as getUserDetail() in lib/admin.ts: the fleet provisioned
 * at sign-in lives on users.fleet_id with no user_fleets row, and reading only
 * one source misses either each member's main fleet or all their others.
 * DISTINCT ON keeps one row per (member, fleet), preferring the user_fleets
 * row for its label.
 *
 * Invited members are excluded on purpose — see migrations/006. Until they
 * accept, the organization has no business seeing their fleets.
 */
export async function orgFleets(orgId: string, ownedOnly = false): Promise<Array<{ user_id: string; email: string | null; fleet_id: string; label: string | null }>> {
  const { rows } = await db().query<{ user_id: string; email: string | null; fleet_id: string; label: string | null }>(
    `SELECT DISTINCT ON (f.user_id, f.fleet_id) f.user_id, u.email, f.fleet_id, f.label
     FROM (
       SELECT user_id, fleet_id, label, 0 AS pref FROM user_fleets WHERE fleet_id IS NOT NULL
       UNION ALL
       SELECT id AS user_id, fleet_id, 'Provisioned at sign-in' AS label, 1 AS pref FROM users WHERE fleet_id IS NOT NULL
     ) f
     JOIN organization_members m ON m.user_id = f.user_id AND m.org_id = $1 AND m.status = 'active'
     JOIN users u ON u.id = f.user_id
     ORDER BY f.user_id, f.fleet_id, f.pref`,
    [orgId],
  );
  if (!ownedOnly) return rows;
  // Org console (spec D3): only fleets the member owns. A fleet someone outside
  // the org owns doesn't show because a member also holds it. Ownership is by
  // fleet id (fleetOwners); the few legacy rows with no fleet id, matched only
  // by token (fleetHolders), don't count here.
  const owners = await fleetOwners([...new Set(rows.map((r) => r.fleet_id))]);
  return rows.filter((r) => owners.get(r.fleet_id) === r.user_id);
}

/** The fleets a department's active people own (department managers MVP §5.6): narrowed here, never inside orgFleets(). */
export async function departmentFleets(orgId: string, departmentId: string): Promise<string[]> {
  const [{ rows }, fleets] = await Promise.all([
    db().query(`SELECT user_id FROM org_department_members WHERE org_id = $1 AND department_id = $2`, [orgId, departmentId]),
    orgFleets(orgId, true),
  ]);
  const people = new Set(rows.map((r) => r.user_id as string));
  return [...new Set(fleets.filter((f) => people.has(f.user_id)).map((f) => f.fleet_id))];
}

/**
 * Loads one organization. Performs NO authorisation — callers must have
 * established that the viewer may see it, and pass `full` only for a viewer
 * who may see members' fleets (an owner, an admin, or WhiteRoom staff).
 * `department`: a department manager's view (department managers MVP §5.6):
 * that department's active people and their fleets, no invited members, no
 * org audit log.
 */
async function loadOrganization(orgId: string, full: boolean, ownedOnly = false, withUsage = true, department: string | null = null): Promise<OrgDetail | null> {
  const { rows: orgRows } = await db().query(
    `SELECT id, name, created_at::text FROM organizations WHERE id = $1`,
    [orgId],
  );
  if (orgRows.length === 0) return null;

  const [membersRes, allFleets, auditRes] = await Promise.all([
    db().query(
      `SELECT u.id, u.email, u.name, m.role, m.status,
              m.created_at::text AS invited_at, m.accepted_at::text AS accepted_at,
              ${fleetCountSql('u')} AS fleet_count
       FROM organization_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.org_id = $1 ${full && !department ? '' : `AND m.status = 'active'`}
         ${department ? `AND m.user_id IN (SELECT user_id FROM org_department_members WHERE org_id = $1 AND department_id = $2)` : ''}
       ORDER BY m.status = 'active' DESC,
                CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                lower(u.email)`,
      department ? [orgId, department] : [orgId],
    ),
    full ? orgFleets(orgId, ownedOnly) : Promise.resolve(null),
    // Membership activity: rule changes are the Org baseline card's Changes list, and would fill the window.
    full && !department
      ? db().query(
          `SELECT id::text, actor_email, action, target_email, details, created_at::text
           FROM organization_audit_log WHERE org_id = $1 AND action NOT LIKE 'baseline.%' AND action <> 'department_rules.save'
           ORDER BY created_at DESC LIMIT 30`,
          [orgId],
        )
      : Promise.resolve(null),
  ]);
  const people = department ? new Set(membersRes.rows.map((r) => r.id as string)) : null;
  const fleetRows = allFleets && people ? allFleets.filter((f) => people.has(f.user_id)) : allFleets;

  const usage = fleetRows && withUsage ? await fetchFleetUsage(fleetRows.map((f) => f.fleet_id)) : null;

  return {
    id: orgRows[0].id,
    name: orgRows[0].name,
    createdAt: orgRows[0].created_at,
    members: membersRes.rows.map((r) => ({
      userId: r.id,
      email: r.email ?? null,
      name: r.name ?? null,
      role: r.role,
      status: r.status,
      invitedAt: r.invited_at,
      acceptedAt: r.accepted_at ?? null,
      // Org console: the fleets this table's members own, matching the fleets table.
      fleetCount: !full ? null : ownedOnly ? (fleetRows ?? []).filter((f) => f.user_id === r.id).length : (r.fleet_count ?? 0),
    })),
    fleets: fleetRows
      ? fleetRows.map((f) => ({
          fleetId: f.fleet_id,
          label: f.label ?? null,
          ownerUserId: f.user_id,
          ownerEmail: f.email ?? null,
          // Without usage, existence isn't checked here: the org console's Overview reads it from its own snapshot.
          ...(usage ? usage.byFleet.get(f.fleet_id) ?? { exists: false } : { exists: true }),
        }))
      : null,
    usageWindowDays: usage?.windowDays ?? null,
    audit: auditRes
      ? auditRes.rows.map((r) => ({
          id: r.id,
          actorEmail: r.actor_email,
          action: r.action,
          targetEmail: r.target_email,
          details: r.details,
          createdAt: r.created_at,
        }))
      : null,
  };
}

export interface PendingInvitation {
  orgId: string;
  orgName: string;
  role: OrgRole;
  invitedBy: string | null;
  invitedAt: string;
  /** How many rules the org sets on its members' fleets (org baseline rules); absent with WR_ORG_BASELINE off. */
  orgRules?: number;
}

export interface MyOrganization {
  membership: Membership | null;
  org: OrgDetail | null;
  /** Set when `org` is a department manager's view of their department only (department managers MVP §5.6). */
  department?: { id: string; name: string } | null;
  invitations: PendingInvitation[];
}

/**
 * The org console's fleets for a user who may see them, and no more: their
 * active membership, owner or admin, and the fleets active members own (the
 * same rule as getMyOrganization({ ownedOnly: true })); for a department's
 * manager, the fleets its people own. Null for anyone else.
 * Two or three small reads, for a route polled every 15 s (the Overview's
 * live feed), instead of the whole page's.
 */
export async function getManagedOrgFleets(userId: string): Promise<{ orgId: string; fleetIds: string[] } | null> {
  const access = await orgAccess(userId);
  if (!access) return null;
  const dept = managedDepartment(access);
  if (dept) return { orgId: access.orgId, fleetIds: await departmentFleets(access.orgId, dept.id) };
  if (!canManage(access.role)) return null;
  const rows = await orgFleets(access.orgId, true);
  return { orgId: access.orgId, fleetIds: [...new Set(rows.map((r) => r.fleet_id))] };
}

/**
 * What the signed-in user's /organization page shows. Read fresh every request,
 * so a removal, a leave or a role change applies on the next one.
 * `ownedOnly`: the org console's consent rule (spec D3), fleets members own.
 * `usage: false` skips the engine's usage read (the console's Overview has
 * its own snapshot): fleets then carry no usage and aren't checked to exist.
 * `department`: the org console with departments on; a member who manages
 * their department (not an owner or admin) gets its view (`department` set).
 */
export async function getMyOrganization({ ownedOnly = false, usage = true, department = false }: { ownedOnly?: boolean; usage?: boolean; department?: boolean } = {}): Promise<MyOrganization> {
  const actor = await currentActor();

  const [access, invitesRes] = await Promise.all([
    orgAccess(actor.id),
    db().query(
      `SELECT m.org_id, o.name, m.role, m.created_at::text, inviter.email AS invited_by${orgBaselineOn() ? `,
              (SELECT count(*)::int FROM org_rules r WHERE r.org_id = m.org_id) AS org_rules` : ''}
       FROM organization_members m
       JOIN organizations o ON o.id = m.org_id
       LEFT JOIN users inviter ON inviter.id = m.added_by
       WHERE m.user_id = $1 AND m.status = 'invited'
       ORDER BY m.created_at DESC`,
      [actor.id],
    ),
  ]);

  const dept = department ? managedDepartment(access) : null;
  const org = access ? await loadOrganization(access.orgId, canManage(access.role) || !!dept, ownedOnly, usage, dept?.id ?? null) : null;
  // Only the membership itself goes to the page: whether they manage a department shows as `department`.
  const membership: Membership | null = access && { orgId: access.orgId, orgName: access.orgName, role: access.role };

  return {
    membership,
    org,
    ...(dept && { department: dept }),
    invitations: invitesRes.rows.map((r) => ({
      orgId: r.org_id,
      orgName: r.name,
      role: r.role,
      invitedBy: r.invited_by ?? null,
      invitedAt: r.created_at,
      ...(typeof r.org_rules === 'number' && { orgRules: r.org_rules }),
    })),
  };
}

/** The organization of this user's newest pending invitation, or null (the Sandbox's invite line). */
export async function pendingInviteOrgName(userId: string, q: Queryable = db()): Promise<string | null> {
  const { rows } = await q.query(
    `SELECT o.name FROM organization_members m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = $1 AND m.status = 'invited' ORDER BY m.created_at DESC LIMIT 1`,
    [userId],
  );
  return typeof rows[0]?.name === 'string' && rows[0].name ? rows[0].name : null;
}

/** Just enough to decide whether the sidebar shows an Organization link. */
export async function getOrganizationSummary(): Promise<{ name: string | null; role: OrgRole | null; invitations: number } | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const { rows } = await db().query(
    `SELECT o.name, m.role, m.status
     FROM organization_members m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = $1`,
    [userId],
  );
  if (rows.length === 0) return null;
  const active = rows.find((r) => r.status === 'active');
  return {
    name: active?.name ?? null,
    role: active?.role ?? null,
    invitations: rows.filter((r) => r.status === 'invited').length,
  };
}

// -- Reads for WhiteRoom admins --

export interface OrgListRow {
  id: string;
  name: string;
  createdAt: string;
  activeMembers: number;
  pendingInvites: number;
  owners: string[];
}

export async function listOrganizations(): Promise<OrgListRow[]> {
  await requireAdmin();
  const { rows } = await db().query(
    `SELECT o.id, o.name, o.created_at::text,
            count(*) FILTER (WHERE m.status = 'active')::int AS active_members,
            count(*) FILTER (WHERE m.status = 'invited')::int AS pending_invites,
            coalesce(array_agg(u.email ORDER BY u.email)
                     FILTER (WHERE m.role = 'owner' AND m.status = 'active' AND u.email IS NOT NULL), '{}') AS owners
     FROM organizations o
     LEFT JOIN organization_members m ON m.org_id = o.id
     LEFT JOIN users u ON u.id = m.user_id
     GROUP BY o.id
     ORDER BY lower(o.name)`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    activeMembers: r.active_members,
    pendingInvites: r.pending_invites,
    owners: r.owners,
  }));
}

export async function getOrganizationForAdmin(orgId: string): Promise<OrgDetail | null> {
  await requireAdmin();
  return loadOrganization(orgId, true);
}

// -- Mutations --

/**
 * Who is making a change, and in what capacity.
 *
 * `as: 'org'` is a member acting from the customer dashboard; their role is
 * re-read inside the transaction, never taken from here. `as: 'staff'` is a
 * WhiteRoom admin whose admin role the action layer has already checked.
 */
export interface MutationContext {
  actor: OrgActor;
  orgId: string;
  as: 'org' | 'staff';
}

interface LockedMember {
  user_id: string;
  email: string | null;
  role: OrgRole;
  status: 'invited' | 'active';
}

async function withTransaction<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Opens the transaction every membership change runs in.
 *
 * Locks every membership row of the organization first. That serialises
 * concurrent changes to one organization, which the last-owner rule needs:
 * without it, two owners demoting each other at the same moment would each
 * see the other still in place and leave the organization with none.
 *
 * For an org-side change the caller's role is read from those same locked
 * rows, so a manager demoted a moment ago cannot slip one last change in on
 * the strength of a check made before the transaction began.
 */
export async function mutate<T>(
  ctx: MutationContext,
  fn: (q: Queryable, members: LockedMember[], actorRole: OrgRole | 'staff') => Promise<T>,
): Promise<T> {
  return withTransaction(async (q) => {
    const members = await lockOrg(q, ctx.orgId);
    let actorRole: OrgRole | 'staff' = 'staff';
    if (ctx.as === 'org') {
      const me = members.find((m) => m.user_id === ctx.actor.id && m.status === 'active');
      if (!me || !canManage(me.role)) throw new OrgAccessError();
      actorRole = me.role;
    }
    return fn(q, members, actorRole);
  });
}

/** Locks the organization's row, then every membership row of it; returns those rows. */
async function lockOrg(q: Queryable, orgId: string): Promise<LockedMember[]> {
  const { rows: org } = await q.query(`SELECT id FROM organizations WHERE id = $1 FOR UPDATE`, [orgId]);
  if (org.length === 0) throw new OrgError('No such organization.');
  const { rows } = await q.query(
    `SELECT m.user_id, u.email, m.role, m.status
     FROM organization_members m JOIN users u ON u.id = m.user_id
     WHERE m.org_id = $1
     FOR UPDATE OF m`,
    [orgId],
  );
  return rows as LockedMember[];
}

/** Who may change a department's rules, as read under the locks: an org owner or admin, that department's manager, or staff. */
export type DepartmentActor = OrgRole | 'manager' | 'staff';

/**
 * Opens the transaction a department's rules change in (department managers
 * MVP §5.4). The same organization and member-row locks as mutate(); under
 * them, the department's row is locked and the caller re-read: an active
 * owner or admin of the org, or an active member marked manager of this
 * department. A manager unmarked a moment ago is refused here, whatever
 * screen they still have open.
 */
export async function mutateDepartment<T>(
  ctx: MutationContext,
  departmentId: string,
  fn: (q: Queryable, department: { id: string; name: string }, actorRole: DepartmentActor) => Promise<T>,
): Promise<T> {
  return withTransaction(async (q) => {
    const members = await lockOrg(q, ctx.orgId);
    const me = ctx.as === 'org' ? members.find((m) => m.user_id === ctx.actor.id && m.status === 'active') : null;
    if (ctx.as === 'org' && !me) throw new OrgAccessError();
    const { rows } = await q.query(`SELECT id, name FROM org_departments WHERE org_id = $1 AND id = $2 FOR UPDATE`, [ctx.orgId, departmentId]);
    if (!rows[0]) throw new OrgError('That department no longer exists. Reload.');
    const department = { id: rows[0].id as string, name: rows[0].name as string };
    let actorRole: DepartmentActor = 'staff';
    if (me) {
      if (canManage(me.role)) actorRole = me.role;
      else {
        const { rows: mark } = await q.query(
          `SELECT 1 FROM org_department_members WHERE org_id = $1 AND user_id = $2 AND department_id = $3 AND is_manager`,
          [ctx.orgId, me.user_id, departmentId],
        );
        if (!mark.length) throw new NotManagerError(department.name);
        actorRole = 'manager';
      }
    }
    return fn(q, department, actorRole);
  });
}

/** Org baseline rules (migration 025): a membership change sets a new baseline_gen in its own transaction. No-op with the flag off. */
async function membershipChanged(q: Queryable, orgId: string): Promise<void> {
  if (orgBaselineOn()) await bumpOrgGen(q, orgId);
}

function activeOwners(members: LockedMember[]): LockedMember[] {
  return members.filter((m) => m.role === 'owner' && m.status === 'active');
}

export async function logOrgAction(
  q: Queryable,
  ctx: { actor: OrgActor; orgId: string; as: 'org' | 'staff' | 'self' },
  action: string,
  target?: { userId: string; email: string | null } | null,
  details?: Record<string, unknown>,
): Promise<void> {
  const payload = ctx.as === 'staff' ? { ...details, by: 'whiteroom_admin' } : details;
  await q.query(
    `INSERT INTO organization_audit_log (org_id, actor_user_id, actor_email, action, target_user_id, target_email, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      ctx.orgId,
      ctx.actor.id,
      ctx.actor.email,
      action,
      target?.userId ?? null,
      target?.email ?? null,
      payload && Object.keys(payload).length > 0 ? JSON.stringify(payload) : null,
    ],
  );

  // Every WhiteRoom admin mutation lands in admin_audit_log too — that log's
  // promise (004_admin.sql) is "every admin mutation", and it is the one the
  // organization cannot see.
  if (ctx.as === 'staff') {
    await logAdminAction(
      {
        actor: ctx.actor,
        action: `org.${action}`,
        targetUserId: target?.userId ?? null,
        targetEmail: target?.email ?? null,
        details: { orgId: ctx.orgId, ...details },
      },
      q,
    );
  }
}

/**
 * Whether an account on this plan is kept out of running an organization: it
 * can't own a new one, and an organization whose owners are all like this
 * can't take new members. Free always; Suspended only once the Free plan is
 * on (FREE_PLAN), so an ended free period keeps today's org rules until then.
 * Joining never changes anyone's own plan: organizations grant visibility only.
 */
function withoutOrgAccess(plan: PlanId): boolean {
  return plan === 'free' || (plan === 'suspended' && freePlanMode() !== 'off');
}

/** Whether at least one active owner of the organization has a plan that runs it. One query for every owner. */
async function ownersHaveOrgAccess(q: Queryable, orgId: string): Promise<boolean> {
  const { rows } = await q.query(
    `SELECT s.plan, s.status, s.plan_override, s.lapsed_at::text, u.trial_ends_at::text, u.trial_state
       FROM organization_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN subscriptions s ON s.user_id = m.user_id
      WHERE m.org_id = $1 AND m.role = 'owner' AND m.status = 'active'`,
    [orgId],
  );
  return rows.some((r) => !withoutOrgAccess(effectivePlan(
    r.plan ? { plan: r.plan, status: r.status, planOverride: r.plan_override, lapsedAt: r.lapsed_at } : null,
    { endsAt: r.trial_ends_at ?? null, state: r.trial_state ?? null },
  )));
}

const OWNER_NEEDS_PLAN = "This organization's owner needs a paid plan or free period before anyone new can join.";

const EMAIL_MAX = 320;

function normaliseEmail(raw: unknown): string {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!email || email.length > EMAIL_MAX || !email.includes('@')) {
    throw new OrgError('Enter a valid email address.');
  }
  return email;
}

function normaliseName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length === 0 || name.length > 120) {
    throw new OrgError('Organization name must be between 1 and 120 characters.');
  }
  return name;
}

async function findUserByEmail(q: Queryable, email: string): Promise<{ id: string; email: string | null } | null> {
  const { rows } = await q.query(`SELECT id, email FROM users WHERE lower(email) = $1`, [email]);
  return rows[0] ? { id: rows[0].id, email: rows[0].email } : null;
}

/**
 * Adds someone to an organization.
 *
 * From the customer dashboard this creates an invitation the person must
 * accept; from the admin panel it makes them an active member at once. The
 * difference is the whole reason `status` exists — see migrations/006.
 */
export async function addMember(ctx: MutationContext, rawEmail: unknown, role: unknown): Promise<void> {
  if (!isOrgRole(role)) throw new OrgError('Choose a role.');
  const email = normaliseEmail(rawEmail);

  const joined = await mutate(ctx, async (q, members, actorRole) => {
    if (role === 'owner' && actorRole === 'admin') {
      throw new OrgError('Only an owner can make someone an owner.');
    }

    const user = await findUserByEmail(q, email);
    if (!user) {
      throw new OrgError(
        'No WhiteRoom account uses that email. Ask them to sign in once, then add them.',
      );
    }

    const existing = members.find((m) => m.user_id === user.id);
    if (existing) {
      throw new OrgError(existing.status === 'active' ? 'Already a member.' : 'Already invited.');
    }
    if (!(await ownersHaveOrgAccess(q, ctx.orgId))) throw new OrgError(OWNER_NEEDS_PLAN);

    const status = ctx.as === 'staff' ? 'active' : 'invited';

    // Staff add people directly, so the one-active-organization rule has to
    // be checked here rather than at acceptance. Naming the other
    // organization is fine for staff; the org-side path never gets here, so a
    // customer can't use it to learn where someone else works.
    if (status === 'active') {
      const other = await getActiveMembership(user.id, q);
      if (other) throw new OrgError(`That account already belongs to ${other.orgName}.`);
    }

    await q.query(
      `INSERT INTO organization_members (org_id, user_id, role, status, added_by, accepted_at)
       VALUES ($1, $2, $3, $4, $5, ${status === 'active' ? 'now()' : 'NULL'})`,
      [ctx.orgId, user.id, role, status, ctx.actor.id],
    );
    await logOrgAction(q, ctx, status === 'active' ? 'member.add' : 'member.invite', { userId: user.id, email: user.email }, { role });
    if (status !== 'active') return null;
    await membershipChanged(q, ctx.orgId);
    return user.id;
  });
  // Staff added them as an active member: their fleets get the org's rules, after the commit.
  if (joined) await afterMembershipChange(ctx.orgId, joined, ctx.actor.id);
}

export async function removeMember(ctx: MutationContext, userId: unknown): Promise<void> {
  if (typeof userId !== 'string' || !userId) throw new OrgError('No such member.');

  const wasActive = await mutate(ctx, async (q, members, actorRole) => {
    const target = members.find((m) => m.user_id === userId);
    if (!target) throw new OrgError('No such member.');

    if (target.role === 'owner' && actorRole === 'admin') {
      throw new OrgError('Only an owner can remove an owner.');
    }
    if (target.role === 'owner' && target.status === 'active' && activeOwners(members).length === 1) {
      throw new OrgError('An organization needs at least one owner. Make someone else an owner first.');
    }

    await q.query(`DELETE FROM organization_members WHERE org_id = $1 AND user_id = $2`, [ctx.orgId, userId]);
    await logOrgAction(
      q,
      ctx,
      target.status === 'active' ? 'member.remove' : 'invite.revoke',
      { userId: target.user_id, email: target.email },
      { role: target.role },
    );
    if (target.status !== 'active') return false;
    await membershipChanged(q, ctx.orgId);
    return true;
  });
  // Their fleets lose the org's rules, after the commit (decision O4).
  if (wasActive) await afterMembershipChange(ctx.orgId, userId, ctx.actor.id);
}

export async function changeRole(ctx: MutationContext, userId: unknown, role: unknown): Promise<void> {
  if (typeof userId !== 'string' || !userId) throw new OrgError('No such member.');
  if (!isOrgRole(role)) throw new OrgError('Choose a role.');

  await mutate(ctx, async (q, members, actorRole) => {
    const target = members.find((m) => m.user_id === userId);
    if (!target) throw new OrgError('No such member.');
    if (target.role === role) return;

    if (actorRole === 'admin' && (role === 'owner' || target.role === 'owner')) {
      throw new OrgError('Only an owner can grant or remove the owner role.');
    }
    if (target.role === 'owner' && target.status === 'active' && activeOwners(members).length === 1) {
      throw new OrgError('An organization needs at least one owner. Make someone else an owner first.');
    }

    await q.query(
      `UPDATE organization_members SET role = $3 WHERE org_id = $1 AND user_id = $2`,
      [ctx.orgId, userId, role],
    );
    await logOrgAction(q, ctx, 'member.role', { userId: target.user_id, email: target.email }, {
      from: target.role,
      to: role,
    });
  });
}

// -- The invitee's side. Always the signed-in user acting on their own row. --

export async function acceptInvitation(actor: OrgActor, orgId: unknown): Promise<void> {
  if (typeof orgId !== 'string' || !orgId) throw new OrgError('That invitation is no longer open.');

  await withTransaction(async (q) => {
    const { rows } = await q.query(
      `SELECT role FROM organization_members
       WHERE org_id = $1 AND user_id = $2 AND status = 'invited'
       FOR UPDATE`,
      [orgId, actor.id],
    );
    if (rows.length === 0) throw new OrgError('That invitation is no longer open.');

    const current = await getActiveMembership(actor.id, q);
    if (current) {
      throw new OrgError(`You're already a member of ${current.orgName}. Leave it before joining another organization.`);
    }
    // Any invitee, Free or Suspended included, may join an organization whose
    // owner has a plan that runs it; nobody may join one whose owners don't.
    if (!(await ownersHaveOrgAccess(q, orgId))) throw new OrgError(OWNER_NEEDS_PLAN);

    await q.query(
      `UPDATE organization_members SET status = 'active', accepted_at = now()
       WHERE org_id = $1 AND user_id = $2`,
      [orgId, actor.id],
    );
    await logOrgAction(q, { actor, orgId, as: 'self' }, 'invite.accept', { userId: actor.id, email: actor.email }, {
      role: rows[0].role,
    });
    await membershipChanged(q, orgId);
  });
  await afterMembershipChange(orgId, actor.id, actor.id);
}

export async function declineInvitation(actor: OrgActor, orgId: unknown): Promise<void> {
  if (typeof orgId !== 'string' || !orgId) return;

  await withTransaction(async (q) => {
    const { rows } = await q.query(
      `DELETE FROM organization_members
       WHERE org_id = $1 AND user_id = $2 AND status = 'invited'
       RETURNING role`,
      [orgId, actor.id],
    );
    if (rows.length === 0) return;
    await logOrgAction(q, { actor, orgId, as: 'self' }, 'invite.decline', { userId: actor.id, email: actor.email });
  });
}

export async function leaveOrganization(actor: OrgActor): Promise<void> {
  const membership = await getActiveMembership(actor.id);
  if (!membership) throw new OrgError("You're not in an organization.");

  // Runs as the member themselves, so the manager check in mutate() doesn't
  // apply — but the lock and the last-owner rule do.
  await withTransaction(async (q) => {
    await q.query(`SELECT id FROM organizations WHERE id = $1 FOR UPDATE`, [membership.orgId]);
    const { rows } = await q.query(
      `SELECT user_id, role, status FROM organization_members WHERE org_id = $1 FOR UPDATE`,
      [membership.orgId],
    );
    const members = rows as LockedMember[];
    const me = members.find((m) => m.user_id === actor.id && m.status === 'active');
    if (!me) throw new OrgError("You're not in an organization.");
    if (me.role === 'owner' && activeOwners(members).length === 1) {
      throw new OrgError("You're the only owner. Make someone else an owner before leaving.");
    }

    await q.query(`DELETE FROM organization_members WHERE org_id = $1 AND user_id = $2`, [membership.orgId, actor.id]);
    await logOrgAction(q, { actor, orgId: membership.orgId, as: 'self' }, 'member.leave', {
      userId: actor.id,
      email: actor.email,
    });
    await membershipChanged(q, membership.orgId);
  });
  await afterMembershipChange(membership.orgId, actor.id, actor.id);
}

// -- Staff only --

/**
 * Creates an organization with its first owner.
 *
 * The owner is required rather than optional: an organization with nobody in
 * it can't be managed from the customer side, and the last-owner rule
 * everywhere else assumes there is always at least one.
 */
export async function createOrganization(actor: OrgActor, rawName: unknown, rawOwnerEmail: unknown): Promise<string> {
  const name = normaliseName(rawName);
  const ownerEmail = normaliseEmail(rawOwnerEmail);

  return withTransaction(async (q) => {
    const owner = await findUserByEmail(q, ownerEmail);
    if (!owner) {
      throw new OrgError('No WhiteRoom account uses that email. The owner has to sign in once first.');
    }
    const other = await getActiveMembership(owner.id, q);
    if (other) throw new OrgError(`That account already belongs to ${other.orgName}.`);
    if (withoutOrgAccess((await resolvePlan(owner.id, q)).plan)) {
      throw new OrgError('That account needs a paid plan or free period to own an organization.');
    }

    const { rows } = await q.query(
      `INSERT INTO organizations (name, created_by) VALUES ($1, $2) RETURNING id`,
      [name, actor.id],
    );
    const orgId: string = rows[0].id;

    await q.query(
      `INSERT INTO organization_members (org_id, user_id, role, status, added_by, accepted_at)
       VALUES ($1, $2, 'owner', 'active', $3, now())`,
      [orgId, owner.id, actor.id],
    );
    await logOrgAction(q, { actor, orgId, as: 'staff' }, 'create', { userId: owner.id, email: owner.email }, { name });
    return orgId;
  });
}

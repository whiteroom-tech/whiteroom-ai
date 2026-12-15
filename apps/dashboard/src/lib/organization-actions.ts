'use server';

// The customer-side callable surface for organizations. Every export here is
// an HTTP endpoint once compiled, so none of them accept an organization id to
// act on: the organization is always the one the caller is an active member
// of, read from the database.
//
// The WhiteRoom-admin entries live in lib/organization-admin-actions.ts. They
// are kept out of this file because the customer sidebar imports it, and a
// 'use server' module's exports are all named in the bundle of whatever
// imports it — the same disclosure admin-shell.tsx exists to avoid.
//
// The reads and the rules live in lib/organizations.ts, which is server-only
// for exactly this reason.

import { NotAdminError } from '@/lib/admin';
import {
  acceptInvitation,
  addMember,
  changeRole,
  currentActor,
  declineInvitation,
  getActiveMembership,
  getOrganizationSummary,
  leaveOrganization,
  OrgAccessError,
  OrgError,
  removeMember,
  type MutationContext,
  type OrgRole,
} from '@/lib/organizations';
import { createDepartment, deleteDepartment, placeMember, renameDepartment, setManager } from '@/lib/org-departments';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';

export type OrgResult = { ok: true } | { ok: false; error: string };

function refused(err: unknown): OrgResult {
  // Same stance as lib/admin-actions.ts: a caller without the right role
  // learns nothing beyond "no".
  if (err instanceof NotAdminError || err instanceof OrgAccessError) return { ok: false, error: 'Not allowed.' };
  if (err instanceof OrgError) return { ok: false, error: err.message };
  console.error('[organizations] action failed');
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

async function run(fn: () => Promise<unknown>): Promise<OrgResult> {
  try {
    await fn();
    return { ok: true };
  } catch (err) {
    return refused(err);
  }
}

/**
 * The caller acting on their own organization.
 *
 * Only establishes WHICH organization. Whether they may manage it is checked
 * inside the mutation's transaction, against a locked copy of their row.
 */
async function ownOrg(): Promise<MutationContext> {
  const actor = await currentActor();
  const membership = await getActiveMembership(actor.id);
  if (!membership) throw new OrgAccessError();
  return { actor, orgId: membership.orgId, as: 'org' };
}

// -- Customer dashboard --

export async function inviteOrgMember(email: string, role: OrgRole): Promise<OrgResult> {
  return run(async () => addMember(await ownOrg(), email, role));
}

export async function removeOrgMember(userId: string): Promise<OrgResult> {
  return run(async () => removeMember(await ownOrg(), userId));
}

export async function setOrgMemberRole(userId: string, role: OrgRole): Promise<OrgResult> {
  return run(async () => changeRole(await ownOrg(), userId, role));
}

// -- Departments (department managers MVP §3.1): owners and admins, checked under the lock in mutate().

/** Off: refused as if the action didn't exist. */
async function departmentsOrg(): Promise<MutationContext> {
  if (!orgDepartmentsOn()) throw new OrgAccessError();
  return ownOrg();
}

export async function createOrgDepartment(name: string): Promise<OrgResult> {
  return run(async () => createDepartment(await departmentsOrg(), name));
}

export async function renameOrgDepartment(departmentId: string, name: string): Promise<OrgResult> {
  return run(async () => renameDepartment(await departmentsOrg(), departmentId, name));
}

export async function deleteOrgDepartment(departmentId: string): Promise<OrgResult> {
  return run(async () => deleteDepartment(await departmentsOrg(), departmentId));
}

/** departmentId null: no department. */
export async function setOrgMemberDepartment(userId: string, departmentId: string | null): Promise<OrgResult> {
  return run(async () => placeMember(await departmentsOrg(), userId, departmentId));
}

export async function setOrgDepartmentManager(userId: string, isManager: boolean): Promise<OrgResult> {
  return run(async () => setManager(await departmentsOrg(), userId, isManager));
}

export async function acceptOrgInvitation(orgId: string): Promise<OrgResult> {
  // Takes an organization id, but only ever acts on the caller's own
  // invitation row for it — there is nothing to gain by naming someone
  // else's organization.
  return run(async () => acceptInvitation(await currentActor(), orgId));
}

export async function declineOrgInvitation(orgId: string): Promise<OrgResult> {
  return run(async () => declineInvitation(await currentActor(), orgId));
}

export async function leaveOrg(): Promise<OrgResult> {
  return run(async () => leaveOrganization(await currentActor()));
}

/** For the sidebar: the caller's own organization name and pending invitation count. */
export async function myOrganizationSummary() {
  try {
    return await getOrganizationSummary();
  } catch {
    return null;
  }
}

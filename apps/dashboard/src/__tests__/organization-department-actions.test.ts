// The department server actions (department managers MVP §3.1): refused as if
// they didn't exist with WR_ORG_DEPARTMENTS off; with it on, the org is always
// the caller's own.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {} }));
const dept = vi.hoisted(() => ({
  create: vi.fn(async () => 'd1'), rename: vi.fn(), remove: vi.fn(), place: vi.fn(), manager: vi.fn(),
}));
vi.mock('@/lib/org-departments', () => ({
  orgDepartmentsOn: () => process.env.WR_ORG_DEPARTMENTS === 'on',
  createDepartment: dept.create, renameDepartment: dept.rename, deleteDepartment: dept.remove, placeMember: dept.place, setManager: dept.manager,
}));
vi.mock('@/lib/organizations', async () => {
  class OrgAccessError extends Error {}
  class OrgError extends Error {}
  return {
    OrgAccessError, OrgError,
    currentActor: async () => ({ id: 'u1', email: null }),
    getActiveMembership: async () => ({ orgId: 'o1', orgName: 'Acme', role: 'admin' }),
  };
});

const actions = await import('@/lib/organization-actions');
const { createOrgDepartment } = actions;
afterEach(() => { vi.unstubAllEnvs(); Object.values(dept).forEach((f) => f.mockClear()); });

describe('department actions', () => {
  it('are refused with the flag off, and nothing is written', async () => {
    expect(await createOrgDepartment('Claims')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(await actions.renameOrgDepartment('d1', 'Sales')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(await actions.deleteOrgDepartment('d1')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(await actions.setOrgMemberDepartment('u2', 'd1')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(await actions.setOrgDepartmentManager('u2', true)).toEqual({ ok: false, error: 'Not allowed.' });
    for (const f of Object.values(dept)) expect(f).not.toHaveBeenCalled();
  });

  it('act on the caller’s own org with the flag on', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
    expect(await createOrgDepartment('Claims')).toEqual({ ok: true });
    expect(dept.create).toHaveBeenCalledWith({ actor: { id: 'u1', email: null }, orgId: 'o1', as: 'org' }, 'Claims');
  });

  it('each action passes the caller’s own org on with the flag on', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
    const ctx = { actor: { id: 'u1', email: null }, orgId: 'o1', as: 'org' };
    expect(await actions.renameOrgDepartment('d1', 'Sales')).toEqual({ ok: true });
    expect(await actions.deleteOrgDepartment('d1')).toEqual({ ok: true });
    expect(await actions.setOrgMemberDepartment('u2', null)).toEqual({ ok: true });
    expect(await actions.setOrgDepartmentManager('u2', true)).toEqual({ ok: true });
    expect(dept.rename).toHaveBeenCalledWith(ctx, 'd1', 'Sales');
    expect(dept.remove).toHaveBeenCalledWith(ctx, 'd1');
    expect(dept.place).toHaveBeenCalledWith(ctx, 'u2', null);
    expect(dept.manager).toHaveBeenCalledWith(ctx, 'u2', true);
  });
});

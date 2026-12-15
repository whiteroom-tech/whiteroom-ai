// The department server actions (department managers MVP §3.1): refused as if
// they didn't exist with WR_ORG_DEPARTMENTS off; with it on, the org is always
// the caller's own.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {} }));
const dept = vi.hoisted(() => ({ create: vi.fn(async () => 'd1') }));
vi.mock('@/lib/org-departments', () => ({
  orgDepartmentsOn: () => process.env.WR_ORG_DEPARTMENTS === 'on',
  createDepartment: dept.create, renameDepartment: vi.fn(), deleteDepartment: vi.fn(), placeMember: vi.fn(), setManager: vi.fn(),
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

const { createOrgDepartment } = await import('@/lib/organization-actions');
afterEach(() => { vi.unstubAllEnvs(); dept.create.mockClear(); });

describe('department actions', () => {
  it('are refused with the flag off, and nothing is written', async () => {
    expect(await createOrgDepartment('Claims')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(dept.create).not.toHaveBeenCalled();
  });

  it('act on the caller’s own org with the flag on', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
    expect(await createOrgDepartment('Claims')).toEqual({ ok: true });
    expect(dept.create).toHaveBeenCalledWith({ actor: { id: 'u1', email: null }, orgId: 'o1', as: 'org' }, 'Claims');
  });
});

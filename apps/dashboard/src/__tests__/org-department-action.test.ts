// saveDepartmentBaseline, the department rules server action (department
// managers MVP §5.4): refused with WR_ORG_DEPARTMENTS off before anything is
// read; a caller the lock refuses gets the refusal and nothing is sent; a save
// marks that department's fleets and syncs them naming the person who saved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({
  save: vi.fn(), fleets: vi.fn(), mark: vi.fn(async () => {}), sync: vi.fn(async () => {}), later: [] as Array<() => Promise<void>>,
}));
vi.mock('next/server', () => ({ after: (fn: () => Promise<void>) => { m.later.push(fn); } }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {} }));
vi.mock('@/lib/org-baseline', () => ({ coveredFleetIds: vi.fn(), orgMayRetry: vi.fn(), readOrgRuleStatus: vi.fn(), saveOrgRules: vi.fn(), setOrgExclusions: vi.fn() }));
vi.mock('@/lib/org-baseline-sync', () => ({ markPending: m.mark, syncOrgFleet: vi.fn(), syncOrgFleets: m.sync }));
vi.mock('@/lib/org-department-rules', () => ({ saveDepartmentRules: m.save, departmentFleetIds: m.fleets }));
vi.mock('@/lib/organizations', () => {
  class OrgAccessError extends Error {}
  class OrgError extends Error {}
  return {
    OrgAccessError, OrgError, canManage: () => false, orgFleets: vi.fn(),
    currentActor: async () => ({ id: 'u-mgr', email: null }),
    getActiveMembership: async () => ({ orgId: 'o1', orgName: 'Acme', role: 'member' }),
  };
});

const { saveDepartmentBaseline } = await import('@/lib/org-baseline-actions');
const { OrgError } = await import('@/lib/organizations');

beforeEach(() => { vi.stubEnv('WR_ORG_BASELINE', 'on'); vi.stubEnv('WR_ORG_DEPARTMENTS', 'on'); m.later = []; });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('saveDepartmentBaseline', () => {
  it('with WR_ORG_DEPARTMENTS off: refused, nothing read or saved', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'off');
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: false, error: 'Not allowed.' });
    expect(m.save).not.toHaveBeenCalled();
  });

  it('a caller the lock refuses (not their department): the refusal, and no fleet marked or synced', async () => {
    m.save.mockRejectedValueOnce(new OrgError('You no longer manage Claims. Reload.'));
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: false, error: 'You no longer manage Claims. Reload.' });
    expect(m.mark).not.toHaveBeenCalled();
    expect(m.later).toHaveLength(0);
  });

  it('the save committed but its fleets can’t be read: still saved, nothing marked, the error logged', async () => {
    m.save.mockResolvedValueOnce({ departmentId: 'd1', rules: [] });
    m.fleets.mockRejectedValueOnce(new Error('db down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: true, rules: [], fleets: 0 });
    expect(err).toHaveBeenCalledWith('[org-baseline] department fleets not read:', 'db down');
    err.mockRestore();
  });

  it('a save marks the department’s fleets and syncs only them, naming who saved', async () => {
    m.save.mockResolvedValueOnce({ departmentId: 'd1', rules: [] });
    m.fleets.mockResolvedValueOnce(['f1', 'f2']);
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: true, rules: [], fleets: 2 });
    expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'o1', actor: { id: 'u-mgr', email: null } }), 'd1', []);
    expect(m.fleets).toHaveBeenCalledWith('o1', 'd1');
    expect(m.mark).toHaveBeenCalledWith('o1', ['f1', 'f2']);
    await m.later[0]();
    expect(m.sync).toHaveBeenCalledWith('o1', ['f1', 'f2'], expect.objectContaining({ by: 'u-mgr' }));
  });
});

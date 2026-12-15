// saveDepartmentBaseline, the department rules server action (department
// managers MVP §5.4): refused with WR_ORG_DEPARTMENTS off before anything is
// read; a caller the lock refuses gets the refusal and nothing is sent; a save
// marks that department's fleets and syncs them naming the person who saved.
// And the manager's poll and Retry (§5.6, acceptance tests 1 and 11): only
// that department's fleets, refused once their mark is gone, and the org's own
// actions refused to a manager.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({
  save: vi.fn(), fleets: vi.fn(), mark: vi.fn(async () => {}), sync: vi.fn(async () => {}), later: [] as Array<() => Promise<void>>,
  deptMark: vi.fn(), deptFleets: vi.fn(), status: vi.fn(), syncOne: vi.fn(), role: 'member' as string, orgSave: vi.fn(), exclude: vi.fn(),
}));
vi.mock('next/server', () => ({ after: (fn: () => Promise<void>) => { m.later.push(fn); } }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {} }));
vi.mock('@/lib/org-baseline', () => ({ coveredFleetIds: vi.fn(), orgMayRetry: vi.fn(), readOrgRuleStatus: m.status, saveOrgRules: m.orgSave, setOrgExclusions: m.exclude }));
vi.mock('@/lib/org-baseline-sync', () => ({ markPending: m.mark, syncOrgFleet: m.syncOne, syncOrgFleets: m.sync }));
vi.mock('@/lib/org-department-rules', () => ({ saveDepartmentRules: m.save, departmentFleetIds: m.fleets }));
vi.mock('@/lib/org-departments', () => ({ departmentMark: m.deptMark }));
vi.mock('@/lib/organizations', () => {
  class OrgAccessError extends Error {}
  class OrgError extends Error {}
  class NotManagerError extends OrgError { constructor(d: string) { super(`You no longer manage ${d}. Reload.`); } }
  return {
    OrgAccessError, OrgError, NotManagerError, canManage: (r: string) => r === 'owner' || r === 'admin', orgFleets: vi.fn(), departmentFleets: m.deptFleets,
    currentActor: async () => ({ id: 'u-mgr', email: null }),
    getActiveMembership: async () => ({ orgId: 'o1', orgName: 'Acme', role: m.role }),
  };
});

const actions = await import('@/lib/org-baseline-actions');
const { saveDepartmentBaseline, readDepartmentBaselineStatus, retryDepartmentBaselineFleet } = actions;
const { NotManagerError } = await import('@/lib/organizations');

beforeEach(() => { vi.stubEnv('WR_ORG_BASELINE', 'on'); vi.stubEnv('WR_ORG_DEPARTMENTS', 'on'); m.later = []; m.role = 'member'; });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('saveDepartmentBaseline', () => {
  it('with WR_ORG_DEPARTMENTS off: refused, nothing read or saved', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'off');
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: false, error: 'Not allowed.' });
    expect(m.save).not.toHaveBeenCalled();
  });

  it('a caller the lock refuses (not their department): the refusal, and no fleet marked or synced', async () => {
    m.save.mockRejectedValueOnce(new NotManagerError('Claims'));
    expect(await saveDepartmentBaseline('d1', [])).toEqual({ ok: false, error: 'You no longer manage Claims. Reload.', denied: true });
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

describe('a manager’s poll and Retry', () => {
  const claims = () => { m.deptMark.mockResolvedValue({ name: 'Claims', manages: true }); m.deptFleets.mockResolvedValue(['claims-intake', 'renewals']); };

  it('the poll reads only the department’s fleets', async () => {
    claims();
    m.status.mockResolvedValueOnce([]);
    expect(await readDepartmentBaselineStatus('d-claims')).toMatchObject({ ok: true, statuses: [] });
    expect(m.deptMark).toHaveBeenCalledWith('o1', 'd-claims', 'u-mgr');
    expect(m.status).toHaveBeenCalledWith('o1', ['claims-intake', 'renewals']);
  });

  it('Retry with another department’s fleet is refused, and nothing is synced', async () => {
    claims();
    expect(await retryDepartmentBaselineFleet('d-claims', 'sales-desk')).toEqual({ ok: false, error: 'That fleet isn’t in this department.' });
    expect(m.syncOne).not.toHaveBeenCalled();
    m.syncOne.mockResolvedValueOnce({ outcome: 'applied' });
    expect(await retryDepartmentBaselineFleet('d-claims', 'renewals')).toEqual({ ok: true, outcome: 'applied', error: null });
    expect(m.syncOne).toHaveBeenCalledWith('o1', 'renewals', { by: 'u-mgr' });
  });

  it('a department they don’t manage (another one, or their mark removed): poll and Retry refused, the poll told to stop', async () => {
    m.deptMark.mockResolvedValue({ name: 'Sales', manages: false });
    const no = { ok: false, error: 'You no longer manage Sales. Reload.', denied: true };
    expect(await readDepartmentBaselineStatus('d-sales')).toEqual(no);
    expect(await retryDepartmentBaselineFleet('d-sales', 'sales-desk')).toEqual(no);
    expect(m.status).not.toHaveBeenCalled();
    expect(m.syncOne).not.toHaveBeenCalled();
    expect(m.deptFleets).not.toHaveBeenCalled();
  });

  it('an org admin may poll any department of their org', async () => {
    m.role = 'admin';
    m.deptMark.mockResolvedValue({ name: 'Sales', manages: false });
    m.deptFleets.mockResolvedValue(['sales-desk']);
    m.status.mockResolvedValueOnce([]);
    expect(await readDepartmentBaselineStatus('d-sales')).toMatchObject({ ok: true });
  });

  it('with WR_ORG_DEPARTMENTS off, or a department not in their org: refused before anything is read', async () => {
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'off');
    expect(await readDepartmentBaselineStatus('d-claims')).toEqual({ ok: false, error: 'Not allowed.' });
    vi.stubEnv('WR_ORG_DEPARTMENTS', 'on');
    m.deptMark.mockResolvedValue(null);
    expect(await retryDepartmentBaselineFleet('d-other', 'f1')).toEqual({ ok: false, error: 'That department no longer exists. Reload.' });
    expect(m.syncOne).not.toHaveBeenCalled();
  });

  it('a manager calling the org’s own actions (save, leave out, the org poll, Retry) is refused', async () => {
    claims();
    for (const r of [
      await actions.saveOrgBaseline([]), await actions.setOrgBaselineExclusions([]), await actions.readOrgBaselineStatus(), await actions.retryOrgBaselineFleet('claims-intake'),
    ]) expect(r).toEqual({ ok: false, error: 'Not allowed.' });
    expect(m.orgSave).not.toHaveBeenCalled();
    expect(m.exclude).not.toHaveBeenCalled();
    expect(m.status).not.toHaveBeenCalled();
    expect(m.syncOne).not.toHaveBeenCalled();
  });
});

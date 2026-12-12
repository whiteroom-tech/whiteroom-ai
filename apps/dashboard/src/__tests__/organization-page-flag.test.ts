// /organization picks today's page or the org console by WR_ORG_CONSOLE
// (spec §6.0): with the flag off nothing changes, including which fleets show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ getMyOrganization: vi.fn(), fetchOrgSnapshot: vi.fn(), readOrgRegister: vi.fn(), readOrgSetup: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1' } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'app.test' }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/organizations', () => ({ getMyOrganization: m.getMyOrganization }));
vi.mock('@/lib/org-snapshot', () => ({ fetchOrgSnapshot: m.fetchOrgSnapshot, readOrgRegister: m.readOrgRegister, readOrgSetup: m.readOrgSetup }));
vi.mock('@/app/organization/organization-view', () => ({ OrganizationView: () => null }));
vi.mock('@/app/organization/org-console-view', () => ({ OrgConsoleView: () => null }));

const { default: OrganizationPage } = await import('@/app/organization/page');
const { OrganizationView } = await import('@/app/organization/organization-view');
const { OrgConsoleView } = await import('@/app/organization/org-console-view');

const mine = { membership: { orgId: 'o1', orgName: 'Acme', role: 'admin' }, org: null, invitations: [] };
const page = (params: Record<string, string | string[]> = {}) => OrganizationPage({ searchParams: Promise.resolve(params) });

beforeEach(() => {
  m.getMyOrganization.mockReset().mockResolvedValue(mine);
  m.fetchOrgSnapshot.mockReset().mockResolvedValue({ fleets: new Map([['f1', { fleetId: 'f1', exists: true }]]), unavailable: [], asOf: 'now' });
  m.readOrgRegister.mockReset().mockResolvedValue([]);
  m.readOrgSetup.mockReset().mockResolvedValue([]);
});
afterEach(() => { delete process.env.WR_ORG_CONSOLE; });

describe('/organization flag', () => {
  it('renders today\'s page, with every fleet members hold, when the flag is off', async () => {
    const el = await page({ tab: 'risk' });
    expect(el.type).toBe(OrganizationView);
    expect(m.getMyOrganization).toHaveBeenCalledWith();
  });

  it('renders the console with only owned fleets, the tab and the window, when on', async () => {
    process.env.WR_ORG_CONSOLE = 'on';
    const el = await page({ tab: 'risk', w: '30' });
    expect(el.type).toBe(OrgConsoleView);
    expect(m.getMyOrganization).toHaveBeenCalledWith({ ownedOnly: true, usage: false });
    expect(el.props).toMatchObject({ tab: 'risk', windowDays: 30, consoleMode: false });
  });

  describe('Overview data (only for an owner or admin, only their fleets)', () => {
    const withFleets = (role: string) => ({ ...mine, membership: { ...mine.membership, role }, org: { fleets: role === 'member' ? null : [{ fleetId: 'f1' }, { fleetId: 'f2' }] } });
    beforeEach(() => { process.env.WR_ORG_CONSOLE = 'on'; });

    it('reads the snapshot and register for the org\'s own fleet ids', async () => {
      m.getMyOrganization.mockResolvedValue(withFleets('admin'));
      const el = await page({ tab: 'overview', w: '1', fleet: 'f1' });
      expect(m.fetchOrgSnapshot).toHaveBeenCalledWith(['f1', 'f2'], 1);
      expect(m.readOrgRegister).toHaveBeenCalledWith(['f1', 'f2']);
      expect(m.readOrgSetup).toHaveBeenCalledWith(['f1', 'f2']);
      expect(el.props.data).toMatchObject({ fleet: 'f1', unavailable: [] });
    });

    it('drops a ?fleet= that isn\'t one of the org\'s, or that the engine doesn\'t know', async () => {
      m.getMyOrganization.mockResolvedValue(withFleets('owner'));
      expect((await page({ tab: 'overview', fleet: 'someone-elses' })).props.data.fleet).toBeNull();
      m.fetchOrgSnapshot.mockResolvedValue({ fleets: new Map([['f1', { fleetId: 'f1', exists: true }], ['f2', { fleetId: 'f2', exists: false }]]), unavailable: [], asOf: 'now' });
      expect((await page({ tab: 'overview', fleet: 'f2' })).props.data.fleet).toBeNull();
      m.fetchOrgSnapshot.mockResolvedValue({ fleets: new Map([['f1', { fleetId: 'f1', exists: true }]]), unavailable: ['f2'], asOf: 'now' });
      expect((await page({ tab: 'overview', fleet: 'f2' })).props.data.fleet).toBe('f2');
    });

    it('reads the same for Controls and Risk, and passes ?agent= and ?show= through as plain strings', async () => {
      m.getMyOrganization.mockResolvedValue(withFleets('owner'));
      for (const tab of ['controls', 'risk']) {
        const el = await page({ tab, w: '30' });
        expect(m.fetchOrgSnapshot).toHaveBeenLastCalledWith(['f1', 'f2'], 30);
        expect(el.props).toMatchObject({ tab, data: { unavailable: [] } });
      }
      const el = await page({ tab: 'risk', show: 'high', agent: ['a', 'b'] });
      expect(el.props).toMatchObject({ show: 'high', agent: null });
      expect((await page({ tab: 'overview', agent: 'x'.repeat(500) })).props.agent).toHaveLength(200);
    });

    it('reads nothing for a member, or on People (which loads usage instead)', async () => {
      m.getMyOrganization.mockResolvedValue(withFleets('member'));
      const el = await page({ tab: 'overview' });
      expect(el.props).toMatchObject({ tab: 'people', data: null });
      m.getMyOrganization.mockResolvedValue(withFleets('admin'));
      await page({ tab: 'people' });
      expect(m.getMyOrganization).toHaveBeenLastCalledWith({ ownedOnly: true, usage: true });
      expect(m.fetchOrgSnapshot).not.toHaveBeenCalled();
      expect(m.readOrgRegister).not.toHaveBeenCalled();
      expect(m.readOrgSetup).not.toHaveBeenCalled();
    });
  });
});

// /organization picks today's page or the org console by WR_ORG_CONSOLE
// (spec §6.0): with the flag off nothing changes, including which fleets show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ getMyOrganization: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1' } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'app.test' }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/organizations', () => ({ getMyOrganization: m.getMyOrganization }));
vi.mock('@/app/organization/organization-view', () => ({ OrganizationView: () => null }));
vi.mock('@/app/organization/org-console-view', () => ({ OrgConsoleView: () => null }));

const { default: OrganizationPage } = await import('@/app/organization/page');
const { OrganizationView } = await import('@/app/organization/organization-view');
const { OrgConsoleView } = await import('@/app/organization/org-console-view');

const mine = { membership: { orgId: 'o1', orgName: 'Acme', role: 'admin' }, org: null, invitations: [] };
const page = (params: Record<string, string> = {}) => OrganizationPage({ searchParams: Promise.resolve(params) });

beforeEach(() => { m.getMyOrganization.mockReset().mockResolvedValue(mine); });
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
    expect(m.getMyOrganization).toHaveBeenCalledWith({ ownedOnly: true });
    expect(el.props).toMatchObject({ tab: 'risk', windowDays: 30, consoleMode: false });
  });
});

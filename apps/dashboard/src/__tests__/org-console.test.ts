import { afterEach, describe, expect, it } from 'vitest';
import { orgConsoleOn, orgOverviewV2On, pickTab, pickWindow, tabHref, tabsFor } from '@/lib/org-console';

describe('org console routing', () => {
  afterEach(() => { delete process.env.WR_ORG_CONSOLE; delete process.env.WR_ORG_OVERVIEW_V2; });

  it('is on only when the flag says exactly on', () => {
    expect(orgConsoleOn()).toBe(false);
    process.env.WR_ORG_CONSOLE = 'true';
    expect(orgConsoleOn()).toBe(false);
    process.env.WR_ORG_CONSOLE = 'on';
    expect(orgConsoleOn()).toBe(true);
  });

  it('shows the agent field Overview only when its flag says exactly on', () => {
    expect(orgOverviewV2On()).toBe(false);
    process.env.WR_ORG_OVERVIEW_V2 = '1';
    expect(orgOverviewV2On()).toBe(false);
    process.env.WR_ORG_OVERVIEW_V2 = 'on';
    expect(orgOverviewV2On()).toBe(true);
  });

  it('gives owners and admins four tabs and a member only People and fleets', () => {
    expect(tabsFor('owner')).toEqual(['overview', 'controls', 'risk', 'people']);
    expect(tabsFor('admin')).toHaveLength(4);
    expect(tabsFor('member')).toEqual(['people']);
    expect(tabsFor(null)).toEqual(['people']);
    // A department's manager (department managers MVP §3.2): the four tabs, whatever their org role.
    expect(tabsFor('member', true)).toEqual(['overview', 'controls', 'risk', 'people']);
    expect(pickTab('controls', 'member', true)).toBe('controls');
    expect(pickTab('controls', 'member')).toBe('people');
  });

  it('falls back to the first tab the role sees for an unknown or unseen tab', () => {
    expect(pickTab(undefined, 'admin')).toBe('overview');
    expect(pickTab('risk', 'admin')).toBe('risk');
    expect(pickTab('nope', 'owner')).toBe('overview');
    expect(pickTab(['risk', 'people'], 'owner')).toBe('overview');
    expect(pickTab('controls', 'member')).toBe('people');
  });

  it('reads the window as 1, 7 or 30 days, 7 otherwise', () => {
    expect(pickWindow('1')).toBe(1);
    expect(pickWindow('30')).toBe(30);
    expect(pickWindow('90')).toBe(7);
    expect(pickWindow(undefined)).toBe(7);
    expect(pickWindow('7abc')).toBe(7);
  });

  it('links stay on /organization, so the console host allows them', () => {
    expect(tabHref('people')).toBe('/organization?tab=people');
    expect(tabHref('overview', 30, { fleet: 'f 1&x' })).toBe('/organization?tab=overview&w=30&fleet=f+1%26x');
  });
});

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { getMyOrganization, type OrgFleetRow } from '@/lib/organizations';
import { orgConsoleOn, orgOverviewV2On, pickTab, pickWindow } from '@/lib/org-console';
import { fetchOrgModels, fetchOrgSnapshot, readOrgRegister, readOrgSetup, type SnapshotFleet } from '@/lib/org-snapshot';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { readBaselineData } from '@/lib/org-baseline';
import { busiestAgentDayUsd, coverage, type BaselineData } from '@/lib/org-baseline-card-view';
import { ORG_RULE_TYPES } from '@/lib/org-baseline-params';
import { canManage } from '@/lib/org-roles';
import { readDepartments, type Department } from '@/lib/org-departments';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { OrganizationView } from './organization-view';
import { OrgConsoleView } from './org-console-view';

export const metadata: Metadata = { title: 'Organization' };

// Scoped to the caller's membership and role on every request.
export const dynamic = 'force-dynamic';

function requestHost(h: Headers): string {
  return (h.get('x-forwarded-host') || h.get('host') || '').toLowerCase().replace(/:\d+$/, '');
}

export default async function OrganizationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; w?: string | string[]; fleet?: string | string[]; agent?: string | string[]; show?: string | string[]; dept?: string | string[] }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/sign-in?callbackUrl=%2Forganization');

  const expected = process.env.CONSOLE_HOST?.toLowerCase().trim().replace(/:\d+$/, '');
  const consoleMode = Boolean(expected) && requestHost(await headers()) === expected;

  if (!orgConsoleOn()) {
    const mine = await getMyOrganization();
    return <OrganizationView mine={mine} viewerId={session.user.id} consoleMode={consoleMode} />;
  }
  // Org console: only fleets members own (spec D3), membership read fresh.
  const params = await searchParams;
  // Only People and fleets shows usage; Overview reads the snapshot instead.
  // (A manager's tab is what pickTab gives an owner; a member sees no fleets.)
  // With departments on, a department's manager sees its fleets and people only (department managers MVP §5.6).
  const departmentsOn = orgDepartmentsOn();
  const mine = await getMyOrganization({ ownedOnly: true, usage: pickTab(params.tab, 'owner') === 'people', ...(departmentsOn && { department: true }) });
  const role = mine.membership?.role ?? null;
  const dept = mine.department ?? null;
  const tab = pickTab(params.tab, role, !!dept);
  const windowDays = pickWindow(params.w);

  // Overview, Controls and Risk read the engine, the register and agent setup only for an owner
  // or admin, or a department's manager, and only for the fleets getMyOrganization just listed:
  // those active members own (for a manager, their department's people).
  // Risk uses the snapshot's agents and packs, not its call numbers, but an agent with no
  // register entry is in it only if it called in the window, so the tab names the window. It
  // reads the same window as the tab the viewer came from, reusing that cached answer (60 s per fleet).
  let data = null;
  let baseline: BaselineData | null = null;
  if (tab !== 'people' && role && (canManage(role) || dept) && mine.org?.fleets) {
    const ids = mine.org.fleets.map((f) => f.fleetId);
    const [snapshot, register, setup] = await Promise.all([fetchOrgSnapshot(ids, windowDays), readOrgRegister(ids), readOrgSetup(ids)]);
    // `?fleet=`: one of the org's fleets that the Overview lists (the engine knows it, or couldn't answer).
    const f = typeof params.fleet === 'string' ? params.fleet : null;
    const fleet = f && ids.includes(f) && (snapshot.fleets.get(f)?.exists || snapshot.unavailable.includes(f)) ? f : null;
    data = { fleets: [...snapshot.fleets.values()], unavailable: snapshot.unavailable, asOf: snapshot.asOf, register, setup, fleet };
    // Org baseline (B-P3): the card above Controls, for owners and admins, behind WR_ORG_BASELINE; a manager's Department rules.
    if (tab === 'controls' && orgBaselineOn() && mine.membership) baseline = await readBaseline(mine.membership.orgId, mine.org.fleets, snapshot.fleets, windowDays, dept?.id ?? null);
  }
  // Departments (department managers MVP §3.1): on People and fleets, for owners and admins, behind WR_ORG_DEPARTMENTS.
  const departments: Department[] | null = tab === 'people' && role && canManage(role) && orgDepartmentsOn() && mine.membership
    ? await readDepartments(mine.membership.orgId)
    : null;
  // These only pick what the client shows first: `agent` is matched against the agents above, `show` against fixed values,
  // `dept` (a department's rules, opened from the Departments row) against the org's departments.
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v.slice(0, 200) : null);
  return (
    <OrgConsoleView
      mine={mine}
      viewerId={session.user.id}
      consoleMode={consoleMode}
      tab={tab}
      windowDays={windowDays}
      data={data}
      agent={one(params.agent)}
      show={one(params.show)}
      overviewV2={orgOverviewV2On()}
      baseline={baseline}
      departments={departments}
      department={dept?.id ?? one(params.dept)}
      departmentsOn={departmentsOn}
    />
  );
}

/**
 * The Org baseline card's data, for the console's fleets. While any rule type
 * is unset, also its starting values: the models the covered fleets' agents
 * asked for, and the busiest agent's average day over 30 days (the snapshot's
 * tokens, at the blended rate). A failed read never takes the tab down: the
 * card says it couldn't load, and the grid shows no Org tags.
 */
async function readBaseline(orgId: string, orgFleets: OrgFleetRow[], fleets: Map<string, SnapshotFleet>, windowDays: number, department: string | null): Promise<BaselineData> {
  const ids = orgFleets.map((f) => f.fleetId);
  try {
    const base = { ...await readBaselineData(orgId, orgFleets, department), ...(orgDepartmentsOn() && { departmentsOn: true as const }) };
    if (base.rules.length >= ORG_RULE_TYPES.length) return base;
    const { covered } = coverage(ids, base.excluded);
    const [models, month] = await Promise.all([
      fetchOrgModels(covered),
      windowDays === 30 ? fleets : fetchOrgSnapshot(covered, 30).then((s) => s.fleets),
    ]);
    const all = models ? [...new Set([...models.values()].flat())].sort() : null;
    return { ...base, setup: { models: all, busiestDayUsd: busiestAgentDayUsd([...month.values()], 30, covered) } };
  } catch {
    console.error('[org-baseline] card read failed');
    return { rules: [], excluded: [], statuses: [], changes: [], readAt: new Date().toISOString(), failed: true };
  }
}

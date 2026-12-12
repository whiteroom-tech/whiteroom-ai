import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { getMyOrganization } from '@/lib/organizations';
import { orgConsoleOn, pickTab, pickWindow } from '@/lib/org-console';
import { fetchOrgSnapshot, readOrgRegister } from '@/lib/org-snapshot';
import { canManage } from '@/lib/org-roles';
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
  searchParams: Promise<{ tab?: string | string[]; w?: string | string[]; fleet?: string | string[] }>;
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
  const mine = await getMyOrganization({ ownedOnly: true, usage: pickTab(params.tab, 'owner') === 'people' });
  const role = mine.membership?.role ?? null;
  const tab = pickTab(params.tab, role);
  const windowDays = pickWindow(params.w);

  // Overview reads the engine and the register only for an owner or admin, and
  // only for the fleets getMyOrganization just listed: those active members own.
  let overview = null;
  if (tab === 'overview' && role && canManage(role) && mine.org?.fleets) {
    const ids = mine.org.fleets.map((f) => f.fleetId);
    const [snapshot, register] = await Promise.all([fetchOrgSnapshot(ids, windowDays), readOrgRegister(ids)]);
    // `?fleet=`: one of the org's fleets that the Overview lists (the engine knows it, or couldn't answer).
    const f = typeof params.fleet === 'string' ? params.fleet : null;
    const fleet = f && ids.includes(f) && (snapshot.fleets.get(f)?.exists || snapshot.unavailable.includes(f)) ? f : null;
    overview = { fleets: [...snapshot.fleets.values()], unavailable: snapshot.unavailable, asOf: snapshot.asOf, register, fleet };
  }
  return (
    <OrgConsoleView
      mine={mine}
      viewerId={session.user.id}
      consoleMode={consoleMode}
      tab={tab}
      windowDays={windowDays}
      overview={overview}
    />
  );
}

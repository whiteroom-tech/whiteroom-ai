'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { clearPackStatus } from '@/lib/pack-status-shared';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AppShell } from '@/components/AppShell';
import { ConsoleShell } from '@/components/ConsoleShell';
import { FONT_DISPLAY } from '@whiteroom/ui';
import {
  createOrgDepartment, deleteOrgDepartment, inviteOrgMember, removeOrgMember, renameOrgDepartment, setOrgDepartmentManager, setOrgMemberDepartment, setOrgMemberRole,
} from '@/lib/organization-actions';
import type { Department } from '@/lib/org-departments';
import { DepartmentPicker, DepartmentsPanel, departmentIndex, type DepartmentActions } from '@/components/organization/DepartmentsPanel';
import type { MyOrganization } from '@/lib/organizations';
import { canManage, ROLE_LABELS } from '@/lib/org-roles';
import { DEPARTMENT_VIEWERS, ORG_SHARES, ORG_TAB_LABELS, tabHref, tabsFor, type OrgTab } from '@/lib/org-console';
import type { OrgWindow } from '@/lib/org-window';
import { AuditPanel, FleetsPanel, MembersPanel, OrgSummary, Panel, Pill } from '@/components/organization/OrgPanels';
import { InvitationCard, LeavePanel, permissionsFor } from './organization-view';
import { OverviewTab } from './overview/OverviewTab';
import { ControlsTab } from './controls/ControlsTab';
import { DepartmentRules } from './controls/DepartmentRules';
import { RiskTab } from './risk/RiskTab';
import { useOpenFleet, type OrgTabData } from './shared';
import type { BaselineData } from '@/lib/org-baseline-card-view';

/**
 * The org console (spec §3): four tabs on /organization. On the console host
 * the tabs are the left nav; on the app host, a tab bar under the header.
 * Today's page (organization-view.tsx) is what renders with the flag off.
 */
export function OrgConsoleView({
  mine,
  viewerId,
  consoleMode,
  tab,
  windowDays,
  data = null,
  agent = null,
  show = null,
  overviewV2 = false,
  baseline = null,
  departments = null,
  department = null,
  departmentsOn = false,
}: {
  mine: MyOrganization;
  viewerId: string;
  consoleMode: boolean;
  tab: OrgTab;
  windowDays: OrgWindow;
  /** Read by page.tsx only for an owner or admin on Overview, Controls or Risk and compliance. */
  data?: OrgTabData | null;
  /** `?agent=` (Overview) and `?show=` (Risk and compliance): what opens first. */
  agent?: string | null;
  show?: string | null;
  /** WR_ORG_OVERVIEW_V2, read by page.tsx: the agent field Overview. */
  overviewV2?: boolean;
  /** WR_ORG_BASELINE on, an owner or admin on Controls: the Org baseline card's data. Null: the tab as before. */
  baseline?: BaselineData | null;
  /** WR_ORG_DEPARTMENTS on, an owner or admin on People and fleets: the org's departments. Null: the tab as before. */
  departments?: Department[] | null;
  /** `?dept=` on Controls: that department's rules page, opened from the Departments row (WR_ORG_DEPARTMENTS on, owners and admins); a department's manager's own. */
  department?: string | null;
  /** WR_ORG_DEPARTMENTS: the invite names the department's manager among who sees what's shared. */
  departmentsOn?: boolean;
}) {
  const { membership, org, invitations } = mine;
  // Saves here (members) go round the engine client and can change the compliance status: leaving drops the shared read.
  useEffect(() => clearPackStatus, []);
  // Asked once here, above the keyed tabs, so a tab or window change doesn't ask again.
  const activeFleet = useOpenFleet(consoleMode);
  const role = membership?.role ?? null;
  const manager = role ? canManage(role) : false;
  // A department's manager (department managers MVP §3.2): the four tabs over their department only, no member controls.
  const deptManager = mine.department ?? null;
  const tabs = org ? tabsFor(role, !!deptManager) : [];
  const nav = tabs.map((t) => ({ href: tabHref(t, windowDays), label: ORG_TAB_LABELS[t], active: t === tab }));
  const index = departments ? departmentIndex(departments, org?.fleets ?? []) : null;

  const Body = consoleMode ? 'main' : 'div';
  const inner = (
    <>
      <PageHeader title="Organization" />
      <Body style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        <div style={{ maxWidth: tab === 'people' ? 1120 : 1440, margin: '0 auto', padding: '24px 24px 80px' }}>
          <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: 'var(--fs-xl)', fontWeight: 700, margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {deptManager && org ? `${deptManager.name} · Department manager · ${org.name}` : org?.name ?? 'Your organization'}
            {membership && !deptManager && <Pill tone={membership.role === 'owner' ? 'ho' : 'muted'}>{ROLE_LABELS[membership.role]}</Pill>}
          </h2>

          {!consoleMode && tabs.length > 1 && <TabBar items={nav} />}

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
            {(tab === 'people' || !org) && invitations.map((inv) => (
              <InvitationCard key={inv.orgId} invitation={inv} alreadyMember={Boolean(membership)} shares={ORG_SHARES} {...(departmentsOn && { viewers: DEPARTMENT_VIEWERS })} />
            ))}

            {!org && invitations.length === 0 && (
              <Panel title="You're not part of an organization">
                <p style={{ fontSize: 'var(--fs-md)', color: 'var(--tx2)', margin: 0, maxWidth: '64ch' }}>
                  Organizations let an enterprise team see every member&apos;s agent fleets in one place. They&apos;re set up
                  by WhiteRoom for enterprise customers — if your company has one, ask its owner to invite you. To start
                  one, contact <a href="mailto:sales@whiteroom.tech" style={{ color: 'var(--brand)' }}>sales@whiteroom.tech</a>.
                </p>
              </Panel>
            )}

            {org && tab === 'people' && (
              <>
                {manager && (
                  <>
                    <OrgSummary org={org} />
                    {org.fleets && (
                      <FleetsPanel
                        fleets={org.fleets}
                        windowDays={org.usageWindowDays}
                        fleetHref={(id) => tabHref('overview', windowDays, { fleet: id })}
                        ownedOnly
                      />
                    )}
                    {departments && (
                      <DepartmentsPanel departments={departments} members={org.members} fleets={org.fleets ?? []} actions={DEPARTMENT_ACTIONS} />
                    )}
                    <MembersPanel
                      members={org.members}
                      viewerId={viewerId}
                      permissions={permissionsFor(membership!.role)}
                      actions={{ add: inviteOrgMember, remove: removeOrgMember, setRole: setOrgMemberRole }}
                      extra={departments && index ? {
                        head: 'Department',
                        cell: (m) => (
                          <DepartmentPicker key={m.userId} member={m} current={index.departmentOf(m.userId)} owned={index.ownedBy(m.userId)}
                            departments={departments} place={DEPARTMENT_ACTIONS.place} />
                        ),
                      } : undefined}
                    />
                    {org.audit && <AuditPanel audit={org.audit} filters />}
                  </>
                )}
                {deptManager && org.fleets && (
                  <FleetsPanel fleets={org.fleets} windowDays={org.usageWindowDays} fleetHref={(id) => tabHref('overview', windowDays, { fleet: id })} ownedOnly />
                )}
                {!manager && <MembersPanel members={org.members} viewerId={viewerId} />}
                <LeavePanel />
              </>
            )}

            {org && tab === 'overview' && data && org.fleets && (
              <OverviewTab key={`${data.fleet}|${agent}`} data={data} agent={agent} orgFleets={org.fleets} members={org.members.filter((m) => m.status === 'active').length} audit={org.audit ?? []} windowDays={windowDays} viewerId={viewerId} consoleMode={consoleMode} activeFleet={activeFleet} v2={overviewV2} />
            )}

            {org && tab === 'controls' && data && org.fleets && (department && (manager || deptManager) && baseline?.departmentsOn && !baseline.failed ? (
              <DepartmentRules key={department} data={baseline} departmentId={department} viewer={deptManager ? 'manager' : role === 'owner' ? 'owner' : 'admin'} fleets={data.fleets} fleetIds={org.fleets.map((f) => f.fleetId)} windowDays={windowDays} />
            ) : (
              <ControlsTab key={String(data.fleet)} data={data} orgFleets={org.fleets} windowDays={windowDays} viewerId={viewerId} consoleMode={consoleMode} activeFleet={activeFleet}
                baseline={baseline && manager ? baseline : null} />
            ))}

            {org && tab === 'risk' && data && org.fleets && (
              <RiskTab key={`${data.fleet}|${show}`} data={data} orgFleets={org.fleets} windowDays={windowDays} show={show} />
            )}
          </div>
        </div>
      </Body>
    </>
  );

  if (consoleMode) {
    return (
      <ConsoleShell orgName={org?.name ?? membership?.orgName ?? null} role={role} department={deptManager?.name ?? null} invitations={invitations.length} nav={org ? nav : undefined}>
        {inner}
      </ConsoleShell>
    );
  }
  return <AppShell>{inner}</AppShell>;
}

const DEPARTMENT_ACTIONS: DepartmentActions = {
  create: createOrgDepartment, rename: renameOrgDepartment, remove: deleteOrgDepartment, place: setOrgMemberDepartment, setManager: setOrgDepartmentManager,
};

function TabBar({ items }: { items: Array<{ href: string; label: string; active: boolean }> }) {
  return (
    <nav aria-label="Organization" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid var(--line)', marginBottom: 20 }}>
      {items.map((t) => (
        <Link
          key={t.label}
          href={t.href}
          aria-current={t.active ? 'page' : undefined}
          style={{
            padding: '9px 14px', marginBottom: -1, fontSize: 'var(--fs-md)', textDecoration: 'none',
            color: t.active ? 'var(--brand)' : 'var(--tx2)', fontWeight: t.active ? 600 : 500,
            borderBottom: `2px solid ${t.active ? 'var(--brand)' : 'transparent'}`,
          }}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

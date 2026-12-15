'use client';

// The org baseline's one-time notice (spec Rev 2, decision O1): a member is
// told their org now sets rules on their fleets. And a department's (department
// managers MVP §3.3): a member is told who manages their department, again
// whenever they're moved to another one. The same pattern as the console's
// notice (useOneTimeNotice).

import { useContext } from 'react';
import Link from 'next/link';
import { Banner, Button, Tag } from '@whiteroom/ui';
import { ROUTES } from '@/lib/routes';
import { OrgBaselineNoticeFor, OrgDepartmentNoticeFor } from '@/lib/org-notice-context';
import { OrgBaselineSourceCtx } from '@/lib/org-baseline-source';
import { dismissOrgDepartmentNotice, readOrgDepartmentNotice, type DepartmentNotice } from '@/lib/org-baseline-notice';
import { forgetNoticeAnswer, useOneTimeNotice } from './useOneTimeNotice';

type Notice = { orgName: string; rules: number };

/** "Northwind Mutual now sets 5 rules on your fleets. …" */
export const baselineNoticeText = (n: Notice) =>
  `${n.orgName} now sets ${n.rules} ${n.rules === 1 ? 'rule' : 'rules'} on your fleets. They're marked Org. You can still add stricter rules of your own.`;

export function OrgBaselineNotice(props: { read?: () => Promise<Notice | 'none' | null>; dismiss?: () => Promise<boolean> }) {
  const source = useContext(OrgBaselineSourceCtx);
  const [notice, gotIt] = useOneTimeNotice('baseline', useContext(OrgBaselineNoticeFor), props.read ?? source.readNotice, props.dismiss ?? source.dismissNotice);
  if (!notice) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner
        variant="info"
        icon="lock"
        actions={(
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <Link href={`${ROUTES.organization}?tab=people`} style={{ color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>Leave organization</Link>
            <Button variant="primary" size={32} onClick={gotIt}>Got it</Button>
          </span>
        )}
      >
        <span style={{ marginRight: 8, verticalAlign: 'middle' }}><Tag tone="org">Org</Tag></span>
        {baselineNoticeText(notice)}
      </Banner>
    </div>
  );
}

/** "Dana Lee manages Claims, your department." */
export function departmentNoticeHead(n: DepartmentNotice): string {
  const who = n.managers.length === 1 ? `${n.managers[0]} manages` : `${n.managers.slice(0, -1).join(', ')} and ${n.managers[n.managers.length - 1]} manage`;
  return `${who} ${n.department}, your department.`;
}

export function OrgDepartmentNotice({ read = readOrgDepartmentNotice, dismiss = dismissOrgDepartmentNotice }: { read?: typeof readOrgDepartmentNotice; dismiss?: typeof dismissOrgDepartmentNotice }) {
  const [notice, gotIt] = useOneTimeNotice('department', useContext(OrgDepartmentNoticeFor), read, dismiss);
  if (!notice) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="primary" size={32} onClick={gotIt}>Got it</Button>}>
        <b>{departmentNoticeHead(notice)}</b> They can see your fleets and set rules on them. Their rules are marked <Tag tone="brand">{notice.department}</Tag>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgBaselineNoticeForTest() { forgetNoticeAnswer('baseline'); forgetNoticeAnswer('department'); }

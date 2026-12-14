'use client';

// The org baseline's one-time notice (spec Rev 2, decision O1): a member is
// told their org now sets rules on their fleets. The same pattern as the
// console's notice (OrgConsoleNotice): asked once per page load, 'none' kept
// for the tab's session, and gone for good once Got it reaches the server.

import { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, Tag } from '@whiteroom/ui';
import { ROUTES } from '@/lib/routes';
import { OrgBaselineNoticeFor } from '@/lib/org-notice-context';
import { OrgBaselineSourceCtx } from '@/lib/org-baseline-source';
import { noNoticeThisSession, rememberNoNotice } from '@/lib/org-console-notice-memo';

type Notice = { orgName: string; rules: number };
let answer: { user: string; p: Promise<Notice | null> } | null = null;

/** "Northwind Mutual now sets 5 rules on your fleets. …" */
export const baselineNoticeText = (n: Notice) =>
  `${n.orgName} now sets ${n.rules} ${n.rules === 1 ? 'rule' : 'rules'} on your fleets. They're marked Org. You can still add stricter rules of your own.`;

export function OrgBaselineNotice(props: { read?: () => Promise<Notice | 'none' | null>; dismiss?: () => Promise<boolean> }) {
  const source = useContext(OrgBaselineSourceCtx);
  const read = props.read ?? source.readNotice;
  const dismiss = props.dismiss ?? source.dismissNotice;
  const user = useContext(OrgBaselineNoticeFor);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (!user) return;
    let live = true;
    if (answer?.user !== user) {
      answer = {
        user,
        p: noNoticeThisSession(user, 'baseline') ? Promise.resolve(null) : read().then((n) => {
          if (n === 'none') { rememberNoNotice(user, 'baseline'); return null; }
          return n;
        }, () => null),
      };
    }
    void answer.p.then((n) => { if (live && n) setNotice(n); });
    return () => { live = false; };
  }, [read, user]);
  const gotIt = () => {
    setNotice(null);
    if (!user) return;
    answer = { user, p: Promise.resolve(null) };
    dismiss().then((recorded) => { if (recorded) rememberNoNotice(user, 'baseline'); }, () => {});
  };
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

/** For tests: lets the next mount ask again. */
export function resetOrgBaselineNoticeForTest() { answer = null; }

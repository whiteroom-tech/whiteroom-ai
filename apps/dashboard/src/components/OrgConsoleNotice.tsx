'use client';

// The org console's one-time notice (spec Rev 2, decision O1). Asks once per
// page load whether this member still has it to see (lib/org-console-notice.ts);
// Got it tells the server it was seen, so it doesn't come back.

import { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { dismissOrgConsoleNotice, readOrgConsoleNotice } from '@/lib/org-console-notice';
import { ORG_SHARES } from '@/lib/org-console';
import { ROUTES } from '@/lib/routes';
import { OrgNoticeOn } from '@/lib/org-notice-context';
import { clearNoNoticeMemo, noNoticeThisSession, rememberNoNotice } from '@/lib/org-console-notice-memo';

// One ask per page load, kept for every page after it: the shell mounts again
// on each page, and the notice stays until Got it. The server's 'none' (no
// notice for this member, or the console is off) is also kept for the tab's
// session, until sign-out, so most people are asked once a session.
let answer: Promise<{ orgName: string } | null> | null = null;

export function OrgConsoleNotice({ read = readOrgConsoleNotice, dismiss = dismissOrgConsoleNotice }: { read?: typeof readOrgConsoleNotice; dismiss?: typeof dismissOrgConsoleNotice }) {
  const on = useContext(OrgNoticeOn);
  const [orgName, setOrgName] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    answer ??= noNoticeThisSession() ? Promise.resolve(null) : read().then((n) => {
      if (n === 'none') { rememberNoNotice(); return null; }
      return n;
    }, () => null);
    void answer.then((n) => { if (live && n) setOrgName(n.orgName); });
    return () => { live = false; };
  }, [read, on]);
  // Hidden on every page of this load at once; remembered for the session only
  // once the server has it, so a failed dismiss shows the notice again next load.
  const gotIt = () => {
    setOrgName(null);
    answer = Promise.resolve(null);
    dismiss().then(rememberNoNotice, () => {});
  };
  if (!orgName) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="ghost" onClick={gotIt}>Got it</Button>}>
        {orgName}&apos;s owners and admins can now see {ORG_SHARES}. To stop sharing, <Link href={`${ROUTES.organization}?tab=people`}>leave the organization</Link>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgConsoleNoticeForTest() { answer = null; clearNoNoticeMemo(); }

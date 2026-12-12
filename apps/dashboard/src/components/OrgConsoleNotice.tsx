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
import { OrgNoticeFor } from '@/lib/org-notice-context';
import { clearNoNoticeMemo, noNoticeThisSession, rememberNoNotice } from '@/lib/org-console-notice-memo';

// One ask per page load, kept for every page after it: the shell mounts again
// on each page, and the notice stays until Got it. The server's 'none' (no
// notice for this member, or the console is off) is also kept for the tab's
// session, until sign-out, so most people are asked once a session.
// Kept with the user it was asked for: another account in this tab asks again.
let answer: { user: string; p: Promise<{ orgName: string } | null> } | null = null;

export function OrgConsoleNotice({ read = readOrgConsoleNotice, dismiss = dismissOrgConsoleNotice }: { read?: typeof readOrgConsoleNotice; dismiss?: typeof dismissOrgConsoleNotice }) {
  const user = useContext(OrgNoticeFor);
  const [orgName, setOrgName] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    let live = true;
    if (answer?.user !== user) {
      answer = {
        user,
        p: noNoticeThisSession(user) ? Promise.resolve(null) : read().then((n) => {
          if (n === 'none') { rememberNoNotice(user); return null; }
          return n;
        }, () => null),
      };
    }
    void answer.p.then((n) => { if (live && n) setOrgName(n.orgName); });
    return () => { live = false; };
  }, [read, user]);
  // Hidden on every page of this load at once; remembered for the session only
  // once the server has it, so a failed dismiss shows the notice again next load.
  const gotIt = () => {
    setOrgName(null);
    if (!user) return;
    answer = { user, p: Promise.resolve(null) };
    dismiss().then((recorded) => { if (recorded) rememberNoNotice(user); }, () => {});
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

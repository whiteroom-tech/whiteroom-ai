'use client';

// The org console's one-time notice (spec Rev 2, decision O1). Asks once per
// page load whether this member still has it to see (lib/org-console-notice.ts);
// Got it tells the server it was seen, so it doesn't come back.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { dismissOrgConsoleNotice, readOrgConsoleNotice } from '@/lib/org-console-notice';
import { ORG_SHARES } from '@/lib/org-console';
import { ROUTES } from '@/lib/routes';

// One ask per page load, kept for every page after it: the shell mounts again
// on each page, and the notice stays until Got it. A "none" answer (no notice,
// or the console is off) is also kept for the browser session, so most people
// are asked once a session, not on every full page load.
let answer: Promise<{ orgName: string } | null> | null = null;
const NONE_KEY = 'wr-org-notice-none';
const noneThisSession = () => { try { return sessionStorage.getItem(NONE_KEY) === '1'; } catch { return false; } };
const rememberNone = () => { try { sessionStorage.setItem(NONE_KEY, '1'); } catch { /* storage off: ask again next load */ } };

export function OrgConsoleNotice({ read = readOrgConsoleNotice, dismiss = dismissOrgConsoleNotice }: { read?: typeof readOrgConsoleNotice; dismiss?: typeof dismissOrgConsoleNotice }) {
  const [orgName, setOrgName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    answer ??= noneThisSession() ? Promise.resolve(null) : read().then((n) => { if (!n) rememberNone(); return n; }, () => null);
    void answer.then((n) => { if (live && n) setOrgName(n.orgName); });
    return () => { live = false; };
  }, [read]);
  if (!orgName) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="ghost" onClick={() => { setOrgName(null); answer = Promise.resolve(null); rememberNone(); void dismiss().catch(() => {}); }}>Got it</Button>}>
        {orgName}&apos;s owners and admins can now see {ORG_SHARES}. To stop sharing, <Link href={`${ROUTES.organization}?tab=people`}>leave the organization</Link>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgConsoleNoticeForTest() { answer = null; try { sessionStorage.removeItem(NONE_KEY); } catch { /* none */ } }

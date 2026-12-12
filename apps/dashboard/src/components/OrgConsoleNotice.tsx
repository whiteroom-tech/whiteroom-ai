'use client';

// The org console's one-time notice (spec Rev 2, decision O1). Asks once per
// page load whether this member still has it to see; the server hands it out
// once only (lib/org-console-notice.ts). Closing it only hides it here: it's
// already been taken.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Button } from '@whiteroom/ui';
import { takeOrgConsoleNotice } from '@/lib/org-console-notice';
import { ORG_SHARES } from '@/lib/org-console';
import { ROUTES } from '@/lib/routes';

// One ask per page load: the shell mounts again on each page, and the answer can't change.
let asked = false;

export function OrgConsoleNotice({ take = takeOrgConsoleNotice }: { take?: typeof takeOrgConsoleNotice }) {
  const [orgName, setOrgName] = useState<string | null>(null);
  useEffect(() => {
    if (asked) return;
    asked = true;
    take().then((n) => { if (n) setOrgName(n.orgName); }, () => {});
  }, [take]);
  if (!orgName) return null;
  return (
    <div style={{ padding: '12px 24px 0' }}>
      <Banner variant="info" actions={<Button variant="ghost" onClick={() => setOrgName(null)}>Got it</Button>}>
        {orgName}&apos;s owners and admins can now see {ORG_SHARES}. Nothing else changes.{' '}
        If you&apos;d rather not share this, you can <Link href={`${ROUTES.organization}?tab=people`}>leave the organization</Link>.
      </Banner>
    </div>
  );
}

/** For tests: lets the next mount ask again. */
export function resetOrgConsoleNoticeForTest() { asked = false; }

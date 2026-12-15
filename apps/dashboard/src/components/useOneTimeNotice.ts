'use client';

// What the org's one-time notices (the console's, the org baseline's, a
// department's) share. One ask per page load, kept for every page after it:
// the shell mounts again on each page, and the notice stays until Got it. The
// server's 'none' (no notice for this member, or its flag is off) is also kept
// for the tab's session, until sign-out, so most people are asked once a
// session. Kept with the user it was asked for: another account in this tab
// asks again. Got it hides it on every page of this load at once; it's
// remembered for the session only once the server has it, so a failed dismiss
// shows the notice again next load.

import { useEffect, useState } from 'react';
import { noNoticeThisSession, rememberNoNotice, type NoticeMemo } from '@/lib/org-console-notice-memo';

const answers = new Map<NoticeMemo, { user: string; p: Promise<unknown> }>();

export function useOneTimeNotice<N>(kind: NoticeMemo, user: string | null, read: () => Promise<N | 'none' | null>, dismiss: () => Promise<boolean>): [N | null, () => void] {
  const [notice, setNotice] = useState<N | null>(null);
  useEffect(() => {
    if (!user) return;
    let live = true;
    if (answers.get(kind)?.user !== user) {
      answers.set(kind, {
        user,
        p: noNoticeThisSession(user, kind) ? Promise.resolve(null) : read().then((n) => {
          if (n === 'none') { rememberNoNotice(user, kind); return null; }
          return n;
        }, () => null),
      });
    }
    void (answers.get(kind)!.p as Promise<N | null>).then((n) => { if (live && n) setNotice(n); });
    return () => { live = false; };
  }, [kind, read, user]);
  const gotIt = () => {
    setNotice(null);
    if (!user) return;
    answers.set(kind, { user, p: Promise.resolve(null) });
    dismiss().then((recorded) => { if (recorded) rememberNoNotice(user, kind); }, () => {});
  };
  return [notice, gotIt];
}

/** For tests: lets the next mount of this notice ask again. */
export const forgetNoticeAnswer = (kind: NoticeMemo) => answers.delete(kind);

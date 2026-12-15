// The browser tab's memory that an org notice (the console's, the org
// baseline's or a department's) has nothing to show, so it's asked once a
// session, not on every full page load. Cleared on every sign-out (session-local-state), so the next
// account in this tab is asked.

import { safeSessionGet, safeSessionRemove, safeSessionSet } from '@/lib/safe-storage';

export type NoticeMemo = 'console' | 'baseline' | 'department';
const KEYS: Record<NoticeMemo, string> = { console: 'wr-org-notice-none', baseline: 'wr-org-baseline-notice-none', department: 'wr-org-department-notice-none' };

/** Remembered with the user it was for: another account in this tab is asked. */
export const noNoticeThisSession = (user: string, kind: NoticeMemo = 'console'): boolean => safeSessionGet(KEYS[kind]) === user;
export const rememberNoNotice = (user: string, kind: NoticeMemo = 'console'): void => safeSessionSet(KEYS[kind], user);
export const clearNoNoticeMemo = (): void => { for (const k of Object.values(KEYS)) safeSessionRemove(k); };

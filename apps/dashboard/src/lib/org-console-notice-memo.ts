// The browser tab's memory that the org console notice has nothing to show,
// so it's asked once a session, not on every full page load. Cleared on every
// sign-out (session-local-state), so the next account in this tab is asked.

import { safeSessionGet, safeSessionRemove, safeSessionSet } from '@/lib/safe-storage';

const KEY = 'wr-org-notice-none';

/** Remembered with the user it was for: another account in this tab is asked. */
export const noNoticeThisSession = (user: string): boolean => safeSessionGet(KEY) === user;
export const rememberNoNotice = (user: string): void => safeSessionSet(KEY, user);
export const clearNoNoticeMemo = (): void => safeSessionRemove(KEY);

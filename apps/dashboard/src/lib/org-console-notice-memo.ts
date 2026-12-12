// The browser tab's memory that the org console notice has nothing to show,
// so it's asked once a session, not on every full page load. Cleared on every
// sign-out (session-local-state), so the next account in this tab is asked.

import { safeSessionGet, safeSessionRemove, safeSessionSet } from '@/lib/safe-storage';

const KEY = 'wr-org-notice-none';

export const noNoticeThisSession = (): boolean => safeSessionGet(KEY) === '1';
export const rememberNoNotice = (): void => safeSessionSet(KEY, '1');
export const clearNoNoticeMemo = (): void => safeSessionRemove(KEY);

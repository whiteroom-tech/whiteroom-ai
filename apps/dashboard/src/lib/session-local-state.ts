// What this browser tab keeps from a fleet session that must not outlive it.
// Called on every confirmed sign-out, in whichever tab learns of it: the tab
// that signed out, and every other tab when its session check comes back 401.

import { clearSnapshots } from '@/lib/performance-snapshot';
import { clearDrafts } from '@/lib/controls-draft';
import { clearPackStatus } from '@/lib/pack-status-shared';
import { clearNoNoticeMemo } from '@/lib/org-console-notice-memo';

export function clearSessionLocalState(): void {
  clearSnapshots(); // figures from this session don't outlive it
  clearPackStatus(); // nor a compliance status read for the account that left
  clearDrafts(); // nor unsaved Controls edits (a keyword rule's can hold customer terms)
  clearNoNoticeMemo(); // nor 'no org notice for this account': the next one is asked
}

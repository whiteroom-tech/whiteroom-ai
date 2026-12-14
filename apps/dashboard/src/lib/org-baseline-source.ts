'use client';

// Where the fleet side of org baseline rules reads from: the server actions,
// unless a page stands them in (the /dev/controls preview, tests). The view
// says whether the feature is on and which org sets the rules; the page shares
// it below with OrgBaselineViewCtx (lib/org-baseline-shown, which imports no
// server code), so the rows, editor and history lines read one answer.

import { createContext } from 'react';
import { readOrgBaselineView, type OrgBaselineView } from '@/lib/org-baseline-view';
import { dismissOrgBaselineNotice, readOrgBaselineNotice } from '@/lib/org-baseline-notice';

export interface OrgBaselineSource {
  /** `actorIds`: the accounts the fleet's history names, to label its org changes. */
  view: (fleetId: string, actorIds: string[]) => Promise<OrgBaselineView>;
  readNotice: typeof readOrgBaselineNotice;
  dismissNotice: typeof dismissOrgBaselineNotice;
}

export const OrgBaselineSourceCtx = createContext<OrgBaselineSource>({
  view: readOrgBaselineView,
  readNotice: readOrgBaselineNotice,
  dismissNotice: dismissOrgBaselineNotice,
});

export { OrgBaselineViewCtx, type OrgBaselineShown } from '@/lib/org-baseline-shown';
export type { OrgBaselineView };

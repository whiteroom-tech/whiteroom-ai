'use client';

// Who the org notices may be asked for: the signed-in user's id when the org
// console (OrgNoticeFor) or the org baseline (OrgBaselineNoticeFor) is on,
// else null. Set by the root layout on the server, so with a flag off no page
// costs a request, and a cached answer is never used for another account.

import { createContext } from 'react';

export const OrgNoticeFor = createContext<string | null>(null);
export const OrgBaselineNoticeFor = createContext<string | null>(null);
/** The signed-in user's id when departments are on (WR_ORG_DEPARTMENTS with the org baseline), for the department notice. */
export const OrgDepartmentNoticeFor = createContext<string | null>(null);

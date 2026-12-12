'use client';

// Who the org console notice may be asked for: the signed-in user's id when
// the console flag is on, else null. Set by the root layout on the server, so
// with the flag off no page costs a request, and a cached answer is never
// used for another account.

import { createContext } from 'react';

export const OrgNoticeFor = createContext<string | null>(null);

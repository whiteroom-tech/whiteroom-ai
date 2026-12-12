'use client';

// Whether the org console notice may be asked for at all: the console flag is
// on and someone is signed in. Set by the root layout on the server, so with
// the flag off no page costs a request for it.

import { createContext } from 'react';

export const OrgNoticeOn = createContext(false);

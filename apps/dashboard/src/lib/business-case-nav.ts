'use client';

import { createContext } from 'react';

/** Whether the sidebar offers Business case (WR_ROI_NAV with the planner on). Set by the root layout from the server flag. */
export const BusinessCaseOn = createContext(false);

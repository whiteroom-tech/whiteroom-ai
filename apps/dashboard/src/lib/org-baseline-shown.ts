'use client';

// What the Controls page knows about org baseline rules, shared with its rows,
// editor and history lines. Apart from lib/org-baseline-source so components
// that only read it never load the server actions.

import { createContext } from 'react';

export interface OrgBaselineShown {
  on: boolean;
  /** The organization that sets the fleet's org rules; null when unknown. */
  orgName: string | null;
  /** How the history lines name each account that made an org sync on this fleet (lib/org-baseline-view). */
  labels: Readonly<Record<string, string>>;
  /** The ids of the fleet's rules set by the org (orgRuleId), for the history lines. */
  orgRuleIds: ReadonlySet<string>;
}
/** Null outside the Controls page, or with the feature off. */
export const OrgBaselineViewCtx = createContext<OrgBaselineShown | null>(null);

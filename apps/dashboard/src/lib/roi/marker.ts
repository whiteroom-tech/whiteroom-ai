// The business case row in Performance → Cost (Agent ROI MVP spec Rev 2.0 §6): what the page's
// server component reads once and hands down with the initial view, so the row itself never
// fetches (T10). Types only, so the row stays light; headline.ts writes the line on the server.
// A headline only: the plan's inputs never leave the server through this.

/** What the row shows; the row switches on `kind`. */
export type BusinessCaseMarker =
  /** The planner is on and the person has no business case yet: the quiet invitation. */
  | { kind: 'none' }
  /** Their most recently saved business case: its expected scenario's headline. */
  | { kind: 'plan'; id: string; title: string; line: string; tag: BusinessCaseTag | null }
  /**
   * A business case tracking the fleet on screen (monthly actuals): the month that can be
   * recorded now, as recorded ("Nov: $7.45 per accepted case (plan $7.45)") or "Nov not recorded
   * yet". Falling quality and partial cost lead.
   */
  | { kind: 'linked'; id: string; title: string; line: string; tag: BusinessCaseTag | null };

export type BusinessCaseTag = 'review_quality';

export const BUSINESS_CASE_TAG_LABEL: Record<BusinessCaseTag, string> = { review_quality: 'Review quality' };

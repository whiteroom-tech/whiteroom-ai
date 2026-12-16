// The business case planner (Agent ROI MVP spec Rev 2.0 §13): behind WR_ROI_PLANNER, off by
// default. Every planner page and route answers 404 while it is off. Turn it on only in a
// region where sign-up is public Free (§4.6): elsewhere a new visitor would sign up into a
// trial, so the planner stays off there whatever the flag says. Read on the server only.
import { freePlanMode } from '@/lib/plans';

export function roiPlannerOn(): boolean {
  return process.env.WR_ROI_PLANNER === 'on' && freePlanMode() === 'public';
}

/**
 * Links to the business case from the app (the sidebar item and Sandbox's "My business cases"):
 * behind WR_ROI_NAV, off by default, and only where the planner itself is on. Off, the pages still
 * answer at their address, but nothing in the app points to them. Read on the server only.
 */
export function roiNavOn(): boolean {
  return process.env.WR_ROI_NAV === 'on' && roiPlannerOn();
}

/**
 * Monthly actuals (§6, §13 `roi_actuals`): linking a business case to a fleet, recording a
 * month and the Actuals report, behind WR_ROI_ACTUALS, off by default, and only where the
 * planner itself is on. Its own flag so new links can be stopped on a rollback while saved
 * plans keep working. Read on the server only.
 */
export function roiActualsOn(): boolean {
  return process.env.WR_ROI_ACTUALS === 'on' && roiPlannerOn();
}

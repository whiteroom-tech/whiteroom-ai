// The business case planner (Agent ROI MVP spec Rev 2.0 §13): behind WR_ROI_PLANNER, off by
// default. Every planner page and route answers 404 while it is off. Turn it on only in a
// region where sign-up is public Free (§4.6): elsewhere a new visitor would sign up into a
// trial, so the planner stays off there whatever the flag says. Read on the server only.
import { freePlanMode } from '@/lib/plans';

export function roiPlannerOn(): boolean {
  return process.env.WR_ROI_PLANNER === 'on' && freePlanMode() === 'public';
}

/**
 * The business case row in Performance → Cost (§6, §13 `roi_perf_line`): behind
 * WR_ROI_PERF_LINE, off by default, and only where the planner itself is on. Its own flag so
 * it can be hidden first on a rollback, before Save and the planner. Read on the server only.
 */
export function roiPerfLineOn(): boolean {
  return process.env.WR_ROI_PERF_LINE === 'on' && roiPlannerOn();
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

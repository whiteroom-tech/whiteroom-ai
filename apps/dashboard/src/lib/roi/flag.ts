// The business case planner (Agent ROI MVP spec Rev 2.0 §13): behind WR_ROI_PLANNER, off by
// default. Every planner page and route answers 404 while it is off. Turn it on only in a
// region where sign-up is public Free (§4.6). Read on the server only.
export function roiPlannerOn(): boolean {
  return process.env.WR_ROI_PLANNER === 'on';
}

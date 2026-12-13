// Org baseline rules (spec Rev 2, §6): behind WR_ORG_BASELINE, on in staging
// first, prod on Rashad's go. Its own module so anything can ask without
// loading the sync. Read on the server only.
export function orgBaselineOn(): boolean {
  return process.env.WR_ORG_BASELINE === 'on';
}

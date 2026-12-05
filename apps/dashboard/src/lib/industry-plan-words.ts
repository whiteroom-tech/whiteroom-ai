// Industry checks and sign-off are on the Teams plan (build spec Rev 10, D5).
// The words and the plans, for the server gate and the pages. A plain module:
// no server-only imports. The Sandbox industry test and "Start a review" stay
// free on every plan; opening the review needs Teams.

import { PLANS, type PlanId } from '@/lib/plans';
import { ROUTES } from '@/lib/routes';

/** The plans with Industry checks, reviews and sign-off: Teams (`pro`) and above. */
export const INDUSTRY_PLANS: readonly PlanId[] = ['pro', 'enterprise'];

/** The engine-style reason code the dashboard's gate answers with. */
export const PLAN_REQUIRED = 'plan_required';

/** The one line shown below Teams. */
export const INDUSTRY_PLAN_LINE = `Industry checks and sign-off are on the ${PLANS.pro.name} plan.`;
/** A reviewer can't change the owner's plan: they're told whose it is. */
export const INDUSTRY_PLAN_LINE_REVIEWER = `Industry checks and sign-off need the fleet owner to be on the ${PLANS.pro.name} plan.`;

/** Where the owner picks a plan (the existing "Choose a plan" link). */
export const PLAN_HREF = `${ROUTES.settings}#plan`;

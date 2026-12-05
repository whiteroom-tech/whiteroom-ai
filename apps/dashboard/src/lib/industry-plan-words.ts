// Industry checks and sign-off are on the Individual plan and above (D5,
// moved from Teams to Individual on Dec 5 so it is easy to demo).
// The words and the plans, for the server gate and the pages. A plain module:
// no server-only imports. The Sandbox industry test and "Start a review" stay
// free on every plan; opening the review needs Individual or above.

import { PLANS, type PlanId } from '@/lib/plans';
import { ROUTES } from '@/lib/routes';

/** The plans with Industry checks, reviews and sign-off: Individual (`starter`) and above. Free and Suspended aren't. */
export const INDUSTRY_PLANS: readonly PlanId[] = ['starter', 'pro', 'enterprise'];

/** The engine-style reason code the dashboard's gate answers with. */
export const PLAN_REQUIRED = 'plan_required';

/** The one line shown below Individual. */
export const INDUSTRY_PLAN_LINE = `Industry checks and sign-off are on the ${PLANS.starter.name} plan.`;
/** A reviewer can't change the owner's plan: they're told whose it is. */
export const INDUSTRY_PLAN_LINE_REVIEWER = `Industry checks and sign-off need the fleet owner to be on the ${PLANS.starter.name} plan.`;

/** Where the owner picks a plan (the existing "Choose a plan" link). */
export const PLAN_HREF = `${ROUTES.settings}#plan`;

'use server';

// The fleet's Controls page, after it has its rules: puts the org's rules
// right on this fleet when they differ from what the engine has (spec §5.3,
// self-heal). Only for the fleet's owner, with their own stored credential.
// Kept in its own file: the Controls page imports it, and a 'use server'
// module's exports are named in the bundle of whatever imports it.

import { auth } from '@/auth';
import { fleetOwners } from '@/lib/control-auth';
import { healOrgFleet, type EngineOrgRule } from '@/lib/org-baseline-sync';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { validFleetId } from '@/lib/org-baseline-params';

const MAX_RULES = 20;

/** The engine's org rules as the page sent them: kept only when they have the shape compared. */
function engineRules(raw: unknown): EngineOrgRule[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_RULES) return null;
  const out: EngineOrgRule[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || typeof (r as EngineOrgRule).orgRuleId !== 'string') return null;
    const { orgRuleId, mode, response, alsoNotify, params } = r as EngineOrgRule;
    out.push({ orgRuleId, mode, response, alsoNotify, params });
  }
  return out;
}

/**
 * True when a sync changed the fleet, so the page reloads its rules. The page
 * sends the org rules it was given (governance_list, orgRuleId set); a page
 * that sent something else only causes a sync, which is safe to repeat.
 * Never throws; a no-op with WR_ORG_BASELINE off.
 */
export async function checkOrgRules(fleetId: unknown, rules: unknown): Promise<boolean> {
  if (!orgBaselineOn()) return false;
  try {
    const userId = (await auth())?.user?.id;
    const engine = engineRules(rules);
    if (!userId || !validFleetId(fleetId) || !engine) return false;
    if ((await fleetOwners([fleetId])).get(fleetId) !== userId) return false;
    return await healOrgFleet(userId, fleetId, engine);
  } catch {
    // The session and owner reads can fail; healOrgFleet itself never throws.
    return false;
  }
}

// An org rule's "When enforced" choices and its default: the fleet's Controls
// page's own lists (controls-view), so an org rule never holds a response a
// fleet rule can't. Its own module: org-baseline-params.ts is loaded by browser
// code that has no use for the Controls page's lists.
import { responseChoices } from '@/lib/controls-view';
import { isOrgRuleType, type OrgRuleType } from '@/lib/org-baseline-params';
import type { GovernanceResponse } from '@/lib/whiteroom/types';

export const allowedResponses = (t: OrgRuleType): GovernanceResponse[] => responseChoices(true, t);

/**
 * The response a rule acts with when it has none (the engine's DEFAULT_RESPONSE):
 * Block, or for a type that can't block (Repeated blocks) its first choice, Pause.
 */
export function defaultResponse(t: string): GovernanceResponse {
  if (!isOrgRuleType(t)) return 'block';
  const allowed = allowedResponses(t);
  return allowed.includes('block') ? 'block' : allowed[0];
}

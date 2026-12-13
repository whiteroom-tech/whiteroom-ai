import { describe, expect, it } from 'vitest';
import { blockingAllowlist, suggestedAllowlistTarget } from '@/lib/controls-view';
import { knownRulesOnly } from '@/lib/governance';
import type { GovernanceListResult, GovernanceRule } from '@/lib/whiteroom/types';

// Org baseline rules (spec Rev 2, §5.2, acceptance 4): the Controls page's
// suggestions never touch an org rule (orgRuleId); they work on the fleet's
// own rules. And the rule list keeps orgRuleId on its way to the page.

const allowlist = (id: string, mode: GovernanceRule['mode'], orgRuleId?: string): GovernanceRule => ({
  id, fleetId: 'fleet-1', ruleType: 'model_allowlist', params: { allowedModels: ['model-a'] }, mode, appliesTo: 'all',
  version: 1, changedBy: 'user:u-1', changedAt: '2026-12-13T00:00:00Z', ...(orgRuleId && { orgRuleId }),
});

describe('Controls suggestions and org rules', () => {
  it('with only the org’s allowlist, the suggestion has no target: it adds the fleet’s own', () => {
    expect(suggestedAllowlistTarget([allowlist('r-org', 'watch', 'or-1')])).toBeUndefined();
    expect(blockingAllowlist([allowlist('r-org', 'enforce', 'or-1')])).toBeUndefined();
  });

  it('the fleet’s own allowlist is still the one changed, beside the org’s', () => {
    const rules = [allowlist('r-org', 'watch', 'or-1'), allowlist('r-own', 'watch')];
    expect(suggestedAllowlistTarget(rules)?.id).toBe('r-own');
    expect(blockingAllowlist([allowlist('r-org', 'enforce', 'or-1'), allowlist('r-own2', 'enforce')])?.id).toBe('r-own2');
  });

  it('knownRulesOnly keeps orgRuleId, with or without unknown rule types', () => {
    const org = allowlist('r-org', 'watch', 'or-1');
    const base = { rules: [org], history: [], agents: [] } as unknown as GovernanceListResult;
    expect(knownRulesOnly(base).rules[0].orgRuleId).toBe('or-1');
    const mixed = { ...base, rules: [org, { ...org, id: 'r-new', ruleType: 'future_type' }] } as unknown as GovernanceListResult;
    expect(knownRulesOnly(mixed).rules).toEqual([org]);
  });
});

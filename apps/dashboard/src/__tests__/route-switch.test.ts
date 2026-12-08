// Controls › the Model routing switch (lib/route-switch.ts): the fleet's mode
// as one value, and the rule saves that put it in another.
import { describe, it, expect } from 'vitest';
import { agentsAdded, agentsCovered, canTurnOn, planCounts, planSaid, ROUTE_BY_AGENT, SWITCH_MIXED, switchMode, switchSteps } from '@/lib/route-switch';
import type { GovernanceRule, RoutePlan } from '@/lib/whiteroom/types';

const base = { fleetId: 'f1', version: 3, changedBy: 't', changedAt: '2026-11-29T00:00:00Z', response: 'notify' as const };
const route = (id: string, mode: GovernanceRule['mode'], agents: string[], ladder = ['claude-sonnet-4-6', 'claude-haiku-4-5']): GovernanceRule =>
  ({ ...base, id, ruleType: 'model_route', mode, appliesTo: agents, params: { ladder, carefulTools: [] } });
const other: GovernanceRule = { ...base, id: 'cap', ruleType: 'spend_cap', mode: 'enforce', response: 'block', appliesTo: 'all', params: { dailyCap: 5, scope: 'day', unit: 'dollars' } };
const plan: RoutePlan = {
  pairs: [{ requested: 'claude-sonnet-4-6', target: 'claude-haiku-4-5', agents: ['a', 'b'] }, { requested: 'gpt-5.4', target: 'gpt-5.4-mini', agents: ['c'] }],
  noCheaper: [{ agentId: 'd', model: 'claude-haiku-4-5' }], paired: ['e'], idle: ['f'],
};

describe('the fleet’s mode', () => {
  it('is off with no routing rule on, a mode when they agree, and unset when they differ', () => {
    expect(switchMode([other])).toBe('off');
    expect(switchMode([route('r1', 'off', ['a'])])).toBe('off');
    expect(switchMode([route('r1', 'watch', ['a']), route('r2', 'off', ['b'])])).toBe('watch');
    expect(switchMode([route('r1', 'enforce', ['a']), route('r2', 'enforce', ['b'])])).toBe('enforce');
    expect(switchMode([route('r1', 'enforce', ['a']), route('r2', 'watch', ['b'])])).toBeNull();
  });
});

describe('the saves for a mode', () => {
  it('from nothing: one new rule per pair, for that pair’s agents', () => {
    expect(switchSteps('watch', plan, [other])).toEqual([
      { kind: 'create', mode: 'watch', ladder: ['claude-sonnet-4-6', 'claude-haiku-4-5'], agents: ['a', 'b'] },
      { kind: 'create', mode: 'watch', ladder: ['gpt-5.4', 'gpt-5.4-mini'], agents: ['c'] },
    ]);
  });

  it('moves rules that are on, keeps their agents, and adds only agents no rule covers', () => {
    const mine = route('r1', 'watch', ['a']);
    // The rule for the same pair takes agent b as well; a is not added twice. The other pair is new.
    expect(switchSteps('enforce', plan, [mine, other])).toEqual([
      { kind: 'update', rule: mine, mode: 'enforce', agents: ['a', 'b'] },
      { kind: 'create', mode: 'enforce', ladder: ['gpt-5.4', 'gpt-5.4-mini'], agents: ['c'] },
    ]);
  });

  it('a rule already in the mode that gains agents is not sent its mode again', () => {
    const mine = route('r1', 'enforce', ['a']);
    // Sending Enforce to a rule that stopped itself would turn it back on: only the agents go.
    expect(switchSteps('enforce', { ...plan, pairs: [plan.pairs[0]] }, [mine])).toEqual([{ kind: 'update', rule: mine, agents: ['a', 'b'] }]);
  });

  it('never puts an agent on two rules: one on a rule of the owner’s own stays there', () => {
    const own = route('custom', 'watch', ['a', 'c'], ['claude-opus-4-8', 'claude-sonnet-4-6']);
    expect(switchSteps('watch', plan, [own])).toEqual([{ kind: 'create', mode: 'watch', ladder: ['claude-sonnet-4-6', 'claude-haiku-4-5'], agents: ['b'] }]);
  });

  it('brings back a rule for the pair that was off, with its own agents and the ones the engine found, whatever the spelling of its models', () => {
    const was = route('old', 'off', ['a', 'kept'], ['Claude-Sonnet-4-6-20260115', 'claude-haiku-4-5-latest']);
    expect(switchSteps('watch', { ...plan, pairs: [plan.pairs[0]] }, [was])).toEqual([{ kind: 'update', rule: was, mode: 'watch', agents: ['a', 'kept', 'b'] }]);
  });

  it('Off then Watch puts the fleet back as it was: each agent returns to its own rule, with that rule’s settings', () => {
    // Three rules for the same pair, as a fleet set agent by agent has: the engine's plan names the pair once, for all their agents.
    const main = route('main', 'off', ['a', 'b']);
    const careful: GovernanceRule = { ...route('careful', 'off', ['c']), params: { ladder: ['claude-sonnet-4-6', 'claude-haiku-4-5'], carefulTools: ['issue_refund'] } };
    const custom = route('custom', 'off', ['x'], ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5']);
    const all = { ...plan, pairs: [{ requested: 'claude-sonnet-4-6', target: 'claude-haiku-4-5', agents: ['a', 'b', 'c', 'new'] }] };
    expect(switchSteps('watch', all, [main, careful, custom])).toEqual([
      // main takes the one agent no rule had; c stays on the rule with its careful list.
      { kind: 'update', rule: main, mode: 'watch', agents: ['a', 'b', 'new'] },
      { kind: 'update', rule: careful, mode: 'watch' },
      { kind: 'update', rule: custom, mode: 'watch' },
    ]);
    // An agent a rule that is on already covers is left off the returning rule; a rule with no agent left stays off.
    const on = route('on', 'watch', ['x'], ['gpt-5.4', 'gpt-5.4-mini']);
    expect(switchSteps('watch', undefined, [on, route('two', 'off', ['x', 'y'], ['claude-opus-4-8', 'claude-sonnet-4-6'])])).toMatchObject([{ kind: 'update', mode: 'watch', agents: ['y'] }]);
    expect(switchSteps('watch', undefined, [route('on2', 'watch', ['x'], ['gpt-5.4', 'gpt-5.4-mini']), custom])).toEqual([]);
  });

  it('a rule set for every agent is moved as it is: its agents are never rewritten, and nothing is added beside it', () => {
    const wideOn: GovernanceRule = { ...route('wide', 'watch', []), appliesTo: 'all' };
    expect(switchSteps('enforce', plan, [wideOn])).toEqual([{ kind: 'update', rule: wideOn, mode: 'enforce' }]);
    expect(switchSteps('watch', plan, [wideOn])).toEqual([]);
    expect(switchSteps('off', plan, [wideOn])).toEqual([{ kind: 'update', rule: wideOn, mode: 'off' }]);
    // Off, it comes back whole: Off then Watch is a round trip for it too.
    const wideOff: GovernanceRule = { ...wideOn, mode: 'off' };
    expect(switchSteps('watch', plan, [wideOff])).toEqual([{ kind: 'update', rule: wideOff, mode: 'watch' }]);
    expect(canTurnOn(undefined, [wideOff])).toBe(true);
    expect(canTurnOn(undefined, [])).toBe(false);
    expect(canTurnOn({ pairs: [], noCheaper: [], paired: [], idle: ['a'] }, [])).toBe(false);
    expect(canTurnOn(plan, [])).toBe(true);
  });

  it('already in the mode with every agent covered: nothing to save', () => {
    expect(switchSteps('watch', { ...plan, pairs: [plan.pairs[0]] }, [route('r1', 'watch', ['a', 'b'])])).toEqual([]);
  });

  it('Off turns off every routing rule that is on, and touches nothing else', () => {
    const on = route('r1', 'enforce', ['a']), alsoOn = route('r2', 'watch', ['c'], ['gpt-5.4', 'gpt-5.4-mini']), off = route('r3', 'off', ['b']);
    expect(switchSteps('off', plan, [on, alsoOn, off, other])).toEqual([{ kind: 'update', rule: on, mode: 'off' }, { kind: 'update', rule: alsoOn, mode: 'off' }]);
  });

  it('with no plan from the engine, it still moves the owner’s own rules', () => {
    const mine = route('r1', 'watch', ['a']);
    expect(switchSteps('enforce', undefined, [mine])).toEqual([{ kind: 'update', rule: mine, mode: 'enforce' }]);
    expect(switchSteps('watch', undefined, [])).toEqual([]);
  });
});

describe('what it says', () => {
  it('counts the agents the fleet would have on routing, each once, with the ones a rule that was off brings back', () => {
    expect(agentsCovered(plan, [route('r1', 'watch', ['a', 'z'])])).toBe(4);
    expect(agentsCovered(undefined, [route('r1', 'off', ['a'])])).toBe(1);
    expect(agentsCovered(undefined, [])).toBe(0);
  });

  it('says which agents a set of saves would start routing for', () => {
    const mine = route('r1', 'watch', ['a']);
    expect(agentsAdded(switchSteps('watch', plan, [mine]), [mine]).sort()).toEqual(['b', 'c']);
    // In the mode with nothing to add: none.
    expect(agentsAdded(switchSteps('watch', { ...plan, pairs: [plan.pairs[0]] }, [route('r1', 'watch', ['a', 'b'])]), [])).toEqual([]);
  });

  it('says what each pair can do and which agents it can’t place', () => {
    expect(planSaid(plan)).toEqual([
      '2 agents asking for claude-sonnet-4-6 can use claude-haiku-4-5.',
      '1 agent asking for gpt-5.4 can use gpt-5.4-mini.',
      '2 agents have no cheaper model available yet.',
      '1 hasn’t made a call lately, so there’s nothing to go on.',
    ]);
    expect(planSaid(undefined)).toEqual([]);
    expect(planSaid({ pairs: [], noCheaper: [], paired: [], idle: [] })).toEqual(['No agents yet.']);
  });
  it('the same plan as counts, for the closed row’s one line', () => {
    expect(planCounts(plan)).toBe('3 agents have a cheaper model · 2 have none · 1 has no recent calls');
    expect(planCounts({ pairs: [{ requested: 'big-model', target: 'small-model', agents: ['a'] }], noCheaper: [], paired: [], idle: [] })).toBe('1 agent has a cheaper model');
    expect(planCounts({ pairs: [], noCheaper: [{ agentId: 'a', model: 'small-model' }], paired: [], idle: [] })).toBe('0 agents have a cheaper model · 1 has none');
    expect(planCounts({ pairs: [], noCheaper: [], paired: [], idle: [] })).toBe('No agents yet');
  });

  it('the mixed-modes line names the row that lists the agents, not "below"', () => {
    expect(SWITCH_MIXED).toContain(`“${ROUTE_BY_AGENT}”`);
    expect(SWITCH_MIXED).not.toContain('below');
  });
});

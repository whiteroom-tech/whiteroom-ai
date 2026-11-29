// Controls › the Model routing switch (lib/route-switch.ts): the fleet's mode
// as one value, and the rule saves that put it in another.
import { describe, it, expect } from 'vitest';
import { agentsCovered, planSaid, switchMode, switchSteps } from '@/lib/route-switch';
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
    const steps = switchSteps('enforce', plan, [mine, other]);
    // The rule for the same pair takes agent b as well; a is not added twice. The other pair is new.
    expect(steps).toEqual([
      { kind: 'update', rule: mine, mode: 'enforce', agents: ['a', 'b'] },
      { kind: 'create', mode: 'enforce', ladder: ['gpt-5.4', 'gpt-5.4-mini'], agents: ['c'] },
    ]);
  });

  it('never puts an agent on two rules: one on a rule of the owner’s own stays there', () => {
    const own = route('custom', 'watch', ['a', 'c'], ['claude-opus-4-8', 'claude-sonnet-4-6']);
    const steps = switchSteps('watch', plan, [own]);
    expect(steps).toEqual([{ kind: 'create', mode: 'watch', ladder: ['claude-sonnet-4-6', 'claude-haiku-4-5'], agents: ['b'] }]);
    const agents = steps.flatMap((s) => (s.kind === 'create' ? s.agents : s.agents ?? []));
    expect(agents).not.toContain('a');
    expect(agents).not.toContain('c');
  });

  it('brings back a rule for the pair that was off, with the agents the engine found', () => {
    const was = route('old', 'off', ['a', 'gone'], ['Claude-Sonnet-4-6', 'claude-haiku-4-5']);
    expect(switchSteps('watch', { ...plan, pairs: [plan.pairs[0]] }, [was])).toEqual([{ kind: 'update', rule: was, mode: 'watch', agents: ['a', 'b'] }]);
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
  it('counts the agents the switch would cover, each once', () => {
    expect(agentsCovered(plan, [route('r1', 'watch', ['a', 'z'])])).toBe(4);
    expect(agentsCovered(undefined, [route('r1', 'off', ['a'])])).toBe(0);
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
});

/**
 * Controls › Model routing, the one switch: Off · Watch · Enforce for the
 * whole fleet. The engine says which cheaper model each agent can use
 * (governance_list routePlan); this works out the rule saves that put the
 * fleet in the chosen mode. Pure: the page runs the steps.
 */
import type { GovernanceMode, GovernanceRule, ModelRouteParams, RoutePlan } from '@/lib/whiteroom/types';
import { MODE_LABEL } from '@/lib/vocab';
import { plural } from '@/lib/format';

const routing = (rules: readonly GovernanceRule[]) => rules.filter((r) => r.ruleType === 'model_route');
const ids = (r: GovernanceRule) => ((r.params as ModelRouteParams).ladder ?? []).map((e) => (typeof e === 'string' ? e : e.id).toLowerCase());
const named = (r: GovernanceRule): string[] => (Array.isArray(r.appliesTo) ? r.appliesTo : []);

/** The fleet's mode as the switch shows it: off with no routing rule on, a mode when every rule that is on shares it, null when they differ. */
export function switchMode(rules: readonly GovernanceRule[]): GovernanceMode | null {
  const on = routing(rules).filter((r) => r.mode !== 'off');
  if (on.length === 0) return 'off';
  return on.every((r) => r.mode === on[0].mode) ? on[0].mode : null;
}

export type SwitchStep =
  | { kind: 'create'; mode: GovernanceMode; ladder: [string, string]; agents: string[] }
  | { kind: 'update'; rule: GovernanceRule; mode: GovernanceMode; agents?: string[] };

/**
 * The saves that put the fleet in a mode.
 * Off: every routing rule that is on is turned off.
 * Watch or Enforce: rules that are on move to the mode and keep their agents.
 * Then, for each pair the engine found, the agents no rule covers yet join a
 * rule for that pair: one the owner already has (also one that is off), else
 * a new one. An agent is never put on two rules.
 */
export function switchSteps(to: GovernanceMode, plan: RoutePlan | undefined, rules: readonly GovernanceRule[]): SwitchStep[] {
  const all = routing(rules);
  if (to === 'off') return all.filter((r) => r.mode !== 'off').map((rule) => ({ kind: 'update' as const, rule, mode: 'off' as const }));
  const steps: SwitchStep[] = [];
  const taken = new Set<string>();
  const used = new Set<string>();
  // First the rules already on: their agents are spoken for.
  for (const rule of all.filter((r) => r.mode !== 'off')) {
    named(rule).forEach((a) => taken.add(a));
    used.add(rule.id);
    if (rule.mode !== to) steps.push({ kind: 'update', rule, mode: to });
  }
  for (const pair of plan?.pairs ?? []) {
    const agents = pair.agents.filter((a) => !taken.has(a));
    if (agents.length === 0) continue;
    const ladder = [pair.requested.toLowerCase(), pair.target.toLowerCase()];
    const same = (r: GovernanceRule) => { const l = ids(r); return l.length === 2 && l[0] === ladder[0] && l[1] === ladder[1]; };
    // A rule for this pair that is already on takes the new agents; else one that is off comes back with them.
    const live = all.find((r) => r.mode !== 'off' && same(r));
    const idle = all.find((r) => r.mode === 'off' && same(r) && !used.has(r.id));
    if (live) {
      const at = steps.findIndex((s) => s.kind === 'update' && s.rule.id === live.id);
      const step: SwitchStep = { kind: 'update', rule: live, mode: to, agents: [...named(live), ...agents] };
      if (at >= 0) steps[at] = step; else steps.push(step);
    } else if (idle) {
      used.add(idle.id);
      steps.push({ kind: 'update', rule: idle, mode: to, agents });
    } else {
      steps.push({ kind: 'create', mode: to, ladder: [pair.requested, pair.target], agents });
    }
    agents.forEach((a) => taken.add(a));
  }
  return steps;
}

/** How many agents the switch would have on routing in Watch or Enforce: those on a rule already, and those the engine found a pair for. */
export function agentsCovered(plan: RoutePlan | undefined, rules: readonly GovernanceRule[]): number {
  const set = new Set<string>();
  for (const r of routing(rules)) if (r.mode !== 'off') named(r).forEach((a) => set.add(a));
  for (const p of plan?.pairs ?? []) p.agents.forEach((a) => set.add(a));
  return set.size;
}

/** What each mode does, in a line. */
export const SWITCH_SAYS: Record<GovernanceMode, string> = {
  off: 'Every call uses the model the agent asks for.',
  watch: 'Shows what a cheaper model would save. No call changes.',
  enforce: 'Calls that can use a cheaper model are sent to it.',
};
/** When the fleet's routing rules are in different modes. */
export const SWITCH_MIXED = `Your Model routing rules are in different modes. Choose one here to set them all, or edit each rule.`;

/** What routing can do for the fleet's agents, in plain words; '' when the engine sent no plan. */
export function planSaid(plan: RoutePlan | undefined): string[] {
  if (!plan) return [];
  const lines = plan.pairs.map((p) => `${p.agents.length} ${plural(p.agents.length, 'agent')} asking for ${p.requested} can use ${p.target}.`);
  const none = plan.noCheaper.length + plan.paired.length;
  if (none > 0) lines.push(`${none} ${plural(none, 'agent')} ${none === 1 ? 'has' : 'have'} no cheaper model available yet.`);
  if (plan.idle.length > 0) lines.push(`${plan.idle.length} ${plan.idle.length === 1 ? 'hasn’t' : 'haven’t'} made a call lately, so there’s nothing to go on.`);
  if (plan.pairs.length === 0 && none === 0 && plan.idle.length === 0) lines.push('No agents yet.');
  return lines;
}

/** The words on the switch. */
export const switchLabel = (m: GovernanceMode) => MODE_LABEL[m];

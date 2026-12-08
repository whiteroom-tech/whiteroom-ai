/**
 * Controls › Model routing, the one switch: Off · Watch · Enforce for the
 * whole fleet. The engine says which cheaper model each agent can use
 * (governance_list routePlan); this works out the rule saves that put the
 * fleet in the chosen mode. Pure: the page runs the steps.
 */
import type { GovernanceMode, GovernanceRule, ModelRouteParams, RoutePlan } from '@/lib/whiteroom/types';
import { plural } from '@/lib/format';

const routing = (rules: readonly GovernanceRule[]) => rules.filter((r) => r.ruleType === 'model_route');
/** A model id as the engine matches it: case and a dated or "latest" ending don't make it another model. */
const family = (id: string) => id.toLowerCase().replace(/-(\d{8}|latest)$/, '');
const ids = (r: GovernanceRule) => ((r.params as ModelRouteParams).ladder ?? []).map((e) => family(typeof e === 'string' ? e : e.id));
const named = (r: GovernanceRule): string[] => (Array.isArray(r.appliesTo) ? r.appliesTo : []);
/** A rule set for every agent. The engine has a routing rule name its agents, so one like this is from before that: it is moved between modes as it is, and its agents are never rewritten. */
const everyone = (r: GovernanceRule) => r.appliesTo === 'all';

/** The fleet's mode as the switch shows it: off with no routing rule on, a mode when every rule that is on shares it, null when they differ. */
export function switchMode(rules: readonly GovernanceRule[]): GovernanceMode | null {
  const on = routing(rules).filter((r) => r.mode !== 'off');
  if (on.length === 0) return 'off';
  return on.every((r) => r.mode === on[0].mode) ? on[0].mode : null;
}

/** One save. An update names only what changes: a rule already in the mode is not sent its mode again. */
export type SwitchStep =
  | { kind: 'create'; mode: GovernanceMode; ladder: [string, string]; agents: string[] }
  | { kind: 'update'; rule: GovernanceRule; mode?: GovernanceMode; agents?: string[] };

/**
 * The saves that put the fleet in a mode.
 * Off: every routing rule that is on is turned off. None is removed.
 * Watch or Enforce, in this order, never putting an agent on two rules:
 * 1. Rules that are on move to the mode and keep their agents.
 * 2. Every rule that was off comes back with its own agents (less any a rule
 *    before it covers), so each agent returns to the rule, and the settings,
 *    it had. Off then Watch or Enforce puts the fleet back as it was.
 * 3. For each pair the engine found, the agents still on no rule join a rule
 *    for that pair: one from the steps above, else a new one.
 */
export function switchSteps(to: GovernanceMode, plan: RoutePlan | undefined, rules: readonly GovernanceRule[]): SwitchStep[] {
  const all = routing(rules);
  if (to === 'off') return all.filter((r) => r.mode !== 'off').map((rule) => ({ kind: 'update' as const, rule, mode: 'off' as const }));
  const creates: SwitchStep[] = [];
  const updates = new Map<string, { rule: GovernanceRule; mode?: GovernanceMode; agents?: string[] }>();
  // The agents each rule will have once the steps are saved, for the rules that will be on.
  const live = new Map<string, string[]>();
  const taken = new Set<string>();
  const take = (agents: readonly string[]) => agents.forEach((a) => taken.add(a));
  const free = (agents: readonly string[]) => agents.filter((a) => !taken.has(a));
  const moved = () => [...updates.values()].map((u) => ({ kind: 'update' as const, ...u }));
  for (const rule of all.filter((r) => r.mode !== 'off')) {
    take(named(rule));
    live.set(rule.id, named(rule));
    if (rule.mode !== to) updates.set(rule.id, { rule, mode: to });
  }
  // A rule for every agent that is on, or coming back, already covers them all: nothing is added beside it.
  if (all.some((r) => r.mode !== 'off' && everyone(r))) return moved();
  const wide = all.find((r) => r.mode === 'off' && everyone(r));
  if (wide && taken.size === 0) { updates.set(wide.id, { rule: wide, mode: to }); return moved(); }
  for (const rule of all.filter((r) => r.mode === 'off' && !everyone(r))) {
    const own = free(named(rule));
    if (own.length === 0) continue;
    updates.set(rule.id, { rule, mode: to, ...(own.length !== named(rule).length && { agents: own }) });
    live.set(rule.id, own);
    take(own);
  }
  for (const pair of plan?.pairs ?? []) {
    const agents = free(pair.agents);
    if (agents.length === 0) continue;
    const ladder = [family(pair.requested), family(pair.target)];
    const same = (r: GovernanceRule) => { const l = ids(r); return l.length === 2 && l[0] === ladder[0] && l[1] === ladder[1]; };
    const home = all.find((r) => live.has(r.id) && same(r)) ?? all.find((r) => !everyone(r) && same(r));
    if (home) {
      const joined = [...(live.get(home.id) ?? []), ...agents];
      // A rule that had no agent of its own left is turned on for these; one already coming back or on only gains them.
      updates.set(home.id, { ...(updates.get(home.id) ?? (home.mode === to ? { rule: home } : { rule: home, mode: to })), agents: joined });
      live.set(home.id, joined);
    } else {
      creates.push({ kind: 'create', mode: to, ladder: [pair.requested, pair.target], agents });
    }
    take(agents);
  }
  return [...moved(), ...creates];
}

/** The agents a set of saves would start routing for: named on a step, and on no rule that is on today. */
export function agentsAdded(steps: readonly SwitchStep[], rules: readonly GovernanceRule[]): string[] {
  const on = new Set(routing(rules).filter((r) => r.mode !== 'off').flatMap(named));
  const out = new Set<string>();
  for (const s of steps) for (const a of s.kind === 'create' ? s.agents : s.agents ?? (s.rule.mode === 'off' ? named(s.rule) : [])) if (!on.has(a)) out.add(a);
  return [...out];
}

/** Whether there is anything for Watch or Enforce to turn on: a rule of the owner's, on or off, or an agent the engine found a pair for. */
export function canTurnOn(plan: RoutePlan | undefined, rules: readonly GovernanceRule[]): boolean {
  return routing(rules).length > 0 || (plan?.pairs ?? []).some((p) => p.agents.length > 0);
}

/** How many agents the fleet would have on routing once it is turned on: those on a rule that is on, and those the saves would add. */
export function agentsCovered(plan: RoutePlan | undefined, rules: readonly GovernanceRule[]): number {
  const on = new Set(routing(rules).filter((r) => r.mode !== 'off').flatMap(named));
  for (const a of agentsAdded(switchSteps('watch', plan, rules), rules)) on.add(a);
  return on.size;
}

/** What each mode does, in a line. */
export const SWITCH_SAYS: Record<GovernanceMode, string> = {
  off: 'Every call uses the model the agent asks for.',
  watch: 'Shows what a cheaper model would save. No call changes.',
  enforce: 'Calls that can use a cheaper model are sent to it.',
};
/** Under Off, when the fleet has routing rules: turning it off removed nothing. */
export const SWITCH_KEPT = 'Your Model routing rules are kept, turned off.';
/** The closed row under Fleet settings that holds what routing can do, agent by agent. */
export const ROUTE_BY_AGENT = 'Model routing, by agent';
/** When the fleet's routing rules are in different modes. */
export const SWITCH_MIXED = `Your Model routing rules are in different modes. Choosing one here sets them all, and adds the agents in “${ROUTE_BY_AGENT}” that have none.`;
/** The same with no plan from the engine: there is no by-agent row to name, and no agent to add. */
export const SWITCH_MIXED_NO_PLAN = 'Your Model routing rules are in different modes. Choosing one here sets them all.';

/** What routing can do for the fleet's agents, in plain words; none when the engine sent no plan. */
export function planSaid(plan: RoutePlan | undefined): string[] {
  if (!plan) return [];
  const lines = plan.pairs.map((p) => `${p.agents.length} ${plural(p.agents.length, 'agent')} asking for ${p.requested} can use ${p.target}.`);
  const none = plan.noCheaper.length + plan.paired.length;
  if (none > 0) lines.push(`${none} ${plural(none, 'agent')} ${none === 1 ? 'has' : 'have'} no cheaper model available yet.`);
  if (plan.idle.length > 0) lines.push(`${plan.idle.length} ${plan.idle.length === 1 ? 'hasn’t' : 'haven’t'} made a call lately, so there’s nothing to go on.`);
  if (plan.pairs.length === 0 && none === 0 && plan.idle.length === 0) lines.push('No agents yet.');
  return lines;
}

/** The same plan as counts, for a closed row's summary: agents with a cheaper model, with none, and with no recent calls. */
export function planCounts(plan: RoutePlan): string {
  const cheaper = plan.pairs.reduce((n, p) => n + p.agents.length, 0);
  const none = plan.noCheaper.length + plan.paired.length;
  const idle = plan.idle.length;
  if (cheaper === 0 && none === 0 && idle === 0) return 'No agents yet';
  return [
    `${cheaper} ${plural(cheaper, 'agent has', 'agents have')} a cheaper model`,
    ...(none > 0 ? [`${none} ${plural(none, 'has', 'have')} none`] : []),
    ...(idle > 0 ? [`${idle} ${plural(idle, 'has', 'have')} no recent calls`] : []),
  ].join(' · ');
}

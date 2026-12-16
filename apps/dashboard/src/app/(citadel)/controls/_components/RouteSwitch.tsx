'use client';

/**
 * Controls › Fleet settings › Model routing: one switch for the whole fleet,
 * Off · Watch · Enforce. Turning it on needs no model list: the engine says
 * which cheaper model each agent can use, and the page saves the rules from
 * that. The per-agent rules stay where they are, for anyone who wants to set
 * them by hand. What routing can do agent by agent is the closed row
 * "Model routing, by agent" (RouteByAgent), from the same plan.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@whiteroom/ui';
import type { GovernanceMode, GovernanceRule, RoutePlan } from '@/lib/whiteroom/types';
import { RULE_LABELS } from '@/lib/governance';
import { MODE_LABEL } from '@/lib/vocab';
import { plural } from '@/lib/format';
import { agentsAdded, agentsCovered, canTurnOn, planSaid, switchMode, switchSteps, SWITCH_KEPT, SWITCH_MIXED, SWITCH_MIXED_NO_PLAN, SWITCH_SAYS } from '@/lib/route-switch';
import css from './settings.module.css';

export function RouteSwitch({ rules, plan, routeEnforce, busy, onSwitch, onChoose }: {
  rules: GovernanceRule[];
  /** What routing can do for the fleet's agents; undefined from an engine that doesn't say. */
  plan: RoutePlan | undefined;
  /** Whether Enforce is offered to this fleet. */
  routeEnforce: boolean;
  /** A save is under way: the switch waits. */
  busy: boolean;
  onSwitch: (mode: GovernanceMode) => void;
  /** Opens the place where routing is set agent by agent. */
  onChoose: () => void;
}) {
  const mode = switchMode(rules);
  // Enforce changes which model answers: asked once more, with how many agents it is for.
  const [confirming, setConfirming] = useState<number | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming !== null) confirm.current?.focus(); }, [confirming]);
  const covered = agentsCovered(plan, rules);
  // Nothing to turn on: no rule of the owner's and no agent with a cheaper model.
  const nothing = !canTurnOn(plan, rules);
  // A rule for every agent has no list to count.
  const forAll = rules.some((r) => r.ruleType === 'model_route' && r.appliesTo === 'all');
  const hasRules = rules.some((r) => r.ruleType === 'model_route');
  // In a mode already, with agents the saves would still add: ones that showed up since, or a save that didn't finish.
  const more = mode && mode !== 'off' ? agentsAdded(switchSteps(mode, plan, rules), rules).length : 0;
  const modes: GovernanceMode[] = routeEnforce || mode === 'enforce' ? ['off', 'watch', 'enforce'] : ['off', 'watch'];
  const choose = (m: GovernanceMode, agents: number) => {
    if (m === 'enforce') { setConfirming(agents); return; }
    setConfirming(null);
    onSwitch(m);
  };
  return (
    <div className={css.row} role="group" aria-label={RULE_LABELS.model_route}>
      <div className={css.what}>
        {/* The mode is the setting's own, now: never a count of what happened in a range. */}
        <h3 className={css.name}>{RULE_LABELS.model_route} <span className={css.now}>· now {routeNowWord(mode)}</span></h3>
        <p className="ctl-cap" style={{ margin: 0 }}>{mode ? SWITCH_SAYS[mode] : plan ? SWITCH_MIXED : SWITCH_MIXED_NO_PLAN}{mode === 'off' && hasRules && ` ${SWITCH_KEPT}`}</p>
        {confirming !== null && (
          <div className="ctl-warnbox" role="alert" style={{ margin: 0 }}>
            <p style={{ margin: '0 0 8px' }}>Send calls to a cheaper model for {forAll ? 'your agents' : `${confirming} ${plural(confirming, 'agent')}`}? Some of their jobs stay on the model they asked for, so the saving can be measured. A call goes back to that model if the cheaper one can’t take it.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button ref={confirm} variant="primary" size={28} disabled={busy} onClick={() => { setConfirming(null); onSwitch('enforce'); }}>Turn on Enforce</Button>
              <Button variant="ghost" size={28} onClick={() => setConfirming(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {more > 0 && mode && confirming === null && (
          <p style={{ margin: 0 }}>
            <span className="ctl-cap">{more} more {plural(more, 'agent')} can be added. </span>
            <Button size={28} disabled={busy} onClick={() => choose(mode, more)}>Add {more === 1 ? 'it' : 'them'} in {MODE_LABEL[mode]}</Button>
          </p>
        )}
        <p style={{ margin: 0 }}><Button variant="ghost" size={28} onClick={onChoose}>Choose agents and models</Button></p>
      </div>
      {/* Plain buttons, each one a choice that saves: arrow keys move between them and change nothing. */}
      <div className={css.switch} role="group" aria-label={`${RULE_LABELS.model_route} for every agent`}>
        {modes.map((m) => (
          <Button key={m} size={28} variant={m === mode ? 'primary' : 'ghost'} aria-pressed={m === mode} data-route-mode={m}
            disabled={busy || m === mode || (m !== 'off' && nothing)} onClick={() => choose(m, covered)}>{MODE_LABEL[m]}</Button>
        ))}
      </div>
    </div>
  );
}

/** The word the switch shows for its mode now: the mode, or Mixed when its rules are in different modes. Its closed row says the same. */
export function routeNowWord(mode: GovernanceMode | null): string {
  return mode ? MODE_LABEL[mode] : 'Mixed';
}

/** The body of "Model routing, by agent": what each group of agents asks for and the cheaper model it can use, in the plan's own words. */
export function RouteByAgent({ plan }: { plan: RoutePlan }) {
  return <div className={css.body}>{planSaid(plan).map((line) => <p key={line} className="ctl-cap">{line}</p>)}</div>;
}

'use client';

/**
 * Controls › Model routing: one switch for the whole fleet, Off · Watch ·
 * Enforce. Turning it on needs no model list: the engine says which cheaper
 * model each agent can use, and the page saves the rules from that. The
 * per-agent rules stay where they are, for anyone who wants to set them by hand.
 */
import { useState } from 'react';
import { Button, SegmentedControl } from '@whiteroom/ui';
import type { GovernanceMode, GovernanceRule, RoutePlan } from '@/lib/whiteroom/types';
import { RULE_LABELS } from '@/lib/governance';
import { plural } from '@/lib/format';
import { agentsCovered, planSaid, switchLabel, switchMode, SWITCH_MIXED, SWITCH_SAYS } from '@/lib/route-switch';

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
  // Enforce changes which model answers: asked once more before it is turned on.
  const [confirming, setConfirming] = useState(false);
  const covered = agentsCovered(plan, rules);
  // Nothing to turn on: no rule of the owner's and no agent with a cheaper model.
  const nothing = covered === 0;
  const modes: GovernanceMode[] = routeEnforce || mode === 'enforce' ? ['off', 'watch', 'enforce'] : ['off', 'watch'];
  const choose = (m: GovernanceMode) => {
    if (m === mode) return;
    if (m === 'enforce') { setConfirming(true); return; }
    setConfirming(false);
    onSwitch(m);
  };
  const lines = planSaid(plan);
  return (
    <section className="wr-panel ctl-card" aria-label={RULE_LABELS.model_route}>
      <div className="ctl-card__head">
        <div>
          <p style={{ margin: 0, fontWeight: 600 }}>{RULE_LABELS.model_route}</p>
          <p className="ctl-cap" style={{ margin: '2px 0 0' }}>{mode ? SWITCH_SAYS[mode] : SWITCH_MIXED}</p>
        </div>
        <div className="gov-fill" style={{ display: 'flex', maxWidth: '100%' }}>
          <SegmentedControl<GovernanceMode> label={RULE_LABELS.model_route} value={mode}
            onChange={choose}
            options={modes.map((m) => ({ value: m, label: switchLabel(m), disabled: busy || (m !== 'off' && nothing) }))} />
        </div>
      </div>
      <div className="ctl-card__body">
      {confirming && (
        <div className="ctl-warnbox" role="group" aria-label="Turn on Enforce">
          <p style={{ margin: '0 0 8px' }}>Send calls to a cheaper model for {covered} {plural(covered, 'agent')}? A call goes back to the model it asked for if the cheaper one can’t take it.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="primary" size={28} disabled={busy} onClick={() => { setConfirming(false); onSwitch('enforce'); }}>Turn on Enforce</Button>
            <Button variant="ghost" size={28} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {lines.length > 0 && <p className="ctl-cap" style={{ margin: 0 }}>{lines.join(' ')}</p>}
      <p style={{ margin: 0 }}><Button variant="ghost" size={28} onClick={onChoose}>Choose agents and models</Button></p>
      </div>
    </section>
  );
}

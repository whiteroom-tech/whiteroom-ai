'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FONT_MONO, Hint, Panel } from '@whiteroom/ui';
import { governanceList } from '@/lib/whiteroom/client';
import type { GovernanceRule, UnknownGovernanceRule } from '@/lib/whiteroom/types';
import { usePoll } from '@/hooks/usePoll';
import { HELP } from '@/lib/metric-definitions';
import { ROUTES } from '@/lib/routes';
import { RULE_LABELS, UNKNOWN_RULE } from '@/lib/governance';
import { MODE_LABEL } from '@/lib/vocab';
import { notSetUp, ruleCondition, rulesFor } from '@/lib/controls-view';
import { RuleDoesTag } from '@/components/RuleDoesTag';
import { plural } from '@/lib/format';
import css from './agent-page.module.css';

/**
 * The rules from Controls that cover this agent: the ones
 * that are on and set up, one line each (name, the tag Controls gives it, its condition), each linking to its rule.
 * Off rules and ones with nothing picked yet are counted, not listed, as Controls
 * puts them under "Off and not set up".
 */
export function RulesOnAgent({ fleetId, authKey, agentId, preview, onRules, onSummary, bare = false }: {
  fleetId: string;
  authKey?: string;
  agentId: string;
  /** /dev/agent sample: nothing is fetched. */
  preview?: GovernanceRule[];
  /** The fleet's rules each time they're read, for a page that needs them too. */
  onRules?: (rules: GovernanceRule[]) => void;
  /** The list in a few words ("3 rules · 1 enforcing"), for the row it sits in. */
  onSummary?: (text: string) => void;
  /** No panel or title of its own: the row it sits in has them. */
  bare?: boolean;
}) {
  const [rules, setRules] = useState<GovernanceRule[] | null>(preview ?? null);
  const [unknownRules, setUnknownRules] = useState<UnknownGovernanceRule[]>([]);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (stale: () => boolean) => {
    try {
      const res = await governanceList(fleetId, authKey);
      if (stale()) return;
      if (!Array.isArray(res.rules)) throw new Error('rules unavailable');
      setRules(res.rules);
      onRules?.(res.rules);
      setUnknownRules(res.unknownRules ?? []);
      setFailed(false);
    } catch {
      if (!stale()) setFailed(true);
    }
  }, [fleetId, authKey, onRules]);
  usePoll(load, { intervalMs: 60_000, enabled: !!fleetId && !preview });

  const covering = rules ? rulesFor(rules, agentId) : [];
  const on = covering.filter((r) => r.mode !== 'off' && !notSetUp(r));
  // A newer engine's rule this build can't read: named as such, not linked.
  const unknownOn = rulesFor(unknownRules, agentId).filter((r) => r.mode !== 'off');
  const rest = restLine(covering.filter((r) => r.mode === 'off' && !notSetUp(r)).length, covering.filter(notSetUp).length);
  const count = on.length + unknownOn.length;
  const enforcing = on.filter((r) => r.mode === 'enforce').length + unknownOn.filter((r) => r.mode === 'enforce').length;
  const summary = !rules ? (failed ? 'Couldn’t load' : 'Loading…') : count === 0 ? 'No rules are on' : `${count} ${plural(count, 'rule')} · ${enforcing} enforcing`;
  useEffect(() => { onSummary?.(summary); }, [summary, onSummary]);
  const controlsLink = `${ROUTES.controls}?agent=${encodeURIComponent(agentId)}`;
  const body = (<>
      {!rules ? (
        <p role={failed ? 'status' : undefined} style={{ margin: 0, padding: '14px 18px', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          {failed ? 'Couldn’t load the rules. Retrying…' : 'Loading rules…'}
        </p>
      ) : on.length + unknownOn.length === 0 ? (
        <p style={{ margin: 0, padding: '14px 18px', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          No rules are on for this agent.{rest ? ` ${rest}` : ''}
        </p>
      ) : (
        <>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {on.map((r) => {
              // The condition only, as on Controls; the tag beside the name says what the rule does.
              const s = ruleCondition(r);
              return (
                <li key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
                  <Link href={`${ROUTES.controls}?rule=${encodeURIComponent(r.id)}`} className={css.rule}>
                    <span className={css.ruleName}>{RULE_LABELS[r.ruleType]}</span>
                    <RuleDoesTag rule={r} />
                    <span>{s.pre}<span style={{ fontFamily: FONT_MONO }}>{s.val}</span>{s.post}</span>
                  </Link>
                </li>
              );
            })}
            {unknownOn.map((r) => (
              <li key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
                <span className={css.rule}>
                  <span className={css.ruleName}>{UNKNOWN_RULE}</span>
                  <span className="ctl-mtag">{MODE_LABEL[r.mode]}</span>
                </span>
              </li>
            ))}
          </ul>
          {rest && (
            <p style={{ margin: 0, padding: '10px 18px', borderTop: '1px solid var(--line)', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
              Also {rest}
            </p>
          )}
        </>
      )}
  </>);
  const controls = <Link href={controlsLink} className="wr-link" style={{ fontSize: 'var(--fs-sm)' }}>Open in Controls &rarr;</Link>;
  // Inside the page's "Rules on this agent" row, which already carries the title and the count.
  if (bare) return <div><div className={css.dayBar}><span className={css.cap}>On and set up<Hint text={HELP.rulesThatApply} /></span><span className={css.dayLinks}>{controls}</span></div>{body}</div>;
  return (
    <Panel
      title={<>Rules on this agent<Hint text={HELP.rulesThatApply} /></>}
      count={rules ? count : undefined}
      actions={controls}
      bodyPadding={0}
    >
      {body}
    </Panel>
  );
}

/** "1 rule is Off. 7 aren't set up yet." for the rules not listed; '' when there are none. */
export function restLine(off: number, unset: number): string {
  const offText = off > 0 ? `${off} ${plural(off, 'rule is', 'rules are')} Off.` : '';
  const unsetText = unset > 0 ? `${unset} ${off > 0 ? plural(unset, 'isn’t', 'aren’t') : plural(unset, 'rule isn’t', 'rules aren’t')} set up yet.` : '';
  return [offText, unsetText].filter(Boolean).join(' ');
}

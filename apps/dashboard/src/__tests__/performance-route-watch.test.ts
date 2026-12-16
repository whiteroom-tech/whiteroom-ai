// @vitest-environment happy-dom
// Performance › Rules: Model routing's rows. The calls that could use a cheaper
// model (Watch) and the ones that went to one (Enforce), with what they cost at
// each model, apart from what rules caught.
import { describe, it, expect } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { agreementSaid, fmtSpan, routingNow, RulesSummary } from '@/app/(citadel)/performance/_components/RulesSummary';
import { SavedInTotal } from '@/components/performance/SavingsPanels';
import { routeSaved, type RouteWatch } from '@/lib/analytics-metrics';
import { governanceCounts } from '@/lib/governance';
import type { GovernanceRule } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const route = (id: string): GovernanceRule => ({
  id, fleetId: 'f', ruleType: 'model_route', params: { ladder: ['claude-opus-5-5', 'claude-sonnet-5-5'] },
  mode: 'watch', response: 'notify', appliesTo: ['support-agent'], version: 1, changedBy: 'test', changedAt: '2026-11-20T00:00:00Z',
});
// Routing sits in a closed row, its detail in closed rows inside it; these read what each holds, so they render them open.
// `closed` is the page's first paint; `inner` clicks the card's rows open, as a person would (routing's own detail stays closed).
type RW = Parameters<typeof RulesSummary>[0]['routeWatch'];
const COUNTS = { ...governanceCounts([]), blocks: 3, wouldBlocks: 141 };
const render = (routeWatch: RW, rules: GovernanceRule[] = [route('gr_route')], startOpen = true) =>
  renderToStaticMarkup(h(RulesSummary, { counts: COUNTS, rules, unavailable: false, routeWatch, startOpen }));
const closed = (routeWatch: RW) => render(routeWatch, undefined, false);
async function inner(routeWatch: RW): Promise<string> {
  const el = document.createElement('div');
  const root = createRoot(el);
  await act(async () => { root.render(h(RulesSummary, { counts: COUNTS, rules: [route('gr_route')], unavailable: false, routeWatch })); });
  // The card's own rows (By rule, Model routing), not the routing detail inside them.
  // By rule may already be open (an Enforce rule acted: its attention trigger).
  for (const b of [...el.querySelectorAll<HTMLButtonElement>('.wr-rules-row > .wr-disc[aria-expanded="false"]')]) await act(async () => { b.click(); });
  const html = el.innerHTML;
  act(() => root.unmount());
  return html;
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('Model routing on Performance', () => {
  it('says the mode now apart from what happened in the range: off, mixed, or not known', () => {
    const sent = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 } };
    // Calls went to a cheaper model in the range, and the rule has since been turned off.
    const off = text(render(sent, [{ ...route('a'), mode: 'off' }]));
    expect(off).toContain('12 calls went to a cheaper model');
    expect(off).toContain('Model routing is now: Off .');
    expect(routingNow([{ ...route('a'), mode: 'watch' }, { ...route('b'), mode: 'enforce' }])).toBe('Mixed');
    expect(routingNow([])).toBe('Off');
    // Rules that couldn't be read: never a guess.
    expect(routingNow(null)).toBe('not known');
    // No routing rows, no line.
    expect(text(render(null))).not.toContain('is now');
  });

  it('shows the calls, what they cost as sent and on the cheaper model, and that it isn’t a saving', () => {
    const html = render({ calls: 41, unpricedCalls: 0, baselineMicros: 12_400_000, costMicros: 6_200_000 });
    expect(text(html)).toContain('Model routing 41 calls could use a cheaper model');
    // The dollars are the closed row under it, named with the mode the calls were made in.
    expect(text(html)).toContain('Model routing, at list prices · Watch $12.40 as sent, $6.20 on the cheaper model');
    // The row is what happened in the range; the mode now is said apart.
    expect(text(html)).toContain('Model routing is now: Watch .');
    expect(text(html)).toContain('The same usage at list prices. Nothing was changed, so this isn’t a saving.');
    // The one rule opens from the row.
    expect(html).toContain('href="/controls?rule=gr_route"');
    // What rules caught is its own line, the same with the row as without it: these calls aren't in it.
    expect(text(html)).toContain('3 blocked · 141 would have acted');
    expect(text(render(null))).toContain('3 blocked · 141 would have acted');
  });

  it('says how many calls had no price, and gives no dollars when none had one', () => {
    expect(text(render({ calls: 5, unpricedCalls: 2, baselineMicros: 3_000_000, costMicros: 1_500_000 }))).toMatch(/5 calls could use a cheaper model · 2 not priced.*at list prices · Watch \$3\.00 as sent, \$1\.50 on the cheaper model/);
    const none = text(render({ calls: 1, unpricedCalls: 1, baselineMicros: 0, costMicros: 0 }));
    expect(none).toContain('1 call could use a cheaper model · 1 not priced');
    expect(none).not.toContain('$');
    // No dollars on the Watch row either, so no note about prices under it.
    expect(none).not.toContain('list prices');
  });

  it('shows the calls that went to a cheaper model on their own row, and never as a saving', () => {
    const none = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 };
    const routed = text(render({ ...none, routed: { calls: 12, unpricedCalls: 1, baselineMicros: 8_000_000, costMicros: 3_000_000 } }));
    expect(routed).toContain('Model routing 12 calls went to a cheaper model · 1 not priced');
    expect(routed).toContain('Model routing, at list prices · Enforce $8.00 on the model asked for, $3.00 on the cheaper model');
    expect(routed).toContain('The same usage at list prices. Until enough runs are measured, the difference is the estimate in Saved in total, under Cost.');
    expect(routed).not.toContain('could use a cheaper model');
    // The one rule opens from this row too.
    expect(render({ ...none, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 } })).toContain('href="/controls?rule=gr_route"');
    // None of them priced: the count alone, no dollars.
    const unpriced = text(render({ ...none, routed: { calls: 2, unpricedCalls: 2, baselineMicros: 0, costMicros: 0 } }));
    expect(unpriced).toContain('2 calls went to a cheaper model · 2 not priced');
    expect(unpriced).not.toContain('$');
    // No routed calls in the range: no such row.
    expect(text(render({ calls: 41, unpricedCalls: 0, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: none }))).not.toContain('went to a cheaper model');
    // A range with both shows both, each with its own line.
    const both = text(render({ calls: 41, unpricedCalls: 0, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 } }));
    expect(both).toContain('41 calls could use a cheaper model');
    expect(both).toContain('12 calls went to a cheaper model');
    // Neither changes what rules caught.
    expect(both).toContain('3 blocked · 141 would have acted');
  });

  it('says how many routed calls the cheaper model didn’t answer or refused, also when none got through', () => {
    const none = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 };
    const some = text(render({ ...none, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000, failedCalls: 3, refusedCalls: 2 } }));
    expect(some).toContain('12 calls went to a cheaper model · 3 got no answer · 2 refused by the cheaper model, sent to the model asked for');
    const onlyRefused = text(render({ ...none, routed: { ...none, refusedCalls: 4 } }));
    expect(onlyRefused).toContain('0 calls went to a cheaper model · 4 refused by the cheaper model, sent to the model asked for');
    expect(onlyRefused).not.toContain('$');
    // No dollars on the row, so no note about prices under it.
    expect(onlyRefused).not.toContain('list prices');
    // An engine that doesn't count them says nothing about them.
    expect(text(render({ ...none, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 } }))).not.toMatch(/no answer|refused/);
  });

  describe('the measured line', () => {
    const none = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 };
    const net = (routed: number, control: number, savedMicros: number | null, unpricedPeriods = 0) => ({ ...none, net: { routed: { periods: routed, calls: routed * 10, costMicros: 1 }, control: { periods: control, calls: control * 10, costMicros: 1 }, unpricedPeriods, savedMicros } });

    it('says what routing saved against the runs it left alone, and where that figure is counted', () => {
      const t = text(render(net(40, 30, 12_400_000)));
      expect(t).toContain('Model routing · measured $12.40 saved · 40 routed runs, 30 left on the model asked for');
      expect(t).toContain('What routed runs cost against runs left on the model asked for. It counts in Saved in total, under Cost, not in Saved by WhiteRoom.');
    });

    it('says how far calls with missing usage could move the figure, in the figure\'s own words', () => {
      const withRange = (saved: number, low: number, high: number) => ({ ...net(40, 30, saved), net: { ...net(40, 30, saved).net, savedRange: { lowMicros: low, highMicros: high } } });
      expect(text(render(withRange(12_400_000, 9_000_000, 14_000_000)))).toContain('$12.40 saved (could be $9.00 to $14.00 saved) · 40 routed runs');
      // Every call priced, or a difference too small to show: the range isn't said.
      expect(text(render(withRange(12_400_000, 12_400_000, 12_400_000)))).not.toContain('could be');
      expect(text(render(withRange(12_400_000, 12_400_001, 12_400_002)))).not.toContain('could be');
      // A loss reads as a loss, never as a minus sign: the smaller loss first.
      expect(text(render(withRange(-2_000_000, -3_000_000, -1_000_000)))).toContain('$2.00 more spent (could be $1.00 to $3.00 more spent)');
      expect(text(render(withRange(2_000_000, -1_000_000, 14_000_000)))).toContain('$2.00 saved (could be $1.00 more spent to $14.00 saved)');
      expect(text(render(withRange(2_000_000, -1_000_000, 14_000_000)))).not.toContain('−');
      // An end at nothing is "up to" the other, not "$0.00 saved".
      expect(text(render(withRange(-500_000, -1_000_000, 0)))).toContain('(could be up to $1.00 more spent)');
      expect(text(render(withRange(2_000_000, 0, 14_000_000)))).toContain('(could be up to $14.00 saved)');
    });

    it('says when calls with missing usage leave part of the fleet, or all of it, unmeasured', () => {
      const groups = (saved: number | null, g: { measured: number; waiting: number; inconclusive: number }) => ({ ...net(40, 30, saved), net: { ...net(40, 30, saved).net, groups: g } });
      expect(text(render(groups(12_400_000, { measured: 1, waiting: 0, inconclusive: 1 })))).toContain('some of it has too many calls with missing usage to measure');
      // No figure and nothing short of runs: missing usage is the reason, and the row says that, not "more runs needed".
      const all = text(render(groups(null, { measured: 0, waiting: 0, inconclusive: 2 })));
      expect(all).toContain('Too many calls with missing usage to measure yet · 40 routed runs');
      expect(all).not.toContain('Not enough runs');
      // Some still short of runs: more runs are what it needs first.
      expect(text(render(groups(null, { measured: 0, waiting: 1, inconclusive: 1 })))).toContain('Not enough runs to measure yet');
    });

    it('says how often two models chose the same action on sampled calls, and what comparing cost', () => {
      const pair = (extra: object) => ({ fromModel: 'claude-sonnet-4-6', toModel: 'claude-haiku-4-5', sameCalls: 0, sameTools: 0, differentTools: 0, oneText: 0, bothText: 0, costMicros: 0, ...extra });
      const html = text(render({ ...none, agreement: [pair({ sameCalls: 90, sameTools: 6, differentTools: 2, oneText: 2, bothText: 40, costMicros: 1_200_000 }), pair({ fromModel: 'gpt-5.4', toModel: 'gpt-5.4-mini', sameCalls: 20 })] }));
      // Calls where neither model took an action are not comparisons: 110 of 120.
      expect(html).toContain('Model routing · compared');
      expect(html).toContain('On 120 sampled calls, both models chose the same action 92% of the time · $1.20 spent comparing');
      expect(agreementSaid([pair({ sameCalls: 1 })])).toBe('On 1 sampled call, both models chose the same action 100% of the time');
      // Nothing compared: no row.
      expect(agreementSaid([pair({ bothText: 12 })])).toBeNull();
      expect(text(render({ ...none, agreement: [] }))).not.toContain('compared');
      expect(text(render(none))).not.toContain('compared');
    });

    it('says what a job that worked took on each side, in calls and time', () => {
      const withJobs = (routed?: object, control?: object) => ({ ...net(40, 30, 12_400_000), net: { ...net(40, 30, 12_400_000).net, routed: { ...net(40, 30, 1).net.routed, completed: routed }, control: { ...net(40, 30, 1).net.control, completed: control } } });
      const both = text(render(withJobs({ runs: 4, calls: 50, timedRuns: 4, seconds: 520 }, { runs: 2, calls: 17, timedRuns: 2, seconds: 220 }) as never));
      expect(both).toContain('A job that worked took: 13 calls, 2m 10s routed · 8.5 calls, 1m 50s on the model asked for.');
      // No times on record: the calls alone. One side with no such job is left unsaid.
      expect(text(render(withJobs({ runs: 2, calls: 2, timedRuns: 0, seconds: 0 }, { runs: 0, calls: 0, timedRuns: 0, seconds: 0 }) as never))).toContain('A job that worked took: 1 call routed.');
      // The word follows the number shown: 1.04 calls reads as 1 call.
      expect(text(render(withJobs({ runs: 25, calls: 26, timedRuns: 0, seconds: 0 }) as never))).toContain('A job that worked took: 1 call routed.');
      // An older engine, or no job reported yet: no line.
      expect(text(render(net(40, 30, 12_400_000)))).not.toContain('A job that worked');
      expect([fmtSpan(45), fmtSpan(120), fmtSpan(3900), fmtSpan(7200)]).toEqual(['45s', '2m', '1h 5m', '2h']);
    });

    it('says when agents are left out because their jobs aren’t each sent as one run', () => {
      const groups = (saved: number | null, g: { measured: number; waiting: number; inconclusive: number; ineligible?: number }) => ({ ...net(40, 30, saved), net: { ...net(40, 30, saved).net, groups: g } });
      // Beside a figure: who is left out of it, and what to do.
      const part = text(render(groups(12_400_000, { measured: 1, waiting: 0, inconclusive: 0, ineligible: 1 })));
      expect(part).toContain('Left out: agents whose jobs aren’t each sent as one run. Give every job its own x-whiteroom-run value to compare it.');
      // With no figure and nothing else in the way, that is the reason given, not "more runs needed".
      const all = text(render(groups(null, { measured: 0, waiting: 0, inconclusive: 0, ineligible: 2 })));
      expect(all).toContain('Not measured: jobs aren’t each sent as one run · 40 routed runs');
      expect(all).toContain('Give every job its own x-whiteroom-run value to compare it.');
      expect(all).not.toContain('Not enough runs');
      expect(all).not.toContain('Left out:');
      // Others still short of runs: that comes first, and the hint is still there.
      const mixed = text(render(groups(null, { measured: 0, waiting: 1, inconclusive: 0, ineligible: 1 })));
      expect(mixed).toContain('Not enough runs to measure yet');
      expect(mixed).toContain('Give every job its own x-whiteroom-run value to compare it.');
      // With missing usage in the way as well, that is the reason given, and the hint is still there.
      const both = text(render(groups(null, { measured: 0, waiting: 0, inconclusive: 1, ineligible: 1 })));
      expect(both).toContain('Too many calls with missing usage to measure yet');
      expect(both).not.toContain('Not measured: jobs');
      expect(both).toContain('Give every job its own x-whiteroom-run value to compare it.');
      // An older engine sends no count: nothing is said.
      expect(text(render(groups(12_400_000, { measured: 1, waiting: 0, inconclusive: 0 })))).not.toContain('x-whiteroom-run');
    });

    it('shows whether the work got done and whether calls failed, once there is something to say', () => {
      const base = net(40, 30, 12_400_000);
      expect(text(render(base))).not.toContain('Reported jobs');
      expect(text(render(base))).not.toContain('Failed calls');
      const arms = (routed: Record<string, number>, control: Record<string, number>) => ({ ...base, net: { ...base.net, routed: { ...base.net.routed, ...routed }, control: { ...base.net.control, ...control } } });
      const t = text(render(arms({ succeededRuns: 11, failedRuns: 1, armFailedCalls: 4, armThrottledCalls: 2 }, { succeededRuns: 3, failedRuns: 0, armFailedCalls: 0, armThrottledCalls: 1 })));
      expect(t).toContain('Reported jobs: 11 of 12 routed runs worked · 3 of 3 left on the model asked for.');
      expect(t).toContain('Failed calls: 4 of 400 in routed runs, 0 of 300 in runs left on the model asked for. 3 calls over quota.');
      // A side with nothing reported is left out, not shown as "0 of 0".
      const one = text(render(arms({ succeededRuns: 2, failedRuns: 0 }, {})));
      expect(one).toContain('Reported jobs: 2 of 2 routed runs worked.');
      expect(one).not.toContain('0 of 0');
      // Over quota alone is said alone.
      const quota = text(render(arms({ armThrottledCalls: 1 }, {})));
      expect(quota).toContain('1 call over quota.');
      expect(quota).not.toContain('Failed calls');
    });

    it('says when the figure covers only part of the fleet: what is still short of runs is counted beside it', () => {
      const some = { ...net(40, 30, 12_400_000), net: { ...net(40, 30, 12_400_000).net, groups: { measured: 1, waiting: 2 } } };
      expect(text(render(some))).toContain('$12.40 saved · 40 routed runs, 30 left on the model asked for · covers part of your fleet so far');
      const all = { ...net(40, 30, 12_400_000), net: { ...net(40, 30, 12_400_000).net, groups: { measured: 3, waiting: 0 } } };
      expect(text(render(all))).not.toContain('covers part of your fleet');
      // A loss over part of the fleet says both, and the unpriced count comes after.
      const loss = { ...net(40, 30, -2_000_000, 3), net: { ...net(40, 30, -2_000_000, 3).net, groups: { measured: 1, waiting: 1 } } };
      expect(text(render(loss))).toContain('$2.00 more spent · 40 routed runs, 30 left on the model asked for · covers part of your fleet so far · 3 not priced');
      // With no figure at all the row already says more runs are needed.
      const none = { ...net(4, 3, null), net: { ...net(4, 3, null).net, groups: { measured: 0, waiting: 2 } } };
      expect(text(render(none))).not.toContain('covers part of your fleet');
      expect(text(render(none))).toContain('Not enough runs to measure yet');
    });

    it('says a loss as a loss', () => {
      expect(text(render(net(30, 30, -6_000_000)))).toContain('$6.00 more spent · 30 routed runs, 30 left on the model asked for');
    });

    it('gives the counts and no figure until there are enough runs of each kind', () => {
      const t = text(render(net(12, 1, null)));
      expect(t).toContain('Not enough runs to measure yet · 12 routed runs, 1 left on the model asked for · more of each needed');
      // No figure, so nothing is said about savings.
      expect(t).not.toContain('counted in what WhiteRoom saved');
      expect(t).not.toContain('$');
    });

    it('says how many runs had a call with no price, also when that is all of them', () => {
      expect(text(render(net(40, 30, 12_400_000, 3)))).toContain('$12.40 saved · 40 routed runs, 30 left on the model asked for · 3 not priced');
      expect(text(render(net(0, 0, null, 5)))).toContain('Not enough runs to measure yet · 0 routed runs, 0 left on the model asked for · more of each needed · 5 not priced');
    });

    it('says nothing saved as that', () => {
      expect(text(render(net(30, 30, 0)))).toContain('$0.00 saved · 30 routed runs');
    });

    it('shows nothing with no runs of either kind, or from an engine that sends none', () => {
      expect(text(render(net(0, 0, null)))).not.toContain('measured');
      expect(text(render(none))).not.toContain('measured');
    });
  });

  it('on the page Model routing is one closed row: its mode now and what it saved, its body not drawn', () => {
    const rw = { calls: 41, unpricedCalls: 0, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 }, net: { routed: { periods: 40, calls: 400, costMicros: 1 }, control: { periods: 30, calls: 300, costMicros: 1 }, unpricedPeriods: 0, savedMicros: 12_400_000 } };
    const html = closed(rw);
    const t = text(html);
    // Only By rule is open (3 blocked: an Enforce rule acted); Model routing is closed.
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(t).toContain('Model routing Watch now · $12.40 saved');
    expect(t).not.toContain('41 calls could use a cheaper model');
    expect(t).not.toContain('Model routing is now');
    expect(t).not.toContain('at list prices');
  });

  it('By rule opened by its trigger and closed by hand stays closed when the figures refresh', async () => {
    const el = document.createElement('div');
    const root = createRoot(el);
    const draw = (blocks: number) => act(async () => { root.render(h(RulesSummary, { counts: { ...COUNTS, blocks }, rules: [route('gr_route')], unavailable: false, routeWatch: null })); });
    await draw(3);
    const byRule = () => [...el.querySelectorAll<HTMLButtonElement>('.wr-rules-row > .wr-disc')].find((b) => b.textContent?.includes('By rule'))!;
    expect(byRule().getAttribute('aria-expanded')).toBe('true');
    await act(async () => { byRule().click(); });
    await draw(5);
    expect(byRule().getAttribute('aria-expanded')).toBe('false');
    act(() => root.unmount());
  });

  it('opened, routing’s own detail is closed: each closed row says its line, and its body is not drawn', async () => {
    const html = await inner({ calls: 41, unpricedCalls: 0, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000 }, net: { routed: { periods: 40, calls: 400, costMicros: 1 }, control: { periods: 30, calls: 300, costMicros: 1 }, unpricedPeriods: 0, savedMicros: 12_400_000 } });
    const t = text(html);
    // The card's two rows open (By rule, Model routing); routing's three inside closed.
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(3);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
    expect(t).toContain('Model routing, at list prices · Watch $12.40 as sent, $6.20 on the cheaper model');
    expect(t).toContain('Model routing, at list prices · Enforce $8.00 on the model asked for, $3.00 on the cheaper model');
    expect(t).toContain('Model routing · measured $12.40 saved · 40 routed runs, 30 left on the model asked for');
    expect(t).not.toContain('The same usage at list prices');
    expect(t).not.toContain('What routed runs cost');
    // The rows above keep their counts, and the mode now is still said once.
    expect(t).toContain('41 calls could use a cheaper model');
    expect(t).toContain('Model routing is now: Watch .');
  });

  it('shows nothing when no call could, the engine sent none, or its read failed', () => {
    for (const none of [{ calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 }, null, undefined]) {
      expect(text(render(none))).not.toContain('cheaper model');
    }
  });

  it('doesn’t link the row when there is no single rule to open', () => {
    const watch = { calls: 3, unpricedCalls: 0, baselineMicros: 900_000, costMicros: 450_000 };
    expect(render(watch, [route('a'), route('b')])).not.toContain('?rule=');
    expect(render(watch, [])).not.toContain('?rule=');
  });
});

describe('Saved in total: Saved by WhiteRoom with what Model routing saved', () => {
  const none = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 };
  const arm = (periods: number) => ({ periods, calls: periods * 10, costMicros: 1, failedCalls: 0, refusedCalls: 0 });
  const watch = (over: Partial<RouteWatch>): RouteWatch => ({ ...none, ...over });
  const row = (whiteRoomMicros: number, route: RouteWatch | null, partial = false) =>
    text(renderToStaticMarkup(h(SavedInTotal, { whiteRoomMicros, partial, route: routeSaved(route) })));

  it('picks the measured figure once there is one, and until then the price difference of the calls that were routed', () => {
    const routed = { calls: 10, unpricedCalls: 0, baselineMicros: 9_000_000, costMicros: 3_000_000 };
    expect(routeSaved(watch({ routed, net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros: 4_000_000 } }))).toEqual({ micros: 4_000_000, measured: true, partial: false, partOfFleet: false });
    expect(routeSaved(watch({ routed, net: { routed: arm(4), control: arm(3), unpricedPeriods: 0, savedMicros: null } }))).toEqual({ micros: 6_000_000, measured: false, partial: false, partOfFleet: false });
    expect(routeSaved(watch({ routed }))).toEqual({ micros: 6_000_000, measured: false, partial: false, partOfFleet: false });
    // A measured zero is a figure; it is not "nothing measured".
    expect(routeSaved(watch({ routed, net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros: 0 } }))).toEqual({ micros: 0, measured: true, partial: false, partOfFleet: false });
  });

  it('has no figure in Watch, with nothing routed, or when no routed call has a price', () => {
    expect(routeSaved(null)).toBeNull();
    expect(routeSaved(watch({ calls: 41, baselineMicros: 12_400_000, costMicros: 6_200_000 }))).toBeNull();
    expect(routeSaved(watch({ routed: none }))).toBeNull();
    expect(routeSaved(watch({ routed: { calls: 3, unpricedCalls: 3, baselineMicros: 0, costMicros: 0 } }))).toBeNull();
    // With none there is no row: the page is as it was.
    expect(row(5_000_000, null)).toBe('');
  });

  it('adds the two and shows each part, the estimate said as one', () => {
    const t = row(5_000_000, watch({ routed: { calls: 10, unpricedCalls: 0, baselineMicros: 9_000_000, costMicros: 3_000_000 } }));
    expect(t).toContain('Saved in total $11.00 · $5.00 from less input sent and caching · $6.00 from Model routing (estimate)');
    expect(t).toContain('Model routing is an estimate until enough runs are measured. It compares the same calls at both models’ list prices. WhiteRoom doesn’t charge for it.');
  });

  it('marks the figure as a lower bound when some routed calls or runs had no price', () => {
    const some = watch({ routed: { calls: 10, unpricedCalls: 2, baselineMicros: 9_000_000, costMicros: 3_000_000 } });
    expect(routeSaved(some)).toMatchObject({ partial: true });
    expect(row(5_000_000, some)).toContain('Saved in total $11.00+ · $5.00 from less input sent and caching · $6.00 from Model routing+ (estimate)');
    // A measured figure leaves an unpriced run out of both sides: it is not a lower bound, and a loss is never shown with a "+".
    expect(routeSaved(watch({ net: { routed: arm(40), control: arm(30), unpricedPeriods: 3, savedMicros: -3_000_000 } }))).toEqual({ micros: -3_000_000, measured: true, partial: false, partOfFleet: false });
  });

  it('says so when the measured figure covers only part of the fleet', () => {
    const part = watch({ net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros: 4_000_000, groups: { measured: 1, waiting: 2 } } });
    expect(routeSaved(part)).toMatchObject({ measured: true, partOfFleet: true });
    expect(row(5_000_000, part)).toContain('It covers part of your fleet so far. The rest needs more runs. WhiteRoom doesn’t charge for it.');
    const whole = watch({ net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros: 4_000_000, groups: { measured: 3, waiting: 0 } } });
    expect(row(5_000_000, whole)).not.toContain('part of your fleet');
  });

  it('a measured loss comes off the total, and a total below zero is said as one', () => {
    const net = (savedMicros: number) => watch({ net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros } });
    const t = row(5_000_000, net(-2_000_000));
    expect(t).toContain('Saved in total $3.00 · $5.00 from less input sent and caching · $2.00 more spent by Model routing');
    expect(t).not.toContain('(estimate)');
    expect(t).toContain('Model routing is measured against runs that stayed on the requested model, over whole days. It can cover a little more than the range shown. WhiteRoom doesn’t charge for it.');
    expect(row(1_000_000, net(-4_000_000))).toContain('Saved in total −$3.00 ·');
  });
});

describe('the routed row, once the measured figure is showing', () => {
  it('no longer points to an estimate in the total: the total uses the measured figure', () => {
    const routed = { calls: 10, unpricedCalls: 0, baselineMicros: 9_000_000, costMicros: 3_000_000 };
    const arm = (periods: number) => ({ periods, calls: periods * 10, costMicros: 1, failedCalls: 0, refusedCalls: 0 });
    const base = { calls: 0, unpricedCalls: 0, baselineMicros: 0, costMicros: 0, routed };
    expect(text(render(base))).toContain('Until enough runs are measured, the difference is the estimate in Saved in total');
    expect(text(render({ ...base, net: { routed: arm(4), control: arm(3), unpricedPeriods: 0, savedMicros: null } }))).toContain('Until enough runs are measured');
    const measured = text(render({ ...base, net: { routed: arm(40), control: arm(30), unpricedPeriods: 0, savedMicros: 4_000_000 } }));
    expect(measured).not.toContain('Until enough runs are measured');
    expect(measured).toContain('The same usage at list prices.');
  });
});

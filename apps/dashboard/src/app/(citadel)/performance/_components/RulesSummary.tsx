'use client';

/**
 * Performance › Rules: what the rules caught, read only, as one card (the collapsed view).
 * Its header has one line (blocked, would have acted) and the ways to Audit and Controls. Then
 * two closed rows: By rule (the five rules that caught the most, each with a bar on one scale;
 * each rule and its settings are in Controls) and Model routing (its rows, its mode now, then its
 * detail: list prices, compared, measured, as closed rows that each say their line).
 */
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { GovernanceRule, RouteAgreement, RouteNet, RouteNetArm, RuleActionCounts, UnknownGovernanceRule } from '@/lib/whiteroom/types';
import { RULE_LABELS, type GovernanceCounts } from '@/lib/governance';
import { routeSaved, type RouteSaved, type RouteTotals, type RouteWatch } from '@/lib/analytics-metrics';
import { topCaught, type CaughtRow } from '@/lib/performance-overview';
import { fmtCost, fmtCount, partialMark, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { switchMode } from '@/lib/route-switch';
import { MODE_LABEL } from '@/lib/vocab';
import { Legend, MeterBar, type ChartToken, type LegendItem, CardRow, Disclosure, SectionCard } from '@whiteroom/ui';
import { ModeTag } from './primitives';

/** How many rules the card lists. */
export const TOP_RULES = 5;

/** The bars' colours, each with its word: what happened in the range, whatever the rule's mode is now. Routing is its own thing. */
const RULES_LEGEND: LegendItem[] = [
  { label: 'Acted or alerted', token: 'chart-2', kind: 'block' },
  { label: 'Would have acted (Watch)', token: 'chart-neutral', kind: 'block' },
  // Model routing: nothing was wrong with those calls.
  { label: 'Model routing', token: 'chart-3', kind: 'block' },
];
/** The legend for the bars on the card: only the colours actually drawn. */
export function rulesLegend(drawn: ChartToken[]): LegendItem[] {
  return RULES_LEGEND.filter((i) => drawn.includes(i.token as ChartToken));
}

/** A caught row's colour: what it mostly did in the range. The rule's mode now is the tag beside it, and can differ. */
export function caughtToken(r: { blocked: number; wouldBlock: number }): ChartToken {
  return r.blocked > r.wouldBlock ? 'chart-2' : 'chart-neutral';
}

/** "Blocked, paused or stopped": every time a rule stopped something, the same counts as the line above. An alert stops nothing and has its own row. */
export function stoppedTotal(c: GovernanceCounts): number {
  return c.blocks + (c.paused ?? 0) + (c.stopped ?? 0);
}

/** Model routing's mode now, in words: the switch's mode, "Mixed" when the rules that are on differ, and never a guess when the rules couldn't be read. */
export function routingNow(rules: GovernanceRule[] | null): string {
  if (!rules) return 'not known';
  const mode = switchMode(rules);
  return mode ? MODE_LABEL[mode] : 'Mixed';
}

/** A closed row under the bars: closed until asked for, its body drawn only while open. */
function Fold({ label, note, children, startOpen = false }: { label: string; note: ReactNode; children: ReactNode; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const bodyId = useId();
  return <div className="wr-rules-fold"><Disclosure label={label} note={note} open={open} onToggle={() => setOpen((v) => !v)} controls={bodyId}>{children}</Disclosure></div>;
}

/** A routing row's dollars: the same usage at each model's list price. Null when no call in the row has a price. */
export function listPriceLine(totals: RouteTotals, mode: 'watch' | 'enforce'): string | null {
  if (totals.calls <= totals.unpricedCalls) return null;
  return `${fmtCost(totals.baselineMicros)} ${mode === 'enforce' ? 'on the model asked for' : 'as sent'}, ${fmtCost(totals.costMicros)} on the cheaper model`;
}

/** A row's bar, on the card's one scale. Not a tab stop: the row beside it reads the count out. */
function RowMeter({ value, max, token, label }: { value: number; max: number; token: ChartToken; label: string }) {
  return <span className="wr-rules-meter"><MeterBar value={value} max={max} token={token} label={label} format={fmtCount} interactive={false} /></span>;
}

export function RulesSummary({ counts, byRuleId, rules, unknownRules, unavailable, routeWatch = null, runsHref = `${ROUTES.runs}?show=rules`, startOpen = false }: {
  /** Null while unknown. */
  counts: GovernanceCounts | null;
  /** Per rule id, from the same rows as the totals (newer engines). */
  byRuleId?: Record<string, RuleActionCounts>;
  /** The fleet's rules; null when they couldn't be read. */
  rules: GovernanceRule[] | null;
  /** Rules of a type this build doesn't know: named as such, never counted as another type. */
  unknownRules?: UnknownGovernanceRule[];
  /** The counts couldn't be read: unknown, never zero. */
  unavailable: boolean;
  /** Model routing in the range: the calls that could use a cheaper model, and the ones that went to one; null when the engine sends none. */
  routeWatch?: RouteWatch | null;
  /** Audit, showing rule activity for the range these figures are for. */
  runsHref?: string;
  /** Every row starts open, routing's own closed rows too (tests and the preview). On the page they start closed. */
  startOpen?: boolean;
}) {
  const top = topCaught(counts, byRuleId, rules, unknownRules, TOP_RULES);
  // By rule: open or closed by hand wins; until then it follows its trigger (open while a rule acted in Enforce).
  const [byRuleChosen, setByRuleChosen] = useState<boolean | null>(null);
  const stopped = counts ? stoppedTotal(counts) : 0;
  const alerts = counts?.toldYou ?? 0;
  const routedCalls = routeWatch?.routed?.calls ?? 0;
  // Routing's two rows: calls that could use a cheaper model (Watch), and calls that went to one (Enforce).
  const couldRoute = routeWatch && routeWatch.calls > 0 ? routeWatch : null;
  const sent = routeWatch?.routed;
  const didRoute = sent && sent.calls + (sent.failedCalls ?? 0) + (sent.refusedCalls ?? 0) > 0 ? sent : null;
  const watchCalls = couldRoute?.calls ?? 0;
  // One scale for every bar on the card: the largest count on it.
  const max = Math.max(1, stopped, alerts, watchCalls, routedCalls, ...top.map((r) => r.blocked + r.wouldBlock));
  // The measured row is showing: the Enforce row's note points at that figure, not at an estimate.
  const measured = typeof routeWatch?.net?.savedMicros === 'number';
  const anyCaught = top.length > 0 || stopped + alerts > 0;
  const byRuleOpen = byRuleChosen ?? (startOpen || enforceActed(top, stopped, alerts));
  const extra = counts ? [
    counts.paused ? `${fmtCount(counts.paused)} paused` : '',
    counts.stopped ? `${fmtCount(counts.stopped)} stopped` : '',
    counts.toldYou ? `${fmtCount(counts.toldYou)} alerted` : '',
    counts.trimmed ? `${fmtCount(counts.trimmed)} trimmed` : '',
  ].filter(Boolean) : [];
  const agreement = agreementSaid(routeWatch?.agreement);
  const net = routeWatch?.net && routeWatch.net.routed.periods + routeWatch.net.control.periods + routeWatch.net.unpricedPeriods > 0 ? routeWatch.net : null;
  // Model routing's row: whenever it has anything to say, its calls, a comparison or a measurement.
  const routing = !!(couldRoute || didRoute || agreement || net);

  return (
    <SectionCard
      id="perf-rules" title="Rules" className="wr-rules"
      aside={<><Link href={runsHref} className="wr-link">See in Audit →</Link> · <Link href={ROUTES.controls} className="wr-link">Manage in Controls →</Link></>}
    >
      <p className="wr-rules-line">
        {counts ? (
          <>
            <strong className="wr-strong">{fmtCount(counts.blocks)}</strong> blocked · <strong className="wr-strong">{fmtCount(counts.wouldBlocks)}</strong> would have acted
            {extra.length > 0 && <> · {extra.join(' · ')}</>}
          </>
        ) : <span className="wr-cap">{unavailable ? 'Rule activity couldn’t load, retrying on the next refresh' : 'Loading…'}</span>}
      </p>
      {counts && !anyCaught && <p className="wr-cap wr-rules-empty">Nothing caught in this range.</p>}
      {counts && anyCaught && (
        // Opens while a rule acted for real in the range (Enforce: blocked, paused, stopped or alerted), never for Watch alone.
        <CardRow className="wr-rules-row" label="By rule" note={byRuleNote(top, stopped, alerts)}
          open={byRuleOpen} onToggle={() => setByRuleChosen(!byRuleOpen)}>
          <div className="wr-rules-legend"><Legend items={rulesLegend([...top.map(caughtToken), ...(stopped + alerts > 0 ? ['chart-2' as const] : [])])} /></div>
          <div className="wr-rules-top">
            {top.map((r, i) => {
              const inner = (
                <>
                  <span className="wr-ctrl__name">{r.label}</span>
                  <span className="wr-cap">
                    {r.blocked > 0 && <>blocked <strong className="wr-strong">{fmtCount(r.blocked)}</strong>{r.wouldBlock > 0 && ' · '}</>}
                    {r.wouldBlock > 0 && <>would have acted <strong className="wr-strong">{fmtCount(r.wouldBlock)}</strong></>}
                  </span>
                  {r.mode && <span className="wr-cap wr-rules-mode">now <ModeTag mode={r.mode} /></span>}
                  <RowMeter value={r.blocked + r.wouldBlock} max={max} token={caughtToken(r)} label={`${r.label}, caught`} />
                </>
              );
              return r.ruleId
                ? <Link key={r.ruleId} href={`${ROUTES.controls}?rule=${encodeURIComponent(r.ruleId)}`} className="wr-ctrl__row">{inner}</Link>
                : <div key={`${r.label}:${i}`} className="wr-ctrl__row">{inner}</div>;
            })}
            {stopped > 0 && (
              <div className="wr-ctrl__row">
                <span className="wr-ctrl__name">Blocked, paused or stopped</span>
                <span className="wr-cap"><strong className="wr-strong">{fmtCount(stopped)}</strong> {plural(stopped, 'time')} a rule acted</span>
                <RowMeter value={stopped} max={max} token="chart-2" label="Blocked, paused or stopped" />
              </div>
            )}
            {alerts > 0 && (
              <div className="wr-ctrl__row">
                <span className="wr-ctrl__name">Alerts sent</span>
                <span className="wr-cap"><strong className="wr-strong">{fmtCount(alerts)}</strong> {plural(alerts, 'time')} a rule alerted you</span>
                <RowMeter value={alerts} max={max} token="chart-2" label="Alerts sent" />
              </div>
            )}
          </div>
        </CardRow>
      )}
      {routing && (
        <CardRow className="wr-rules-row" label={RULE_LABELS.model_route} note={routingNote(rules, unavailable ? null : routeSaved(routeWatch), couldRoute, didRoute)} startOpen={startOpen}>
          {counts && watchCalls + routedCalls > 0 && <div className="wr-rules-legend"><Legend items={rulesLegend(['chart-3'])} /></div>}
          {couldRoute && <RouteRow totals={couldRoute} mode="watch" rules={rules} max={max} />}
          {didRoute && <RouteRow totals={didRoute} mode="enforce" rules={rules} max={max} />}
          {/* The rows above are what happened in the range. The mode now is said apart: it can have changed since. */}
          {(couldRoute || didRoute) && <p className="wr-cap wr-rules-now">{RULE_LABELS.model_route} is now: <strong className="wr-strong">{routingNow(rules)}</strong>.</p>}
          {/* The dollars under each routing row: a closed row each, named with the mode its calls were made in. */}
          {couldRoute && listPriceLine(couldRoute, 'watch') && (
            <Fold startOpen={startOpen} label={`${RULE_LABELS.model_route}, at list prices · ${MODE_LABEL.watch}`} note={listPriceLine(couldRoute, 'watch')}>
              <p className="wr-cap">The same usage at list prices. Nothing was changed, so this isn’t a saving.</p>
            </Fold>
          )}
          {didRoute && listPriceLine(didRoute, 'enforce') && (
            <Fold startOpen={startOpen} label={`${RULE_LABELS.model_route}, at list prices · ${MODE_LABEL.enforce}`} note={listPriceLine(didRoute, 'enforce')}>
              <p className="wr-cap">The same usage at list prices.{measured ? '' : ' Until enough runs are measured, the difference is the estimate in Saved in total, under Cost.'}</p>
            </Fold>
          )}
          {agreement && (
            <Fold startOpen={startOpen} label={`${RULE_LABELS.model_route} · compared`} note={agreement}>
              <p className="wr-cap">The same request sent to two models on your list. Two models can agree and both be wrong.</p>
            </Fold>
          )}
          {net && <RouteNetRow net={net} startOpen={startOpen} />}
        </CardRow>
      )}
    </SectionCard>
  );
}

/** By rule's attention trigger: a rule acted in Enforce in the range. "Would have acted" (Watch) is a normal day and never opens it. */
export function enforceActed(top: Pick<CaughtRow, 'blocked'>[], stopped: number, alerts: number): boolean {
  return stopped > 0 || alerts > 0 || top.some((r) => r.blocked > 0);
}

/** By rule's closed line: the two rules that caught the most, each with its count, how many more are inside, then Blocked, paused or stopped and Alerts sent when non-zero. */
export function byRuleNote(top: CaughtRow[], stopped: number, alerts: number): string {
  const said = top.slice(0, 2).map((r) => `${r.label} ${fmtCount(r.blocked + r.wouldBlock)}`);
  const more = top.length - said.length;
  return [
    ...said,
    more > 0 && `${more} more`,
    stopped > 0 && `Blocked, paused or stopped ${fmtCount(stopped)}`,
    alerts > 0 && `Alerts sent ${fmtCount(alerts)}`,
  ].filter(Boolean).join(' · ');
}

/**
 * Model routing's closed line: its mode now, then what it saved (Saved in total's routing part, signed,
 * "+" and "(estimate)" as there), or, without a figure, its calls.
 */
export function routingNote(rules: GovernanceRule[] | null, route: RouteSaved | null, could: RouteTotals | null, did: RouteTotals | null): string {
  const mode = routingNow(rules);
  const now = mode === 'not known' ? 'Mode not known' : `${mode} now`;
  const what = route
    ? `${fmtCost(Math.abs(route.micros))} ${route.micros < 0 ? 'more spent' : 'saved'}${partialMark(route.partial)}${route.measured ? '' : ' (estimate)'}`
    : did && did.calls > 0 ? `${fmtCount(did.calls)} ${plural(did.calls, 'call')} went to a cheaper model`
      : could ? `${fmtCount(could.calls)} ${plural(could.calls, 'call')} could use a cheaper model` : '';
  return [now, what].filter(Boolean).join(' · ');
}

/** The two ends of what a figure could be, in the figure's own words; null when they read the same. A loss reads as a loss. */
export function rangeSaid(lowMicros: number, highMicros: number): string | null {
  const low = fmtCost(Math.abs(lowMicros)), high = fmtCost(Math.abs(highMicros));
  // An end at nothing is said as "up to" the other.
  if (lowMicros >= 0 && highMicros >= 0) return low === high ? null : lowMicros === 0 ? `up to ${high} saved` : `${low} to ${high} saved`;
  // Both a loss: the smaller loss first.
  if (lowMicros < 0 && highMicros < 0) return low === high ? null : `${high} to ${low} more spent`;
  return highMicros === 0 ? `up to ${low} more spent` : `${low} more spent to ${high} saved`;
}

/**
 * How two models' actions compared on sampled calls, all pairs together: how many were compared, how often both
 * chose the same action, and what the comparison cost. Null when nothing was compared. A call where neither model
 * took an action is not a comparison.
 */
export function agreementSaid(rows: RouteAgreement[] | undefined): string | null {
  let same = 0, compared = 0, cost = 0;
  for (const r of rows ?? []) {
    same += r.sameCalls;
    compared += r.sameCalls + r.sameTools + r.differentTools + r.oneText;
    cost += r.costMicros;
  }
  if (compared === 0) return null;
  return `On ${fmtCount(compared)} sampled ${plural(compared, 'call')}, both models chose the same action ${Math.round((same / compared) * 100)}% of the time${cost > 0 ? ` · ${fmtCost(cost)} spent comparing` : ''}`;
}

/** A length of time in a few characters: 45s, 2m 10s, 1h 5m. */
export function fmtSpan(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60}m`;
  const m = Math.round(s / 60);
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

/** What a job that worked took on one side, on average: its calls, and its time where that is on record. Null with no such job. */
export function jobSize(arm: RouteNetArm): string | null {
  const done = arm.completed;
  if (!done || done.runs <= 0) return null;
  // Rounded first: the word follows the number that is shown.
  const each = done.calls / done.runs, calls = each < 10 ? Math.round(each * 10) / 10 : Math.round(each);
  const said = `${fmtCount(calls)} ${plural(calls, 'call')}`;
  return done.timedRuns > 0 ? `${said}, ${fmtSpan(done.seconds / done.timedRuns)}` : said;
}

/**
 * Model routing, measured: what the runs it routed cost against the runs it
 * left on the model asked for. Signed: a loss is said as a loss. Until there
 * are enough runs of each kind there is no figure, only the counts.
 */
function RouteNetRow({ net, startOpen }: { net: RouteNet; startOpen: boolean }) {
  const { routed, control, savedMicros, unpricedPeriods, groups, savedRange } = net;
  // The figure can cover part of the fleet: the rest still needs more runs.
  const waiting = savedMicros !== null ? groups?.waiting ?? 0 : 0;
  // Calls with missing usage: how far they could move the figure, in the same words as the figure, and whether they leave part of the fleet unsaid.
  const span = savedMicros !== null && savedRange ? rangeSaid(savedRange.lowMicros, savedRange.highMicros) : null;
  const unsaid = groups?.inconclusive ?? 0;
  // No figure, and nothing waiting on more runs: missing usage is why, not the number of runs.
  const onlyUnsaid = savedMicros === null && unsaid > 0 && (groups?.waiting ?? 0) === 0;
  // Agents whose jobs aren't each sent as one run can't be compared run against run, whatever their number.
  const leftOut = groups?.ineligible ?? 0;
  const onlyLeftOut = savedMicros === null && leftOut > 0 && (groups?.waiting ?? 0) === 0 && unsaid === 0;
  const reported = (arm: RouteNet['routed']) => (arm.succeededRuns ?? 0) + (arm.failedRuns ?? 0);
  const worked = [
    reported(routed) > 0 && `${fmtCount(routed.succeededRuns ?? 0)} of ${fmtCount(reported(routed))} routed runs worked`,
    reported(control) > 0 && `${fmtCount(control.succeededRuns ?? 0)} of ${fmtCount(reported(control))} left on the model asked for`,
  ].filter(Boolean);
  // Beside whether the work got done: how much work it was, on each side.
  const size = [jobSize(routed) && `${jobSize(routed)} routed`, jobSize(control) && `${jobSize(control)} on the model asked for`].filter(Boolean);
  const failedCalls = (routed.armFailedCalls ?? 0) + (control.armFailedCalls ?? 0);
  const overQuota = (routed.armThrottledCalls ?? 0) + (control.armThrottledCalls ?? 0);
  const runs = <>{fmtCount(routed.periods)} routed {plural(routed.periods, 'run')}, {fmtCount(control.periods)} left on the model asked for</>;
  const status = (
    <>
      {savedMicros === null
        ? onlyLeftOut ? <>Not measured: jobs aren’t each sent as one run · {runs}</> : onlyUnsaid ? <>Too many calls with missing usage to measure yet · {runs}</> : <>Not enough runs to measure yet · {runs} · more of each needed</>
        : <><strong className="wr-strong">{fmtCost(Math.abs(savedMicros))}</strong> {savedMicros >= 0 ? 'saved' : 'more spent'}{span && <> (could be {span})</>} · {runs}</>}
      {waiting > 0 && <> · covers part of your fleet so far</>}
      {unsaid > 0 && savedMicros !== null && <> · some of it has too many calls with missing usage to measure</>}
      {unpricedPeriods > 0 && <> · {fmtCount(unpricedPeriods)} not priced</>}
    </>
  );
  return (
    <Fold startOpen={startOpen} label={`${RULE_LABELS.model_route} · measured`} note={status}>
      {/* Beside the cost: whether the work got done, and whether calls failed, on each side. Shown once there is something to say. */}
      {worked.length > 0 && <p className="wr-cap">Reported jobs: {worked.join(' · ')}.</p>}
      {size.length > 0 && <p className="wr-cap">A job that worked took: {size.join(' · ')}.</p>}
      {failedCalls + overQuota > 0 && (
        <p className="wr-cap">
          {failedCalls > 0 && `Failed calls: ${fmtCount(routed.armFailedCalls ?? 0)} of ${fmtCount(routed.calls)} in routed runs, ${fmtCount(control.armFailedCalls ?? 0)} of ${fmtCount(control.calls)} in runs left on the model asked for.`}
          {overQuota > 0 && `${failedCalls > 0 ? ' ' : ''}${fmtCount(overQuota)} ${plural(overQuota, 'call')} over quota.`}
        </p>
      )}
      {leftOut > 0 && <p className="wr-cap">{savedMicros !== null ? 'Left out: agents whose jobs aren’t each sent as one run. ' : ''}Give every job its own x-whiteroom-run value to compare it.</p>}
      <p className="wr-cap">What routed runs cost against runs left on the model asked for.{savedMicros !== null && ' It is in Saved in total, under Cost, and not in Saved by WhiteRoom.'}</p>
    </Fold>
  );
}

/**
 * Model routing: in Watch, the calls that could use a cheaper model; in
 * Enforce, the ones that went to one. Its own rows, apart from what rules
 * caught: nothing was wrong with these calls. Neither row carries a mode tag:
 * the mode now is said once, under them. What the calls cost at each model's
 * list price is the closed row under that (listPriceLine): neither row is a
 * saving and neither is added to one.
 */
function RouteRow({ totals, mode, rules, max }: { totals: RouteTotals; mode: 'watch' | 'enforce'; rules: GovernanceRule[] | null; /** The card's scale. */ max: number }) {
  const routed = mode === 'enforce';
  const own = (rules ?? []).filter((r) => r.ruleType === 'model_route');
  const inner = (
    <>
      <span className="wr-ctrl__name">{RULE_LABELS.model_route}</span>
      <span className="wr-cap">
        <strong className="wr-strong">{fmtCount(totals.calls)}</strong> {plural(totals.calls, 'call')} {routed ? 'went to a cheaper model' : 'could use a cheaper model'}
        {totals.unpricedCalls > 0 && <> · {fmtCount(totals.unpricedCalls)} not priced</>}
        {/* Beside the calls that went through: ones the cheaper model didn't answer, and ones it refused, which went as the agent wrote them. */}
        {!!totals.failedCalls && <> · {fmtCount(totals.failedCalls)} got no answer</>}
        {!!totals.refusedCalls && <> · {fmtCount(totals.refusedCalls)} refused by the cheaper model, sent to the model asked for</>}
      </span>
      {totals.calls > 0 && <RowMeter value={totals.calls} max={max} token="chart-3" label={`${RULE_LABELS.model_route}, ${routed ? 'went to a cheaper model' : 'could use a cheaper model'}`} />}
    </>
  );
  return (
    <div className="wr-rules-route">
      {/* One rule: the row opens it. Several: there is no single rule to open. */}
      {own.length === 1
        ? <Link href={`${ROUTES.controls}?rule=${encodeURIComponent(own[0].id)}`} className="wr-ctrl__row">{inner}</Link>
        : <div className="wr-ctrl__row">{inner}</div>}
    </div>
  );
}

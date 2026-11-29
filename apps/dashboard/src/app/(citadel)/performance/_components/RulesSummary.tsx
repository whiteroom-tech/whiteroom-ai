'use client';

/**
 * Performance › Rules: what the rules caught, read only. One line (blocked,
 * would have acted), and the three rules that caught the most under it. Each rule and its settings are in Controls; each agent's rule
 * activity is on Home's agents table.
 */
import Link from 'next/link';
import type { GovernanceRule, RouteNet, RuleActionCounts, UnknownGovernanceRule } from '@/lib/whiteroom/types';
import { RULE_LABELS, type GovernanceCounts } from '@/lib/governance';
import type { RouteTotals, RouteWatch } from '@/lib/analytics-metrics';
import { topCaught } from '@/lib/performance-overview';
import { fmtCost, fmtCount, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { ModeTag } from './primitives';

export function RulesSummary({ counts, byRuleId, rules, unknownRules, unavailable, routeWatch = null }: {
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
}) {
  const top = topCaught(counts, byRuleId, rules, unknownRules);
  const extra = counts ? [
    counts.paused ? `${fmtCount(counts.paused)} paused` : '',
    counts.stopped ? `${fmtCount(counts.stopped)} stopped` : '',
    counts.toldYou ? `${fmtCount(counts.toldYou)} alerted` : '',
    counts.trimmed ? `${fmtCount(counts.trimmed)} trimmed` : '',
  ].filter(Boolean) : [];

  return (
    <div className="wr-pcard" style={{ overflow: 'hidden' }}>
      <p className="wr-rules-line">
        {counts ? (
          <>
            <strong className="wr-strong">{fmtCount(counts.blocks)}</strong> blocked · <strong className="wr-strong">{fmtCount(counts.wouldBlocks)}</strong> would have acted
            {extra.length > 0 && <> · {extra.join(' · ')}</>}
          </>
        ) : <span className="wr-cap">{unavailable ? 'Rule activity couldn’t load, retrying on the next refresh' : 'Loading…'}</span>}
      </p>
      {counts && (
        <div className="wr-rules-top">
          {top.length === 0 ? (
            <p className="wr-cap" style={{ margin: 0, padding: '10px 0' }}>Nothing caught in this range.</p>
          ) : top.map((r, i) => {
            const inner = (
              <>
                <span className="wr-ctrl__name">{r.label}</span>
                <span className="wr-cap">
                  {r.blocked > 0 && <>blocked <strong className="wr-strong">{fmtCount(r.blocked)}</strong>{r.wouldBlock > 0 && ' · '}</>}
                  {r.wouldBlock > 0 && <>would have acted <strong className="wr-strong">{fmtCount(r.wouldBlock)}</strong></>}
                </span>
                {r.mode && <ModeTag mode={r.mode} />}
              </>
            );
            return r.ruleId
              ? <Link key={r.ruleId} href={`${ROUTES.controls}?rule=${encodeURIComponent(r.ruleId)}`} className="wr-ctrl__row">{inner}</Link>
              : <div key={`${r.label}:${i}`} className="wr-ctrl__row">{inner}</div>;
          })}
        </div>
      )}
      {routeWatch && routeWatch.calls > 0 && <RouteRow totals={routeWatch} mode="watch" rules={rules} />}
      {routeWatch?.routed && routeWatch.routed.calls + (routeWatch.routed.failedCalls ?? 0) + (routeWatch.routed.refusedCalls ?? 0) > 0 && <RouteRow totals={routeWatch.routed} mode="enforce" rules={rules} measured={typeof routeWatch.net?.savedMicros === 'number'} />}
      {routeWatch?.net && routeWatch.net.routed.periods + routeWatch.net.control.periods + routeWatch.net.unpricedPeriods > 0 && <RouteNetRow net={routeWatch.net} />}
    </div>
  );
}

/**
 * Model routing, measured: what the runs it routed cost against the runs it
 * left on the model asked for. Signed: a loss is said as a loss. Until there
 * are enough runs of each kind there is no figure, only the counts.
 */
function RouteNetRow({ net }: { net: RouteNet }) {
  const { routed, control, savedMicros, unpricedPeriods, groups, savedRange } = net;
  // The figure can cover part of the fleet: the rest still needs more runs.
  const waiting = savedMicros !== null ? groups?.waiting ?? 0 : 0;
  // Calls with missing usage: how far they could move the figure, and whether they leave part of the fleet unsaid.
  const range = savedMicros !== null && savedRange && savedRange.lowMicros !== savedRange.highMicros ? savedRange : null;
  const unsaid = groups?.inconclusive ?? 0;
  const signed = (micros: number) => `${micros < 0 ? '−' : ''}${fmtCost(Math.abs(micros))}`;
  const reported = (arm: RouteNet['routed']) => (arm.succeededRuns ?? 0) + (arm.failedRuns ?? 0);
  const failed = (arm: RouteNet['routed']) => arm.armFailedCalls ?? 0;
  const overQuota = (routed.armThrottledCalls ?? 0) + (control.armThrottledCalls ?? 0);
  const runs = <>{fmtCount(routed.periods)} routed {plural(routed.periods, 'run')}, {fmtCount(control.periods)} left on the model asked for</>;
  return (
    <div className="wr-rules-route">
      <div className="wr-ctrl__row">
        <span className="wr-ctrl__name">{RULE_LABELS.model_route} · measured</span>
        <span className="wr-cap">
          {savedMicros === null
            ? <>Not enough runs to measure yet · {runs} · more of each needed</>
            : <><strong className="wr-strong">{fmtCost(Math.abs(savedMicros))}</strong> {savedMicros >= 0 ? 'saved' : 'more spent'} · {runs}</>}
          {range && <> · {signed(range.lowMicros)} to {signed(range.highMicros)} once calls with missing usage are counted</>}
          {waiting > 0 && <> · covers part of your fleet so far</>}
          {unsaid > 0 && <> · {savedMicros === null ? 'too many calls with missing usage to say' : 'part of your fleet has too many calls with missing usage to say'}</>}
          {unpricedPeriods > 0 && <> · {fmtCount(unpricedPeriods)} not priced</>}
        </span>
      </div>
      {/* Beside the cost: whether the work got done, and whether calls failed, on each side. Shown once there is something to say. */}
      {reported(routed) + reported(control) > 0 && (
        <p className="wr-cap" style={{ margin: 0, padding: '0 0 4px' }}>
          Jobs your system reported: {fmtCount(routed.succeededRuns ?? 0)} of {fmtCount(reported(routed))} routed runs worked, {fmtCount(control.succeededRuns ?? 0)} of {fmtCount(reported(control))} left on the model asked for.
        </p>
      )}
      {failed(routed) + failed(control) + overQuota > 0 && (
        <p className="wr-cap" style={{ margin: 0, padding: '0 0 4px' }}>
          Calls that failed: {fmtCount(failed(routed))} of {fmtCount(routed.calls)} in routed runs, {fmtCount(failed(control))} of {fmtCount(control.calls)} in runs left on the model asked for.{overQuota > 0 && ` ${fmtCount(overQuota)} more were turned away as over quota.`}
        </p>
      )}
      <p className="wr-cap" style={{ margin: 0, padding: '0 0 10px' }}>What routed runs cost against runs left on the model asked for.{savedMicros !== null && ' It is in Saved in total, under Cost, and not in Saved by WhiteRoom.'}</p>
    </div>
  );
}

/**
 * Model routing: in Watch, the calls that could use a cheaper model; in
 * Enforce, the ones that went to one; and what they cost at each model. Its
 * own rows, apart from what rules caught: nothing was wrong with these calls.
 * The dollars are the same usage at list prices, so neither row is a saving
 * and neither is added to one.
 */
function RouteRow({ totals, mode, rules, measured = false }: { totals: RouteTotals; mode: 'watch' | 'enforce'; rules: GovernanceRule[] | null; /** The measured row is showing: the total uses that figure, not this row's difference. */ measured?: boolean }) {
  const routed = mode === 'enforce';
  // At least one call with a price: the dollars and the note about them show together or not at all.
  const hasDollars = totals.calls > totals.unpricedCalls;
  const own = (rules ?? []).filter((r) => r.ruleType === 'model_route');
  const inner = (
    <>
      <span className="wr-ctrl__name">{RULE_LABELS.model_route}</span>
      <span className="wr-cap">
        <strong className="wr-strong">{fmtCount(totals.calls)}</strong> {plural(totals.calls, 'call')} {routed ? 'went to a cheaper model' : 'could use a cheaper model'}
        {hasDollars && <> · <strong className="wr-strong">{fmtCost(totals.baselineMicros)}</strong> {routed ? 'on the model asked for' : 'as sent'}, <strong className="wr-strong">{fmtCost(totals.costMicros)}</strong> on the cheaper model</>}
        {totals.unpricedCalls > 0 && <> · {fmtCount(totals.unpricedCalls)} not priced</>}
        {/* Beside the calls that went through: ones the cheaper model didn't answer, and ones it refused, which went as the agent wrote them. */}
        {!!totals.failedCalls && <> · {fmtCount(totals.failedCalls)} got no answer</>}
        {!!totals.refusedCalls && <> · {fmtCount(totals.refusedCalls)} refused by the cheaper model, sent to the model asked for</>}
      </span>
      <ModeTag mode={mode} />
    </>
  );
  return (
    <div className="wr-rules-route">
      {/* One rule: the row opens it. Several: there is no single rule to open. */}
      {own.length === 1
        ? <Link href={`${ROUTES.controls}?rule=${encodeURIComponent(own[0].id)}`} className="wr-ctrl__row">{inner}</Link>
        : <div className="wr-ctrl__row">{inner}</div>}
      {/* A note on the dollars: only where the row has some. */}
      {hasDollars && <p className="wr-cap" style={{ margin: 0, padding: '0 0 10px' }}>{routed ? `The same usage at list prices.${measured ? '' : ' Until enough runs are measured, the difference is the estimate in Saved in total, under Cost.'}` : 'The same usage at list prices. Nothing was changed, so this isn’t a saving.'}</p>}
    </div>
  );
}

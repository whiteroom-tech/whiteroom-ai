'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { BarSeries, Button, MeterBar, ScoreRing, SplitBar, partPaint, useChartPoints } from '@whiteroom/ui';
import { usePoll } from '@/hooks/usePoll';
import { agentWeekFrom, loadWeekReads, WEEK_POLL_MS, type AgentWeek } from '@/lib/home-agents';
import { dayLabel, fmtCount, fmtTokens } from '@/lib/format';
import { CONTROL_ACTIVITY } from '@/lib/vocab';
import { outOfTen, scoreParts, scoreWorking, type ScorePart } from '@/lib/agent-scores';
import { weekRuleWords, weekTokens } from '@/lib/agent-detail';
import { tallyTotal } from '@/lib/governance';
import { RULE_BAR_WORDS } from '@/lib/home-week-chart';
import { ROUTES } from '@/lib/routes';
import { runBars, type RunDaysState } from '@/lib/agent-page';
import { jobsPct, jobsTone, type JobCounts } from '@/components/agent/JobOutcomes';
import { useTableView } from '@/components/agent/Disclosure';
import type { RecentRunsState } from '@/components/agent/RecentRuns';
import css from './agent-page.module.css';

const WITHOUT = 'Input without WhiteRoom, est.';
const NO_CALLS = 'No calls yet';
const PERIOD = 'Last 7 days';

/** A tile: a small label, one big number, one small chart. Its Table view (an icon button) lists every figure behind it, captioned with the period. */
function Tile({ label, empty, rows, children, foot }: {
  label: string;
  /** Said in place of the number and chart when there is nothing to draw. */
  empty?: React.ReactNode;
  rows: [string, React.ReactNode][];
  children?: React.ReactNode;
  /** Kept under the chart and under its table alike. */
  foot?: React.ReactNode;
}) {
  const [table, toggle] = useTableView(label);
  return (
    <section className={`wr-panel ${css.tile}`} aria-label={label} data-empty={empty ? '' : undefined}>
      <div className={css.tl}><h2>{label}</h2>{!empty && toggle}</div>
      {empty ? <p className={css.tcap}>{empty}</p> : table ? (
        <table className={`${css.kv} ${css.tk}`}>
          <caption className={css.kvCap}><span className="wr-sr-only">{label}, </span>{PERIOD}</caption>
          <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
      ) : children}
      {foot}
    </section>
  );
}

/**
 * One agent's last 7 days as four tiles: input saved (the two bars are
 * without and with WhiteRoom, on one scale), the score with its three parts,
 * rule activity, and runs per day with jobs as the customer's system
 * reported them. Each tile prints one number; the exact figures are in its
 * hover and its Table view. "How is the score worked out?" opens the parts
 * table and the worked sum under the tiles. Picking a day's bar on the Runs
 * tile hands the day to the page (`onPickDay`), which lists its runs.
 *
 * The same reads as Home's agent list. A part that has never loaded shows
 * "—", never 0; a refresh that fails keeps the last figures. "Last 7 days"
 * is printed once, over the tiles. An agent that has never made a call
 * (`neverCalled`) says "No calls yet" in each tile, with no chart; one that
 * has but is quiet this week shows the week's zeros as main did, and the
 * caption over the tiles says "No calls in the last 7 days".
 */
export function AgentWeekCard({ fleetId, authKey, agentId, preview, hasTaskType = false, onSetTaskType, jobs = null, onWeek, readAgain = 0, onRead, runs = { kind: 'unsupported' }, days = { kind: 'unsupported' }, pickedDay = null, onPickDay, neverCalled = false }: {
  fleetId: string;
  authKey?: string;
  agentId: string;
  /** /dev/agent sample: nothing is fetched. */
  preview?: AgentWeek;
  /** Whether the agent has a task type; without one the Cost row offers to set it. */
  hasTaskType?: boolean;
  /** Takes the visitor to the Task type field. */
  onSetTaskType?: () => void;
  /** Jobs the customer's system reported, last 7 days; null leaves the jobs line out. */
  jobs?: JobCounts | null;
  /** The week as it loads, for a page that needs it too (Setup says when Cost isn't scored). */
  onWeek?: (week: AgentWeek | undefined) => void;
  /** The page's newest runs and its runs-per-day read, for the Runs tile. */
  runs?: RecentRunsState;
  days?: RunDaysState;
  pickedDay?: string | null;
  onPickDay?: (day: string) => void;
  /** Changes when the page's poll works again after a read failed: this card reads again if its last read failed. */
  readAgain?: number;
  /** After each read: whether every one of its reads answered. */
  onRead?: (ok: boolean) => void;
  /** The agent has never made a call (no lifetime totals, no run number): only then do the tiles say "No calls yet". */
  neverCalled?: boolean;
}) {
  const [week, setWeek] = useState<AgentWeek | undefined>(preview);
  const [loaded, setLoaded] = useState(!!preview);
  const [how, setHow] = useState(false);
  const howId = useId();
  // The last read had a part that failed (its figures stayed as before, or empty).
  const weekFailed = useRef(false);
  const load = useCallback(async (stale: () => boolean) => {
    const { audit, scores, rules, agentCalls } = await loadWeekReads(fleetId, authKey, { agentId });
    if (stale()) return;
    // A read that failed keeps what loaded before; one that worked and doesn't mention the agent is none.
    setWeek((prev) => agentWeekFrom(prev, agentId, audit, scores, rules, agentCalls));
    setLoaded(true);
    weekFailed.current = !audit || !scores || !!scores.error || !rules || !agentCalls || 'error' in agentCalls;
    onRead?.(!weekFailed.current);
  }, [fleetId, authKey, agentId, onRead]);
  const { refresh } = usePoll(load, { intervalMs: WEEK_POLL_MS, enabled: !!fleetId && !preview });
  // The page's poll works again: a read that failed is tried once more, not left until the next 5-minute read.
  useEffect(() => {
    if (readAgain > 0 && weekFailed.current && !preview) refresh();
  }, [readAgain, refresh, preview]);
  useEffect(() => { onWeek?.(week); }, [week, onWeek]);

  const tokens = weekTokens(week);
  const score = week?.score;
  const rules = week?.rules;
  const dash = loaded ? '—' : '…';
  const parts = score ? scoreParts(score) : [];
  const working = scoreWorking(parts);
  // One score for the ring, the table and the worked sum: worked out from the
  // parts shown, else the engine's when no part has data.
  const shown = working?.score ?? (score?.score != null ? Math.round(score.score) : null);
  const ruleWords = rules ? weekRuleWords(rules) : null;
  const ruleTotal = rules ? tallyTotal(rules) : 0;
  const tone = jobsTone(jobs);
  const daysOk = days.kind === 'ok' ? days : null;
  const runTotal = daysOk ? daysOk.days.reduce((n, d) => n + d.runs, 0) : 0;
  const listed = runs.kind === 'ok' ? runs.runs.length : 0;
  // Every read answered and none has anything for this agent in these 7 days.
  const emptyWeek = loaded && !!tokens && tokens.without === 0 && !score && ruleTotal === 0 && runTotal === 0 && listed === 0 && days.kind !== 'loading' && runs.kind !== 'loading';
  // "No calls yet" only for an agent that has never called; a quiet week of an established one keeps its zeros.
  const none = emptyWeek && neverCalled ? NO_CALLS : undefined;
  const quiet = emptyWeek && !neverCalled;
  // Input unknown (an older engine, or its read failed): what was saved, without a % from a guessed base.
  const savedOnly = !tokens && (week?.saved ?? 0) > 0 ? `${fmtTokens(week!.saved!)} saved` : null;
  const less = tokens && tokens.saved > 0 ? `${fmtTokens(tokens.saved)} less (${tokens.pct}%)` : null;
  // Some activity: the figures open this agent's runs with rule activity. None or unknown: no link.
  const rulesHref = `${ROUTES.runs}?agent=${encodeURIComponent(agentId)}&show=rules`;
  const ruleLink = (inner: React.ReactNode, cls = 'wr-link') => (ruleTotal > 0 ? <Link prefetch={false} href={rulesHref} className={cls}>{inner}</Link> : inner);

  const jobsCap = jobs && tone && (
    <p className={css.tcap} title={`${fmtCount(jobs.success)} of ${fmtCount(jobs.success + jobs.failure)} jobs succeeded · last 7 days · reported by your system`}>
      <strong className={css.capFig} data-tone={tone}>{jobsPct(jobs)}%</strong> of reported jobs succeeded
    </p>
  );
  const jobRows: [string, React.ReactNode][] = jobs && tone ? [['Jobs succeeded, reported by your system', `${fmtCount(jobs.success)} of ${fmtCount(jobs.success + jobs.failure)} (${jobsPct(jobs)}%)`], ['Jobs failed', fmtCount(jobs.failure)]] : [];
  const bars = daysOk ? runBars(daysOk.days, daysOk.flaggedKnown) : [];

  return (<>
    <div className={css.week}>
    <p className={css.period} data-quiet={quiet || undefined}>{quiet ? 'No calls in the last 7 days' : PERIOD}</p>
    <div className={css.tiles} data-c5="tiles">
      <Tile
        label="Input saved"
        empty={none}
        rows={[[WITHOUT, tokens ? fmtTokens(tokens.without) : dash], ['With WhiteRoom', tokens ? fmtTokens(tokens.used) : dash], ['Saved', less ?? savedOnly ?? (tokens ? fmtTokens(0) : dash)]]}
      >
        {/* No input this week: the 0 main showed, not a 0% of nothing. */}
        <span className={css.big}>{tokens ? (tokens.without > 0 ? `${tokens.pct}%` : fmtTokens(0)) : savedOnly ? <small>{savedOnly}</small> : dash}</span>
        {tokens && tokens.without > 0 && <InputBars without={tokens.without} used={tokens.used} less={less} />}
        {tokens && tokens.without > 0 && <p className={css.tcap}>Without · with WhiteRoom</p>}
      </Tile>

      <Tile
        label="Score"
        empty={none ?? (shown == null ? dash : undefined)}
        rows={[['Score, out of 10', shown != null ? String(shown) : dash], ...parts.map((p): [string, React.ReactNode] => [p.label, p.value == null ? 'not scored' : `${outOfTen(p.value)} of 10`])]}
        // As on main: offered whenever the engine sent a score, even one with no part scored yet (the tile says "—"),
        // so the table's "not scored" reasons and its "Set a task type" button stay one click away.
        foot={score && (
          <button type="button" className={css.how} aria-expanded={how} aria-controls={howId} onClick={() => setHow((v) => !v)}>How is the score worked out?</button>
        )}
      >
        <div className={css.sc}>
          {shown != null && <ScoreRing score={shown} size={76} />}
          <ScoreParts parts={parts} />
        </div>
      </Tile>

      <Tile
        label={CONTROL_ACTIVITY}
        empty={none ?? (!ruleWords ? dash : undefined)}
        rows={(ruleWords ?? []).map((w): [string, React.ReactNode] => [w.word.charAt(0).toUpperCase() + w.word.slice(1), ruleLink(fmtCount(w.count))])}
      >
        {ruleWords && (<>
          <span className={css.big}>{fmtCount(ruleWords[0].count)} <small>{ruleWords[0].word}</small></span>
          {/* Hover only: its two counts are the caption under it, the one link to Audit. */}
          {rules && ruleTotal > 0 && (
            <SplitBar
              label={`${CONTROL_ACTIVITY}, last 7 days`}
              tabStop={false}
              format={fmtCount}
              parts={[
                { label: RULE_BAR_WORDS.acted, value: ruleTotal - rules.wouldBlocks, token: 'chart-2' },
                { label: `${RULE_BAR_WORDS.wouldAct} (Watch)`, value: rules.wouldBlocks, token: 'chart-neutral', pattern: 'hatch' },
              ]}
            />
          )}
          {ruleTotal > 0 && <p className={css.tcap}>{ruleLink(ruleWords.map((w) => `${fmtCount(w.count)} ${w.word}`).join(' · '), `wr-link ${css.capLink}`)}</p>}
        </>)}
      </Tile>

      <Tile
        label="Runs"
        empty={none}
        rows={[...(daysOk ? daysOk.days.map((d): [string, React.ReactNode] => [dayLabel(d.day), `${fmtCount(d.runs)}${daysOk.flaggedKnown && d.flagged ? ` · ${fmtCount(d.flagged)} flagged` : ''}`]) : [['Newest runs listed', runs.kind === 'ok' ? fmtCount(listed) : runs.kind === 'loading' ? '…' : '—'] as [string, React.ReactNode]]), ...jobRows]}
      >
        {daysOk ? (<>
          <span className={css.big}>{fmtCount(runTotal)} <small>{runTotal === 1 ? 'run' : 'runs'}</small></span>
          {runTotal > 0 && (
            <div className={css.mbars}>
              <BarSeries
                bars={bars}
                format={fmtCount}
                label={`Runs per day for ${agentId}, last 7 days. Arrow keys move between days, Enter lists a day’s runs.`}
                height={56}
                token="chart-1"
                footToken="warn"
                valueName="Runs"
                footName="Flagged"
                zeroTicks
                selectedKey={pickedDay ?? undefined}
                onSelect={onPickDay}
                // Below the bars, so the run count over them stays readable.
                tipPlacement="below"
              />
            </div>
          )}
        </>) : runs.kind === 'failed' || runs.kind === 'unsupported' ? (
          <p className={css.tcap}>{runs.kind === 'failed' ? 'Couldn’t load recent runs. Reload to try again.' : 'Recent runs aren’t available yet. Runs shows this agent’s events.'}</p>
        ) : (<>
          {/* No day counts (still out, failed, or an engine without them): the newest runs the page lists, no bars. */}
          <span className={css.big}>{runs.kind === 'ok' && days.kind !== 'loading' ? <>{fmtCount(listed)} <small>newest {listed === 1 ? 'run' : 'runs'}</small></> : '…'}</span>
          {days.kind === 'failed' && <p className={css.tcap} role="status">Couldn’t load runs per day.</p>}
        </>)}
        {jobsCap}
      </Tile>
    </div>
    </div>

    {score && (
      <section id={howId} className={`wr-panel ${css.howBody}`} hidden={!how} aria-label="How the score is worked out">
        <div className="wr-agent-week__scroll">
          <table className="wr-score-table">
            <thead><tr><th>Part</th><th className="is-num">Score</th><th>What it measures</th></tr></thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.label}>
                  <td>{p.label}</td>
                  <td className="is-num">{p.value == null ? <span className={css.cap}>not scored</span> : <><strong>{outOfTen(p.value)}</strong> <span className={css.cap}>of 10</span></>}</td>
                  <td>
                    {p.measures}
                    {p.value == null && (p.label === 'Cost' && !hasTaskType && onSetTaskType
                      ? <> <Button onClick={onSetTaskType}>Set a task type</Button> to include it.</>
                      : p.missing ? ` ${p.missing}` : '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {working && <p className={css.cap} style={{ margin: '10px 0 0' }}>The score is the average of the parts that have data, rounded: {working.sum}. Last 7 days.</p>}
      </section>
    )}
  </>);
}

/**
 * Input without and with WhiteRoom as two bars on the "without" scale, so the second is shorter by what was saved.
 * Hover only, no tab stop: its figures are in its accessible name and the tile's Table view.
 */
function InputBars({ without, used, less }: { without: number; used: number; less: string | null }) {
  const pts = useChartPoints({
    n: 2,
    tip: (i) => (i === 0
      ? { label: WITHOUT, rows: [{ name: 'Input', value: fmtTokens(without), token: 'chart-neutral', kind: 'block' }] }
      : { label: 'With WhiteRoom', rows: [{ name: 'Input', value: fmtTokens(used), token: 'chart-1', kind: 'block' }, ...(less ? [{ name: less, value: '' }] : [])] }),
  });
  return (
    <div className={`wr-chart ${css.hbs}`} role="group" aria-label={`Input in the last 7 days. ${WITHOUT} ${fmtTokens(without)}. With WhiteRoom ${fmtTokens(used)}${less ? `, ${less}` : ''}.`} {...pts.frameProps} tabIndex={undefined}>
      <span {...pts.pointProps(0)} className={css.hb} data-focus={pts.focused === 0 || undefined}><MeterBar value={without} max={without} token="chart-neutral" label={WITHOUT} interactive={false} /></span>
      <span {...pts.pointProps(1)} className={css.hb} data-focus={pts.focused === 1 || undefined}><MeterBar value={used} max={without} token="chart-1" label="With WhiteRoom" interactive={false} /></span>
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </div>
  );
}

/**
 * The score's three parts as thin labelled bars; a part with no score is an
 * empty outlined bar (the words are in the hover, the Table view and the
 * score's table). One tab stop: arrow keys move between the parts.
 */
function ScoreParts({ parts }: { parts: ScorePart[] }) {
  const said = (p: ScorePart) => (p.value == null ? 'not scored' : `${outOfTen(p.value)} of 10`);
  const pts = useChartPoints({
    n: parts.length,
    tip: (i) => ({ label: parts[i].label, rows: [parts[i].value == null ? { name: 'not scored', value: '' } : { name: 'of 10', value: outOfTen(parts[i].value!), token: 'chart-1', kind: 'block' }] }),
  });
  return (
    <div className={`wr-chart ${css.p3c}`} role="group" aria-label={`Score parts, each out of 10: ${parts.map((p) => `${p.label} ${said(p)}`).join(', ')}`} {...pts.frameProps}>
      {parts.map((p, i) => (
        <span key={p.label} {...pts.pointProps(i)} className={css.p3r} data-focus={pts.focused === i || undefined}>
          <span>{p.label}</span>
          <span className={css.p3bar} aria-hidden="true">
            {p.value == null
              ? <span className={css.p3none} style={partPaint('chart-neutral', 'outline')} />
              : <MeterBar value={p.value} max={100} token="chart-1" label={p.label} interactive={false} />}
          </span>
        </span>
      ))}
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </div>
  );
}

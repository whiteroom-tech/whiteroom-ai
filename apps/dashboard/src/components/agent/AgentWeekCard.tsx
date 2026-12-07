'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { Button, MeterBar, ScoreRing, SplitBar, partPaint, useChartPoints } from '@whiteroom/ui';
import { usePoll } from '@/hooks/usePoll';
import { agentWeekFrom, loadWeekReads, WEEK_POLL_MS, type AgentWeek } from '@/lib/home-agents';
import { fmtCount, fmtTokens } from '@/lib/format';
import { RULE_ACTIVITY } from '@/lib/vocab';
import { outOfTen, scoreParts, scoreWorking, type ScorePart } from '@/lib/agent-scores';
import { weekRuleWords, weekTokens } from '@/lib/agent-detail';
import { tallyTotal } from '@/lib/governance';
import { RULE_BAR_WORDS } from '@/lib/home-week-chart';
import { ROUTES } from '@/lib/routes';
import { jobsPct, jobsTone as jobsTone_, type JobCounts } from '@/components/agent/JobOutcomes';
import { useTableView } from '@/components/agent/Disclosure';
import css from './agent-page.module.css';

const WITHOUT = 'Input without WhiteRoom, est.';

/**
 * One agent's last 7 days, as bars with each figure printed beside its bar:
 * input without and with WhiteRoom on one scale, jobs as the customer's
 * system reported them, rule activity, and the score with its three parts.
 * "How is the score worked out?" opens the parts table and the worked sum.
 * Table view lists every figure. The same reads as Home's agent list. A part
 * that has never loaded shows "—", never 0; a refresh that fails keeps the
 * last figures.
 */
export function AgentWeekCard({ fleetId, authKey, agentId, preview, hasTaskType = false, onSetTaskType, jobs = null, onWeek }: {
  fleetId: string;
  authKey?: string;
  agentId: string;
  /** /dev/agent sample: nothing is fetched. */
  preview?: AgentWeek;
  /** Whether the agent has a task type; without one the Cost row offers to set it. */
  hasTaskType?: boolean;
  /** Takes the visitor to the Task type field. */
  onSetTaskType?: () => void;
  /** Jobs the customer's system reported, last 7 days; null leaves the Jobs bar out. */
  jobs?: JobCounts | null;
  /** The week as it loads, for a page that needs it too (Setup says when Cost isn't scored). */
  onWeek?: (week: AgentWeek | undefined) => void;
}) {
  const [week, setWeek] = useState<AgentWeek | undefined>(preview);
  const [loaded, setLoaded] = useState(!!preview);
  const [table, toggle] = useTableView();
  const [how, setHow] = useState(false);
  const howId = useId();
  const load = useCallback(async (stale: () => boolean) => {
    const { audit, scores, rules, agentCalls } = await loadWeekReads(fleetId, authKey, { agentId });
    if (stale()) return;
    // A read that failed keeps what loaded before; one that worked and doesn't mention the agent is none.
    setWeek((prev) => agentWeekFrom(prev, agentId, audit, scores, rules, agentCalls));
    setLoaded(true);
  }, [fleetId, authKey, agentId]);
  usePoll(load, { intervalMs: WEEK_POLL_MS, enabled: !!fleetId && !preview });
  useEffect(() => { onWeek?.(week); }, [week, onWeek]);

  const tokens = weekTokens(week);
  const score = week?.score;
  const rules = week?.rules;
  const dash = loaded ? '—' : '…';
  const parts = score ? scoreParts(score) : [];
  const working = scoreWorking(parts);
  // One score for the ring, the words and the worked sum: worked out from the
  // parts shown, else the engine's when no part has data.
  const shown = working?.score ?? (score?.score != null ? Math.round(score.score) : null);
  const ruleWords = rules ? weekRuleWords(rules) : null;
  const ruleTotal = rules ? tallyTotal(rules) : 0;
  const jobsTone = jobsTone_(jobs);
  // Input unknown (an older engine, or its read failed): what was saved, without a % from a guessed base.
  const savedOnly = !tokens && (week?.saved ?? 0) > 0 ? `${fmtTokens(week!.saved!)} saved` : null;
  const less = tokens && tokens.saved > 0 ? `${fmtTokens(tokens.saved)} less (${tokens.pct}%)` : null;
  const ruleFigures = ruleWords?.map((w, i) => <span key={w.word}>{i > 0 && <span className={css.cap}> · </span>}<strong className={css.fig}>{w.count}</strong> <span className={css.cap}>{w.word}</span></span>);
  // Some activity: the figures open this agent's runs with rule activity. None or unknown: no link.
  const ruleLink = (inner: React.ReactNode) => (ruleTotal > 0
    ? <Link prefetch={false} href={`${ROUTES.runs}?agent=${encodeURIComponent(agentId)}&show=rules`} className="wr-link">{inner}</Link>
    : inner);

  let top: React.ReactNode;
  if (table) {
    const rows: [string, React.ReactNode][] = [
      [WITHOUT, tokens ? fmtTokens(tokens.without) : dash],
      ['Input with WhiteRoom', [tokens ? fmtTokens(tokens.used) : dash, less ?? savedOnly].filter(Boolean).join(' · ')],
    ];
    if (jobs && jobsTone) rows.push(['Jobs succeeded, reported by your system', `${fmtCount(jobs.success)} of ${fmtCount(jobs.success + jobs.failure)} (${jobsPct(jobs)}%)`], ['Jobs failed', fmtCount(jobs.failure)]);
    if (ruleWords) for (const w of ruleWords) rows.push([`${RULE_ACTIVITY}: ${w.word}`, ruleLink(fmtCount(w.count))]);
    else rows.push([RULE_ACTIVITY, dash]);
    rows.push(['Score, out of 10', shown != null ? String(shown) : dash]);
    for (const p of parts) rows.push([p.label, p.value == null ? 'not scored' : `${outOfTen(p.value)} of 10`]);
    top = (<>
      <div className={css.weekHead}>
        <h2 id="agent-week" className="wr-panel__title" style={{ margin: 0 }}>Last 7 days</h2>
        {!score && toggle}
      </div>
      <table className={css.kv}>
        <caption className="wr-sr-only">Last 7 days</caption>
        <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody>
      </table>
    </>);
  } else {
    top = (
      <div className={css.weekRow}>
        <h2 id="agent-week" className="wr-panel__title" style={{ margin: 0 }}>Last 7 days</h2>
        <div className={css.inputs}>
          {/* Side by side, as the two figures were before the bars, and on one scale (the "without" one), so the second bar is shorter by what WhiteRoom saved. */}
          <div className={css.inBlock}>
            <span className={css.label}>{WITHOUT}</span>
            <div className={css.inRow}>
              <div className={css.bar}><MeterBar value={tokens?.without ?? null} max={tokens?.without ?? 0} token="chart-neutral" label={WITHOUT} format={fmtTokens} /></div>
              <span className={css.val}><strong className={css.fig}>{tokens ? fmtTokens(tokens.without) : dash}</strong></span>
            </div>
          </div>
          <div className={css.inBlock}>
            <span className={css.label}>With WhiteRoom</span>
            <div className={css.inRow}>
              <div className={css.bar}><MeterBar value={tokens?.used ?? null} max={tokens?.without ?? 0} token="chart-1" label="Input with WhiteRoom" format={fmtTokens} /></div>
              <span className={css.val}>
                <strong className={css.fig}>{tokens ? fmtTokens(tokens.used) : dash}</strong>
                {less && <span className={css.less}> {less}</span>}
                {savedOnly && <span className={css.less}> {savedOnly}</span>}
              </span>
            </div>
          </div>
          {jobs && jobsTone && (
            <div className={css.jobsRow}>
              <span className={css.label}><span className={css.jobs} data-tone={jobsTone}>Jobs</span><span className={css.labelRest}> · reported by your system</span></span>
              <div className={css.bar}>
                <SplitBar
                  label="Jobs, last 7 days, reported by your system"
                  format={fmtCount}
                  parts={[
                    { label: 'Succeeded', value: jobs.success, token: 'chart-1' },
                    { label: 'Failed', value: jobs.failure, token: 'chart-neutral', pattern: 'hatch' },
                  ]}
                />
              </div>
              <span className={css.val}><strong className={css.fig} data-tone={jobsTone}>{jobsPct(jobs)}%</strong> <span className={css.cap}>succeeded</span></span>
            </div>
          )}
        </div>

        <div className={css.rules}>
          <span className={css.label}>{RULE_ACTIVITY}</span>
          {rules && ruleTotal > 0 && (
            <SplitBar
              label={`${RULE_ACTIVITY}, last 7 days`}
              format={fmtCount}
              parts={[
                { label: RULE_BAR_WORDS.acted, value: ruleTotal - rules.wouldBlocks, token: 'chart-2' },
                { label: `${RULE_BAR_WORDS.wouldAct} (Watch)`, value: rules.wouldBlocks, token: 'chart-neutral', pattern: 'hatch' },
              ]}
            />
          )}
          <span>{ruleFigures ? ruleLink(ruleFigures) : <strong className={css.fig}>{dash}</strong>}</span>
        </div>

        <span className={css.ring}>
          {/* The ring shows the number (and names it to screen readers); the words beside it don't repeat it. */}
          {shown != null && <ScoreRing score={shown} size={52} />}
          <span><span className={css.label}>Score</span><br />{shown != null ? <span className={css.cap}>out of 10</span> : <strong className={css.fig}>{dash}</strong>}</span>
        </span>
        {!score && toggle}
      </div>
    );
  }
  return (
    <section className="wr-panel wr-agent-week" aria-labelledby="agent-week">
      {top}
      {/* The score's row stays in Table view too: the question, its table and the worked sum. */}
      {score && (<>
        <div className={css.discHead}>
          <button type="button" className={css.dhb} aria-expanded={how} aria-controls={howId} onClick={() => setHow((v) => !v)}>
            <span className={css.chev} aria-hidden="true">›</span>
            <span>How is the score worked out?</span>
          </button>
          {!table && <ScoreParts parts={parts} />}
          <span className={css.discEnd}>{toggle}</span>
        </div>
        <div id={howId} className={css.howBody} hidden={!how}>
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
        </div>
      </>)}
    </section>
  );
}

/**
 * The score's three parts as small bars, each with its number printed; a part
 * with no score is an empty outlined bar with the words. One tab stop: arrow
 * keys move between the parts.
 */
function ScoreParts({ parts }: { parts: ScorePart[] }) {
  const said = (p: ScorePart) => (p.value == null ? 'not scored' : `${outOfTen(p.value)} of 10`);
  const pts = useChartPoints({
    n: parts.length,
    tip: (i) => ({ label: parts[i].label, rows: [parts[i].value == null ? { name: 'not scored', value: '' } : { name: 'of 10', value: outOfTen(parts[i].value!), token: 'chart-1', kind: 'block' }] }),
  });
  return (
    <div className={`wr-chart ${css.parts3}`} role="group" aria-label={`Score parts, each out of 10: ${parts.map((p) => `${p.label} ${said(p)}`).join(', ')}`} {...pts.frameProps}>
      {parts.map((p, i) => (
        <span key={p.label} {...pts.pointProps(i)} className={css.p3} data-focus={pts.focused === i || undefined}>
          {p.label}
          <span className={css.p3bar} aria-hidden="true">
            {p.value == null
              ? <span className={css.p3none} style={partPaint('chart-neutral', 'outline')} />
              : <MeterBar value={p.value} max={100} token="chart-1" label={p.label} interactive={false} />}
          </span>
          {p.value == null ? <span>not scored</span> : <b>{outOfTen(p.value)}</b>}
        </span>
      ))}
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </div>
  );
}

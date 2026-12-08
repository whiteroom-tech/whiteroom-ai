'use client';

import { useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { Banner, Hint, SplitBar } from '@whiteroom/ui';
import { HELP } from '@/lib/metric-definitions';
import { WATCH_DEFINITION } from '@/lib/diagnosis/copy';
import type { FleetDiagnosis } from '@/lib/whiteroom/types';
import { diagnosisSummary, type DiagnosisState, type StatusLine } from '@/lib/diagnosis/model';
import { HEALTH_READ_FAILED, HEALTH_ROW_CAP, healthByAgent } from '@/lib/agent-health';
import { pendingHealthRow, untrackedSignals, unusualRow } from '@/lib/performance-insights';
import { checkGroups, healthCounts, healthHeadline } from '@/lib/performance-overview';
import { Disclosure } from '@/app/(citadel)/performance/_components/primitives';
import { ROUTES } from '@/lib/routes';
import { fmtCount, plural } from '@/lib/format';
import { DayBars, flaggedRunCount, weekday, type FlaggedRuns } from './UnusualBehaviour';

// The two sources' own definitions, plus the one WhiteRoom word their detail uses.
const HINT = `${HELP.unusualBehaviour} Not tracked yet: ${untrackedSignals().join(', ').toLowerCase()}. ${HELP.agentHealthCheck} ${WATCH_DEFINITION}`;

/** What the old line under the heading said, now in the heading's ⓘ. */
export const HEALTH_AS_OF = 'As of the last check. Flagged runs cover the last 7 days.';

/**
 * Agent health's two top lines, from the two reads the section already has: the
 * health check's headline (or that its read failed, or where a first check stands)
 * and the flagged-runs line. Shared by the card's header and the line under the tiles.
 */
export function healthTop({ flagged, diagnosis, state, line }: {
  flagged: FlaggedRuns;
  diagnosis: FleetDiagnosis | null;
  state: DiagnosisState;
  line: Pick<StatusLine, 'busy' | 'error'> | null;
}) {
  const count = flaggedRunCount(flagged);
  const summary = state === 'ready' ? diagnosisSummary(diagnosis) : null;
  const headline = summary ? healthHeadline(summary) : null;
  const failed = state === 'failed';
  // Before the first stored check, the check's own pending line; off, it says nothing.
  const pending = !summary && !failed ? pendingHealthRow(line) : null;
  const title = failed ? HEALTH_READ_FAILED : headline?.title ?? pending?.text ?? null;
  const flags = unusualRow({ count, atLeast: flagged.truncated, failed: flagged.failed });
  const problems = (summary?.openFindings ?? 0) > 0;
  const warn = problems || (count ?? 0) > 0;
  return { summary, headline, failed, title, flags, problems, warn };
}

/**
 * The card's first row, always on the page (the agent page links to its
 * heading): the title with its ⓘ, the check's status line and its action when
 * the check is on, and the report download when there's anything to report on.
 */
export function AgentHealthHeader({ line, onCheck, onReport }: {
  /** The health check's status line (checked when, checking, failed); null when it's off. */
  line: StatusLine | null;
  onCheck: () => void;
  /** Download the health report; absent: no link. Resolves to an error message, or null. */
  onReport?: () => Promise<string | null>;
}) {
  const [report, setReport] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  return (
    <>
      <div className="wr-hba__hd">
        <h2 id="agent-health-heading" tabIndex={-1} className="wr-section-head__title" style={{ display: 'inline-flex', alignItems: 'center' }}>Agent health<Hint text={`${HEALTH_AS_OF} ${HINT}`} /></h2>
        <div className="wr-health__status wr-cap">
          {line && (
            <span aria-live="polite" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', color: line.error ? 'var(--bad)' : undefined }}>
              {line.busy && <span className="dx-spin" aria-hidden />}
              <span>{line.text}</span>
              {line.action && <button type="button" className="wr-btn wr-btn--secondary wr-btn--h28" onClick={onCheck}>{line.action.label}</button>}
            </span>
          )}
          {onReport && (
            <button
              type="button" className="wr-link" disabled={report.busy}
              onClick={() => { setReport({ busy: true, error: null }); void onReport().then((error) => setReport({ busy: false, error }), () => setReport({ busy: false, error: 'The report couldn’t be made. Try again.' })); }}
            >{report.busy ? 'Preparing…' : 'Download report'}</button>
          )}
        </div>
      </div>
      {report.error && <p role="alert" className="wr-cap" style={{ margin: 0, padding: '0 20px 12px', color: 'var(--bad)' }}>{report.error}</p>}
    </>
  );
}

/** Agent health's one card: the header row, then what the section's reads found (or that they are still out). */
export function AgentHealthCard({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  return <div className="wr-pcard wr-hba">{header}{children}</div>;
}

/** The card's body while its two reads are out. */
export function HealthLoading() {
  return <p className="wr-cap wr-hba__loading">Loading agent health…</p>;
}

/**
 * Agent health › problems by agent, under the card's header row: the health
 * headline and the flagged-runs line (the header's second row), then a row per
 * agent with an open problem or a flagged run. Each problem opens its own
 * recommendation, where the fix is.
 */
export function HealthByAgent({ flagged, diagnosis, state, line, onOpenRec, onSelectAgent }: {
  flagged: FlaggedRuns;
  diagnosis: FleetDiagnosis | null;
  /** Where the health check's read stands: a failed read is said, never shown as nothing found. */
  state: DiagnosisState;
  line: StatusLine | null;
  onOpenRec: (recommendationId: string, agentId: string) => void;
  onSelectAgent: (agentId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const table = useMemo(() => healthByAgent(diagnosis, state, flagged), [diagnosis, state, flagged]);
  const { headline, failed, title, flags, problems, warn } = healthTop({ flagged, diagnosis, state, line });
  if (!title && !flags) return null;
  // The flagged-runs line: beside the health line, or the banner's own text when there is no health line.
  const flagsLine = flags ? <span className="wr-cap" style={{ color: flags.tone === 'warn' ? 'var(--warn-tx)' : undefined, fontWeight: flags.tone === 'warn' ? 600 : undefined }}>{flags.text}</span> : undefined;

  const rows = all ? table.rows : table.rows.slice(0, HEALTH_ROW_CAP);
  const cols = `wr-hba__row${table.showProblems ? ' wr-hba__row--checks' : ' wr-hba__row--noproblems'}${table.showFlags ? '' : ' wr-hba__row--noflags'}`;

  return (
    <section aria-label="Problems by agent" className="wr-hba__in">
      {/* The header's second row: the health headline in its tone, the flagged-runs line beside it. */}
      <div className={`wr-hba__top${warn ? ' wr-hba__top--warn' : headline ? ' wr-hba__top--ok' : ''}`}>
        <Banner
          variant={warn ? 'warn' : 'info'} icon={!failed && headline && !problems ? 'check' : undefined}
          actions={title ? flagsLine : undefined}
        >
          {title ? (
            <span className="wr-hba__headline">
              <span>
                <strong style={{ fontWeight: 600, color: problems ? 'var(--warn-tx)' : failed || !headline ? 'var(--tx2)' : 'var(--tx)' }}>{title}</strong>
              </span>
            </span>
          ) : flagsLine}
        </Banner>
      </div>

      {rows.length > 0 && (
        <>
          <div className={`${cols} wr-hba__head wr-cap`} aria-hidden="true">
            <span>Agent</span>
            {table.showProblems && <span>Open problems</span>}
            {!table.showProblems && <span>Flagged for</span>}
            {table.showProblems && <span>Checks</span>}
            {table.showFlags && <span style={{ display: 'grid', whiteSpace: 'nowrap' }}><span>Flagged runs</span><span style={{ fontWeight: 400 }}>{weekday(flagged.days[0])} → today</span></span>}
            {table.showFlags && <span style={{ textAlign: 'right' }}>Runs</span>}
          </div>
          {rows.map((r) => (
            <div key={r.agentId} className={cols}>
              <button type="button" className="wr-agent-link wr-hba__agent" title={r.agentId} onClick={() => onSelectAgent(r.agentId)}>{r.agentId}</button>
              <div className="wr-hba__problems">
                {r.tags.length > 0 && (
                  <span className="wr-hba__tags">
                    {r.tags.map((t) => (
                      <button key={t.recommendationId} type="button" className="wr-hba__tag" aria-label={`${t.title}: see the fix`} onClick={() => onOpenRec(t.recommendationId, r.agentId)}>{t.title}</button>
                    ))}
                  </span>
                )}
                {r.checkState && <span className="wr-cap">{r.checkState}</span>}
                {r.flaggedFor && <span className="wr-cap" style={{ color: 'var(--tx3)' }}>{table.showProblems ? 'Flagged for: ' : ''}{r.flaggedFor}</span>}
              </div>
              {table.showProblems && (r.checks && r.checks.passed + r.checks.problems + r.checks.needsData > 0
                ? (
                  <div className="wr-hba__checks">
                    {/* Not a tab stop: the row's problems are the buttons beside it; hover and the bar's name keep the counts. */}
                    <SplitBar
                      label={`Health checks for ${r.agentId}`} format={(v) => `${fmtCount(v)} ${plural(v, 'check')}`} height={10} tabStop={false}
                      parts={[
                        { label: 'Passed', value: r.checks.passed, token: 'ok' },
                        { label: plural(r.checks.problems, 'Problem'), value: r.checks.problems, token: 'warn' },
                        { label: 'Needs more data', value: r.checks.needsData, token: 'chart-neutral', pattern: 'outline' },
                      ]}
                    />
                  </div>
                )
                : <span className="wr-cap wr-hba__checks" title="No health check result for this agent yet">—</span>)}
              {table.showFlags && (r.perDay
                ? <DayBars agentId={r.agentId} perDay={r.perDay} days={flagged.days} max={table.max} />
                : <span className="wr-cap" title="Not among the newest flagged runs read">—</span>)}
              {table.showFlags && (r.total
                ? <Link href={`${ROUTES.runs}?agent=${encodeURIComponent(r.agentId)}&show=flagged`} className="wr-link wr-hba__runs" aria-label={`${fmtCount(r.total, table.atLeast)} flagged ${plural(r.total, 'run', 'runs', table.atLeast)} for ${r.agentId}`}>{r.runsLabel} →</Link>
                : <span className="wr-cap wr-hba__runs">{r.total === 0 ? '0 runs' : '—'}</span>)}
            </div>
          ))}
          {table.rows.length > rows.length && (
            <p className="wr-hba__foot"><button type="button" className="wr-link" onClick={() => setAll(true)}>Show all {table.rows.length}</button></p>
          )}
        </>
      )}
      {flagged.runs && flagged.truncated && <p className="wr-hba__foot wr-cap">Showing the newest {fmtCount(flagged.runs.length)} flagged runs.</p>}
    </section>
  );
}

const NOT_CHECKED = 'Not checked yet';

/**
 * Agent health › Health checks, folded: one row per check across agents,
 * problems first. Every check is always listed; the ones no agent has a
 * result for read "Not checked yet" and go last. Closed by default: each
 * problem is already in the table above, beside its fix.
 */
export function HealthChecks({ diagnosis }: { diagnosis: FleetDiagnosis | null }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const summary = diagnosisSummary(diagnosis);
  const groups = checkGroups(diagnosis);

  return (
    <div className="wr-pcard wr-hck" style={{ overflow: 'hidden' }}>
      <Disclosure first label="Health checks" note={summary ? healthCounts(summary) : NOT_CHECKED} open={open} onToggle={() => setOpen((v) => !v)} controls={bodyId}>
        <div className="wr-hck__row wr-hck__head wr-cap" aria-hidden="true">
          <span>Check</span><span>Problem in</span><span>Passed</span><span>Waiting for</span>
        </div>
        {groups.map((g) => (
          <div key={g.title} className="wr-hck__row">
            <span>{g.title}</span>
            <span className="wr-agent-name" style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--warn-tx)' }}>{g.problemAgents.join(', ')}</span>
            <span className={g.passed ? 'wr-cap wr-hck__ok' : 'wr-cap'}>
              {[g.passed ? `${g.passed} passed` : '', g.setAside ? `${g.setAside} set aside` : ''].filter(Boolean).join(' · ')}
            </span>
            <span className="wr-cap">
              {g.unchecked ? NOT_CHECKED : g.waiting.map((w) => <span key={w.note} style={{ display: 'block' }}>{w.note} · {w.agents} {plural(w.agents, 'agent')}</span>)}
            </span>
          </div>
        ))}
        {diagnosis && diagnosis.waiting.length > 0 && (
          <p className="wr-cap" style={{ margin: 0, padding: '10px 20px 14px' }}>
            Not checked yet: {diagnosis.waiting.map((w) => w.agentId).join(', ')} ({diagnosis.minCalls} calls a week needed).
          </p>
        )}
      </Disclosure>
    </div>
  );
}

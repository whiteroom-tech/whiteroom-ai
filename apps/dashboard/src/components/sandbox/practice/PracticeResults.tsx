'use client';

import type { RefObject } from 'react';
import Link from 'next/link';
import { FONT_DISPLAY } from '@whiteroom/ui';
import {
  billedLine, CATALOG, DISCLAIMER, endedBecause, fixLine, groupRows, headline, isPracticeProvider, openChecks, passCaveat, practiceAgent, rerunScope, ROW_STATUS_LABEL, shortId, summaryTone,
} from '@/lib/sandbox/practice/model';
import { canDownload } from '@/lib/sandbox/practice/report';
import type { PracticeReport, PracticeResult, PracticeRun } from '@/lib/sandbox/practice/types';
import { MemberCheck, RowGroups, type RowItem } from './PreflightRows';
import { IndustryTestResults } from './IndustryTestResults';
import { ROUTES } from '@/lib/routes';
import s from '../guided.module.css';
import p from './practice.module.css';
import { counted, plural } from '@/lib/format';
import { formatInZone } from '@/lib/zone-time';

const day = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric' });
const when = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A report's seven rows as the result and the live list show them. */
export function resultItems(r: Pick<PracticeReport, 'checks' | 'scope'>): RowItem[] {
  return groupRows(r).map((x) => ({
    row: x.row,
    tone: x.status === 'passed' ? 'pass' : x.status === 'failed' ? 'fail' : 'muted',
    label: x.partial ? 'Partly checked' : ROW_STATUS_LABEL[x.status],
    reason: x.reason,
    detailsLabel: counted(x.members.length, x.noun),
    // A guardrail's rules show without a click: which rules were tested is the point.
    open: x.noun === 'rule',
    details: x.members.length ? x.members.map((c) => <MemberCheck key={c.id} c={c} />) : undefined,
  }));
}

export type ResultAction = { kind: 'rerun'; scope: string[] } | { kind: 'three' };

/**
 * A practice test's result (§8): the verdict, what to fix or what stopped it,
 * every check with how we know, what was tested, and the next step. A test
 * that was ended has no result, only why it stopped.
 */
export function PracticeResults({ run, result, busy, heading, demo = false, onAction, onDownload, review }: {
  run: PracticeRun;
  /** The sample report (§7 Demo): made-up results, no actions but setting up a real test. */
  demo?: boolean;
  result: PracticeResult | null;
  busy: boolean;
  /** Focused when the result arrives. */
  heading?: RefObject<HTMLHeadingElement | null>;
  onAction: (a: ResultAction) => void;
  onDownload: () => void;
  /** An industry test's "Start a review" (industry checks Phase 2): left out, it isn't offered. */
  review?: { busy: boolean; error: string | null; onStart: () => void };
}) {
  const r = result?.report ?? null;
  const ended = run.lifecycle !== 'finished';
  const head = r ? headline(r) : 'Didn’t finish';
  const t = r ? summaryTone(r) : 'neutral';
  const tone = t === 'pass' ? s.summaryPass : t === 'fail' ? s.summaryFail : '';
  const scope = r ? rerunScope(r) : null;
  const caveat = r ? passCaveat(r) : null;
  const open = r ? openChecks(r).filter((c) => c.status !== 'passed') : [];
  const fixes = r ? open.map((c) => ({ c, fix: fixLine(c, r) })).filter((x) => x.fix) : [];
  const who = practiceAgent(run.sample, run.agentId);
  const model = r?.tested.modelsUsed[0] ?? r?.tested.modelRequested;
  const provider = r?.tested.provider;

  return (
    <div className={p.wrap}>
      {demo && (
        <div className={s.notice} role="status">
          A sample report with made-up results, to show what a test gives you. It didn’t test your agent.{' '}
          <Link href={ROUTES.practiceTest}>Set up a test →</Link>
        </div>
      )}
      <div className={`${s.summary} ${tone}`}>
        <h2 ref={heading} tabIndex={-1} className={s.summaryHead} style={{ fontFamily: FONT_DISPLAY, fontSize: 'var(--fs-card)' }}>{head}</h2>
        <div>{[run.sourceFleetId, who, model, run.endedAt && when(run.endedAt)].filter(Boolean).join(' · ')}</div>
        {caveat && <div style={{ marginTop: 4 }}>{caveat}</div>}
        {!ended && run.endReason && <div style={{ marginTop: 4 }}>{endedBecause(run.endReason)}</div>}
      </div>

      {(ended || !r) && (
        <section className={s.card}>
          <h3 className={s.sectionTitle}>What stopped the test</h3>
          <p>{ended ? endedBecause(run.endReason) : 'This result is no longer kept: results are kept for 30 days.'}</p>
          <Link className={`${s.btn} ${s.btnPrimary}`} href={ROUTES.practiceTest}>Start a new test</Link>
        </section>
      )}

      {r && <>
        {fixes.length > 0 && (
          <section className={s.card}>
            <h3 className={s.sectionTitle}>{r.verdict === 'incomplete' ? 'What stopped the test' : 'What to fix'}</h3>
            {fixes.map(({ c, fix }) => (
              <div key={c.id} style={{ marginBottom: 10 }}>
                <div className={s.checkName}>{c.mode ? `${c.label} · ${c.mode}` : c.label}</div>
                <p className={p.fix}>{fix}</p>
              </div>
            ))}
          </section>
        )}

        {!demo && <div className={s.btnRow} style={{ marginBottom: 14 }}>
          {scope && <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={() => onAction({ kind: 'rerun', scope })}>
            {r.verdict === 'not_passed' ? 'Rerun failed checks' : 'Rerun checks that didn’t run'}
          </button>}
          {r.verdict === 'passed' && !r.sample && r.runs === 1 && r.profile !== 'quick' && <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={() => onAction({ kind: 'three' })}>Run it 3 times</button>}
          {canDownload(r) ? <button type="button" className={`${s.btn} ${s.btnSecondary}`} disabled={busy} onClick={onDownload}>Download report</button>
            : <span className={s.small} style={{ alignSelf: 'center' }}>{r.sample ? 'Download needs a test of your own agent.' : 'Download needs a full test, not a rerun.'}</span>}
        </div>}

        <section className={s.card} aria-label="Checks">
          <RowGroups items={resultItems(r)} />
        </section>

        <IndustryTestResults report={r} canReview={!demo && !ended && !run.sample && !r.sample && !!review}
          busy={review?.busy} error={review?.error} onStartReview={review?.onStart} />

        <details className={s.card}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>What was tested</summary>
          <dl className={p.facts}>
            <dt>Fleet</dt><dd>{r.tested.fleet}</dd>
            <dt>Agent</dt><dd>{practiceAgent(r.sample, r.tested.agent)} <span className={s.small}>(sent by the CLI, not verified)</span></dd>
            {provider && <><dt>Provider</dt><dd>{isPracticeProvider(provider) ? CATALOG.providers[provider].label : provider}
              {r.tested.proxyKeyDisplayPrefix && <span className={s.small}> (the key you picked from Fleet key{r.tested.keyHint ? `, ending ${r.tested.keyHint}` : ''})</span>}</dd></>}
            <dt>Adapter (reported by the CLI)</dt><dd>{r.tested.adapter ?? '—'}</dd>
            <dt>Model asked for</dt><dd>{r.tested.modelRequested ?? '—'}</dd>
            <dt>Model used</dt><dd>{r.tested.modelsUsed.join(', ') || '—'}</dd>
            <dt>Runs</dt><dd>{r.runs}{r.scope ? ` · rerun of ${r.scope.length} ${plural(r.scope.length, 'check')}` : ''}</dd>
            <dt>CLI version</dt><dd>{r.tested.cli ?? '—'}</dd>
            <dt>Test version</dt><dd>{r.testVersion}</dd>
            {r.how.memoryLimitAdjusted && <><dt>Room</dt><dd>Given more room during the test</dd></>}
          </dl>
        </details>
        {!demo && <p className={s.small}>{billedLine(r)}</p>}
      </>}

      <p className={s.small}>{DISCLAIMER}</p>
      {!demo && <div className={s.footer}>
        {[
          result?.detailsKeptUntil && `Full details kept until ${day(result.detailsKeptUntil)}`,
          result?.summaryKeptUntil && `this result until ${day(result.summaryKeptUntil)}`,
          `Test ${shortId(run.id)}`,
        ].filter(Boolean).join(' · ')}
      </div>}
    </div>
  );
}

'use client';

import { StatusBadge } from '@/components/audit/StatusBadge';
import { PASSED_ROW_NOTE } from '@/lib/packs';
import { industryTestOfReport } from '@/lib/sandbox/industry/test';
import type { PracticeReport } from '@/lib/sandbox/practice/types';
import s from '../guided.module.css';
import p from './practice.module.css';

/**
 * The industry test's rows, under the industry's questions (industry checks
 * Phase 2), below a result's eight rows. Then "Start a review", for a
 * finished test of the owner's own agent. A test with no industry shows none
 * of this: its result is exactly as before.
 */
export function IndustryTestResults({ report, canReview, busy = false, error = null, onStartReview }: {
  report: Pick<PracticeReport, 'industry' | 'checks'>;
  /** A finished test of the agent (not the sample agent), so a review can be made from it. */
  canReview: boolean;
  busy?: boolean;
  /** Why Start a review didn't work. */
  error?: string | null;
  onStartReview?: () => void;
}) {
  const view = industryTestOfReport(report);
  if (!view) return null;
  return <>
    <section className={s.card} aria-labelledby="industry-test-title" data-testid="industry-test">
      <h3 id="industry-test-title" className={s.sectionTitle}>Industry test: {view.title}</h3>
      <p className={s.small} style={{ marginTop: 0 }}>{view.passed} of {view.total} passed</p>
      {view.groups.map((g) => (
        <div key={g.question.id} className={p.group}>
          <p className={s.small} style={{ margin: '12px 0 6px', fontWeight: 600 }}>{g.question.label}</p>
          {g.rows.map((r) => (
            <div key={r.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px', padding: '6px 0' }}>
              <StatusBadge status={r.status} />
              <span style={{ flex: '1 1 260px', minWidth: 0 }}>
                <span style={{ fontWeight: 500 }}>{r.label}</span>
                {r.reason && <span className={p.meta}> · {r.reason}</span>}
              </span>
            </div>
          ))}
        </div>
      ))}
      <p className={s.small} style={{ marginTop: 12 }}>Who owns the agent and where its data goes are fleet settings a test can’t show. The review checks those. {PASSED_ROW_NOTE}</p>
    </section>
    {canReview && onStartReview && (
      <section className={s.card} aria-labelledby="start-review-title">
        <h3 id="start-review-title" className={s.sectionTitle}>Taking this agent to your AI committee?</h3>
        <p className={s.small} style={{ marginTop: 0 }}>A review adds the fleet settings and a sign-off to these results, and keeps the record in Audit.</p>
        <div className={s.btnRow}>
          <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={onStartReview}>{busy ? 'Starting…' : 'Start a review'}</button>
        </div>
        {error && <p className={s.small} role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
      </section>
    )}
  </>;
}

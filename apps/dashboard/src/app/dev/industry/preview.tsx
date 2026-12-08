'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SegmentedControl, Toggle } from '@whiteroom/ui';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/citadel/PageChrome';
import { IndustryStatus } from '@/components/audit/IndustryChecks';
import { ToolTags } from '@/components/audit/ToolTags';
import { ReviewBodyView, useReviewsSection } from '@/components/audit/Reviews';
import { AgentReview } from '@/components/agent/AgentReview';
import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import { complianceHref } from '@/lib/packs';
import { allRows, reviewRefusal } from '@/lib/reviews';
import { toolLabelsOf } from '@/lib/agent-register';
import { ExamExportView, saveReadableCopy } from '@/components/audit/ExamExport';
import { examExportHtml } from '@/lib/exam-export-report';
import { EXPORT_STATES, sampleSignedExport } from './export-samples';
import { SAMPLE_AGENTS, SAMPLE_FLEET, olderEngine, SAMPLE_NOW, sampleReview, sampleStatusView, summaryFailed, sampleView, withAgentRules, withChanges, withSampleLines, withSampleTypes, withSourceEdges, withWhere, withCounsel, withSecondPack, sampleAreas, SAMPLE_PACK_B } from './sample';
import { REVIEW_STATES, SAMPLE_LINK_AGENTS, SAMPLE_NAMES, SAMPLE_REVIEWS, sampleFootprint, sampleRegister, SAMPLE_REGISTER, SAMPLE_REGISTER_DEPS, type ReviewSampleState } from './review-samples';

/** The forms a review page can open with (?form=): a refused sign-off, or exceptions filled in wrong. */
const FORMS = {
  errors: { outcome: 'approved_with_exceptions' as const, exceptions: { 'ins.tools_blocked': { reason: '', owner: 'x'.repeat(130), endsOn: '2026-01-01' } }, check: true },
  approve: { outcome: 'approved' as const, check: true },
  exceptions: { outcome: 'approved_with_exceptions' as const, exceptions: { 'ins.tools_blocked': { reason: 'cancel_policy is retired next sprint.', owner: 'Marcus Lee', endsOn: '' } } },
};

/**
 * ?review=<agent id>: that agent's review. ?reviewPage=<state>: one review's
 * page (&role=reviewer as a reviewer; &form=errors|approve|exceptions with the
 * form filled in; &refuse=1 makes Sign off answer with the engine's refusal).
 * &footprint=incomplete|empty|error|loading|hidden|seen|data|seen-data: the footprint's states on
 * either review; seen adds the places each tool was asked to use, data the kinds
 * of data seen, seen-data both ("Use as label" shows for the owner with
 * &register=empty|full, never for a reviewer or on a review's page).
 * A review page shows the footprint once linked. &changes=1: change
 * detection on, for the table and an agent's review (reviewPage=changed,
 * not-checked, not-recorded, tools-not-compared for a review's page).
 * &register=empty|full|not-noted|reviewer: an agent's review with its register
 * panel (reviewer: read-only); a review's page shows the full register's tool
 * labels in the footprint with any value.
 * &statuses=1: an engine with the sign-off summary, every agent status shown
 * (&agents=0 to 2000 for that many agents; &status=gaps for agents that may
 * be missing; &status=failed for a summary the engine couldn't read).
 * Without it the reply is an older engine's. &sources=edge: the pack's
 * sources with a missing `where`, one no row cites and a key it doesn't list. &role=reviewer: the page as a
 * fleet's reviewer sees it.
 * &rules=on|none|old|failed: the rules for each agent's work (made-up types
 * and sources): on the page, `on` hands each agent an area in turn, `none`
 * gives none an area, `old` is an engine with no agent types, `failed` an
 * areas read that failed. On an agent's review (?review=<id>&rules=on with
 * &register=full|empty|reviewer and &area=catastrophe|reserves|fraud|none),
 * the area comes from its register; with &register=empty the owner can pick
 * an area in the register and Save, and the rules show without a reload.
 * &where=on|notset|partial: where agents operate, on the page and on an agent's review (on: some states, every US
 * state and not set; notset: no agent has a place; partial: some agents' values couldn't be read). Without it the
 * reply is an older engine's, a fleet with it off, or one whose read failed: nothing about places shows. With
 * &role=reviewer (or &register=reviewer on a review) the same lines show and nothing can be changed. The Setup
 * panel's own states are on /dev/agent?where=….
 * Otherwise the Compliance checks page with its reviews list, and the owner's
 * exam export panel: &export=idle|busy|done|reviewed|left-out|changed|where-changed|too-many|too-big|running|timed-out|unreadable
 * for its states, or &export=html for the readable copy (&draft=0: counsel reviewed; &where=on: with where each
 * agent operates). Nothing is fetched.
 * &counsel=draft|reviewed: the pack's counsel review on the page, an agent's review and a review's page (draft: the
 * Draft label shows; without it an older engine's reply, and nothing is said). &packs=2: a made-up second pack in the
 * chooser, with its own words for its lines and a Draft mapping. &areas=one|b|both|old: the register's areas on an
 * agent's review (&register=empty|full) as one pack, the second pack, both, or an older engine's reply give them.
 */
export function IndustryPreview() {
  const q = useSearchParams();
  const reviewer = q.get('role') === 'reviewer';
  const reviews = useReviewsSection(SAMPLE_FLEET, {
    reviewFleet: reviewer ? SAMPLE_FLEET : undefined, reviewer,
    preview: q.get('reviews') === 'none' ? { kind: 'ok', reviews: [] } : q.get('reviews') === 'error' ? { kind: 'error' } : q.get('reviews') === 'loading' ? { kind: 'loading' } : { kind: 'ok', reviews: SAMPLE_REVIEWS },
  });
  // The export row opens with a state that holds a result, as it does after a download.
  const [pick, setPick] = useState('insurance');
  const counsel = q.get('counsel');
  const [exportOpen, setExportOpen] = useState(() => !['idle', 'busy'].includes(q.get('export') ?? 'idle'));
  const review = q.get('review');
  const page = q.get('reviewPage') as ReviewSampleState | null;
  const footprint = sampleFootprint(q.get('footprint'));
  const changes = q.get('changes') === '1';
  const exportState = q.get('export') ?? 'idle';
  const edges = q.get('sources') === 'edge';
  const shown = (v: ReturnType<typeof sampleView>) => { const w = changes ? withChanges(v) : v; return withWhere(edges ? withSourceEdges(w) : w, q.get('where')); };
  if (page && Object.hasOwn(REVIEW_STATES, page)) {
    const base = REVIEW_STATES[page];
    const detail = counsel === 'draft' || counsel === 'reviewed' ? { ...base, counselReviewedOn: counsel === 'draft' ? null : '2026-12-01' } : base;
    const form = q.get('form') as keyof typeof FORMS | null;
    const refuse = q.get('refuse') === '1';
    return (
      <AppShell>
        <div className="wr-runs-page">
          <div className="wr-agent-crumb"><Link href={complianceHref()} className="wr-crumb">&larr; Compliance checks</Link></div>
          <PageHeader title="Compliance checks" fleetId={SAMPLE_FLEET} badge={reviewer ? <span className="wr-agent-cap">Reviewer</span> : undefined} />
          <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <div className="wr-agent-page">
              <ReviewBodyView detail={detail} role={reviewer ? 'reviewer' : 'owner'} names={SAMPLE_NAMES} agents={SAMPLE_LINK_AGENTS}
                footprint={detail.review.agentId ? footprint : { kind: 'hidden' }}
                labels={q.get('register') ? toolLabelsOf(SAMPLE_REGISTER) : undefined}
                formInitial={form && Object.hasOwn(FORMS, form) ? FORMS[form] : undefined}
                onLink={async () => null}
                onSignoff={async () => (refuse ? reviewRefusal(new WhiteRoomApiError('HTTP 409', 409, 'Each row that didn’t pass needs an exception.', 'exception_missing', 'ins.tools_blocked'), allRows(detail)) : null)} />
            </div>
          </div>
        </div>
      </AppShell>
    );
  }
  if (review && SAMPLE_AGENTS.some((a) => a.agentId === review)) {
    const rules = q.get('rules');
    const reviewView = rules === 'on' ? withSampleLines(withSampleTypes(sampleReview(review)), q.get('lines')) : sampleReview(review);
    const registerKind = q.get('register');
    const asReviewer = registerKind === 'reviewer';
    return (
      <AppShell>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: 1 }}>
          <AgentReview fleetId={SAMPLE_FLEET} agentId={review} packId="insurance" preview={withCounsel(shown(asReviewer ? { ...reviewView, reviewer: true } : reviewView), counsel)} previewFootprint={footprint}
            previewAreas={sampleAreas(q.get('areas'))}
            previewRegister={sampleRegister(registerKind, review, q.get('area'))} previewRegisterDeps={SAMPLE_REGISTER_DEPS} reviewer={asReviewer} />
        </div>
      </AppShell>
    );
  }
  const asked = q.get('agents');
  const count = asked === null ? null : Math.min(2000, Math.max(0, Math.floor(Number(asked)) || 0));
  const state = q.get('status');
  // Built only when a status sample is asked for.
  const summary = () => (state === 'failed' ? summaryFailed(sampleStatusView(count ?? 10)) : sampleStatusView(count ?? 10, state === 'gaps'));
  const first = withCounsel(withSampleLines(withAgentRules(shown(q.get('statuses') === '1' ? summary() : count !== null ? olderEngine(summary()) : sampleView()), q.get('rules')), q.get('lines')), counsel);
  const two = q.get('packs') === '2';
  const view = two && pick === SAMPLE_PACK_B.id ? withSecondPack(first) : first;
  const chooser = two ? <SegmentedControl<string> label="Industry" value={pick} size={26} onChange={setPick} options={[{ value: 'insurance', label: 'Insurance' }, { value: SAMPLE_PACK_B.id, label: SAMPLE_PACK_B.name }]} /> : null;
  return (
    <AppShell>
      <div className="wr-runs-page">
        <PageHeader title="Compliance checks" fleetId={SAMPLE_FLEET} badge={reviewer ? <span className="wr-agent-cap">Reviewer</span> : undefined} />
        <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
          {reviewer ? <IndustryStatus key={view.status.pack.id} view={{ ...view, reviewer: true }} reviewFleet={SAMPLE_FLEET} now={SAMPLE_NOW} reviewsLine={reviews.line} chooser={chooser} /> : (
            <IndustryStatus key={view.status.pack.id} view={view} reviewsLine={reviews.line} chooser={chooser} toggle={<Toggle checked label={`${view.status.pack.name} checks`} onChange={() => {}} />} now={SAMPLE_NOW}
              fleetId={SAMPLE_FLEET} onLinesSaved={() => {}} linesSave={async () => { if (q.get('linesSave') === 'fail') throw new Error('preview'); }}
              tools={<ToolTags fleetId={SAMPLE_FLEET} agents={SAMPLE_AGENTS.map((a) => a.agentId)} preview={{ tools: ['deny_claim', 'cancel_policy'], version: 3, seen: ['deny_claim', 'read_claim', 'save_note'] }} />} />
          )}
          {!reviewer && <ExamExportView state={(Object.hasOwn(EXPORT_STATES, exportState) ? EXPORT_STATES[exportState] : EXPORT_STATES.idle)()} packId="insurance"
            open={exportOpen} onToggle={() => setExportOpen((o) => !o)} onDownload={() => {}} onReadable={(done) => saveReadableCopy(done.signed, undefined, done.leftOut ?? null)} />}
          {exportState === 'html' && (
            <iframe title="Exam export, readable copy" srcDoc={examExportHtml(sampleSignedExport(q.get('draft') !== '0', q.get('where') === 'on'))} sandbox="" style={{ width: '100%', height: 900, border: '1px solid var(--line)', borderRadius: 14 }} />
          )}
          {reviews.row}
        </div>
      </div>
    </AppShell>
  );
}

'use client';

// Reviews and sign-off (industry checks build spec Rev 10, Phase 2: N7, N13,
// D7). A review is made from a finished industry test ("Start a review" in
// the Sandbox) and lives in Compliance checks: a list of the fleet's
// reviews, and one review's page with its practice-test rows, its setting
// rows, its state and why it needs another look, the sign-off form and the
// sign-off history. The owner links a review to the production agent it is
// for, by picking the agent; never by a name match. The fleet's reviewers
// see the same pages and sign off as themselves, with no owner's statement.
// Everything shown is the engine's reply as it came; the form's checks
// mirror the engine's, and its refusal is still shown with the rows it names.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, DataTable, FONT_MONO, Panel, SegmentedControl, StatusPill, Tag, TextInput, type Column } from '@whiteroom/ui';
import { PageHeader } from '@/components/citadel/PageChrome';
import { StatusBadge } from '@/components/audit/StatusBadge';
import { reviewSignerNames } from '@/lib/review-actions';
import { agentNamesGet, ControlDeniedError, governanceList, isUnknownAction, reviewGet, reviewLink, reviewSignoff, reviewsList, WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { ReviewDetail, ReviewListItem, ReviewOutcome, ReviewRowResult, ReviewSignoffInput, ReviewState } from '@/lib/whiteroom/types';
import { complianceHref, coverageText, DRAFT_LABEL, EVIDENCE_LABEL, isDraft, focusLinkTarget, rowFix, PASSED_ROW_NOTE, reviewerIndustryHref } from '@/lib/packs';
import { counted } from '@/lib/format';
import { Disclosure } from '@/components/agent/Disclosure';
import {
  allRows, checkSignoff, EXCEPTION_ERROR, EXCEPTION_LIMITS, exceptionWindow, failingRows, FORM_ERROR, groupReviewRows, OUTCOME_LABEL, ownerConfirmedText, ownerStatementText, requiredReasonText,
  reviewDay as day, REVIEW_ID_RE, reviewPageHref, reviewRefusal, reviewTitle, rowCounts, SIGNOFF_NOTE, signerText, STATE_LABEL, STATE_TONE, type ExceptionDraft, type SignoffCheck, type SignoffDraft,
} from '@/lib/reviews';
import { ROUTES } from '@/lib/routes';
import { INDUSTRY_PLAN_LINE, PLAN_REQUIRED } from '@/lib/industry-plan-words';
import { PlanLine } from '@/components/audit/PlanLine';
import { saveBlob } from '@/lib/download';
import { reviewReportFileName, reviewReportHtml } from '@/lib/review-report';
import { FootprintSection, useFootprint } from '@/components/audit/Footprint';
import { FOOTPRINT_QUESTION, reportFootprint, withoutSeen, type FootprintLoad } from '@/lib/footprint';
import { toolLabelsOf, type ToolLabels } from '@/lib/agent-register';
import { useAgentRegister } from '@/components/identity/AgentRegisterPanel';
import { ChangeLines } from '@/components/audit/ChangeWatch';

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;

/** A review's state, as the shared status pill shows it. */
export function ReviewStateBadge({ state }: { state: ReviewState }) {
  return <span data-state={state} style={{ display: 'inline-flex' }}><StatusPill label={STATE_LABEL[state]} tone={STATE_TONE[state]} /></span>;
}

// ── The list ─────────────────────────────────────────────────────────────

/**
 * What a reviews read came to, kept apart: an engine without reviews, or a
 * viewer who may not read them (`hidden`: nothing shows); a failed or
 * unreadable reply (`error`: says so, with Try again); or the list.
 */
export type ReviewsLoad = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'error' } | { kind: 'ok'; reviews: ReviewListItem[] };

export function reviewsLoadOf(e: unknown): ReviewsLoad {
  // Below Individual (D5): the Compliance checks page and the agent's review already say so in their one line.
  if (e instanceof WhiteRoomApiError && e.code === PLAN_REQUIRED) return { kind: 'hidden' };
  if (isUnknownAction(e) || e instanceof ControlDeniedError) return { kind: 'hidden' };
  if (e instanceof WhiteRoomApiError && (e.code === 'not_available' || e.status === 401 || e.status === 403)) return { kind: 'hidden' };
  return { kind: 'error' };
}

/** Reads a fleet's reviews. A reply that lands after the fleet changed is dropped. */
export function useReviews(fleetId: string, read: typeof reviewsList = reviewsList, skip = false) {
  const [state, setState] = useState<{ fleetId: string; load: ReviewsLoad } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  const load = useCallback(async () => {
    if (skip) return;
    const asked = fleetId;
    setState({ fleetId: asked, load: { kind: 'loading' } });
    const next = await read(asked).then((r): ReviewsLoad => ({ kind: 'ok', reviews: r.reviews }), reviewsLoadOf);
    if (current.current === asked) setState({ fleetId: asked, load: next });
  }, [fleetId, read, skip]);
  useEffect(() => { void load(); }, [load]);
  return { load: state?.fleetId === fleetId ? state.load : { kind: 'loading' } as ReviewsLoad, reload: load };
}

/** Who a review is for: its linked agent, or the agent the test ran as while it isn't linked. */
function agentLine(r: Pick<ReviewListItem, 'agentId' | 'practiceAgentId' | 'origin'>): string {
  if (r.agentId) return r.agentId;
  return `Not linked · tested as ${r.practiceAgentId}${r.origin === 'sandbox' ? ' in the Sandbox' : ''}`;
}

/**
 * The fleet's reviews, newest first: each with its state and latest
 * sign-off. `agentId`: only the reviews linked to that agent (the agent's
 * review page). `reviewFleet`: a reviewer's, so each link names the fleet.
 */
export function ReviewsList({ fleetId, reviewFleet, agentId, reviewer = false, read, preview, compact = false }: {
  fleetId: string;
  reviewFleet?: string;
  agentId?: string;
  reviewer?: boolean;
  read?: typeof reviewsList;
  /** A read already made (Compliance checks' shared one), or sample data for /dev and tests: nothing is fetched. */
  preview?: ReviewsLoad;
  /** A short list for a side panel. */
  compact?: boolean;
}) {
  const live = useReviews(fleetId, read ?? reviewsList, !!preview);
  const load = preview ?? live.load;
  if (load.kind === 'hidden') return null;
  if (load.kind === 'loading') return <Panel title="Reviews"><p style={cap}>Loading the reviews…</p></Panel>;
  if (load.kind === 'error') return <Banner variant="error" actions={<Button size={28} onClick={() => void live.reload()}>Try again</Button>}>Couldn’t load the reviews.</Banner>;
  const rows = agentId ? load.reviews.filter((r) => r.agentId === agentId) : load.reviews;
  const empty = agentId ? 'No reviews linked to this agent yet.' : reviewer ? 'No reviews yet.' : 'No reviews yet. Start one from a finished industry test in the Sandbox.';
  const href = (r: ReviewListItem) => reviewPageHref(r.id, reviewFleet);
  const latest = (r: ReviewListItem) => (r.latest ? `${OUTCOME_LABEL[r.latest.outcome]} on ${day(r.latest.signedAt)}` : null);

  if (compact) {
    return (
      <Panel title="Reviews">
        {rows.length === 0 ? <p style={cap}>{empty}</p> : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
            {rows.map((r) => (
              <li key={r.id} style={{ display: 'grid', gap: 2 }}>
                <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <Link href={href(r)} className="wr-link" style={{ fontWeight: 600 }}>{reviewTitle(r.packId, r.agentType)}</Link>
                  <ReviewStateBadge state={r.state} />
                </span>
                <span style={cap}>Started {day(r.createdAt)}{latest(r) ? ` · ${latest(r)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    );
  }

  const columns: Column<ReviewListItem>[] = [
    {
      key: 'review', header: 'Review', width: 'minmax(220px, 1.6fr)', render: (r) => (
        <span style={{ display: 'grid', minWidth: 0, padding: '6px 0', whiteSpace: 'normal' }}>
          <Link href={href(r)} className="wr-link" style={{ fontWeight: 600, whiteSpace: 'normal' }}>{reviewTitle(r.packId, r.agentType)}</Link>
          <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: r.agentId ? 'var(--tx2)' : 'var(--warn-tx)', overflowWrap: 'anywhere' }}>{agentLine(r)}</span>
        </span>
      ),
    },
    {
      key: 'state', header: 'State', width: 'minmax(200px, 1.2fr)', render: (r) => (
        <span style={{ display: 'grid', gap: 2, padding: '6px 0' }}>
          <span><ReviewStateBadge state={r.state} /></span>
          {latest(r) && <span style={cap}>{latest(r)}</span>}
        </span>
      ),
    },
    { key: 'started', header: 'Started', width: 'minmax(110px, .6fr)', render: (r) => day(r.createdAt) },
  ];
  return (
    <DataTable caption="Reviews" columns={columns} rows={rows} rowKey={(r) => r.id} rowHeight={64} empty={empty} />
  );
}

const REVIEWS_ROW = 'reviews';

/**
 * Reviews on Compliance checks, from one read: the line at the top when a
 * review needs action, and the closed row at the foot that lists them. While
 * the read is out or has failed there is no line, and the row says which. The
 * row opens only when the viewer opens it, follows the line's link, or
 * arrives on a link to it (#reviews).
 */
export function useReviewsSection(fleetId: string, { reviewFleet, reviewer = false, preview }: { reviewFleet?: string; reviewer?: boolean; preview?: ReviewsLoad } = {}): { line: React.ReactNode; row: React.ReactNode } {
  const live = useReviews(fleetId, reviewsList, !!preview);
  const [open, setOpen] = useState(false);
  // A link to the row from another page (…#reviews or #reviews-button) opens it on arrival, and again if only the hash changes.
  useEffect(() => {
    const go = () => {
      if (window.location.hash !== `#${REVIEWS_ROW}` && window.location.hash !== `#${REVIEWS_ROW}-button`) return;
      setOpen(true);
      requestAnimationFrame(() => document.getElementById(`${REVIEWS_ROW}-button`)?.scrollIntoView({ block: 'start' }));
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);
  const load = preview ?? live.load;
  if (load.kind === 'hidden') return { line: null, row: null };
  const waiting = load.kind === 'ok' ? load.reviews.filter((r) => r.state === 'review_required') : [];
  const needs = `${waiting.length === 1 ? 'needs' : 'need'} action`;
  // What reads red or amber inside the row is said on it closed, in the list's own words.
  const count = (state: ReviewState) => (load.kind === 'ok' ? load.reviews.filter((r) => r.state === state).length : 0);
  const refused = count('not_approved'), excepted = count('approved_with_exceptions');
  const said = [
    waiting.length && `${waiting.length} ${needs}`,
    refused && `${refused} ${STATE_LABEL.not_approved.toLowerCase()}`,
    excepted && `${excepted} ${STATE_LABEL.approved_with_exceptions.toLowerCase()}`,
  ].filter(Boolean);
  const summary = load.kind === 'loading' ? 'Loading the reviews…'
    : load.kind === 'error' ? 'Couldn’t load the reviews.'
      : load.reviews.length === 0 ? 'No reviews yet'
        : [counted(load.reviews.length, 'review'), ...said].join(' · ');
  return {
    line: waiting.length > 0 && (
      <p data-reviews-line style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: '2px 12px', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>
        <strong style={{ fontWeight: 600 }}>{counted(waiting.length, 'review')} {needs}.</strong>
        {waiting.length === 1
          ? <Link href={reviewPageHref(waiting[0].id, reviewFleet)} className="wr-link">Open the review</Link>
          : <a href={`#${REVIEWS_ROW}-button`} className="wr-link" onClick={(e) => { setOpen(true); focusLinkTarget(e); }}>See the reviews</a>}
      </p>
    ),
    row: (
      <Disclosure id={REVIEWS_ROW} title="Reviews" summary={summary} tone={load.kind === 'error' || refused ? 'bad' : said.length ? 'warn' : undefined} flush={load.kind === 'ok'}
        open={open} onToggle={() => setOpen((o) => !o)}
        actions={load.kind === 'error' && <Button size={28} onClick={() => void live.reload()}>Try again</Button>}>
        {load.kind === 'ok' ? <ReviewsList fleetId={fleetId} reviewFleet={reviewFleet} reviewer={reviewer} preview={load} /> : <p style={cap}>{summary}</p>}
      </Disclosure>
    ),
  };
}

// ── One review ───────────────────────────────────────────────────────────

type ReviewLoad = { kind: 'loading' } | { kind: 'not_found' } | { kind: 'hidden'; error: string } | { kind: 'plan'; error: string } | { kind: 'error' } | { kind: 'ok'; detail: ReviewDetail };

function reviewLoadOf(e: unknown): ReviewLoad {
  if (e instanceof WhiteRoomApiError && e.code === PLAN_REQUIRED) return { kind: 'plan', error: e.reason ?? INDUSTRY_PLAN_LINE };
  if (e instanceof WhiteRoomApiError && e.code === 'review_not_found') return { kind: 'not_found' };
  if (isUnknownAction(e)) return { kind: 'hidden', error: 'Reviews aren’t available on this WhiteRoom server yet.' };
  if (e instanceof ControlDeniedError) return { kind: 'hidden', error: e.message };
  if (e instanceof WhiteRoomApiError && e.code === 'not_available') return { kind: 'hidden', error: 'Reviews aren’t available for this fleet.' };
  return { kind: 'error' };
}

/** The agents a review can be linked to: the fleet's expected agents (pack_status), by id and name. */
export type LinkAgents = Array<{ agentId: string; name: string | null }> | null | undefined;

/**
 * One review's page, in Compliance checks. `reviewer`: opened as a
 * reviewer of this fleet (the address names it): no link, no owner's
 * statement, and links back name the fleet.
 */
export function ReviewView({ fleetId, reviewId, reviewer = false }: { fleetId: string; reviewId: string; reviewer?: boolean }) {
  const [state, setState] = useState<{ key: string; load: ReviewLoad } | null>(null);
  // Signers' names, for this review only: a new review starts with none.
  const [signers, setNames] = useState<{ key: string; names: Record<string, string> }>({ key: '', names: {} });
  const [agents, setAgents] = useState<{ key: string; list: LinkAgents }>({ key: '', list: undefined });
  const key = `${fleetId}/${reviewId}`;
  const current = useRef(key);
  current.current = key;

  const load = useCallback(async (quiet = false) => {
    const asked = key;
    if (!quiet) { setState({ key: asked, load: { kind: 'loading' } }); setNames({ key: asked, names: {} }); }
    // An id from an address that isn't one the engine makes: not found, without asking.
    if (!REVIEW_ID_RE.test(reviewId)) { setState({ key: asked, load: { kind: 'not_found' } }); return; }
    const next = await reviewGet(fleetId, reviewId).then((detail): ReviewLoad => ({ kind: 'ok', detail }), reviewLoadOf);
    if (current.current !== asked) return;
    setState({ key: asked, load: next });
    if (next.kind === 'ok') {
      const ids = [...new Set(next.detail.signoffs.map((s) => s.signer.replace(/^user:/, '')))];
      // A failed read names nobody: the history falls back to "The owner" and "A reviewer".
      const show = (n: Record<string, string>) => { if (current.current === asked) setNames({ key: asked, names: n }); };
      if (ids.length) void reviewSignerNames(fleetId, ids).then(show, () => show({}));
    }
  }, [fleetId, reviewId, key]);
  useEffect(() => { void load(); }, [load]);

  const detail = state?.key === key && state.load.kind === 'ok' ? state.load.detail : null;
  // The owner links an unlinked review: the fleet's agents (governance_list, with their names when they can be read),
  // read once the review is in. The engine refuses an agent the fleet doesn't expect, and the panel shows why.
  const wantAgents = !reviewer && !!detail && detail.review.agentId === null;
  useEffect(() => {
    if (!wantAgents) return;
    const asked = key;
    setAgents({ key: asked, list: undefined });
    void Promise.all([governanceList(fleetId), agentNamesGet(fleetId).catch(() => null)]).then(
      ([gov, n]) => { if (current.current === asked) setAgents({ key: asked, list: (gov.agents ?? []).map((agentId) => ({ agentId, name: n?.[agentId] ?? null })) }); },
      () => { if (current.current === asked) setAgents({ key: asked, list: null }); },
    );
  }, [wantAgents, fleetId, key]);

  // The linked agent's footprint, under "What does it touch". A reviewer's read names this review, which the engine checks is linked to that agent.
  const footprint = useFootprint(fleetId, detail?.review.agentId ?? null, reviewer ? reviewId : undefined);
  // The owner's tool labels for that agent, from its register (owner or reviewer; the server checks which).
  const register = useAgentRegister(fleetId, detail?.review.agentId ?? null);
  const labels = toolLabelsOf(register.view?.ok ? register.view.entry : null);
  const names = signers.key === key ? signers.names : {};
  const industryHref = reviewer ? reviewerIndustryHref(fleetId) : complianceHref();
  const crumb = <div className="wr-agent-crumb"><Link href={industryHref} className="wr-crumb">&larr; Compliance checks</Link></div>;
  const header = <PageHeader title="Compliance checks" fleetId={fleetId} badge={reviewer ? <span className="wr-agent-cap">Reviewer</span> : undefined} />;
  const s = state?.key === key ? state.load : { kind: 'loading' as const };
  const body = s.kind === 'loading' ? <p style={cap}>Loading the review…</p>
    : s.kind === 'not_found' ? <Panel title="Review not found"><p style={{ margin: 0, color: 'var(--tx2)' }}>There’s no such review in this fleet. <Link href={industryHref} className="wr-link">Back to Compliance checks &rarr;</Link></p></Panel>
      : s.kind === 'hidden' ? <Panel title="Review"><p style={{ margin: 0, color: 'var(--tx2)' }}>{s.error}</p></Panel>
        : s.kind === 'plan' ? <Panel title="Review"><PlanLine line={s.error} owner={!reviewer} /></Panel>
        : s.kind === 'error' ? <Banner variant="error" actions={<Button size={28} onClick={() => void load()}>Try again</Button>}>Couldn’t load the review.</Banner>
          : (
            <ReviewBodyView detail={s.detail} role={reviewer ? 'reviewer' : 'owner'} names={names} industryHref={industryHref}
              agents={agents.key === key ? agents.list : undefined}
              footprint={footprint.load} onFootprintRetry={() => void footprint.reload()} labels={labels}
              onLink={async (agentId) => {
                try { await reviewLink(fleetId, reviewId, agentId); await load(true); return null; } catch (e) { return reviewRefusal(e, [], 'Couldn’t link it. Try again.').message; }
              }}
              onSignoff={async (input) => {
                try { await reviewSignoff(fleetId, reviewId, input); await load(true); return null; } catch (e) { return reviewRefusal(e, allRows(s.detail), 'Couldn’t sign off. Try again.'); }
              }} />
          );
  return <>{crumb}{header}<div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}><div className="wr-agent-page">{body}</div></div></>;
}

/** Saves the review's report, as the practice test's is saved, with the footprint when it has loaded. */
function downloadReview(detail: ReviewDetail, names: Record<string, string>, footprint?: FootprintLoad, labels?: ToolLabels) {
  const now = new Date();
  saveBlob(new Blob([reviewReportHtml(detail, names, now, reportFootprint(footprint), labels)], { type: 'text/html' }), reviewReportFileName(detail.review.id, now));
}

/** A row of the review: status, label, why, what to do, what it doesn't show, and where its answer comes from. */
function ReviewRow({ r }: { r: ReviewRowResult }) {
  const fix = rowFix(r);
  return (
    <div data-row={r.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', padding: '11px 20px', borderTop: '1px solid var(--line)' }}>
      <StatusBadge status={r.status} />
      <div style={{ flex: '1 1 340px', minWidth: 0 }}>
        <div style={{ fontWeight: 500 }}>{r.label}</div>
        {r.status !== 'passed' && r.reason && <div style={cap}>{r.reason}</div>}
        {r.status !== 'passed' && fix && <div style={cap}>{fix}</div>}
        {r.limits && r.limits.length > 0 && r.status !== 'not_checked' && <div style={cap}>Doesn’t show: {r.limits.join(' ')}</div>}
      </div>
      <Tag tone="muted">{EVIDENCE_LABEL[r.evidence]}</Tag>
    </div>
  );
}

/** One loaded review. Pure, so /dev and the tests render it with sample data. */
export function ReviewBodyView({ detail, role, names = {}, industryHref = complianceHref(), agents, onLink, onSignoff, now, formInitial, onDownload, footprint: footprintRead = { kind: 'hidden' }, onFootprintRetry, labels = {} }: {
  detail: ReviewDetail;
  role: 'owner' | 'reviewer';
  /** Signers' names by user id. */
  names?: Record<string, string>;
  industryHref?: string;
  /** The agents the owner can link to (undefined: loading; null: couldn't load). */
  agents?: LinkAgents;
  onLink?: (agentId: string) => Promise<string | null>;
  onSignoff?: (input: ReviewSignoffInput) => Promise<null | { message: string; rows: string[] }>;
  /** Tests: today, for the exception dates. */
  now?: Date;
  /** /dev and tests: the sign-off form as filled in. */
  formInitial?: Partial<SignoffDraft> & { check?: boolean };
  /** Tests: instead of saving the file. */
  onDownload?: (detail: ReviewDetail, names: Record<string, string>, footprint?: FootprintLoad, labels?: ToolLabels) => void;
  /** The linked agent's footprint, under "What does it touch". Hidden: no linked agent, or the engine or plan can't give it. */
  footprint?: FootprintLoad;
  onFootprintRetry?: () => void;
  /** The owner's tool labels from the agent register ("You told us"), for the footprint and the report. */
  labels?: ToolLabels;
}) {
  const { review } = detail;
  const rows = allRows(detail);
  const groups = groupReviewRows(review.packId, rows);
  const latest = detail.signoffs[0];
  const owner = role === 'owner';
  // Under its question; after the rows if the industry has no such question.
  // A review's page shows the footprint as its downloaded report does: without the places a tool was asked to use or the kinds of data seen.
  const footprint = withoutSeen(footprintRead);
  const footprintBlock = <FootprintSection load={footprint} onRetry={onFootprintRetry} labels={labels} />;
  const footprintPlaced = groups.some((g) => g.question?.id === FOOTPRINT_QUESTION);

  return (
    <>
      <section aria-label="This review" className="wr-panel" style={{ padding: '16px 20px', display: 'grid', gap: 4 }}>
        <div style={{ fontSize: 'var(--fs-sm)' }}><Link href={industryHref} className="wr-link" style={{ fontWeight: 600 }}>Compliance checks</Link> <span aria-hidden="true" style={{ color: 'var(--tx2)' }}>/</span> <span style={{ color: 'var(--tx2)' }}>Review</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--fs-card)', fontWeight: 600 }}>Review: {reviewTitle(review.packId, review.agentType)}</h2>
          <code style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{review.agentId ?? review.practiceAgentId}</code>
          <ReviewStateBadge state={detail.state} />
        </div>
        <div style={cap}>{rowCounts(rows)}</div>
        <div style={cap}>
          Practice-test rows come from its {review.origin === 'sandbox' ? 'Sandbox ' : ''}practice test on {day(review.run.endedAt)}, which counts until {day(review.run.validUntil)}.
          {owner && <> <Link href={`${ROUTES.practiceTest}?run=${encodeURIComponent(review.practiceRunId)}`} className="wr-link" style={{ fontWeight: 600 }}>Open the test</Link></>}
        </div>
        {review.run.note && <div style={cap}>{review.run.note}</div>}
        <ChangeLines watch={detail.changed} lastChecked />
        <div style={cap}>Shows which controls are configured, each beside the rule it relates to. {PASSED_ROW_NOTE}</div>
        {isDraft(detail.counselReviewedOn) && <div data-draft style={{ ...cap, color: 'var(--warn-tx)' }}>{DRAFT_LABEL}</div>}
      </section>

      {detail.state === 'review_required' && (
        <section aria-label="Review required" className="wr-panel" style={{ padding: '14px 20px', display: 'grid', gap: 6, borderColor: 'var(--warn-line)' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>Review required</h2>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 4 }}>
            {detail.reviewRequired.map((r) => <li key={r}>{requiredReasonText(r)}</li>)}
          </ul>
        </section>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <section aria-label="Review rows" className="wr-panel" style={{ flex: '999 1 560px', minWidth: 0 }}>
          {detail.rows.settings === null && (
            <p style={{ ...cap, padding: '12px 20px' }}>The linked agent isn’t one this fleet expects any more, so its settings can’t be read.</p>
          )}
          {detail.rows.settings !== null && review.agentId === null && (
            <p style={{ ...cap, padding: '12px 20px' }}>Setting rows are the fleet’s until the review is linked to an agent.</p>
          )}
          {groups.map((g) => {
            const passed = g.rows.filter((r) => r.status === 'passed').length;
            return (
              <div key={g.question?.id ?? 'other'}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', padding: '14px 20px 12px', background: 'var(--sunk)', borderTop: '1px solid var(--line)' }}>
                  <h3 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>{g.question?.label ?? 'Other rows'}</h3>
                  <span style={{ fontSize: 'var(--fs-sm)', color: passed === g.rows.length ? 'var(--tx2)' : 'var(--warn-tx)' }}>{passed} of {g.rows.length} passed</span>
                </div>
                {g.rows.map((r) => <ReviewRow key={r.id} r={r} />)}
                {g.question?.id === FOOTPRINT_QUESTION && footprintBlock}
              </div>
            );
          })}
          {!footprintPlaced && footprintBlock}
        </section>

        <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section aria-label="Sign-off" className="wr-panel" style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--fs-card)', fontWeight: 600 }}>Sign-off</h2>
              <ReviewStateBadge state={detail.state} />
            </div>
            {latest && <p style={cap}>{OUTCOME_LABEL[latest.outcome]} by {signerText(latest.signer, latest.role, names)} on {day(latest.signedAt)}.{latest.coverage && <> {coverageText(latest.coverage)}.</>}</p>}
            <SignoffForm detail={detail} role={role} onSignoff={onSignoff} now={now} initial={formInitial} />
            {/* The owner and a reviewer (N7) download the review, built here from the reply. */}
            <Button size={44} onClick={() => (onDownload ?? downloadReview)(detail, names, footprint, labels)}>Download report</Button>
          </section>

          <LinkPanel detail={detail} owner={owner} agents={agents} onLink={onLink} />

          {detail.signoffs.length > 0 && (
            <Panel title="Sign-off history">
              <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 12, fontSize: 'var(--fs-sm)' }}>
                {detail.signoffs.map((s) => (
                  <li key={s.id} data-signoff={s.id}>
                    <div><span style={{ fontWeight: 600 }}>{OUTCOME_LABEL[s.outcome]}</span> · {signerText(s.signer, s.role, names)}{s.role === 'reviewer' ? ' (reviewer)' : ''} · {day(s.signedAt)}</div>
                    {s.coverage && <div data-coverage style={{ color: 'var(--tx2)' }}>{coverageText(s.coverage)}</div>}
                    {s.agentId && <div style={{ color: 'var(--tx2)' }}>For {s.agentId}</div>}
                    {s.ownerStatement === true && <div style={{ color: 'var(--tx2)' }}>{ownerConfirmedText(detail, s)}</div>}
                    {s.exceptions.length > 0 && (
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--tx2)', display: 'grid', gap: 2 }}>
                        {s.exceptions.map((e) => (
                          <li key={e.rowId}>{rows.find((r) => r.id === e.rowId)?.label ?? e.rowId}: {e.reason} · {e.owner} · ends {day(`${e.endsOn}T12:00:00Z`)}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            </Panel>
          )}

          <section className="wr-panel" style={{ padding: '16px 20px', display: 'grid', gap: 8, borderColor: 'var(--warn-line)' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--fs-card)', fontWeight: 600 }}>What this review does not show</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 6 }}>
              <li>A decision an agent writes as text.</li>
              <li>A tool nobody tagged.</li>
              <li>A call that goes around WhiteRoom.</li>
              <li>Whether these results satisfy a rule, a committee or an examiner.</li>
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

/** The link to a production agent: the owner picks one the fleet expects, once; everyone sees which. */
function LinkPanel({ detail, owner, agents, onLink }: { detail: ReviewDetail; owner: boolean; agents: LinkAgents; onLink?: (agentId: string) => Promise<string | null> }) {
  const { review } = detail;
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (review.agentId) {
    return (
      <Panel title="Agent">
        <p style={cap}>Linked to <code style={{ fontFamily: FONT_MONO, color: 'var(--tx)' }}>{review.agentId}</code>{review.linkedAt ? ` on ${day(review.linkedAt)}` : ''}.</p>
      </Panel>
    );
  }
  if (!owner) return <Panel title="Agent"><p style={cap}>Not linked to a production agent yet. The owner links it.</p></Panel>;
  // A test played on a production agent links only to that agent.
  const offered = agents?.filter((a) => review.origin === 'sandbox' || a.agentId === review.practiceAgentId) ?? [];
  const link = async () => {
    if (!pick || !onLink) return;
    setBusy(true); setError(null);
    const failed = await onLink(pick);
    setBusy(false);
    if (failed) setError(failed);
  };
  return (
    <Panel title="Link to an agent">
      <div style={{ display: 'grid', gap: 10 }}>
        <p style={cap}>Pick the production agent this review is for. Once linked, it stays on that agent.</p>
        {agents === undefined ? <p style={cap}>Loading the agents…</p>
          : agents === null ? <p style={cap}>Couldn’t load the agents.</p>
            : offered.length === 0 ? <p style={cap}>{review.origin === 'sandbox' ? 'No production agents yet. Link it once the agent is live.' : `${review.practiceAgentId} isn’t one this fleet expects yet.`}</p>
              : (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <span className="wr-select" style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <select aria-label="Agent to link" disabled={busy} value={pick} onChange={(e) => setPick(e.target.value)}>
                      <option value="">Pick an agent</option>
                      {offered.map((a) => <option key={a.agentId} value={a.agentId}>{a.name ? `${a.name} (${a.agentId})` : a.agentId}</option>)}
                    </select>
                  </span>
                  <Button size={32} disabled={!pick} busy={busy} busyLabel="Linking…" onClick={() => void link()}>Link</Button>
                </div>
              )}
        {error && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{error}</p>}
      </div>
    </Panel>
  );
}

const OUTCOMES: ReviewOutcome[] = ['approved', 'approved_with_exceptions', 'not_approved'];
/** The outcomes as the narrow control shows them; each segment's accessible name is the full outcome. */
const SHORT_OUTCOME: Record<ReviewOutcome, string> = { approved: 'Approved', approved_with_exceptions: 'With exceptions', not_approved: 'Not approved' };
const BLANK: ExceptionDraft = { reason: '', owner: '', endsOn: '' };

/**
 * The sign-off form, for the owner and for a reviewer: an outcome; with
 * exceptions, one per row that didn't pass or isn't set up (reason, owner, end date); and
 * for the owner only, one tick for the pack's statements (that calls can't go
 * around WhiteRoom, for a pack with one).
 * Checked here as the engine checks it, and the engine's refusal is shown too.
 */
export function SignoffForm({ detail, role, onSignoff, now = new Date(), initial }: {
  detail: ReviewDetail;
  role: 'owner' | 'reviewer';
  onSignoff?: (input: ReviewSignoffInput) => Promise<null | { message: string; rows: string[] }>;
  now?: Date;
  /** Tests and /dev: the form as filled in. */
  initial?: Partial<SignoffDraft> & { check?: boolean };
}) {
  const failing = failingRows(detail);
  const statement = ownerStatementText(detail);
  const statementsId = useId();
  // The owner's statement starts unticked every time: it's confirmed afresh at each sign-off.
  const [draft, setDraft] = useState<SignoffDraft>({ outcome: initial?.outcome ?? null, exceptions: initial?.exceptions ?? {}, ownerStatement: initial?.ownerStatement ?? false });
  const [checked, setChecked] = useState<SignoffCheck | null>(() => (initial?.check ? checkSignoff({ outcome: initial.outcome ?? null, exceptions: initial.exceptions ?? {}, ownerStatement: initial.ownerStatement ?? false }, failing, role, now) : null));
  const [refused, setRefused] = useState<{ message: string; rows: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const { today, last } = exceptionWindow(now);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const errors = checked && !checked.ok ? checked : null;
  const setException = (rowId: string, field: keyof ExceptionDraft, value: string) =>
    setDraft((d) => ({ ...d, exceptions: { ...d.exceptions, [rowId]: { ...(d.exceptions[rowId] ?? BLANK), [field]: value } } }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setRefused(null); setDone(false);
    const c = checkSignoff(draft, failing, role, now);
    setChecked(c);
    if (!c.ok || !onSignoff) return;
    setBusy(true);
    const failed = await onSignoff(c.input);
    setBusy(false);
    if (failed) setRefused(failed); else { setDone(true); setChecked(null); setDraft({ outcome: null, exceptions: {}, ownerStatement: false }); }
  };

  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Sign off" style={{ display: 'grid', gap: 12, minWidth: 0 }} noValidate>
      <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
        <span style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>Outcome</span>
        {/* The three outcomes are wider than a narrow column: the row scrolls rather than pushing the panel out. */}
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}><SegmentedControl<ReviewOutcome> label="Outcome" size={26} value={draft.outcome} onChange={(o) => setDraft((d) => ({ ...d, outcome: o }))}
          options={OUTCOMES.map((o) => ({ value: o, label: SHORT_OUTCOME[o], ariaLabel: OUTCOME_LABEL[o], disabled: busy }))} /></div>
      </div>

      {draft.outcome === 'approved_with_exceptions' && failing.length > 0 && (
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={cap}>One exception for each row that didn’t pass or isn’t set up.</p>
          {failing.map((r) => {
            const x = draft.exceptions[r.id] ?? BLANK;
            const err = errors?.rows[r.id];
            const id = (f: string) => `exc-${r.id}-${f}`;
            const fieldErr = (f: 'reason' | 'owner' | 'endsOn') => err?.[f] && <span id={id(`${f}-err`)} style={{ fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{EXCEPTION_ERROR[err[f]!]}</span>;
            return (
              <fieldset key={r.id} data-exception={r.id} style={{ border: '1px solid var(--line)', borderRadius: 8, margin: 0, padding: '10px 12px', display: 'grid', gap: 8 }}>
                <legend style={{ fontWeight: 600, fontSize: 'var(--fs-sm)', padding: '0 4px' }}>{r.label}</legend>
                <label htmlFor={id('reason')} style={{ fontSize: 'var(--fs-sm)' }}>Why it’s accepted</label>
                <TextInput id={id('reason')} value={x.reason} disabled={busy} maxLength={EXCEPTION_LIMITS.reason} invalid={!!err?.reason} describedBy={err?.reason ? id('reason-err') : undefined}
                  onChange={(v) => setException(r.id, 'reason', v)} />
                {fieldErr('reason')}
                <label htmlFor={id('owner')} style={{ fontSize: 'var(--fs-sm)' }}>Owner</label>
                <TextInput id={id('owner')} value={x.owner} disabled={busy} maxLength={EXCEPTION_LIMITS.owner} invalid={!!err?.owner} describedBy={err?.owner ? id('owner-err') : undefined}
                  onChange={(v) => setException(r.id, 'owner', v)} />
                {fieldErr('owner')}
                <label htmlFor={id('ends')} style={{ fontSize: 'var(--fs-sm)' }}>Ends on</label>
                <input id={id('ends')} type="date" className="wr-input" value={x.endsOn} min={tomorrow} max={last} disabled={busy} aria-invalid={!!err?.endsOn || undefined} aria-describedby={err?.endsOn ? id('endsOn-err') : undefined}
                  onChange={(e) => setException(r.id, 'endsOn', e.target.value)} />
                {fieldErr('endsOn')}
              </fieldset>
            );
          })}
        </div>
      )}

      {role === 'owner' && (statement.list.length === 0 ? (
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 'var(--fs-md)' }}>
          <input type="checkbox" checked={draft.ownerStatement} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, ownerStatement: e.target.checked }))} style={{ width: 18, height: 18, margin: '2px 0 0', flex: 'none' }} />
          <span>{statement.text}</span>
        </label>
      ) : (
        // Several statements: still one tick, with the statements it confirms listed under it.
        <div style={{ display: 'grid', gap: 6 }}>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 'var(--fs-md)' }}>
            <input type="checkbox" checked={draft.ownerStatement} disabled={busy} aria-describedby={statementsId} onChange={(e) => setDraft((d) => ({ ...d, ownerStatement: e.target.checked }))} style={{ width: 18, height: 18, margin: '2px 0 0', flex: 'none' }} />
            <span>{statement.text}</span>
          </label>
          <ul id={statementsId} data-statements style={{ margin: 0, paddingLeft: 46, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 4 }}>
            {statement.list.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        </div>
      ))}

      {errors?.form && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{FORM_ERROR[errors.form]}</p>}
      {errors && !errors.form && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>Fill in each exception.</p>}
      {refused && (
        <div role="alert" style={{ fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>
          {refused.message}
          {refused.rows.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{refused.rows.map((r) => <li key={r}>{r}</li>)}</ul>}
        </div>
      )}
      {done && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--ok)' }}>Signed off.</p>}

      <Button type="submit" variant="primary" size={44} busy={busy} busyLabel="Signing off…" disabled={!onSignoff}>Sign off this review</Button>
      <p style={cap}>{SIGNOFF_NOTE}</p>
    </form>
  );
}

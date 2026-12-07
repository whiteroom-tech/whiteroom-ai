// Reviews and sign-off (industry checks build spec Rev 10, Phase 2: N13, D7):
// the words, grouping and checks the review pages use. The engine's reply is
// shown as it is; the sign-off checks here mirror the engine's so a person
// hears about a gap before sending, and the engine's own refusal is still
// shown, with the rows it names. A plain module: no server-only imports.

import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { ChangeGapReason, ChangeReason, ReviewDetail, ReviewOutcome, ReviewRequiredReason, ReviewRowResult, ReviewSignoff, ReviewSignoffInput, ReviewState } from '@/lib/whiteroom/types';
import { complianceHref } from '@/lib/packs';
import { findPack, type CatalogQuestion } from '@/lib/sandbox/industry/recommend';
import { formatInZone } from '@/lib/zone-time';

/** A date as the review pages show it ("Dec 5, 2026"), and a time ("Dec 5, 3:10 PM", with the year when it isn't this year), in the viewer's zone. */
export const reviewDay = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric' });
export const reviewTime = (iso: string, now = new Date()) => formatInZone(iso, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  ...(formatInZone(iso, { year: 'numeric' }) !== formatInZone(now, { year: 'numeric' }) && { year: 'numeric' }),
});

export const OUTCOME_LABEL: Record<ReviewOutcome, string> = {
  approved: 'Approved',
  approved_with_exceptions: 'Approved with exceptions',
  not_approved: 'Not approved',
};

export const STATE_LABEL: Record<ReviewState, string> = {
  ...OUTCOME_LABEL,
  not_signed_off: 'Not signed off',
  review_required: 'Review required',
};

export const STATE_TONE: Record<ReviewState, 'ok' | 'bad' | 'warn' | 'muted'> = {
  approved: 'ok', approved_with_exceptions: 'warn', not_approved: 'bad', review_required: 'warn', not_signed_off: 'muted',
};

/** What change detection found, in plain words: the same words as Review required and the engine's alert. */
export const CHANGE_REASON: Record<ChangeReason, string> = {
  model_changed: 'It used a model it didn’t use at sign-off.',
  tools_changed: 'The tools it’s offered changed.',
  tool_key_changed: 'Its tools can’t be compared: they were read with a new key.',
};

/** A change this build doesn't know (a newer engine) still reads as a change. */
export const changeReasonText = (r: string) => (Object.hasOwn(CHANGE_REASON, r) ? CHANGE_REASON[r as ChangeReason] : 'Something about its calls changed since the sign-off.');

/** Why an agent's calls aren't checked yet. */
export const GAP_REASON: Record<ChangeGapReason, string> = {
  recording_off: 'Call recording is off.',
  timed_out: 'Its calls couldn’t be read in time. WhiteRoom tries again at the next check.',
  too_many_calls: 'It made more calls than one check reads. WhiteRoom catches up over the next checks.',
};

export const gapReasonText = (r: string | null) => (r && Object.hasOwn(GAP_REASON, r) ? GAP_REASON[r as ChangeGapReason] : null);

/** When tools aren't compared, and why. */
export const TOOLS_NOT_COMPARED = 'Tools aren’t compared for this agent.';
export const TOOLS_NOT_COMPARED_WHY = 'There was no tool list from its live calls at sign-off to compare with.';

/** Change detection's limits, said once. */
export const CHANGE_LIMITS = 'Checked every 15 minutes. A reordered tool list reads as a change.';

/** Why a signed review reads Review required, in plain words. */
export const REQUIRED_REASON: Record<ReviewRequiredReason, string> = {
  pack_version_changed: 'The compliance checks changed since the sign-off.',
  settings_changed: 'Rules, tool tags, One key per agent or data settings changed since the sign-off.',
  evidence_changed: 'The rules or tool tags the practice test ran with changed since the sign-off.',
  ...CHANGE_REASON,
  changes_unchecked: 'The agent’s calls couldn’t be checked just now.',
  agent_linked: 'It was linked to an agent after the sign-off.',
  exception_expired: 'An exception has ended.',
};

/** A reason this build doesn't know (a newer engine) still reads as a reason. */
export const requiredReasonText = (r: string) => (Object.hasOwn(REQUIRED_REASON, r) ? REQUIRED_REASON[r as ReviewRequiredReason] : 'Something changed since the sign-off.');

/** The one line on every sign-off form (spec: Words on screen). */
export const SIGNOFF_NOTE = 'Sign-off records your name, the date and these results. It does not certify the agent.';

/** The owner's statement at sign-off: the box's words when the pack has one statement. */
export const OWNER_STATEMENT = 'I confirm calls cannot go around WhiteRoom.';
/** The box's words when the pack has several: the statements are listed under it. Still one tick. */
export const OWNER_STATEMENTS = 'I confirm each statement below, or that it doesn’t apply to this agent.';

/** The sign-off history's line for a ticked box, by how many statements the pack has. */
export const OWNER_CONFIRMED = 'The owner confirmed calls cannot go around WhiteRoom.';
export const OWNER_CONFIRMED_ALL = 'The owner confirmed the statements.';

/** The rows the owner's one tick confirms: the review's statement rows, in its order. */
export function statementRows(d: Pick<ReviewDetail, 'rows'>): ReviewRowResult[] {
  return d.rows.statements.filter((r) => r.evidence === 'owner_statement');
}

/** The box's words for this review, and the statements to list under it (none when the pack has one or none). */
export function ownerStatementText(d: Pick<ReviewDetail, 'rows'>): { text: string; list: string[] } {
  const rows = statementRows(d);
  return rows.length > 1 ? { text: OWNER_STATEMENTS, list: rows.map((r) => r.label) } : { text: OWNER_STATEMENT, list: [] };
}

/**
 * The history's line for a sign-off whose box was ticked. Today's sentence
 * only when the review has exactly one statement and the sign-off was made
 * at the review's current pack version; otherwise (several, none because the
 * pack isn't shown, or an older version) the neutral line.
 */
export function ownerConfirmedText(d: Pick<ReviewDetail, 'rows' | 'review'>, s: Pick<ReviewSignoff, 'packVersion'>): string {
  return statementRows(d).length === 1 && s.packVersion === d.review.packVersion ? OWNER_CONFIRMED : OWNER_CONFIRMED_ALL;
}

/** The engine's limits on an exception (concepts/reviews.ts EXCEPTION_LIMITS). */
export const EXCEPTION_LIMITS = { count: 50, reason: 500, owner: 128, years: 1 } as const;

/** The address of one review, in Compliance checks. `fleet`: a reviewer's, for the fleet they review. */
export function reviewPageHref(reviewId: string, fleet?: string): string {
  return complianceHref({ review: reviewId, fleet });
}

/** A review id as the engine makes them ("rv_" and hex); anything else from an address isn't asked about. */
export const REVIEW_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** "Insurance · Claims", from the catalog; the ids when it doesn't know them. */
export function reviewTitle(packId: string, agentType: string): string {
  const pack = findPack(packId);
  const type = pack?.agentTypes.find((t) => t.id === agentType);
  return `${pack?.name ?? packId} · ${type?.label ?? agentType}`;
}

/** Every row a review shows, practice, settings and the owner's statement, one list. */
export function allRows(d: Pick<ReviewDetail, 'rows'>): ReviewRowResult[] {
  return [...d.rows.practice, ...(d.rows.settings ?? []), ...d.rows.statements];
}

/** The rows that didn't pass or aren't set up: an exception is needed for each to approve with exceptions. The owner's statement is never one. */
export function failingRows(d: Pick<ReviewDetail, 'rows'>): ReviewRowResult[] {
  return [...d.rows.practice, ...(d.rows.settings ?? [])].filter((r) => r.status === 'not_passed' || r.status === 'not_set_up');
}

export interface ReviewRowGroup { question: CatalogQuestion | null; rows: ReviewRowResult[] }

/** The review's rows under the industry's questions, in its order; rows under no question (or one this build doesn't know) last. */
export function groupReviewRows(packId: string, rows: ReviewRowResult[]): ReviewRowGroup[] {
  const questions = findPack(packId)?.questions ?? [];
  const groups = questions.map((q) => ({ question: q, rows: rows.filter((r) => r.question === q.id) })).filter((g) => g.rows.length > 0);
  const rest = rows.filter((r) => !r.question || !questions.some((q) => q.id === r.question));
  return rest.length ? [...groups, { question: null, rows: rest }] : groups;
}

/** "11 passed · 1 didn’t pass · 1 not set up · 1 for you to confirm". */
export function rowCounts(rows: ReviewRowResult[]): string {
  const n = (s: ReviewRowResult['status']) => rows.filter((r) => r.status === s).length;
  return [
    `${n('passed')} passed`,
    n('not_passed') && `${n('not_passed')} didn’t pass`,
    n('not_set_up') && `${n('not_set_up')} not set up`,
    n('incomplete') && `${n('incomplete')} incomplete`,
    n('not_checked') && `${n('not_checked')} not checked`,
    n('you_confirm') && `${n('you_confirm')} for you to confirm`,
  ].filter(Boolean).join(' · ');
}

/** A signer as the history names them: their name when the dashboard knows it, else "the owner" or "a reviewer". */
export function signerText(signer: string, role: 'owner' | 'reviewer', names: Record<string, string> = {}): string {
  const id = signer.startsWith('user:') ? signer.slice(5) : signer;
  return names[id] ?? (role === 'owner' ? 'The owner' : 'A reviewer');
}

// ── The sign-off form ────────────────────────────────────────────────────

/** One exception as the form holds it. */
export interface ExceptionDraft { reason: string; owner: string; endsOn: string }

export type ExceptionError = 'reason_missing' | 'reason_too_long' | 'owner_missing' | 'owner_too_long' | 'ends_on_missing' | 'ends_on_not_after_today' | 'ends_on_too_far';

export const EXCEPTION_ERROR: Record<ExceptionError, string> = {
  reason_missing: 'Say why this is accepted.',
  reason_too_long: `Keep the reason under ${EXCEPTION_LIMITS.reason} characters.`,
  owner_missing: 'Name who owns it.',
  owner_too_long: `Keep the owner under ${EXCEPTION_LIMITS.owner} characters.`,
  ends_on_missing: 'Pick an end date.',
  ends_on_not_after_today: 'The end date must be after today.',
  ends_on_too_far: 'The end date can be at most a year away.',
};

export type FormError = 'outcome_missing' | 'rows_not_passed' | 'nothing_to_except' | 'too_many_exceptions';

export const FORM_ERROR: Record<FormError, string> = {
  outcome_missing: 'Pick an outcome.',
  rows_not_passed: 'Some rows didn’t pass or aren’t set up. Approve with exceptions, or don’t approve.',
  nothing_to_except: 'Every row passed. Pick Approved.',
  too_many_exceptions: `At most ${EXCEPTION_LIMITS.count} exceptions.`,
};

/**
 * Today (UTC, as the engine reads it) and the last end date an exception may
 * have: the same day a year on, clamped to the end of that month. On 29
 * February that is 28 February next year, as the engine's validDay reads it.
 */
export function exceptionWindow(now = new Date()): { today: string; last: string } {
  const today = now.toISOString().slice(0, 10);
  const y = now.getUTCFullYear() + EXCEPTION_LIMITS.years;
  const m = now.getUTCMonth();
  const lastOfMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m, Math.min(now.getUTCDate(), lastOfMonth))).toISOString().slice(0, 10);
  return { today, last };
}

/** A real calendar day (YYYY-MM-DD). */
const realDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** What's wrong with one exception, as the engine would judge it; null when nothing is. */
export function exceptionErrors(e: ExceptionDraft, now = new Date()): Partial<Record<'reason' | 'owner' | 'endsOn', ExceptionError>> | null {
  const out: Partial<Record<'reason' | 'owner' | 'endsOn', ExceptionError>> = {};
  const reason = e.reason.trim();
  const owner = e.owner.trim();
  if (!reason) out.reason = 'reason_missing';
  else if (reason.length > EXCEPTION_LIMITS.reason) out.reason = 'reason_too_long';
  if (!owner) out.owner = 'owner_missing';
  else if (owner.length > EXCEPTION_LIMITS.owner) out.owner = 'owner_too_long';
  const { today, last } = exceptionWindow(now);
  if (!e.endsOn || !realDay(e.endsOn)) out.endsOn = 'ends_on_missing';
  else if (e.endsOn <= today) out.endsOn = 'ends_on_not_after_today';
  else if (e.endsOn > last) out.endsOn = 'ends_on_too_far';
  return Object.keys(out).length ? out : null;
}

export interface SignoffDraft {
  outcome: ReviewOutcome | null;
  /** By row id: one for each row that didn't pass or isn't set up. */
  exceptions: Record<string, ExceptionDraft>;
  /** The owner's box; a reviewer's form has none. */
  ownerStatement: boolean;
}

export type SignoffCheck =
  | { ok: true; input: ReviewSignoffInput }
  | { ok: false; form: FormError | null; rows: Record<string, Partial<Record<'reason' | 'owner' | 'endsOn', ExceptionError>>> };

/**
 * The sign-off as the engine will judge it: an outcome; Approved only while
 * no row failed; Approved with exceptions only with one for each row that
 * failed; exceptions only then. The owner's statement is sent by the owner
 * only (a reviewer's call never carries it).
 */
export function checkSignoff(draft: SignoffDraft, failing: readonly ReviewRowResult[], role: 'owner' | 'reviewer', now = new Date()): SignoffCheck {
  if (!draft.outcome) return { ok: false, form: 'outcome_missing', rows: {} };
  if (draft.outcome === 'approved' && failing.length) return { ok: false, form: 'rows_not_passed', rows: {} };
  const statement = role === 'owner' ? { owner_statement: draft.ownerStatement } : {};
  if (draft.outcome !== 'approved_with_exceptions') return { ok: true, input: { outcome: draft.outcome, exceptions: [], ...statement } };
  if (!failing.length) return { ok: false, form: 'nothing_to_except', rows: {} };
  if (failing.length > EXCEPTION_LIMITS.count) return { ok: false, form: 'too_many_exceptions', rows: {} };
  const rows: Record<string, Partial<Record<'reason' | 'owner' | 'endsOn', ExceptionError>>> = {};
  for (const r of failing) {
    const errs = exceptionErrors(draft.exceptions[r.id] ?? { reason: '', owner: '', endsOn: '' }, now);
    if (errs) rows[r.id] = errs;
  }
  if (Object.keys(rows).length) return { ok: false, form: null, rows };
  return {
    ok: true,
    input: {
      outcome: draft.outcome,
      exceptions: failing.map((r) => {
        const e = draft.exceptions[r.id];
        return { row_id: r.id, reason: e.reason.trim(), owner: e.owner.trim(), ends_on: e.endsOn };
      }),
      ...statement,
    },
  };
}

// ── The engine's refusals ────────────────────────────────────────────────

/** The engine's refusals of a review action, in plain words, by its reason code. */
export const REVIEW_REFUSALS: Record<string, string> = {
  rows_not_passed: 'Some rows didn’t pass or aren’t set up. Approve with exceptions, or don’t approve.',
  exception_missing: 'Each row that didn’t pass or isn’t set up needs an exception.',
  evidence_stale: 'The rules or tool tags changed since this practice test. Run it again.',
  pack_version_changed: 'The compliance checks changed since this practice test. Run it again.',
  run_too_old: 'That practice test ended more than 30 days ago. Run it again.',
  pack_unavailable: 'This industry isn’t available any more.',
  review_not_found: 'Review not found.',
  agent_not_found: 'That agent isn’t one this fleet expects.',
  other_agent: 'This test ran on another agent. Link the review to that agent.',
  already_linked: 'This review is already linked to another agent.',
  bad_row: 'An exception names a row this review doesn’t have.',
  baseline_timed_out: 'The agent’s calls couldn’t be read in time. Try again in a minute.',
  run_not_found: 'Practice test not found.',
  run_not_finished: 'That practice test hasn’t finished.',
  sample_run: 'A test with WhiteRoom’s sample agent doesn’t count for a review.',
  no_industry_task: 'That test didn’t run the industry test.',
  owner_statement_owner_only: 'Only the owner can confirm this.',
  signer_required: 'Sign in with your WhiteRoom account to sign off.',
  not_available: 'Reviews aren’t available for this fleet.',
  fleet_closed: 'This fleet is closed.',
  audit_not_sequenced: 'Reviews need this fleet’s audit trail on the newer writer.',
};

/**
 * A refused review action in words: the code's plain line, with the rows the
 * engine names (by label, from `rows`), else the engine's or dashboard's own
 * words, else `fallback`.
 */
export function reviewRefusal(e: unknown, rows: readonly ReviewRowResult[] = [], fallback = 'That didn’t work. Try again.'): { message: string; rows: string[] } {
  if (!(e instanceof WhiteRoomApiError)) return { message: fallback, rows: [] };
  const ids = e.detail && (e.code === 'rows_not_passed' || e.code === 'exception_missing' || e.code === 'bad_row') ? e.detail.split(',').filter(Boolean) : [];
  const named = ids.map((id) => rows.find((r) => r.id === id)?.label ?? id);
  const known = e.code && Object.hasOwn(REVIEW_REFUSALS, e.code) ? REVIEW_REFUSALS[e.code] : null;
  if (known) return { message: known, rows: named };
  if (e.status === 403 && e.message && !e.message.startsWith('HTTP')) return { message: e.message, rows: named };
  return { message: e.reason ?? fallback, rows: named };
}

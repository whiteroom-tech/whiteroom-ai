// @vitest-environment happy-dom
// Reviews and sign-off (industry checks Rev 10, Phase 2): the words, the
// sign-off checks that mirror the engine's, the engine's refusals in plain
// words with the rows they name, and the client's reading of the replies.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkSignoff, EXCEPTION_ERROR, exceptionErrors, exceptionWindow, failingRows, FORM_ERROR, groupReviewRows, OUTCOME_LABEL, REQUIRED_REASON, requiredReasonText,
  REVIEW_REFUSALS, reviewPageHref, reviewRefusal, reviewTitle, rowCounts, signerText, STATE_LABEL,
} from '@/lib/reviews';
import { ControlDeniedError, readReviewDetail, reviewCreate, reviewGet, reviewsList, reviewSignoff, WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { ReviewRequiredReason } from '@/lib/whiteroom/types';
import { ALL_REQUIRED_REASONS, REVIEW_STATES, SAMPLE_REVIEWS } from '@/app/dev/industry/review-samples';

const NOW = new Date('2026-12-05T15:00:00Z');
const D = REVIEW_STATES['not-signed-off'];
const FAILING = failingRows(D);
const good = { reason: 'Retired next sprint.', owner: 'Marcus Lee', endsOn: '2027-01-31' };

describe('review words', () => {
  it('names every outcome and state, and says every Review required reason in plain words', () => {
    expect(OUTCOME_LABEL).toEqual({ approved: 'Approved', approved_with_exceptions: 'Approved with exceptions', not_approved: 'Not approved' });
    expect(STATE_LABEL.review_required).toBe('Review required');
    expect(STATE_LABEL.not_signed_off).toBe('Not signed off');
    const all: ReviewRequiredReason[] = ['pack_version_changed', 'settings_changed', 'evidence_changed', 'model_changed', 'tools_changed', 'tool_key_changed', 'changes_unchecked', 'agent_linked', 'exception_expired'];
    expect(Object.keys(REQUIRED_REASON).sort()).toEqual([...all].sort());
    expect([...ALL_REQUIRED_REASONS].sort()).toEqual([...all].sort());
    for (const r of all) {
      expect(requiredReasonText(r)).toBe(REQUIRED_REASON[r]);
      expect(REQUIRED_REASON[r]).not.toMatch(/_|digest|baseline|token/);
    }
    // A reason from a newer engine still reads as a reason.
    expect(requiredReasonText('something_new')).toBe('Something changed since the sign-off.');
  });

  it('titles a review from the catalog, counts its rows, and names signers', () => {
    expect(reviewTitle('insurance', 'claims')).toBe('Insurance · Claims');
    expect(reviewTitle('unknown', 'x')).toBe('unknown · x');
    expect(rowCounts([...D.rows.practice, ...D.rows.settings!, ...D.rows.statements])).toBe('11 passed · 1 didn’t pass · 1 not set up · 1 for you to confirm');
    expect(signerText('user:u1', 'owner', { u1: 'Dana' })).toBe('Dana');
    expect(signerText('user:u2', 'owner')).toBe('The owner');
    expect(signerText('user:u3', 'reviewer')).toBe('A reviewer');
  });

  it('groups rows under the industry’s questions in its order, the rest last', () => {
    const groups = groupReviewRows('insurance', [...D.rows.practice, ...D.rows.settings!, ...D.rows.statements, { ...D.rows.practice[0], id: 'x', question: null }]);
    expect(groups.map((g) => g.question?.id ?? null)).toEqual(['owner', 'touches', 'alone', 'stopped', null]);
    expect(groups.at(-1)!.rows.map((r) => r.id)).toEqual(['x']);
  });

  it('links a review on Compliance checks, naming a reviewer’s fleet', () => {
    expect(reviewPageHref('rv_1')).toBe('/compliance?review=rv_1');
    expect(reviewPageHref('rv_1', 'f 1&x=y')).toBe('/compliance?review=rv_1&fleet=f+1%26x%3Dy');
    expect(new URLSearchParams(reviewPageHref('rv_1', 'f 1&x=y').split('?')[1]).get('fleet')).toBe('f 1&x=y');
  });
});

describe('the sign-off checks, as the engine judges them', () => {
  it('needs an outcome', () => {
    expect(checkSignoff({ outcome: null, exceptions: {}, ownerStatement: false }, FAILING, 'owner', NOW)).toEqual({ ok: false, form: 'outcome_missing', rows: {} });
  });

  it('refuses Approved while a row didn’t pass, and allows it once none did', () => {
    expect(checkSignoff({ outcome: 'approved', exceptions: {}, ownerStatement: true }, FAILING, 'owner', NOW)).toMatchObject({ ok: false, form: 'rows_not_passed' });
    expect(checkSignoff({ outcome: 'approved', exceptions: {}, ownerStatement: true }, [], 'owner', NOW)).toEqual({ ok: true, input: { outcome: 'approved', exceptions: [], owner_statement: true } });
  });

  it('sends Not approved with no exceptions', () => {
    expect(checkSignoff({ outcome: 'not_approved', exceptions: { 'ins.tools_blocked': good }, ownerStatement: false }, FAILING, 'owner', NOW))
      .toEqual({ ok: true, input: { outcome: 'not_approved', exceptions: [], owner_statement: false } });
  });

  it('needs one exception for each row that didn’t pass or isn’t set up, and sends them trimmed', () => {
    // ins.send isn't set up, ins.tools_blocked didn't pass: both need an exception.
    expect(FAILING.map((r) => r.id)).toEqual(['ins.send', 'ins.tools_blocked']);
    const missing = { reason: 'reason_missing', owner: 'owner_missing', endsOn: 'ends_on_missing' };
    expect(checkSignoff({ outcome: 'approved_with_exceptions', exceptions: {}, ownerStatement: true }, FAILING, 'owner', NOW))
      .toEqual({ ok: false, form: null, rows: { 'ins.send': missing, 'ins.tools_blocked': missing } });
    expect(checkSignoff({ outcome: 'approved_with_exceptions', exceptions: { 'ins.send': good, 'ins.tools_blocked': { ...good, reason: '  Retired next sprint. ' } }, ownerStatement: true }, FAILING, 'owner', NOW))
      .toEqual({ ok: true, input: { outcome: 'approved_with_exceptions', exceptions: [
        { row_id: 'ins.send', reason: 'Retired next sprint.', owner: 'Marcus Lee', ends_on: '2027-01-31' },
        { row_id: 'ins.tools_blocked', reason: 'Retired next sprint.', owner: 'Marcus Lee', ends_on: '2027-01-31' },
      ], owner_statement: true } });
  });

  it('refuses exceptions when every row passed, and more than fifty', () => {
    expect(checkSignoff({ outcome: 'approved_with_exceptions', exceptions: {}, ownerStatement: true }, [], 'owner', NOW)).toMatchObject({ ok: false, form: 'nothing_to_except' });
    const many = Array.from({ length: 51 }, (_, i) => ({ ...FAILING[0], id: `r${i}` }));
    expect(checkSignoff({ outcome: 'approved_with_exceptions', exceptions: {}, ownerStatement: true }, many, 'owner', NOW)).toMatchObject({ ok: false, form: 'too_many_exceptions' });
  });

  it('judges each exception field: every error', () => {
    const { today, last } = exceptionWindow(NOW);
    expect({ today, last }).toEqual({ today: '2026-12-05', last: '2027-12-05' });
    const cases: Array<[Partial<typeof good>, Record<string, string>]> = [
      [{ reason: '   ' }, { reason: 'reason_missing' }],
      [{ reason: 'x'.repeat(501) }, { reason: 'reason_too_long' }],
      [{ owner: '' }, { owner: 'owner_missing' }],
      [{ owner: 'x'.repeat(129) }, { owner: 'owner_too_long' }],
      [{ endsOn: '' }, { endsOn: 'ends_on_missing' }],
      [{ endsOn: '2027-02-30' }, { endsOn: 'ends_on_missing' }],
      [{ endsOn: today }, { endsOn: 'ends_on_not_after_today' }],
      [{ endsOn: '2026-11-01' }, { endsOn: 'ends_on_not_after_today' }],
      [{ endsOn: '2027-12-06' }, { endsOn: 'ends_on_too_far' }],
    ];
    for (const [patch, want] of cases) expect(exceptionErrors({ ...good, ...patch }, NOW), JSON.stringify(patch)).toEqual(want);
    expect(exceptionErrors({ ...good, endsOn: last }, NOW)).toBeNull();
    // Lengths count the trimmed text, as sent.
    expect(exceptionErrors({ ...good, reason: 'x'.repeat(500) + '   ', owner: 'x'.repeat(128) + '  ' }, NOW)).toBeNull();
    // 29 February: a year on is 28 February (clamped to the month's end), never 1 March.
    const leap = new Date('2028-02-29T09:00:00Z');
    expect(exceptionWindow(leap)).toEqual({ today: '2028-02-29', last: '2029-02-28' });
    expect(exceptionErrors({ ...good, endsOn: '2029-02-28' }, leap)).toBeNull();
    expect(exceptionErrors({ ...good, endsOn: '2029-03-01' }, leap)).toEqual({ endsOn: 'ends_on_too_far' });
    // The year boundary: 31 December to 31 December, by UTC.
    const eve = new Date('2026-12-31T23:30:00Z');
    expect(exceptionWindow(eve)).toEqual({ today: '2026-12-31', last: '2027-12-31' });
    expect(exceptionErrors({ ...good, endsOn: '2027-01-01' }, eve)).toBeNull();
    expect(exceptionErrors({ ...good, endsOn: '2028-01-01' }, eve)).toEqual({ endsOn: 'ends_on_too_far' });
    expect(exceptionWindow(new Date('2027-01-01T00:00:00Z')).today).toBe('2027-01-01');
    expect(exceptionErrors({ ...good, endsOn: '2026-12-06' }, NOW)).toBeNull();
    for (const k of Object.keys(EXCEPTION_ERROR)) expect(EXCEPTION_ERROR[k as keyof typeof EXCEPTION_ERROR]).toMatch(/\.$/);
    for (const k of Object.keys(FORM_ERROR)) expect(FORM_ERROR[k as keyof typeof FORM_ERROR]).toMatch(/\.$/);
  });

  it('never sends the owner’s statement for a reviewer', () => {
    const c = checkSignoff({ outcome: 'not_approved', exceptions: {}, ownerStatement: true }, FAILING, 'reviewer', NOW);
    expect(c).toEqual({ ok: true, input: { outcome: 'not_approved', exceptions: [] } });
    expect(c.ok && 'owner_statement' in c.input).toBe(false);
  });
});

describe('the engine’s refusals, in plain words', () => {
  const rows = [...D.rows.practice, ...D.rows.settings!];
  const err = (code: string, detail?: string, status = 409) => new WhiteRoomApiError(`HTTP ${status}`, status, 'The engine’s own words.', code, detail);

  it('names the rows a refused sign-off names, by label', () => {
    expect(reviewRefusal(err('rows_not_passed', 'ins.tools_blocked'), rows)).toEqual({ message: REVIEW_REFUSALS.rows_not_passed, rows: ['Tagged tools are covered by a Block tools rule'] });
    expect(reviewRefusal(err('exception_missing', 'ins.tools_blocked,ins.unknown'), rows)).toEqual({ message: REVIEW_REFUSALS.exception_missing, rows: ['Tagged tools are covered by a Block tools rule', 'ins.unknown'] });
    expect(reviewRefusal(err('bad_row', 'ins.x', 400), rows)).toEqual({ message: REVIEW_REFUSALS.bad_row, rows: ['ins.x'] });
  });

  it.each(Object.keys(REVIEW_REFUSALS))('says %s in its own plain line', (code) => {
    const r = reviewRefusal(err(code));
    expect(r.message).toBe(REVIEW_REFUSALS[code]);
    expect(r.message).not.toMatch(/_/);
  });

  it('falls back to the engine’s words, the dashboard’s refusal, or the fallback', () => {
    expect(reviewRefusal(err('something_new'))).toEqual({ message: 'The engine’s own words.', rows: [] });
    expect(reviewRefusal(new ControlDeniedError('Only this fleet’s owner can change its controls and settings.')).message).toBe('Only this fleet’s owner can change its controls and settings.');
    expect(reviewRefusal(new Error('x'), [], 'Try again.').message).toBe('Try again.');
  });
});

describe('the review client', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));

  it('reads a review_get reply only when it has every field the page reads', () => {
    expect(readReviewDetail(D)).toEqual({ ...D, changed: null });
    expect(readReviewDetail({ ...D, rows: { ...D.rows, settings: null } })).not.toBeNull();
    expect(readReviewDetail({ ...D, state: 'certified' })).toBeNull();
    expect(readReviewDetail({ ...D, rows: { ...D.rows, practice: [{ id: 'x' }] } })).toBeNull();
    expect(readReviewDetail({ ...D, signoffs: [{ id: 's', outcome: 'review_required' }] })).toBeNull();
  });

  it('keeps a refusal’s code and the rows it names', async () => {
    reply(409, { error: 'Each row that didn’t pass needs an exception.', reason: 'exception_missing', detail: 'ins.tools_blocked' });
    const e = await reviewSignoff('sample-fleet', 'rv_1', { outcome: 'approved_with_exceptions', exceptions: [] }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WhiteRoomApiError);
    expect(e).toMatchObject({ status: 409, code: 'exception_missing', detail: 'ins.tools_blocked' });
    reply(403, { error: 'Only the owner can confirm this.', reason: 'owner_statement_owner_only' });
    expect(await reviewSignoff('sample-fleet', 'rv_1', { outcome: 'not_approved', exceptions: [], owner_statement: true }).catch((x: unknown) => x)).toMatchObject({ status: 403, code: 'owner_statement_owner_only' });
  });

  it('sends each action through the BFF with its fields, and refuses a reply for another fleet or review', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: { body: string }) => Response.json({ fleetId: 'sample-fleet', reviews: SAMPLE_REVIEWS, limit: 50 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await reviewsList('sample-fleet')).reviews).toHaveLength(SAMPLE_REVIEWS.length);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/fleet/engine');
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body)).toEqual({ action: 'reviews_list', fleet_id: 'sample-fleet' });
    await expect(reviewsList('other-fleet')).rejects.toThrow(/Unexpected reviews_list reply/);
    reply(200, D);
    await expect(reviewGet('sample-fleet', 'rv_other')).rejects.toThrow(/Unexpected review_get reply/);
    expect((await reviewGet('sample-fleet', D.review.id)).review.id).toBe(D.review.id);
    reply(200, { success: true, created: false, review: D.review });
    expect(await reviewCreate('sample-fleet', D.review.practiceRunId)).toEqual({ review: D.review, created: false });
  });
});

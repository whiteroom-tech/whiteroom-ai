// @vitest-environment happy-dom
// A second pack (investment firms pack spec §6.2, S14, S15): the pack pick
// saved per fleet, a pack's own words for its lines, the Draft label and the
// coverage counts beside each sign-off. Made-up packs only (the repo is public).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { coverageText, DRAFT_LABEL, isDraft, LINES_WORDS, linesWords, NONE_FOR_LINES, noneForLines, packOnPick, pickPack, savePackPick, storedPackPick, agentRulesLine } = await import('@/lib/packs');
const { readCounselReviewedOn, readLinesTitle, readPackStatus, readReviewDetail, readSignoffCoverage } = await import('@/lib/whiteroom/client');
const { readinessPack } = await import('@/lib/home-readiness');
const { packChoice } = await import('@/lib/data-risk-view');
const { PackLines } = await import('@/components/audit/PackLines');
const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { ReviewBodyView } = await import('@/components/audit/Reviews');
const { reviewReportHtml } = await import('@/lib/review-report');
const { areaChoices } = await import('@/components/identity/AgentRegisterPanel');
const { BASE_AREAS } = await import('@/lib/agent-register');
const { sampleView, sampleStatus, withCounsel, withSecondPack, SAMPLE_LINES, SAMPLE_NOW, SAMPLE_FLEET } = await import('@/app/dev/industry/sample');
const { REVIEW_STATES, SAMPLE_NAMES } = await import('@/app/dev/industry/review-samples');

afterEach(() => { window.localStorage.clear(); });

const packs = (on: string[], available = ['sample_a', 'sample_b']) => ({
  fleetId: 'f1', tags: [],
  available: available.map((id) => ({ id, version: 1, name: id, registerAreas: null })),
  on: on.map((packId) => ({ packId, packVersion: 1, turnedOnAt: '2026-12-01T00:00:00Z', turnedOnBy: 'user:x' })),
});

describe('the pack pick, saved per fleet', () => {
  it('is kept under a key that names the fleet, and never read for another', () => {
    savePackPick('f1', 'sample_b');
    expect(storedPackPick('f1')).toBe('sample_b');
    expect(storedPackPick('f2')).toBeNull();
  });

  it('Compliance checks: the address if offered, even when off (the owner reaches its switch); then the stored pick while it is on; else the first on', () => {
    const d = packs(['sample_a']);
    expect(pickPack(d, 'sample_b', 'sample_a')).toBe('sample_b');
    expect(pickPack(d, null, 'sample_b')).toBe('sample_a');
    expect(pickPack(packs(['sample_a', 'sample_b']), null, 'sample_b')).toBe('sample_b');
    expect(pickPack(d, 'gone', 'gone')).toBe('sample_a');
    expect(pickPack(packs([]), null, null)).toBe('sample_a');
  });

  it('Home and Data & Risk: the stored pick only when it is on and offered; a pick turned off, hidden or rolled back falls through', () => {
    const both = packs(['sample_a', 'sample_b']);
    expect(packOnPick(both, 'sample_b')).toBe('sample_b');
    expect(packOnPick(both, null)).toBe('sample_a');
    expect(packOnPick(packs(['sample_a']), 'sample_b')).toBe('sample_a');
    expect(packOnPick(packs(['sample_a', 'sample_b'], ['sample_a']), 'sample_b')).toBe('sample_a');
    expect(packOnPick(packs([]), 'sample_b')).toBeNull();
  });

  it('Home and Data & Risk follow it', () => {
    const load = { kind: 'ok' as const, data: packs(['sample_a', 'sample_b']) };
    expect(readinessPack(load, 'sample_b')).toBe('sample_b');
    expect(readinessPack(load)).toBe('sample_a');
    expect(packChoice(load, 'f1', 'sample_b')).toEqual({ kind: 'on', packId: 'sample_b' });
    expect(packChoice(load, 'f1', 'nope')).toEqual({ kind: 'on', packId: 'sample_a' });
    expect(packChoice({ kind: 'ok', data: packs([]) }, 'f1', 'sample_b')).toEqual({ kind: 'off' });
  });
});

describe('a pack’s own words for its lines', () => {
  const title = { short: 'Registered as', dialog: 'How your firm is registered' };
  it('reads two short strings; anything else is the usual words', () => {
    expect(readLinesTitle(title)).toEqual(title);
    for (const bad of [null, undefined, 'x', { short: 'a' }, { short: '', dialog: 'b' }, { short: 'a', dialog: 'b'.repeat(121) }]) expect(readLinesTitle(bad)).toBeNull();
    expect(linesWords(null)).toEqual(LINES_WORDS);
    expect(noneForLines(null)).toBe(NONE_FOR_LINES);
    expect(noneForLines(title)).toBe('None for how your firm is registered');
  });

  it('the bar and its dialog say them; without them, "Lines written"', () => {
    const own = renderToStaticMarkup(h(PackLines, { lines: SAMPLE_LINES, written: null, title }));
    expect(own).toContain('Registered as:');
    expect(own).not.toContain('Lines written');
    expect(renderToStaticMarkup(h(PackLines, { lines: SAMPLE_LINES, written: null }))).toContain('Lines written:');
  });

  it('a type with no rules for the lines set says it in the pack’s words', () => {
    const type = { id: 't', label: 'Desk', decision: 'x', refs: [], areas: ['advice'], recommendedChecks: [] };
    expect(agentRulesLine({}, [type], 'advice', true, title)).toBe('Desk · None for how your firm is registered');
    expect(agentRulesLine({}, [type], 'advice', true)).toBe(`Desk · ${NONE_FOR_LINES}`);
  });

  it('pack_status keeps it, and the counsel date', () => {
    const raw = JSON.parse(JSON.stringify(sampleStatus()));
    expect(readPackStatus({ ...raw, pack: { ...raw.pack, linesTitle: title, counselReviewedOn: null } })!.pack).toMatchObject({ linesTitle: title, counselReviewedOn: null });
    expect(readPackStatus(raw)!.pack).toMatchObject({ linesTitle: null, counselReviewedOn: undefined });
  });
});

describe('the area picker keeps a stored area outside the list', () => {
  it('shown, never rewritten', () => {
    expect(areaChoices(BASE_AREAS, 'advice')).toEqual([...BASE_AREAS, 'advice']);
    expect(areaChoices(BASE_AREAS, 'claims')).toBe(BASE_AREAS);
    expect(areaChoices(BASE_AREAS, null)).toBe(BASE_AREAS);
  });
});

describe('the Draft label (S14)', () => {
  it('only a null from the engine is a draft; a day or nothing sent says nothing', () => {
    expect(readCounselReviewedOn(null)).toBeNull();
    expect(readCounselReviewedOn('2026-12-01')).toBe('2026-12-01');
    for (const v of [undefined, 'soon', 3, '2026-13-40']) expect(readCounselReviewedOn(v)).toBeUndefined();
    expect(isDraft(null)).toBe(true);
    expect(isDraft(undefined)).toBe(false);
    expect(isDraft('2026-12-01')).toBe(false);
  });

  it('shows on the Compliance page for a draft pack, a second pack included, and not for an older engine or a reviewed one', () => {
    const page = (v: ReturnType<typeof sampleView>) => renderToStaticMarkup(h(IndustryStatus, { view: v, now: SAMPLE_NOW, fleetId: SAMPLE_FLEET }));
    expect(page(withCounsel(sampleView(), 'draft'))).toContain(DRAFT_LABEL);
    expect(page(withSecondPack(sampleView()))).toContain('data-draft');
    expect(page(withSecondPack(sampleView()))).toContain('Registered as:');
    expect(page(sampleView())).not.toContain('data-draft');
    expect(page(withCounsel(sampleView(), 'reviewed'))).not.toContain('data-draft');
  });

  it('shows on a review’s page and in its downloaded report', () => {
    const draft = { ...REVIEW_STATES.approved, counselReviewedOn: null };
    expect(renderToStaticMarkup(h(ReviewBodyView, { detail: draft, role: 'owner', names: SAMPLE_NAMES }))).toContain('data-draft');
    expect(renderToStaticMarkup(h(ReviewBodyView, { detail: REVIEW_STATES.approved, role: 'owner', names: SAMPLE_NAMES }))).not.toContain('data-draft');
    expect(reviewReportHtml(draft, SAMPLE_NAMES)).toContain('data-draft');
    expect(reviewReportHtml(REVIEW_STATES.approved, SAMPLE_NAMES)).not.toContain('data-draft');
  });
});

describe('coverage beside each sign-off (S15)', () => {
  const row = (id: string, status: string) => ({ id, check: id, evidence: 'configuration', label: id, question: null, status, reason: null, fix: null });
  const saved = { practice: [row('p1', 'passed'), row('p2', 'not_checked')], settings: [row('s1', 'passed'), row('s2', 'incomplete')], statements: [row('o1', 'you_confirm')] };

  it('counts the sign-off’s own saved rows; a shape this build can’t read gives none', () => {
    expect(readSignoffCoverage(saved)).toEqual({ total: 5, passed: 2, incomplete: 1, notChecked: 1 });
    expect(readSignoffCoverage({ ...saved, settings: null })).toEqual({ total: 3, passed: 1, incomplete: 0, notChecked: 1 });
    for (const bad of [null, undefined, [], { practice: 'x' }, { ...saved, statements: [{ status: 'great' }] }]) expect(readSignoffCoverage(bad)).toBeNull();
    expect(coverageText({ total: 5, passed: 2, incomplete: 1, notChecked: 1 })).toBe('At sign-off: 2 of 5 rows passed · 1 incomplete · 1 not checked');
    expect(coverageText({ total: 1, passed: 1, incomplete: 0, notChecked: 0 })).toBe('At sign-off: 1 of 1 row passed');
  });

  it('review_get: from each sign-off’s rows, never today’s; they don’t move when today’s rows change', () => {
    const base = JSON.parse(JSON.stringify({ ...REVIEW_STATES.approved, signoffs: REVIEW_STATES.approved.signoffs.map(({ coverage: _c, ...s }) => ({ ...s, rows: saved })) }));
    const before = readReviewDetail(base)!;
    expect(before.signoffs[0].coverage).toEqual({ total: 5, passed: 2, incomplete: 1, notChecked: 1 });
    const today = { ...base, rows: { ...base.rows, practice: base.rows.practice.map((r: { status: string }) => ({ ...r, status: 'not_passed' })) } };
    expect(readReviewDetail(today)!.signoffs[0].coverage).toEqual(before.signoffs[0].coverage);
    // An older engine sends no rows: no counts, and the review still reads.
    const old = readReviewDetail({ ...base, signoffs: base.signoffs.map(({ rows: _r, ...s }: Record<string, unknown>) => s) })!;
    expect(old.signoffs[0].coverage).toBeNull();
  });

  it('beside the outcome on the sign-off page and in the report', () => {
    const d = REVIEW_STATES.approved;
    const text = coverageText(d.signoffs[0].coverage!);
    expect(renderToStaticMarkup(h(ReviewBodyView, { detail: d, role: 'owner', names: SAMPLE_NAMES }))).toContain(text);
    expect(reviewReportHtml(d, SAMPLE_NAMES)).toContain(text);
    const none = { ...d, signoffs: d.signoffs.map((s) => ({ ...s, coverage: null })) };
    expect(reviewReportHtml(none, SAMPLE_NAMES)).not.toContain('At sign-off');
  });
});

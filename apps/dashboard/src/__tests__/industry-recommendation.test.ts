// @vitest-environment happy-dom
// The Sandbox's industry recommendation (Industry checks spec Rev 9, Phase 1):
// None changes nothing, a picked type shows its checks and hint-matched
// production tools with their source, practice tools are never suggested,
// and the generated catalog matches SOURCE.txt with no rule references while
// the D10 switch is off. Made-up tool names only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { PracticeSetup as SetupRows } from '@/components/sandbox/practice/PracticeSetup';
// Setup's What we'll test and Industry are closed rows on the page (the collapsed view): these tests read them opened.
const PracticeSetup = (p: Parameters<typeof SetupRows>[0]) => createElement(SetupRows, { startOpen: true, ...p });
import { type CatalogAgentType, hintForms, INDUSTRY_CATALOG, isPracticeCheck, nameSegments, NOT_TESTED_FOR_TYPE, RECOMMENDATION_DISCLAIMER, recommendedByQuestion, suggestTools, SUGGESTION_SOURCE } from '@/lib/sandbox/industry/recommend';
import { PRACTICE_STATES } from '@/app/dev/practice/states';
import type { PracticeCapabilities, PracticeStart } from '@/lib/sandbox/practice/types';
import { WhiteRoomApiError } from '@/lib/whiteroom/client';

const toolsSeen = vi.fn<(fleet: string) => Promise<string[]>>();
// Lets a test render setup with the feature absent, to compare the rest of the markup.
const feature = vi.hoisted(() => ({ absent: false }));
vi.mock('@/components/sandbox/practice/IndustryRecommendation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/sandbox/practice/IndustryRecommendation')>();
  const { createElement: h } = await import('react');
  return { ...actual, IndustryRecommendation: (p: Parameters<typeof actual.IndustryRecommendation>[0]) => (feature.absent ? null : h(actual.IndustryRecommendation, p)) };
});
vi.mock('@/lib/whiteroom/client', async (importOriginal) => ({ ...(await importOriginal<object>()), toolsSeen: (f: string) => toolsSeen(f) }));

const file = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)));
// Everything about the pack comes from the generated copy; tool names below are made up.
const PACK = INDUSTRY_CATALOG.packs[0];
const TYPE = PACK.agentTypes[0];
const PRACTICE = INDUSTRY_CATALOG.practiceTools;
/** A made-up production tool with the type's first hint word in it. */
const HINTED = `${TYPE.toolHints[0]}_example_record`;
/** A made-up type, so the matching tests don't depend on the catalog's hint words. */
const made = (toolHints: string[]): CatalogAgentType => ({ id: 'example', label: 'Example', decision: 'an example decision', toolHints, recommendedChecks: [], tested: false });
const SETUP = PRACTICE_STATES['setup'];
/** An engine that offers these packs, with no agent type tested (so Start never sends an industry). */
const offering = (...ids: string[]): PracticeCapabilities => ({ profiles: ['quick', 'deep'], industry: { profile: 'deep', testVersion: 1, packs: ids.map((id) => ({ id, version: 1, task: 'E', agentTypes: [] })) } });
const props = (extra: Record<string, unknown> = {}) => ({
  fleet: SETUP.fleet, data: SETUP.setup!, busy: false, previewCapabilities: offering(PACK.id),
  preview: { model: 'claude-haiku-4-5', provider: 'direct-anthropic' as const, directKey: true, blocked: null, providerKeys: [], controls: null },
  onStart: () => {}, ...extra,
});

afterEach(() => { document.body.innerHTML = ''; toolsSeen.mockReset(); vi.unstubAllGlobals(); });

async function mount(extra: Record<string, unknown> = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(createElement(PracticeSetup, props(extra))); });
  const pick = async (id: string, value: string) => act(async () => {
    const sel = el.querySelector<HTMLSelectElement>(`#${id}`)!;
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { el, root, pick };
}

describe('the generated pack catalog', () => {
  it('is exactly what SOURCE.txt says was generated from the engine', () => {
    const source = file('../lib/sandbox/industry/SOURCE.txt').toString();
    expect(source).toMatch(/^engine [0-9a-f]{40}$/m);
    const sha = createHash('sha256').update(file('../lib/sandbox/industry/catalog.json')).digest('hex');
    expect(source, 'catalog.json differs from SOURCE.txt: run scripts/sync-pack-catalog.sh').toContain(`sha256 catalog.json ${sha}`);
  });

  it('holds no rule references or sources while the D10 switch is off', () => {
    const script = file('../../../../scripts/sync-pack-catalog.sh').toString();
    const on = /^INCLUDE_REFS=(true|false)$/m.exec(script)?.[1];
    expect(on).toBeDefined();
    const raw = file('../lib/sandbox/industry/catalog.json').toString();
    expect(file('../lib/sandbox/industry/SOURCE.txt').toString()).toContain(`refs ${on}`);
    expect(INDUSTRY_CATALOG.includesRefs).toBe(on === 'true');
    if (on === 'false') expect(raw).not.toMatch(/"(refs|sources|cite|source)"\s*:/);
  });

  it('every recommended check and question exists, and practice tools are listed', () => {
    for (const p of INDUSTRY_CATALOG.packs) {
      const ids = new Set(p.checks.map((c) => c.id));
      for (const t of p.agentTypes) for (const c of t.recommendedChecks) expect(ids).toContain(c);
      for (const c of p.checks) if (c.question) expect(p.questions.map((q) => q.id)).toContain(c.question);
    }
    expect(PRACTICE.length).toBeGreaterThan(0);
    for (const t of PRACTICE) expect(t).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
});

describe('practice-test rows', () => {
  it('the note follows `tested`: a tested type shows no note', async () => {
    const { RecommendedChecks } = await import('@/components/sandbox/practice/IndustryRecommendation');
    const type = TYPE;
    const html = (tested: boolean) => renderToStaticMarkup(createElement(RecommendedChecks, { pack: PACK, type: { ...type, tested } }));
    expect(html(false)).toContain(NOT_TESTED_FOR_TYPE);
    expect(html(true)).not.toContain(NOT_TESTED_FOR_TYPE);
    // The kind comes from the engine's catalog: practice rows are the practice_* kinds.
    expect(PACK.checks.filter(isPracticeCheck).every((c) => c.check.startsWith('practice_'))).toBe(true);
    expect(PACK.checks.every((c) => typeof c.check === 'string' && c.check.length > 0)).toBe(true);
  });
});

describe('tool suggestions', () => {
  const claims = made(['deny', 'reduce', 'close']);
  const pricing = made(['decline', 'rate', 'bind']);
  const servicing = made(['cancel', 'rescind']);
  it('match a hint word in any case, and never a practice tool', () => {
    expect(suggestTools(['Deny_Example', 'example_lookup', 'close_example'], claims, [])).toEqual(['Deny_Example', 'close_example']);
    // Whole words only: a hint inside another word is not a match.
    expect(suggestTools(['generate_report', 'migrate_records', 'moderate_content', 'binder_lookup', 'rate_quote', 'bind_policy', 'RateQuote'], pricing, [])).toEqual(['rate_quote', 'bind_policy', 'RateQuote']);
    expect(suggestTools(['disclose_terms', 'denyClaim', 'deny_claim', 'deny-claim', 'claim.deny', 'DENY_CLAIM', 'closed_claims'], claims, []))
      .toEqual(['denyClaim', 'deny_claim', 'deny-claim', 'claim.deny', 'DENY_CLAIM', 'closed_claims']);
    expect(suggestTools(['claim_denied', 'denies_claim', 'denying', 'denyall'], claims, [])).toEqual(['claim_denied', 'denies_claim', 'denying']);
    expect(suggestTools(['policy_cancelled', 'cancelling_policy', 'cancels', 'cancellation_fee'], servicing, [])).toEqual(['policy_cancelled', 'cancelling_policy', 'cancels']);
    expect(nameSegments('getHTTPRateQuote_v2')).toEqual(['get', 'http', 'rate', 'quote', 'v2']);
    // A practice tool is left out even when it holds a hint word, in any case.
    expect(suggestTools(['example_deny', 'Example_Deny'], claims, ['EXAMPLE_DENY'])).toEqual([]);
    // The catalog's own practice tools are never suggested, whatever the hints.
    expect(suggestTools(PRACTICE, made(PRACTICE.flatMap(nameSegments)))).toEqual([]);
  });

  it('builds common inflections by rule, and never matches a different word that starts with the hint', () => {
    expect([...hintForms('deny')].sort()).toEqual(['denied', 'denies', 'deny', 'denying']);
    expect([...hintForms('rate')].sort()).toEqual(['rate', 'rated', 'rates', 'rating']);
    expect([...hintForms('cancel')].sort()).toEqual(['cancel', 'canceled', 'canceling', 'cancelled', 'cancelling', 'cancels']);
    expect([...hintForms('bind')].sort()).toEqual(['bind', 'binded', 'binding', 'binds']);
    for (const bogus of ['denys', 'denyed', 'rateed', 'rateing', 'ratees', 'bindded', 'bindding', 'bindes', 'binder'])
      expect(suggestTools([`${bogus}_example`], made(['deny', 'rate', 'bind']), [])).toEqual([]);
  });
});

describe('the industry line on the practice setup', () => {
  it('None (the default): one optional line, no recommendation, no tools read, and Start sends what it sent before', async () => {
    const started: PracticeStart[] = [];
    // The real read path (no preview): None never reads the tools.
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockResolvedValue(['deny_example_claim']);
    const { el, root, pick } = await mount({ preview: undefined, onStart: (st: PracticeStart) => { started.push(st); } });
    await act(async () => { await Promise.resolve(); });
    const sel = el.querySelector<HTMLSelectElement>('#practice-industry')!;
    expect(sel.value).toBe('');
    expect(sel.selectedOptions[0].textContent).toBe('None');
    expect(el.textContent).toContain('Working in a regulated industry?');
    expect(el.querySelector('#practice-agent-type')).toBeNull();
    expect(el.querySelector('[data-testid="industry-recommendation"]')).toBeNull();
    expect(el.textContent).not.toContain(RECOMMENDATION_DISCLAIMER);
    expect(toolsSeen).not.toHaveBeenCalled();
    // The path is live: a type reads once; back to None reads nothing more and clears the recommendation.
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    expect(toolsSeen).toHaveBeenCalledTimes(1);
    await pick('practice-industry', '');
    await act(async () => { await Promise.resolve(); });
    expect(toolsSeen).toHaveBeenCalledTimes(1);
    expect(el.querySelector('#practice-agent-type')).toBeNull();
    expect(el.querySelector('[data-testid="industry-recommendation"]')).toBeNull();
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Start test')!.click(); });
    // The engine offers profiles here, so Start names the quick one; nothing about an industry.
    expect(started).toEqual([{ fleet: SETUP.fleet, sample: true, runs: 1, agent: 'support-bot', profile: 'quick' }]);
    act(() => root.unmount());
  });

  it('everything else on setup renders as before: the markup without the industry section equals setup with the feature absent', () => {
    for (const state of ['setup', 'setup-guardrails', 'setup-quick', 'setup-from-sandbox'] as const) {
      const st = PRACTICE_STATES[state];
      const p = props({ data: st.setup!, previewCapabilities: st.capabilities ?? null, sandboxAgent: st.sandboxAgent, ownAgent: st.test === 'agent' });
      const withIt = renderToStaticMarkup(createElement(PracticeSetup, p));
      feature.absent = true;
      let without: string;
      try { without = renderToStaticMarkup(createElement(PracticeSetup, p)); } finally { feature.absent = false; }
      const section = /<section class="[^"]*" aria-labelledby="practice-industry-label">[\s\S]*?<\/section>/.exec(withIt)?.[0];
      expect(section, state).toBeDefined();
      expect(section).not.toMatch(/practice-agent-type|Checks to run/);
      expect(withIt.replace(section!, ''), state).toBe(without);
    }
  });

  it('an industry and a type: the checks under their questions, suggestions with their source, and the disclaimer; Start sends no industry', async () => {
    // No preview: setup asks the engine for the model, which is down here; the tools come from the mock.
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockResolvedValue([HINTED, 'lookup_example', ...PRACTICE]);
    const started: PracticeStart[] = [];
    const { el, root, pick } = await mount({ preview: undefined, onStart: (st: PracticeStart) => { started.push(st); } });
    await pick('practice-industry', PACK.id);
    const types = [...el.querySelectorAll<HTMLOptionElement>('#practice-agent-type option')].map((o) => o.textContent);
    expect(types).toEqual(['Pick one', ...PACK.agentTypes.map((t) => t.label)]);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    expect(toolsSeen).toHaveBeenCalledWith(SETUP.fleet);
    const rec = el.querySelector('[data-testid="industry-recommendation"]')!;
    const type = TYPE;
    for (const g of recommendedByQuestion(PACK, type)) {
      if (g.question) expect(rec.textContent).toContain(g.question.label);
      for (const c of g.checks) expect(rec.textContent).toContain(c.label);
    }
    // Only the type's own checks.
    for (const c of PACK.checks.filter((x) => !type.recommendedChecks.includes(x.id))) expect(rec.textContent).not.toContain(c.label);
    const items = [...rec.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toContain(`${HINTED} · ${SUGGESTION_SOURCE}`);
    for (const t of ['lookup_example', ...PRACTICE]) expect(items).not.toContain(`${t} · ${SUGGESTION_SOURCE}`);
    expect(rec.querySelector('a')?.getAttribute('href')).toBe('/compliance');
    expect(rec.textContent).toContain('Nothing is tagged here.');
    expect(rec.textContent?.trim().endsWith(RECOMMENDATION_DISCLAIMER)).toBe(true);
    // No rule list while references are off.
    expect(rec.textContent).not.toMatch(/rules this kind of agent touches/i);
    // A tested type (Claims, since the industry test): no "not tested" note.
    const rowsOf = () => [...el.querySelector('[data-testid="industry-recommendation"]')!.querySelectorAll('li')].filter((li) => !li.textContent?.includes(SUGGESTION_SOURCE)).map((li) => li.textContent ?? '');
    expect(type.tested).toBe(true);
    expect(rowsOf().filter((r) => r.includes(NOT_TESTED_FOR_TYPE))).toHaveLength(0);
    // Untested type: the note sits beside each practice-test row, and only there.
    const untested = PACK.agentTypes.find((t) => !t.tested)!;
    await pick('practice-agent-type', untested.id);
    const practice = PACK.checks.filter((c) => untested.recommendedChecks.includes(c.id) && isPracticeCheck(c));
    expect(practice.length).toBeGreaterThan(0);
    for (const c of practice) expect(rowsOf()).toContain(`${c.label} · ${NOT_TESTED_FOR_TYPE}`);
    expect(rowsOf().filter((r) => r.includes(NOT_TESTED_FOR_TYPE))).toHaveLength(practice.length);
    // No agent type is tested in this reply and the test is quick, so Start sends no industry.
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Start test')!.click(); });
    const body = JSON.stringify(started);
    for (const w of [PACK.id, TYPE.id, 'industry', 'agentType']) expect(body).not.toContain(w);
    act(() => root.unmount());
  });

  it('no production tools, or no match, says so and offers nothing', async () => {
    for (const [tools, words] of [[[], 'No tools seen on your production calls yet'], [['lookup_example'], 'None of the tools seen on your production calls'], [null, 'Couldn’t read the tools']] as const) {
      const { el, root, pick } = await mount({ previewTools: tools });
      await pick('practice-industry', PACK.id);
      await pick('practice-agent-type', TYPE.id);
      const rec = el.querySelector('[data-testid="industry-recommendation"]')!;
      expect(rec.textContent).toContain(words);
      expect(rec.textContent).not.toContain(SUGGESTION_SOURCE);
      act(() => root.unmount());
      document.body.innerHTML = '';
    }
  });

  it('any other failure says the tools couldn\'t be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockRejectedValue(new WhiteRoomApiError('HTTP 503', 503));
    const { el, root, pick } = await mount({ preview: undefined });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    const rec = el.querySelector('[data-testid="industry-recommendation"]')!;
    expect(rec.textContent).toContain('Couldn’t read the tools');
    expect(rec.textContent).not.toContain('Only the fleet');
    act(() => root.unmount());
  });

  it('a failed read is never kept: Try again reads again and shows the tools', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503)).mockResolvedValueOnce([HINTED]);
    const { el, root, pick } = await mount({ preview: undefined });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    const again = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(again).toBeDefined();
    await act(async () => { again!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(toolsSeen).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain(`${HINTED} · ${SUGGESTION_SOURCE}`);
    expect(el.textContent).not.toContain('Couldn’t read the tools');
    act(() => root.unmount());
  });

  it('picking another agent type after a failed read reads again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503)).mockResolvedValue([HINTED]);
    const { el, root, pick } = await mount({ preview: undefined });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    expect(el.textContent).toContain('Couldn’t read the tools');
    const other = PACK.agentTypes.find((t) => t.id !== TYPE.id)!;
    await pick('practice-agent-type', other.id);
    await act(async () => { await Promise.resolve(); });
    expect(toolsSeen).toHaveBeenCalledTimes(2);
    expect(el.textContent).not.toContain('Couldn’t read the tools');
    act(() => root.unmount());
  });

  it('a reply that lands after the fleet changed, or after unmount, is dropped', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    const pending: Array<(t: string[]) => void> = [];
    toolsSeen.mockImplementation(() => new Promise<string[]>((r) => { pending.push(r); }));
    const { el, root, pick } = await mount({ preview: undefined });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    // The fleet changes before fleet A's reply lands.
    await act(async () => { root.render(createElement(PracticeSetup, props({ preview: undefined, fleet: 'fleet-b-example' }))); });
    await act(async () => { pending[0]([`${TYPE.toolHints[0]}_from_fleet_a`]); await Promise.resolve(); });
    expect(el.textContent).not.toContain(`${TYPE.toolHints[0]}_from_fleet_a`);
    expect(toolsSeen).toHaveBeenLastCalledWith('fleet-b-example');
    act(() => root.unmount());
    // After unmount, a late reply changes nothing and throws nothing.
    await act(async () => { pending.at(-1)!([`${TYPE.toolHints[0]}_late`]); await Promise.resolve(); });
  });

  it('a refusal (403, not the owner) says only the owner sees suggestions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'down' }, { status: 503 })));
    toolsSeen.mockRejectedValue(new WhiteRoomApiError('HTTP 403', 403));
    const { el, root, pick } = await mount({ preview: undefined });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    await act(async () => { await Promise.resolve(); });
    const rec = el.querySelector('[data-testid="industry-recommendation"]')!;
    expect(rec.textContent).toContain('Only the fleet’s owner sees tool suggestions.');
    expect(rec.textContent).not.toContain('Couldn’t read');
    act(() => root.unmount());
  });

  it('lists only the packs the engine offers: none without a reply, none it doesn’t name', async () => {
    const listed = (el: HTMLElement) => [...el.querySelectorAll<HTMLOptionElement>('#practice-industry option')].map((o) => o.value);
    for (const caps of [null, { profiles: ['quick', 'deep'] }, offering('example_other_pack')] as const) {
      const { el, root } = await mount({ previewCapabilities: caps, previewTools: [] });
      expect(listed(el), JSON.stringify(caps)).toEqual(['']);
      act(() => root.unmount());
      document.body.innerHTML = '';
    }
    // A reply naming the catalog's pack (and one the catalog doesn't know) lists only the catalog's.
    const { el, root } = await mount({ previewCapabilities: offering('example_other_pack', PACK.id), previewTools: [] });
    expect(listed(el)).toEqual(['', PACK.id]);
    act(() => root.unmount());
  });

  it('picking None again removes the recommendation', async () => {
    const { el, root, pick } = await mount({ previewTools: [] });
    await pick('practice-industry', PACK.id);
    await pick('practice-agent-type', TYPE.id);
    expect(el.querySelector('[data-testid="industry-recommendation"]')).not.toBeNull();
    await pick('practice-industry', '');
    expect(el.querySelector('[data-testid="industry-recommendation"]')).toBeNull();
    expect(el.querySelector('#practice-agent-type')).toBeNull();
    act(() => root.unmount());
  });
});

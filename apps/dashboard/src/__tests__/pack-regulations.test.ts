// @vitest-environment happy-dom
// Regulations in this pack (Compliance checks): one entry per source, the
// rows citing it counted once each, sorted by count then name; a source with
// no `where`, one no row cites, and a key the pack doesn't list; the
// disclosure; and a review row's sources in full on hover or focus.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { packRegulations, sourceDetail, citedBy, NOT_CITED, WHERE_NOT_STATED } = await import('@/lib/pack-regulations');
const { PackRegulations, RelatesTo, REGULATIONS_NOTE, REGULATIONS_NOTE_BY_AGENT } = await import('@/components/audit/PackRegulations');
const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { ReviewBody } = await import('@/components/agent/AgentReview');
const { sampleReview, sampleView, withSourceEdges, SAMPLE_CHECKS, SAMPLE_NOW } = await import('@/app/dev/industry/sample');

const SOURCES = {
  b_law: { name: 'B Law', where: 'Everywhere' },
  a_law: { name: 'A Law: the long title', where: 'New York only' },
  no_where: { name: 'No Where Act' },
  uncited: { name: 'Uncited Rule', where: 'Ohio only' },
};
const row = (id: string, question: string | null, sources: string[]) => ({ id, label: `Row ${id}`, question, refs: sources.map((source) => ({ source, cite: '§1' })) });

describe('packRegulations', () => {
  it('counts each row once per source and sorts by count, then name', () => {
    const list = packRegulations(SOURCES, [
      row('1', 'owner', ['a_law', 'a_law', 'b_law']),
      row('2', 'owner', ['b_law']),
      row('3', null, ['a_law', 'no_where']),
    ]);
    expect(list.map((r) => [r.key, r.checks.length])).toEqual([['a_law', 2], ['b_law', 2], ['no_where', 1], ['uncited', 0]]);
    expect(list[0]).toMatchObject({ name: 'A Law: the long title', where: 'New York only', listed: true });
    expect(list[0].checks.map((c) => c.id)).toEqual(['1', '3']);
    expect(list.find((r) => r.key === 'no_where')!.where).toBeNull();
  });

  it('keeps a key the pack does not list, by its key', () => {
    const list = packRegulations(SOURCES, [row('1', 'owner', ['mystery_key'])]);
    expect(list[0]).toMatchObject({ key: 'mystery_key', name: 'mystery_key', where: null, listed: false });
  });

  it('says where it applies, or that it is not stated; nothing for an unlisted key', () => {
    expect(sourceDetail(SOURCES, 'a_law')).toBe('A Law: the long title · New York only');
    expect(sourceDetail(SOURCES, 'no_where')).toBe(`No Where Act · ${WHERE_NOT_STATED}`);
    expect(sourceDetail(SOURCES, 'mystery_key')).toBeNull();
    expect(sourceDetail(SOURCES, 'toString')).toBeNull();
    expect(citedBy(1)).toBe('Cited by 1 row');
    expect(citedBy(3)).toBe('Cited by 3 rows');
  });

  it('matches the sample pack', () => {
    const v = sampleView();
    const list = packRegulations(v.status.pack.sources, SAMPLE_CHECKS);
    expect(list.map((r) => [r.key, r.checks.length])).toEqual([['naic_bulletin', 14], ['nydfs_500', 6], ['co_sb26_189', 1]]);
  });
});

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
afterEach(async () => { await act(async () => root?.unmount()); root = null; el?.remove(); document.body.innerHTML = ''; });

describe('PackRegulations', () => {
  it('lists each source in full with where it applies, and opens the citing rows', async () => {
    await mount(h(PackRegulations, { sources: SOURCES, checks: [row('1', 'owner', ['a_law', 'mystery_key']), row('2', null, ['a_law']), row('3', 'gone', ['no_where'])], questions: ['owner'] }));
    const items = [...el.querySelectorAll('[data-regulation]')];
    expect(items.map((i) => i.getAttribute('data-regulation'))).toEqual(['a_law', 'mystery_key', 'no_where', 'b_law', 'uncited']);
    // A closed row: its heading is the button, and it says how many are listed and cited.
    const head = el.querySelector('h2 > button')!;
    expect(head.textContent).toBe('›Regulations in this pack5 listed · 3 cited by a row');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect((el.querySelector(`#${head.getAttribute('aria-controls')}`) as HTMLElement).hidden).toBe(true);
    await act(async () => { (head as HTMLElement).click(); });
    expect((el.querySelector(`#${head.getAttribute('aria-controls')}`) as HTMLElement).hidden).toBe(false);
    expect(items[0].querySelector('strong')!.textContent).toBe('A Law: the long title');
    expect(items[0].textContent).toContain('New York only');
    expect(items[1].textContent).toContain(WHERE_NOT_STATED);
    expect(items[2].textContent).toContain(WHERE_NOT_STATED);
    expect(items[3].textContent).toContain(NOT_CITED);
    expect(items[3].querySelector('button')).toBeNull();
    expect(el.textContent).toContain(REGULATIONS_NOTE);

    const btn = items[0].querySelector('button')!;
    expect(btn.textContent).toContain('Cited by 2 rows');
    const list = el.querySelector(`#${CSS.escape(btn.getAttribute('aria-controls')!)}`) as HTMLElement;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);
    await act(async () => { btn.click(); });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(list.hidden).toBe(false);
    // A row under a question with a tile links to it; one with no question is plain text.
    const links = [...list.querySelectorAll('a')];
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Row 1', '#q-owner']]);
    expect(list.textContent).toContain('Row 2');
    // A question with no tile on the page: no link.
    const nw = items[2].querySelector('button')!;
    await act(async () => { nw.click(); });
    expect(items[2].querySelector('a')).toBeNull();
    await act(async () => { btn.click(); });
    expect(list.hidden).toBe(true);
  });

  it('says the rules for each agent’s work are under its name once the table shows them', async () => {
    await mount(h(PackRegulations, { sources: SOURCES, checks: [row('1', 'owner', ['a_law'])], questions: ['owner'], byAgent: true }));
    expect(el.textContent).toContain(REGULATIONS_NOTE_BY_AGENT);
    expect(el.textContent).not.toContain(REGULATIONS_NOTE);
  });

  it('once the reply says where agents operate, no note says a regulation applies to every agent', async () => {
    const where = { whereAsOf: '2026-12-06', whereSummary: { set: 1, notSet: 1, bySource: { a_law: 1 } } };
    for (const byAgent of [true, false]) {
      await mount(h(PackRegulations, { sources: SOURCES, checks: [row('1', 'owner', ['a_law'])], questions: ['owner'], byAgent, ...where }));
      expect(el.textContent).toContain('Applies to 1 of 2 agents');
      expect(el.textContent).not.toContain('applies to every agent');
      expect(el.textContent).not.toContain('isn’t set yet');
      expect(el.textContent!.includes('The rules that relate to each agent’s work are under its name above.')).toBe(byAgent);
      expect(el.querySelector('[data-where-note]')).not.toBeNull();
      // Each variant on its own tree; the last is left for afterEach.
      if (byAgent) { await act(async () => root?.unmount()); el.remove(); }
    }
  });

  it('shows nothing for a pack with no sources and no citations', async () => {
    await mount(h(PackRegulations, { sources: {}, checks: [], questions: [] }));
    expect(el.innerHTML).toBe('');
  });

  it('sits after the agents table and its note, before the tools row, for the owner and a reviewer alike', async () => {
    for (const reviewer of [false, true]) {
      const v = withSourceEdges(sampleView());
      await mount(h(IndustryStatus, { view: reviewer ? { ...v, reviewer: true } : v, now: SAMPLE_NOW, tools: h('div', { 'data-tools': true }) }));
      const regs = el.querySelector('[data-pack-regulations]')!.closest('section')!;
      expect(regs.previousElementSibling!.textContent).toContain('An agent’s name opens its review');
      expect(regs.previousElementSibling!.previousElementSibling!.getAttribute('aria-label')).toBe('By agent');
      expect(regs.nextElementSibling?.hasAttribute('data-tools')).toBe(true);
      expect([...regs.querySelectorAll('[data-regulation]')].map((i) => i.getAttribute('data-regulation')))
        .toEqual(['naic_bulletin', 'nydfs_500', 'co_sb26_189', 'sample_guidance', 'sample_unlisted', 'sample_uncited']);
      await act(async () => root?.unmount()); root = null; el.remove();
    }
  });
});

describe('RelatesTo', () => {
  const anchors = () => [...el.querySelectorAll('[role="button"][aria-label^="Relates to"]')] as HTMLElement[];

  it('keeps the review row’s words, with one tab stop per row naming each listed source', async () => {
    await mount(h('div', { className: 'wr-shell' }, h(ReviewBody, { agentId: 'claims-intake', view: withSourceEdges(sampleReview('claims-intake')) })));
    expect(el.textContent).toContain('Relates to 23 NYCRR Part 500 500.7(a) access privileges · NAIC Model Bulletin §3 3.5');
    const rowsWithRefs = sampleReview('claims-intake').status.checks.filter((c) => c.refs.length > 0 && c.question !== null).length;
    expect(anchors()).toHaveLength(rowsWithRefs);
    for (const a of anchors()) expect(a.tabIndex).toBe(0);
    const models = anchors().find((a) => a.textContent!.includes('sample_unlisted'))!;
    expect(models.textContent).toBe('NAIC Model Bulletin §3 3.1 approval of AI systems · Sample state guidance on automated decisions §2 · sample_unlisted §4');
    expect(models.getAttribute('aria-label')).toBe(`Relates to ${models.textContent}. NAIC Model Bulletin: Use of Artificial Intelligence Systems by Insurers · As adopted by each state. Sample state guidance on automated decisions · ${WHERE_NOT_STATED}`);
    await act(async () => { models.focus(); });
    const tip = document.querySelector('[role="tooltip"]')!;
    // One line per listed source; the unlisted key has none.
    expect([...tip.children].map((c) => c.textContent)).toEqual([
      'NAIC Model Bulletin: Use of Artificial Intelligence Systems by Insurers · As adopted by each state',
      `Sample state guidance on automated decisions · ${WHERE_NOT_STATED}`,
    ]);
    expect(models.getAttribute('aria-describedby')).toBe(tip.id);
  });

  it('is plain text when no cited source is listed', async () => {
    await mount(h('div', null, h(RelatesTo, { sources: SOURCES, refs: [{ source: 'mystery_key', cite: '§4' }] })));
    expect(el.textContent).toBe('Relates to mystery_key §4');
    expect(el.querySelector('[role="button"]')).toBeNull();
  });
});

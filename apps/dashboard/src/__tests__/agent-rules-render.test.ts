// @vitest-environment happy-dom
// Compliance checks › the rules for each agent's work (spec
// compliance-per-agent-regulations §5, §6), rendered: the agents table's line
// and the owner's "no area" note, the review's "Rules for its work" block with
// the owner's set-area link, and the "Recommended for" tags. A reviewer sees
// the same lines, read-only, with no prompt or link. Made-up types and
// sources only (the repo is public).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { AgentReview, ReviewBody } = await import('@/components/agent/AgentReview');
const { RegisterPanelView } = await import('@/components/identity/AgentRegisterPanel');
const { sampleReview, sampleStatusView, sampleView, SAMPLE_AGENT_TYPES, SAMPLE_NOW, withAgentRules, withSampleTypes } = await import('@/app/dev/industry/sample');
const { sampleRegister, SAMPLE_REGISTER_DEPS } = await import('@/app/dev/industry/review-samples');
const { AGENTS_PER_PAGE } = await import('@/lib/agent-paging');

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const lines = () => Object.fromEntries([...el.querySelectorAll<HTMLElement>('[data-agent-rules]')].map((n) => [n.dataset.agentRules!, n.textContent]));
const note = () => el.querySelector('[data-no-area-note]')?.textContent ?? null;
const block = () => el.querySelector<HTMLElement>('[data-agent-rules-block]');
const tags = () => [...el.querySelectorAll<HTMLElement>('[data-recommended]')].map((n) => n.dataset.recommended);

const INTAKE = 'Intake desk · Sample Fair Handling Act (#S101)';
const PRICING = 'Pricing desk · Sample Trade Practices Act (#S202) · Sample Rate Law (#S303), Sample lines only';
const FRAUD = 'Fraud, waste and abuse · No rules for this area in this pack yet';

describe('Compliance page, agents table (a)', () => {
  // The six sample agents in the engine's order get, in turn: catastrophe, reinsurance (Intake), reserves (Pricing), none, fraud, catastrophe.
  it('states 1–4 and 6: one ref, two refs with a note, an area with no type, no area (with the owner’s count)', async () => {
    await mount(h(IndustryStatus, { view: withAgentRules(sampleView(), 'on'), now: SAMPLE_NOW }));
    expect(lines()).toEqual({ 'agent-7f3': INTAKE, 'claims-intake': INTAKE, 'policy-service': PRICING, renewals: FRAUD, 'underwriting-notes': INTAKE });
    // No area: no line at all.
    expect(el.querySelector('[data-agent-rules="quote-assist"]')).toBeNull();
    expect(note()).toBe('1 agent has no area. Set it in each agent’s register to see which rules relate to its work.');
    // The line sits under the id in the Agent cell.
    const cell = el.querySelector('[data-agent-rules="claims-intake"]')!.parentElement!;
    expect(cell.textContent).toContain('claims-intake');
  });

  it('state 4: no agent has an area — the owner is told how many', async () => {
    await mount(h(IndustryStatus, { view: withAgentRules(sampleView(), 'none'), now: SAMPLE_NOW }));
    expect(lines()).toEqual({});
    expect(note()).toBe('6 agents have no area. Set it in each agent’s register to see which rules relate to its work.');
  });

  it('state 5: a reviewer sees the same lines, and no count or prompt', async () => {
    const v = withAgentRules(sampleView(), 'on');
    await mount(h(IndustryStatus, { view: { ...v, reviewer: true }, reviewFleet: 'f1', now: SAMPLE_NOW }));
    expect(lines()['claims-intake']).toBe(INTAKE);
    expect(note()).toBeNull();
    expect(el.textContent).not.toContain('Set it in');
  });

  it('state 6: many agents, with the filter and the pager — the count is the whole fleet’s, the lines are the page’s', async () => {
    const n = AGENTS_PER_PAGE + 5;
    const v = withAgentRules(sampleStatusView(n), 'on');
    await mount(h(IndustryStatus, { view: v, now: SAMPLE_NOW }));
    const without = n - Object.keys(v.areas!).length;
    expect(note()).toMatch(new RegExp(`^${without} agents have no area`));
    expect(Object.keys(lines()).length).toBeLessThanOrEqual(AGENTS_PER_PAGE);
    expect(Object.keys(lines()).length).toBeGreaterThan(0);
    // Filter by a status word: the lines follow the rows shown.
    const word = el.querySelector<HTMLButtonElement>('[data-count-line] button')!;
    await act(async () => { word.click(); });
    for (const id of Object.keys(lines())) expect(v.areas![id]).toBeDefined();
  });

  it('states 7 and 8: an older engine, or a failed areas read — no lines, no count, no error', async () => {
    for (const mode of ['old', 'failed']) {
      await mount(h(IndustryStatus, { view: withAgentRules(sampleView(), mode), now: SAMPLE_NOW }));
      expect(lines()).toEqual({});
      expect(note()).toBeNull();
      expect(el.querySelector('[role="alert"]')).toBeNull();
      act(() => root?.unmount()); el.remove();
    }
  });

  it('a malformed list the reader turned into [] shows nothing new', async () => {
    const v = withAgentRules(sampleView(), 'on');
    await mount(h(IndustryStatus, { view: { ...v, status: { ...v.status, pack: { ...v.status.pack, agentTypes: [] } } }, now: SAMPLE_NOW }));
    expect(lines()).toEqual({});
    expect(note()).toBeNull();
  });
});

describe('Agent review (b, c)', () => {
  const typed = withSampleTypes(sampleReview('claims-intake'));
  const body = (area: import('@/lib/agent-register').Area | null | undefined, reviewer = false) =>
    h(ReviewBody, { agentId: 'claims-intake', view: reviewer ? { ...typed, reviewer: true } : typed, area });

  it('state 1: one ref — the intro, the rule in full, and a tag on each recommended row', async () => {
    await mount(body('catastrophe'));
    const b = block()!;
    expect(b.dataset.agentRulesBlock).toBe('intake');
    expect(b.textContent).toContain('Rules for its work');
    expect(b.textContent).toContain('From its area in the register: Catastrophe triage. Decisions to watch: a sample hold on a file.');
    expect([...b.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Sample Fair Handling Act (#S101): Sample handling practices. Where a sample state has adopted it.']);
    // In the "This review" panel, after the Contact line.
    expect(b.closest('section')?.getAttribute('aria-label')).toBe('This review');
    expect(b.previousElementSibling?.textContent).toMatch(/^Contact:/);
    expect(tags()).toEqual(SAMPLE_AGENT_TYPES[0].recommendedChecks.filter((id) => typed.status.checks.some((c) => c.id === id)));
    expect(el.querySelector('[data-recommended="ins.own_key"]')!.textContent).toBe('Recommended for Intake desk');
  });

  it('state 2: two refs, with the note', async () => {
    await mount(body('reserves'));
    expect([...block()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Sample Trade Practices Act (#S202): Sample trade practices. Where a sample state has adopted it.',
      'Sample Rate Law (#S303): Sample rate standards. Sample lines only. Sample states only.',
    ]);
    expect(tags()).toContain('ins.stops');
  });

  it('state 3: an area with no type — one line, no tags', async () => {
    await mount(body('fraud'));
    expect(block()!.dataset.agentRulesBlock).toBe('no-type');
    expect(block()!.textContent).toContain('Its area (Fraud, waste and abuse) has no rules in this pack yet.');
    expect(tags()).toEqual([]);
  });

  it('state 4: no area, the owner — a link to the register on the page', async () => {
    await mount(body(null));
    const link = block()!.querySelector<HTMLAnchorElement>('[data-set-area]')!;
    expect(link.getAttribute('href')).toBe('#register');
    expect(block()!.textContent).toContain('Set its area in the register to see which rules relate to its work.');
    expect(tags()).toEqual([]);
  });

  it('state 5: a reviewer — the same lines read-only; no area means nothing, never a prompt or link', async () => {
    await mount(body('catastrophe', true));
    expect(block()!.dataset.agentRulesBlock).toBe('intake');
    expect(block()!.querySelector('a')).toBeNull();
    expect(tags().length).toBeGreaterThan(0);
    act(() => root?.unmount()); el.remove();
    await mount(body(null, true));
    expect(block()).toBeNull();
    expect(el.querySelector('[data-set-area]')).toBeNull();
  });

  it('state 7 and a hidden register: nothing', async () => {
    await mount(h(ReviewBody, { agentId: 'claims-intake', view: sampleReview('claims-intake'), area: 'catastrophe' }));
    expect(block()).toBeNull();
    expect(tags()).toEqual([]);
    act(() => root?.unmount()); el.remove();
    await mount(body(undefined));
    expect(block()).toBeNull();
  });

  it('every register panel variant has id="register", so the link lands on it', async () => {
    for (const view of [
      { ok: false as const, kind: 'error' as const, error: 'x' },
      sampleRegister('full', 'claims-intake')!,
      sampleRegister('reviewer', 'claims-intake')!,
    ]) {
      await mount(h(RegisterPanelView, { view, agentId: 'claims-intake', fleetId: 'f1' }));
      expect(el.querySelector('#register')).not.toBeNull();
      act(() => root?.unmount()); el.remove();
    }
  });

  it('state 9: the owner sets the area in the register and the rules and tags show without a reload', async () => {
    await mount(h(AgentReview, {
      fleetId: 'f1', agentId: 'claims-intake', packId: 'insurance', preview: typed,
      previewRegister: sampleRegister('empty', 'claims-intake'), previewRegisterDeps: SAMPLE_REGISTER_DEPS,
    }));
    expect(block()!.dataset.agentRulesBlock).toBe('no-area');
    const select = el.querySelector<HTMLSelectElement>('select[aria-label="Operational area"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'reinsurance');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const save = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Save')!;
    await act(async () => { save.click(); });
    await flush();
    expect(block()!.dataset.agentRulesBlock).toBe('intake');
    expect(block()!.textContent).toContain('From its area in the register: Reinsurance.');
    expect(tags().length).toBeGreaterThan(0);
  });
});

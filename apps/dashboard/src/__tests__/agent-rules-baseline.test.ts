// @vitest-environment happy-dom
// Compliance checks › the rules for each agent's work (spec
// compliance-per-agent-regulations, §6): additive. With no area anywhere, a
// reply without agent types, a failed areas read, or a reviewer looking at an
// agent with no area, the page and the review render exactly as they did
// before the feature. The snapshots in __snapshots__/agent-rules-baseline/
// were written from origin/main's components (before this change), so these
// compare against what shipped, not against the new code itself. Since then the
// page's name cells wrap long agent ids (white-space: normal, PR #575), a layout
// change made outside this feature, and the page snapshots carry it.
// The same goes for the Agent and Status column minimums, which read a phone
// override (--ic-agent-min, --ic-status-min) since PR #610.
// Every source, type and area mapping here is made up (the repo is public).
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
const { ReviewBody } = await import('@/components/agent/AgentReview');
const { sampleReview, sampleView, SAMPLE_NOW } = await import('@/app/dev/industry/sample');
type OkView = Extract<import('@/lib/pack-actions').PackStatusView, { ok: true }>;

// Made-up types and sources, written inline so this file runs unchanged on origin/main.
const TYPES = [
  { id: 'desk_a', label: 'Desk A', decision: 'a sample decision', refs: [{ source: 'made_up_101', cite: 'Sample cite' }], areas: ['catastrophe'], recommendedChecks: ['ins.own_key'] },
];
const SOURCES = { made_up_101: { name: 'Made-up Handling Act (#101)', where: 'Nowhere real' } };
function withTypes(v: OkView): OkView {
  const pack = { ...v.status.pack, sources: { ...v.status.pack.sources, ...SOURCES }, agentTypes: TYPES };
  return { ...v, status: { ...v.status, pack } } as OkView;
}
const areas = { 'claims-intake': 'catastrophe', renewals: 'fraud' };

let root: Root | null = null;
let el: HTMLElement;
async function render(node: React.ReactElement): Promise<string> {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
  // React's generated ids depend on how many hooks ran before, not on what shows: compare without them.
  return el.innerHTML.replace(/_r_[0-9a-z]+_/g, '_r_id_');
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

// The typed pack adds a made-up source, which the regulations list shows: those pages have their own snapshot.
const snap = (name: string) => `./__snapshots__/agent-rules-baseline/${name}.html`;

describe('looks exactly as before the feature', () => {
  it('Compliance page: no areas, no agent types (owner)', async () => {
    await expect(await render(h(IndustryStatus, { view: sampleView(), now: SAMPLE_NOW }))).toMatchFileSnapshot(snap('page-owner-plain'));
  });
  it('Compliance page: areas read, but an older engine sends no agent types (owner and reviewer)', async () => {
    const v = { ...sampleView(), areas } as OkView;
    await expect(await render(h(IndustryStatus, { view: v, now: SAMPLE_NOW }))).toMatchFileSnapshot(snap('page-owner-plain'));
    await expect(await render(h(IndustryStatus, { view: { ...v, reviewer: true }, reviewFleet: 'f1', now: SAMPLE_NOW }))).toMatchFileSnapshot(snap('page-reviewer-plain'));
  });
  it('Compliance page: the areas read failed (owner)', async () => {
    const v = { ...withTypes(sampleView()), areas: {}, areasUnread: true } as OkView;
    await expect(await render(h(IndustryStatus, { view: v, now: SAMPLE_NOW }))).toMatchFileSnapshot(snap('page-owner-typed'));
  });
  it('Compliance page: a reviewer, no agent has an area', async () => {
    const v = { ...withTypes(sampleView()), areas: {}, reviewer: true } as OkView;
    await expect(await render(h(IndustryStatus, { view: v, reviewFleet: 'f1', now: SAMPLE_NOW }))).toMatchFileSnapshot(snap('page-reviewer-typed'));
  });
  it('Review: an older engine, with an area set', async () => {
    await expect(await render(h(ReviewBody, { agentId: 'claims-intake', view: sampleReview('claims-intake'), area: 'catastrophe' } as never))).toMatchFileSnapshot(snap('review-owner-plain'));
  });
  it('Review: agent types, but the register is hidden, failed or plan-gated', async () => {
    await expect(await render(h(ReviewBody, { agentId: 'claims-intake', view: withTypes(sampleReview('claims-intake')) } as never))).toMatchFileSnapshot(snap('review-owner-plain'));
  });
  it('Review: a reviewer, the agent has no area', async () => {
    const v = { ...withTypes(sampleReview('claims-intake')), reviewer: true };
    await expect(await render(h(ReviewBody, { agentId: 'claims-intake', view: v, area: null } as never))).toMatchFileSnapshot(snap('review-reviewer-plain'));
  });
});

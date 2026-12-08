// @vitest-environment happy-dom
// Performance's polish pass: spend per call on the Spend tile, Agent health said in one line under the
// tiles and as one card, and a health-check recommendation in three parts with More for the rest.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecommendationDetail } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement('a', { href, ...rest }, children as never) };
});

const { perCallShort, perCallTrend } = await import('@/lib/performance-overview');
const { AgentHealthCard, AgentHealthHeader, HEALTH_AS_OF, HealthByAgent, HealthLoading, healthTop } = await import('@/components/performance/AgentHealth');
const { HealthLine } = await import('@/app/(citadel)/performance/_components/IndexView');
const { RecommendationsCard } = await import('@/app/(citadel)/performance/_components/Recommendations');
const { howtoParagraphs } = await import('@/lib/diagnosis/copy');

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const DAYS = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'];
const flags = (runs: unknown[] | null, o: object = {}) => ({ runs, truncated: false, failed: false, loading: false, days: DAYS, ...o }) as never;
const run = (agentId: string) => ({ agentId, startedAt: '2026-10-26T12:00:00', flags: [{ signal: 'repeating_call' }] });
const fleet = (findings: unknown[]) => ({
  checkedAt: '2026-10-27T10:00:00Z', source: 'background', truncated: false, readyAgents: 1, busiest: null, minCalls: 50, waiting: [], skipped: [],
  reports: [{ schema: 'diagnosis.v1', agentId: 'sample-agent', window: { from: '', to: '', days: 7, calls: 80, watches: 12 }, findings, clear: [{ detector: 'review_tool_loops', note: null }], notMeasured: [{ detector: 'review_spend_outliers', code: 'short_history', reason: 'x' }] }],
}) as never;
const finding = { recommendationId: 'pr_1', findingId: 'pf', findingVersion: 1, detector: 'review_tool_errors', detectorVersion: 1, status: 'open', measures: {}, evidenceCallIds: [] };

describe('Spend per call, short, for the Spend tile', () => {
  it('is the same change Spend by model gives, without the range (the trend beside it names it)', () => {
    const now = { calls: 100, cost: 1_000_000 };
    const before = { totalCalls: 50, totalCost: 1_000_000 };
    expect(perCallShort(now, before)).toBe('per call ↓ 50%');
    // The long form on Spend by model says the same figure.
    expect(perCallTrend(now, before, 'prior 7 days')).toContain('50%');
    expect(perCallShort({ calls: 50, cost: 1_000_000 }, before)).toBe('per call unchanged');
  });

  it('says nothing without a prior range to compare, or with no calls or spend on either side', () => {
    expect(perCallShort({ calls: 10, cost: 1 }, undefined)).toBeNull();
    expect(perCallShort({ calls: 0, cost: 0 }, { totalCalls: 5, totalCost: 5 })).toBeNull();
    expect(perCallShort({ calls: 10, cost: 1 }, { totalCalls: 0, totalCost: 0 })).toBeNull();
    expect(perCallShort({ calls: 10, cost: 1 }, { totalCalls: 5, totalCost: 0 })).toBeNull();
  });
});

describe('Agent health, in one line under the tiles', () => {
  const line = (settled: boolean, top: ReturnType<typeof healthTop>) => renderToStaticMarkup(h(HealthLine, { settled, top }));

  it('says the card’s headline and flagged-runs line in the card’s words, and links down to it', () => {
    const top = healthTop({ flagged: flags([run('sample-agent'), run('sample-agent')]), diagnosis: fleet([finding]), state: 'ready', line: null });
    const html = line(true, top);
    expect(text(html)).toBe('Agent health: 1 problem in 2 checks · 2 runs flagged in the last 7 days Go to Agent health');
    expect(html).toContain('href="#agent-health-heading"');
    // Amber for what needs a look, as in the card.
    expect(html.match(/var\(--warn-tx\)/g)).toHaveLength(2);
  });

  it('a quiet fleet is said plainly, with no colour', () => {
    const html = line(true, healthTop({ flagged: flags([]), diagnosis: fleet([]), state: 'ready', line: null }));
    expect(text(html)).toBe('Agent health: No issues in 1 check · Nothing unusual in the last 7 days Go to Agent health');
    expect(html).not.toContain('--warn-tx');
  });

  it('tells a failed read, a failed flags read and reads still out apart: never as nothing found', () => {
    const failed = text(line(true, healthTop({ flagged: flags(null, { failed: true }), diagnosis: null, state: 'failed', line: null })));
    expect(failed).toContain('Couldn’t load flagged runs. Reload to try again.');
    expect(failed).not.toContain('No issues');
    expect(text(line(false, healthTop({ flagged: flags(null, { loading: true }), diagnosis: null, state: 'unavailable', line: null })))).toBe('Agent health: loading… Go to Agent health');
  });

  it('with the check off, the flagged-runs line is the only one; with neither source there is no line', () => {
    expect(text(line(true, healthTop({ flagged: flags([run('sample-agent')]), diagnosis: null, state: 'unavailable', line: null })))).toBe('Agent health: 1 run flagged in the last 7 days Go to Agent health');
    expect(line(true, healthTop({ flagged: flags(null), diagnosis: null, state: 'unavailable', line: null }))).toBe('');
  });
});

describe('Agent health, one card', () => {
  const card = (body: React.ReactNode, line: object | null = { text: 'Checked 5 min ago · 1 agent', busy: false, error: false, action: { label: 'Check now' } }) =>
    renderToStaticMarkup(h(AgentHealthCard, { header: h(AgentHealthHeader, { line: line as never, onCheck: () => {}, onReport: async () => null }), children: body }));

  it('the header holds the title with its ⓘ, the check’s line, its action and the report; the headline and flagged-runs line follow in the same card', () => {
    const html = card(h(HealthByAgent, { flagged: flags([run('sample-agent')]), diagnosis: fleet([finding]), state: 'ready', line: null, onOpenRec: () => {}, onSelectAgent: () => {} }));
    const el = document.createElement('div');
    el.innerHTML = html;
    expect(el.querySelectorAll('.wr-pcard')).toHaveLength(1);
    const cardEl = el.querySelector('.wr-pcard.wr-hba')!;
    expect(cardEl.querySelector('h2#agent-health-heading')!.textContent).toContain('Agent health');
    expect(cardEl.querySelector('[aria-live=polite]')!.textContent).toBe('Checked 5 min ago · 1 agentCheck now');
    expect([...cardEl.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['Check now', 'Download report']));
    expect(cardEl.querySelector('.wr-hba__top--warn strong')!.textContent).toBe('1 problem in 2 checks');
    expect(text(html)).toContain('1 run flagged in the last 7 days');
    // The old sub-line is in the title's ⓘ; the old second line is gone (Health checks' row says "N need more data").
    expect(html).toContain(HEALTH_AS_OF);
    expect(text(html)).not.toContain('more check');
    expect(text(html)).not.toMatch(/Agent health\s+As of the last check/);
  });

  it('while the reads are out the same card says so under its header', () => {
    const html = card(h(HealthLoading));
    expect(text(html)).toContain('Loading agent health…');
    expect(html).toContain('id="agent-health-heading"');
  });
});

describe('A health-check recommendation, in three parts', () => {
  const m = { toolName: 'fetch_page', toolErrors: 9, totalErrors: 9, totalResults: 30, errorRatePct: 30 };
  const rec = (p: Partial<RecommendationDetail> = {}): RecommendationDetail => ({
    id: 'pr_1', detector: 'review_tool_errors', agentId: 'sample-agent', source: 'production', cohort: 'c', action: 'review_tool_errors', status: 'open',
    verificationStatus: 'not_started', currentFindingId: 'pf_1', feedbackCount: 0, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z',
    measures: m, evidenceCount: 3, suggestedAction: { kind: 'howto', howtoId: 'tool_errors' }, limitations: 'x', ...p,
  } as RecommendationDetail);
  const mounted: { root: ReturnType<typeof createRoot>; el: HTMLElement }[] = [];
  afterEach(() => { for (const { root, el } of mounted.splice(0)) { act(() => root.unmount()); el.remove(); } });
  const mount = (r: RecommendationDetail) => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    mounted.push({ root, el });
    act(() => root.render(h(RecommendationsCard, {
      recs: [r], total: 1, status: 'open', onStatus: () => {}, showStatuses: false, onShowStatuses: () => {}, agentFilter: '', onAgentFilter: () => {},
      showAgentFilter: false, filtered: false, hasCalls: true, loading: false, error: null, notice: null, hasMore: false, onMore: () => {}, expanded: false, onExpand: () => {},
      onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: () => {}, onDiagnosisFeedback: async () => true, feedbackLoading: null, feedbackError: null,
    })));
    return el;
  };
  const more = (el: HTMLElement) => [...el.querySelectorAll('button')].find((b) => b.textContent === 'More' || b.textContent === 'Less')!;

  it('the finding whole, then the first line of the fix whole, with every button still on the row', () => {
    const el = mount(rec());
    const row = el.querySelector('article#rec-pr_1')!;
    expect(row.querySelector('.wr-rec__text')!.textContent).toContain('fetch_page failed 9 times this week. 30% of all the agent’s tool calls returned an error (9 of 30).');
    const first = howtoParagraphs('tool_errors', m)[0];
    expect(row.querySelector('.wr-rec__next')!.textContent).toBe(`${first} More`);
    expect([...row.querySelectorAll('.wr-rec__acts button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['How to fix', 'See why', 'Options']));
  });

  it('More opens the rest of the row in place, and closes it again', () => {
    const el = mount(rec());
    const button = more(el);
    const rest = el.querySelector(`#${button.getAttribute('aria-controls')}`)!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(rest.hasAttribute('hidden')).toBe(true);
    expect(rest.textContent).toBe('Only counts errors your agent reports back.');
    act(() => button.click());
    expect(more(el).textContent).toBe('Less');
    expect(more(el).getAttribute('aria-expanded')).toBe('true');
    expect(rest.hasAttribute('hidden')).toBe(false);
    act(() => more(el).click());
    expect(rest.hasAttribute('hidden')).toBe(true);
  });

  it('the fix-check line stays on the row, never behind More; what it said when marked fixed is behind it', () => {
    const el = mount(rec({ verificationStatus: 'still_happening', fixCheck: { state: 'still_happening', markedAt: '2026-11-01T12:00:00.000Z', resultAfter: '2026-11-08T12:00:00.000Z', before: { ...m, toolErrors: 28 } } }));
    expect(el.querySelector('.wr-rec__text')!.textContent).toContain('but it is still happening.');
    const rest = el.querySelector(`#${more(el).getAttribute('aria-controls')}`)!;
    expect(rest.textContent).toContain('When it was marked fixed');
  });

  it('a row with nothing more to say has no More', () => {
    const el = mount(rec({ detector: 'review_handover_churn', measures: { watches: 3, avgCalls: 1.5 }, suggestedAction: { kind: 'howto', howtoId: 'handover_churn' }, limitations: null } as never));
    expect(more(el)).toBeUndefined();
  });
});

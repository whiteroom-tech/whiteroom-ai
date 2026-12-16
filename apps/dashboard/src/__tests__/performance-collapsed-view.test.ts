// Performance and Cost, the collapsed view: a short tile row, then one card per section (Cost,
// Agent health, Rules) made of closed one-line rows. Each closed row says its value; the detail
// opens inside it. Nothing is lost: every item of the page's inventory is still there, on show or
// inside a row (rendered open here with `startOpen`, which the page never sets).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
const diag = vi.hoisted(() => ({ data: null as unknown, state: 'unavailable' as string }));
vi.mock('@/lib/diagnosis/useDiagnosis', () => ({ useDiagnosis: () => ({ data: diag.data, state: diag.state, run: 'idle', justRan: false, refresh: async () => {}, checkNow: async () => false }) }));
const DAYS = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'];
vi.mock('@/components/performance/UnusualBehaviour', async (orig) => ({
  ...(await orig<typeof import('@/components/performance/UnusualBehaviour')>()),
  useFlaggedRuns: () => ({ runs: [{ agentId: 'lead-agent', startedAt: '2026-10-26T12:00:00', flags: [{ signal: 'repeating_call' }] }], truncated: false, failed: false, loading: false, days: DAYS }),
}));

const { IndexView } = await import('@/app/(citadel)/performance/_components/IndexView');
const { RecommendationsCard, recsQuiet } = await import('@/app/(citadel)/performance/_components/Recommendations');
const { RulesSummary, byRuleNote, enforceActed, routingNote } = await import('@/app/(citadel)/performance/_components/RulesSummary');
const { savingsNote } = await import('@/components/performance/SavingsPanels');

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const DATA = {
  fleetId: 'f1',
  period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
  summary: { totalCalls: 99, totalCost: 912_000, avgLatencyMs: 1900, errorRate: 0.02, blockedCount: 2, unnamedCalls: 12, models: [{ model: 'claude-haiku-4-5', calls: 99, costMicros: 912_000, inputTokens: 1, outputTokens: 1 }] },
  recommendations: [],
  priceInfo: { version: '1', ageDays: 16, stale: true, expired: false },
};
/** 48 hourly rows (the range's 24 and the 24 before), the range's carrying `input` tokens in all. */
const rangeHours = (input: number, start = Date.UTC(2026, 9, 25)) => ({ hourly: Array.from({ length: 48 }, (_, i) => {
  const each = i >= 24 ? input / 24 : 0;
  return { hour: new Date(start + i * 3_600_000).toISOString(), calls: 1, costMicros: 0, errorCount: 0, inputTokens: each / 2, outputTokens: 5, cacheReadTokens: each / 4, cacheWriteTokens: each / 4 };
}) });
const acts = (blocked: number, wouldAct: number) => ({ blocked, wouldAct, paused: 0, stopped: 0, toldYou: 0 });
const rule = (id: string, ruleType: string, mode: string, params: object) => ({ id, fleetId: 'f1', ruleType, mode, response: 'block', params, appliesTo: 'all', version: 1, changedBy: 't', changedAt: '2026-10-20T00:00:00Z' });
const RULES = [
  rule('gr_allow', 'model_allowlist', 'watch', { allowedModels: ['claude-haiku-4-5'] }),
  rule('gr_cap', 'spend_cap', 'enforce', { dailyCap: 190, scope: 'day', unit: 'dollars' }),
  rule('gr_kw', 'keyword', 'watch', { keywords: ['password'], where: 'incoming' }),
  rule('gr_route', 'model_route', 'watch', { ladder: ['claude-opus-5-5', 'claude-sonnet-5-5'] }),
];
const ROUTE = { calls: 41, unpricedCalls: 2, baselineMicros: 12_400_000, costMicros: 6_200_000, routed: { calls: 12, unpricedCalls: 0, baselineMicros: 8_000_000, costMicros: 3_000_000, failedCalls: 3, refusedCalls: 2 } };
const WEEK = [{ day: '2026-10-26', used: 0, saved: 3_000_000 }, { day: '2026-10-27', used: 0, saved: 0 }];
const WEEK_HOURLY = { hourly: [{ hour: new Date(2026, 9, 26, 12).toISOString(), calls: 1, costMicros: 0, errorCount: 0, inputTokens: 1_000_000, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }] };

const props = (o: object = {}) => ({
  data: DATA, hourlyData: rangeHours(1_740_000), weekHourly: WEEK_HOURLY, auditFailed: false,
  govSavings: { tokensSaved: 3_180_000, costSaved: 2.34, partial: false },
  govCounts: { blocks: 2, wouldBlocks: 57, paused: 1, byAgent: {}, byRule: {} },
  byRuleId: { gr_allow: acts(0, 40), gr_cap: acts(2, 10), gr_kw: acts(0, 7) },
  rules: RULES, routeWatch: ROUTE,
  savingsDays: WEEK, agentIds: ['lead-agent', 'writer'], rangeLabel: 'last 24 h', fleetId: 'f1', authKey: 'k',
  onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: async () => 'done', feedbackLoading: null, feedbackError: null,
  ...o,
});
const view = (o: object = {}) => renderToStaticMarkup(h(IndexView, props(o) as never));
const strip = (html: string) => html.slice(html.indexOf('wr-perf-stripbox'), html.indexOf('id="perf-cost"'));
const section = (html: string, from: string, to?: string) => html.slice(html.indexOf(from), to ? html.indexOf(to) : undefined);
/** The text of a closed row: its label and its note, from the button that opens it. */
const row = (html: string, label: string) => {
  const at = html.indexOf(`<span>${label}</span>`);
  if (at < 0) return null;
  const button = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at));
  return { expanded: /aria-expanded="true"/.test(button), text: text(`${button}</button>`) };
};

describe('the tiles', () => {
  it('Failed calls has a tile only when there were failed calls; at 0 the Model calls tile says so', () => {
    const none = strip(view({ data: { ...DATA, summary: { ...DATA.summary, errorRate: 0 } } }));
    expect(none).toContain('wr-perf-strip--4');
    expect(none).not.toContain('>Failed calls<');
    expect(text(none)).toMatch(/Model calls .*99 last 24 h · 0 failed/);
    const some = strip(view());
    expect(some).toContain('wr-perf-strip--5');
    // The tile keeps its value and its caption; Model calls says nothing extra.
    expect(text(some)).toMatch(/Failed calls .*2 of 99 calls · 2\.0%/);
    expect(text(some)).not.toContain('0 failed');
    // A small rate that rounds to 0 calls is still a failure: the tile shows, as before, with its percent.
    const rounded = strip(view({ data: { ...DATA, summary: { ...DATA.summary, totalCalls: 100, errorRate: 0.004 } } }));
    expect(rounded).toContain('wr-perf-strip--5');
    expect(text(rounded)).toMatch(/Failed calls .*0 of 100 calls · 0\.4%/);
    expect(text(rounded)).not.toContain('0 failed');
    // The other four, in order, either way.
    for (const html of [none, some]) {
      const at = ['Spend', 'Saved by WhiteRoom', 'Model calls', 'Typical response'].map((l) => html.indexOf(`>${l}<`));
      expect(at.every((i) => i >= 0)).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    }
  });

  it('has no Agent health line under the tiles: the card is close below', () => {
    const html = view();
    expect(html).not.toContain('Go to Agent health');
    expect(html).not.toContain('wr-perf-healthline');
    expect(strip(html)).not.toContain('Agent health');
  });

  it('says the range once, above the tiles, and the Cost card has no sub-line', () => {
    const html = view();
    expect(html.match(/last 24 h/g)!.length).toBeGreaterThan(0);
    const cost = section(html, 'id="perf-cost"', 'id="agent-health-heading"');
    expect(cost).not.toContain('What your agents spent, and what WhiteRoom saved.');
    expect(cost).not.toContain('wr-section-head__meta');
    expect(section(html, 'id="perf-rules"')).not.toContain('wr-section-head__meta');
  });
});

describe('Cost: one card of closed rows', () => {
  it('Savings, Spend by model and Cost prediction, in that order, each closed, each saying its value', () => {
    const html = view();
    const cost = section(html, 'id="perf-cost"', 'id="agent-health-heading"');
    const at = ['Savings', 'Spend by model', 'Cost prediction'].map((l) => cost.indexOf(`<span>${l}</span>`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(cost).not.toContain('aria-expanded="true"');
    // Saved in total ($2.34 + routing's $5.00 estimate) and the tile's 65%.
    expect(row(cost, 'Savings')).toEqual({ expanded: false, text: '› Savings $7.34 in total · 65% less input sent' });
    expect(row(cost, 'Spend by model')!.text).toContain('1 model');
    // The closed row draws nothing of its body.
    expect(cost).not.toContain('Input sent to your models');
    expect(cost).not.toContain('Saved in total');
    // The unnamed-calls warning stays on show.
    expect(text(cost)).toContain('12 calls in the last 24 h came from agents without a name');
  });

  it('Savings, closed, is still a heading (heading navigation finds it); opened, the bars keep their name', () => {
    const cost = section(view(), 'id="perf-cost"', 'id="agent-health-heading"');
    expect(cost).toMatch(/<h3 class="wr-disc__h"><button[^>]*>.*?<span>Savings<\/span>/);
    const open = section(view({ startOpen: true }), 'id="perf-cost"', 'id="agent-health-heading"');
    expect(open).toContain('aria-label="Input sent to your models"');
    expect(open).toMatch(/role="img" aria-label="Last 24 h: without WhiteRoom about/);
  });

  it('the Savings line: the tile’s figure without a routing figure, "+" when partial, unknown when unread', () => {
    const note = (o: object) => text(renderToStaticMarkup(h('p', null, savingsNote({ unavailable: false, whiteRoomMicros: 2_340_000, partial: false, route: null, lessInput: '65%', ...o }))));
    expect(note({})).toBe('$2.34 saved by WhiteRoom · 65% less input sent');
    expect(note({ partial: true })).toBe('$2.34+ saved by WhiteRoom · 65% less input sent');
    expect(note({ route: { micros: 1_000_000, measured: false, partial: true, partOfFleet: false } })).toBe('$3.34+ in total · 65% less input sent');
    expect(note({ route: { micros: -3_000_000, measured: true, partial: false, partOfFleet: false } })).toBe('−$0.660 in total · 65% less input sent');
    expect(note({ lessInput: '—' })).toBe('$2.34 saved by WhiteRoom');
    expect(note({ unavailable: true })).toBe('— · couldn’t load, retrying on the next refresh');
    // On the page: the audit read failed.
    expect(row(view({ auditFailed: true }), 'Savings')!.text).toBe('› Savings — · couldn’t load, retrying on the next refresh');
  });
});

describe('Rules: one card, By rule and Model routing as closed rows', () => {
  it('keeps the line and the ways to Audit and Controls in its header; By rule open (an Enforce rule acted), Model routing closed, each saying its value', () => {
    const rules = section(view(), 'id="perf-rules"');
    const t = text(rules);
    expect(t).toMatch(/>Rules See in Audit → · Manage in Controls → 2 blocked · 57 would have acted · 1 paused/);
    expect(rules).toContain('href="/runs?show=rules"');
    expect(rules).toContain('href="/controls"');
    expect(row(rules, 'By rule')).toEqual({ expanded: true, text: '› By rule Model allowlist 40 · Spend cap 12 · 1 more · Blocked, paused or stopped 3' });
    expect(row(rules, 'Model routing')).toEqual({ expanded: false, text: '› Model routing Watch now · $5.00 saved (estimate)' });
    // Watch only ("would have acted" is a normal day): By rule stays closed, no bars drawn.
    const watch = section(view({ govCounts: { blocks: 0, wouldBlocks: 57, paused: 0, byAgent: {}, byRule: {} }, byRuleId: { gr_allow: acts(0, 40), gr_cap: acts(0, 10), gr_kw: acts(0, 7) } }), 'id="perf-rules"');
    expect(row(watch, 'By rule')!.expanded).toBe(false);
    expect(watch).not.toContain('role="meter"');
  });

  it('By rule opens only when a rule acted in Enforce: blocked, paused, stopped or alerted', () => {
    expect(enforceActed([{ blocked: 0 }], 0, 0)).toBe(false);
    expect(enforceActed([{ blocked: 2 }], 0, 0)).toBe(true);
    expect(enforceActed([], 1, 0)).toBe(true);
    expect(enforceActed([], 0, 3)).toBe(true);
  });

  it('the notes: two rules and how many more; routing’s mode now and what it saved, or its calls', () => {
    const r = (label: string, n: number) => ({ label, blocked: 0, wouldBlock: n, mode: null, ruleId: null });
    expect(byRuleNote([r('A', 3)], 0, 0)).toBe('A 3');
    expect(byRuleNote([r('A', 3), r('B', 2)], 0, 0)).toBe('A 3 · B 2');
    expect(byRuleNote([r('A', 3000), r('B', 2), r('C', 1), r('D', 1)], 0, 0)).toBe('A 3,000 · B 2 · 2 more');
    expect(byRuleNote([], 4, 1)).toBe('Blocked, paused or stopped 4 · Alerts sent 1');
    expect(byRuleNote([r('A', 3), r('B', 2), r('C', 1)], 4, 1)).toBe('A 3 · B 2 · 1 more · Blocked, paused or stopped 4 · Alerts sent 1');
    const could = { calls: 41, unpricedCalls: 0, baselineMicros: 0, costMicros: 0 };
    expect(routingNote([], null, could, null)).toBe('Off now · 41 calls could use a cheaper model');
    expect(routingNote(null, { micros: -500_000, measured: true, partial: false, partOfFleet: false }, null, null)).toBe('Mode not known · $0.500 more spent');
  });

  it('nothing caught: the empty line on show, no By rule row; unread: the error line, no rows', () => {
    const empty = text(renderToStaticMarkup(h(RulesSummary, { counts: { blocks: 0, wouldBlocks: 0, byAgent: {}, byRule: {} } as never, rules: [], unavailable: false })));
    expect(empty).toContain('0 blocked · 0 would have acted Nothing caught in this range.');
    expect(empty).not.toContain('By rule');
    const failed = text(renderToStaticMarkup(h(RulesSummary, { counts: null, rules: null, unavailable: true, routeWatch: null })));
    expect(failed).toContain('Rule activity couldn’t load, retrying on the next refresh');
    expect(failed).not.toContain('By rule');
  });
});

describe('Recommendations folds only when nothing is open or asked for', () => {
  const base = { count: 0, status: 'open', showStatuses: false, filtered: false, agentFilter: '', notice: null, error: null };
  it('quiet: none open, the Open list, no filter, notice or error', () => {
    expect(recsQuiet(base)).toBe(true);
    expect(recsQuiet({ ...base, count: 1 })).toBe(false);
    expect(recsQuiet({ ...base, status: 'all' })).toBe(false);
    expect(recsQuiet({ ...base, showStatuses: true })).toBe(false);
    expect(recsQuiet({ ...base, filtered: true })).toBe(false);
    expect(recsQuiet({ ...base, agentFilter: 'lead' })).toBe(false);
    expect(recsQuiet({ ...base, notice: 'Marked as fixed' })).toBe(false);
    expect(recsQuiet({ ...base, error: 'Failed to load recommendations.' })).toBe(false);
  });

  const props = {
    recs: [], total: 0, status: 'open', onStatus: () => {}, showStatuses: false, onShowStatuses: () => {}, agentFilter: '', onAgentFilter: () => {}, showAgentFilter: false,
    filtered: false, hasCalls: true, loading: false, error: null, notice: null, hasMore: false, onMore: () => {}, expanded: false, onExpand: () => {},
    onSelectAgent: () => {}, onSelectEvidence: () => {}, onFeedback: () => {}, onDiagnosisFeedback: async () => true, feedbackLoading: null, feedbackError: null,
  };
  const rec = { id: 'pr_1', detector: 'review_cache_behavior', agentId: 'lead-agent', status: 'open', summary: 'Summary.', createdAt: '2026-10-01T00:00:00Z', feedbackCount: 0, currentFindingId: 'pf_1' };
  const card = (o: object) => renderToStaticMarkup(h(RecommendationsCard, { ...props, ...o } as never));

  it('none open: one closed row, "none open", keeping the anchors the health table scrolls to', () => {
    const html = card({});
    expect(row(html, 'Recommendations')).toEqual({ expanded: false, text: '› Recommendations none open' });
    expect(html).toContain('id="recommendations"');
    expect(html).toContain('id="recommendations-heading"');
    // Still a heading while folded.
    expect(html).toMatch(/<h3 class="wr-disc__h"><button[^>]*id="recommendations-heading"/);
    expect(html).not.toContain('Show past recommendations');
    // Opened: today's empty line and the way to past ones.
    const open = text(card({ startOpen: true }));
    expect(open).toContain('Nothing to review right now.');
    expect(open).toContain('Show past recommendations');
    // Still loading: says so, never "none open".
    expect(row(card({ loading: true }), 'Recommendations')!.text).toBe('› Recommendations loading…');
  });

  it('anything open or asked for: the card as it was, open, with no closed row', () => {
    for (const html of [
      card({ recs: [rec], total: 1 }),
      card({ pinned: rec }),
      card({ notice: 'Marked as fixed' }),
      card({ filtered: true, agentFilter: 'lead-agent' }),
      card({ status: 'all', showStatuses: true }),
      card({ error: 'Failed to load recommendations.' }),
    ]) {
      expect(html).toContain('<h3 class="wr-pcard__title" id="recommendations-heading"');
      expect(html).not.toContain('aria-expanded="false" aria-controls');
    }
  });
});

describe('No data lost: every inventory item is still on the page, on show or inside a row', () => {
  const DIAG = {
    checkedAt: '2026-10-27T10:00:00Z', source: 'background', truncated: false, readyAgents: 1, busiest: null, minCalls: 50, waiting: [], skipped: [],
    reports: [{ schema: 'diagnosis.v1', agentId: 'lead-agent', window: { from: '', to: '', days: 7, calls: 80, watches: 12 }, findings: [{ recommendationId: 'pr_1', findingId: 'pf', findingVersion: 1, detector: 'review_tool_errors', detectorVersion: 1, status: 'open', measures: {}, evidenceCallIds: [] }], clear: [{ detector: 'review_tool_loops', note: null }], notMeasured: [] }],
  };
  const prev = { period: { start: '', end: '' }, totalCalls: 33, totalCost: 456_000, pricedAttempts: 33, unpricedAttempts: 0, avgLatencyMs: 3800 };
  let html = '';
  let t = '';
  // A ready diagnosis for this describe only: set and rendered when its tests run, then put back.
  beforeAll(() => {
    diag.data = DIAG;
    diag.state = 'ready';
    html = view({ startOpen: true, data: { ...DATA, previous: prev }, workingHour: { usdPerHour: 0.354, lookbackHours: 336 } });
    t = text(html);
  });
  afterAll(() => {
    diag.data = null;
    diag.state = 'unavailable';
  });

  // [inventory item, what shows it]
  const CHECKLIST: Array<[string, string | RegExp]> = [
    ['Range caption', 'last 24 h'],
    ['Tile: Spend, value and trend', /Spend .*\$0\.912 ↑ 100% vs prior 24 h · per call/],
    ['Tile: Spend, stale prices note', 'prices 16 days old'],
    ['Tile: Saved by WhiteRoom', /Saved by WhiteRoom .*\$2\.34 65% less input sent · estimated/],
    ['Tile: Model calls', /Model calls .*99 \+66 vs prior 24 h/],
    ['Tile: Failed calls', /Failed calls .*2 of 99 calls · 2\.0%/],
    ['Tile: Typical response', /Typical response .*1\.9s ↓ 50% faster/],
    ['Cost header', 'Cost'],
    ['Input sent: two bars and head note', /Savings .*3\.18M fewer tokens · about 65% less Without WhiteRoom, est\. .* With WhiteRoom/],
    ['Input sent: caption', 'The input your agents sent to the models in the last 24 h'],
    ['By day · last 7 days, closed', 'By day · last 7 days'],
    ['Saved in total', /Saved in total \$7\.34 · \$2\.34 from less input sent and caching · \$5\.00 from Model routing \(estimate\)/],
    ['Spend by model', /Spend by model 1 model · spend per call/],
    ['Cost prediction, with the fleet hourly figure', /Cost prediction \$0\.354 an hour while agents work/],
    ['Unnamed-calls note', '12 calls in the last 24 h came from agents without a name'],
    ['Agent health header', 'Agent health'],
    ['Agent health status: headline', '1 problem in 2 checks'],
    ['Agent health: flagged runs line', '1 run flagged in the last 7 days'],
    ['Problems table: the agent and its problem', 'lead-agent'],
    ['Recommendations', 'Recommendations'],
    ['Recommendations: empty copy', 'Nothing to review right now.'],
    ['Recommendations: Show past', 'Show past recommendations'],
    ['Health checks', 'Health checks'],
    ['Rules: line', '2 blocked · 57 would have acted · 1 paused'],
    ['Rules: See in Audit', 'See in Audit →'],
    ['Rules: Manage in Controls', 'Manage in Controls →'],
    ['Rules: top rules with counts', /Model allowlist would have acted 40/],
    ['Rules: ModeTag', /now Enforce/],
    ['Rules: legend', 'Would have acted (Watch)'],
    ['Rules: Blocked, paused or stopped row', /Blocked, paused or stopped 3 times a rule acted/],
    ['Routing rows', /41 calls could use a cheaper model · 2 not priced/],
    ['Routing: went to a cheaper model', /12 calls went to a cheaper model · 3 got no answer · 2 refused/],
    ['Routing: mode now', 'Model routing is now: Watch .'],
    ['Routing: list prices (Watch)', 'Model routing, at list prices · Watch $12.40 as sent, $6.20 on the cheaper model'],
    ['Routing: list prices (Enforce)', 'Model routing, at list prices · Enforce $8.00 on the model asked for, $3.00 on the cheaper model'],
    ['Footer', 'Per-agent numbers and scores are on Overview → Agents'],
  ];
  it.each(CHECKLIST)('%s', (_item, shows) => {
    if (typeof shows === 'string') expect(t).toContain(shows);
    else expect(t).toMatch(shows);
  });
  it('the links and anchors stay', () => {
    for (const s of ['href="/runs?show=rules"', 'href="/controls"', 'href="/controls?rule=gr_allow"', 'id="agent-health-heading"', 'id="recommendations"', 'id="recommendations-heading"', 'id="perf-cost"', 'id="perf-rules"']) expect(html).toContain(s);
  });
});

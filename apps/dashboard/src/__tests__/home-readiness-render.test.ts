// @vitest-environment happy-dom
// Overview's compliance mark on screen (Rev 8 section 4.3, section 11 for step
// 8): the mark on a card and in the table's Checks column, its popover, and the reads behind them
// kept apart from the page's 30-second refresh. The engine and the two server
// reads are mocked. All agents, people and ids are made up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
// A plain link, so a press can be followed to its end (was it stopped or not) without a router.
vi.mock('next/link', () => ({ default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => h('a', props) }));
vi.mock('@/components/home/LiveFeedPanel', () => ({ LiveFeedPanel: () => null }));
vi.mock('@/components/home/AgentActions', () => ({ AgentActions: () => h('button', { type: 'button' }, 'actions') }));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: async () => [] }));

const api = vi.hoisted(() => ({ report: vi.fn(), packs: vi.fn(), access: vi.fn(), status: vi.fn(), summary: vi.fn(), ids: ['claims-intake', 'policy-service'] as string[], fleet: 'sample-fleet' }));
vi.mock('@/lib/home-readiness-reads', () => ({ READINESS_READS: { access: api.access, summary: api.summary, status: api.status } }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  fleetReport: api.report,
  packsGet: api.packs,
  auditLog: async () => ({ entries: [] }),
  auditLogBatch: async () => ({ entries: [], types: [] }),
  listRuns: async () => ({ runs: [], total: 0, cursor: null }),
  runDays: async () => ({ days: [] }),
  auditSummary: async () => ({ savingsBuckets: [], governance: { blocks: 0, wouldBlocks: 0, byAgent: {}, byRule: {} } }),
  performanceAgentScores: async () => ({ agents: [] }),
  performanceFleetHourly: async () => ({ hourly: [] }),
  ruleActions: async () => ({ totals: { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 }, byAgent: {} }),
  performanceAgent: async () => ({ hourly: [], totals: { calls: 0, costMicros: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }),
  // An engine without the one read for every agent: each agent's input is read on its own.
  performanceAgentsTotals: async () => null,
}));

const { HOME_POLL_MS, HomeContent, HomeView } = await import('@/components/home/HomeContent');
const { POPOVER_CLOSE_MS } = await import('@/components/home/HomeReadiness');
const { forgetPacks } = await import('@/hooks/usePacks');
const { forgetReadiness } = await import('@/hooks/useHomeReadiness');
const { sampleReadiness } = await import('@/app/dev/home/readiness-sample');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
const { READINESS_REREAD_MS, READINESS_SHARED_MS, READINESS_WAIT_MS, failingAgents } = await import('@/lib/home-readiness');
const { shownAgents } = await import('@/lib/home-agents');
const { AGENTS_PER_PAGE } = await import('@/lib/agent-paging');
const { pageOf } = await import('@whiteroom/ui/paging');
type Readiness = import('@/lib/home-readiness').Readiness;
type FleetReport = import('@/lib/whiteroom/types').FleetReport;
type AgentInfo = import('@/lib/whiteroom/types').AgentInfo;

const agentsOf = (ids: string[]): AgentInfo[] => ids.map((agentId) => ({ agentId, status: 'idle', currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 0, minutesWorked: 0 } }));
const reportOf = (ids: string[], fleetId = 'sample-fleet'): FleetReport => ({
  fleetId, agentCount: ids.length, holds: {}, govV1: true, agentDetails: agentsOf(ids),
  status: { working: [], resting: [], idle: ids, handover_out: [] },
  totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
  energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: '$0', estimatedEnergySaved: '0 kWh', formula: '' },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
});
const IDS = Array.from({ length: 10 }, (_, i) => `agent-${String(i + 1).padStart(2, '0')}`);
const textOf = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return (el.textContent ?? '').replace(/\s+/g, ' '); };
const view = (readiness: Readiness | undefined, v: 'cards' | 'table' = 'cards', ids = IDS) => renderToStaticMarkup(h(HomeView, {
  report: reportOf(ids), agents: agentsOf(ids), changes: [], today: { calls: 0, costUsd: 0 }, failing: false, view: v, onViewChange: () => {}, liveFeed: null, readiness,
})).replace(/<!-- -->/g, '');
/** Each card's words, then what its mark says (its accessible name), after " | ". */
const withMarks = (c: Element) => `${(c.textContent ?? '').replace(/\s+/g, ' ')} | ${[...c.querySelectorAll('[data-readiness]')].map((m) => m.getAttribute('aria-label')).join(' ')}`;
const dom = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return el; };
const cardsOf = (html: string) => [...dom(html).querySelectorAll('.wr-agent-card')].map(withMarks);
const headOf = (html: string) => [...dom(html).querySelectorAll('thead th')].map((c) => c.textContent ?? '');
const rowsOf = (html: string) => [...dom(html).querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent ?? ''));
/** The page with every mark taken out: what it was before the mark. */
const withoutMarks = (html: string, sel: string) => { const el = dom(html); el.querySelectorAll('[data-readiness]').forEach((m) => (m.closest('td') ?? m.parentElement!).remove()); el.querySelectorAll('thead th').forEach((th) => { if (th.textContent === 'Checks') th.remove(); }); return [...el.querySelectorAll(sel)].map((c) => c.textContent ?? ''); };
/** The card or row (its words) for one agent: an agent failing its checks sorts ahead, so places aren't fixed. */
const forAgent = <T extends string | string[]>(list: T[], id: string): T => list.find((x) => (typeof x === 'string' ? x : x[0]).startsWith(id))!;
const BANNED = /Compliant|Certified|Assessed|Industry checks|industry checks|Suggested/;

describe('the mark on a card', () => {
  it('shows one status word per agent, beside its run status, and says the rest in its name', () => {
    const el = dom(view(sampleReadiness(IDS, 'ok')));
    const heads = [...el.querySelectorAll('.wr-agent-card__who')].map((w) => [...w.children].map((c) => (c.textContent ?? '').trim()));
    // Name, run status, then the mark: nothing else in the card changes.
    expect(heads[0]).toEqual(['agent-01', 'Waiting', 'Failing']);
    const word = new Map(heads.map((x) => [x[0], x[2]]));
    expect(IDS.map((id) => word.get(id))).toEqual(['Failing', 'Needs setup', 'Needs review', 'Unknown', 'Not checked', 'Not signed off', 'Passing with exceptions', 'Passing', 'Failing', 'Needs setup']);
    // Needs attention first: the two agents failing their checks lead, the rest keep their order.
    expect(heads.map((x) => x[0])).toEqual(['agent-01', 'agent-09', ...IDS.filter((id) => id !== 'agent-01' && id !== 'agent-09')]);
    const cards = cardsOf(view(sampleReadiness(IDS, 'ok')));
    expect(forAgent(cards, 'agent-01')).toContain('| Compliance checks: Failing. 1 setting didn’t pass. Your risk: High.');
    expect(forAgent(cards, 'agent-02')).toContain('Your risk: Medium.');
    expect(forAgent(cards, 'agent-05')).toContain('Compliance checks: Not checked.');
    expect(forAgent(cards, 'agent-05')).toContain('Your risk: Not rated.');
    expect(forAgent(cards, 'agent-07')).toContain('Compliance checks: Passing with exceptions.');
    expect(forAgent(cards, 'agent-07')).toContain('Your risk: Medium.');
  });

  it('each group of statuses has its own shape, so they differ without colour or the word', () => {
    for (const v of ['cards', 'table'] as const) {
      const marks = [...dom(view(sampleReadiness(IDS, 'ok'), v)).querySelectorAll('[data-readiness="ok"]')];
      const shapes = Object.fromEntries(marks.map((m) => [m.getAttribute('data-status'), m.querySelector('svg[data-shape]')?.innerHTML]));
      const groups = [['failing'], ['needs_setup', 'needs_review', 'passing_with_exceptions'], ['passing'], ['unknown', 'not_checked', 'not_signed_off']];
      // The same within a group, different between groups.
      for (const g of groups) expect(new Set(g.map((st) => shapes[st])).size).toBe(1);
      expect(new Set(groups.map((g) => shapes[g[0]])).size).toBe(4);
      // One shape per mark, all 10px.
      expect(marks.every((m) => m.querySelectorAll('svg[data-shape][width="10"][height="10"]').length === 1)).toBe(true);
    }
  });

  it('adds no text to the card: owner and risk are not in it', () => {
    const el = dom(view(sampleReadiness(IDS, 'ok')));
    const text = [...el.querySelectorAll('.wr-agent-card')].map((c) => c.textContent ?? '').join(' ');
    expect(text).not.toMatch(/Owner|Your risk|Dana Okafor|Compliance checks/);
    // The mark sits in the header's name row and nowhere else.
    expect(el.querySelectorAll('.wr-agent-card [data-readiness]')).toHaveLength(IDS.length);
    expect(el.querySelectorAll('.wr-agent-card__who [data-readiness]')).toHaveLength(IDS.length);
  });

  it('says nothing about the owner, in its name or as a sign: the owner is on its own line under the agent’s name', () => {
    const el = dom(view(sampleReadiness(IDS, 'ok')));
    const marks = [...el.querySelectorAll('[data-readiness]')];
    expect(marks.some((m) => /Owner|eligible/.test(m.getAttribute('aria-label') ?? ''))).toBe(false);
    expect(marks.every((m) => m.children.length === 2)).toBe(true);
  });

  it('keeps everything the card said before, whatever the reads did', () => {
    const before = withoutMarks(view(undefined), '.wr-agent-card');
    for (const state of ['ok', 'loading', 'failed', 'checks-failed', 'risk-failed', 'old', 'cut', 'new-agent', 'off', 'free', 'reviewer'] as const) {
      const html = view(sampleReadiness(IDS, state));
      // Every card says what it said; with the marks in, agents failing their checks come first.
      expect(withoutMarks(html, '.wr-agent-card').sort()).toEqual([...before].sort());
      expect(cardsOf(html)[0]).toContain('Waiting');
      expect(cardsOf(html)[0]).toContain('Last run #4 · 6 tasks');
    }
  });

  it('no mark when checks are off, on a Free plan, or for a reviewer', () => {
    const before = view(undefined);
    for (const state of ['off', 'free', 'reviewer'] as const) expect(view(sampleReadiness(IDS, state))).toBe(before);
    expect(before).not.toContain('data-readiness');
  });

  it('while the reads are out a plain dot holds the mark’s place', () => {
    const el = dom(view({ kind: 'loading' }));
    const marks = [...el.querySelectorAll('.wr-agent-card__who [data-readiness]')];
    expect(marks).toHaveLength(IDS.length);
    expect(marks.every((m) => m.getAttribute('data-readiness') === 'loading' && m.getAttribute('aria-label') === 'Loading compliance checks' && m.getAttribute('role') === 'img' && m.textContent === '')).toBe(true);
  });

  it('both reads failed: Unknown, with why, no Your risk; the agent shows as it did', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'failed')));
    expect(cards.every((c) => c.endsWith('| Compliance checks: Unknown. Compliance checks couldn’t be read. Press Refresh to try again.'))).toBe(true);
    expect(cards[0]).toContain('agent-01WaitingUnknown');
  });

  it('the register read failed: no Your risk, the rest shows', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'risk-failed')));
    expect(cards[0]).toContain('Compliance checks: Failing. 1 setting didn’t pass.');
    expect(cards.join(' ')).not.toContain('Your risk');
  });

  it('an older engine: every status Unknown, owner and risk still said', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'old')));
    expect(cards.every((c) => c.includes('| Compliance checks: Unknown.'))).toBe(true);
    expect(cards[0]).toContain('Your risk: High.');
  });

  it('the mark opens the agent’s review; an agent the read doesn’t hold has a button for its popover instead', () => {
    const el = dom(view(sampleReadiness(IDS, 'new-agent')));
    const marks = [...el.querySelectorAll('.wr-agent-card [data-readiness]')];
    expect(marks[0].tagName).toBe('A');
    expect(marks[0].getAttribute('href')).toBe('/agents/agent-01?view=review&pack=insurance');
    const last = marks.at(-1)!;
    expect(last.tagName).toBe('BUTTON');
    expect(last.getAttribute('type')).toBe('button');
    expect(last.getAttribute('aria-label')).toContain('Compliance checks: Unknown. No result for this agent yet.');
    expect(el.innerHTML).not.toContain('href="/agents/agent-10?view=review');
  });

  it('never says the words the spec rules out, in its text or its names', () => {
    for (const state of ['ok', 'failed', 'old', 'cut'] as const) for (const v of ['cards', 'table'] as const) {
      const html = view(sampleReadiness(IDS, state), v);
      expect(textOf(html)).not.toMatch(BANNED);
      expect([...dom(html).querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')).join(' ')).not.toMatch(BANNED);
    }
  });
});

describe('the table', () => {
  const EIGHT = ['Agent', 'Status', 'Last run', 'Input sent', 'Input saved, est.', 'Control activity', 'Score', 'Actions'];

  it('adds one column, Checks, after Score and before Actions, with the same mark', () => {
    expect(headOf(view(undefined, 'table'))).toEqual(EIGHT);
    const html = view(sampleReadiness(IDS, 'ok'), 'table');
    expect(headOf(html)).toEqual([...EIGHT.slice(0, 7), 'Checks', 'Actions']);
    const rows = rowsOf(html);
    expect(rows[0].slice(7)).toEqual(['Failing', '']);
    expect(forAgent(rows, 'agent-05').slice(7)).toEqual(['Not checked', '']);
    const marks = [...dom(html).querySelectorAll('tbody [data-readiness]')];
    expect(marks).toHaveLength(IDS.length);
    expect(marks[0].getAttribute('href')).toBe('/agents/agent-01?view=review&pack=insurance');
    expect(marks.find((m) => m.closest('tr')!.textContent!.startsWith('agent-07'))!.getAttribute('aria-label')).toBe('Compliance checks: Passing with exceptions. 1 exception, until Jan 15, 2099. Your risk: Medium.');
  });

  it('keeps the eight columns and their cells as they were', () => {
    const before = rowsOf(view(undefined, 'table'));
    for (const state of ['ok', 'loading', 'failed', 'risk-failed', 'old'] as const) {
      const rows = rowsOf(view(sampleReadiness(IDS, state), 'table'));
      expect(rows).toHaveLength(before.length);
      before.forEach((b) => { const r = forAgent(rows, b[0]); expect(r).toHaveLength(9); expect(r.slice(0, 7)).toEqual(b.slice(0, 7)); expect(r.at(-1)).toBe(b.at(-1)); });
    }
    for (const state of ['off', 'free', 'reviewer'] as const) expect(view(sampleReadiness(IDS, state), 'table')).toBe(view(undefined, 'table'));
  });

  it('is one column whatever the reads did: a dot while loading, Unknown when they failed', () => {
    for (const state of ['loading', 'failed', 'risk-failed', 'checks-failed'] as const) expect(headOf(view(sampleReadiness(IDS, state), 'table')).slice(7)).toEqual(['Checks', 'Actions']);
    expect(rowsOf(view(sampleReadiness(IDS, 'failed'), 'table'))[0].slice(7)).toEqual(['Unknown', '']);
    const loading = dom(view({ kind: 'loading' }, 'table'));
    expect(rowsOf(loading.innerHTML)[0].slice(7)).toEqual(['', '']);
    expect(loading.querySelectorAll('tbody [data-readiness="loading"]')).toHaveLength(IDS.length);
  });
});

// The live page: the reads behind the mark, beside the 30-second poll.
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const sampleRows = () => ({ ok: true as const, fleetId: api.fleet, rows: [{ agentId: 'claims-intake', riskRating: 'high' as const, noted: true, updatedAt: '2026-12-01T10:00:00.000Z' }] });
const sampleSignoff = (fleetId = api.fleet) => { const v = sampleView(); return { ...v, status: { ...v.status, fleetId } }; };

afterEach(() => { vi.useRealTimers(); for (const f of Object.values(api)) if (typeof f === 'function') f.mockReset(); api.ids = ['claims-intake', 'policy-service']; api.fleet = 'sample-fleet'; forgetPacks(); forgetReadiness(); document.body.innerHTML = ''; });

async function mount(fleetId = 'sample-fleet') {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  api.report.mockImplementation(async (f: string) => reportOf(api.ids, f));
  if (!api.packs.getMockImplementation()) api.packs.mockImplementation(async (f: string) => ({ ...SAMPLE_PACKS, fleetId: f }));
  if (!api.access.getMockImplementation()) api.access.mockImplementation(async (f: string) => ({ ok: true, fleetId: f }));
  if (!api.status.getMockImplementation()) api.status.mockImplementation(async (f: string) => sampleSignoff(f));
  if (!api.summary.getMockImplementation()) api.summary.mockImplementation(async (f: string) => ({ ...sampleRows(), fleetId: f }));
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const render = (refreshSignal: number, fleet = fleetId) => act(async () => { root.render(h(HomeContent, { fleetId: fleet, authKey: 'k', refreshSignal })); });
  await render(0);
  await flush();
  const cards = () => [...el.querySelectorAll('.wr-agent-card')].map(withMarks);
  const html = () => el.innerHTML;
  const marks = () => [...el.querySelectorAll('[data-readiness]')].map((c) => c.getAttribute('data-readiness'));
  const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };
  return { root, render, cards, html, marks, advance };
}

describe('the reads, apart from the 30-second refresh', () => {
  it('go once when the page opens: one status read with the sign-off summary, one register summary, none per agent', async () => {
    const m = await mount();
    expect(api.access.mock.calls).toEqual([['sample-fleet']]);
    expect(api.status.mock.calls).toEqual([['sample-fleet', 'insurance']]);
    expect(api.summary.mock.calls).toEqual([['sample-fleet']]);
    expect(m.cards()[0]).toContain('| Compliance checks: Unknown.');
    expect(m.cards()[0]).toContain('Your risk: High.');
    expect(m.cards()[1]).toContain('Your risk: Not rated.');
    m.root.unmount();
  });

  it('are not sent again by the 30-second poll, however long the page stays open', async () => {
    const m = await mount();
    const reports = api.report.mock.calls.length;
    for (let i = 0; i < 20; i++) await m.advance(HOME_POLL_MS);
    expect(api.report.mock.calls.length).toBeGreaterThanOrEqual(reports + 19);
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.summary).toHaveBeenCalledTimes(1);
    expect(api.packs).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('go again on the header’s Refresh, once', async () => {
    const m = await mount();
    await m.render(1);
    await flush();
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(api.summary).toHaveBeenCalledTimes(2);
    m.root.unmount();
  });

  it('a read that never answers: the cards and the poll go on, and the mark gives up after its wait', async () => {
    api.status.mockImplementation(() => new Promise(() => {}));
    api.summary.mockImplementation(() => new Promise(() => {}));
    const m = await mount();
    expect(m.cards()).toHaveLength(2);
    expect(m.cards()[0]).toContain('claims-intake');
    expect(m.cards()[0]).toContain('Waiting');
    expect(m.cards()[0]).toContain('| Loading compliance checks');
    // An agent starts working: the 30-second poll still shows it while the reads hang.
    const reports = api.report.mock.calls.length;
    api.report.mockImplementation(async (f: string) => ({ ...reportOf(api.ids, f), agentDetails: agentsOf(api.ids).map((a) => ({ ...a, status: 'working' })) }));
    await m.advance(HOME_POLL_MS);
    expect(api.report.mock.calls.length).toBe(reports + 1);
    expect(m.cards()[0]).toContain('Working');
    await m.advance(READINESS_WAIT_MS);
    expect(m.cards()[0]).toMatch(/Compliance checks: Unknown\. Compliance checks couldn’t be read/);
    expect(m.cards()[0]).toContain('Working');
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('reads that throw or are refused as errors: the cards stay, the mark says what it can', async () => {
    api.status.mockRejectedValue(new Error('down'));
    api.summary.mockResolvedValue({ ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' });
    const m = await mount();
    expect(m.cards()[0]).toContain('Waiting');
    expect(m.cards()[0]).toMatch(/Compliance checks: Unknown\. Compliance checks couldn’t be read/);
    // Not asked again on the timer after failing.
    await m.advance(HOME_POLL_MS * 4);
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('a failed page refresh doesn’t touch the mark, and a failed mark read doesn’t touch the page', async () => {
    const m = await mount();
    api.report.mockRejectedValue(new Error('engine down'));
    await m.advance(HOME_POLL_MS);
    expect(m.cards()[0]).toContain('Your risk: High.');
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('a Refresh whose reads fail keeps the last good values', async () => {
    const m = await mount();
    api.status.mockRejectedValue(new Error('down'));
    api.summary.mockRejectedValue(new Error('down'));
    await m.render(1);
    await flush();
    expect(m.cards()[0]).toContain('Your risk: High.');
    m.root.unmount();
  });

  it('a reply naming another fleet is never shown', async () => {
    api.status.mockImplementation(async () => sampleSignoff('other-fleet'));
    api.summary.mockImplementation(async () => ({ ...sampleRows(), fleetId: 'other-fleet' }));
    const m = await mount();
    expect(m.cards()[0]).toMatch(/Compliance checks: Unknown\. Compliance checks couldn’t be read/);
    expect(m.cards().join(' ')).not.toContain('Your risk');
    m.root.unmount();
  });

  it('switching fleet mid-read shows nothing from the old fleet', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.status.mockImplementation(async (f: string) => { if (f === 'sample-fleet') await gate; return sampleSignoff(f); });
    api.summary.mockImplementation(async (f: string) => { if (f === 'sample-fleet') await gate; return f === 'sample-fleet' ? sampleRows() : { ok: true, fleetId: f, rows: [] }; });
    const m = await mount();
    await m.render(0, 'fleet-b');
    await flush();
    release();
    await flush();
    expect(api.status.mock.calls.map((c) => c[0])).toEqual(['sample-fleet', 'fleet-b']);
    // fleet-b's own answer: no register entry, so the old fleet's High never shows.
    expect(m.cards()[0]).toContain('Your risk: Not rated');
    expect(m.cards().join(' ')).not.toContain('Your risk: High');
    m.root.unmount();
  });

  it('not the owner, pack off, not offered, an older engine or a failed packs read: no mark and no reads', async () => {
    const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
    const cases: Array<() => Promise<unknown>> = [
      async () => { throw new ControlDeniedError('Only the fleet’s owner can do this.'); },
      async () => ({ ...SAMPLE_PACKS, on: [] }),
      async () => ({ ...SAMPLE_PACKS, available: [], on: [] }),
      async () => { throw new WhiteRoomApiError('Unknown action: packs_get', 400); },
      async () => { throw new Error('network'); },
    ];
    for (const packs of cases) {
      forgetPacks();
      api.packs.mockImplementation(packs);
      const m = await mount();
      expect(m.cards()).toHaveLength(2);
      expect(m.cards().join(' ')).not.toMatch(/Compliance checks|Loading compliance/);
      expect(api.status).not.toHaveBeenCalled();
      expect(api.summary).not.toHaveBeenCalled();
      m.root.unmount();
      vi.useRealTimers();
    }
  });

  it('the check passes but a read then says it isn’t the owner’s: the mark goes, the cards stay', async () => {
    api.summary.mockResolvedValue({ ok: false, kind: 'reviewer', error: 'x' });
    api.status.mockImplementation(async (f: string) => ({ ...sampleSignoff(f), reviewer: true }));
    const m = await mount();
    expect(m.cards()).toHaveLength(2);
    expect(m.cards().join(' ')).not.toMatch(/Compliance checks|Your risk/);
    m.root.unmount();
  });

  it('a new agent that appears soon after the page opens is read for five minutes after that read, not left Unknown', async () => {
    const m = await mount();
    // 30 seconds in, one new agent: no reread yet.
    api.ids = ['claims-intake', 'policy-service', 'brand-new'];
    await m.advance(HOME_POLL_MS);
    expect(m.cards()).toHaveLength(3);
    // A new agent joins the end of the list until it is next put in order, so no row moves under the pointer.
    expect(m.cards()[2]).toContain('brand-new');
    expect(m.cards()[2]).toContain('Compliance checks: Unknown');
    expect(api.status).toHaveBeenCalledTimes(1);
    await m.advance(READINESS_REREAD_MS - 2 * HOME_POLL_MS);
    expect(api.status).toHaveBeenCalledTimes(1);
    // Five minutes after the first read, with no further change to the agents: it is read.
    const v = sampleView();
    api.status.mockImplementation(async (f: string) => ({ ...v, status: { ...v.status, fleetId: f, agents: { ...v.status.agents, items: [...v.status.agents.items, { ...v.status.agents.items[0], agentId: 'brand-new', signoff: { kind: 'none' } }] } } }));
    await m.advance(HOME_POLL_MS);
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(api.summary).toHaveBeenCalledTimes(2);
    expect(m.html()).toContain('href="/agents/brand-new?view=review&amp;pack=insurance"');
    // Held now: nothing more is asked.
    await m.advance(READINESS_REREAD_MS * 2);
    expect(api.status).toHaveBeenCalledTimes(2);
    m.root.unmount();
  });

  it('an agent the status read never holds is asked for once, not every five minutes; a different missing agent, once more', async () => {
    const m = await mount();
    api.ids = ['claims-intake', 'policy-service', 'left-out'];
    await m.advance(HOME_POLL_MS);
    // (Short steps around a read: one long step would also run out the read's own 30-second wait.)
    await m.advance(READINESS_REREAD_MS - HOME_POLL_MS);
    await m.advance(1_000);
    expect(api.status).toHaveBeenCalledTimes(2);
    // Still missing after that reread: no more, however long the page stays open.
    await m.advance(READINESS_REREAD_MS * 6);
    expect([api.access.mock.calls.length, api.summary.mock.calls.length, api.status.mock.calls.length]).toEqual([2, 2, 2]);
    expect(m.cards().join(' ')).toContain('Compliance checks: Unknown');
    // Another agent appears, also left out: one more reread for the new set, then none.
    api.ids = ['claims-intake', 'policy-service', 'left-out', 'also-left-out'];
    await m.advance(HOME_POLL_MS);
    await m.advance(1_000);
    await m.advance(1_000);
    expect(api.status).toHaveBeenCalledTimes(3);
    await m.advance(READINESS_REREAD_MS * 6);
    expect([api.access.mock.calls.length, api.status.mock.calls.length]).toEqual([3, 3]);
    m.root.unmount();
  });

  it('a hidden tab is not read for; it catches up once when it shows again', async () => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      const m = await mount();
      api.ids = ['claims-intake', 'policy-service', 'brand-new'];
      await m.advance(HOME_POLL_MS);
      hidden = true;
      await m.advance(READINESS_REREAD_MS * 3);
      expect([api.access.mock.calls.length, api.summary.mock.calls.length, api.status.mock.calls.length]).toEqual([1, 1, 1]);
      hidden = false;
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await flush();
      expect(api.status).toHaveBeenCalledTimes(2);
      // Once: showing and hiding again asks nothing more.
      hidden = true;
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      hidden = false;
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await m.advance(READINESS_REREAD_MS * 2);
      expect([api.access.mock.calls.length, api.status.mock.calls.length]).toEqual([2, 2]);
      m.root.unmount();
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden;
    }
  });

  it('a tab that was never hidden when the reread came due is not read for on a later return', async () => {
    const m = await mount();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('a Free fleet with a pack on sends neither read and never shows the loading mark', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.access.mockImplementation(async () => { await gate; return { ok: false, kind: 'plan', error: 'x' }; });
    const m = await mount();
    // The plan check is still out: no mark yet, not even its loading dot.
    expect(m.cards()).toHaveLength(2);
    expect(m.html()).not.toMatch(/Loading compliance|data-readiness|Your risk/);
    release();
    await flush();
    expect(m.html()).not.toMatch(/Loading compliance|data-readiness|Your risk/);
    expect(api.access).toHaveBeenCalledTimes(1);
    expect(api.status).not.toHaveBeenCalled();
    expect(api.summary).not.toHaveBeenCalled();
    m.root.unmount();
  });

  it('a reviewer, or anyone the check refuses: the same, no reads', async () => {
    for (const kind of ['reviewer', 'hidden'] as const) {
      forgetPacks(); forgetReadiness();
      api.access.mockResolvedValue({ ok: false, kind, error: 'x' });
      const m = await mount();
      expect(m.html()).not.toMatch(/Loading compliance|data-readiness/);
      expect(api.status).not.toHaveBeenCalled();
      m.root.unmount();
      vi.useRealTimers();
    }
  });

  it('once the plan check passes the mark is there, in its final place, while the reads are out', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.status.mockImplementation(async (f: string) => { await gate; return sampleSignoff(f); });
    const m = await mount();
    expect(m.cards()[0]).toContain('| Loading compliance checks');
    expect(m.marks()).toEqual(['loading', 'loading']);
    release();
    await flush();
    // The same element, now with its values: one block per card before and after.
    expect(m.marks()).toEqual(['ok', 'ok']);
    m.root.unmount();
  });

  it('coming back to Overview within a minute sends nothing and shows the mark at once; Refresh reads again', async () => {
    const m = await mount();
    m.root.unmount();
    await act(async () => { vi.advanceTimersByTime(READINESS_SHARED_MS - 5_000); });
    const back = await mount();
    expect(back.cards()[0]).toContain('Your risk: High.');
    expect([api.access.mock.calls.length, api.summary.mock.calls.length, api.status.mock.calls.length]).toEqual([1, 1, 1]);
    await back.render(1);
    await flush();
    expect([api.access.mock.calls.length, api.summary.mock.calls.length, api.status.mock.calls.length]).toEqual([2, 2, 2]);
    back.root.unmount();
    // Past the minute, a visit reads again.
    await act(async () => { vi.advanceTimersByTime(READINESS_SHARED_MS + 1_000); });
    const later = await mount();
    expect(api.status).toHaveBeenCalledTimes(3);
    later.root.unmount();
  });

  it('a failed read is not kept: the next visit asks again', async () => {
    api.status.mockRejectedValueOnce(new Error('down'));
    const m = await mount();
    expect(m.cards()[0]).toContain('Compliance checks: Unknown');
    m.root.unmount();
    const back = await mount();
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(back.cards()[0]).toContain('Sign-off couldn’t be read');
    back.root.unmount();
  });

  it('Refresh pressed during the first load is applied when that load ends, not dropped', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.status.mockImplementationOnce(async (f: string) => { await gate; return sampleSignoff(f); });
    const m = await mount();
    await m.render(1);
    await flush();
    expect(api.status).toHaveBeenCalledTimes(1);
    release();
    await flush();
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(api.summary).toHaveBeenCalledTimes(2);
    m.root.unmount();
  });

  it('a fleet left mid-read: its run stops, its reply is never shown, and coming back reads afresh', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // The first fleet's access check hangs until released; a Refresh is queued behind it.
    api.access.mockImplementation(async (f: string) => ({ ok: true, fleetId: f }));
    api.access.mockImplementationOnce(async (f: string) => { await gate; return { ok: true, fleetId: f }; });
    const m = await mount();
    await m.render(1);
    await m.render(1, 'fleet-b');
    await flush();
    expect(api.status.mock.calls.map((c) => c[0])).toEqual(['fleet-b']);
    release();
    await flush();
    // The dropped run sent neither read, and its queued Refresh never ran.
    expect(api.status.mock.calls.map((c) => c[0])).toEqual(['fleet-b']);
    expect(api.access.mock.calls.map((c) => c[0])).toEqual(['sample-fleet', 'fleet-b']);
    // Back on the first fleet: a new read, not the old one's leftovers.
    await m.render(1, 'sample-fleet');
    await flush();
    expect(api.status.mock.calls.map((c) => c[0])).toEqual(['fleet-b', 'sample-fleet']);
    expect(m.marks()).toEqual(['ok', 'ok']);
    m.root.unmount();
  });

  it('another fleet’s shared answers go when the fleet changes', async () => {
    const m = await mount();
    await m.render(0, 'fleet-b');
    await flush();
    await m.render(0, 'sample-fleet');
    await flush();
    expect(api.status.mock.calls.map((c) => c[0])).toEqual(['sample-fleet', 'fleet-b', 'sample-fleet']);
    m.root.unmount();
  });
});

describe('the popover', () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, POPOVER_CLOSE_MS + 30)); });
  async function shown(v: 'cards' | 'table', state: 'ok' | 'failed' | 'new-agent' = 'ok', ids = IDS) {
    const shell = document.createElement('div');
    shell.className = 'wr-shell';
    document.body.appendChild(shell);
    const root = createRoot(shell);
    await act(async () => { root.render(h(HomeView, { report: reportOf(ids), agents: agentsOf(ids), changes: [], today: { calls: 0, costUsd: 0 }, failing: false, view: v, onViewChange: () => {}, liveFeed: null, readiness: sampleReadiness(ids, state) })); });
    const marks = [...shell.querySelectorAll<HTMLElement>('[data-readiness]')];
    const markOf = (id: string) => marks.find((mk) => mk.closest('.wr-agent-card, tr')!.querySelector('.wr-agent-card__name, .wr-home-table__name')!.textContent === id)!;
    const pop = () => shell.querySelector<HTMLElement>('[data-readiness-popover]');
    const lines = () => [...pop()!.children].map((c) => c.textContent);
    return { shell, root, marks, markOf, pop, lines };
  }
  const over = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
  const out = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); });
  /** A press with this kind of pointer; says whether the mark stopped it from following its link. */
  async function press(el: Element, pointerType: 'mouse' | 'touch') {
    let stopped = false;
    const watch = (e: Event) => { stopped = e.defaultPrevented; e.preventDefault(); };
    document.addEventListener('click', watch);
    await act(async () => {
      const down = new MouseEvent('pointerdown', { bubbles: true });
      Object.defineProperty(down, 'pointerType', { value: pointerType });
      el.dispatchEvent(down);
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    document.removeEventListener('click', watch);
    return stopped;
  }
  const tab = (el: Element, shiftKey = false) => { const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(e); }); return e.defaultPrevented; };

  for (const v of ['cards', 'table'] as const) {
    it(`${v}: hover opens it with the status, why, Your risk and both links; leaving closes it`, async () => {
      const m = await shown(v);
      expect(m.pop()).toBeNull();
      await over(m.marks[0]);
      expect(m.lines()).toEqual(['Failing', '1 setting didn’t pass', 'Your risk: High', 'Open review →Open in Data and Risk →']);
      expect([...m.pop()!.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/agents/agent-01?view=review&pack=insurance', '/data-risk?agent=agent-01']);
      // The mark's name says it all once: the popover is not read out again as its description.
      expect(m.marks[0].hasAttribute('aria-describedby')).toBe(false);
      expect(m.marks[0].querySelector('[title]')).toBeNull();
      await out(m.marks[0]);
      await settle();
      expect(m.pop()).toBeNull();
      m.root.unmount();
    });
  }

  it('can be hovered: it stays open while the pointer crosses onto it and is over it', async () => {
    const m = await shown('cards');
    await over(m.marks[0]);
    await out(m.marks[0]);
    await over(m.pop()!);
    await settle();
    expect(m.pop()).not.toBeNull();
    await out(m.pop()!);
    await settle();
    expect(m.pop()).toBeNull();
    m.root.unmount();
  });

  it('keyboard focus opens it; the pointer leaving does not close it while the mark has focus; Esc and blur do', async () => {
    const m = await shown('cards');
    const mark = m.markOf('agent-02');
    await act(async () => { mark.focus(); });
    expect(m.pop()!.textContent).toContain('Your risk: Medium');
    await over(mark);
    await out(mark);
    await settle();
    expect(m.pop()).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(m.pop()).toBeNull();
    await act(async () => { mark.blur(); });
    await act(async () => { mark.focus(); });
    expect(m.pop()).not.toBeNull();
    await act(async () => { mark.blur(); });
    await settle();
    expect(m.pop()).toBeNull();
    m.root.unmount();
  });

  it('Tab goes from the mark into its links, back to the mark past the last one, and then on', async () => {
    const m = await shown('cards');
    await act(async () => { m.marks[0].focus(); });
    expect(tab(m.marks[0])).toBe(true);
    const links = [...m.pop()!.querySelectorAll('a')];
    expect(document.activeElement).toBe(links[0]);
    // Focus inside keeps it open.
    await settle();
    expect(m.pop()).not.toBeNull();
    // Between its links Tab is the browser's own; past the last it returns to the mark.
    expect(tab(links[0])).toBe(false);
    await act(async () => { links[1].focus(); });
    expect(tab(links[1])).toBe(true);
    expect(document.activeElement).toBe(m.marks[0]);
    // From the mark, the next Tab leaves it; Shift+Tab from the first link also returns.
    expect(tab(m.marks[0])).toBe(false);
    await act(async () => { links[0].focus(); });
    expect(tab(links[0], true)).toBe(true);
    expect(document.activeElement).toBe(m.marks[0]);
    // Esc from inside closes it and keeps focus on the mark.
    await act(async () => { links[0].focus(); });
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(m.pop()).toBeNull();
    expect(document.activeElement).toBe(m.marks[0]);
    m.root.unmount();
  });

  it('a mouse click on the mark goes straight to the review', async () => {
    const m = await shown('cards');
    await over(m.marks[0]);
    expect(await press(m.marks[0], 'mouse')).toBe(false);
    // Not pinned: it closes once the pointer leaves.
    await out(m.marks[0]);
    await settle();
    expect(m.pop()).toBeNull();
    m.root.unmount();
  });

  it('on a touch screen the first tap opens it instead of leaving; a second tap, or its links, go on; a tap elsewhere closes it', async () => {
    const m = await shown('cards');
    expect(await press(m.marks[0], 'touch')).toBe(true);
    expect(m.lines()[0]).toBe('Failing');
    // It stays: there is no pointer to keep over it.
    await settle();
    expect(m.pop()).not.toBeNull();
    // A tap inside it is not a tap elsewhere, and its links are plain links.
    await act(async () => { m.pop()!.querySelector('a')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(m.pop()).not.toBeNull();
    expect(await press(m.marks[0], 'touch')).toBe(false);
    await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(m.pop()).toBeNull();
    // Closed, the next tap opens it again.
    expect(await press(m.marks[0], 'touch')).toBe(true);
    expect(m.pop()).not.toBeNull();
    m.root.unmount();
  });

  it('a mark with no review to open is a button: pressing it opens and closes the popover, which still links to Data and Risk', async () => {
    const m = await shown('cards', 'new-agent');
    const last = m.marks.at(-1)!;
    expect(last.tagName).toBe('BUTTON');
    await press(last, 'mouse');
    expect(m.lines()).toEqual(['Unknown', 'No result for this agent yet.', 'Your risk: Not rated', 'Open in Data and Risk →']);
    expect(m.pop()!.querySelector('a')!.getAttribute('href')).toBe('/data-risk?agent=agent-10');
    await press(last, 'mouse');
    expect(m.pop()).toBeNull();
    m.root.unmount();
  });

  it('stays open and follows the mark when the page scrolls', async () => {
    const m = await shown('cards');
    await act(async () => { m.marks[0].focus(); });
    await act(async () => { window.dispatchEvent(new Event('scroll')); });
    expect(m.pop()).not.toBeNull();
    m.root.unmount();
  });

  it('a failed read: Unknown with its reason, no Your risk, and no review link', async () => {
    const m = await shown('cards', 'failed');
    await act(async () => { m.marks[0].focus(); });
    expect(m.lines()).toEqual(['Unknown', 'Compliance checks couldn’t be read. Press Refresh to try again.', 'Open in Data and Risk →']);
    m.root.unmount();
  });

  it('one popover at a time, and none at rest, in a fleet of 1,000: on the page shown and after paging to the last', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `agent-${String(i).padStart(4, '0')}`);
    const m = await shown('table', 'ok', ids);
    // A page of marks, not the fleet's.
    expect(m.marks).toHaveLength(12);
    expect(m.shell.querySelectorAll('[data-readiness-popover]')).toHaveLength(0);
    await over(m.marks[0]);
    await out(m.marks[0]);
    await over(m.marks[11]);
    await settle();
    expect(m.shell.querySelectorAll('[data-readiness-popover]')).toHaveLength(1);
    const nameOf = (mk: Element) => mk.closest('tr')!.querySelector('.wr-home-table__name')!.textContent;
    expect(m.pop()!.querySelector('a')!.getAttribute('href')).toContain(`/agents/${nameOf(m.marks[11])}?`);
    await out(m.marks[11]);
    await settle();
    // The last page: its four marks, still one popover at a time.
    await act(async () => { m.shell.querySelector<HTMLElement>('[data-pager-button="last"]')!.click(); });
    const last = [...m.shell.querySelectorAll<HTMLElement>('tbody [data-readiness]')];
    expect(last).toHaveLength(4);
    expect(m.shell.querySelectorAll('[data-readiness-popover]')).toHaveLength(0);
    await over(last[0]);
    await out(last[0]);
    await over(last[3]);
    await settle();
    expect(m.shell.querySelectorAll('[data-readiness-popover]')).toHaveLength(1);
    expect(m.pop()!.querySelector('a')!.getAttribute('href')).toContain(`/agents/${nameOf(last[3])}?`);
    m.root.unmount();
  });
});

describe('the key under the table', () => {
  it('names each shape’s statuses, in table view, only while the column shows', () => {
    const key = (html: string) => dom(html).querySelector('[data-checks-key]');
    const items = [...key(view(sampleReadiness(IDS, 'ok'), 'table'))!.querySelectorAll('li')];
    expect(items.map((li) => li.textContent)).toEqual(['Failing', 'Needs setup, Needs review, Passing with exceptions', 'Passing', 'Not signed off, Not checked, Unknown']);
    expect(items.map((li) => li.querySelector('svg')?.getAttribute('data-shape'))).toEqual(['bad', 'warn', 'ok', 'muted']);
    expect(key(view({ kind: 'loading' }, 'table'))).not.toBeNull();
    expect(key(view(sampleReadiness(IDS, 'ok'), 'cards'))).toBeNull();
    expect(key(view(undefined, 'table'))).toBeNull();
    expect(key(view(sampleReadiness(IDS, 'free'), 'table'))).toBeNull();
  });
});

describe('1,000 agents', () => {
  it('12 cards or rows a page, each with its mark: page 1, a page reached by the attention line, and the last', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `agent-${String(i).padStart(4, '0')}`);
    const r = sampleReadiness(ids, 'ok');
    for (const v of ['cards', 'table'] as const) {
      const shell = document.createElement('div');
      document.body.appendChild(shell);
      const root = createRoot(shell);
      await act(async () => { root.render(h(HomeView, { report: reportOf(ids), agents: agentsOf(ids), changes: [], today: { calls: 0, costUsd: 0 }, failing: false, view: v, onViewChange: () => {}, liveFeed: null, readiness: r })); });
      const check = (n: number) => {
        const items = [...shell.querySelectorAll(v === 'cards' ? '.wr-agent-card' : 'tbody tr')];
        expect(items).toHaveLength(n);
        for (const it of items) {
          expect(it.querySelectorAll('[data-readiness="ok"]')).toHaveLength(1);
          expect(it.querySelector('[data-readiness]')!.getAttribute('aria-label')).toMatch(/^Compliance checks: /);
          if (v === 'table') expect(it.querySelectorAll('td')).toHaveLength(9);
        }
      };
      const range = () => shell.querySelector('[data-pager-range]')!.textContent;
      check(12);
      expect(range()).toBe('1–12 of 1,000');
      await act(async () => { shell.querySelector<HTMLElement>('[data-pager-jump]')!.click(); });
      expect(range()).toBe('13–24 of 1,000');
      check(12);
      await act(async () => { shell.querySelector<HTMLElement>('[data-pager-button="last"]')!.click(); });
      expect(range()).toBe('997–1,000 of 1,000');
      check(4);
      act(() => root.unmount());
      shell.remove();
    }
  });

  it('the pages of the sorted fleet hold every agent exactly once', () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `agent-${String(i).padStart(4, '0')}`);
    const sorted = shownAgents(agentsOf(ids), {}, '', 'attention', failingAgents(sampleReadiness(ids, 'ok')));
    const seen = Array.from({ length: 84 }, (_, p) => pageOf(sorted, p, AGENTS_PER_PAGE).rows.map((a) => a.agentId)).flat();
    expect(seen).toHaveLength(1000);
    expect(new Set(seen)).toEqual(new Set(ids));
  });
});

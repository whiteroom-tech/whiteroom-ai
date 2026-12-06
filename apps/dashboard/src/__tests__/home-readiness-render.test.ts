// @vitest-environment happy-dom
// Overview's Readiness line on screen (Rev 8 section 4.3, section 11 for step
// 8): the card line and the table's three columns, and the reads behind them
// kept apart from the page's 30-second refresh. The engine and the two server
// reads are mocked. All agents, people and ids are made up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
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
}));

const { HOME_POLL_MS, HomeContent, HomeView } = await import('@/components/home/HomeContent');
const { forgetPacks } = await import('@/hooks/usePacks');
const { forgetReadiness } = await import('@/hooks/useHomeReadiness');
const { sampleReadiness } = await import('@/app/dev/home/readiness-sample');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
const { READINESS_REREAD_MS, READINESS_SHARED_MS, READINESS_WAIT_MS } = await import('@/lib/home-readiness');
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
const cardsOf = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return [...el.querySelectorAll('.wr-agent-card')].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ')); };
const headOf = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return [...el.querySelectorAll('thead th')].map((c) => c.textContent ?? ''); };
const rowsOf = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return [...el.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent ?? '')); };
const BANNED = /Compliant|Certified|Assessed|Industry checks|industry checks|Suggested/;

describe('the card line', () => {
  it('reads "Owner · Your riskCompliance checks", one status word per agent', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'ok')));
    expect(cards[0]).toContain('Owner: Dana Okafor · Your risk: HighCompliance checks: Failing');
    expect(cards[1]).toContain('Owner: Priya Raman · Your risk: MediumCompliance checks: Needs setup');
    expect(cards[2]).toContain('Your risk: LowCompliance checks: Needs review');
    expect(cards[3]).toContain('Your risk: Not ratedCompliance checks: Unknown');
    expect(cards[4]).toContain('Owner: You, the owner · Your risk: Not ratedCompliance checks: Not checked');
    expect(cards[5]).toContain('Compliance checks: Not signed off');
    expect(cards[6]).toContain('Owner: Marcus Oyelaran-Whitfield, no longer eligible · Your risk: MediumCompliance checks: Passing with exceptions');
    expect(cards[7]).toContain('Compliance checks: Passing');
  });

  it('keeps how the agent is running on every card, whatever the reads did', () => {
    const before = cardsOf(view(undefined));
    for (const state of ['ok', 'loading', 'failed', 'checks-failed', 'risk-failed', 'old', 'cut', 'new-agent', 'off', 'free', 'reviewer'] as const) {
      const cards = cardsOf(view(sampleReadiness(IDS, state)));
      expect(cards).toHaveLength(IDS.length);
      // Everything the card said before is still its first words: name, status, last run.
      cards.forEach((c, i) => expect(c.startsWith(before[i])).toBe(true));
      expect(cards[0]).toContain('Waiting');
      expect(cards[0]).toContain('Last run #4 · 6 tasks');
    }
  });

  it('no line when checks are off, on a Free plan, or for a reviewer', () => {
    const before = view(undefined);
    for (const state of ['off', 'free', 'reviewer'] as const) expect(view(sampleReadiness(IDS, state))).toBe(before);
    expect(textOf(before)).not.toContain('Owner:');
  });

  it('while the reads are out the line holds its place and says so', () => {
    const cards = cardsOf(view({ kind: 'loading' }));
    expect(cards.every((c) => c.endsWith('Loading owner and checks…'))).toBe(true);
  });

  it('both reads failed: Owner "Not checked", Your risk hidden, status Unknown', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'failed')));
    expect(cards.every((c) => c.endsWith('Owner: Not checkedCompliance checks: Unknown'))).toBe(true);
  });

  it('the register read failed: Your risk is hidden, the rest shows', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'risk-failed')));
    expect(cards[0]).toContain('Owner: Dana OkaforCompliance checks: Failing');
    expect(cards.join(' ')).not.toContain('Your risk');
  });

  it('an older engine: every status Unknown, owner and risk still shown', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'old')));
    expect(cards.every((c) => c.endsWith('Compliance checks: Unknown'))).toBe(true);
    expect(cards[0]).toContain('Owner: Dana Okafor · Your risk: High');
  });

  it('the status opens the agent’s review, with its reason on hover; an agent the read doesn’t hold has no link', () => {
    const html = view(sampleReadiness(IDS, 'new-agent'));
    expect(html).toContain('href="/agents/agent-01?view=review&amp;pack=insurance"');
    expect(html).toContain('title="1 setting didn’t pass"');
    expect(html).not.toContain('href="/agents/agent-10?view=review');
    // Owner and Your risk open the agent on Data and Risk.
    expect(html.match(/href="\/data-risk\?agent=agent-01"/g)).toHaveLength(2);
  });

  it('never says the words the spec rules out', () => {
    for (const state of ['ok', 'failed', 'old', 'cut'] as const) for (const v of ['cards', 'table'] as const) {
      expect(textOf(view(sampleReadiness(IDS, state), v))).not.toMatch(BANNED);
    }
  });
});

describe('the table', () => {
  const EIGHT = ['Agent', 'Status', 'Last run', 'Input sent', 'Input saved, est.', 'Rule activity', 'Score', 'Actions'];

  it('adds Owner, Your risk and Compliance checks after Score, before Actions', () => {
    expect(headOf(view(undefined, 'table'))).toEqual(EIGHT);
    expect(headOf(view(sampleReadiness(IDS, 'ok'), 'table'))).toEqual([...EIGHT.slice(0, 7), 'Owner', 'Your risk', 'Compliance checks', 'Actions']);
    const rows = rowsOf(view(sampleReadiness(IDS, 'ok'), 'table'));
    expect(rows[0].slice(7)).toEqual(['Dana Okafor', 'High', 'Failing', '']);
    expect(rows[4].slice(7)).toEqual(['You, the owner', 'Not rated', 'Not checked', '']);
  });

  it('keeps the eight columns and their cells as they were', () => {
    const before = rowsOf(view(undefined, 'table'));
    for (const state of ['ok', 'loading', 'failed', 'risk-failed', 'old'] as const) {
      const rows = rowsOf(view(sampleReadiness(IDS, state), 'table'));
      rows.forEach((r, i) => { expect(r.slice(0, 7)).toEqual(before[i].slice(0, 7)); expect(r.at(-1)).toBe(before[i].at(-1)); });
    }
    for (const state of ['off', 'free', 'reviewer'] as const) expect(view(sampleReadiness(IDS, state), 'table')).toBe(view(undefined, 'table'));
  });

  it('drops the Your risk column when its read failed, and waits with "…" while loading', () => {
    expect(headOf(view(sampleReadiness(IDS, 'risk-failed'), 'table')).slice(7)).toEqual(['Owner', 'Compliance checks', 'Actions']);
    expect(rowsOf(view(sampleReadiness(IDS, 'failed'), 'table'))[0].slice(7)).toEqual(['Not checked', 'Unknown', '']);
    expect(rowsOf(view({ kind: 'loading' }, 'table'))[0].slice(7)).toEqual(['…', '…', '…', '']);
  });
});

// The live page: the reads behind the line, beside the 30-second poll.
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
  const cards = () => [...el.querySelectorAll('.wr-agent-card')].map((c) => (c.textContent ?? '').replace(/\s+/g, ' '));
  const html = () => el.innerHTML;
  const lines = () => [...el.querySelectorAll('[data-readiness]')].map((c) => c.getAttribute('data-readiness'));
  const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };
  return { root, render, cards, html, lines, advance };
}

describe('the reads, apart from the 30-second refresh', () => {
  it('go once when the page opens: one status read with the sign-off summary, one register summary, none per agent', async () => {
    const m = await mount();
    expect(api.access.mock.calls).toEqual([['sample-fleet']]);
    expect(api.status.mock.calls).toEqual([['sample-fleet', 'insurance']]);
    expect(api.summary.mock.calls).toEqual([['sample-fleet']]);
    expect(m.cards()[0]).toContain('Owner: Dana Okafor · Your risk: HighCompliance checks: Unknown');
    expect(m.cards()[1]).toContain('Owner: Priya Raman · Your risk: Not rated');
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

  it('a read that never answers: the cards and the poll go on, and the line gives up after its wait', async () => {
    api.status.mockImplementation(() => new Promise(() => {}));
    api.summary.mockImplementation(() => new Promise(() => {}));
    const m = await mount();
    expect(m.cards()).toHaveLength(2);
    expect(m.cards()[0]).toContain('claims-intake');
    expect(m.cards()[0]).toContain('Waiting');
    expect(m.cards()[0]).toContain('Loading owner and checks…');
    // An agent starts working: the 30-second poll still shows it while the reads hang.
    const reports = api.report.mock.calls.length;
    api.report.mockImplementation(async (f: string) => ({ ...reportOf(api.ids, f), agentDetails: agentsOf(api.ids).map((a) => ({ ...a, status: 'working' })) }));
    await m.advance(HOME_POLL_MS);
    expect(api.report.mock.calls.length).toBe(reports + 1);
    expect(m.cards()[0]).toContain('Working');
    await m.advance(READINESS_WAIT_MS);
    expect(m.cards()[0]).toContain('Owner: Not checkedCompliance checks: Unknown');
    expect(m.cards()[0]).toContain('Working');
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('reads that throw or are refused as errors: the cards stay, the line says what it can', async () => {
    api.status.mockRejectedValue(new Error('down'));
    api.summary.mockResolvedValue({ ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' });
    const m = await mount();
    expect(m.cards()[0]).toContain('Waiting');
    expect(m.cards()[0]).toContain('Owner: Not checkedCompliance checks: Unknown');
    // Not asked again on the timer after failing.
    await m.advance(HOME_POLL_MS * 4);
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('a failed page refresh doesn’t touch the line, and a failed line read doesn’t touch the page', async () => {
    const m = await mount();
    api.report.mockRejectedValue(new Error('engine down'));
    await m.advance(HOME_POLL_MS);
    expect(m.cards()[0]).toContain('Owner: Dana Okafor · Your risk: High');
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('a Refresh whose reads fail keeps the last good values', async () => {
    const m = await mount();
    api.status.mockRejectedValue(new Error('down'));
    api.summary.mockRejectedValue(new Error('down'));
    await m.render(1);
    await flush();
    expect(m.cards()[0]).toContain('Owner: Dana Okafor · Your risk: High');
    m.root.unmount();
  });

  it('a reply naming another fleet is never shown', async () => {
    api.status.mockImplementation(async () => sampleSignoff('other-fleet'));
    api.summary.mockImplementation(async () => ({ ...sampleRows(), fleetId: 'other-fleet' }));
    const m = await mount();
    expect(m.cards()[0]).toContain('Owner: Not checkedCompliance checks: Unknown');
    expect(m.cards().join(' ')).not.toContain('Dana Okafor');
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

  it('not the owner, pack off, not offered, an older engine or a failed packs read: no line and no reads', async () => {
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
      expect(m.cards().join(' ')).not.toMatch(/Owner:|Loading owner/);
      expect(api.status).not.toHaveBeenCalled();
      expect(api.summary).not.toHaveBeenCalled();
      m.root.unmount();
      vi.useRealTimers();
    }
  });

  it('the check passes but a read then says it isn’t the owner’s: the line goes, the cards stay', async () => {
    api.summary.mockResolvedValue({ ok: false, kind: 'reviewer', error: 'x' });
    api.status.mockImplementation(async (f: string) => ({ ...sampleSignoff(f), reviewer: true }));
    const m = await mount();
    expect(m.cards()).toHaveLength(2);
    expect(m.cards().join(' ')).not.toMatch(/Owner:|Dana Okafor/);
    m.root.unmount();
  });

  it('a new agent that appears soon after the page opens is read for five minutes after that read, not left Unknown', async () => {
    const m = await mount();
    // 30 seconds in, one new agent: no reread yet.
    api.ids = ['claims-intake', 'policy-service', 'brand-new'];
    await m.advance(HOME_POLL_MS);
    expect(m.cards()).toHaveLength(3);
    expect(m.cards()[0]).toContain('brand-new');
    expect(m.cards()[0]).toContain('Compliance checks: Unknown');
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

  it('a Free fleet with a pack on sends neither read and never shows the loading line', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.access.mockImplementation(async () => { await gate; return { ok: false, kind: 'plan', error: 'x' }; });
    const m = await mount();
    // The plan check is still out: no line yet, not even its loading words.
    expect(m.cards()).toHaveLength(2);
    expect(m.html()).not.toMatch(/Loading owner|data-readiness|Owner:/);
    release();
    await flush();
    expect(m.html()).not.toMatch(/Loading owner|data-readiness|Owner:/);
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
      expect(m.html()).not.toMatch(/Loading owner|data-readiness/);
      expect(api.status).not.toHaveBeenCalled();
      m.root.unmount();
      vi.useRealTimers();
    }
  });

  it('once the plan check passes the line is there, in its final place, while the reads are out', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    api.status.mockImplementation(async (f: string) => { await gate; return sampleSignoff(f); });
    const m = await mount();
    expect(m.cards()[0]).toContain('Loading owner and checks…');
    expect(m.lines()).toEqual(['loading', 'loading']);
    release();
    await flush();
    // The same element, now with its values: one block per card before and after.
    expect(m.lines()).toEqual(['ok', 'ok']);
    m.root.unmount();
  });

  it('coming back to Overview within a minute sends nothing and shows the line at once; Refresh reads again', async () => {
    const m = await mount();
    m.root.unmount();
    await act(async () => { vi.advanceTimersByTime(READINESS_SHARED_MS - 5_000); });
    const back = await mount();
    expect(back.cards()[0]).toContain('Owner: Dana Okafor · Your risk: High');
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
    expect(m.cards()[0]).toContain('Owner: Not checked');
    m.root.unmount();
    const back = await mount();
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(back.cards()[0]).toContain('Owner: Dana Okafor');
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
    expect(m.lines()).toEqual(['ok', 'ok']);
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

describe('the owner’s words are never cut away', () => {
  it('", no longer eligible" and "You, the owner" sit outside the part that shortens', () => {
    const el = document.createElement('div');
    el.innerHTML = view(sampleReadiness(IDS, 'ok'));
    const spans = [...el.querySelectorAll('.wr-agent-card [data-readiness] span')].filter((x) => x.children.length === 0);
    const of = (text: string) => spans.find((x) => x.textContent === text);
    // The name and its reason are two elements; only the name's may shorten.
    const note = of(', no longer eligible'); const you = of('You, the owner');
    const name = note?.previousElementSibling;
    expect(name?.textContent).toBe('Marcus Oyelaran-Whitfield');
    expect(you).toBeTruthy();
    // The reason and "You, the owner" share the class that never shortens; the name has its own.
    expect(name!.className).not.toBe(note!.className);
    expect(you!.className).not.toBe(name!.className);
    // The full owner text is on the link, which opens Data and Risk on a tap.
    expect(name!.closest('a')?.getAttribute('href')).toBe('/data-risk?agent=agent-07');
    expect(name!.closest('a')?.getAttribute('title')).toBe('Marcus Oyelaran-Whitfield, no longer eligible');
  });
});

describe('1,000 agents', () => {
  it('renders every card and row from the two reads', () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `agent-${String(i).padStart(4, '0')}`);
    const r = sampleReadiness(ids, 'ok');
    expect(cardsOf(view(r, 'cards', ids)).filter((c) => c.includes('Compliance checks:'))).toHaveLength(1000);
    expect(rowsOf(view(r, 'table', ids)).every((row) => row.length === 11)).toBe(true);
  });
});

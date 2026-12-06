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

const api = vi.hoisted(() => ({ report: vi.fn(), packs: vi.fn(), status: vi.fn(), summary: vi.fn(), ids: ['claims-intake', 'policy-service'] as string[], fleet: 'sample-fleet' }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: api.status }));
vi.mock('@/lib/agent-register-actions', () => ({ loadFleetRegisterSummary: api.summary }));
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
const { sampleReadiness } = await import('@/app/dev/home/readiness-sample');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
const { READINESS_REREAD_MS, READINESS_WAIT_MS } = await import('@/lib/home-readiness');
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
  it('reads "Owner · Your risk · Compliance checks", one status word per agent', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'ok')));
    expect(cards[0]).toContain('Owner: Dana Okafor · Your risk: High · Compliance checks: Failing');
    expect(cards[1]).toContain('Owner: Priya Raman · Your risk: Medium · Compliance checks: Needs setup');
    expect(cards[2]).toContain('Your risk: Low · Compliance checks: Needs review');
    expect(cards[3]).toContain('Your risk: Not rated · Compliance checks: Unknown');
    expect(cards[4]).toContain('Owner: You, the owner · Your risk: Not rated · Compliance checks: Not checked');
    expect(cards[5]).toContain('Compliance checks: Not signed off');
    expect(cards[6]).toContain('Owner: Marcus Oyelaran-Whitfield, no longer eligible · Your risk: Medium · Compliance checks: Passing with exceptions');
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
    expect(cards.every((c) => c.endsWith('Owner: Not checked · Compliance checks: Unknown'))).toBe(true);
  });

  it('the register read failed: Your risk is hidden, the rest shows', () => {
    const cards = cardsOf(view(sampleReadiness(IDS, 'risk-failed')));
    expect(cards[0]).toContain('Owner: Dana Okafor · Compliance checks: Failing');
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
    // Data and Risk has no route on this branch: Owner and Your risk are plain text, never a dead link.
    expect(html).not.toContain('data-risk');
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

afterEach(() => { vi.useRealTimers(); for (const f of Object.values(api)) if (typeof f === 'function') f.mockReset(); api.ids = ['claims-intake', 'policy-service']; api.fleet = 'sample-fleet'; forgetPacks(); document.body.innerHTML = ''; });

async function mount(fleetId = 'sample-fleet') {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  api.report.mockImplementation(async (f: string) => reportOf(api.ids, f));
  if (!api.packs.getMockImplementation()) api.packs.mockImplementation(async (f: string) => ({ ...SAMPLE_PACKS, fleetId: f }));
  if (!api.status.getMockImplementation()) api.status.mockImplementation(async (f: string) => sampleSignoff(f));
  if (!api.summary.getMockImplementation()) api.summary.mockImplementation(async (f: string) => ({ ...sampleRows(), fleetId: f }));
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const render = (refreshSignal: number, fleet = fleetId) => act(async () => { root.render(h(HomeContent, { fleetId: fleet, authKey: 'k', refreshSignal })); });
  await render(0);
  await flush();
  const cards = () => [...el.querySelectorAll('.wr-agent-card')].map((c) => (c.textContent ?? '').replace(/\s+/g, ' '));
  const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };
  return { root, render, cards, advance };
}

describe('the reads, apart from the 30-second refresh', () => {
  it('go once when the page opens: one status read with the sign-off summary, one register summary, none per agent', async () => {
    const m = await mount();
    expect(api.status.mock.calls).toEqual([['sample-fleet', 'insurance', undefined, true]]);
    expect(api.summary.mock.calls).toEqual([['sample-fleet']]);
    expect(m.cards()[0]).toContain('Owner: Dana Okafor · Your risk: High · Compliance checks: Unknown');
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
    expect(m.cards()[0]).toContain('Owner: Not checked · Compliance checks: Unknown');
    expect(m.cards()[0]).toContain('Working');
    expect(api.status).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('reads that throw or are refused as errors: the cards stay, the line says what it can', async () => {
    api.status.mockRejectedValue(new Error('down'));
    api.summary.mockResolvedValue({ ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' });
    const m = await mount();
    expect(m.cards()[0]).toContain('Waiting');
    expect(m.cards()[0]).toContain('Owner: Not checked · Compliance checks: Unknown');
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
    expect(m.cards()[0]).toContain('Owner: Not checked · Compliance checks: Unknown');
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

  it('a Free plan or a reviewer, as the server says it: the line goes, the cards stay', async () => {
    api.summary.mockResolvedValue({ ok: false, kind: 'plan', error: 'x' });
    api.status.mockResolvedValue({ ok: false, kind: 'plan', error: 'x' });
    const free = await mount();
    expect(free.cards()).toHaveLength(2);
    expect(free.cards().join(' ')).not.toMatch(/Owner:|Loading owner/);
    free.root.unmount();
    vi.useRealTimers();
    forgetPacks();
    api.summary.mockResolvedValue({ ok: false, kind: 'reviewer', error: 'x' });
    api.status.mockImplementation(async (f: string) => ({ ...sampleSignoff(f), reviewer: true }));
    const reviewer = await mount();
    expect(reviewer.cards().join(' ')).not.toMatch(/Owner:|Dana Okafor/);
    reviewer.root.unmount();
  });

  it('a new agent the last read didn’t hold asks again, but not within five minutes of it', async () => {
    const m = await mount();
    api.ids = ['claims-intake', 'policy-service', 'brand-new'];
    await m.advance(HOME_POLL_MS);
    expect(m.cards()).toHaveLength(3);
    expect(api.status).toHaveBeenCalledTimes(1);
    api.ids = [...api.ids, 'newer-still'];
    await m.advance(READINESS_REREAD_MS);
    expect(api.status).toHaveBeenCalledTimes(2);
    m.root.unmount();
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

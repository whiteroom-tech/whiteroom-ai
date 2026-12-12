// @vitest-environment happy-dom
// Agent page after the engine was away: the first status poll that works again reads recent runs, runs per day and
// the last 7 days once more if they failed, so the page doesn't keep "Couldn't load" until a reload. If that read
// fails too, the page says so until a reload; a later outage allows one more try.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/agents/scout' }));
const api = vi.hoisted(() => ({ watch: vi.fn(), log: vi.fn(), runs: vi.fn(), days: vi.fn(), audit: vi.fn(), scores: vi.fn(), rules: vi.fn(), agent: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  checkWatch: api.watch,
  auditLog: api.log,
  listRuns: api.runs,
  runDays: api.days,
  getDiagnosis: async () => { throw new Error('off'); },
  auditSummary: api.audit, performanceAgentScores: api.scores, ruleActions: api.rules, performanceAgent: api.agent,
}));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: async () => [] }));
vi.mock('@/components/agent/RulesOnAgent', () => ({ RulesOnAgent: () => null }));
vi.mock('@/components/citadel/PageChrome', async () => {
  const { createElement } = await import('react');
  return { PageHeader: ({ children }: { children?: React.ReactNode }) => createElement('header', null, children), LiveStatus: () => null };
});

import { AgentDetail } from '@/components/agent/AgentDetail';
import type { RunSummary } from '@/lib/whiteroom/types';

const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };
const run = (shift: number): RunSummary => ({ runId: `scout~${shift}`, agentId: 'scout', shift, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), lengthSeconds: 60, calls: 6, failedCalls: 0, blockedCalls: 0, wouldActCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 6, checked: 6 }, flags: [] });
const idle = { status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 10, minutesWorked: 1 } };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SCORES = { fleetId: 'f1', period: { start: '', end: '' }, agents: [{ agentId: 'scout', calls: 3, completeRate: 100, costDiligence: null, speedScore: 90, score: 10 }] };
const AUDIT = { fleetId: 'f1', savingsBuckets: [{ day: today(), agent: 'scout', used: 1000, tasks: 1, handovers: 0, handoverSaved: 0, offloadSaved: 3000 }], governance: { blocks: 0, wouldBlocks: 0, byAgent: {}, byRule: {} } };
const RULES = { fleetId: 'f1', totals: { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 }, byAgent: {} };
const CALLS = { fleetId: 'f1', agentId: 'scout', period: { start: '', end: '' }, hourly: [], totals: { calls: 3, costMicros: 0, inputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 } };
const down = () => Promise.reject(new Error('502'));

/** The engine answers everything. */
function engineUp() {
  api.watch.mockResolvedValue(idle);
  api.runs.mockResolvedValue({ runs: [run(4)] });
  api.days.mockResolvedValue({ fleetId: 'f1', days: [{ day: today(), runs: 1, flagged: 0 }] });
  api.audit.mockResolvedValue(AUDIT); api.scores.mockResolvedValue(SCORES); api.rules.mockResolvedValue(RULES); api.agent.mockResolvedValue(CALLS);
}
/** Every read but the status poll fails (the page's first poll got through just before the engine went away). */
function readsDown() {
  api.runs.mockImplementation(down); api.days.mockImplementation(down);
  api.audit.mockImplementation(down); api.scores.mockImplementation(down); api.rules.mockImplementation(down); api.agent.mockImplementation(down);
}

async function mount() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(AgentDetail, { fleetId: 'f1', authKey: 'k', agentId: 'scout', from: 'home' })); });
  await flush();
  return { el, root };
}
const poll = async () => { await act(async () => { vi.advanceTimersByTime(10_000); }); await flush(); };
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.log.mockResolvedValue({ entries: [] });
  document.body.innerHTML = '';
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

describe('Agent page, after the engine was away', () => {
  it('reads the failed runs, days and week again on the first poll that works, once', async () => {
    api.watch.mockResolvedValue(idle);
    readsDown();
    const m = await mount();
    expect(text(m.el)).toContain('Couldn’t load recent runs. Reload to try again.');
    expect(m.el.querySelector('#agent-runs-button')?.textContent).toContain('Couldn’t load');
    expect(text(m.el)).not.toContain('Input saved75%');
    // The engine goes away: the status poll fails a few times.
    api.watch.mockImplementation(down);
    await poll(); await poll();
    expect(text(m.el)).toContain('Couldn’t refresh');
    expect(api.runs).toHaveBeenCalledTimes(1);
    // It comes back: the next poll that works reads each failed read once more.
    engineUp();
    await poll();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(api.days).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenCalledTimes(2);
    expect(text(m.el)).not.toContain('Couldn’t load');
    expect(text(m.el)).not.toContain('Couldn’t refresh');
    expect(m.el.querySelector('#agent-runs-button')?.textContent).toContain('Last run #4');
    expect(m.el.querySelectorAll('.wr-bars__col').length).toBeGreaterThan(0);
    expect(text(m.el)).toContain('Input saved75%');
    // Nothing failed now: later polls don't read them again.
    await poll(); await poll();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenCalledTimes(2);
    m.root.unmount();
  });

  it('keeps “Reload to try again” when the second read fails too, and tries no more until another outage', async () => {
    api.watch.mockResolvedValue(idle);
    readsDown();
    const m = await mount();
    // A poll works, and the reads fail again.
    await poll();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenCalledTimes(2);
    expect(text(m.el)).toContain('Couldn’t load recent runs. Reload to try again.');
    // Polls that work don't keep retrying.
    await poll(); await poll();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenCalledTimes(2);
    // The engine is away again, then back: one more try, which works.
    api.watch.mockImplementation(down);
    await poll();
    engineUp();
    await poll();
    expect(api.runs).toHaveBeenCalledTimes(3);
    expect(api.audit).toHaveBeenCalledTimes(3);
    expect(text(m.el)).not.toContain('Couldn’t load');
    m.root.unmount();
  });

  it('re-reads only what failed: runs per day alone, not the list or the week', async () => {
    engineUp();
    api.days.mockImplementationOnce(down);
    const m = await mount();
    expect(text(m.el)).toContain('Couldn’t load runs per day.');
    await poll();
    expect([api.runs.mock.calls.length, api.days.mock.calls.length, api.audit.mock.calls.length]).toEqual([1, 2, 1]);
    expect(text(m.el)).not.toContain('Couldn’t load runs per day.');
    m.root.unmount();
  });

  it('a flapping activity read never re-reads the others', async () => {
    api.watch.mockResolvedValue(idle);
    readsDown();
    const m = await mount();
    // The status read works every time; the activity read fails every other poll.
    let n = 0;
    api.log.mockImplementation(() => (n++ % 2 === 0 ? down() : Promise.resolve({ entries: [] })));
    await poll();
    expect([api.runs.mock.calls.length, api.days.mock.calls.length, api.audit.mock.calls.length]).toEqual([2, 2, 2]);
    for (let i = 0; i < 6; i++) await poll();
    // Still one try each, though "Couldn't refresh" came and went.
    expect([api.runs.mock.calls.length, api.days.mock.calls.length, api.audit.mock.calls.length]).toEqual([2, 2, 2]);
    expect(text(m.el)).toContain('Couldn’t load recent runs. Reload to try again.');
    m.root.unmount();
  });

  it('reads nothing again when nothing failed', async () => {
    engineUp();
    const m = await mount();
    api.watch.mockImplementation(down);
    await poll();
    api.watch.mockResolvedValue(idle);
    await poll();
    expect(api.runs).toHaveBeenCalledTimes(1);
    expect(api.days).toHaveBeenCalledTimes(1);
    expect(api.audit).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });
});

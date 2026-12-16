// @vitest-environment happy-dom
// Agent detail reads its recent runs once its status is known, links the Now
// card's run number to that run, and reads them again when the run changes.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Contact panel's server actions pull in Auth.js, which doesn't load here.
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/agents/scout' }));
const api = vi.hoisted(() => ({ watch: vi.fn(), runs: vi.fn(), days: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  checkWatch: api.watch,
  auditLog: async () => ({ entries: [] }),
  listRuns: api.runs,
  runDays: api.days,
  getDiagnosis: async () => { throw new Error('off'); },
}));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: async () => [] }));
vi.mock('@/components/agent/AgentWeekCard', () => ({ AgentWeekCard: () => null }));
vi.mock('@/components/agent/RulesOnAgent', () => ({ RulesOnAgent: () => null }));
vi.mock('@/components/citadel/PageChrome', async () => {
  const { createElement } = await import('react');
  return { PageHeader: ({ children }: { children?: React.ReactNode }) => createElement('header', null, children), LiveStatus: () => null };
});

import { AgentDetail } from '@/components/agent/AgentDetail';
import { WhiteRoomApiError } from '@/lib/whiteroom/client';
import type { RunSummary } from '@/lib/whiteroom/types';

const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const run = (shift: number): RunSummary => ({ runId: `scout~${shift}`, agentId: 'scout', shift, startedAt: '2026-10-24T20:45:00Z', endedAt: '2026-10-24T20:46:00Z', lengthSeconds: 60, calls: 6, failedCalls: 0, blockedCalls: 0, wouldActCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 6, checked: 6 }, flags: [] });
const idle = (n: number) => ({ status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: n, tasksCompleted: 6, tokensUsed: 10, minutesWorked: 1 } });

async function mount(onAuthError = vi.fn()) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(AgentDetail, { fleetId: 'f1', authKey: 'k', agentId: 'scout', from: 'home', onAuthError })); });
  await flush();
  return { el, root };
}

// An engine without run_days unless a test says otherwise: the card is the runs list, as before the chart.
beforeEach(() => { api.watch.mockReset(); api.runs.mockReset(); api.days.mockReset(); api.days.mockResolvedValue({ unsupported: true }); document.body.innerHTML = ''; vi.useRealTimers(); });

describe('Agent detail recent runs', () => {
  it('reads the runs once the status is in, and links the last run from the Now card', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [run(4)] });
    const m = await mount();
    expect(api.runs).toHaveBeenCalledTimes(1);
    expect(m.el.querySelector('#agent-now-panel a[href="/runs/scout~4"]')?.textContent).toBe('#4');
    // The Recent runs row says the newest run, and starts open.
    expect(m.el.querySelector('#agent-runs-button')?.textContent).toContain('Last run #4 · ');
    expect(m.el.querySelector('#agent-runs-button')?.getAttribute('aria-expanded')).toBe('true');
    m.root.unmount();
  });

  it('keeps a plain run number when the runs could not be read, and reads them again when the run changes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ runs: [run(5), run(4)] });
    const m = await mount();
    expect(m.el.textContent).toContain('Last run #4');
    expect(m.el.querySelector('a[href="/runs/scout~4"]')).toBeNull();
    expect(m.el.textContent).toContain('Couldn’t load recent runs.');
    expect(m.el.querySelector('#agent-runs-button')?.textContent).toContain('Couldn’t load');
    api.watch.mockResolvedValue(idle(5));
    await act(async () => { vi.advanceTimersByTime(10_500); });
    await flush();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(m.el.querySelector('#agent-now-panel a[href="/runs/scout~5"]')?.textContent).toBe('#5');
    m.root.unmount();
  });

  it('an expired session signs out instead of saying the runs failed', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockRejectedValue(new WhiteRoomApiError('Unauthorized', 401));
    const onAuthError = vi.fn();
    const m = await mount(onAuthError);
    expect(onAuthError).toHaveBeenCalledWith('Session expired. Please sign in again.');
    m.root.unmount();
  });
});

describe('Agent detail recent runs, when a run ends', () => {
  it('reads the runs again when the run in progress finishes, so it gets its link', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    api.watch.mockResolvedValue({ status: 'working', govV1: true, currentShift: { watchNumber: 8, tasksCompleted: 2, tokensUsed: 10, minutesWorked: 1 } });
    api.runs.mockResolvedValueOnce({ runs: [] }).mockResolvedValue({ runs: [run(8)] });
    const m = await mount();
    expect(m.el.textContent).toContain('Run #8');
    api.watch.mockResolvedValue(idle(8));
    await act(async () => { vi.advanceTimersByTime(10_500); });
    await flush();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(m.el.querySelector('#agent-now-panel a[href="/runs/scout~8"]')?.textContent).toBe('#8');
    m.root.unmount();
  });
});

describe('Agent detail runs per day', () => {
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const runAt = (shift: number, at: Date): RunSummary => ({ ...run(shift), startedAt: at.toISOString() });

  it('asks for this agent’s last 7 days beside the runs list, once, and draws a bar per day', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [runAt(4, new Date())] });
    api.days.mockResolvedValue({ fleetId: 'f1', days: [{ day: today(), runs: 1, flagged: 0 }] });
    const m = await mount();
    expect(api.days).toHaveBeenCalledTimes(1);
    const [fleet, q, key] = api.days.mock.calls[0];
    expect([fleet, q.agentId, q.toDay, key]).toEqual(['f1', 'scout', today(), 'k']);
    expect(m.el.querySelectorAll('.wr-bars__col')).toHaveLength(7);
    // The newest runs show under the bars, as before the chart; no day is picked to start with.
    expect(m.el.querySelector('.wr-bars__col.is-selected')).toBeNull();
    expect(m.el.querySelector('a[href="/runs/scout~4"].wr-agent-run')).not.toBeNull();
    // Picking today: its one run is already on the page, so it is listed with no second read of the runs.
    await act(async () => { (m.el.querySelectorAll('.wr-bars__col')[6] as HTMLElement).click(); });
    await flush();
    expect(m.el.querySelector('.wr-bars__col.is-selected')).toBe(m.el.querySelectorAll('.wr-bars__col')[6]);
    expect(api.runs).toHaveBeenCalledTimes(1);
    expect(m.el.querySelector('a[href="/runs/scout~4"].wr-agent-run')).not.toBeNull();
    expect(m.el.querySelector(`a[href="/runs?agent=scout&day=${today()}"]`)?.textContent).toBe('This day in Audit →');
    // "Five newest" goes back.
    await act(async () => { ([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Five newest') as HTMLElement).click(); });
    expect(m.el.querySelector('.wr-bars__col.is-selected')).toBeNull();
    m.root.unmount();
  });

  it('a failed read says so and keeps the runs list; the page is not held back', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [run(4)] });
    api.days.mockRejectedValue(new Error('down'));
    const m = await mount();
    expect(m.el.textContent).toContain('Couldn’t load runs per day.');
    expect(m.el.querySelector('a[href="/runs/scout~4"].wr-agent-run')).not.toBeNull();
    expect(m.el.textContent).toContain('Last run #4');
    m.root.unmount();
  });

  it('a slow read leaves the list on screen while it is out', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [run(4)] });
    api.days.mockReturnValue(new Promise(() => {}));
    const m = await mount();
    // The run row itself, in Recent runs: not held back by the day counts, and no failure line while they are out.
    expect(m.el.querySelector('a.wr-agent-run[href="/runs/scout~4"]')).not.toBeNull();
    expect(m.el.textContent).not.toContain('Couldn’t load runs per day.');
    expect(m.el.querySelector('.wr-bars__col')).toBeNull();
    m.root.unmount();
  });

  it('an engine without it shows the runs list alone, as before', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [run(4)] });
    const m = await mount();
    expect(m.el.querySelector('.wr-bars__col')).toBeNull();
    expect(m.el.textContent).not.toContain('runs per day');
    expect(m.el.querySelector('a[href="/runs/scout~4"].wr-agent-run')).not.toBeNull();
    m.root.unmount();
  });

  it('picking a day the page’s runs don’t cover reads that day once', async () => {
    const d = new Date(); d.setDate(d.getDate() - 2); d.setHours(12, 0, 0, 0);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValueOnce({ runs: [runAt(4, new Date())] }).mockResolvedValue({ runs: [runAt(2, d), runAt(1, d)] });
    api.days.mockResolvedValue({ fleetId: 'f1', days: [{ day, runs: 2, flagged: 0 }, { day: today(), runs: 1, flagged: 0 }] });
    const m = await mount();
    await act(async () => { (m.el.querySelectorAll('.wr-bars__col')[4] as HTMLElement).click(); });
    await flush();
    expect(api.runs).toHaveBeenCalledTimes(2);
    expect(api.runs.mock.calls[1][1]).toMatchObject({ fromDay: day, toDay: day, agentId: 'scout' });
    expect(m.el.querySelector('a[href="/runs/scout~2"].wr-agent-run')).not.toBeNull();
    expect(m.el.querySelector('a[href="/runs/scout~4"].wr-agent-run')).toBeNull();
    m.root.unmount();
  });

  it('a page left open past midnight reads the day counts once more, for the 7 days ending on the new day', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'], now: new Date('2026-10-27T23:59:20') });
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockResolvedValue({ runs: [runAt(4, new Date())] });
    api.days.mockResolvedValue({ fleetId: 'f1', days: [{ day: '2026-10-27', runs: 1, flagged: 0 }] });
    const m = await mount();
    expect(api.days.mock.calls.map((c) => [c[1].fromDay, c[1].toDay])).toEqual([['2026-10-21', '2026-10-27']]);
    // Still the same day: the page's 15-second tick asks for nothing.
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(api.days).toHaveBeenCalledTimes(1);
    // Past midnight, the agent idle on the same run: the window moves on, on that same tick.
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(api.days.mock.calls.map((c) => [c[1].fromDay, c[1].toDay])).toEqual([['2026-10-21', '2026-10-27'], ['2026-10-22', '2026-10-28']]);
    // Once for the new day, not on every tick after; the runs list is not read again.
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(api.days).toHaveBeenCalledTimes(2);
    expect(api.runs).toHaveBeenCalledTimes(1);
    m.root.unmount();
  });

  it('when the runs and the day counts both fail, says the runs failed once, not both lines', async () => {
    api.watch.mockResolvedValue(idle(4));
    api.runs.mockRejectedValue(new Error('down'));
    api.days.mockRejectedValue(new Error('down'));
    const m = await mount();
    expect(m.el.textContent).toContain('Couldn’t load recent runs.');
    expect(m.el.textContent).not.toContain('Couldn’t load runs per day.');
    m.root.unmount();
  });
});

// @vitest-environment happy-dom
// Agent page › Last 7 days, read from the engine: the same 7 days as Home,
// the agent found whatever its case, 0 for a quiet agent, and a failed
// refresh keeps the figures it had.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { agentWeekFrom } from '@/lib/home-agents';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const api = vi.hoisted(() => ({ audit: vi.fn(), scores: vi.fn(), rules: vi.fn(), agent: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  auditSummary: api.audit, performanceAgentScores: api.scores, ruleActions: api.rules, performanceAgent: api.agent,
}));
const { AgentWeekCard } = await import('@/components/agent/AgentWeekCard');

const AUDIT = { fleetId: 'f', savingsBuckets: [{ day: '2026-10-26', agent: 'Lead-Agent', used: 1000, tasks: 1, handovers: 0, handoverSaved: 0, offloadSaved: 3000 }], governance: { blocks: 0, wouldBlocks: 0, byAgent: {}, byRule: {} } };
const SCORES = { fleetId: 'f', period: { start: '', end: '' }, agents: [{ agentId: 'lead-agent', calls: 3, completeRate: 100, costDiligence: null, speedScore: 90, score: 10 }] };
const RULES = { fleetId: 'f', totals: { blocked: 1, paused: 0, stopped: 0, toldYou: 0, wouldAct: 2 }, byAgent: { 'LEAD-agent': { blocked: 1, paused: 0, stopped: 0, toldYou: 0, wouldAct: 2 } } };
const CALLS = { fleetId: 'f', agentId: 'Lead-Agent', period: { start: '', end: '' }, hourly: [], totals: { calls: 3, costMicros: 0, inputTokens: 200, cacheReadTokens: 700, cacheWriteTokens: 100 } };
const QUIET_RULES = { fleetId: 'f', totals: { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 }, byAgent: {} };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });

afterEach(() => { vi.useRealTimers(); for (const f of Object.values(api)) f.mockReset(); });

describe('agentWeekFrom', () => {
  it('reads the agent whatever its case, and a quiet agent as 0, not unknown', () => {
    expect(agentWeekFrom(undefined, 'lead-agent', AUDIT as never, SCORES as never, RULES as never)).toMatchObject({ saved: 3000, rules: { blocks: 1, wouldBlocks: 2 }, score: { score: 10 } });
    const quiet = agentWeekFrom(undefined, 'writer', AUDIT as never, SCORES as never, QUIET_RULES as never);
    expect(quiet).toEqual({ saved: 0, rules: { blocks: 0, wouldBlocks: 0 } });
  });

  it('takes the input its calls sent, cached included, and leaves it unknown from an engine without it', () => {
    expect(agentWeekFrom(undefined, 'lead-agent', AUDIT as never, null, null, CALLS as never).input).toBe(1000);
    const old = { ...CALLS, totals: { calls: 3, costMicros: 0 } };
    expect(agentWeekFrom(undefined, 'lead-agent', AUDIT as never, null, null, old as never)).not.toHaveProperty('input');
    const prev = agentWeekFrom(undefined, 'lead-agent', AUDIT as never, null, null, CALLS as never);
    expect(agentWeekFrom(prev, 'lead-agent', null, null, null, { error: 'x' } as never).input).toBe(1000);
  });

  it('keeps saved and input from the same refresh when only one of their reads fails', () => {
    const prev = agentWeekFrom(undefined, 'lead-agent', AUDIT as never, null, null, CALLS as never);
    const newer = { ...AUDIT, savingsBuckets: [{ ...AUDIT.savingsBuckets[0], used: 5000, offloadSaved: 9000 }] };
    const moreCalls = { ...CALLS, totals: { ...CALLS.totals, inputTokens: 4200 } };
    const pair = (w: { input?: number; saved?: number }) => [w.input, w.saved];
    // Calls read fails: the last pair, not the new saved against the old input.
    expect(pair(agentWeekFrom(prev, 'lead-agent', newer as never, null, null, null))).toEqual([1000, 3000]);
    // Audit read fails: the same.
    expect(pair(agentWeekFrom(prev, 'lead-agent', null, null, null, moreCalls as never))).toEqual([1000, 3000]);
    // Both load: both move on.
    expect(pair(agentWeekFrom(prev, 'lead-agent', newer as never, null, null, moreCalls as never))).toEqual([5000, 9000]);
    // Never had input (older engine): saved still refreshes on its own.
    expect(agentWeekFrom(undefined, 'lead-agent', newer as never, null, null, null)).toMatchObject({ saved: 9000 });
  });

  it('keeps what it had for a read that failed, and leaves unknown absent', () => {
    const prev = agentWeekFrom(undefined, 'lead-agent', AUDIT as never, SCORES as never, RULES as never);
    expect(agentWeekFrom(prev, 'lead-agent', null, null, null)).toEqual(prev);
    expect(agentWeekFrom(prev, 'lead-agent', null, { error: 'x' } as never, { unsupported: true })).toEqual(prev);
    expect(agentWeekFrom(undefined, 'lead-agent', null, null, null)).toEqual({});
  });
});

describe('Last 7 days card, loading', () => {
  it('asks for the same 7 days as Home, shows 0 for a quiet agent, and keeps figures through a failed refresh', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    api.audit.mockResolvedValue(AUDIT);
    api.scores.mockResolvedValue(SCORES);
    api.rules.mockResolvedValue(QUIET_RULES);
    api.agent.mockResolvedValue(CALLS);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(AgentWeekCard, { fleetId: 'f', authKey: 'k', agentId: 'Lead-Agent' })); });
    await flush();
    // From local midnight six days ago; scores over whole hours back to it.
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 6);
    expect(api.audit.mock.calls[0][1].getTime()).toBe(start.getTime());
    const hours = api.scores.mock.calls[0][1];
    expect(hours).toBeGreaterThanOrEqual(6 * 24);
    expect(hours).toBeLessThanOrEqual(7 * 24 + 2);
    // Control activity for this agent only, not the whole fleet.
    expect(api.rules.mock.calls[0][1]).toMatchObject({ agentId: 'Lead-Agent' });
    // Its calls' input over the same hours as the scores.
    expect(api.agent.mock.calls[0].slice(1, 3)).toEqual(['Lead-Agent', hours]);
    const text = () => (el.textContent ?? '').replace(/\s+/g, ' ');
    // 1,000 input sent plus 3,000 saved: 75% less.
    expect(text()).toContain('Input saved75%');
    expect(el.innerHTML).toContain('Input without WhiteRoom, est. 4K. With WhiteRoom 1K, 3K less (75%).');
    expect(text()).toContain('Control activity0');
    // Table view lists the figures behind the tile, and the keyboard stays on its button.
    const tv = el.querySelector<HTMLButtonElement>('button[aria-label="Table view: Input saved"]')!;
    await act(async () => { tv.click(); });
    expect(text()).toContain('Input without WhiteRoom, est.4KWith WhiteRoom1KSaved3K less (75%)');
    const back = el.querySelector<HTMLButtonElement>('button[aria-label="Chart view: Input saved"]')!;
    expect(back.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(back);
    await act(async () => { back.click(); });
    // Every read fails on the next refresh: the figures stay.
    api.audit.mockRejectedValue(new Error('down'));
    api.scores.mockRejectedValue(new Error('down'));
    api.rules.mockRejectedValue(new Error('down'));
    api.agent.mockRejectedValue(new Error('down'));
    // The week is reread every 5 minutes, not every minute.
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(api.audit).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(4 * 60_000); });
    await flush();
    expect(api.audit).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Input saved75%');
    expect(text()).toContain('How is the score worked out?');
    root.unmount();
  });
});

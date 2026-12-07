// Home › each agent's input for the week: read a few at a time, ids that differ only in
// case added together, and any failed read flagged so the last figures stay.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ agent: vi.fn(), totals: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), performanceAgent: api.agent, performanceAgentsTotals: api.totals }));
const { agentInputs } = await import('@/lib/home-agents');

const calls = (inputTokens: number, cached = 0) => ({ fleetId: 'f', agentId: 'a', period: { start: '', end: '' }, hourly: [], totals: { calls: 1, costMicros: 0, inputTokens, cacheReadTokens: cached, cacheWriteTokens: 0 } });

// An engine without the one read for every agent, unless a test says otherwise.
beforeEach(() => api.totals.mockResolvedValue(null));
afterEach(() => { api.agent.mockReset(); api.totals.mockReset(); });

describe('agentInputs, one read per agent (an engine without performance_agents_totals)', () => {
  it('reads every agent over the hours given, at most 6 at a time, cached input included', async () => {
    let open = 0;
    let most = 0;
    api.agent.mockImplementation(async () => { open++; most = Math.max(most, open); await Promise.resolve(); open--; return calls(100, 50); });
    const ids = Array.from({ length: 14 }, (_, i) => `agent-${i}`);
    const out = await agentInputs('f', ids, 170, 'k');
    expect(api.agent).toHaveBeenCalledTimes(14);
    expect(api.agent.mock.calls[0]).toEqual(['f', 'agent-0', 170, 'k']);
    expect(most).toBe(6);
    expect(out.failed).toEqual([]);
    expect(Object.keys(out.byAgent)).toHaveLength(14);
    expect(out.byAgent['agent-13']).toBe(150);
  });

  it('keeps 6 reads going: a slow read doesn’t hold up the rest, and a repeated id is read once', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    api.agent.mockImplementation(async (_f: string, id: string) => { if (id === 'slow') await slow; return calls(1); });
    const ids = ['slow', ...Array.from({ length: 9 }, (_, i) => `a${i}`), 'a0'];
    const done = agentInputs('f', ids, 24);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    // All but the slow one are read while it's still out.
    expect(api.agent).toHaveBeenCalledTimes(10);
    release();
    expect(Object.keys((await done).byAgent)).toHaveLength(10);
  });

  it('adds up ids that differ only in case, and names each agent whose read failed or was refused', async () => {
    api.agent.mockImplementation(async (_f: string, id: string) => {
      if (id === 'Down' || id === 'writer') throw new Error('down');
      if (id === 'refused') return { error: 'no' };
      return calls(id === 'Lead-Agent' ? 300 : 200);
    });
    const out = await agentInputs('f', ['lead-agent', 'Lead-Agent', 'Down', 'refused', 'writer', 'WRITER'], 24);
    // writer's other case read fine, but half a sum isn't its input: none, and it's named failed.
    expect(out.byAgent).toEqual({ 'lead-agent': 500 });
    expect(out.failed.sort()).toEqual(['down', 'refused', 'writer']);
  });

  it('leaves an agent out when the engine sends no input totals', async () => {
    api.agent.mockResolvedValue({ ...calls(0), totals: { calls: 1, costMicros: 0 } });
    expect(await agentInputs('f', ['a'], 24)).toEqual({ byAgent: {}, failed: [] });
  });
});

describe('agentInputs with ids the engine API refuses', () => {
  it('never asks for an id with a space (the engine answers 400), and doesn’t count it as a failed read', async () => {
    api.agent.mockResolvedValue(calls(10));
    const out = await agentInputs('f', ['lead-agent', 'lead-agent hispanic_latino u1'], 24);
    expect(api.agent).toHaveBeenCalledTimes(1);
    expect(api.agent.mock.calls[0][1]).toBe('lead-agent');
    expect(out.failed).toEqual([]);
    expect(out.byAgent).toEqual({ 'lead-agent': 10 });
  });
});

describe('agentInputs, one read for every agent (performance_agents_totals)', () => {
  /** The engine's entry for an agent: performance_agent's totals, without the median latency. */
  const entry = (agentId: string, inputTokens: number, cached = 0) => ({ agentId, totals: { calls: 1, costMicros: 0, inputTokens, outputTokens: 0, cacheReadTokens: cached, cacheWriteTokens: 0, errorRate: 0, blockedCount: 0 } });
  const reply = (agents: unknown[]) => ({ fleetId: 'f', period: { start: '', end: '' }, agents, next: null });
  const INPUT: Record<string, number> = { 'lead-agent': 200, 'Lead-Agent': 300, quiet: 0, writer: 40, WRITER: 60 };

  it('26 agents: one request, the same hours and key, and no per-agent read', async () => {
    const ids = Array.from({ length: 26 }, (_, i) => `agent-${i}`);
    api.totals.mockImplementation(async (_f: string, asked: string[]) => reply(asked.map((id) => entry(id, 100, 50))));
    const out = await agentInputs('f', [...ids, 'agent-0'], 170, 'k');
    expect(api.totals).toHaveBeenCalledTimes(1);
    expect(api.totals.mock.calls[0]).toEqual(['f', ids, 170, 'k']);
    expect(api.agent).not.toHaveBeenCalled();
    expect(Object.keys(out.byAgent)).toHaveLength(26);
    expect(out.byAgent['agent-25']).toBe(150);
    expect(out.failed).toEqual([]);
  });

  it('gives the same figures and the same failed agents as one read per agent does', async () => {
    const ids = ['lead-agent', 'Lead-Agent', 'quiet', 'Down', 'refused', 'writer', 'WRITER', 'lead agent with a space'];
    // Down: its read fails. refused: the engine answers an error. An agent with no calls reads 0.
    api.agent.mockImplementation(async (_f: string, id: string) => {
      if (id === 'Down') throw new Error('down');
      if (id === 'refused') return { error: 'no' };
      return { fleetId: 'f', agentId: id, period: { start: '', end: '' }, hourly: [], totals: { ...entry(id, INPUT[id], 5).totals, avgLatencyMs: 9 } };
    });
    const each = await agentInputs('f', ids, 24);
    expect(api.agent).toHaveBeenCalledTimes(7);
    api.agent.mockClear();
    // The same fleet in one read: Down is left out of the reply, refused carries the engine's error marker.
    api.totals.mockImplementation(async (_f: string, asked: string[]) => reply(asked.filter((id) => id !== 'Down').map((id) => (id === 'refused' ? { agentId: id, error: 'no' } : entry(id, INPUT[id], 5)))));
    const one = await agentInputs('f', ids, 24);
    expect(api.agent).not.toHaveBeenCalled();
    // The id with a space is never asked, either way.
    expect(api.totals.mock.calls.at(-1)![1]).toEqual(ids.slice(0, 7));
    expect(one.byAgent).toEqual(each.byAgent);
    expect(one.byAgent).toEqual({ 'lead-agent': 510, quiet: 5, writer: 110 });
    expect([...one.failed].sort()).toEqual([...each.failed].sort());
    expect([...one.failed].sort()).toEqual(['down', 'refused']);
  });

  it('an id that differs only in case and failed leaves that agent out, and names it failed', async () => {
    api.totals.mockResolvedValue(reply([entry('writer', 40), { agentId: 'WRITER', error: 'The totals couldn’t be read.' }]));
    expect(await agentInputs('f', ['writer', 'WRITER'], 24)).toEqual({ byAgent: {}, failed: ['writer'] });
  });

  it('the read fails, or its reply has no list: every agent is a failed read, and none is read on its own', async () => {
    api.totals.mockRejectedValue(new Error('down'));
    expect(await agentInputs('f', ['a', 'b'], 24)).toEqual({ byAgent: {}, failed: ['a', 'b'] });
    api.totals.mockResolvedValue({ fleetId: 'f' });
    expect(await agentInputs('f', ['a', 'b'], 24)).toEqual({ byAgent: {}, failed: ['a', 'b'] });
    expect(api.agent).not.toHaveBeenCalled();
  });

  it('more than 500 agents: 500 a call', async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => `agent-${i}`);
    api.totals.mockImplementation(async (_f: string, asked: string[]) => reply(asked.map((id) => entry(id, 1))));
    const out = await agentInputs('f', ids, 24);
    expect(api.totals.mock.calls.map((c) => c[1].length)).toEqual([500, 500, 1]);
    expect(api.totals.mock.calls[2][1]).toEqual(['agent-1000']);
    expect(Object.keys(out.byAgent)).toHaveLength(1001);
    expect(out.failed).toEqual([]);
  });

  it('no agents: nothing is asked', async () => {
    expect(await agentInputs('f', [], 24)).toEqual({ byAgent: {}, failed: [] });
    expect(api.totals).not.toHaveBeenCalled();
  });
});

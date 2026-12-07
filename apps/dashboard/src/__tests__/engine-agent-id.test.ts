// Agent ids the engine's proxy records but its management API refuses
// ("lead-agent hispanic_latino u1"): the dashboard never sends them, and the
// page says the read isn't available for that id instead of "Couldn't load".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ID_UNSUPPORTED, isEngineAgentId } from '@/lib/engine-agent-id';
import { agentFootprint, performanceAgent, UnsupportedAgentIdError } from '@/lib/whiteroom/client';
import { footprintLoadOf } from '@/components/audit/Footprint';
import { seenUsingText } from '@/lib/data-risk-view';
import { suggestedRisk } from '@/lib/suggested-risk';

const fetchSpy = vi.fn();
afterEach(() => { fetchSpy.mockReset(); vi.unstubAllGlobals(); });

describe('isEngineAgentId', () => {
  it('matches the engine’s ID_PATTERN and reserved keys', () => {
    for (const ok of ['lead-agent', 'a', 'x.y:z@w_1', 'a'.repeat(128)]) expect(isEngineAgentId(ok), ok).toBe(true);
    for (const bad of ['lead-agent hispanic_latino u1', '', 'a'.repeat(129), 'émile', 'a/b', '__proto__', 'constructor', null, 5]) expect(isEngineAgentId(bad), String(bad)).toBe(false);
  });
});

describe('a read for an id the engine API refuses', () => {
  it('is never sent: performance_agent and agent_footprint fail at once with UnsupportedAgentIdError', async () => {
    vi.stubGlobal('fetch', fetchSpy);
    await expect(performanceAgent('f1', 'lead-agent hispanic_latino u1', 24)).rejects.toBeInstanceOf(UnsupportedAgentIdError);
    await expect(agentFootprint('f1', 'lead-agent hispanic_latino u1')).rejects.toBeInstanceOf(UnsupportedAgentIdError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads calmly on Data and Risk: "Not available for this agent id", not "Couldn’t load"', () => {
    const load = footprintLoadOf(new UnsupportedAgentIdError());
    expect(load).toEqual({ kind: 'hidden', unsupportedId: true });
    expect(seenUsingText(load)).toBe(AGENT_ID_UNSUPPORTED);
    expect(seenUsingText({ kind: 'hidden' })).toBe('Not available');
    expect(seenUsingText({ kind: 'error' })).toBe('Couldn’t load');
    expect(suggestedRisk(load, { kind: 'ok', inputs: null }).missing).toBe('The footprint isn’t available for this agent id.');
  });
});

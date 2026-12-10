// The Sandbox's Industry test card: which industries the practice page offers, by name.
import { describe, expect, it, vi } from 'vitest';

const caps = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sandbox/practice/api', () => ({ practiceCapabilities: caps }));
const { industriesOffered } = await import('@/lib/sandbox/industry/offered');
const { industryLine } = await import('@/components/sandbox/v2/SandboxAside');

describe('industriesOffered', () => {
  it('names the offered packs from the catalog', async () => {
    caps.mockResolvedValueOnce({ profiles: ['quick', 'deep'], industry: { profile: 'deep', testVersion: 1, packs: [
      { id: 'insurance', version: 1, task: 'E', agentTypes: ['claims'] },
      { id: 'investment_firms', version: 1, task: 'F', agentTypes: [] },
    ] } });
    const names = await industriesOffered('fleet-a');
    expect(names[0]).toBe('Insurance');
    expect(names).toHaveLength(2);
  });

  it('offers none from an engine without industry tests', async () => {
    caps.mockResolvedValueOnce({ profiles: ['quick'] });
    expect(await industriesOffered('fleet-a')).toEqual([]);
    caps.mockResolvedValueOnce(null);
    expect(await industriesOffered('fleet-a')).toEqual([]);
  });

  it('reads as a short list', () => {
    expect(industryLine(['Insurance'])).toBe('For Insurance.');
    expect(industryLine(['Insurance', 'Investment firms'])).toBe('For Insurance and Investment firms.');
  });
});

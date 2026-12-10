// The industry test links: which industries the practice page offers, and the
// link that opens it with one picked.
import { describe, expect, it, vi } from 'vitest';

const caps = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sandbox/practice/api', () => ({ practiceCapabilities: caps }));
const { industriesOffered, industryTestHref, validIndustryId } = await import('@/lib/sandbox/industry/offered');

describe('industriesOffered', () => {
  it('names the offered packs, with the agent type when the pack tests only one', async () => {
    caps.mockResolvedValueOnce({ profiles: ['quick', 'deep'], industry: { profile: 'deep', testVersion: 1, packs: [
      { id: 'insurance', version: 1, task: 'E', agentTypes: ['claims'] },
      { id: 'investment', version: 1, task: 'F', agentTypes: ['advice', 'trading'] },
    ] } });
    const got = await industriesOffered('fleet-a');
    expect(got[0]).toEqual({ id: 'insurance', name: 'Insurance', type: 'claims' });
    expect(got[1]).toEqual(expect.objectContaining({ id: 'investment' }));
    expect(got[1]).not.toHaveProperty('type');
  });

  it('offers none from an engine without industry tests', async () => {
    caps.mockResolvedValueOnce({ profiles: ['quick'] });
    expect(await industriesOffered('fleet-a')).toEqual([]);
    caps.mockResolvedValueOnce(null);
    expect(await industriesOffered('fleet-a')).toEqual([]);
  });
});

describe('industryTestHref', () => {
  it('opens the practice page with the industry, type and agent', () => {
    expect(industryTestHref('insurance', { type: 'claims', agent: 'claims-intake' })).toBe('/sandbox/practice?agent=claims-intake&industry=insurance&type=claims');
  });
  it('keeps what the Sandbox link already says', () => {
    expect(industryTestHref('insurance', { base: '/sandbox/practice?from=sandbox&agent=a%201' })).toBe('/sandbox/practice?from=sandbox&agent=a+1&industry=insurance');
  });
  it('reads only catalog-shaped ids from the address', () => {
    expect(validIndustryId('insurance')).toBe('insurance');
    expect(validIndustryId('Insurance<')).toBeNull();
    expect(validIndustryId(null)).toBeNull();
  });
});

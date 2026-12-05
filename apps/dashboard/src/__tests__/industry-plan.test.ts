// Industry checks, reviews and sign-off are on Teams (D5): the server's check
// of the fleet owner's plan.
import { describe, expect, it, vi } from 'vitest';

const resolve = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/entitlements', () => ({ resolvePlan: resolve }));
const { industryPlanAllows, PLAN_GATED_ACTIONS } = await import('@/lib/industry-plan');

describe('industryPlanAllows', () => {
  it.each([['pro', true], ['enterprise', true], ['starter', false], ['free', false], ['suspended', false]] as const)('%s → %s', async (plan, ok) => {
    resolve.mockResolvedValueOnce({ plan });
    expect(await industryPlanAllows('owner-1')).toBe(ok);
    expect(resolve).toHaveBeenLastCalledWith('owner-1');
  });

  it('a failed read is unknown, never allowed', async () => {
    resolve.mockRejectedValueOnce(new Error('db down'));
    expect(await industryPlanAllows('owner-1')).toBe('unknown');
  });

  it('gates the review reads, link, sign-off and pack_status; never review_create', () => {
    expect([...PLAN_GATED_ACTIONS].sort()).toEqual(['pack_status', 'review_get', 'review_link', 'review_signoff', 'reviews_list']);
    expect(PLAN_GATED_ACTIONS.has('review_create')).toBe(false);
  });
});

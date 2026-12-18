// Industry checks, reviews and sign-off are on Individual and above (D5): the server's check
// of the fleet owner's plan.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolve = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/entitlements', () => ({ resolvePlan: resolve }));
const { industryPlanAllows, PLAN_GATED_ACTIONS, _forgetPlans } = await import('@/lib/industry-plan');
beforeEach(() => { _forgetPlans(); resolve.mockReset(); });

describe('industryPlanAllows', () => {
  it.each([['pro', true], ['enterprise', true], ['starter', true], ['free', false], ['suspended', false]] as const)('%s → %s', async (plan, ok) => {
    resolve.mockResolvedValueOnce({ plan });
    expect(await industryPlanAllows('owner-1')).toBe(ok);
    expect(resolve).toHaveBeenLastCalledWith('owner-1');
  });

  it('a failed read is unknown, never allowed, and never kept', async () => {
    resolve.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce({ plan: 'pro' });
    expect(await industryPlanAllows('owner-1')).toBe('unknown');
    expect(await industryPlanAllows('owner-1')).toBe(true);
  });

  it('reads one owner’s plan once for the calls a page makes together', async () => {
    resolve.mockResolvedValue({ plan: 'pro' });
    for (let i = 0; i < 4; i++) expect(await industryPlanAllows('owner-2')).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(1);
    await industryPlanAllows('owner-3');
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('gates the review reads, link, sign-off, pack_status, the exam export, compliance events and a framework’s evidence; never review_create', () => {
    expect([...PLAN_GATED_ACTIONS].sort()).toEqual(['agent_footprint', 'agent_footprints', 'agent_jurisdictions_get', 'agent_jurisdictions_set', 'agent_register_noted', 'compliance_events', 'evidence_control_save', 'evidence_export', 'evidence_get', 'evidence_review', 'evidence_scope_save', 'pack_export', 'pack_status', 'review_get', 'review_link', 'review_signoff', 'reviews_list']);
    expect(PLAN_GATED_ACTIONS.has('review_create')).toBe(false);
  });
});

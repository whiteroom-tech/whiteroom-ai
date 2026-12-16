// The business case's links in the app (sidebar item, Sandbox link) sit behind WR_ROI_NAV, off
// by default; hiding them leaves the planner itself as it was.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { roiNavOn, roiPlannerOn } from '@/lib/roi/flag';
import { navFor } from '@/components/nav-items';

afterEach(() => { vi.unstubAllEnvs(); });

const on = () => { vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); };
const labels = (businessCase: boolean) => navFor({ compliance: true, dataRisk: true, businessCase }).flatMap((g) => g.items).map((i) => i.label);

describe('WR_ROI_NAV', () => {
  it('is off by default: the planner stays on, nothing in the app links to it', () => {
    on(); vi.stubEnv('WR_ROI_NAV', '');
    expect(roiPlannerOn()).toBe(true);
    expect(roiNavOn()).toBe(false);
    expect(labels(false)).not.toContain('Business case');
  });
  it('shows the links only with the planner on as well', () => {
    vi.stubEnv('WR_ROI_NAV', 'on');
    vi.stubEnv('WR_ROI_PLANNER', ''); vi.stubEnv('FREE_PLAN', 'public');
    expect(roiNavOn()).toBe(false);
    on();
    expect(roiNavOn()).toBe(true);
    expect(labels(true)).toContain('Business case');
  });
  it('hidden, every other page keeps its place', () => {
    expect(labels(true).filter((l) => l !== 'Business case')).toEqual(labels(false));
  });
});

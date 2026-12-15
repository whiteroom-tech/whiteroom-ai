// @vitest-environment happy-dom
// The admin site's organization page (and the flag-off view) still use OrgSummary, FleetsPanel and AuditPanel:
// totals count a shared fleet once, the fleets table and its owner filter, and the log in words.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { OrgAuditEntry, OrgDetail, OrgFleetRow } from '@/lib/organizations';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { AuditPanel, FleetsPanel, OrgSummary } = await import('@/components/organization/OrgPanels');

let root: Root | null = null;
let el: HTMLElement;
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });
function render(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(node));
}

const fleet = (fleetId: string, ownerUserId: string, ownerEmail: string): OrgFleetRow => ({
  fleetId, label: null, ownerUserId, ownerEmail, exists: true, agentCount: 3, byStatus: { working: 1, idle: 2 },
  spend: { calls: 1000, inputTokens: 10, outputTokens: 10, costMicros: 2_000_000 },
});
const shared = [fleet('fleet-a', 'u1', 'owner@acme.test'), fleet('fleet-a', 'u2', 'ana@acme.test'), fleet('fleet-b', 'u2', 'ana@acme.test')];

describe('admin organization panels', () => {
  it('OrgSummary counts a fleet listed under two owners once: fleets, agents, calls and spend', () => {
    const org = {
      members: [
        { userId: 'u1', email: 'owner@acme.test', name: null, role: 'owner', status: 'active', invitedAt: '2026-12-01T00:00:00.000Z', acceptedAt: '2026-12-01T00:00:00.000Z', fleetCount: 1 },
        { userId: 'u2', email: 'ana@acme.test', name: null, role: 'member', status: 'active', invitedAt: '2026-12-01T00:00:00.000Z', acceptedAt: '2026-12-01T00:00:00.000Z', fleetCount: 2 },
      ],
      fleets: shared,
      usageWindowDays: 7,
    } as unknown as OrgDetail;
    render(h(OrgSummary, { org }));
    const t = el.textContent!;
    expect(t).toMatch(/FLEETS\s*2|Fleets\s*2/i);
    expect(t).toContain('6');
    expect(t).toContain('2K');
    expect(t).toContain('$4.00');
    expect(t).not.toContain('$6.00');
  });

  it('FleetsPanel lists every owner row and filters by owner', () => {
    render(h(FleetsPanel, { fleets: shared, windowDays: 7 }));
    const rows = () => [...el.querySelectorAll('tbody tr, [role="row"]')].filter((r) => /fleet-/.test(r.textContent!));
    expect(rows()).toHaveLength(3);
    const filter = el.querySelector('select') as HTMLSelectElement;
    act(() => { filter.value = 'owner@acme.test'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rows()).toHaveLength(1);
  });

  it('AuditPanel reads entries in words', () => {
    const audit: OrgAuditEntry[] = [
      { id: '1', actorEmail: 'owner@acme.test', action: 'member.role', targetEmail: 'ana@acme.test', details: { to: 'admin' }, createdAt: '2026-12-14T10:00:00.000Z' },
      { id: '2', actorEmail: 'owner@acme.test', action: 'member.add', targetEmail: 'bo@acme.test', details: null, createdAt: '2026-12-13T10:00:00.000Z' },
    ];
    render(h(AuditPanel, { audit }));
    expect(el.textContent).toContain('Membership activity');
    expect(el.textContent).toContain('ana@acme.test');
    expect(el.textContent).toContain('bo@acme.test');
    render(h(AuditPanel, { audit: [] }));
    expect(el.textContent).toContain('Membership activity');
  });
});

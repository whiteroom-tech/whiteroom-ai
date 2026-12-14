import { beforeEach, describe, expect, it, vi } from 'vitest';

// Org baseline rules (spec Rev 2, §5.2–5.3): a membership change sets a new
// baseline_gen inside its own transaction, and its fleets are synced only
// after COMMIT. With WR_ORG_BASELINE off neither happens. A failed sync never
// turns the change into an error. Placeholder ids only.

const log = vi.hoisted(() => [] as string[]);
const hook = vi.hoisted(() => vi.fn(async (orgId: string, userId: string, by: string) => { log.push(`hook:${orgId}:${userId}:by:${by}`); }));

vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
vi.mock('@/lib/org-baseline-sync', () => ({
  orgBaselineOn: () => process.env.WR_ORG_BASELINE === 'on',
  bumpOrgGen: async (_q: unknown, orgId: string) => { log.push(`bump:${orgId}`); },
  afterMembershipChange: hook,
}));

const members = vi.hoisted(() => ({ rows: [] as Array<{ user_id: string; email: string | null; role: string; status: string }> }));
const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ db: () => ({ query, connect: async () => ({ query, release: vi.fn() }) }) }));

async function fake(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) { log.push(s); return { rows: [] }; }
  if (s.startsWith('SELECT id FROM organizations WHERE id = $1 FOR UPDATE')) return { rows: [{ id: params[0] }] };
  if (s.includes('FOR UPDATE OF m') || s.startsWith('SELECT user_id, role, status FROM organization_members WHERE org_id = $1 FOR UPDATE')) return { rows: members.rows };
  if (s.startsWith('SELECT m.org_id, o.name, m.role FROM organization_members m')) {
    const me = members.rows.find((r) => r.user_id === params[0] && r.status === 'active');
    return { rows: me ? [{ org_id: 'org-a', name: 'Acme', role: me.role }] : [] };
  }
  if (s.startsWith('SELECT role FROM organization_members WHERE org_id = $1 AND user_id = $2 AND status = \'invited\'')) return { rows: [{ role: 'member' }] };
  if (s.startsWith('SELECT s.plan, s.status')) return { rows: [{ plan: 'teams', status: 'active', plan_override: null, lapsed_at: null, trial_ends_at: null, trial_state: 'ended' }] };
  if (s.startsWith('DELETE FROM organization_members') || s.startsWith('UPDATE organization_members') || s.startsWith('INSERT INTO organization_members')) { log.push('write'); return { rows: [] }; }
  if (s.startsWith('INSERT INTO organization_audit_log')) return { rows: [] };
  if (s.startsWith('SELECT id, email FROM users WHERE lower(email) = $1')) return { rows: [{ id: 'u-new', email: 'new@example.com' }] };
  throw new Error(`fake db: unrouted statement: ${s.slice(0, 120)}`);
}

const orgs = await import('@/lib/organizations');
const admin = { id: 'u-admin', email: 'admin@example.com' };

beforeEach(() => {
  process.env.WR_ORG_BASELINE = 'on';
  log.length = 0;
  hook.mockClear();
  query.mockReset().mockImplementation(fake);
  members.rows = [
    { user_id: 'u-owner', email: null, role: 'owner', status: 'active' },
    { user_id: 'u-admin', email: null, role: 'admin', status: 'active' },
    { user_id: 'u-member', email: null, role: 'member', status: 'active' },
    { user_id: 'u-invited', email: null, role: 'member', status: 'invited' },
  ];
});

describe('membership changes', () => {
  it('removing an active member: the gen inside the transaction, their fleets synced after COMMIT', async () => {
    await orgs.removeMember({ actor: admin, orgId: 'org-a', as: 'org' }, 'u-member');
    // Named in the fleet's history: the admin who removed them (O4), not whoever last saved a rule.
    expect(log).toEqual(['BEGIN', 'write', 'bump:org-a', 'COMMIT', 'hook:org-a:u-member:by:u-admin']);
  });

  it('revoking an invitation: no fleets change, so neither', async () => {
    await orgs.removeMember({ actor: admin, orgId: 'org-a', as: 'org' }, 'u-invited');
    expect(log).toEqual(['BEGIN', 'write', 'COMMIT']);
  });

  it('accepting an invitation', async () => {
    members.rows = members.rows.filter((r) => r.user_id !== 'u-invited');
    await orgs.acceptInvitation({ id: 'u-invited', email: null }, 'org-a');
    expect(log).toEqual(['BEGIN', 'write', 'bump:org-a', 'COMMIT', 'hook:org-a:u-invited:by:u-invited']);
  });

  it('staff adding someone (active at once); an org invite (not yet) changes nothing', async () => {
    await orgs.addMember({ actor: admin, orgId: 'org-a', as: 'staff' }, 'new@example.com', 'member');
    expect(log).toEqual(['BEGIN', 'write', 'bump:org-a', 'COMMIT', 'hook:org-a:u-new:by:u-admin']);
    log.length = 0;
    await orgs.addMember({ actor: admin, orgId: 'org-a', as: 'org' }, 'new@example.com', 'member');
    expect(log).toEqual(['BEGIN', 'write', 'COMMIT']);
  });

  it('leaving', async () => {
    await orgs.leaveOrganization({ id: 'u-member', email: null });
    expect(log).toEqual(['BEGIN', 'write', 'bump:org-a', 'COMMIT', 'hook:org-a:u-member:by:u-member']);
  });

  it('a refused change (last owner) runs no hook', async () => {
    await expect(orgs.leaveOrganization({ id: 'u-owner', email: null })).rejects.toThrow('only owner');
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
    expect(hook).not.toHaveBeenCalled();
  });

  it('flag off: no gen (the hook itself is a no-op then: org-baseline-sync.test.ts)', async () => {
    delete process.env.WR_ORG_BASELINE;
    hook.mockImplementation(async () => { if (process.env.WR_ORG_BASELINE !== 'on') return; log.push('hook'); });
    await orgs.removeMember({ actor: admin, orgId: 'org-a', as: 'org' }, 'u-member');
    expect(log).toEqual(['BEGIN', 'write', 'COMMIT']);
  });
});

// Job roles on Controls: the URL, the confirmation's start/stop lists, the
// page's grouping, and what a rule's Save sends when its Who is a job role.

import { describe, expect, it } from 'vitest';
import { cleanRoleText, membershipChange, roleHistory, roleModeWords, roleOfAgent, rolesViewOf, rulesByRole } from '@/lib/job-roles';
import { draftChanges, draftFrom, ruleGroups } from '@/lib/controls-view';
import type { GovernanceRule, JobRole } from '@/lib/whiteroom/types';

const rule = (id: string, over: Partial<GovernanceRule> = {}): GovernanceRule => ({
  id, fleetId: 'f', ruleType: 'tool_list', mode: 'enforce', response: 'block', params: { blockedTools: ['rm'] },
  appliesTo: 'all', version: 1, changedBy: 't', changedAt: '2026-12-01T00:00:00Z', ...over,
} as GovernanceRule);

const roles: JobRole[] = [
  { id: 'jr_a', name: 'Claims', note: null, agents: [{ id: 'a1', since: '2026-12-01T00:00:00Z' }] },
  { id: 'jr_b', name: 'Billing', note: null, agents: [] },
];

const params = (q: Record<string, string>) => ({ get: (k: string) => q[k] ?? null });

describe('rolesViewOf', () => {
  it('opens the list or one role from ?view=roles, and nothing otherwise', () => {
    expect(rolesViewOf(params({ view: 'roles' }))).toEqual({ kind: 'list' });
    expect(rolesViewOf(params({ view: 'roles', role: 'jr_a' }))).toEqual({ kind: 'role', roleId: 'jr_a' });
    expect(rolesViewOf(params({ view: 'roles', role: 'new' }))).toEqual({ kind: 'add' });
    expect(rolesViewOf(params({ role: 'jr_a' }))).toBeNull();
    expect(rolesViewOf(params({ view: 'roles', rule: 'gr_1' }))).toBeNull();
    expect(rolesViewOf(params({ view: 'roles', rec: 'x' }))).toBeNull();
  });
});

describe('role helpers', () => {
  it('cleans text as the engine does', () => {
    expect(cleanRoleText('  Claims \n  analyst ')).toBe('Claims analyst');
  });
  it('finds an agent’s role and groups rules by role in any mode', () => {
    expect(roleOfAgent(roles, 'a1')?.id).toBe('jr_a');
    expect(roleOfAgent(roles, 'zz')).toBeNull();
    const m = rulesByRole([rule('r1', { roleId: 'jr_a', mode: 'off' }), rule('r2'), rule('r3', { roleId: 'jr_a' })]);
    expect(m.get('jr_a')?.map((r) => r.id)).toEqual(['r1', 'r3']);
    expect(m.has('jr_b')).toBe(false);
  });
  it('words a role’s modes, or says it has none', () => {
    expect(roleModeWords([])).toBe('No rules yet');
    expect(roleModeWords([rule('r1', { appliesTo: ['a1'] })])).toContain('1 Enforce');
  });
});

describe('membershipChange', () => {
  const rs = new Map([
    ['jr_a', [rule('ra', { roleId: 'jr_a', appliesTo: ['a1'] })]],
    ['jr_b', [rule('rb', { roleId: 'jr_b', appliesTo: [], response: 'pause', version: 3 })]],
  ]);
  it('a move lists what starts and stops, names lost enforcing rules, and asks for the name when a rule can pause', () => {
    const c = membershipChange(roles, rs, 'a1', 'jr_b')!;
    expect(c.title).toBe('Move a1 to Billing?');
    expect(c.starts.map((r) => r.id)).toEqual(['rb']);
    expect(c.stops.map((r) => r.id)).toEqual(['ra']);
    expect(c.lost.map((r) => r.id)).toEqual(['ra']);
    expect(c.confirmName).toBe('Billing');
    expect(c).toMatchObject({ fromRole: 'jr_a', roleId: 'jr_b', seenRules: [{ id: 'rb', version: 3 }, { id: 'ra', version: 1 }] });
  });
  it('removing needs no typed name; no change or an unknown role is null', () => {
    const c = membershipChange(roles, rs, 'a1', null)!;
    expect(c).toMatchObject({ title: 'Remove a1 from Claims?', confirmName: null, roleId: null, fromRole: 'jr_a' });
    expect(membershipChange(roles, rs, 'a1', 'jr_a')).toBeNull();
    expect(membershipChange(roles, rs, 'a1', 'jr_gone')).toBeNull();
  });
});

describe('membershipChange: the typed name and the lost list', () => {
  const into = (rb: Partial<GovernanceRule>) => membershipChange(roles, new Map([['jr_b', [rule('rb', { roleId: 'jr_b', appliesTo: [], ...rb })]]]), 'zz', 'jr_b')!;
  it('asks for the name only for an enforcing rule that pauses or stops', () => {
    expect(into({ response: 'pause' }).confirmName).toBe('Billing');
    expect(into({ response: 'stop' }).confirmName).toBe('Billing');
    expect(into({ response: 'pause', mode: 'watch' }).confirmName).toBeNull();
    expect(into({ response: 'block' }).confirmName).toBeNull();
    expect(into({ response: 'notify' }).confirmName).toBeNull();
  });
  it('names only enforcing rules as lost', () => {
    const rs = new Map([['jr_a', [rule('e', { roleId: 'jr_a' }), rule('w', { roleId: 'jr_a', mode: 'watch' }), rule('o', { roleId: 'jr_a', mode: 'off' })]]]);
    expect(membershipChange(roles, rs, 'a1', null)!.lost.map((r) => r.id)).toEqual(['e']);
  });
});

describe('roleHistory: no Undo for a role’s rule', () => {
  const snap = (roleId?: string) => ({ mode: 'enforce' as const, appliesTo: ['a1'], params: { blockedTools: ['rm'] }, ...(roleId && { roleId }) });
  it('is true when the line’s before, its after or the rule now follows a role', () => {
    expect(roleHistory({ ruleId: 'r1', before: snap('jr_a'), after: snap() }, [])).toBe(true);
    expect(roleHistory({ ruleId: 'r1', before: snap(), after: snap('jr_a') }, [])).toBe(true);
    expect(roleHistory({ ruleId: 'r1', before: snap(), after: snap() }, [{ id: 'r1', roleId: 'jr_a' }])).toBe(true);
  });
  it('is false for an ordinary rule’s line, and an older line with no snapshots', () => {
    expect(roleHistory({ ruleId: 'r1', before: snap(), after: snap() }, [{ id: 'r1' }])).toBe(false);
    expect(roleHistory({ ruleId: 'r1' }, [])).toBe(false);
  });
});

describe('ruleGroups with job roles', () => {
  it('lists a role’s rules under the role, never under all agents or each agent', () => {
    const g = ruleGroups([
      rule('all'),
      rule('own', { appliesTo: ['a1'] }),
      rule('role', { roleId: 'jr_a', appliesTo: ['a1'] }),
      rule('roleOff', { roleId: 'jr_a', appliesTo: ['a1'], mode: 'off' }),
    ]);
    expect(g.all.map((r) => r.id)).toEqual(['all']);
    expect(g.byAgent).toEqual([{ agent: 'a1', rules: [expect.objectContaining({ id: 'own' })] }]);
    expect(g.byRole.get('jr_a')?.map((r) => r.id)).toEqual(['role']);
    expect(g.off.map((r) => r.id)).toEqual(['roleOff']);
  });
});

describe('draftChanges with job roles', () => {
  it('putting a rule on a role sends the role and its members', () => {
    const r = rule('r1', { appliesTo: ['x'] });
    expect(draftChanges({ ...draftFrom(r), roleId: 'jr_a', appliesTo: ['a1'] }, r)).toEqual({ roleId: 'jr_a', appliesTo: ['a1'] });
  });
  it('taking it off a role sends null and the agents it keeps', () => {
    const r = rule('r1', { roleId: 'jr_a', appliesTo: ['a1'] });
    const d = draftFrom(r);
    expect(d.roleId).toBe('jr_a');
    expect(draftChanges({ ...d, roleId: null }, r)).toEqual({ roleId: null, appliesTo: ['a1'] });
  });
  it('an edit to a role rule never sends its agents on their own', () => {
    const r = rule('r1', { roleId: 'jr_a', appliesTo: ['a1'] });
    expect(draftChanges(draftFrom(r), r)).toBeNull();
    expect(draftChanges({ ...draftFrom(r), mode: 'watch' }, r)).toEqual({ mode: 'watch' });
  });
  it('a rule with no role saves its agents as before', () => {
    const r = rule('r1');
    expect(draftChanges({ ...draftFrom(r), appliesTo: ['b'] }, r)).toEqual({ appliesTo: ['b'] });
  });
});

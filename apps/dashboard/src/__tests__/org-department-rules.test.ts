import { describe, expect, it } from 'vitest';
import {
  changeLines, confirmedRules, coverage, departmentLine, departmentRulesByFleet, deptRuleProblem, deptStartParams, fleetState, needsAttention, offConfirm, parseChange,
  shortValue, summarize, weakerConfirm, type BaselineStatus,
} from '@/lib/org-baseline-card-view';
import { fleetRules } from '@/lib/org-baseline-params';
import type { OrgRule } from '@/lib/org-rules-model';

// Department rules (department managers MVP spec Rev 1.1, §3.2, §5.3, §5.5):
// what a fleet should hold, confirmation both ways through the engine's `on`
// list, the change log by rule id and stricter-only values. Pure, no server.

const NOW = Date.parse('2026-12-14T12:00:00Z');
const AT = '2026-12-14T11:00:00Z';
const rule = (id: string, ruleType: OrgRule['ruleType'], mode: OrgRule['mode'], params: Record<string, unknown> = {}, version = 1): OrgRule =>
  ({ id, ruleType, mode, params, response: null, alsoNotify: false, version, changedBy: 'u1', changedAt: AT });
const ORG_CAP = rule('or-cap', 'spend_cap', 'enforce', { dailyCap: 10, scope: 'day', unit: 'dollars' });
const ORG_ALLOW = rule('or-allow', 'model_allowlist', 'watch', { allowedModels: ['model-a', 'model-b'] });
const CLAIMS_CAP = rule('dr-cap', 'spend_cap', 'watch', { dailyCap: 5, scope: 'day', unit: 'dollars' });
const confirmed = (fleetId: string, held: OrgRule[], on = held.map((r) => r.id), status: BaselineStatus['status'] = 'applied'): BaselineStatus =>
  ({ fleetId, status, error: null, updatedAt: AT, on, rules: held.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version, ruleId: `g-${r.id}` })) });

describe('fleetRules', () => {
  it('the org’s rules, then the department’s that are on; with none, exactly the org’s list', () => {
    const orgOff = rule('or-kw', 'keyword', 'off', { keywords: ['a'] });
    expect(fleetRules([ORG_CAP, orgOff], [CLAIMS_CAP, rule('dr-off', 'keyword', 'off')]).map((r) => r.id)).toEqual(['or-cap', 'or-kw', 'dr-cap']);
    expect(fleetRules([ORG_CAP, orgOff])).toEqual([ORG_CAP, orgOff]);
    expect(fleetRules([ORG_CAP, orgOff], [])).toEqual([ORG_CAP, orgOff]);
  });
});

describe('confirmed both ways', () => {
  it('a fleet that should hold nothing but whose `on` still holds a rule: Removal failed, never Fully applied', () => {
    // The engine's reply {"rules": [], "on": ["still_installed_rule"]}, as recorded.
    const s: BaselineStatus = { fleetId: 'f1', status: 'partial', error: null, updatedAt: AT, rules: [], on: ['still_installed_rule'] };
    expect(fleetState(s, [], NOW)).not.toBe('full');
    expect(needsAttention(coverage(['f1'], []), [], [s], NOW)).toEqual([
      { fleetId: 'f1', kind: 'stale', rules: [], reason: 'A rule that should be gone is still on this fleet.', next: '', retry: true },
    ]);
    // Once `on` is empty, it is.
    expect(fleetState({ ...s, status: 'applied', on: [] }, [], NOW)).toBe('full');
  });

  it('every wanted rule confirmed but an old department rule still on: not full, listed', () => {
    const s = confirmed('f1', [ORG_CAP], ['or-cap', 'dr-old']);
    expect(fleetState(s, [ORG_CAP], NOW)).toBe('partial');
    expect(needsAttention(coverage(['f1'], []), [ORG_CAP], [s], NOW).map((a) => a.kind)).toEqual(['stale']);
  });

  it('a row from before `on` (null) reads as before until a sync fills it', () => {
    const old = { ...confirmed('f1', [ORG_CAP]), on: null };
    expect(fleetState(old, [ORG_CAP], NOW)).toBe('full');
    expect(fleetState({ ...old, rules: [] }, [], NOW)).toBe('full');
    expect(confirmedRules(old, [ORG_CAP, ORG_ALLOW])).toEqual([ORG_CAP]);
    // Left out: taken off once an applied sync holds no rule.
    expect(needsAttention(coverage(['f1'], ['f1']), [ORG_CAP], [{ ...old, rules: [] }], NOW)).toEqual([]);
    expect(needsAttention(coverage(['f1'], ['f1']), [ORG_CAP], [old], NOW).map((a) => a.kind)).toEqual(['remove']);
  });

  it('a first sync whose reply had no `on`: failed, the rules unconfirmed, never full', () => {
    const s: BaselineStatus = { fleetId: 'f1', status: 'failed', error: 'WhiteRoom didn’t confirm this rule. Retry.', updatedAt: AT, on: null, rules: [{ orgRuleId: 'or-cap', ruleType: 'spend_cap', version: 1 }] };
    expect(fleetState(s, [ORG_CAP], NOW)).toBe('none');
    expect(fleetState({ ...s, rules: [] }, [], NOW)).toBe('none');
  });

  it('a rule the engine confirmed but no longer lists in `on` isn’t counted', () => {
    expect(fleetState(confirmed('f1', [ORG_CAP, ORG_ALLOW], ['or-cap']), [ORG_CAP, ORG_ALLOW], NOW)).toBe('partial');
  });

  it('a fleet in a department is judged with its rules too; the rest with the org’s only', () => {
    const data = { departments: [{ id: 'd1', name: 'Claims', people: 1, rules: [CLAIMS_CAP] }, { id: 'd2', name: 'Sales', people: 1, rules: [] }], fleetDepartment: { f1: 'd1', f3: 'd2' } };
    const dept = departmentRulesByFleet(data);
    expect([...dept.keys()]).toEqual(['f1']);
    const statuses = [confirmed('f1', [ORG_CAP]), confirmed('f2', [ORG_CAP]), confirmed('f3', [ORG_CAP])];
    // f1 misses Claims' cap: Needs attention names it.
    expect(needsAttention(coverage(['f1', 'f2', 'f3'], []), [ORG_CAP], statuses, NOW, dept)).toMatchObject([{ fleetId: 'f1', kind: 'add', rules: ['spend_cap'] }]);
    expect(summarize(coverage(['f1', 'f2', 'f3'], []), [ORG_CAP], [confirmed('f1', [ORG_CAP, CLAIMS_CAP]), ...statuses.slice(1)], NOW, dept)).toMatchObject({ full: 3, attention: 0 });
  });

  it('pending is not applied: a fresh save shows Updating, whatever the wanted list', () => {
    const s = { ...confirmed('f1', [ORG_CAP]), status: 'pending' as const, updatedAt: '2026-12-14T11:59:00Z' };
    expect(fleetState(s, [ORG_CAP], NOW)).toBe('pending');
    expect(fleetState(s, [], NOW)).toBe('pending');
  });
});

describe('change log by rule id', () => {
  const snap = (dailyCap: number) => ({ mode: 'enforce', response: null, alsoNotify: false, params: { dailyCap, scope: 'day', unit: 'dollars' } });

  it('org $10 and Claims $5 caps on one fleet; the admin removes the org’s: counted removed while Claims’ stays', () => {
    const entry = parseChange({ id: '2', actor: 'Ana', createdAt: AT, action: 'baseline.save', details: { changes: [{ ruleType: 'spend_cap', ruleId: 'or-cap', before: snap(10), after: null }] } });
    expect(entry).toMatchObject({ kind: 'save', changes: [{ ruleId: 'or-cap' }] });
    const f1 = confirmed('f1', [CLAIMS_CAP]);
    const stillOrg = confirmed('f2', [CLAIMS_CAP, ORG_CAP]);
    expect(changeLines([entry], [], [f1, stillOrg], ['f1', 'f2'])[0]).toMatchObject({ text: 'Spend cap removed', applied: 1, of: 2 });
    // An older entry without the id keeps the type check: Claims' cap makes it look not removed.
    const old = parseChange({ id: '1', actor: 'Ana', createdAt: AT, action: 'baseline.save', details: { changes: [{ ruleType: 'spend_cap', before: snap(10), after: null }] } });
    expect(changeLines([old], [], [f1], ['f1'])[0].applied).toBe(0);
  });

  it('a department’s save shows in Changes under its name, with no count, and leaves the org’s counts alone', () => {
    const dept = parseChange({ id: '3', actor: 'Dana', createdAt: '2026-12-14T11:00:00Z', action: 'department_rules.save',
      details: { department: 'Claims', changes: [{ ruleType: 'spend_cap', ruleId: 'dr-cap', before: null, after: snap(5) }] } });
    expect(dept).toMatchObject({ kind: 'save', department: 'Claims' });
    const org = parseChange({ id: '2', actor: 'Ana', createdAt: AT, action: 'baseline.save', details: { changes: [{ ruleType: 'spend_cap', ruleId: 'or-cap', before: snap(10), after: null }] } });
    const lines = changeLines([dept, org], [], [confirmed('f1', [CLAIMS_CAP])], ['f1']);
    expect(lines.map((l) => [l.text, l.applied])).toEqual([['Claims: Spend cap added, Enforce', null], ['Spend cap removed', 1]]);
    // Details it can't read: still shown under the department, and the org's count stands.
    const bad = parseChange({ id: '4', actor: 'Dana', createdAt: '2026-12-14T11:30:00Z', action: 'department_rules.save', details: { department: 'Claims' } });
    expect(changeLines([bad, org], [], [confirmed('f1', [CLAIMS_CAP])], ['f1']).map((l) => [l.text, l.applied])).toEqual([['Claims: changed', null], ['Spend cap removed', 1]]);
  });
});

describe('stricter only', () => {
  const cap = (dailyCap: unknown, more: Record<string, unknown> = {}) => ({ dailyCap, scope: 'day', unit: 'dollars', ...more });

  it('numbers: the engine’s limits, in short words', () => {
    expect(deptRuleProblem('spend_cap', null, cap(NaN))).toBe('Enter a number.');
    expect(deptRuleProblem('spend_cap', null, cap(0))).toBe('Enter an amount above 0.');
    expect(deptRuleProblem('loop_breaker', null, { threshold: 2.5, scope: 'run' })).toBe('Enter a whole number.');
    expect(deptRuleProblem('loop_breaker', null, { threshold: 10_001, scope: 'run' })).toBe('Enter 1 to 10,000.');
    expect(deptRuleProblem('block_streak', null, { threshold: 1 })).toBe('Enter 2 to 100.');
    expect(deptRuleProblem('block_streak', null, { threshold: 2 })).toBeNull();
  });

  it('lower than the org’s when its rule is on with the same unit and window; any value when it is Off', () => {
    expect(deptRuleProblem('spend_cap', ORG_CAP, cap(12))).toBe('Only stricter than the org’s $10.');
    expect(deptRuleProblem('spend_cap', ORG_CAP, cap(10))).toBe('Only stricter than the org’s $10.');
    expect(deptRuleProblem('spend_cap', ORG_CAP, cap(5))).toBeNull();
    // Another unit or window sits beside the org's.
    expect(deptRuleProblem('spend_cap', ORG_CAP, cap(500, { unit: 'tokens' }))).toBeNull();
    expect(deptRuleProblem('spend_cap', ORG_CAP, cap(50, { scope: 'run' }))).toBeNull();
    expect(deptRuleProblem('spend_cap', { ...ORG_CAP, mode: 'off' }, cap(50))).toBeNull();
    const loop = rule('or-loop', 'loop_breaker', 'watch', { threshold: 5, scope: 'run' });
    expect(deptRuleProblem('loop_breaker', loop, { threshold: 5, scope: 'run' })).toBe('Only stricter than the org’s 5 same calls.');
    expect(deptRuleProblem('block_streak', rule('or-b', 'block_streak', 'enforce', { threshold: 3 }), { threshold: 3 })).toBe('Only stricter than the org’s 3 blocks in a row.');
  });

  it('models from the org’s, at least one; keywords add at least one word', () => {
    expect(deptRuleProblem('model_allowlist', ORG_ALLOW, { allowedModels: [] })).toBe('Pick at least one model.');
    expect(deptRuleProblem('model_allowlist', ORG_ALLOW, { allowedModels: ['model-z'] })).toBe('Pick from the org’s models.');
    expect(deptRuleProblem('model_allowlist', ORG_ALLOW, { allowedModels: ['model-a'] })).toBeNull();
    expect(deptRuleProblem('model_allowlist', { ...ORG_ALLOW, mode: 'off' }, { allowedModels: ['model-z'] })).toBeNull();
    const kw = rule('or-kw', 'keyword', 'enforce', { keywords: ['Harbor deal'] });
    expect(deptRuleProblem('keyword', kw, { keywords: [] })).toBe('Enter at least one word.');
    expect(deptRuleProblem('keyword', kw, { keywords: ['harbor  DEAL'] })).toBe('Enter at least one word the org’s list doesn’t have.');
    expect(deptRuleProblem('keyword', kw, { keywords: ['claim number'] })).toBeNull();
  });

  it('a rule not set yet starts just under the org’s', () => {
    expect(deptStartParams('spend_cap', ORG_CAP, {})).toEqual(cap(9));
    expect(deptStartParams('block_streak', rule('x', 'block_streak', 'watch', { threshold: 2 }), {})).toEqual({ threshold: 2 });
    expect(deptStartParams('model_allowlist', ORG_ALLOW, {})).toEqual({ allowedModels: ['model-a', 'model-b'] });
    expect(deptStartParams('keyword', null, { keywords: [] })).toEqual({ keywords: [] });
  });
});

describe('words', () => {
  it('values with their units, a department’s line, and its confirms', () => {
    expect(shortValue('spend_cap', ORG_CAP.params)).toBe('$10');
    expect(shortValue('spend_cap', { dailyCap: 2_000_000, unit: 'tokens', scope: 'run' })).toBe('2,000,000 tokens per run');
    expect(shortValue('model_allowlist', { allowedModels: ['a'] })).toBe('1 model');
    expect(shortValue('loop_breaker', { threshold: 5 })).toBe('5 same calls');
    expect(departmentLine([CLAIMS_CAP, rule('dr-kw', 'keyword', 'enforce', { keywords: ['a', 'b'] })])).toBe('Spend cap $5 (Watch) · Keywords 2 words (Enforce)');
    expect(departmentLine([])).toBe('No rules of its own');
    expect(offConfirm('Claims', 'Keywords', 6)).toEqual({ title: 'Make it weaker?', body: 'Claims’ Keywords rule comes off 6 fleets. The org’s rule stays.' });
    expect(weakerConfirm('Spend cap', 2, 'Legal').title).toBe('Make Legal’s Spend cap weaker in 2 fleets?');
  });
});

import { describe, expect, it } from 'vitest';
import {
  busiestAgentDayUsd, caughtByFleet, caughtLine, changeLines, coverage, enforceConfirm, entryText, fleetState, isWeaker, needsAttention,
  orgTypesIn, parseChange, startingCap, summarize, valueLine, weakerConfirm, type BaselineRule, type BaselineStatus,
} from '@/lib/org-baseline-card-view';
import type { SnapshotFleet } from '@/lib/org-snapshot';

// Org baseline card (spec Rev 2, §3.2, §11): every count from the current
// fleet list; Fully applied only when the engine confirmed every org rule
// at its current settings; Changes from the org's audit log.

const NOW = Date.parse('2026-12-13T14:05:00Z');
const rule = (id: string, ruleType: BaselineRule['ruleType'], mode: BaselineRule['mode'], version = 1, params: Record<string, unknown> = {}, response: BaselineRule['response'] = null): BaselineRule =>
  ({ id, ruleType, mode, version, params, response, alsoNotify: false, changedBy: 'u1', changedAt: '2026-12-13T00:00:00Z' });
const RULES = [rule('or-a', 'model_allowlist', 'watch', 1, { allowedModels: ['model-a', 'model-b', 'model-c'] }), rule('or-c', 'spend_cap', 'enforce', 2, { dailyCap: 60, scope: 'day', unit: 'dollars' }, 'block')];
const ok = (fleetId: string, rules = RULES, status: BaselineStatus['status'] = 'applied', updatedAt = '2026-12-13T14:00:00Z'): BaselineStatus =>
  ({ fleetId, status, error: null, updatedAt, rules: rules.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version, ruleId: `gr-${r.id}` })) });

describe('coverage and Fully applied', () => {
  const ids = ['f1', 'f2', 'f3', 'f4', 'sandbox-x'];

  it('never counts Sandbox fleets; left out only fleets still in the org', () => {
    const c = coverage(ids, ['f4', 'gone']);
    expect(c).toEqual({ eligible: ['f1', 'f2', 'f3', 'f4'], covered: ['f1', 'f2', 'f3'], leftOut: ['f4'] });
  });

  it('a fleet is fully applied only with every rule confirmed at its current version', () => {
    expect(fleetState(ok('f1'), RULES, NOW)).toBe('full');
    // The engine holds the spend cap at an older version: not full.
    const old = ok('f1'); old.rules[1].version = 1;
    expect(fleetState(old, RULES, NOW)).toBe('partial');
    const refused = ok('f1', RULES, 'partial'); refused.rules[0] = { ...refused.rules[0], ruleId: undefined, error: 'You can have up to 50 rules for all agents.' };
    expect(fleetState(refused, RULES, NOW)).toBe('partial');
    expect(fleetState(undefined, RULES, NOW)).toBe('none');
    expect(fleetState(ok('f1', RULES, 'pending', '2026-12-13T14:04:00Z'), RULES, NOW)).toBe('pending');
    // Pending past the fan-out's window: no longer in progress.
    expect(fleetState(ok('f1', [], 'pending', '2026-12-13T13:00:00Z'), RULES, NOW)).toBe('none');
  });

  it('tiles count from the current fleet list, and change when a fleet is left out', () => {
    const refused = ok('f3', RULES, 'partial'); refused.rules[1] = { ...refused.rules[1], ruleId: undefined, error: 'You can have up to 50 rules for all agents.' };
    const statuses = [ok('f1'), ok('f2'), refused, ok('f4')];
    const all = summarize(coverage(ids, []), RULES, statuses, NOW);
    expect(all).toMatchObject({ rulesOn: 2, enforce: 1, watch: 1, covered: 4, eligible: 4, leftOut: 0, full: 3, partly: 1, attention: 1 });
    const less = summarize(coverage(ids, ['f3']), RULES, statuses, NOW);
    expect(less).toMatchObject({ covered: 3, leftOut: 1, full: 3, partly: 0, attention: 0 });
  });

  it('Needs attention names the fleet, the rule, the engine’s words and what to do', () => {
    const refused = ok('f3', RULES, 'partial'); refused.rules[1] = { ...refused.rules[1], ruleId: undefined, error: 'You can have up to 50 rules for all agents.' };
    const a = needsAttention(coverage(['f1', 'f3', 'f5'], []), RULES, [ok('f1'), refused, { ...ok('f5', [], 'failed'), error: 'Couldn’t add. The fleet’s owner needs to open it once.' }], NOW);
    expect(a).toEqual([
      { fleetId: 'f3', rules: ['spend_cap'], reason: 'You can have up to 50 rules for all agents.', next: 'Ask its owner to remove one, then Retry.' },
      { fleetId: 'f5', rules: ['model_allowlist', 'spend_cap'], reason: 'Couldn’t add. The fleet’s owner needs to open it once.', next: 'Ask its owner to open it once, then Retry.' },
    ]);
  });
});

describe('what a rule caught', () => {
  const fleet = (fleetId: string, blocked: number, flagged: number): SnapshotFleet => ({
    fleetId, exists: true, agents: [], truncated: false, controls: [], agentKey: 'off', packs: [],
    orgRules: [{ orgRuleId: 'or-a', ruleId: 'gr-1', mode: 'watch', version: 1, blocked: 0, flagged }, { orgRuleId: 'or-c', ruleId: 'gr-2', mode: 'enforce', version: 2, blocked, flagged: 0 }],
  });
  const fleets = [fleet('f1', 4, 29), fleet('f2', 0, 9), fleet('f3', 2, 3), fleet('left-out', 50, 50)];

  it('counts covered fleets only, Watch as would-have and Enforce as done', () => {
    const covered = ['f1', 'f2', 'f3'];
    expect(caughtLine(RULES[0], caughtByFleet(RULES[0], fleets, covered))).toBe('Would have blocked 41 in 3 fleets');
    expect(caughtLine(RULES[1], caughtByFleet(RULES[1], fleets, covered))).toBe('Blocked 6 in 2 fleets');
    expect(caughtLine(rule('or-a', 'block_streak', 'watch'), caughtByFleet(rule('or-a', 'block_streak', 'watch'), fleets, covered))).toBe('Would have paused 41 in 3 fleets');
    expect(caughtLine(RULES[0], [])).toBe('Nothing caught');
  });

  it('the grid tags only cells whose fleet holds an org rule of that type', () => {
    expect([...orgTypesIn(fleets[0], RULES)].sort()).toEqual(['model_allowlist', 'spend_cap']);
    expect(orgTypesIn({ fleetId: 'x', exists: false }, RULES).size).toBe(0);
  });

  it('the setup cap is about twice the busiest agent’s day at $3 per million tokens', () => {
    const f: SnapshotFleet = { fleetId: 'f1', exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents: [
      { agentId: 'a', lastCallHour: null, models: [{ provider: 'p', model: 'm', maker: 'x', servedFrom: 'p', servedTag: 'seen', calls: 1, costMicros: 0, tokens: 300_000_000 }] },
      { agentId: 'b', lastCallHour: null, models: [{ provider: 'p', model: 'm', maker: 'x', servedFrom: 'p', servedTag: 'seen', calls: 1, costMicros: 0, tokens: 1_000 }] },
    ] };
    expect(busiestAgentDayUsd([f], 30, ['f1'])).toBeCloseTo(30);
    expect(startingCap(30)).toBe(60);
    expect(startingCap(null)).toBe(50);
    expect(busiestAgentDayUsd([f], 30, [])).toBeNull();
  });

  it('values read in one line, markers counted', () => {
    expect(valueLine('model_allowlist', { allowedModels: ['a', 'b', 'c', 'd'] })).toBe('4 models: a, b, +2');
    expect(valueLine('keyword', { keywords: ['Project Falcon', 'wrmk3fa9c1e07d2b84aa'] })).toBe('“Project Falcon”, 1 marker');
    expect(valueLine('spend_cap', { dailyCap: 60, scope: 'day', unit: 'dollars' })).toBe('$60 per agent per day');
  });
});

describe('confirms', () => {
  it('Watch → Enforce names what it does and the counts by fleet', () => {
    const c = enforceConfirm('Model allowlist', 'block', 12, [{ fleetId: 'claims-intake', n: 29 }, { fleetId: 'lead-gen', n: 9 }, { fleetId: 'ria-chat', n: 3 }, { fleetId: 'ops', n: 0 }], 7);
    expect(c.title).toBe('Enforce the Model allowlist in 12 fleets?');
    expect(c.body).toBe('When it acts, it will block the call. In the last 7 days it would have acted 41 times in 3 fleets: claims-intake (29), lead-gen (9), ria-chat (3).');
    expect(enforceConfirm('Spend cap', 'pause', 1, [], 30).body).toBe('When it acts, it will pause the agent. In the last 30 days it wouldn’t have acted in any fleet.');
    expect(weakerConfirm('Spend cap', 12).title).toBe('Make the org’s Spend cap weaker in 12 fleets?');
  });

  it('weaker: a lower mode, a softer response, a higher cap or count, more models, fewer keywords', () => {
    const s = (mode: BaselineRule['mode'], params: Record<string, unknown>, response: BaselineRule['response'] = null) => ({ mode, response, alsoNotify: false, params });
    const cap = { dailyCap: 60, scope: 'day', unit: 'dollars' };
    expect(isWeaker('spend_cap', s('enforce', cap), s('watch', cap))).toBe(true);
    expect(isWeaker('spend_cap', s('watch', cap), s('watch', { ...cap, dailyCap: 80 }))).toBe(true);
    expect(isWeaker('spend_cap', s('watch', cap), s('watch', { ...cap, dailyCap: 40 }))).toBe(false);
    expect(isWeaker('spend_cap', s('enforce', cap, 'stop'), s('enforce', cap, 'notify'))).toBe(true);
    expect(isWeaker('model_allowlist', s('watch', { allowedModels: ['a'] }), s('watch', { allowedModels: ['a', 'b'] }))).toBe(true);
    expect(isWeaker('model_allowlist', s('watch', { allowedModels: ['a', 'b'] }), s('watch', { allowedModels: ['a'] }))).toBe(false);
    expect(isWeaker('keyword', s('watch', { keywords: ['x', 'y'] }), s('watch', { keywords: ['x'] }))).toBe(true);
    expect(isWeaker('loop_breaker', s('watch', { threshold: 5 }), s('watch', { threshold: 8 }))).toBe(true);
    expect(isWeaker('loop_breaker', s('watch', { threshold: 5 }), s('enforce', { threshold: 5 }))).toBe(false);
  });
});

describe('Changes', () => {
  const snap = (mode: string, params: Record<string, unknown> = {}) => ({ mode, response: null, alsoNotify: false, params });
  const raw = [
    { id: '3', actor: 'Priya Shah', createdAt: '2026-12-13T14:05:00Z', details: { changes: [{ ruleType: 'spend_cap', before: snap('watch', { dailyCap: 60, unit: 'dollars', scope: 'day' }), after: snap('enforce', { dailyCap: 60, unit: 'dollars', scope: 'day' }) }] } },
    { id: '1', actor: null, createdAt: '2026-12-13T09:12:00Z', details: { changes: [{ ruleType: 'model_allowlist', before: null, after: snap('watch') }, { ruleType: 'spend_cap', before: null, after: snap('watch') }] } },
    { id: 'x', actor: 'Bo', createdAt: '2026-12-13T10:00:00Z', details: { leftOut: ['f1'] } },
  ];

  it('parses only baseline saves, and words them', () => {
    const parsed = raw.map(parseChange);
    expect(parsed[2]).toBeNull();
    expect(entryText(parsed[0]!)).toBe('Spend cap Watch → Enforce');
    expect(entryText(parsed[1]!)).toBe('Baseline set up · 2 rules, all Watch');
    expect(entryText({ id: 'k', actor: null, createdAt: '', changes: [{ ruleType: 'keyword', before: snap('watch', { keywords: ['a'] }) as never, after: snap('watch', { keywords: ['a', 'Harbor deal'] }) as never }] })).toBe('Keywords Added “Harbor deal”');
  });

  it('counts how many covered fleets took each save, from the versions worked back', () => {
    const entries = raw.map(parseChange).filter((e) => e !== null);
    // f1 has the cap at v2 (the Enforce save); f2 still at v1; f3 has neither.
    const f2 = ok('f2'); f2.rules[1].version = 1;
    const lines = changeLines(entries, RULES, [ok('f1'), f2], ['f1', 'f2', 'f3']);
    expect(lines.map((l) => [l.text, l.applied, l.of, l.actor])).toEqual([
      ['Spend cap Watch → Enforce', 1, 3, 'Priya Shah'],
      ['Baseline set up · 2 rules, all Watch', 2, 3, 'An admin'],
    ]);
    // A fleet left out drops from both numbers.
    expect(changeLines(entries, RULES, [ok('f1'), f2], ['f1'])[0]).toMatchObject({ applied: 1, of: 1 });
  });
});

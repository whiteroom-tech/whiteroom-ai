import { describe, expect, it } from 'vitest';
import {
  busiestAgentDayUsd, capHint, caughtByFleet, caughtLine, changeLines, coverage, enforceConfirm, entryText, firstSetup, fleetState, isWeaker,
  needsAttention, nextStep, orgTypesIn, paramsProblem, parseChange, responseOf, RULE_CAT, RULE_NAME, startingCap, summarize, valueLine,
  weakerConfirm, type BaselineChange, type BaselineStatus,
} from '@/lib/org-baseline-card-view';
import { ORG_RULE_TYPES } from '@/lib/org-baseline-params';
import { allowedResponses } from '@/lib/org-rule-responses';
import type { OrgRule } from '@/lib/org-rules-model';
import { RULE_CATEGORY, RULE_LABELS } from '@/lib/governance';
import type { SnapshotFleet } from '@/lib/org-snapshot';

// Org baseline card (spec Rev 2, §3.2, §11): every count from the current
// fleet list; Fully applied only when the engine confirmed every org rule
// at its current settings; Changes from the org's audit log.

const NOW = Date.parse('2026-12-13T14:05:00Z');
const rule = (id: string, ruleType: OrgRule['ruleType'], mode: OrgRule['mode'], version = 1, params: Record<string, unknown> = {}, response: OrgRule['response'] = null): OrgRule =>
  ({ id, ruleType, mode, version, params, response, alsoNotify: false, changedBy: 'u1', changedAt: '2026-12-13T00:00:00Z' });
const RULES = [rule('or-a', 'model_allowlist', 'watch', 1, { allowedModels: ['model-a', 'model-b', 'model-c'] }), rule('or-c', 'spend_cap', 'enforce', 2, { dailyCap: 60, scope: 'day', unit: 'dollars' }, 'block')];
const ok = (fleetId: string, rules = RULES, status: BaselineStatus['status'] = 'applied', updatedAt = '2026-12-13T14:00:00Z'): BaselineStatus =>
  ({ fleetId, status, error: null, updatedAt, on: rules.map((r) => r.id), rules: rules.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version, ruleId: `gr-${r.id}` })) });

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
    // f3 left out, and its sync took the org's rules off.
    const off: BaselineStatus = { fleetId: 'f3', status: 'applied', error: null, rules: [], on: [], updatedAt: '2026-12-13T14:01:00Z' };
    const less = summarize(coverage(ids, ['f3']), RULES, [ok('f1'), ok('f2'), off, ok('f4')], NOW);
    expect(less).toMatchObject({ covered: 3, leftOut: 1, full: 3, partly: 0, attention: 0 });
  });

  it('Needs attention names the fleet, the rule, the engine’s words and what to do', () => {
    const refused = ok('f3', RULES, 'partial'); refused.rules[1] = { ...refused.rules[1], ruleId: undefined, error: 'You can have up to 50 rules for all agents.' };
    const a = needsAttention(coverage(['f1', 'f3', 'f5'], []), RULES, [ok('f1'), refused, { ...ok('f5', [], 'failed'), error: 'Couldn’t add. The fleet’s owner needs to open it once.' }], NOW);
    expect(a).toEqual([
      { fleetId: 'f3', kind: 'add', rules: ['spend_cap'], reason: 'You can have up to 50 rules for all agents.', next: 'Ask its owner to remove one, then Retry.', retry: true },
      { fleetId: 'f5', kind: 'add', rules: ['model_allowlist', 'spend_cap'], reason: 'Couldn’t add. The fleet’s owner needs to open it once.', next: 'Ask its owner to open it once, then Retry.', retry: true },
    ]);
  });

  it('every rule confirmed at its version is full, whatever the row’s status: never listed with nothing missing', () => {
    for (const status of ['partial', 'failed'] as const) {
      const s = { ...ok('f1', RULES, status), error: 'Couldn’t reach this fleet. Try again in a minute.' };
      expect(fleetState(s, RULES, NOW)).toBe('full');
      expect(needsAttention(coverage(['f1'], []), RULES, [s], NOW)).toEqual([]);
      expect(summarize(coverage(['f1'], []), RULES, [s], NOW)).toMatchObject({ full: 1, partly: 0, attention: 0 });
    }
  });

  it('a left-out fleet whose rules couldn’t come off is listed and counted; one that lost them, or never had them, isn’t', () => {
    const cov = coverage(['f1', 'f2', 'f3', 'f4', 'f5'], ['f2', 'f3', 'f4', 'f5']);
    const statuses: BaselineStatus[] = [
      ok('f1'),
      { fleetId: 'f2', status: 'failed', error: 'Couldn’t reach this fleet. Try again in a minute.', rules: [], on: null, updatedAt: '2026-12-13T14:00:00Z' },
      { fleetId: 'f3', status: 'applied', error: null, rules: [], on: [], updatedAt: '2026-12-13T14:00:00Z' },
      { fleetId: 'f4', status: 'pending', error: null, rules: [], on: [], updatedAt: '2026-12-13T14:04:30Z' },
      // f5: no row, never had org rules.
    ];
    expect(needsAttention(cov, RULES, statuses, NOW)).toEqual([
      { fleetId: 'f2', kind: 'remove', rules: [], reason: 'Couldn’t reach this fleet. Try again in a minute.', next: '', retry: true },
    ]);
    expect(summarize(cov, RULES, statuses, NOW).attention).toBe(1);
    // Still pending after the fan-out's window: it never answered.
    const late = needsAttention(cov, RULES, statuses, Date.parse('2026-12-13T14:30:00Z'));
    expect(late.map((a) => [a.fleetId, a.reason])).toEqual([['f2', 'Couldn’t reach this fleet. Try again in a minute.'], ['f4', 'Not taken off yet.']]);
  });

  it('a fleet that no longer exists has no Retry: it drops off when unlinked', () => {
    expect(nextStep('This fleet no longer exists.')).toEqual({ next: 'It drops off this list when the fleet is unlinked from its owner.', retry: false });
    const a = needsAttention(coverage(['f1'], []), RULES, [{ ...ok('f1', [], 'failed'), error: 'This fleet no longer exists.' }], NOW);
    expect(a[0]).toMatchObject({ retry: false, next: 'It drops off this list when the fleet is unlinked from its owner.' });
  });

  it('the progress view is for first setup only', () => {
    const setup: BaselineChange = { id: '1', kind: 'save', actor: null, createdAt: '2026-12-13T09:00:00Z', changes: [{ ruleType: 'spend_cap', before: null, after: { mode: 'watch', response: null, alsoNotify: false, params: {} } }] };
    const later: BaselineChange = { id: '2', kind: 'save', actor: null, createdAt: '2026-12-13T10:00:00Z', changes: [{ ruleType: 'keyword', before: null, after: { mode: 'watch', response: null, alsoNotify: false, params: {} } }] };
    const out: BaselineChange = { id: '3', kind: 'exclusions', actor: null, createdAt: '2026-12-13T09:30:00Z', leftOut: ['f1'], putBack: [] };
    expect(firstSetup([setup])).toBe(true);
    expect(firstSetup([out, setup])).toBe(true);
    expect(firstSetup([later, setup])).toBe(false);
    expect(firstSetup([{ id: '9', kind: 'unreadable', actor: null, createdAt: '' }, setup])).toBe(false);
    expect(firstSetup([])).toBe(false);
    // A full window may not reach the setup save: a later add of an unset type isn't mistaken for setup.
    const full = Array.from({ length: 10 }, (_, i): BaselineChange => ({ ...out, id: `x${i}` }));
    expect(firstSetup([later, ...full.slice(1)])).toBe(false);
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

  it('the setup cap is about twice the busiest agent’s average day at $3 per million tokens', () => {
    const f: SnapshotFleet = { fleetId: 'f1', exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents: [
      { agentId: 'a', lastCallHour: null, models: [{ provider: 'p', model: 'm', maker: 'x', servedFrom: 'p', servedTag: 'seen', calls: 1, costMicros: 0, tokens: 300_000_000 }] },
      { agentId: 'b', lastCallHour: null, models: [{ provider: 'p', model: 'm', maker: 'x', servedFrom: 'p', servedTag: 'seen', calls: 1, costMicros: 0, tokens: 1_000 }] },
    ] };
    expect(busiestAgentDayUsd([f], 30, ['f1'])).toBeCloseTo(30);
    expect(startingCap(30)).toBe(60);
    expect(startingCap(null)).toBe(50);
    expect(busiestAgentDayUsd([f], 30, [])).toBeNull();
    expect(capHint(30)).toBe('About twice your busiest agent’s average day ($30). Counted at $3 per million tokens.');
    expect(capHint(null)).toBe('No spend in the last 30 days to go by. Counted at $3 per million tokens.');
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

  it('Enforce from Off has nothing to go by; edited values say the counts are for the current settings; a looser edit says so too', () => {
    const hit = [{ fleetId: 'f1', n: 4 }];
    expect(enforceConfirm('Spend cap', 'block', 3, hit, 7, { wasOff: true }).body).toBe('When it acts, it will block the call. It was off, so there’s nothing to go by.');
    expect(enforceConfirm('Spend cap', 'block', 3, hit, 7, { paramsEdited: true }).body)
      .toBe('When it acts, it will block the call. In the last 7 days it would have acted 4 times in 1 fleet: f1 (4). These are for the current settings.');
    expect(enforceConfirm('Spend cap', 'block', 3, hit, 7, { weaker: true }).body).toContain('This change also loosens its settings, so fleets that rely on it will be less protected.');
  });

  it('weaker: a lower mode, a softer response, a higher cap or count, more models, fewer keywords', () => {
    const s = (mode: OrgRule['mode'], params: Record<string, unknown>, response: OrgRule['response'] = null) => ({ mode, response, alsoNotify: false, params });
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

  it('weaker: any other setting changed, or a blank number, asks', () => {
    const s = (params: Record<string, unknown>) => ({ mode: 'watch' as const, response: null, alsoNotify: false, params });
    expect(isWeaker('keyword', s({ keywords: ['x'], wholeWord: true }), s({ keywords: ['x'], wholeWord: false }))).toBe(true);
    expect(isWeaker('loop_breaker', s({ threshold: 5, scope: 'run' }), s({ threshold: 5, scope: 'agent' }))).toBe(true);
    expect(isWeaker('loop_breaker', s({ threshold: 5 }), s({ threshold: 5, ignoreTools: ['search'] }))).toBe(true);
    expect(isWeaker('loop_breaker', s({ threshold: 5 }), s({ threshold: NaN }))).toBe(true);
    expect(isWeaker('spend_cap', s({ dailyCap: 60, scope: 'day', unit: 'dollars' }), s({ dailyCap: NaN, scope: 'day', unit: 'dollars' }))).toBe(true);
    // Unchanged extra settings, and a missing key vs null, don't ask.
    expect(isWeaker('loop_breaker', s({ threshold: 5, scope: 'run' }), s({ threshold: 4, scope: 'run' }))).toBe(false);
    expect(isWeaker('keyword', s({ keywords: ['x'], where: null }), s({ keywords: ['x', 'y'] }))).toBe(false);
  });

  it('weaker: dropping Also alert while blocking; any cap unit or period change; never from Off', () => {
    const cap = { dailyCap: 60, scope: 'day', unit: 'dollars' };
    const blocking = (alsoNotify: boolean, params = cap) => ({ mode: 'enforce' as const, response: 'block' as const, alsoNotify, params });
    expect(isWeaker('spend_cap', blocking(true), blocking(false))).toBe(true);
    expect(isWeaker('spend_cap', blocking(false), blocking(true))).toBe(false);
    expect(isWeaker('spend_cap', blocking(false), blocking(false, { ...cap, unit: 'tokens', dailyCap: 1 }))).toBe(true);
    expect(isWeaker('spend_cap', blocking(false), blocking(false, { ...cap, scope: 'run' }))).toBe(true);
    const off = { mode: 'off' as const, response: null, alsoNotify: false, params: { allowedModels: ['a'] } };
    expect(isWeaker('model_allowlist', off, { ...off, mode: 'watch', params: { allowedModels: ['a', 'b', 'c'] } })).toBe(false);
  });
});

describe('Changes', () => {
  const snap = (mode: string, params: Record<string, unknown> = {}) => ({ mode, response: null, alsoNotify: false, params });
  const raw = [
    { id: '3', actor: 'Priya Shah', createdAt: '2026-12-13T14:05:00Z', action: 'baseline.save', details: { changes: [{ ruleType: 'spend_cap', before: snap('watch', { dailyCap: 60, unit: 'dollars', scope: 'day' }), after: snap('enforce', { dailyCap: 60, unit: 'dollars', scope: 'day' }) }] } },
    { id: '1', actor: null, createdAt: '2026-12-13T09:12:00Z', action: 'baseline.save', details: { changes: [{ ruleType: 'model_allowlist', before: null, after: snap('watch') }, { ruleType: 'spend_cap', before: null, after: snap('watch') }] } },
    { id: 'x', actor: 'Bo', createdAt: '2026-12-13T10:00:00Z', action: 'baseline.exclusions', details: { leftOut: ['f1'], putBack: ['f7', 'f8'] } },
    { id: 'y', actor: 'Bo', createdAt: '2026-12-13T10:30:00Z', action: 'baseline.save', details: { leftOut: ['f1'] } },
  ];

  it('parses saves and exclusions, keeps the rest as unreadable, and words them', () => {
    const parsed = raw.map(parseChange);
    expect(parsed.map((p) => p.kind)).toEqual(['save', 'save', 'exclusions', 'unreadable']);
    expect(entryText(parsed[0])).toBe('Spend cap Watch → Enforce');
    expect(entryText(parsed[1])).toBe('Baseline set up · 2 rules, all Watch');
    expect(entryText(parsed[2])).toBe('Left out f1, Put back 2 fleets');
    expect(entryText({ id: 'k', kind: 'save', actor: null, createdAt: '', changes: [{ ruleType: 'keyword', before: snap('watch', { keywords: ['a'] }) as never, after: snap('watch', { keywords: ['a', 'Harbor deal'] }) as never }] })).toBe('Keywords Added “Harbor deal”');
  });

  it('counts how many covered fleets took each save, from the versions worked back; fleets left out carry no count', () => {
    const entries = raw.slice(0, 3).map(parseChange);
    // f1 has the cap at v2 (the Enforce save); f2 still at v1; f3 has neither.
    const f2 = ok('f2'); f2.rules[1].version = 1;
    const lines = changeLines(entries, RULES, [ok('f1'), f2], ['f1', 'f2', 'f3']);
    expect(lines.map((l) => [l.text, l.applied, l.of, l.actor])).toEqual([
      ['Spend cap Watch → Enforce', 1, 3, 'Priya Shah'],
      ['Left out f1, Put back 2 fleets', null, 3, 'Bo'],
      ['Baseline set up · 2 rules, all Watch', 2, 3, 'An admin'],
    ]);
    // A fleet left out drops from both numbers.
    expect(changeLines(entries, RULES, [ok('f1'), f2], ['f1'])[0]).toMatchObject({ applied: 1, of: 1 });
  });

  const save = (id: string, at: string, changes: Array<{ ruleType: string; before: unknown; after: unknown }>): BaselineChange =>
    ({ id, kind: 'save', actor: 'A', createdAt: at, changes: changes as never });
  const capAt = (n: number) => snap('watch', { dailyCap: n, unit: 'dollars', scope: 'day' });

  it('walks one type’s version back across several saves', () => {
    const cap3 = rule('or-c', 'spend_cap', 'watch', 3, { dailyCap: 30, scope: 'day', unit: 'dollars' });
    const entries = [
      save('3', '2026-12-13T12:00:00Z', [{ ruleType: 'spend_cap', before: capAt(40), after: capAt(30) }]),
      save('2', '2026-12-13T11:00:00Z', [{ ruleType: 'spend_cap', before: capAt(50), after: capAt(40) }]),
      save('1', '2026-12-13T10:00:00Z', [{ ruleType: 'spend_cap', before: null, after: capAt(50) }]),
    ];
    const at = (fleetId: string, version: number): BaselineStatus => ({ ...ok(fleetId, [cap3]), rules: [{ orgRuleId: 'or-c', ruleType: 'spend_cap', version, ruleId: 'g' }] });
    // f1 at v3, f2 at v2, f3 at v1: v3 taken by 1, v2 by 2, v1 by 3.
    expect(changeLines(entries, [cap3], [at('f1', 3), at('f2', 2), at('f3', 1)], ['f1', 'f2', 'f3']).map((l) => l.applied)).toEqual([1, 2, 3]);
  });

  it('a removal: taken by fleets that no longer hold the type; saves before it carry no count', () => {
    const entries = [
      save('2', '2026-12-13T12:00:00Z', [{ ruleType: 'spend_cap', before: capAt(50), after: null }]),
      save('1', '2026-12-13T10:00:00Z', [{ ruleType: 'spend_cap', before: null, after: capAt(50) }]),
    ];
    const still: BaselineStatus = { ...ok('f2', []), rules: [{ orgRuleId: 'old', ruleType: 'spend_cap', version: 1, ruleId: 'g' }] };
    const lines = changeLines(entries, [], [ok('f1', []), still], ['f1', 'f2']);
    expect(lines.map((l) => [l.text, l.applied])).toEqual([['Spend cap removed', 1], ['Spend cap added, Watch', null]]);
  });

  it('an entry the page can’t read, or a type it can’t work back (known === false), leaves older counts out', () => {
    const cap = rule('or-c', 'spend_cap', 'watch', 2, { dailyCap: 30, scope: 'day', unit: 'dollars' });
    const st = { ...ok('f1', [cap]) };
    // The unreadable entry is newest: everything older has no count.
    const lost = changeLines([{ id: 'u', kind: 'unreadable', actor: null, createdAt: '2026-12-13T13:00:00Z' }, save('2', '2026-12-13T12:00:00Z', [{ ruleType: 'spend_cap', before: capAt(40), after: capAt(30) }])], [cap], [st], ['f1']);
    expect(lost.map((l) => l.applied)).toEqual([null]);
    // A save of a type that isn't an org rule now (known === false): no count.
    const unknown = changeLines([save('2', '2026-12-13T12:00:00Z', [{ ruleType: 'keyword', before: snap('watch', { keywords: ['a'] }), after: snap('watch', { keywords: ['b'] }) }])], [cap], [st], ['f1']);
    expect(unknown[0].applied).toBeNull();
  });
});

describe('names, responses and values', () => {
  it('the fleet page’s names; its responses, with Block the default where the type has it', () => {
    for (const t of ORG_RULE_TYPES) {
      expect(RULE_NAME[t]).toBe(RULE_LABELS[t]);
      expect(RULE_CAT[t]).toBe(RULE_CATEGORY[t]);
    }
    expect(allowedResponses('block_streak')).toEqual(['pause', 'stop', 'notify']);
    expect(allowedResponses('spend_cap')).toEqual(['block', 'pause', 'stop', 'notify']);
    expect(responseOf({ ruleType: 'block_streak', response: null })).toBe('pause');
    expect(responseOf({ ruleType: 'keyword', response: null })).toBe('block');
    expect(responseOf({ ruleType: 'not_an_org_type', response: null })).toBe('block');
    expect(responseOf({ ruleType: 'keyword', response: 'stop' })).toBe('stop');
  });

  it('paramsProblem: the save’s own refusals', () => {
    expect(paramsProblem('block_streak', { threshold: 1 })).toBe('Repeated blocks: a whole number from 2 to 100.');
    expect(paramsProblem('model_allowlist', { allowedModels: [] })).toBe('Approved models: add at least one.');
    expect(paramsProblem('keyword', { keywords: ['x'.repeat(51)] })).toBe('Keywords: each 1 to 50 characters.');
    expect(paramsProblem('spend_cap', { dailyCap: 60, scope: 'day', unit: 'dollars' })).toBeNull();
  });
});

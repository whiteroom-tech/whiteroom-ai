// Controls' two tiles and row bars (Dashboard UX spec C3, polish spec 5.1):
// every number a chart or caption shows is the number the old lead line showed
// for the same input. Also the row's short condition and Recent changes' groups.
import { describe, expect, it } from 'vitest';
import { changeGroups, CONDITION_COUNT_FROM, CONDITION_ROW_MAX, ruleGroups, ruleListOf, leadCounts, matchParts, modeCaption, modeParts, modesWithoutBlock, rowCount, rowMeter, rowMeters, ruleConditionShort, ruleConditionText, type RowCountCtx } from '@/lib/controls-view';
import { tallyFromRuleActions, tallyTotal } from '@/lib/governance';
import type { GovernanceRule, RuleActionCounts } from '@/lib/whiteroom/types';

let n = 0;
const rule = (over: Partial<GovernanceRule>): GovernanceRule => ({
  id: `r${++n}`, fleetId: 'f', ruleType: 'spend_cap', params: { dailyCap: 190, scope: 'day', unit: 'dollars' },
  mode: 'watch', response: 'block', appliesTo: 'all', version: 1, changedBy: 'test', changedAt: '2026-10-20T00:00:00Z', ...over,
});
const week = (c: Partial<RuleActionCounts>): RuleActionCounts => ({ blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0, ...c });

describe('Rules by mode', () => {
  it('its parts are the lead line’s counts, and add up to its total', () => {
    const rules = [
      rule({ mode: 'enforce' }), rule({ mode: 'enforce', response: 'pause' }), rule({ mode: 'enforce', response: 'notify' }),
      rule({}), rule({}), rule({ mode: 'off' }),
      // Not set up: left out of the lead line, so out of the bar too.
      rule({ ruleType: 'tool_list', params: { blockedTools: [] } }),
    ];
    const lead = leadCounts(rules);
    const parts = modeParts(lead);
    expect(parts.map((p) => [p.label, p.value])).toEqual([['Enforce', lead.enforce], ['Alert only', lead.alert], ['Watch', lead.watch], ['Off', lead.off]]);
    expect(parts.map((p) => p.value)).toEqual([2, 1, 2, 1]);
    expect(parts.reduce((a, p) => a + p.value, 0)).toBe(lead.total);
  });

  it('an empty fleet is all zeros', () => {
    const parts = modeParts(leadCounts([]));
    expect(parts.map((p) => p.value)).toEqual([0, 0, 0, 0]);
  });
});

describe('row bars', () => {
  /** The number a row's text leads with; a bare 0 or "None yet" is 0. */
  const shown = (text: string) => (/^(0$|None yet)/.test(text) ? 0 : /^[\d,]+ /.test(text) && / · 7 days$/.test(text) ? Number(text.split(' ')[0].replace(/,/g, '')) : null);

  it('each bar’s number is the 7-day number in the row’s text; a row without one has no bar', () => {
    const route = { ruleType: 'model_route' as const, response: 'notify' as const, appliesTo: ['a'], params: { ladder: ['claude-opus-5-5', 'claude-sonnet-5-5'] } };
    const cases: Array<[GovernanceRule, Omit<RowCountCtx, 'onlyOfItsType'>]> = [
      [rule({ id: 'e1', mode: 'enforce' }), { byRuleId: { e1: week({ blocked: 1234 }) } }],
      [rule({ id: 'e2', mode: 'enforce' }), { byRuleId: {} }],
      [rule({ id: 'e3', mode: 'enforce', response: 'notify' }), { byRuleId: { e3: week({ toldYou: 319 }) } }],
      [rule({ id: 'e4', mode: 'enforce', response: 'pause' }), { byRuleId: { e4: week({ paused: 3 }) } }],
      [rule({ id: 't1', mode: 'enforce', response: 'notify', ruleType: 'trim_results', params: { keepRecent: 5, minTokens: 50_000 } }), { byRuleId: { t1: week({ trimmed: 38 }) } }],
      [rule({ id: 'w1' }), { byRuleId: { w1: week({ wouldAct: 60 }) } }],
      [rule({ id: 'w2' }), { byRuleId: {}, wouldAct: { byAgent: {} } }],
      [rule({ id: 'w3' }), { byRuleId: {}, wouldAct: { byAgent: { a: 2 } } }],
      [rule({ id: 'm1', mode: 'enforce', ...route }), { byRuleId: { m1: week({ routed: 12 } as Partial<RuleActionCounts>) } }],
      [rule({ id: 'm2', ...route }), { byRuleId: { m2: week({ wouldRoute: 376 } as Partial<RuleActionCounts>) } }],
      [rule({ id: 'm3', ...route }), { byRuleId: {} }],
      // No 7-day count in the text: no bar.
      [rule({ id: 'x1' }), { wouldAct: { byAgent: { a: 2, b: 3 } } }],
      [rule({ id: 'x2' }), {}],
      [rule({ id: 'x3', mode: 'off' }), { byRuleId: { x3: week({ wouldAct: 9 }) } }],
      [rule({ id: 'x4', ruleType: 'tool_list', params: { blockedTools: [] } }), { byRuleId: { x4: week({ wouldAct: 9 }) } }],
      [rule({ id: 'x5' }), { byRuleId: { x5: week({ wouldAct: 9 }) }, neverFirst: '$190' }],
      [rule({ id: 'x6', mode: 'enforce' }), {}],
    ];
    for (const [r, c] of cases) {
      const ctx = { ...c, onlyOfItsType: false };
      expect(rowMeter(r, ctx), r.id).toBe(shown(rowCount(r, ctx).text));
    }
    expect(cases.filter(([r, c]) => rowMeter(r, { ...c, onlyOfItsType: false }) !== null).map(([r]) => r.id)).toEqual(['e1', 'e2', 'e3', 'e4', 't1', 'w1', 'w2', 'w3', 'm1', 'm2', 'm3']);
  });

  it('the row’s text is unchanged by the bar', () => {
    const r = rule({ id: 'gr_1', mode: 'enforce' });
    expect(rowCount(r, { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false })).toEqual({ text: '4 blocked · 7 days', tone: 'hot' });
    expect(rowCount(rule({ id: 'gr_2', mode: 'enforce' }), { byRuleId: {}, onlyOfItsType: false })).toEqual({ text: '0', tone: 'plain', label: 'None caught · 7 days' });
  });

  it('no bars with an agent picked, even where the row shows a 7-day count', () => {
    const r = rule({ id: 'gr_1', mode: 'enforce', appliesTo: ['lead'] });
    const ctx = { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false, agent: 'lead' };
    expect(rowCount(r, ctx).text).toBe('4 blocked · 7 days');
    expect(rowMeter(r, ctx)).toBeNull();
    expect(rowMeters([r], () => ctx)).toEqual({ byId: {}, max: 0 });
  });

  it('a card’s bars are scaled to its largest count', () => {
    const rules = [rule({ id: 'a' }), rule({ id: 'b', mode: 'enforce' }), rule({ id: 'c', mode: 'off' })];
    const byRuleId = { a: week({ wouldAct: 60 }), b: week({ blocked: 12 }) };
    expect(rowMeters(rules, () => ({ byRuleId, onlyOfItsType: false }))).toEqual({ byId: { a: 60, b: 12 }, max: 60 });
    expect(rowMeters([], () => ({ onlyOfItsType: false }))).toEqual({ byId: {}, max: 0 });
  });
});

describe('The two tiles’ captions (polish spec 5.1)', () => {
  const rules = [
    rule({ mode: 'enforce' }), rule({ mode: 'enforce', response: 'pause' }), rule({ mode: 'enforce', response: 'notify' }),
    rule({}), rule({}), rule({ mode: 'off' }),
    rule({ ruleType: 'tool_list', params: { blockedTools: [] } }),
  ];

  it('tile 1 names every mode’s count, Off included, and Alert only when there is one', () => {
    expect(modeCaption(leadCounts(rules))).toBe('2 Enforce · 1 Alert only · 2 Watch · 1 Off');
    expect(modeCaption(leadCounts([rule({}), rule({ mode: 'enforce' })]))).toBe('1 Enforce · 1 Watch · 0 Off');
    expect(modeCaption(leadCounts([]))).toBe('0 Enforce · 0 Watch · 0 Off');
  });

  it('beside "No rule blocks yet.": only the modes with a rule, and an Enforce rule there is said not to block', () => {
    expect(modesWithoutBlock(leadCounts([rule({ mode: 'enforce', response: 'notify' }), rule({}), rule({}), rule({ mode: 'off' })]))).toBe('1 Alert only · 2 Watch');
    expect(modesWithoutBlock(leadCounts([rule({ ruleType: 'trim_results', mode: 'enforce', response: 'notify', params: { keepRecent: 5, minTokens: 50_000 } }), rule({})]))).toBe('1 Enforce, not blocking · 1 Watch');
  });

  it('tile 2 names each count; alerts are their own, never added to what acted on a call', () => {
    const t = tallyFromRuleActions(week({ blocked: 6, paused: 3, stopped: 1, toldYou: 4, wouldAct: 262, trimmed: 38, routed: 376 } as Partial<RuleActionCounts>));
    const m = matchParts(t);
    expect(m.total).toBe(tallyTotal(t));
    expect(m.words).toEqual([
      { count: 4, word: 'alerts' }, { count: 262, word: 'would have acted (Watch)' },
      { count: 6, word: 'blocked' }, { count: 3, word: 'paused' }, { count: 1, word: 'stopped' }, { count: 38, word: 'trimmed' },
    ]);
    expect(m.alerts).toBe(4);
    expect(m.acted).toBe(6 + 3 + 1 + 38);
    expect(m.actedWords).toBe('6 blocked, 3 paused, 1 stopped, 38 trimmed');
    // The bar's three parts add up to the figure, as the lead line's "caught" did.
    expect(m.alerts + m.acted + m.would).toBe(m.total);
    // The Table view's six rows are the same counts in the same words, zeros kept, and add up to the figure.
    expect(m.rows).toEqual([
      { count: 4, word: 'alerts' }, { count: 262, word: 'would have acted (Watch)' }, { count: 6, word: 'blocked' },
      { count: 3, word: 'paused' }, { count: 1, word: 'stopped' }, { count: 38, word: 'trimmed' },
    ]);
    expect(m.rows.reduce((n, r) => n + r.count, 0)).toBe(m.total);
    // Calls sent to a cheaper model are never a match.
    expect(m.total).toBe(4 + 262 + 6 + 3 + 1 + 38);
  });

  it('paused, stopped and trimmed are named only above 0; one alert is "1 alert"; an older engine’s counts are zeros', () => {
    expect(matchParts(tallyFromRuleActions(week({ toldYou: 1 }))).words).toEqual([{ count: 1, word: 'alert' }, { count: 0, word: 'would have acted (Watch)' }, { count: 0, word: 'blocked' }]);
    const old = matchParts({ blocks: 2, wouldBlocks: 5 });
    expect(old.words).toEqual([{ count: 0, word: 'alerts' }, { count: 5, word: 'would have acted (Watch)' }, { count: 2, word: 'blocked' }]);
    expect(old.total).toBe(7);
    expect(old.rows.map((r) => r.count)).toEqual([0, 5, 2, 0, 0, 0]);
  });
});

describe('A rule row’s condition, shortened by type when long', () => {
  const short = (over: Partial<GovernanceRule>) => { const s = ruleConditionShort(rule(over)); return s ? s.pre + s.val + s.post : null; };
  const names = (n: number, stem: string) => Array.from({ length: n }, (_, i) => `${stem}-number-${i + 1}`);

  it('a short condition is left as it is', () => {
    expect(short({})).toBeNull();
    expect(short({ ruleType: 'model_allowlist', params: { allowedModels: ['model-a', 'model-b'] } })).toBeNull();
    expect(short({ ruleType: 'tool_list', params: { blockedTools: ['delete_file'] } })).toBeNull();
    expect(ruleConditionText(rule({ ruleType: 'model_allowlist', params: { allowedModels: ['model-a', 'model-b'] } })).length).toBeLessThanOrEqual(CONDITION_ROW_MAX);
  });

  it('a long list is counted, never cut mid-text', () => {
    expect(short({ ruleType: 'model_allowlist', params: { allowedModels: names(7, 'model') } })).toBe('7 models allowed');
    expect(short({ ruleType: 'tool_list', params: { blockedTools: names(12, 'tool') } })).toBe('12 tools');
    expect(short({ ruleType: 'keyword', params: { keywords: names(6, 'word'), where: 'incoming', wholeWord: true } })).toBe('Incoming data contains 6 keywords');
    expect(short({ ruleType: 'step_order', params: { tools: names(3, 'tool'), after: ['check_identity'] } })).toBe('3 tools need a step first');
    expect(short({ ruleType: 'step_order', params: { tools: names(3, 'tool'), after: ['check_one', 'check_two'] } })).toBe('3 tools need one of 2 steps first');
    expect(short({ ruleType: 'model_route', response: 'notify', params: { ladder: ['model-large-2026', 'model-medium-2026', 'model-small-2026'] } })).toBe('Calls that could use a cheaper model, from 3 models');
  });

  it('one or two long names stay in view: the row still says which tool or model', () => {
    const long = (stem: string, n: number) => Array.from({ length: n }, (_, i) => `${stem}_with_a_name_long_enough_to_fill_the_whole_row_alone_${i + 1}`);
    expect(CONDITION_COUNT_FROM).toBe(3);
    for (const n of [1, 2]) {
      expect(short({ ruleType: 'tool_list', params: { blockedTools: long('a_tool', n) } })).toBeNull();
      expect(short({ ruleType: 'model_allowlist', params: { allowedModels: long('a-model', n) } })).toBeNull();
      expect(short({ ruleType: 'keyword', params: { keywords: long('a word', n), where: 'incoming', wholeWord: true } })).toBeNull();
      expect(short({ ruleType: 'step_order', params: { tools: long('a_tool', n), after: ['check_one', 'check_two'] } })).toBeNull();
    }
    expect(short({ ruleType: 'model_route', response: 'notify', params: { ladder: long('a-model', 2) } })).toBeNull();
    expect(short({ ruleType: 'tool_list', params: { blockedTools: long('a_tool', 3) } })).toBe('3 tools');
  });

  it('a rule with nothing to count stays whole: hidden keywords, or a step rule with no tools or no steps', () => {
    expect(short({ ruleType: 'keyword', params: { keywords: [], keywordCount: 250, where: 'incoming', wholeWord: true } })).toBeNull();
    expect(short({ ruleType: 'step_order', params: { tools: [], after: names(4, 'a_check_with_a_long_name') } })).toBeNull();
    expect(short({ ruleType: 'step_order', params: { tools: names(4, 'a_tool_with_a_long_name'), after: [] } })).toBeNull();
  });

  it('a long condition that isn’t a list stays whole', () => {
    expect(short({ ruleType: 'trim_results', response: 'notify', params: { keepRecent: 5, minTokens: 50_000 } })).toBeNull();
    expect(short({ ruleType: 'outside_then_send', response: 'notify', params: { readTools: ['web_fetch'], sendTools: ['send_email'] } })).toBeNull();
  });
});

describe('Recent changes, grouped by rule', () => {
  const e = (id: string, ruleId: string) => ({ id, ruleId });

  it('folds changes next to each other to the same rule id, and keeps the order', () => {
    const groups = changeGroups([e('6', 'a'), e('5', 'a'), e('4', 'a'), e('3', 'b'), e('2', 'a'), e('1', 'c')]);
    expect(groups.map((g) => [g.first.id, g.earlier.map((x) => x.id)])).toEqual([['6', ['5', '4']], ['3', []], ['2', []], ['1', []]]);
    // Every entry is still there, once.
    expect(groups.flatMap((g) => [g.first, ...g.earlier]).map((x) => x.id)).toEqual(['6', '5', '4', '3', '2', '1']);
  });

  it('nothing to group is nothing changed', () => {
    expect(changeGroups([])).toEqual([]);
    expect(changeGroups([e('1', 'a')])).toEqual([{ first: e('1', 'a'), earlier: [] }]);
  });
});

describe('Which list holds a rule', () => {
  it('agrees with ruleGroups: off or not set up first, then the job role, then all agents, else specific agents', () => {
    const rules = [
      rule({ mode: 'enforce' }),
      rule({ appliesTo: ['night-batch'] }),
      rule({ appliesTo: ['night-batch', 'day-desk'], roleId: 'role-1' }),
      rule({ mode: 'off', appliesTo: ['night-batch'], roleId: 'role-1' }),
      rule({ ruleType: 'tool_list', params: { blockedTools: [] } }),
    ];
    expect(rules.map(ruleListOf)).toEqual(['all', 'own', 'role', 'off', 'off']);
    const g = ruleGroups(rules);
    const held = (r: GovernanceRule) => g.off.includes(r) || g.unset.includes(r) ? 'off' : [...g.byRole.values()].flat().includes(r) ? 'role' : g.all.includes(r) ? 'all' : g.byAgent.some((a) => a.rules.includes(r)) ? 'own' : 'none';
    expect(rules.map(held)).toEqual(rules.map(ruleListOf));
  });
});

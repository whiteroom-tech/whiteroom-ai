// Controls' figure cards and row bars (Dashboard UX spec C3): every number a
// chart draws is the number the old text shows for the same input.
import { describe, expect, it } from 'vitest';
import { caughtParts, leadCounts, modeParts, rowCount, rowMeter, rowMeters, type RowCountCtx } from '@/lib/controls-view';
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

describe('Caught this week', () => {
  it('the figure is tallyTotal, and the two parts of its bar add up to it', () => {
    const t = tallyFromRuleActions(week({ blocked: 6, paused: 3, stopped: 1, toldYou: 4, wouldAct: 262, trimmed: 38, routed: 376, wouldRoute: 90 } as Partial<RuleActionCounts>));
    const c = caughtParts(t);
    expect(c.total).toBe(tallyTotal(t));
    expect(c.acted).toBe(6 + 3 + 1 + 4 + 38);
    expect(c.would).toBe(262);
    expect(c.acted + c.would).toBe(c.total);
    // The six counts behind it; calls sent to a cheaper model are never caught.
    expect(c.rows).toEqual([
      { word: 'blocked', count: 6 }, { word: 'paused', count: 3 }, { word: 'stopped', count: 1 },
      { word: 'alerted you', count: 4 }, { word: 'trimmed', count: 38 }, { word: 'would have acted', count: 262 },
    ]);
    expect(c.rows.reduce((a, r) => a + r.count, 0)).toBe(c.total);
  });

  it('nothing caught, and an older engine’s shorter counts, are zeros that still add up', () => {
    for (const t of [tallyFromRuleActions(week({})), { blocks: 0, wouldBlocks: 0 }, { blocks: 2, wouldBlocks: 5 }]) {
      const c = caughtParts(t);
      expect(c.total).toBe(tallyTotal(t));
      expect(c.acted + c.would).toBe(c.total);
      expect(c.rows).toHaveLength(6);
    }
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

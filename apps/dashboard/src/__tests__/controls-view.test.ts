import { describe, it, expect } from 'vitest';
import {
  heldNotes, offAllowlistNote, agentGets, appliesNow, changeResponse, changeUnit, draftChanges, draftParams, typedNumber, draftFrom, draftProblem, isDirty, ruleSentence, rulesFor, ruleSentenceText, spendOverlap,
  blocksWhen, duplicateRules, keywordGaps, keywordsShort, leadCounts, modeCount, ruleCondition, ruleConditionText, ruleGroups, rowCount, ruleStatus, whoFor,
  CATEGORY_ORDER, RULE_ROW_ORDER, RULE_TEMPLATES, modeChoices, responseChoices, whatHappensLine, suspended, alertOnly, sendsAlert, readRules,
  carefulEntryBad, carefulOf, takesCareful, CAREFUL_TOOLS_MAX,
} from '@/lib/controls-view';
import { RULE_CATEGORY, RULE_LABELS } from '@/lib/governance';
import type { GovernanceRule } from '@/lib/whiteroom/types';

let n = 0;
const rule = (over: Partial<GovernanceRule>): GovernanceRule => ({
  id: `r${++n}`, fleetId: 'f', ruleType: 'spend_cap', params: { dailyCap: 190, scope: 'day', unit: 'dollars' },
  mode: 'watch', response: 'block', appliesTo: 'all', version: 1, changedBy: 'test', changedAt: '2026-10-20T00:00:00Z', ...over,
});

describe('rule sentences', () => {
  it('reads each rule type as one sentence, with the values apart', () => {
    expect(ruleSentence(rule({}))).toEqual({ pre: 'When an agent spends more than ', val: '$190', post: ' in a day, it would block the call.' });
    // Only a rule in Enforce does it; Watch and Off say what it would do.
    expect(ruleSentenceText(rule({ mode: 'enforce' }))).toBe('When an agent spends more than $190 in a day, block the call.');
    expect(ruleSentenceText(rule({ mode: 'off', response: 'notify' }))).toBe('When an agent spends more than $190 in a day, it would alert you.');
    expect(ruleSentenceText(rule({ params: { dailyCap: 50000, scope: 'run', unit: 'tokens' }, response: 'notify' }))).toBe('When an agent spends more than 50,000 tokens in a run, it would alert you.');
    expect(ruleSentenceText(rule({ ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } }))).toBe('When an agent makes the same call 100 times in a run, it would block the call.');
    expect(ruleSentenceText(rule({ ruleType: 'call_rate', params: { maxCalls: 60 }, response: 'pause' }))).toBe('When an agent makes more than 60 calls in a minute, it would pause the agent.');
    expect(ruleSentenceText(rule({ ruleType: 'model_allowlist', params: { allowedModels: ['claude-haiku-4-5'] } }))).toBe('Only allow claude-haiku-4-5. For any other model, it would block the call.');
    expect(ruleSentenceText(rule({ ruleType: 'tool_list', params: { blockedTools: [] } }))).toBe('No tools picked yet.');
  });

  it('says "and alert you" when Block also alerts', () => {
    expect(ruleSentenceText(rule({ alsoNotify: true, mode: 'enforce' }))).toBe('When an agent spends more than $190 in a day, block the call and alert you.');
    expect(ruleSentenceText(rule({ alsoNotify: true, response: 'stop' }))).toMatch(/stop the agent\.$/);
  });

  it('names who a rule covers', () => {
    expect(whoFor('all')).toBe('all agents');
    expect(whoFor(['lead-agent', 'code-reviewer'])).toBe('lead-agent, code-reviewer');
    expect(whoFor([])).toBe('no agents');
  });

  it('reads a row as the condition alone, the value apart', () => {
    expect(ruleCondition(rule({}))).toEqual({ pre: 'Over ', val: '$190', post: ' a day' });
    expect(ruleConditionText(rule({ params: { dailyCap: 50000, scope: 'run', unit: 'tokens' } }))).toBe('Over 50,000 tokens in a run');
    expect(ruleCondition(rule({ params: { dailyCap: 50000, scope: 'run', unit: 'tokens' } })).val).toBe('50,000');
    expect(ruleConditionText(rule({ ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } }))).toBe('Same call 100× in a run');
    expect(ruleConditionText(rule({ ruleType: 'call_rate', params: { maxCalls: 60 } }))).toBe('Over 60 calls a minute');
    expect(ruleConditionText(rule({ ruleType: 'model_allowlist', params: { allowedModels: ['claude-haiku-4-5'] } }))).toBe('Only claude-haiku-4-5');
    expect(ruleConditionText(rule({ ruleType: 'keyword', params: { where: 'incoming', keywords: ['password'], wholeWord: true } }))).toBe('Incoming data contains "password"');
    expect(ruleConditionText(rule({ ruleType: 'keyword', params: { where: 'replies', keywords: [], wholeWord: true, keywordCount: 3 } }))).toBe('A model reply contains 3 hidden keywords');
    expect(ruleConditionText(rule({ ruleType: 'tool_list', params: { blockedTools: [] } }))).toBe('No tools picked yet');
  });
});

describe('the agent filter and groups', () => {
  const all = rule({ appliesTo: 'all' });
  const lead = rule({ appliesTo: ['lead-agent'], mode: 'enforce' });
  const other = rule({ appliesTo: ['research-agent'], mode: 'off' });

  it('shows an agent the fleet-wide rules and its own, never its own alone', () => {
    expect(rulesFor([all, lead, other], null)).toEqual([all, lead, other]);
    expect(rulesFor([all, lead, other], 'lead-agent')).toEqual([all, lead]);
  });

  it('groups by who a rule covers: all agents, each agent by name, and Off and not set up', () => {
    const lb = rule({ id: 'lb', mode: 'enforce', ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } });
    const two = rule({ id: 'two', appliesTo: ['b-agent', 'a-agent'] });
    const tools = rule({ id: 'tools', ruleType: 'tool_list', params: { blockedTools: [] } });
    const g = ruleGroups([all, lead, other, lb, two, tools]);
    expect(g.all.map((r) => r.id)).toEqual(['lb', all.id]);
    // A rule for two agents shows under both; agents in name order.
    expect(g.byAgent.map((x) => [x.agent, x.rules.map((r) => r.id)])).toEqual([['a-agent', ['two']], ['b-agent', ['two']], ['lead-agent', [lead.id]]]);
    expect(g.off.map((r) => r.id)).toEqual([other.id]);
    expect(g.unset.map((r) => r.id)).toEqual(['tools']);
    // A rule that covers no agents isn't lost: it's not set up.
    expect(ruleGroups([rule({ id: 'none', appliesTo: [] })]).unset.map((r) => r.id)).toEqual(['none']);
    expect(leadCounts([rule({ appliesTo: [] })]).total).toBe(0);
    expect(modeCount(g.all)).toBe('1 Enforce · 1 Watch');
    expect(modeCount([lb, { ...lb, id: 'x' }])).toBe('2 Enforce · 0 Watch');
    // The lead line leaves out rules that aren't set up.
    expect(leadCounts([all, lead, other, tools])).toEqual({ total: 3, enforce: 1, alert: 0, watch: 1, off: 1 });
  });

  it('files an allowlist with no models under not set up: the engine skips it', () => {
    const empty = rule({ ruleType: 'model_allowlist', mode: 'watch', params: { allowedModels: [] } });
    const set = rule({ ruleType: 'model_allowlist', mode: 'watch', params: { allowedModels: ['m'] } });
    expect(ruleGroups([empty, set]).unset).toEqual([empty]);
    expect(rowCount(empty, { onlyOfItsType: false }).text).toBe('Does nothing until you add a model');
    expect(leadCounts([empty, set]).total).toBe(1);
  });

  it('counts a rule that only alerts apart from Enforce: it never stops a call', () => {
    const alerts = rule({ mode: 'enforce', response: 'notify' });
    const blocks = rule({ mode: 'enforce', response: 'block' });
    const watch = rule({ mode: 'watch' });
    expect(modeCount([alerts, watch])).toBe('0 Enforce · 1 Alert only · 1 Watch');
    // Rules of a type this build can't read count under their mode (the agent page's Rules row).
    expect(modeCount([alerts, watch], [{ mode: 'enforce' }, { mode: 'watch' }, { mode: 'off' }])).toBe('1 Enforce · 1 Alert only · 2 Watch');
    expect(modeCount([blocks, alerts])).toBe('1 Enforce · 1 Alert only · 0 Watch');
    expect(leadCounts([alerts, blocks, watch])).toMatchObject({ total: 3, enforce: 1, alert: 1, watch: 1 });
  });

  it('lists a group in the row order, spend caps of a kind smallest first', () => {
    const kw = rule({ ruleType: 'keyword', params: { where: 'incoming', keywords: ['x'], wholeWord: true } });
    const allow = rule({ ruleType: 'model_allowlist', params: { allowedModels: ['m'] } });
    const loop = rule({ ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } });
    const rate = rule({ ruleType: 'call_rate', params: { maxCalls: 60 } });
    const day200 = rule({ params: { dailyCap: 200, scope: 'day', unit: 'dollars' } });
    const day190 = rule({ params: { dailyCap: 190, scope: 'day', unit: 'dollars' } });
    const run50k = rule({ params: { dailyCap: 50000, scope: 'run', unit: 'tokens' } });
    expect(ruleGroups([kw, allow, day200, loop, run50k, rate, day190]).all).toEqual([allow, kw, day190, day200, run50k, rate, loop]);
  });

  it('lists Data protection before Reliability, and the strongest rule first in each', () => {
    const cap = (id: string, over: Partial<GovernanceRule>) => rule({ id, mode: 'enforce', ...over });
    const kw = (id: string, over: Partial<GovernanceRule>) => rule({ id, mode: 'enforce', ruleType: 'keyword', params: { where: 'incoming', keywords: ['x'], wholeWord: true }, ...over });
    const rules = [
      kw('kw-watch', { mode: 'watch' }), kw('kw-alert', { response: 'notify' }), kw('kw-block', {}), kw('kw-stop', { response: 'stop' }),
      cap('cap-watch', { mode: 'watch' }), cap('cap-alert', { response: 'notify' }), cap('cap-block', { response: 'block' }), cap('cap-pause', { response: 'pause' }), cap('cap-stop', { response: 'stop' }),
      rule({ id: 'trim', mode: 'enforce', ruleType: 'trim_results', params: { keepRecent: 5, minTokens: 50_000 } }),
    ];
    const want = ['kw-stop', 'kw-block', 'kw-alert', 'kw-watch', 'cap-stop', 'cap-pause', 'cap-block', 'cap-alert', 'cap-watch', 'trim'];
    expect(ruleGroups(rules).all.map((r) => r.id)).toEqual(want);
    expect(ruleGroups([...rules].reverse()).all.map((r) => r.id)).toEqual(want);
    // The same order under an agent's name and in the Off card.
    expect(ruleGroups(rules.map((r) => ({ ...r, appliesTo: ['a'] }))).byAgent[0].rules.map((r) => r.id)).toEqual(want);
    expect(ruleGroups([cap('cap-off', { mode: 'off' }), kw('kw-off', { mode: 'off' })]).off.map((r) => r.id)).toEqual(['kw-off', 'cap-off']);
  });

  it('keeps rows in the row order whatever order the Add a rule choices are in', () => {
    expect(RULE_ROW_ORDER).toEqual(['tool_list', 'model_allowlist', 'keyword', 'send_limit', 'outside_then_send', 'data_deletion', 'step_order', 'arg_limit', 'spend_cap', 'call_rate', 'loop_breaker', 'block_streak', 'trim_results', 'model_route']);
    expect([...RULE_ROW_ORDER].sort()).toEqual(Object.keys(RULE_LABELS).sort());
    // Each category's types sit together, in the category order.
    expect([...new Set(RULE_ROW_ORDER.map((t) => RULE_CATEGORY[t]))]).toEqual(CATEGORY_ORDER);
    expect([...new Set(Object.values(RULE_CATEGORY))].sort()).toEqual([...CATEGORY_ORDER].sort());
    const params = {
      spend_cap: { dailyCap: 190, scope: 'day', unit: 'dollars' }, call_rate: { maxCalls: 60 }, model_allowlist: { allowedModels: ['m'] },
      loop_breaker: { threshold: 100, scope: 'run', ignoreTools: [] }, tool_list: { blockedTools: ['x'] }, keyword: { where: 'incoming', keywords: ['x'], wholeWord: true },
      send_limit: { tools: ['send_email'], domains: [] }, outside_then_send: { readTools: [], sendTools: ['send_email'] },
      block_streak: { threshold: 3 }, trim_results: { keepRecent: 5, minTokens: 50_000 }, data_deletion: { commandTools: ['bash'] },
      model_route: { ladder: ['claude-opus-5-5', 'claude-sonnet-5-5'] },
      step_order: { tools: ['approve_payment'], after: ['verify_identity'] }, arg_limit: { tool: 'approve_payment', field: 'amount', check: 'max', value: 5000 },
    } as const;
    const rules = RULE_ROW_ORDER.map((t) => rule({ ruleType: t, params: params[t] as GovernanceRule['params'] }));
    RULE_TEMPLATES.reverse();
    try {
      expect(ruleGroups([...rules].reverse()).all.map((r) => r.ruleType)).toEqual(RULE_ROW_ORDER);
    } finally {
      RULE_TEMPLATES.reverse();
    }
  });

  it('lists the choices by category, in the order the rows use', () => {
    expect(RULE_TEMPLATES.map((t) => [t.type, t.title])).toEqual([
      ['tool_list', 'Block tools'], ['model_allowlist', 'Allow only certain models'], ['keyword', 'Flag keywords'],
      ['send_limit', 'Limit where tools can send data'], ['outside_then_send', 'Flag sends after outside content'], ['data_deletion', 'Stop agents deleting data'],
      ['step_order', 'Require a step first'], ['arg_limit', 'Limit a tool’s values'],
      ['spend_cap', 'Cap spending'], ['call_rate', 'Limit calls per minute'], ['loop_breaker', 'Break loops'], ['block_streak', 'Act on repeated blocks'],
      ['trim_results', 'Trim old tool results'], ['model_route', 'Find calls that could use a cheaper model'],
    ]);
    const categories = RULE_TEMPLATES.map((t) => RULE_CATEGORY[t.type]);
    expect(categories).toEqual([...categories].sort((x, y) => CATEGORY_ORDER.indexOf(x) - CATEGORY_ORDER.indexOf(y)));
  });

  it('puts every rule type in one of four categories', () => {
    expect(RULE_CATEGORY).toEqual({
      tool_list: 'Data protection', model_allowlist: 'Data protection', keyword: 'Data protection', send_limit: 'Data protection', outside_then_send: 'Data protection', data_deletion: 'Data protection',
      step_order: 'Procedure', arg_limit: 'Procedure',
      spend_cap: 'Reliability', call_rate: 'Reliability', loop_breaker: 'Reliability', block_streak: 'Reliability',
      trim_results: 'Cost', model_route: 'Cost',
    });
  });

  it('says when the one rule that blocks acts', () => {
    expect(blocksWhen(rule({ ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } }))).toBe('only after 100 repeated calls');
    expect(blocksWhen(rule({ appliesTo: ['lead-agent'] }))).toBe('only over $190 a day, for lead-agent');
  });
});

describe('suggestions', () => {
  it('finds rules that do exactly the same thing', () => {
    const a = rule({ id: 'a', ruleType: 'loop_breaker', params: { threshold: 5, scope: 'run', ignoreTools: [] } });
    const b = { ...a, id: 'b', params: { scope: 'run', ignoreTools: [], threshold: 5 } } as GovernanceRule;
    const c = { ...a, id: 'c', mode: 'enforce' } as GovernanceRule;
    const d = { ...a, id: 'd', appliesTo: ['x', 'y'] } as GovernanceRule, e = { ...a, id: 'e', appliesTo: ['y', 'x'] } as GovernanceRule;
    expect(duplicateRules([a, b, c, d, e]).map((g) => [g.keep.id, g.extra.map((r) => r.id)])).toEqual([['a', ['b']], ['d', ['e']]]);
    expect(duplicateRules([a, c])).toEqual([]);
  });

  it('finds Keywords rules that cover only some agents, unless a rule for all agents has the same words', () => {
    const kw = (over: Partial<GovernanceRule>) => rule({ ruleType: 'keyword', params: { where: 'incoming', keywords: ['password'], wholeWord: true }, appliesTo: ['lead-agent'], ...over });
    const one = kw({ id: 'one' });
    expect(keywordGaps([one], ['lead-agent', 'code-reviewer']).map((r) => r.id)).toEqual(['one']);
    expect(keywordGaps([one], ['lead-agent'])).toEqual([]);
    expect(keywordGaps([one, kw({ id: 'all', appliesTo: 'all', params: { where: 'both', keywords: ['Password', 'ssn'], wholeWord: true } })], ['lead-agent', 'x'])).toEqual([]);
    expect(keywordGaps([kw({ mode: 'off' })], ['lead-agent', 'x'])).toEqual([]);
    expect(keywordGaps([kw({ params: { where: 'incoming', keywords: [], keywordCount: 2, wholeWord: true } })], ['lead-agent', 'x'])).toEqual([]);
    expect(keywordsShort({ where: 'incoming', keywords: ['a', 'b', 'c', 'd'], wholeWord: true })).toBe('"a", "b" + 2 more');
  });
});

describe('spend cap overlap', () => {
  it('flags the higher of two blocking caps that do the same thing for the same agents', () => {
    const lo = rule({ mode: 'enforce' }), hi = rule({ mode: 'enforce', params: { dailyCap: 200, scope: 'day', unit: 'dollars' } });
    expect(spendOverlap([hi, lo])).toEqual({ never: hi, first: lo });
  });

  it('doesn’t flag caps that differ in what they do, when, or for whom, or that don’t block', () => {
    const lo = rule({ mode: 'enforce' });
    const hiParams = { dailyCap: 200, scope: 'day', unit: 'dollars' } as const;
    expect(spendOverlap([lo, rule({ params: hiParams, mode: 'enforce', response: 'pause' })])).toBeNull();
    expect(spendOverlap([lo, rule({ params: hiParams, mode: 'watch' })])).toBeNull(); // only the $190 one acts
    expect(spendOverlap([rule({}), rule({ params: hiParams })])).toBeNull(); // both Record only: neither acts
    expect(spendOverlap([lo, rule({ params: { ...hiParams, scope: 'run' }, mode: 'enforce' })])).toBeNull();
    expect(spendOverlap([lo, rule({ params: hiParams, mode: 'enforce', alsoNotify: true })])).toBeNull();
    // A $190 cap for one agent doesn't cover a fleet-wide $200 one.
    expect(spendOverlap([rule({ mode: 'enforce', appliesTo: ['lead-agent'] }), rule({ params: hiParams, mode: 'enforce' })])).toBeNull();
    // A fleet-wide $190 cap covers a $200 one for one agent.
    expect(spendOverlap([lo, rule({ params: hiParams, mode: 'enforce', appliesTo: ['lead-agent'] })])).not.toBeNull();
  });
});


describe('row counts and the editor status', () => {
  const week = (n: Partial<Record<'blocked' | 'paused' | 'wouldAct' | 'toldYou', number>>) => ({ blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0, ...n });

  it('Block: the last 7 days, per rule id or when it is the only one of its type', () => {
    const r = rule({ id: 'gr_1', mode: 'enforce' });
    expect(rowCount(r, { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false })).toEqual({ text: '4 blocked · 7 days', tone: 'hot' });
    expect(rowCount(rule({ id: 'gr_2', mode: 'enforce' }), { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false })).toEqual({ text: '0', tone: 'plain', label: 'None caught · 7 days' });
    expect(rowCount({ ...r, response: 'notify' }, { byRuleType: { spend_cap: week({ toldYou: 1 }) }, onlyOfItsType: true }).text).toBe('1 alerted you · 7 days');
    expect(rowCount(r, { byRuleType: { spend_cap: week({ blocked: 4 }) }, onlyOfItsType: false }).text).toBe('');
    // Viewing one agent: fleet-wide counts aren't that agent's.
    expect(rowCount(r, { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false, agent: 'lead' }).text).toBe('');
    expect(rowCount({ ...r, appliesTo: ['lead'] }, { byRuleId: { gr_1: week({ blocked: 4 }) }, onlyOfItsType: false, agent: 'lead' }).text).toBe('4 blocked · 7 days');
  });

  it('Record only: caught in 7 days, else 0 ("None since edit") when nothing since its last change', () => {
    // Nothing caught shows as "0", with the old words kept for the tooltip and screen readers.
    expect(rowCount(rule({ mode: 'watch' }), { byRuleId: {}, onlyOfItsType: false, wouldAct: { byAgent: {} } })).toEqual({ text: '0', tone: 'plain', label: 'None since edit' });
    const r = rule({ id: 'w' });
    expect(rowCount(r, { byRuleId: { w: week({ wouldAct: 60 }) }, onlyOfItsType: false })).toEqual({ text: '60 caught · 7 days', tone: 'hot' });
    expect(rowCount(r, { byRuleId: {}, onlyOfItsType: false, wouldAct: { byAgent: {} } }).label).toBe('None since edit');
    expect(rowCount(r, { byRuleId: {}, onlyOfItsType: false, wouldAct: { byAgent: { a: 2 } } }).label).toBe('None caught · 7 days');
    expect(rowCount(r, { onlyOfItsType: false, wouldAct: { byAgent: { a: 2, b: 3 } } }).text).toBe('5 caught since edit');
    expect(rowCount(r, { onlyOfItsType: false, wouldAct: { byAgent: { a: 2 } }, agent: 'b' }).label).toBe('None since edit');
    expect(rowCount(r, { onlyOfItsType: false, wouldAct: { byAgent: { a: 2 }, unversioned: true } }).text).toBe('');
  });

  it('warns for a cap that never triggers or a rule with nothing picked; nothing for Off', () => {
    expect(rowCount(rule({}), { onlyOfItsType: false, neverFirst: '$190' })).toEqual({ text: 'Never triggers ($190 cap first)', tone: 'warn' });
    expect(rowCount(rule({ ruleType: 'tool_list', params: { blockedTools: [] } }), { onlyOfItsType: false })).toEqual({ text: 'Does nothing until you add a tool', tone: 'warn' });
    // Keywords hidden from this caller still count as picked.
    expect(rowCount(rule({ ruleType: 'keyword', params: { where: 'incoming', keywords: [], wholeWord: true, keywordCount: 2 } }), { onlyOfItsType: false, wouldAct: { byAgent: {} } }).label).toBe('None since edit');
    expect(rowCount(rule({ mode: 'off' }), { onlyOfItsType: false }).text).toBe('');
  });

  it('says what the rule is doing now, in one sentence', () => {
    const now = Date.parse('2026-10-27T12:00:00Z');
    const since = '2026-10-23T12:00:00Z';
    expect(ruleStatus(rule({ mode: 'enforce' }), { week: week({ blocked: 6 }) })).toBe('Enforcing for all agents · 6 blocked in 7 days');
    expect(ruleStatus(rule({ mode: 'enforce', appliesTo: ['lead'] }), { week: week({}) })).toBe('Enforcing for lead · nothing caught in 7 days');
    expect(ruleStatus(rule({ mode: 'enforce', response: 'notify' }), {})).toBe('Alerting you for all agents');
    expect(ruleStatus(rule({ mode: 'enforce', response: 'notify' }), { week: week({ toldYou: 1 }) })).toBe('Alerting you for all agents · 1 alert in 7 days');
    expect(ruleStatus(rule({ mode: 'enforce', response: 'pause' }), { week: week({ paused: 2 }) })).toBe('Enforcing for all agents · 2 paused in 7 days');
    expect(ruleStatus(rule({}), { wouldAct: { byAgent: { 'code-reviewer': 44 }, since }, now })).toBe('Would have blocked code-reviewer 44 times since its last change 4 days ago');
    expect(ruleStatus(rule({}), { wouldAct: { byAgent: { a: 1, b: 2 }, since }, now })).toBe('Would have blocked b and a 3 times in all since its last change 4 days ago');
    expect(ruleStatus(rule({}), { wouldAct: { byAgent: {}, since }, now })).toBe('Watching all agents · nothing caught since its last change 4 days ago');
    expect(ruleStatus(rule({}), { week: week({ wouldAct: 3 }) })).toBe('Watching all agents · would have acted 3 times in 7 days');
    expect(ruleStatus(rule({ mode: 'off' }), {})).toBe('Off · records nothing');
    expect(ruleStatus(rule({}), { neverFirst: '$190' })).toBe('Never triggers · the $190 cap catches it first');
    expect(ruleStatus(rule({ ruleType: 'tool_list', params: { blockedTools: [] } }), {})).toBe('Does nothing until you add a tool');
  });
});

describe('what the agent gets', () => {
  it('matches the engine’s 403 for each rule', () => {
    expect(agentGets(rule({}))).toBe('403 governance_block\nresponse: block\nreason: budget_exceeded\nretryable: false\nresets: next day (00:00 UTC)');
    expect(agentGets(rule({ ruleType: 'call_rate', params: { maxCalls: 60 } }))).toMatch(/retryable: true\nresets: once the last minute is back under the limit$/);
    expect(agentGets(rule({ response: 'stop' }))).toMatch(/retryable: false\nresets: when someone resumes it$/);
    expect(agentGets(rule({ response: 'notify' }))).toBe('Nothing: the call goes through.\nYou get an alert; the agent doesn’t.');
  });
});

describe('editing a rule', () => {
  it('a fresh draft has no changes; each edit is one field of the save', () => {
    const r = rule({});
    const d = draftFrom(r);
    expect(isDirty(d, r)).toBe(false);
    expect(draftChanges(d, r)).toBeNull();
    expect(draftChanges({ ...d, mode: 'enforce' }, r)).toEqual({ mode: 'enforce' });
    expect(draftChanges({ ...d, number: '1,500' }, r)).toEqual({ params: { dailyCap: 1500, scope: 'day', unit: 'dollars' } });
    expect(draftChanges({ ...d, alsoNotify: true, appliesTo: ['lead-agent'] }, r)).toEqual({ alsoNotify: true, appliesTo: ['lead-agent'] });
  });

  it('typing "190" over 190 isn’t a change; typing anything else is', () => {
    const r = rule({});
    expect(isDirty({ ...draftFrom(r), number: '190' }, r)).toBe(false);
    expect(isDirty({ ...draftFrom(r), number: '19' }, r)).toBe(true);
  });

  it('says why Save can’t go ahead', () => {
    const spend = draftFrom(rule({}));
    expect(draftProblem({ ...spend, number: '0' })).toBe('Enter a number above 0.');
    expect(draftProblem({ ...spend, number: 'abc' })).toBe('Enter a number above 0.');
    expect(draftProblem({ ...spend, number: '12.50' })).toBeNull(); // dollars may have cents
    const tokens = draftFrom(rule({ params: { dailyCap: 50000, scope: 'run', unit: 'tokens' } }));
    expect(draftProblem({ ...tokens, number: '1.5' })).toBe('Enter a whole number of tokens.');
    expect(draftProblem({ ...tokens, number: '1,500' })).toBeNull();
    const loop = draftFrom(rule({ ruleType: 'loop_breaker', params: { threshold: 5, scope: 'run', ignoreTools: [] } }));
    expect(draftProblem({ ...loop, number: '2.5' })).toBe('Enter a whole number from 1 to 10,000.');
    expect(draftProblem({ ...spend, appliesTo: [] })).toBe('Pick at least one agent, or choose All agents.');
    const models = draftFrom(rule({ ruleType: 'model_allowlist', params: { allowedModels: [] } }));
    expect(draftProblem({ ...models, mode: 'enforce' })).toBe('Pick at least one model before you turn on Enforce.');
    expect(draftProblem(models)).toBeNull();
    const tools = draftFrom(rule({ ruleType: 'tool_list', params: { blockedTools: [] } }));
    expect(draftProblem({ ...tools, mode: 'enforce' })).toBe('Pick at least one tool before you turn on Enforce.');
    expect(draftProblem({ ...tools, mode: 'enforce', params: { blockedTools: ['shell'] } })).toBeNull();
    expect(draftChanges({ ...spend, number: '0' }, rule({}))).toBeNull();
  });
});

describe('typed numbers, units and responses', () => {
  it('reads digits, commas and a decimal point only', () => {
    expect(typedNumber('1,500')).toBe(1500);
    expect(typedNumber(' 2.50 ')).toBe(2.5);
    expect(typedNumber('1,000,000.25')).toBe(1000000.25);
    for (const bad of ['0x10', '1e3', '-5', '', '1.', '.5', 'Infinity', '12abc', '1,5', '1,0', '15,00', ',100', '1,000,']) expect(typedNumber(bad), bad).toBeNaN();
    const cap = draftFrom(rule({}));
    expect(draftParams({ ...cap, number: '1e3' })).toEqual({ error: 'Enter a number above 0.' });
    const loop = draftFrom(rule({ ruleType: 'loop_breaker', params: { threshold: 100, scope: 'run', ignoreTools: [] } }));
    expect(draftParams({ ...loop, number: '0x10' })).toEqual({ error: 'Enter a whole number from 1 to 10,000.' });
  });

  it('switching units converts the typed limit, and back; text that isn’t a number stays as typed', () => {
    const d = draftFrom(rule({}));
    const tokens = changeUnit(d, 'tokens');
    expect((tokens.params as { unit: string }).unit).toBe('tokens');
    expect(Number(tokens.number)).toBeGreaterThan(190);
    expect(Number.isInteger(Number(tokens.number))).toBe(true);
    expect(changeUnit(tokens, 'tokens')).toBe(tokens);
    expect(changeUnit({ ...d, number: '1e3' }, 'tokens').number).toBe('1e3');
  });

  it('a new response clears "Also send me an alert" unless it’s Block', () => {
    const d = { ...draftFrom(rule({})), alsoNotify: true };
    expect(changeResponse(d, 'pause')).toMatchObject({ response: 'pause', alsoNotify: false });
    expect(changeResponse(d, 'block')).toMatchObject({ response: 'block', alsoNotify: true });
  });

  it('says who a confirmed change covers', () => {
    expect(appliesNow('all')).toBe('It applies to all agents in this fleet, and takes effect now.');
    expect(appliesNow(['a', 'b'])).toBe('It applies to a, b, and takes effect now.');
  });
});

describe('what can stop calls', async () => {
  const { stopping } = await import('@/lib/controls-view');
  it('counts only rules in Enforce that can act', () => {
    const a = rule({ id: 'a', mode: 'watch' }), b = rule({ id: 'b', mode: 'enforce' }), c = rule({ id: 'c', appliesTo: ['lead'], mode: 'enforce', response: 'notify' }), d = rule({ id: 'd', mode: 'off' });
    // An Only alert me rule in Enforce doesn't stop anything.
    expect(stopping([a, b, c, d]).map((r) => r.id)).toEqual(['b']);
    // Nor does one with nothing picked yet (a tool list with no tools acts on nothing).
    expect(stopping([rule({ id: 'e', mode: 'enforce', ruleType: 'tool_list', params: { blockedTools: [] } })])).toEqual([]);
  });
});

describe('weakening a rule', async () => {
  const { weakenings } = await import('@/lib/controls-view');
  it('names every way a change makes the rule weaker, and nothing for a stronger one', () => {
    const cap = rule({ mode: 'enforce', response: 'pause', alsoNotify: false, params: { dailyCap: 190, scope: 'day', unit: 'dollars' } });
    expect(weakenings(cap, { ...cap, mode: 'off' })).toEqual(['Mode: Enforce → Off']);
    expect(weakenings(cap, { ...cap, response: 'notify' })).toEqual(['When enforced: pause the agent → alert you']);
    expect(weakenings(cap, { ...cap, appliesTo: ['lead'] })).toEqual(['Covers only lead, not every agent']);
    expect(weakenings({ ...cap, appliesTo: ['lead', 'writer'] }, { ...cap, appliesTo: ['lead'] })).toEqual(['No longer covers writer']);
    expect(weakenings(cap, { ...cap, params: { dailyCap: 250, scope: 'day', unit: 'dollars' } })).toEqual(['Limit: $190 → $250']);
    expect(weakenings({ ...cap, response: 'block', alsoNotify: true }, { ...cap, response: 'block', alsoNotify: false })).toEqual(['It stops sending you an alert']);
    // Stronger or unchanged: nothing to confirm.
    expect(weakenings(cap, { ...cap, response: 'stop', params: { dailyCap: 100, scope: 'day', unit: 'dollars' } })).toEqual([]);
    expect(weakenings({ ...cap, mode: 'watch' }, cap)).toEqual([]);
    // Loop breaker and call rate: a higher number is looser.
    const loop = rule({ ruleType: 'loop_breaker', params: { threshold: 10, scope: 'run', ignoreTools: [] } });
    expect(weakenings(loop, { ...loop, params: { threshold: 20, scope: 'run', ignoreTools: [] } })).toEqual(['Acts after 20 repeats instead of 10']);
    const rate = rule({ ruleType: 'call_rate', params: { maxCalls: 60 } });
    expect(weakenings(rate, { ...rate, params: { maxCalls: 90 } })).toEqual(['Allows 90 calls a minute instead of 60']);
    expect(weakenings(rate, { ...rate, params: { maxCalls: 30 } })).toEqual([]);
    // A milder response counts only while the rule acts; and the alert line only for Block.
    expect(weakenings({ ...cap, mode: 'watch' }, { ...cap, mode: 'watch', response: 'notify' })).toEqual([]);
    expect(weakenings({ ...cap, response: 'pause', alsoNotify: true }, { ...cap, response: 'pause', alsoNotify: false })).toEqual([]);
    // Keywords: dropping one, whole words only, or looking in fewer places.
    const kw = rule({ ruleType: 'keyword', params: { keywords: ['a', 'b'], where: 'both', wholeWord: false } });
    expect(weakenings(kw, { ...kw, params: { keywords: ['a'], where: 'both', wholeWord: false } })).toEqual(['No longer looks for “b”']);
    expect(weakenings(kw, { ...kw, params: { keywords: ['A', 'b'], where: 'both', wholeWord: false } })).toEqual([]);
    expect(weakenings(kw, { ...kw, params: { keywords: ['a', 'b'], where: 'both', wholeWord: true } })).toEqual(['Matches whole words only, not parts of words']);
    expect(weakenings(kw, { ...kw, params: { keywords: ['a', 'b'], where: 'incoming', wholeWord: false } })).toEqual(['No longer looks in model replies']);
    expect(weakenings(kw, { ...kw, params: { keywords: ['a', 'b'], where: 'replies', wholeWord: false } })).toEqual(['No longer looks in incoming data']);
    expect(weakenings({ ...kw, params: { keywords: ['a'], where: 'incoming', wholeWord: false } }, { ...kw, params: { keywords: ['a'], where: 'both', wholeWord: false } })).toEqual([]);
    // A switch from one place to the other names the place dropped.
    expect(weakenings({ ...kw, params: { keywords: ['a'], where: 'replies', wholeWord: false } }, { ...kw, params: { keywords: ['a'], where: 'incoming', wholeWord: false } })).toEqual(['No longer looks in model replies']);
    // A new unit or period can't be compared: it's asked about.
    expect(weakenings(cap, { ...cap, params: { dailyCap: 190, scope: 'run', unit: 'dollars' } })).toEqual(['Limit: $190 a day → $190 a run']);
    expect(weakenings(cap, { ...cap, params: { dailyCap: 50000, scope: 'day', unit: 'tokens' } })).toEqual(['Limit: $190 a day → 50,000 tokens a day']);
    const tools = rule({ ruleType: 'tool_list', params: { blockedTools: ['a', 'b'] } });
    expect(weakenings(tools, { ...tools, params: { blockedTools: ['a'] } })).toEqual(['No longer blocks b']);
    const models = rule({ ruleType: 'model_allowlist', params: { allowedModels: ['x'] } });
    expect(weakenings(models, { ...models, params: { allowedModels: ['x', 'y'] } })).toEqual(['Also allows y']);
  });
});

describe('fleet daily spend beside a spend cap', async () => {
  const { averageDailySpend } = await import('@/lib/controls-view');
  it('averages the hourly spend per day, and is unknown rather than $0 without data', () => {
    const at = (d: number, h = 0) => new Date(Date.UTC(2026, 9, d, h)).toISOString();
    // 14 days of data: the total over 14.
    const now = Date.UTC(2026, 9, 27, 0);
    expect(averageDailySpend({ hourly: [{ hour: at(13), costMicros: 7_000_000 }, { hour: at(26, 23), costMicros: 21_000_000 }] }, 14, now)).toEqual({ perDay: 2, days: 14 });
    // A fleet two days old averages over two days, not fourteen.
    expect(averageDailySpend({ hourly: [{ hour: at(25), costMicros: 7_000_000 }, { hour: at(26, 10), costMicros: 7_000_000 }] }, 14, now)).toEqual({ perDay: 7, days: 2 });
    // A burst 10 days ago and nothing since is spread over those 10 days.
    expect(averageDailySpend({ hourly: [{ hour: at(17), costMicros: 20_000_000 }] }, 14, now)).toEqual({ perDay: 2, days: 10 });
    expect(averageDailySpend({ hourly: [] }, 14)).toBeNull();
    expect(averageDailySpend({ error: 'no store' }, 14)).toBeNull();
    expect(averageDailySpend(null, 14)).toBeNull();
    // Hours it can't read: the whole window; no window: nothing.
    expect(averageDailySpend({ hourly: [{ hour: 'soon', costMicros: 14_000_000 }] }, 14)).toEqual({ perDay: 1, days: 14 });
    expect(averageDailySpend({ hourly: [{ hour: new Date().toISOString(), costMicros: 1 }] }, 0)).toBeNull();
  });
});

describe('sameValue', async () => {
  const { sameValue } = await import('@/lib/controls-view');
  it('ignores key order but not values', () => {
    expect(sameValue({ dailyCap: 1, unit: 'dollars', scope: 'day' }, { scope: 'day', dailyCap: 1, unit: 'dollars' })).toBe(true);
    expect(sameValue({ dailyCap: 1 }, { dailyCap: 2 })).toBe(false);
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(false);
  });
});

describe('What happens: Off · Watch · Enforce, and the action when enforced', async () => {
  const { chooseMode, chooseAction, MODE_CHOICES, responseChoices, whatHappensLine, whenSentence, keywordsHidden, duplicateRules, draftFrom, weakenings, spendOverlap: overlap } = await import('@/lib/controls-view');
  const { actionAvailableFrom } = await import('@/lib/controls-guard');
  const shape = (d: { mode: string; response: string; alsoNotify: boolean }) => [d.mode, d.response, d.alsoNotify];

  it('offers three modes, in order', () => {
    expect(MODE_CHOICES).toEqual(['off', 'watch', 'enforce']);
  });

  it('loads every saved shape as it is: mode, action and alert, notify included', () => {
    for (const mode of ['off', 'watch', 'enforce'] as const) {
      for (const response of ['block', 'pause', 'stop', 'notify'] as const) {
        for (const alsoNotify of [false, true]) {
          expect(shape(draftFrom(rule({ mode, response, alsoNotify })))).toEqual([mode, response, alsoNotify]);
        }
      }
    }
    // An older rule without a response blocks.
    expect(draftFrom(rule({ mode: 'enforce', response: undefined })).response).toBe('block');
  });

  it('maps Off and Watch to their modes, keeping the action, and Enforce to the action picked', () => {
    const saved = rule({ mode: 'watch', response: 'pause', alsoNotify: false });
    const d = draftFrom(saved);
    expect(shape(chooseMode(d, 'off', saved))).toEqual(['off', 'pause', false]);
    expect(shape(chooseMode(chooseMode(d, 'off', saved), 'watch', saved))).toEqual(['watch', 'pause', false]);
    // Enforce keeps the rule's own action when it can be picked.
    expect(shape(chooseMode(d, 'enforce', saved))).toEqual(['enforce', 'pause', false]);
    for (const r of ['block', 'pause', 'stop', 'notify'] as const) {
      expect(shape(chooseAction(chooseMode(d, 'enforce', saved), r))).toEqual(['enforce', r, false]);
    }
    // "Also alert me" is Block's: kept with Block, cleared by another action (Pause and Stop always alert).
    const blockAlert = { ...chooseAction(d, 'block'), alsoNotify: true };
    expect(shape(blockAlert)).toEqual(['enforce', 'block', true]);
    expect(shape(chooseAction(blockAlert, 'stop'))).toEqual(['enforce', 'stop', false]);
    // Watch with Block and an alert goes to Enforce with both.
    const watchAlert = rule({ mode: 'watch', response: 'block', alsoNotify: true });
    expect(shape(chooseMode(draftFrom(watchAlert), 'enforce', watchAlert))).toEqual(['enforce', 'block', true]);
  });

  it('leaving Enforce puts back the saved action and alert, so trying actions changes nothing', () => {
    const saved = rule({ mode: 'watch', response: 'pause', alsoNotify: false });
    const tried = { ...chooseAction(chooseMode(draftFrom(saved), 'enforce', saved), 'block'), alsoNotify: true };
    expect(shape(chooseMode(tried, 'watch', saved))).toEqual(['watch', 'pause', false]);
    expect(shape(chooseMode(tried, 'off', saved))).toEqual(['off', 'pause', false]);
    // An alert-only rule stepping down and back up is still alert-only.
    const alerts = rule({ mode: 'enforce', response: 'notify' });
    expect(shape(chooseMode(chooseMode(draftFrom(alerts), 'watch', alerts), 'enforce', alerts))).toEqual(['enforce', 'notify', false]);
  });

  it('Enforce takes the first action that can be picked now when the rule’s own has to wait', () => {
    const saved = rule({ mode: 'watch', response: 'stop' });
    const noStop = (r: string) => r !== 'stop';
    expect(shape(chooseMode(draftFrom(saved), 'enforce', saved, responseChoices(true, 'spend_cap'), noStop))).toEqual(['enforce', 'block', false]);
    // Keywords on incoming data: Block, Pause and Stop wait; Only alert me never does.
    const onlyAlert = (r: string) => r === 'notify';
    expect(shape(chooseMode(draftFrom(saved), 'enforce', saved, responseChoices(true, 'spend_cap'), onlyAlert))).toEqual(['enforce', 'notify', false]);
  });

  it('offers Pause and Stop only where the fleet has them, but always the rule’s own; Only alert me always', () => {
    expect(responseChoices(false, 'spend_cap', 'block')).toEqual(['block', 'notify']);
    expect(responseChoices(true, 'spend_cap', 'block')).toEqual(['block', 'pause', 'stop', 'notify']);
    expect(responseChoices(false, 'spend_cap', 'stop')).toEqual(['block', 'stop', 'notify']);
    expect(responseChoices(false, 'spend_cap', 'pause', 'block')).toEqual(['block', 'pause', 'notify']);
    // Where tools can send data only alerts or blocks, Only alert me first (DLP spec 3.2), on any fleet.
    expect(responseChoices(true, 'send_limit', 'notify')).toEqual(['notify', 'block']);
    expect(responseChoices(false, 'send_limit', 'notify')).toEqual(['notify', 'block']);
    // Outside content, then send data only alerts (DLP spec 3.3), whatever the rule holds.
    expect(responseChoices(true, 'outside_then_send', 'block', 'stop')).toEqual(['notify']);
  });

  it('says what the pick does in one plain line', () => {
    expect(whatHappensLine({ mode: 'off', response: 'block', alsoNotify: false })).toBe('Off: does nothing and records nothing.');
    expect(whatHappensLine({ mode: 'watch', response: 'stop', alsoNotify: false })).toBe('Watch: records what it would do; every call goes through.');
    expect(whatHappensLine({ mode: 'enforce', response: 'block', alsoNotify: false })).toBe('Enforce: blocks the call. The agent keeps going.');
    expect(whatHappensLine({ mode: 'enforce', response: 'block', alsoNotify: true })).toBe('Enforce: blocks the call and alerts you. The agent keeps going.');
    expect(whatHappensLine({ mode: 'enforce', response: 'pause', alsoNotify: false })).toMatch(/^Enforce: pauses the agent and alerts you\./);
    expect(whatHappensLine({ mode: 'enforce', response: 'stop', alsoNotify: false })).toMatch(/^Enforce: stops the agent and alerts you\./);
    expect(whatHappensLine({ mode: 'enforce', response: 'notify', alsoNotify: false })).toBe('Enforce: alerts you. The call goes through.');
  });

  it('says When as one sentence', () => {
    const t = (r: GovernanceRule) => { const s = whenSentence(r); return s.pre + s.val + s.post; };
    expect(t(rule({}))).toBe('Spends more than $190 in a day');
    expect(t(rule({ ruleType: 'model_allowlist', params: { allowedModels: ['claude-haiku-4-5'] } }))).toBe('Uses a model other than claude-haiku-4-5');
    expect(t(rule({ ruleType: 'loop_breaker', params: { threshold: 5, scope: 'run', ignoreTools: ['read_file'] } }))).toBe('Makes the same call 5 times in a run, not counting read_file');
    expect(t(rule({ ruleType: 'call_rate', params: { maxCalls: 60 } }))).toBe('Makes more than 60 calls in a minute');
    expect(t(rule({ ruleType: 'tool_list', params: { blockedTools: ['shell'] } }))).toBe('Is about to run shell');
    expect(t(rule({ ruleType: 'keyword', params: { where: 'incoming', keywords: ['password'], wholeWord: true } }))).toBe('Incoming data contains "password"');
  });

  it('asks before a lost alert, a looser loop breaker, and counts overlap only between blocking caps', () => {
    const b = rule({ mode: 'enforce', response: 'pause' });
    expect(weakenings(b, { ...b, response: 'block', alsoNotify: false })).toContain('It stops sending you an alert');
    const lb = rule({ mode: 'enforce', ruleType: 'loop_breaker', params: { threshold: 5, scope: 'run', ignoreTools: [] } });
    expect(weakenings(lb, { ...lb, params: { threshold: 5, scope: 'day', ignoreTools: ['read_file'] } })).toEqual(['Counts repeats in a day instead of a run', 'No longer counts calls to read_file']);
    const lo = rule({ mode: 'enforce' }), hi = rule({ mode: 'enforce', params: { dailyCap: 200, scope: 'day', unit: 'dollars' } });
    expect(overlap([lo, hi])).toEqual({ never: hi, first: lo });
    expect(overlap([{ ...lo, mode: 'watch' }, { ...hi, mode: 'watch' }])).toBeNull();
    expect(overlap([{ ...lo, response: 'notify' }, { ...hi, response: 'notify' }])).toBeNull();
  });

  it('never calls two hidden Keywords lists duplicates', () => {
    const hidden = (id: string) => rule({ id, ruleType: 'keyword', params: { where: 'incoming', keywords: [], wholeWord: true, keywordCount: 2 } });
    expect(keywordsHidden(hidden('a'))).toBe(true);
    expect(duplicateRules([hidden('a'), hidden('b')])).toEqual([]);
  });

  it('says from when an action that needs a day in Watch can be picked', () => {
    const now = Date.parse('2026-10-27T12:00:00Z');
    const added = (hoursAgo: number) => [{ id: 'h', ruleId: 'r', ruleType: 'spend_cap' as const, description: 'Added new Spend cap rule', by: 't', time: new Date(now - hoursAgo * 3_600_000).toISOString() }];
    expect(actionAvailableFrom('r', added(2), 'watch', now)).toBe(now + 22 * 3_600_000);
    expect(actionAvailableFrom('r', added(30), 'watch', now)).toBeNull();
    expect(actionAvailableFrom('r', [], 'off', now)).toBe('record-first');
    expect(actionAvailableFrom('r', [], 'watch', now)).toBe('unknown');
  });
});

describe('Model routing', () => {
  const LADDER = ['claude-opus-5-5', 'claude-sonnet-5-5'];
  const route = (over: Partial<GovernanceRule> = {}) => rule({ ruleType: 'model_route', response: 'notify', appliesTo: ['support-agent'], params: { ladder: LADDER }, ...over });
  const draft = (over: Partial<GovernanceRule> = {}) => draftFrom(route(over));
  const week = (wouldRoute: number) => ({ blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0, wouldRoute });

  it('reads as the list of models, strongest first, and never as a block', () => {
    expect(ruleSentenceText(route())).toBe('Record the calls that could use a cheaper model. Models, strongest first: claude-opus-5-5 → claude-sonnet-5-5.');
    expect(ruleConditionText(route())).toBe('Calls that could use a cheaper model, from claude-opus-5-5 → claude-sonnet-5-5');
    expect(ruleSentenceText(route({ params: { ladder: [] } }))).toBe('No models picked yet.');
    expect(agentGets(route())).toBe('Nothing: the call goes through unchanged.');
    expect(whatHappensLine(draft())).toBe('Watch: changes nothing and records the calls that could use a cheaper model on the list.');
    expect(whatHappensLine(draft({ mode: 'off' }))).toBe('Off: does nothing and records nothing.');
    // A rule that came in enforced never reads as watching.
    expect(whatHappensLine(draft({ mode: 'enforce' }))).toBe('Enforce isn’t available for this rule yet. Set it to Watch or Off.');
  });

  describe('where the engine takes Enforce for it', () => {
    const enforcing = (over: Partial<GovernanceRule> = {}) => route({ mode: 'enforce', ...over });
    const counts = (routed: number) => ({ ...week(0), routed });

    it('is offered Enforce only there, and saves only there', () => {
      expect(modeChoices('model_route')).toEqual(['off', 'watch']);
      expect(modeChoices('model_route', true)).toEqual(['off', 'watch', 'enforce']);
      expect(draftProblem(draft({ mode: 'enforce' }))).toBe('This rule runs in Watch for now.');
      expect(draftProblem(draft({ mode: 'enforce' }), { routeEnforce: true })).toBeNull();
    });

    it('says what it does to a call, and never reads as an alert or a block', () => {
      expect(whatHappensLine(draft({ mode: 'enforce' }), true)).toBe('Enforce: a call that can use a cheaper model on the list is sent to it. Any other call goes as the agent wrote it.');
      expect(ruleSentenceText(enforcing())).toBe('Send calls that can use a cheaper model to it. Models, strongest first: claude-opus-5-5 → claude-sonnet-5-5.');
      expect(agentGets(enforcing())).toBe('The reply, from a cheaper model on your list when the call can use one.\nNothing else changes.');
      expect(alertOnly(enforcing())).toBe(false);
      expect(sendsAlert(draft({ mode: 'enforce' }))).toBe(false);
    });

    it('counts the calls it sent to a cheaper model, plainly', () => {
      const r = enforcing();
      const ctx = (routed: number) => ({ byRuleId: { [r.id]: counts(routed) }, onlyOfItsType: true });
      expect(rowCount(r, ctx(12))).toEqual({ text: '12 sent to a cheaper model · 7 days', tone: 'plain' });
      expect(rowCount(r, ctx(0))).toEqual({ text: 'None yet · 7 days', tone: 'plain' });
      expect(ruleStatus(r, { week: counts(12) })).toBe('Routing for support-agent · 12 calls sent to a cheaper model in 7 days');
      expect(ruleStatus(r, { week: counts(0) })).toBe('Routing for support-agent · none yet in 7 days');
      // An older engine sends no such count: read as none.
      expect(rowCount(r, { byRuleId: { [r.id]: week(0) }, onlyOfItsType: true }).text).toBe('None yet · 7 days');
    });

    it('names each agent the rule has stopped routing for now, with the latest date, and none when it is off', () => {
      const held = [{ agentId: 'lead-agent', since: '2026-12-01T10:00:00.000Z', until: '2026-12-04T10:00:00.000Z' }];
      const at = Date.parse('2026-11-29T12:00:00.000Z');
      expect(heldNotes({ ...enforcing(), held }, at)).toEqual([{ agentId: 'lead-agent', text: 'Not routing lead-agent after a problem. Tries again by Dec 4.' }]);
      expect(heldNotes({ ...enforcing(), held: [{ ...held[0], until: 'not a date' }] }, at)[0].text).toBe('Not routing lead-agent after a problem.');
      expect(heldNotes(enforcing(), at)).toEqual([]);
      expect(heldNotes({ ...route({ mode: 'off' }), held }, at)).toEqual([]);
      expect(heldNotes({ ruleType: 'spend_cap', mode: 'enforce', held }, at)).toEqual([]);
    });

    it('says which cheaper models the allowlist leaves out, for a rule that is on', () => {
      expect(offAllowlistNote(enforcing())).toBeNull();
      expect(offAllowlistNote({ ...enforcing(), offAllowlist: [] })).toBeNull();
      expect(offAllowlistNote({ ...enforcing(), offAllowlist: ['claude-haiku-5-5'] }))
        .toBe('claude-haiku-5-5 isn’t on your Model allowlist, so calls stay on the model they asked for. Add it to the allowlist rule.');
      expect(offAllowlistNote({ ...route({ mode: 'watch' }), offAllowlist: ['a', 'b', 'c'] }))
        .toBe('a, b and c aren’t on your Model allowlist, so calls stay on the model they asked for. Add them to the allowlist rule.');
      expect(offAllowlistNote({ ...route({ mode: 'off' }), offAllowlist: ['a'] })).toBeNull();
      // Only a Model routing rule carries it.
      expect(offAllowlistNote({ ruleType: 'spend_cap', mode: 'enforce', offAllowlist: ['a'] })).toBeNull();
    });

    it('a rule that suspended itself says so, in its row and its status', () => {
      const stopped = enforcing({ params: { ladder: LADDER, suspended: true } });
      expect(suspended(stopped)).toBe(true);
      expect(rowCount(stopped, { byRuleId: { [stopped.id]: counts(12) }, onlyOfItsType: true })).toEqual({ text: 'Suspended · acting as Watch', tone: 'warn' });
      // Before any count has loaded, and with another agent in view.
      expect(rowCount(stopped, { onlyOfItsType: true })).toEqual({ text: 'Suspended · acting as Watch', tone: 'warn' });
      expect(rowCount(stopped, { onlyOfItsType: true, agent: 'other-agent' }).text).toBe('Suspended · acting as Watch');
      expect(ruleStatus(stopped, { week: counts(12) })).toBe('Suspended for support-agent · changing no calls, acting as Watch');
      // Only an enforcing rule is suspended: set to Watch or Off, it reads as that.
      expect(suspended(route({ mode: 'watch', params: { ladder: LADDER, suspended: true } }))).toBe(false);
      expect(suspended(enforcing())).toBe(false);
      // It reads as it acts: nothing is sent anywhere.
      expect(ruleSentenceText(stopped)).toBe('Record the calls that could use a cheaper model. Models, strongest first: claude-opus-5-5 → claude-sonnet-5-5.');
      expect(agentGets(stopped)).toBe('Nothing: the call goes through unchanged.');
      // It changes no call, so the counts put it with Watch; one that is routing counts as Enforce, never as Alert only.
      expect(modeCount([stopped, enforcing()])).toBe('1 Enforce · 1 Watch');
      expect(leadCounts([stopped, enforcing()])).toMatchObject({ total: 2, enforce: 1, alert: 0, watch: 1 });
      // Where Enforce isn't offered, a rule set to Enforce changes no call either: it reads the same way.
      const [withdrawn] = readRules([enforcing()], false);
      expect(suspended(withdrawn)).toBe(true);
      expect(ruleSentenceText(withdrawn)).toContain('Record the calls that could use a cheaper model.');
      expect(readRules([enforcing()], true).map(suspended)).toEqual([false]);
      expect(readRules([route()], false).map(suspended)).toEqual([false]);
      // The flag is read only: a save sends the model list alone.
      expect(draftFrom(stopped).params).toEqual({ ladder: LADDER });
    });
  });

  describe('the tools that always use the model asked for', () => {
    const withList = (carefulTools: string[], over: Partial<GovernanceRule> = {}) => route({ params: { ladder: LADDER, carefulTools }, ...over });

    it('is held and saved only where the engine sends one', () => {
      // An engine that doesn't take the list sends none: the editor holds the models alone, and a save can't send one.
      expect(takesCareful(route().params as never)).toBe(false);
      expect(draftFrom(route()).params).toEqual({ ladder: LADDER });
      // One that does sends it, empty or not.
      expect(takesCareful(withList([]).params as never)).toBe(true);
      expect(draftFrom(withList([])).params).toEqual({ ladder: LADDER, carefulTools: [] });
      expect(draftFrom(withList(['issue_refund', 'payments_*'])).params).toEqual({ ladder: LADDER, carefulTools: ['issue_refund', 'payments_*'] });
      expect(carefulOf(route().params as never)).toEqual([]);
    });

    it("a rule isn't unsaved the moment it opens, and a change to the list is what Save sends", () => {
      const rule = withList(['issue_refund'], { mode: 'watch' });
      const draft = draftFrom(rule);
      expect(isDirty(draft, rule)).toBe(false);
      expect(draftChanges(draft, rule)).toBeNull();
      const edited = { ...draft, params: { ...draft.params, carefulTools: ['issue_refund', 'payments_*'] } };
      expect(isDirty(edited, rule)).toBe(true);
      expect(draftChanges(edited, rule)).toEqual({ params: { ladder: LADDER, carefulTools: ['issue_refund', 'payments_*'] } });
      // The read-only flag on a suspended rule is still never sent.
      expect(draftFrom(withList(['issue_refund'], { mode: 'enforce', params: { ladder: LADDER, carefulTools: ['issue_refund'], suspended: true } })).params)
        .toEqual({ ladder: LADDER, carefulTools: ['issue_refund'] });
    });

    it('a change to the models alone sends no list to an engine that takes none, and the list unchanged to one that does', () => {
      const plain = route({ mode: 'watch' });
      const OTHER = ['claude-opus-5-5', 'claude-haiku-5-5'];
      const fewer = { ...draftFrom(plain), params: { ladder: OTHER } };
      expect(draftChanges(fewer, plain)!.params).toEqual({ ladder: OTHER });
      expect(draftChanges(fewer, plain)!.params).not.toHaveProperty('carefulTools');
      const listed = withList(['issue_refund'], { mode: 'watch' });
      const held = draftFrom(listed);
      expect(draftChanges({ ...held, params: { ...held.params, ladder: OTHER } }, listed)).toEqual({ params: { ladder: OTHER, carefulTools: ['issue_refund'] } });
      // A suspended rule with a list opens clean too.
      const stopped = withList(['issue_refund'], { mode: 'enforce', params: { ladder: LADDER, carefulTools: ['issue_refund'], suspended: true } });
      expect(isDirty(draftFrom(stopped), stopped)).toBe(false);
    });

    it('a rule that lists such tools never reads the same as one that lists none', () => {
      const one = withList(['issue_refund']);
      const two = withList(['issue_refund', 'payments_*']);
      expect(ruleSentenceText(one)).toBe(`${ruleSentenceText(route()).slice(0, -1)}. 1 tool always uses the model asked for.`);
      expect(ruleSentenceText(two)).toBe(`${ruleSentenceText(route()).slice(0, -1)}. 2 tools always use the model asked for.`);
      expect(ruleConditionText(two)).toBe(`${ruleConditionText(route())} · 2 tools always use the model asked for`);
      // An empty list, and an engine that takes none, read exactly as before.
      expect(ruleSentenceText(withList([]))).toBe(ruleSentenceText(route()));
      expect(ruleConditionText(withList([]))).toBe(ruleConditionText(route()));
    });

    it("says why a list can't be saved", () => {
      const draft = (carefulTools: string[]) => ({ ...draftFrom(withList([], { mode: 'watch' })), params: { ladder: LADDER, carefulTools } });
      expect(draftProblem(draft(['issue_refund', 'payments_*']))).toBeNull();
      expect(draftProblem(draft(Array.from({ length: CAREFUL_TOOLS_MAX }, (_, i) => `tool_${i}`)))).toBeNull();
      expect(draftProblem(draft(Array.from({ length: CAREFUL_TOOLS_MAX + 1 }, (_, i) => `tool_${i}`)))).toBe('A rule holds up to 50 tools. Remove one to save.');
      expect(draftProblem(draft(['issue refund']))).toBe('"issue refund" can\'t be saved. A tool name has no spaces or hidden characters, and * goes only at the end of one.');
      // The engine keeps one of two names that differ only in case: said before Save, not found out after.
      expect(draftProblem(draft(['Issue_Refund', 'lookup', 'issue_refund']))).toBe('"issue_refund" is listed twice. Capital letters don\'t make it a different tool here.');
      expect(draftProblem(draft(['x'.repeat(128)]))).toBeNull();
      expect(draftProblem(draft(['x'.repeat(129)]))).toBe('A tool name holds up to 128 characters. Remove the long one to save.');
      for (const bad of ['*', 'pay*ments', 'refund\u200b', 'a\tb']) expect(carefulEntryBad(bad)).toBe(true);
      for (const fine of ['issue_refund', 'payments_*', 'mcp__billing__*', 'Issue.Refund-v2']) expect(carefulEntryBad(fine)).toBe(false);
    });
  });

  it('reads a rule that came in with no model list as one with none picked', () => {
    const bare = route({ params: {} as GovernanceRule['params'] });
    expect(ruleSentenceText(bare)).toBe('No models picked yet.');
    expect(ruleConditionText(bare)).toBe('No models picked yet');
    expect(rowCount(bare, { onlyOfItsType: true })).toEqual({ text: 'Does nothing until you add two models', tone: 'warn' });
    expect(draftFrom(bare).params).toEqual({ ladder: [] });
    expect(draftProblem(draftFrom(bare))).toBeNull();
  });

  it('shows a deployment by its name', () => {
    expect(ruleConditionText(route({ params: { ladder: [{ id: 'team-large', is: 'gpt-5.5' }, 'team-small'] } }))).toBe('Calls that could use a cheaper model, from team-large → team-small');
  });

  it('offers Off and Watch only', () => {
    expect(modeChoices('model_route')).toEqual(['off', 'watch']);
    expect(modeChoices('spend_cap')).toEqual(['off', 'watch', 'enforce']);
    expect(responseChoices(true, 'model_route')).toEqual(['notify']);
  });

  it('can’t be saved for all agents, for none, in Enforce, or with one model', () => {
    expect(draftProblem(draft())).toBeNull();
    expect(draftProblem(draft({ appliesTo: 'all' }))).toBe('Pick the agents this rule covers.');
    expect(draftProblem(draft({ appliesTo: [] }))).toBe('Pick the agents this rule covers.');
    // Switching it off needs no agents.
    expect(draftProblem(draft({ appliesTo: [], mode: 'off' }))).toBeNull();
    expect(draftProblem(draft({ mode: 'enforce' }))).toBe('This rule runs in Watch for now.');
    expect(draftProblem(draft({ params: { ladder: ['claude-opus-5-5'] } }))).toBe('Add a second model, cheaper than the first.');
    expect(draftProblem(draft({ params: { ladder: ['a', 'b', 'c', 'd', 'e', 'f'] } }))).toBe('A rule holds up to 5 models. Remove one to save.');
    // No models yet is a rule that isn't set up: it saves, and its row says what it needs.
    expect(draftProblem(draft({ params: { ladder: [] } }))).toBeNull();
  });

  it('says what it still needs until two models are listed', () => {
    const ctx = { onlyOfItsType: true };
    expect(rowCount(route({ params: { ladder: [] } }), ctx)).toEqual({ text: 'Does nothing until you add two models', tone: 'warn' });
    expect(rowCount(route({ params: { ladder: ['claude-opus-5-5'] } }), ctx)).toEqual({ text: 'Does nothing until you add a second model', tone: 'warn' });
  });

  it('counts calls that could use a cheaper model, never as caught or as would-haves', () => {
    const r = route();
    expect(rowCount(r, { onlyOfItsType: false, byRuleId: { [r.id]: week(41) } })).toEqual({ text: '41 could use a cheaper model · 7 days', tone: 'plain' });
    expect(rowCount(r, { onlyOfItsType: false, byRuleId: {} })).toEqual({ text: 'None yet · 7 days', tone: 'plain' });
    // Would-haves from other rules never show on this row.
    expect(rowCount(r, { onlyOfItsType: false, byRuleId: { [r.id]: { ...week(0), wouldAct: 9 } } })).toEqual({ text: 'None yet · 7 days', tone: 'plain' });
    expect(ruleStatus(r, { week: week(41) })).toBe('Watching support-agent · 41 calls could use a cheaper model in 7 days');
    expect(ruleStatus(r, { week: week(1) })).toBe('Watching support-agent · 1 call could use a cheaper model in 7 days');
    expect(ruleStatus(r, { week: week(0) })).toBe('Watching support-agent · no calls could use a cheaper model in 7 days');
    expect(ruleStatus(r, {})).toBe('Watching support-agent');
  });

  it('with one agent in view, shows the count only when the rule is that agent’s alone', () => {
    const r = route();
    const since = { byAgent: { 'support-agent': 5 } };
    // Its own words here too, never "caught since edit".
    expect(rowCount(r, { onlyOfItsType: false, byRuleId: { [r.id]: week(41) }, agent: 'support-agent', wouldAct: since })).toEqual({ text: '41 could use a cheaper model · 7 days', tone: 'plain' });
    const shared = route({ appliesTo: ['support-agent', 'intake-agent'] });
    expect(rowCount(shared, { onlyOfItsType: false, byRuleId: { [shared.id]: week(41) }, agent: 'support-agent', wouldAct: since })).toEqual({ text: '', tone: 'plain' });
  });

  it('holds and saves the model list alone', () => {
    const saved = rule({ ruleType: 'model_route', response: 'notify', appliesTo: ['support-agent'], params: { ladder: LADDER, somethingElse: 1 } as unknown as GovernanceRule['params'] });
    const d = draftFrom(saved);
    expect(d.params).toEqual({ ladder: LADDER });
    // Opening it changes nothing: it isn't unsaved, and Save has nothing to send.
    expect(isDirty(d, saved)).toBe(false);
    expect(draftChanges(d, saved)).toBeNull();
    expect(draftChanges({ ...d, params: { ladder: [...LADDER, 'claude-haiku-5-5'] } }, saved)).toEqual({ params: { ladder: [...LADDER, 'claude-haiku-5-5'] } });
  });
});

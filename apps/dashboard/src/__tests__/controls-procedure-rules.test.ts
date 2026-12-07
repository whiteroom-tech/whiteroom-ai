// @vitest-environment happy-dom
// The two Procedure rules on Controls (job roles spec 4, 15.4): "Require a
// step first" (step_order) and "Limit a tool's values" (arg_limit). Their
// names and sentences, "Not set up", what Save sends, the changes that ask
// first, a hidden list never written back, and what Activity and Runs say.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  agentGets, changeCheck, draftChanges, isDirty, draftFrom, draftParams, draftProblem, emptyPick, fieldProblem, hiddenList, notSetUp, offeredTemplates,
  modeChoices, oneOfProblem, responseChoices, ruleConditionText, ruleSentenceText, valuesHidden, weakenings, whenSentence, type RuleDraft,
} from '@/lib/controls-view';
import { canAct } from '@/lib/controls-guard';
import { undoFor } from '@/lib/rule-history';
import { readDraft, writeDraft } from '@/lib/controls-draft';
import { blockedByPhrase, RULE_CATEGORY, RULE_LABELS } from '@/lib/governance';
import { eventModel } from '@/lib/activity';
import { reasonText, ruleActivityRow } from '@/lib/runs';
import { clearSessionLocalState } from '@/lib/session-local-state';
import type { ArgLimitParams, AuditEntry, GovernanceHistoryEntry, GovernanceRule, StepOrderParams } from '@/lib/whiteroom/types';

const base = { fleetId: 'f', mode: 'watch' as const, response: 'block' as const, appliesTo: 'all' as const, version: 1, changedBy: 't', changedAt: '2026-12-07T00:00:00Z' };
const steps = (params: Partial<StepOrderParams> = {}, rest: Partial<GovernanceRule> = {}): GovernanceRule => ({
  ...base, id: 's1', ruleType: 'step_order', params: { tools: ['approve_payment'], after: ['verify_identity'], ...params }, ...rest,
});
const limit = (params: Partial<ArgLimitParams> = {}, rest: Partial<GovernanceRule> = {}): GovernanceRule => ({
  ...base, id: 'a1', ruleType: 'arg_limit', params: { tool: 'approve_payment', field: 'amount', check: 'max', value: 5000, ...params }, ...rest,
});
const list = (value: string[] = ['US', 'CA'], rest: Partial<GovernanceRule> = {}) => limit({ check: 'one_of', value }, rest);
/** What a caller without the dashboard's secret is sent for a one_of list. */
const hidden = (n = 2) => limit({ check: 'one_of', value: [], valueCount: n });

describe('names, category and Add a rule', () => {
  it('has its labels and sits under Procedure', () => {
    expect(RULE_LABELS.step_order).toBe('Require a step first');
    expect(RULE_LABELS.arg_limit).toBe('Limit a tool’s values');
    expect(RULE_CATEGORY.step_order).toBe('Procedure');
    expect(RULE_CATEGORY.arg_limit).toBe('Procedure');
  });

  it('is offered only where the engine lists the type', () => {
    expect(offeredTemplates(['step_order', 'arg_limit']).map((t) => t.title)).toEqual(['Require a step first', 'Limit a tool’s values']);
    expect(offeredTemplates(['tool_list', 'data_deletion']).some((t) => t.type === 'step_order' || t.type === 'arg_limit')).toBe(false);
    expect(offeredTemplates(undefined).some((t) => t.type === 'step_order' || t.type === 'arg_limit')).toBe(false);
  });

  it('offers only Block and Only alert me', () => {
    expect(responseChoices(true, 'step_order')).toEqual(['block', 'notify']);
    expect(responseChoices(true, 'arg_limit')).toEqual(['block', 'notify']);
    expect(draftProblem({ ...draftFrom(steps()), mode: 'enforce', response: 'pause' })).toBe('This rule can only alert you or block the call.');
  });
});

describe('Watch first (spec 14.3)', () => {
  it('offers Enforce only where the engine takes it, or where the rule already enforces', () => {
    for (const type of ['step_order', 'arg_limit'] as const) {
      expect(modeChoices(type, false, false)).toEqual(['off', 'watch']);
      expect(modeChoices(type, false, true)).toContain('enforce');
    }
    // Other types are untouched.
    expect(modeChoices('tool_list', false, false)).toContain('enforce');
    const on = { ...draftFrom(steps()), mode: 'enforce' as const };
    expect(draftProblem(on, { procedureEnforce: false })).toBe('This rule runs in Watch for now.');
    expect(draftProblem({ ...draftFrom(limit()), mode: 'enforce' }, { procedureEnforce: false })).toBe('This rule runs in Watch for now.');
    expect(draftProblem(on, { procedureEnforce: true })).toBeNull();
    expect(draftProblem(draftFrom(steps()), { procedureEnforce: false })).toBeNull();
  });
});

describe('Require a step first', () => {
  it('says what it checks, and "would" until enforced', () => {
    expect(ruleConditionText(steps())).toBe('approve_payment needs verify_identity first');
    const w = whenSentence(steps({ after: ['verify_identity', 'check_kyc'] }));
    expect(w.pre + w.val + w.post).toBe('Asks for approve_payment before using verify_identity or check_kyc');
    expect(ruleSentenceText(steps())).toBe('When an agent asks for approve_payment without first using verify_identity, it would block the call.');
    expect(ruleSentenceText(steps({}, { mode: 'enforce' }))).toBe('When an agent asks for approve_payment without first using verify_identity, block the call.');
  });

  it('is not set up until both lists have a tool, and can’t be enforced before', () => {
    expect(emptyPick(steps({ tools: [] }))).toBe('a tool');
    expect(emptyPick(steps({ after: [] }))).toBe('the step that comes first');
    expect(notSetUp(steps({ after: [] }))).toBe(true);
    expect(notSetUp(steps())).toBe(false);
    expect(draftProblem({ ...draftFrom(steps({ after: [] })), mode: 'enforce' })).toBe('Pick a tool and the step that comes first before you turn on Enforce.');
    expect(canAct({ ...steps({ after: [] }), mode: 'enforce' })).toBe(false);
    expect(canAct({ ...steps(), mode: 'enforce' })).toBe(true);
    expect(canAct({ ...steps(), mode: 'enforce', response: 'notify' })).toBe(false);
  });

  it('refuses a tool in both lists and more than 50 in one', () => {
    expect(draftProblem(draftFrom(steps({ after: ['approve_payment'] })))).toBe('approve_payment can’t be in both lists.');
    const many = Array.from({ length: 51 }, (_, i) => `t${i}`);
    expect(draftProblem(draftFrom(steps({ tools: many })))).toBe('A rule holds up to 50 tools in each list. Remove one to save.');
  });

  it('sends its two lists on Save', () => {
    const r = steps();
    expect(draftChanges({ ...draftFrom(r), params: { tools: ['approve_payment', 'refund'], after: ['verify_identity'] } }, r))
      .toEqual({ params: { tools: ['approve_payment', 'refund'], after: ['verify_identity'] } });
  });

  it('asks first when a tool stops being guarded, another step counts, or no step is left', () => {
    const r = steps({ tools: ['approve_payment', 'refund'] });
    expect(weakenings(r, { ...r, params: { tools: ['refund'], after: ['verify_identity'] } })).toEqual(['No longer needs a step before approve_payment']);
    expect(weakenings(r, { ...r, params: { tools: ['approve_payment', 'refund'], after: ['verify_identity', 'ask_user'] } })).toEqual(['Also accepts ask_user as the step first']);
    expect(weakenings(r, { ...r, params: { tools: ['approve_payment', 'refund'], after: [] } })).toEqual(['No longer acts: no step to require first']);
    // Guarding another tool, or one fewer step to choose from, is stricter.
    expect(weakenings(r, { ...r, params: { tools: ['approve_payment', 'refund', 'wire'], after: ['verify_identity'] } })).toEqual([]);
    // Setting it up from nothing isn't weaker.
    const unset = steps({ after: [] });
    expect(weakenings(unset, { ...unset, params: { tools: ['approve_payment'], after: ['verify_identity', 'ask_user'] } })).toEqual([]);
  });

  it('tells the agent which step to use first', () => {
    expect(agentGets(steps())).toBe('403 governance_block\nmessage: Blocked by WhiteRoom governance. Use <step> before <tool>.\nresponse: block\nreason: step_missing\nretryable: false\nresets: never');
  });
});

describe('Limit a tool’s values: a max', () => {
  it('says the tool, field and limit, and that an unreadable value counts', () => {
    expect(ruleConditionText(limit())).toBe('approve_payment’s amount up to 5,000');
    expect(ruleConditionText(limit({ value: 12.5 }))).toBe('approve_payment’s amount up to 12.5');
    const w = whenSentence(limit());
    expect(w.pre + w.val + w.post).toBe('Asks approve_payment for a value of amount over 5,000, or one it can’t read');
    expect(ruleSentenceText(limit({}, { mode: 'enforce' }))).toBe('When approve_payment’s amount is over 5,000 or can’t be read, block the call.');
  });

  it('is typed as text, read like the other numbers, from 0 to a trillion', () => {
    const d = draftFrom(limit());
    expect(d.number).toBe('5000');
    expect(draftParams({ ...d, number: '7,500' })).toEqual({ params: { tool: 'approve_payment', field: 'amount', check: 'max', value: 7500 } });
    expect(draftParams({ ...d, number: '0' })).toEqual({ params: { tool: 'approve_payment', field: 'amount', check: 'max', value: 0 } });
    expect(draftParams({ ...d, number: '-1' })).toEqual({ error: 'Enter a number from 0 to 1,000,000,000,000.' });
    expect(draftParams({ ...d, number: '1000000000001' })).toEqual({ error: 'Enter a number from 0 to 1,000,000,000,000.' });
    expect(draftParams({ ...d, number: '5e3' })).toEqual({ error: 'Enter a number from 0 to 1,000,000,000,000.' });
    expect(draftChanges({ ...d, number: '6000' }, limit())).toEqual({ params: { tool: 'approve_payment', field: 'amount', check: 'max', value: 6000 } });
    expect(draftChanges(d, limit())).toBeNull();
  });

  it('checks the field as the engine does, and needs the tool and field together', () => {
    expect(fieldProblem('amount')).toBeNull();
    expect(fieldProblem('payment.amount')).toBeNull();
    expect(fieldProblem('a.b.c.d.e')).toBeNull();
    expect(fieldProblem('a.b.c.d.e.f')).toMatch(/^A field is a name like amount/);
    expect(fieldProblem('items.0.amount')).toBeNull();
    expect(fieldProblem('pay ment')).toMatch(/^A field is/);
    expect(fieldProblem('amount.')).toMatch(/^A field is/);
    const d = draftFrom(limit());
    expect(draftParams({ ...d, params: { ...(d.params as ArgLimitParams), field: '' } })).toEqual({ error: 'Type the field to check, like amount.' });
    expect(draftParams({ ...d, params: { ...(d.params as ArgLimitParams), tool: '' } })).toEqual({ error: 'Pick the tool to check.' });
    // Typed with spaces around it: saved trimmed.
    expect(draftParams({ ...d, params: { ...(d.params as ArgLimitParams), field: ' amount ' } })).toMatchObject({ params: { field: 'amount' } });
  });

  it('counts a field still being typed as unsaved', () => {
    const d = draftFrom(limit());
    expect(isDirty(d, limit())).toBe(false);
    expect(isDirty({ ...d, params: { ...(d.params as ArgLimitParams), field: 'pay ment' } }, limit())).toBe(true);
  });

  it('is not set up without a tool and field, and its defaults save', () => {
    const unset = limit({ tool: '', field: '', value: 0 });
    expect(emptyPick(unset)).toBe('a tool and a field');
    expect(notSetUp(unset)).toBe(true);
    expect(ruleConditionText(unset)).toBe('No tool picked yet');
    expect(draftProblem(draftFrom(unset))).toBeNull();
    expect(draftProblem({ ...draftFrom(unset), mode: 'enforce' })).toBe('Pick a tool and a field before you turn on Enforce.');
    expect(canAct({ ...unset, mode: 'enforce' })).toBe(false);
    expect(canAct({ ...limit(), mode: 'enforce' })).toBe(true);
  });

  it('asks first when the limit goes up, never when it goes down', () => {
    const r = limit({}, { mode: 'enforce' });
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), value: 6000 } })).toEqual(['Limit: 5,000 → 6,000']);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), value: 4000 } })).toEqual([]);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), field: 'total' } })).toEqual(['Checks approve_payment’s total instead of approve_payment’s amount']);
    expect(weakenings(r, { ...r, params: { tool: '', field: '', check: 'max', value: 0 } })).toEqual(['No longer checks approve_payment']);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), check: 'one_of', value: ['1'] } })).toEqual(['Checks a list of values instead of a limit']);
  });

  it('gives the agent the shape of the refusal, and the reason for a value it can’t read', () => {
    expect(agentGets(limit())).toBe('403 governance_block\nmessage: Blocked by WhiteRoom governance. <tool>’s <field> is <number>, over the limit of <limit>.\nresponse: block\nreason: value_over_limit (value_unreadable when the value can’t be read)\nretryable: false\nresets: never');
    expect(agentGets(limit({}, { response: 'notify' }))).toBe('Nothing: the call goes through.\nYou get an alert; the agent doesn’t.');
  });
});

describe('Limit a tool’s values: a list', () => {
  it('counts its values everywhere but the editor', () => {
    expect(ruleConditionText(list())).toBe('approve_payment’s amount one of 2 allowed values');
    expect(ruleSentenceText(list())).toBe('When approve_payment’s amount isn’t one of 2 allowed values or can’t be read, it would block the call.');
    expect(ruleConditionText(list(['US']))).toBe('approve_payment’s amount one of 1 allowed value');
    for (const text of [ruleConditionText(list()), ruleSentenceText(list()), agentGets(list())]) {
      expect(text).not.toContain('US');
      expect(text).not.toContain('CA');
    }
    expect(agentGets(list())).toContain('message: Blocked by WhiteRoom governance. <tool>’s <field> is not on the list.');
  });

  it('needs a value once a tool is set, and takes values the engine takes', () => {
    expect(draftProblem(draftFrom(list([])))).toBe('Add at least one allowed value.');
    expect(draftParams(draftFrom(list()))).toEqual({ params: { tool: 'approve_payment', field: 'amount', check: 'one_of', value: ['US', 'CA'] } });
    expect(oneOfProblem('US', ['US'])).toBe('That value is already on the list.');
    expect(oneOfProblem('x'.repeat(129), [])).toBe('A value holds up to 128 characters.');
    expect(oneOfProblem('  ', [])).toBeNull();
    expect(oneOfProblem('MX', Array.from({ length: 50 }, (_, i) => `v${i}`))).toBe('A rule allows up to 50 values. Remove one to add another.');
    expect(oneOfProblem('us', ['US'])).toBeNull();
  });

  it('switches between a limit and a list, each starting empty', () => {
    const d = changeCheck(draftFrom(limit()), 'one_of');
    expect(d.params).toEqual({ tool: 'approve_payment', field: 'amount', check: 'one_of', value: [] });
    const back = changeCheck(d, 'max');
    expect(back.params).toMatchObject({ check: 'max' });
    expect(draftParams(back)).toEqual({ params: { tool: 'approve_payment', field: 'amount', check: 'max', value: 5000 } });
    // A list switched to a limit starts with no number: it has to be typed before Save.
    const fromList = changeCheck(draftFrom(list()), 'max');
    expect(fromList.number).toBe('');
    expect(draftProblem(fromList)).toBe('Enter a number from 0 to 1,000,000,000,000.');
  });

  it('asks first when a value is added, counting them, never naming them', () => {
    const r = list(['US', 'CA']);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), value: ['US', 'CA', 'MX', 'BR'] } })).toEqual(['Also allows 2 more values']);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), value: ['US'] } })).toEqual([]);
    expect(weakenings(r, { ...r, params: { ...(r.params as ArgLimitParams), check: 'max', value: 10 } })).toEqual(['Checks a limit instead of a list of values']);
  });
});

describe('a list the engine hid', () => {
  it('is known as hidden and shows only its count', () => {
    expect(valuesHidden(hidden())).toBe(true);
    expect(valuesHidden(list())).toBe(false);
    expect(hiddenList(hidden())).toBe('values');
    expect(ruleConditionText(hidden(3))).toBe('approve_payment’s amount one of 3 allowed values');
  });

  it('is never written back, even with other changes', () => {
    const r = hidden();
    const d = draftFrom(r);
    // Mode and agents still save; the params never do.
    expect(draftProblem(d)).toBeNull();
    expect(draftChanges({ ...d, mode: 'enforce' }, r)).toEqual({ mode: 'enforce' });
    expect(draftChanges({ ...d, params: { tool: 'approve_payment', field: 'amount', check: 'one_of', value: ['US'] } }, r)).toBeNull();
    expect(weakenings(r, { ...r, params: { tool: 'approve_payment', field: 'amount', check: 'one_of', value: [] } })).toEqual([]);
  });

  it('offers no undo that would write it back', () => {
    const snap = (value: string[], valueCount?: number) => ({ mode: 'watch' as const, response: 'block' as const, appliesTo: 'all' as const,
      params: { tool: 'approve_payment', field: 'amount', check: 'one_of' as const, value, ...(valueCount !== undefined && { valueCount }) } });
    const entry = (before: ReturnType<typeof snap>, after: ReturnType<typeof snap> | null): GovernanceHistoryEntry => ({ id: 'h1', ruleId: 'a1', ruleType: 'arg_limit', description: 'Settings updated', by: 'u', time: '2026-12-07T00:00:00Z', before, after });
    expect(undoFor(entry(snap([], 1), snap([], 2)), [hidden(2)])).toBeNull();
    expect(undoFor(entry(snap([], 2), null), [])).toBeNull();
    // With the list, an undo is offered as for any rule.
    expect(undoFor(entry(snap(['US']), snap(['US', 'CA'])), [list(['US', 'CA'])])).toMatchObject({ kind: 'update' });
  });

  describe('a kept draft', () => {
    beforeEach(() => { sessionStorage.clear(); clearSessionLocalState(); });
    it('reads back for the two types, and not with a hidden count', () => {
      const keep = (d: RuleDraft) => { writeDraft('f1', { ruleId: 'r1', version: 1, draft: d }); return readDraft('f1'); };
      expect(keep(draftFrom(steps()))).not.toBeNull();
      expect(keep(draftFrom(limit()))).not.toBeNull();
      expect(keep(draftFrom(list()))).not.toBeNull();
      expect(keep(draftFrom(hidden()))).toBeNull();
      expect(keep({ ...draftFrom(limit()), params: { tool: 'x', field: 'y', check: 'max', value: [] } } as unknown as RuleDraft)).toBeNull();
      expect(keep({ ...draftFrom(steps()), params: { tools: 'approve_payment', after: [] } } as unknown as RuleDraft)).toBeNull();
    });
  });
});

describe('Activity and Runs', () => {
  const event = (over: Partial<AuditEntry>): AuditEntry => ({ id: 'e1', type: 'governance_block', timestamp: '2026-12-07T10:00:00Z', agentId: 'pay-agent', ...over } as AuditEntry);

  it('names the rule and adds the engine’s own words', () => {
    expect(eventModel(event({ ruleType: 'step_order', reason: 'step_missing', message: 'Use verify_identity before approve_payment.' })).said)
      .toBe('was blocked by the Require a step first rule: Use verify_identity before approve_payment');
    expect(eventModel(event({ type: 'governance_would_block', ruleType: 'arg_limit', reason: 'value_over_limit', message: 'approve_payment\'s amount is not on the list.' })).said)
      .toBe('would have been blocked by the Limit a tool’s values rule: approve_payment\'s amount is not on the list');
    expect(blockedByPhrase('arg_limit', 'value_unreadable', true)).toBe('the Limit a tool’s values rule (couldn’t read the value)');
    expect(blockedByPhrase('arg_limit', 'value_over_limit', false)).toBe('Limit a tool’s values');
  });

  it('says each reason plainly, Watch apart from Enforce', () => {
    expect(reasonText('step_missing')).toBe('a step it needs first wasn’t taken');
    expect(reasonText('value_over_limit')).toBe('a value it doesn’t allow');
    expect(reasonText('value_unreadable')).toBe('a value it couldn’t read');
    const row = { at: '2026-12-07T10:00:00Z', ruleId: 'a1', ruleType: 'arg_limit' as const, response: 'block' as const, occurrences: 2, reason: 'value_unreadable' };
    expect(ruleActivityRow({ ...row, mode: 'watch' })).toEqual({ lead: 'Limit a tool’s values would have blocked', count: 2, tail: 'calls: a value it couldn’t read' });
    expect(ruleActivityRow({ ...row, mode: 'enforce' })).toEqual({ lead: 'Limit a tool’s values blocked', count: 2, tail: 'calls: a value it couldn’t read' });
  });
});

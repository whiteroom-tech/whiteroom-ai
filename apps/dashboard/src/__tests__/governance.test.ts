import { describe, it, expect } from 'vitest';
import { blockedByPhrase, countsFromRuleActions, ruleLabel, ruleActionsByAgent, tallyTotal, tallyWords,
  convertSpendCap,
  computeSuggestions,
  governanceCounts,
  occurrences,
  REASON_LABELS,
  RULE_LABELS,
} from '../lib/governance';
import { eventModel, technicalLine } from '../lib/activity';
import type { AuditEntry, FleetHourlyResult, PerformanceIndexResult } from '../lib/whiteroom/types';

const NOW = Date.parse('2026-09-26T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function ev(type: string, extra: Partial<AuditEntry> = {}): AuditEntry {
  return { id: `e_${Math.random()}`, timestamp: ago(1), type, ...extra };
}

describe('governanceCounts', () => {
  const entries = [
    ev('governance_block', { agentId: 'a1', ruleType: 'spend_cap', occurrences: 3 }),
    ev('governance_block', { agentId: 'a2', ruleType: 'model_allowlist' }),
    ev('governance_would_block', { agentId: 'a1', ruleType: 'loop_breaker', occurrences: 2 }),
    ev('governance_rule_changed', { ruleType: 'spend_cap' }),
    ev('task_complete', { agentId: 'a1' }),
    ev('governance_block', { agentId: 'a1', ruleType: 'spend_cap', timestamp: ago(600) }),
  ];

  it('sums occurrences by kind, agent and rule; ignores other events', () => {
    const c = governanceCounts(entries);
    expect(c.blocks).toBe(5);
    expect(c.wouldBlocks).toBe(2);
    expect(c.byAgent.a1).toEqual({ blocks: 4, wouldBlocks: 2 });
    expect(c.byRule.spend_cap.blocks).toBe(4);
    expect(c.byRule.loop_breaker.wouldBlocks).toBe(2);
  });

  it('respects the time window', () => {
    expect(governanceCounts(entries, NOW - 60 * 60_000).blocks).toBe(4);
  });

  it('treats a missing or bad occurrences as one call', () => {
    expect(occurrences(ev('governance_block'))).toBe(1);
    expect(occurrences(ev('governance_block', { occurrences: -2 }))).toBe(1);
  });
});

describe('tool rules', () => {
  it('counts a blocked tool under Tool list, in words', () => {
    const c = governanceCounts([
      ev('governance_block', { agentId: 'a1', ruleType: 'tool_list', reason: 'tool_not_allowed' }),
      ev('governance_would_block', { agentId: 'a1', ruleType: 'tool_list', reason: 'tool_not_allowed', occurrences: 2 }),
    ]);
    expect(c.byRule.tool_list).toEqual({ blocks: 1, wouldBlocks: 2 });
    expect(RULE_LABELS.tool_list).toBe('Tool list');
    expect(REASON_LABELS.tool_not_allowed).toBe('tool not allowed');
    expect(eventModel(ev('governance_block', { agentId: 'a1', ruleType: 'tool_list', reason: 'tool_not_allowed' })).said).toBe('was blocked by the tool list');
  });
});

describe('call rate rules', () => {
  it('counts under Call rate and reads as too many calls', () => {
    const c = governanceCounts([ev('governance_block', { agentId: 'a1', ruleType: 'call_rate', reason: 'rate_exceeded' })]);
    expect(c.byRule.call_rate).toEqual({ blocks: 1, wouldBlocks: 0 });
    expect(eventModel(ev('governance_block', { agentId: 'a1', ruleType: 'call_rate', reason: 'rate_exceeded' })).said).toBe('was blocked by the call rate');
  });
});

describe('rule actions from one source', () => {
  it('takes the per-rule split from the same rows as the totals', () => {
    const fallback = { spend_cap: { blocks: 9, wouldBlocks: 9 }, loop_breaker: { blocks: 0, wouldBlocks: 0 }, model_allowlist: { blocks: 0, wouldBlocks: 0 }, tool_list: { blocks: 0, wouldBlocks: 0 }, call_rate: { blocks: 0, wouldBlocks: 0 }, keyword: { blocks: 0, wouldBlocks: 0 }, send_limit: { blocks: 0, wouldBlocks: 0 }, outside_then_send: { blocks: 0, wouldBlocks: 0 }, block_streak: { blocks: 0, wouldBlocks: 0 }, trim_results: { blocks: 0, wouldBlocks: 0 }, data_deletion: { blocks: 0, wouldBlocks: 0 }, model_route: { blocks: 0, wouldBlocks: 0 }, step_order: { blocks: 0, wouldBlocks: 0 }, arg_limit: { blocks: 0, wouldBlocks: 0 } };
    const c = countsFromRuleActions({
      fleetId: 'f',
      totals: { blocked: 4, paused: 0, stopped: 0, toldYou: 0, wouldAct: 2 },
      byAgent: { a: { blocked: 4, paused: 0, stopped: 0, toldYou: 0, wouldAct: 2 } },
      byRule: { call_rate: { blocked: 4, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 }, tool_list: { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 2 } },
    }, fallback);
    expect(c.byRule.call_rate).toEqual({ blocks: 4, wouldBlocks: 0 });
    expect(c.byRule.tool_list).toEqual({ blocks: 0, wouldBlocks: 2 });
    expect(c.byRule.spend_cap).toEqual({ blocks: 0, wouldBlocks: 0 });
    // Older engines without byRule keep the audit-log split.
    expect(countsFromRuleActions({ fleetId: 'f', totals: { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 }, byAgent: {} }, fallback).byRule).toBe(fallback);
  });
});

describe('computeSuggestions', () => {
  const index = (models: Array<[string | null, number]>) => ({
    summary: { models: models.map(([model, calls]) => ({ provider: 'anthropic', model, calls, inputTokens: 1, outputTokens: 1, costMicros: 0 })) },
  }) as unknown as PerformanceIndexResult;
  const hourly = (input: number, cacheRead: number) => ({
    hourly: [{ inputTokens: input, cacheReadTokens: cacheRead, cacheWriteTokens: 0 }],
  }) as unknown as FleetHourlyResult;

  it('suggests an allowlist of the models actually used (1-3)', () => {
    expect(computeSuggestions(index([['claude-haiku-4-5', 40], ['claude-haiku-4-5', 2]]), hourly(0, 0)).onlyModels).toEqual(['claude-haiku-4-5']);
    expect(computeSuggestions(index([['a', 1], ['b', 1], ['c', 1], ['d', 1]]), hourly(0, 0)).onlyModels).toBeNull();
    expect(computeSuggestions(index([[null, 5], ['x', 0]]), hourly(0, 0)).onlyModels).toBeNull();
  });

  it('flags missing caching only when there is input and no cache activity', () => {
    expect(computeSuggestions(index([]), hourly(1000, 0)).noCaching).toBe(true);
    expect(computeSuggestions(index([]), hourly(1000, 5)).noCaching).toBe(false);
    expect(computeSuggestions(index([]), hourly(0, 0)).noCaching).toBe(false);
  });
});

describe('activity feed governance rows', () => {
  it('renders blocks distinctly with rule, reason and count', () => {
    const m = eventModel(ev('governance_block', { agentId: 'research-agent', ruleType: 'spend_cap', reason: 'budget_exceeded', occurrences: 3 }), NOW);
    expect(m.code).toBe('BLK');
    expect(m.tone).toBe('block');
    expect(m.accent).toBe('var(--bad)');
    expect(m.who).toBe('Research-agent');
    expect(m.said).toBe('was blocked by the spend cap ×3');
    expect(technicalLine(m)).toContain('reason budget_exceeded');
  });

  it('marks would-blocks as Watch', () => {
    const m = eventModel(ev('governance_would_block', { agentId: 'a1', ruleType: 'model_allowlist', reason: 'model_not_allowed', model: 'gpt-4o' }), NOW);
    expect(m.code).toBe('W/B');
    expect(m.said).toBe('would have been blocked by the model allowlist');
    expect(eventModel(ev('governance_would_block', { agentId: 'a1', ruleType: 'keyword', reason: 'keyword_found' })).said).toBe('would have been blocked by the Keywords rule');
    // Data deletion says which tool and what kind of delete, in the engine's words.
    const deletion = { agentId: 'a1', ruleType: 'data_deletion' as const, reason: 'data_deletion' as const, message: 'run_sql was asked to drop a table.' };
    expect(eventModel(ev('governance_block', deletion)).said).toBe('was blocked by the Data deletion rule: run_sql was asked to drop a table');
    expect(eventModel(ev('governance_would_block', { ...deletion, occurrences: 3 })).said).toBe('would have been blocked by the Data deletion rule ×3: run_sql was asked to drop a table');
    // With no words from the engine, the rule alone; another rule's message is never added.
    for (const message of [undefined, '', 7]) expect(eventModel(ev('governance_block', { ...deletion, message } as Parameters<typeof ev>[1])).said).toBe('was blocked by the Data deletion rule');
    expect(eventModel(ev('governance_block', { ...deletion, message: 'bash was asked to destroy infrastructure' })).said).toBe('was blocked by the Data deletion rule: bash was asked to destroy infrastructure');
    expect(eventModel(ev('governance_block', { agentId: 'a1', ruleType: 'tool_list', reason: 'tool_not_allowed', message: 'Tool x isn’t allowed.' })).said).toBe('was blocked by the tool list');
    expect(eventModel(ev('governance_block', { agentId: 'a1', ruleType: 'keyword', reason: 'keyword_found' })).said).toBe('was blocked by the Keywords rule');
    expect(eventModel(ev('governance_block', { agentId: 'a1', ruleType: 'keyword', reason: 'keyword_found', occurrences: 3 })).said).toBe('was blocked by the Keywords rule ×3');
    // The Home chip says the same.
    expect(blockedByPhrase('keyword', 'keyword_found', false)).toBe('the Keywords rule');
    // A reason that only restates the rule is left out.
    expect(blockedByPhrase('spend_cap', 'budget_exceeded', false)).toBe('Spend cap');
    expect(blockedByPhrase('spend_cap', 'budget_exceeded', true)).toBe('the spend cap');
    expect(blockedByPhrase('loop_breaker', 'loop_detected', true)).toBe('the loop breaker');
    expect(blockedByPhrase('model_allowlist', 'model_not_allowed', true)).toBe('the model allowlist');
    expect(blockedByPhrase('tool_list', 'tool_not_allowed', true)).toBe('the tool list');
    expect(blockedByPhrase('call_rate', 'rate_exceeded', true)).toBe('the call rate');
    // A reason that adds something stays.
    expect(blockedByPhrase('spend_cap', 'rate_exceeded', true)).toBe('the spend cap (too many calls)');
    expect(blockedByPhrase('spend_cap', 'something_new', true)).toBe('the spend cap');
    expect(blockedByPhrase(undefined, undefined, false)).toBe(ruleLabel(undefined));
    expect(blockedByPhrase('mystery', undefined, true)).toBe(`the ${ruleLabel('mystery').toLowerCase()}`);
    expect(technicalLine(m)).toContain('model gpt-4o');
  });

  it('shows rule changes as coming from Controls', () => {
    const m = eventModel(ev('governance_rule_changed', { ruleType: 'loop_breaker', message: 'Loop breaker: Off → Watch' }), NOW);
    expect(m.who).toBe('Controls');
    expect(m.said).toBe('Loop breaker: Off → Watch');
  });

  it('degrades gracefully on a malformed governance entry', () => {
    const m = eventModel(ev('governance_block', { ruleType: 42 as unknown as undefined }), NOW);
    expect(m.said).toBe('was blocked by the governance rule');
  });
});

describe('convertSpendCap', () => {
  it('converts at $0.003 per 1K tokens, matching the engine', () => {
    expect(convertSpendCap(50000, 'dollars')).toBe(0.15);
    expect(convertSpendCap(5, 'tokens')).toBe(1666667);
  });

  it('never rounds a small cap down to zero', () => {
    expect(convertSpendCap(1000, 'dollars')).toBe(0.01);
    expect(convertSpendCap(0.000001, 'tokens')).toBe(1);
  });
});

describe('governanceCounts agent keys', () => {
  it('keeps decisions without an agent apart from a real agent called "unknown"', () => {
    const c = governanceCounts([
      { id: '1', type: 'governance_block', timestamp: '2026-10-01T10:00:00Z' },
      { id: '2', type: 'governance_block', timestamp: '2026-10-01T10:01:00Z', agentId: 'unknown' },
    ] as AuditEntry[]);
    expect(c.byAgent['']).toEqual({ blocks: 1, wouldBlocks: 0 });
    expect(c.byAgent.unknown).toEqual({ blocks: 1, wouldBlocks: 0 });
  });
});

describe('rule responses and rule actions (P2.3/P2.4)', () => {
  it('words every action, worst first, and totals them', () => {
    const t = { blocks: 3, wouldBlocks: 2, paused: 1, stopped: 0, toldYou: 4 };
    expect(tallyWords(t).map((w) => w.text)).toEqual(['1 paused', '3 blocked', '4 alerted you', '2 would have acted (Watch)']);
    expect(tallyTotal(t)).toBe(10);
    expect(tallyWords({ blocks: 0, wouldBlocks: 0 })).toEqual([]);
  });

  it('takes durable counts from rule_actions, keeping the audit log’s per-rule split', () => {
    const byRule = { spend_cap: { blocks: 1, wouldBlocks: 0 }, loop_breaker: { blocks: 0, wouldBlocks: 0 }, model_allowlist: { blocks: 0, wouldBlocks: 0 }, tool_list: { blocks: 0, wouldBlocks: 0 }, call_rate: { blocks: 0, wouldBlocks: 0 }, keyword: { blocks: 0, wouldBlocks: 0 }, send_limit: { blocks: 0, wouldBlocks: 0 }, outside_then_send: { blocks: 0, wouldBlocks: 0 }, block_streak: { blocks: 0, wouldBlocks: 0 }, trim_results: { blocks: 0, wouldBlocks: 0 }, data_deletion: { blocks: 0, wouldBlocks: 0 }, model_route: { blocks: 0, wouldBlocks: 0 }, step_order: { blocks: 0, wouldBlocks: 0 }, arg_limit: { blocks: 0, wouldBlocks: 0 } };
    const c = countsFromRuleActions({
      fleetId: 'f',
      totals: { blocked: 5, paused: 1, stopped: 0, toldYou: 2, wouldAct: 3 },
      byAgent: { a: { blocked: 5, paused: 1, stopped: 0, toldYou: 2, wouldAct: 3 } },
    }, byRule);
    expect(c).toMatchObject({ blocks: 5, wouldBlocks: 3, paused: 1, toldYou: 2, byRule, byAgent: { a: { blocks: 5, paused: 1 } } });
  });
  it('merges agents that differ only in case, keeping every kind of action', () => {
    const merged = ruleActionsByAgent({ 'Lead-Agent': { blocks: 1, wouldBlocks: 0, paused: 1 }, 'lead-agent': { blocks: 2, wouldBlocks: 1, stopped: 1, toldYou: 3 } });
    expect(merged['lead-agent']).toEqual({ blocks: 3, wouldBlocks: 1, paused: 1, stopped: 1, toldYou: 3 });
  });
});

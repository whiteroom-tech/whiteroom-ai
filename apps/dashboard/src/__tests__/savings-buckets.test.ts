import { describe, expect, it } from 'vitest';
import {
  agentDaySavings, agentTotalsFromBuckets, auditSavingsEvent, dailySavings, dailySavingsFromBuckets,
  handoverAgent, handoverSaved, isHandoverEntry, localDayFromTs, savedFromBuckets, type SavingsBucket,
} from '@/lib/analytics-metrics';
import { governanceFromSummary } from '@/lib/governance';

// The same events, totalled the old way (raw events in the browser) and the
// new way (the engine's per-agent-day buckets), must give identical numbers.
const now = Date.now();
const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
const events = [
  { type: 'task_complete', timestamp: at(1), agentId: 'Lead-Agent', tokensUsed: 1200 },
  { type: 'task_complete', timestamp: at(2), agentId: 'lead-agent', tokensUsed: 800 },
  { type: 'task_complete', timestamp: at(3), agentId: 'lead-agent' },
  { type: 'self_handover', timestamp: at(2), agentId: 'lead-agent', contextTokens: 10000, handoverDocTokens: 500 },
  { type: 'paired_handover', timestamp: at(30), agentId: 'x', from: 'writer', contextTokens: 1000, tokensUsed: 50 },
  { type: 'context_offload', timestamp: at(30), agentId: 'writer', contextTokens: 900, returnedTokens: 100 },
  { type: 'watch_start', timestamp: at(50), tokensUsed: 70 },
];

/** What the engine's audit_summary returns for these events (its SQL, restated). */
function engineBuckets(es: typeof events): SavingsBucket[] {
  const m = new Map<string, SavingsBucket>();
  for (const e of es as Array<Record<string, unknown> & { type: string; timestamp: string }>) {
    const day = localDayFromTs(e.timestamp);
    const agent = String((isHandoverEntry(e) ? (e.from || e.agentId) : e.agentId) ?? '').toLowerCase();
    const b = m.get(`${agent}|${day}`) ?? { day, agent, used: 0, tasks: 0, handovers: 0, handoverSaved: 0, offloadSaved: 0 };
    b.used += Number(e.tokensUsed ?? 0);
    if (e.type === 'task_complete') b.tasks++;
    if (isHandoverEntry(e)) { b.handovers++; b.handoverSaved += handoverSaved(e as { contextTokens?: number; handoverDocTokens?: number }); }
    if (e.type === 'context_offload') b.offloadSaved += Math.max(0, Number(e.contextTokens) - Number(e.returnedTokens));
    m.set(`${agent}|${day}`, b);
  }
  return [...m.values()];
}

// The By agent rows worked out from raw events, most tokens first; events with no agent under ''.
function agentTotals(entries: typeof events) {
  const agentOf = (e: (typeof events)[number]) => ((isHandoverEntry(e) ? handoverAgent(e) : e.agentId) || '').toLowerCase();
  const used = new Map<string, number>();
  for (const e of entries) {
    const agent = agentOf(e);
    if (agent || e.tokensUsed) used.set(agent, (used.get(agent) ?? 0) + (e.tokensUsed ?? 0));
  }
  const saved = agentDaySavings(entries.map((e) => auditSavingsEvent(e, localDayFromTs(e.timestamp)))).byAgent;
  return [...used.keys()]
    .map((agent) => ({ agent, used: used.get(agent) ?? 0, saved: saved.get(agent) ?? 0 }))
    .sort((a, b) => b.used - a.used || a.agent.localeCompare(b.agent));
}

describe('savings from engine buckets', () => {
  const buckets = engineBuckets(events);

  it('totals the same as the per-event math', () => {
    let fromEvents = 0;
    for (const v of agentDaySavings(events.map((e) => auditSavingsEvent(e, localDayFromTs(e.timestamp)))).byDay.values()) fromEvents += v;
    expect(savedFromBuckets(buckets)).toBe(fromEvents);
    expect(fromEvents).toBeGreaterThan(0);
  });

  it('draws the same 7-day chart', () => {
    expect(dailySavingsFromBuckets(buckets, 7, now)).toEqual(dailySavings(events, 7, now));
  });

  it('builds the same By agent rows', () => {
    expect(agentTotalsFromBuckets(buckets)).toEqual(agentTotals(events));
  });

  it('takes redone work off, per agent-day and never below zero, as the engine does', () => {
    const one: SavingsBucket = { day: '2026-10-04', agent: 'lead-agent', used: 0, tasks: 9, handovers: 2, handoverSaved: 100, offloadSaved: 5 };
    expect(savedFromBuckets([one])).toBe(305);
    expect(savedFromBuckets([{ ...one, redoTokens: 105 }])).toBe(200);
    // A day that redid more than it saved counts 0, and can't eat another day's savings.
    expect(savedFromBuckets([{ ...one, redoTokens: 1_000 }, { ...one, day: '2026-10-05' }])).toBe(305);
    expect(agentTotalsFromBuckets([{ ...one, redoTokens: 105 }])[0].saved).toBe(200);
    expect(dailySavingsFromBuckets([{ ...one, day: localDayFromTs(new Date(now).toISOString()), redoTokens: 105 }], 1, now)[0].saved).toBe(200);
  });
});

describe('governance totals from the engine', () => {
  it('fills every rule type', () => {
    const g = governanceFromSummary({ blocks: 3, wouldBlocks: 7, byAgent: { a: { blocks: 3, wouldBlocks: 7 } }, byRule: { loop_breaker: { blocks: 0, wouldBlocks: 7 } } });
    expect(g.byRule).toEqual({ spend_cap: { blocks: 0, wouldBlocks: 0 }, loop_breaker: { blocks: 0, wouldBlocks: 7 }, model_allowlist: { blocks: 0, wouldBlocks: 0 }, tool_list: { blocks: 0, wouldBlocks: 0 }, call_rate: { blocks: 0, wouldBlocks: 0 }, keyword: { blocks: 0, wouldBlocks: 0 }, send_limit: { blocks: 0, wouldBlocks: 0 }, outside_then_send: { blocks: 0, wouldBlocks: 0 }, block_streak: { blocks: 0, wouldBlocks: 0 }, trim_results: { blocks: 0, wouldBlocks: 0 }, data_deletion: { blocks: 0, wouldBlocks: 0 }, model_route: { blocks: 0, wouldBlocks: 0 }, step_order: { blocks: 0, wouldBlocks: 0 }, arg_limit: { blocks: 0, wouldBlocks: 0 } });
    expect(g).toMatchObject({ blocks: 3, wouldBlocks: 7 });
  });
});

// Shared read-side helpers for fleet governance (the Controls page's rules).
// The engine records every decision as an audit event — governance_block
// (Enforce stopped the call) or governance_would_block (Watch) — so Live
// Fleet, Run History and Performance all derive their views from the audit
// entries they already fetch. Pure functions, unit-tested.

import type {
  AuditEntry,
  GovernanceResponse,
  RuleActionCounts,
  RuleActionsResult,
  FleetHourlyResult,
  GovernanceRuleType,
  GovernanceListResult,
  PerformanceIndexResult,
} from './whiteroom/types';
import { MODE_LABEL, NOTIFY } from './vocab';

export const GOVERNANCE_BLOCK = 'governance_block';
export const GOVERNANCE_WOULD_BLOCK = 'governance_would_block';

export const RULE_LABELS: Record<GovernanceRuleType, string> = {
  spend_cap: 'Spend cap',
  loop_breaker: 'Loop breaker',
  model_allowlist: 'Model allowlist',
  tool_list: 'Tool list',
  call_rate: 'Call rate',
  keyword: 'Keywords',
  send_limit: 'Where tools can send data',
  outside_then_send: 'Outside content, then send data',
  block_streak: 'Repeated blocks',
  trim_results: 'Old tool results',
  data_deletion: 'Data deletion',
  model_route: 'Model routing',
  step_order: 'Require a step first',
  arg_limit: 'Limit a tool’s values',
};

/** Each rule's category label on Controls, in sentence case (.ctl-cat upper-cases it). */
export const RULE_CATEGORY: Record<GovernanceRuleType, string> = {
  spend_cap: 'Reliability',
  loop_breaker: 'Reliability',
  model_allowlist: 'Data protection',
  tool_list: 'Data protection',
  call_rate: 'Reliability',
  keyword: 'Data protection',
  send_limit: 'Data protection',
  outside_then_send: 'Data protection',
  block_streak: 'Reliability',
  trim_results: 'Cost',
  data_deletion: 'Data protection',
  model_route: 'Cost',
  step_order: 'Procedure',
  arg_limit: 'Procedure',
};

/** What a rule of a type this build doesn't know shows as, wherever rules are listed. */
export const UNKNOWN_RULE = 'A rule this version can’t show';

/** The types every engine takes: an engine that doesn't report ruleTypes is offered only these. */
export const BASE_RULE_TYPES: readonly GovernanceRuleType[] = ['spend_cap', 'loop_breaker', 'model_allowlist', 'tool_list', 'call_rate', 'keyword'];

/** Whether Add a rule may offer a type: only those the engine says it takes (governance_list ruleTypes), else the first six. */
export function engineTakes(type: GovernanceRuleType, ruleTypes: readonly string[] | undefined): boolean {
  return Array.isArray(ruleTypes) ? ruleTypes.includes(type) : BASE_RULE_TYPES.includes(type);
}

export const isKnownRuleType = (t: unknown): t is GovernanceRuleType => typeof t === 'string' && Object.hasOwn(RULE_LABELS, t);

/** The default of a switch over rule types: compiles only once every type has its case. */
export function unhandledType<T>(type: never, fallback: T): T {
  void type;
  return fallback;
}

/**
 * The engine's rule list with only the types this build knows in `rules`.
 * A newer engine's other rules go to `unknownRules`, and their history is
 * left out, so nothing reads their params or offers to undo them.
 */
export function knownRulesOnly(res: GovernanceListResult): GovernanceListResult {
  if (!Array.isArray(res.rules)) return res;
  const known = res.rules.filter((r) => isKnownRuleType(r.ruleType));
  if (known.length === res.rules.length && (res.history ?? []).every((h) => isKnownRuleType(h.ruleType))) return res;
  return {
    ...res,
    rules: known,
    unknownRules: res.rules.filter((r) => !isKnownRuleType(r.ruleType)).map((r) => ({ id: r.id, mode: r.mode, appliesTo: r.appliesTo })),
    history: Array.isArray(res.history) ? res.history.filter((h) => isKnownRuleType(h.ruleType)) : res.history,
  };
}

export const REASON_LABELS: Record<string, string> = {
  budget_exceeded: 'budget exceeded',
  loop_detected: 'loop detected',
  model_not_allowed: 'model not allowed',
  tool_not_allowed: 'tool not allowed',
  rate_exceeded: 'too many calls',
  keyword_found: 'keyword found',
  destination_not_allowed: 'domain not on the list',
  outside_then_send: 'sent after outside content',
  data_deletion: 'delete command',
  step_missing: 'step not taken first',
  // Over a max, or (one_of) not on the list: the event never says which value.
  value_over_limit: 'value not allowed',
  value_unreadable: 'couldn’t read the value',
};

/**
 * Each rule's own reason: said after its name, it only repeats it ("the spend cap (budget exceeded)").
 * Repeated blocks, Old tool results and Model routing never block a call, so they have none.
 */
const OWN_REASON: Record<Exclude<GovernanceRuleType, 'block_streak' | 'trim_results' | 'model_route'>, string> = {
  spend_cap: 'budget_exceeded',
  loop_breaker: 'loop_detected',
  model_allowlist: 'model_not_allowed',
  tool_list: 'tool_not_allowed',
  call_rate: 'rate_exceeded',
  keyword: 'keyword_found',
  send_limit: 'destination_not_allowed',
  outside_then_send: 'outside_then_send',
  data_deletion: 'data_deletion',
  step_order: 'step_missing',
  arg_limit: 'value_over_limit',
};

/**
 * What stepped in, said after "blocked by": the rule and, when it adds
 * something, why. `lower` for mid-sentence ("blocked by the spend cap"),
 * else a label ("Spend cap"). A reason that only restates the rule is left
 * out; one that adds something stays ("Spend cap (too many calls)"). The
 * Keywords rule is named as a rule ("the Keywords rule"): its reason only
 * repeated it. So is Data deletion, mid-sentence: "the data deletion" isn't a thing,
 * and so are the two procedure rules ("the Require a step first rule").
 */
export function blockedByPhrase(ruleType: unknown, reason: unknown, lower: boolean): string {
  if (ruleType === 'keyword') return 'the Keywords rule';
  if (ruleType === 'data_deletion' && lower) return 'the Data deletion rule';
  const label = ruleLabel(ruleType);
  const r = String(reason ?? '');
  const why = (OWN_REASON as Record<string, string>)[String(ruleType)] === r ? undefined : REASON_LABELS[r];
  if ((ruleType === 'step_order' || ruleType === 'arg_limit') && lower) return `the ${label} rule${why ? ` (${why})` : ''}`;
  return `${lower ? `the ${label.toLowerCase()}` : label}${why ? ` (${why})` : ''}`;
}

/** Blended rate the engine applies to dollar spend caps: $0.003 per 1K tokens. */
export const BLENDED_USD_PER_TOKEN = 0.003 / 1000;

/**
 * Converts a spend cap between units at the blended rate. Dollars round to
 * cents and tokens to whole tokens, never below the smallest positive value
 * (the engine rejects a zero cap), so a small cap is never silently replaced.
 */
export function convertSpendCap(cap: number, to: 'tokens' | 'dollars'): number {
  if (to === 'dollars') return Math.max(0.01, Math.round(cap * BLENDED_USD_PER_TOKEN * 100) / 100);
  return Math.max(1, Math.round(cap / BLENDED_USD_PER_TOKEN));
}

export function ruleLabel(ruleType: unknown): string {
  return RULE_LABELS[ruleType as GovernanceRuleType] ?? 'Governance rule';
}

export function isGovernanceDecision(e: AuditEntry): boolean {
  return e.type === GOVERNANCE_BLOCK || e.type === GOVERNANCE_WOULD_BLOCK;
}

/** How many calls one event stands for (the engine folds repeats within a minute). */
export function occurrences(e: AuditEntry): number {
  const n = Number(e.occurrences);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

export interface GovernanceTally {
  blocks: number;
  wouldBlocks: number;
  /** From the engine's rule_actions (P2.4); the audit log only knows blocks. */
  paused?: number;
  stopped?: number;
  toldYou?: number;
  /** Requests an Old tool results rule trimmed: never a block or an alert. */
  trimmed?: number;
  /** Calls a Model routing rule sent to a cheaper model: never a block or an alert, and nothing was wrong with them. */
  routed?: number;
}

export interface GovernanceCounts extends GovernanceTally {
  /** Keyed by agent id; decisions recorded without an agent are under '' (never a real id). */
  byAgent: Record<string, GovernanceTally>;
  byRule: Record<GovernanceRuleType, GovernanceTally>;
}

function emptyTally(): GovernanceTally {
  return { blocks: 0, wouldBlocks: 0 };
}

/** The engine's audit_summary governance totals, shaped like governanceCounts (every rule type present). */
export function governanceFromSummary(g: { blocks: number; wouldBlocks: number; byAgent: Record<string, GovernanceTally>; byRule: Record<string, GovernanceTally> }): GovernanceCounts {
  return {
    blocks: g.blocks,
    wouldBlocks: g.wouldBlocks,
    byAgent: g.byAgent,
    byRule: {
      spend_cap: g.byRule.spend_cap ?? emptyTally(),
      loop_breaker: g.byRule.loop_breaker ?? emptyTally(),
      model_allowlist: g.byRule.model_allowlist ?? emptyTally(),
      tool_list: g.byRule.tool_list ?? emptyTally(),
      call_rate: g.byRule.call_rate ?? emptyTally(),
      keyword: g.byRule.keyword ?? emptyTally(),
      send_limit: g.byRule.send_limit ?? emptyTally(),
      outside_then_send: g.byRule.outside_then_send ?? emptyTally(),
      block_streak: g.byRule.block_streak ?? emptyTally(),
      trim_results: g.byRule.trim_results ?? emptyTally(),
      data_deletion: g.byRule.data_deletion ?? emptyTally(),
      model_route: g.byRule.model_route ?? emptyTally(),
      step_order: g.byRule.step_order ?? emptyTally(),
      arg_limit: g.byRule.arg_limit ?? emptyTally(),
    },
  };
}

/** Count blocks and would-blocks, optionally only those at or after `sinceMs`. */
export function governanceCounts(entries: AuditEntry[], sinceMs = 0): GovernanceCounts {
  const out: GovernanceCounts = {
    blocks: 0,
    wouldBlocks: 0,
    byAgent: {},
    byRule: { spend_cap: emptyTally(), loop_breaker: emptyTally(), model_allowlist: emptyTally(), tool_list: emptyTally(), call_rate: emptyTally(), keyword: emptyTally(), send_limit: emptyTally(), outside_then_send: emptyTally(), block_streak: emptyTally(), trim_results: emptyTally(), data_deletion: emptyTally(), model_route: emptyTally(), step_order: emptyTally(), arg_limit: emptyTally() },
  };
  for (const e of entries) {
    if (!isGovernanceDecision(e)) continue;
    if (sinceMs && new Date(e.timestamp).getTime() < sinceMs) continue;
    const n = occurrences(e);
    const key: keyof GovernanceTally = e.type === GOVERNANCE_BLOCK ? 'blocks' : 'wouldBlocks';
    out[key] += n;
    const agent = e.agentId ?? '';
    (out.byAgent[agent] ??= emptyTally())[key] += n;
    const rule = out.byRule[e.ruleType as GovernanceRuleType];
    if (rule) rule[key] += n;
  }
  return out;
}

/**
 * Per-agent tallies keyed by lower-cased agent id, so "Lead-Agent" and
 * "lead-agent" merge (as their tokens do; Home's agent list), with '' kept
 * for decisions recorded without an agent.
 */
export function ruleActionsByAgent(byAgent: Record<string, GovernanceTally>): Record<string, GovernanceTally> {
  const out: Record<string, GovernanceTally> = {};
  for (const [agent, t] of Object.entries(byAgent)) {
    const key = agent.toLowerCase();
    const prev = out[key] ?? emptyTally();
    const merged: GovernanceTally = { blocks: prev.blocks + t.blocks, wouldBlocks: prev.wouldBlocks + t.wouldBlocks };
    // The rule_actions kinds, only where a source has them (the audit log doesn't).
    for (const k of ['paused', 'stopped', 'toldYou', 'trimmed', 'routed'] as const) {
      if (prev[k] !== undefined || t[k] !== undefined) merged[k] = (prev[k] ?? 0) + (t[k] ?? 0);
    }
    out[key] = merged;
  }
  return out;
}

export interface GovernanceSuggestions {
  /** Input traffic exists but nothing was ever read from or written to cache. */
  noCaching: boolean;
  /** The fleet used only these models (1–3); an allowlist of them would stop nothing. */
  onlyModels: string[] | null;
}

/** The Controls page's "Suggested" cards, computed from the last 14 days of traffic. */
export function computeSuggestions(index: PerformanceIndexResult, hourly: FleetHourlyResult): GovernanceSuggestions {
  let input = 0;
  let cached = 0;
  for (const h of hourly.hourly ?? []) {
    input += h.inputTokens;
    cached += h.cacheReadTokens + h.cacheWriteTokens;
  }
  const models = Array.from(new Set(
    (index.summary?.models ?? [])
      .filter((m) => m.calls > 0 && m.model)
      .map((m) => m.model as string),
  )).sort();
  return {
    noCaching: input > 0 && cached === 0,
    onlyModels: models.length >= 1 && models.length <= 3 ? models : null,
  };
}

// ── Rule responses (P2.3) ───────────────────────────────────────────

/** The "then" select, in the Rev 9 words. */
export const RESPONSE_LABEL: Record<GovernanceResponse, string> = {
  notify: NOTIFY.option, block: 'Block the call', pause: 'Pause the agent', stop: 'Stop the agent',
};

/** What each response does, under the select (README › Screen 5). */
export const RESPONSE_EFFECT: Record<GovernanceResponse, string> = {
  notify: 'You get an alert in your alert channel (Settings › Alerts) with a link to the run, and it shows in Rule activity. The agent keeps going.',
  block: 'That one call fails with a plain reason. The agent keeps going.',
  pause: 'Its current run ends. It can’t make calls until someone resumes it, even after a restart.',
  stop: 'The agent refuses every call until someone resumes it, even after a restart. Stop overrides a pause.',
};

// ── Rule actions (P2.4) ─────────────────────────────────────────────

/** The engine's rule_actions counts as a tally (the words tallyWords and tallyTotal read). `trimmed` and `routed` only when there are some: an older engine sends neither. */
export const tallyFromRuleActions = (c: RuleActionCounts): GovernanceTally => ({
  blocks: c.blocked, wouldBlocks: c.wouldAct, paused: c.paused, stopped: c.stopped, toldYou: c.toldYou, ...(c.trimmed ? { trimmed: c.trimmed } : {}), ...(c.routed ? { routed: c.routed } : {}),
});

/**
 * Counts from the engine's rule_actions, which last as long as the runs (the
 * audit log is pruned). byRule isn't in it, so the audit log's is kept.
 */
/**
 * Rule-action counts for Performance. The per-rule split comes from the same
 * rows as the totals when the engine sends it, so the two always agree; the
 * audit-log split is only a fallback for older engines.
 */
export function countsFromRuleActions(res: RuleActionsResult, fallbackByRule: GovernanceCounts['byRule']): GovernanceCounts {
  const byRule = res.byRule
    ? (Object.fromEntries((Object.keys(fallbackByRule) as GovernanceRuleType[]).map((rt) => {
        const c = res.byRule![rt];
        return [rt, c ? { blocks: c.blocked, wouldBlocks: c.wouldAct } : emptyTally()];
      })) as GovernanceCounts['byRule'])
    : fallbackByRule;
  return { ...tallyFromRuleActions(res.totals), byRule, byAgent: Object.fromEntries(Object.entries(res.byAgent).map(([a, c]) => [a, tallyFromRuleActions(c)])) };
}

/** What a routed call is called after its count, as Runs and Performance say it: "12 went to a cheaper model". */
export const ROUTED_WORDS = 'went to a cheaper model';

/** Every action in a tally, in words, worst first: "3 blocked", "1 paused", "2 would have acted (Watch)". */
export function tallyWords(t: GovernanceTally): { text: string; tone: 'bad' | 'warn' | 'tx2' }[] {
  const out: { text: string; tone: 'bad' | 'warn' | 'tx2' }[] = [];
  if (t.stopped) out.push({ text: `${t.stopped} stopped`, tone: 'bad' });
  if (t.paused) out.push({ text: `${t.paused} paused`, tone: 'bad' });
  if (t.blocks) out.push({ text: `${t.blocks} blocked`, tone: 'bad' });
  if (t.toldYou) out.push({ text: `${t.toldYou} ${NOTIFY.done}`, tone: 'tx2' });
  if (t.trimmed) out.push({ text: `${t.trimmed} trimmed`, tone: 'tx2' });
  if (t.routed) out.push({ text: `${t.routed} ${ROUTED_WORDS}`, tone: 'tx2' });
  if (t.wouldBlocks) out.push({ text: `${t.wouldBlocks} would have acted (${MODE_LABEL.watch})`, tone: 'warn' });
  return out;
}

/**
 * The same tally as counts and words, short enough for a card line: 2
 * "blocked", 47 "would have acted". Watch counts cover every response
 * (block, pause, stop, alert) and the engine doesn't split them, so they
 * can't honestly be called "would have blocked".
 */
export function tallyParts(t: GovernanceTally): { count: number; word: string }[] {
  const out: { count: number; word: string }[] = [];
  if (t.stopped) out.push({ count: t.stopped, word: 'stopped' });
  if (t.paused) out.push({ count: t.paused, word: 'paused' });
  if (t.blocks) out.push({ count: t.blocks, word: 'blocked' });
  if (t.toldYou) out.push({ count: t.toldYou, word: NOTIFY.done });
  if (t.trimmed) out.push({ count: t.trimmed, word: 'trimmed' });
  if (t.routed) out.push({ count: t.routed, word: ROUTED_WORDS });
  if (t.wouldBlocks) out.push({ count: t.wouldBlocks, word: 'would have acted' });
  return out;
}

/** The tally as one card line: "2 blocked · 47 would have acted". */
export function tallyShort(t: GovernanceTally): string {
  return tallyParts(t).map((p) => `${p.count} ${p.word}`).join(' · ');
}

/**
 * How many times rules caught or changed something. Calls sent to a cheaper
 * model are left out: this number reads as "caught" on Controls and puts an
 * agent first on Home, and nothing was wrong with those calls. They are said
 * in words beside it (tallyWords, ruleOutcomes).
 */
export function tallyTotal(t: GovernanceTally): number {
  return t.blocks + t.wouldBlocks + (t.paused ?? 0) + (t.stopped ?? 0) + (t.toldYou ?? 0) + (t.trimmed ?? 0);
}

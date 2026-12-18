// Shared WhiteRoom API shapes for the dashboard.
// These mirror the proxy's /api/white-room responses. Kept local to the
// dashboard (not imported from @whiteroom-ai/sdk) so the app stays a
// standalone build with no cross-package linking.

export interface ToolDetail {
  name: string;
  args: string;
}

/** A durable pause or stop (engine gov-state.ts): the agent refuses calls until resumed. */
export interface AgentHold {
  state: 'paused' | 'stopped'; by: string; reason: string | null; at: string;
  /** When the agent was first held, if this hold replaced an earlier one (engine applyHold keeps it). */
  since?: string;
}

/** A kept call's times (engine check_watch `heldReply`). `approved`: approved and waiting for the agent to pick it up. */
export interface HeldReplyFacts { heldAt: string; expiresAt: string; approved: boolean }

/** One tool call in a kept reply. `arguments` is text, as sent. */
export interface HeldCall { id: string; name: string; arguments: string }

/** The call kept for approval, for the owner's Resume dialog (engine held_reply_get). Never stored in the browser. */
export interface HeldReply {
  approvalId: string;
  holdVersion: number;
  calls: HeldCall[];
  /** What the model said alongside the calls. */
  text: string;
  replyDigest: string;
  heldAt: string;
  expiresAt: string;
}

export interface AgentInfo {
  agentId: string;
  status: string;
  /** Set while held (P2.2). Wins over the status. */
  hold?: AgentHold | null;
  /** Whether this fleet has Pause/Stop as holds (Gov v1). The engine's check_watch returns it with `hold` (engine #90). */
  govV1?: boolean;
  /** Hold for approval: whether a rule's Pause can keep the held call here. Absent from an older engine, or where it isn't offered. */
  heldReplies?: 'supported' | 'unsupported';
  /** The hold's saved version, sent back on a plain Resume so it lifts only the hold that was seen. Null: not held, or not known. */
  holdVersion?: number | null;
  /** The call kept for approval: its times only, never its content. Null: none. */
  heldReply?: HeldReplyFacts | null;
  taskType?: string | null;
  /** The agent's last call had no x-whiteroom-agent, so its name came from its system prompt. */
  nameInferred?: boolean;
  watchNumber?: number;
  minutesWorked?: number;
  minutesRemaining?: number;
  percentComplete?: string;
  tasksCompleted?: number;
  tokensUsed?: number;
  needsHandover?: boolean;
  restRemaining?: string;
  restStartedAt?: string;
  alarmAt?: string;
  restPercent?: string;
  watchMinutes?: number;
  restMinutes?: number;
  handoverMinutes?: number;
  stale?: boolean;
  disconnected?: boolean;
  /**
   * The shift under way; null when there is none (audit M14). Older engines
   * leave it out and put lifetime totals in the flat fields while idle.
   */
  currentShift?: ShiftMeasures | null;
  /** An idle agent's most recent shift, when the engine still has it. */
  lastShift?: ShiftMeasures | null;
  lifetime?: { tokensUsed: number; tasksCompleted: number; minutesWorked: number };
}

/** One shift's measurements (engine check_watch). */
export interface ShiftMeasures { watchNumber: number; tokensUsed: number; tasksCompleted: number; minutesWorked: number }

export interface HandoverDoc {
  state?: string;
  pending?: Array<{ task: string }>;
  warnings?: string[];
  session_stats?: { tasks_completed: number; total_tokens: number };
  /** A short stand-in, sent when the full notes were rejected as too large (engine PR 165). */
  fallback?: boolean;
}

export interface FleetReport {
  fleetId: string;
  agentCount: number;
  status: { working: string[]; resting: string[]; idle: string[]; handover_out?: string[] };
  /** Held agents (P2.2); absent from older engines. */
  holds?: Record<string, AgentHold>;
  govV1?: boolean;
  totals: { workMinutes: number; tokens: number; tasks: number; handovers: number };
  currentWatch?: { tasks: number; tokens: number; workMinutes: number };
  energySavings: {
    compressionRatio?: number; estimatedTokensSaved: number; estimatedCostSaved: string; estimatedEnergySaved: string; formula: string;
    /** Saved tokens with no price to value them: estimatedCostSaved leaves them out (absent on older engines). */
    unpricedTokensSaved?: number;
    /** Prompt-cache savings over everything stored, net of write premiums: only caching WhiteRoom added (absent on older engines). */
    cacheCostSaved?: string;
    /** What the agents' own caching saved: shown apart, never in totalCostSaved (absent on older engines). */
    agentCacheCostSaved?: string;
    /** Cache reads with no price: cacheCostSaved leaves them out. */
    unpricedCacheReadTokens?: number;
    /** estimatedCostSaved + cacheCostSaved: "Saved by WhiteRoom" on Home (absent on older engines). */
    totalCostSaved?: string;
    /** in_memory_estimate: the engine couldn't read its stored trail; newest events only, at the fallback rate. */
    pricing?: 'cache_aware_input' | 'in_memory_estimate';
  };
  compliance: { allAgentsWithinLimits: boolean; restingAgentsCount: number; laborScore: string };
  agentDetails?: Array<AgentInfo & { handoverDoc?: HandoverDoc }>;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  type: string;
  agentId?: string;
  taskId?: string;
  taskName?: string;
  watchNumber?: number;
  tokensUsed?: number;
  minutesSpent?: number;
  remaining?: number;
  details?: ToolDetail[];
  toAgent?: string;
  fromAgent?: string;
  /** governance_block / governance_would_block / governance_rule_changed */
  ruleType?: GovernanceRuleType;
  reason?: GovernanceReason;
  model?: string;
  /** Repeats of the same governance event folded into this one (engine dedupes per minute). */
  occurrences?: number;
  [key: string]: unknown;
}

export interface AuditLogResponse {
  fleetId: string;
  total: number;
  limit: number;
  filters: { agentIds: string[]; types: string[] };
  /** Timestamp of the oldest event the engine still holds. */
  retainedSince?: string | null;
  /** True once older events have been trimmed; absent from older engines. */
  historyTruncated?: boolean;
  entries: AuditEntry[];
}

/**
 * audit_log with `types` (engine PR 345). `types` and `limitPerType` are absent
 * from older engines, which ignore the batch (`filters.types` is not the echo:
 * it lists every type the fleet holds).
 */
export interface AuditLogBatchResponse extends AuditLogResponse {
  /** The types read, deduped. */
  types?: string[];
  limitPerType?: number;
}

/**
 * The Performance tab's live feed (performance_live_feed action): full
 * detail with credentials removed (real reply text, tool-call arguments), kept
 * only for `ttlHours` and then deleted. A different store from audit_log
 * (which is the permanent, content-free record) — reuses AuditEntry's shape
 * since the fields line up, but the content inside taskName/details here is
 * genuinely raw, not a label.
 */
export interface PerformanceLiveFeedResult {
  fleetId: string;
  ttlHours: number;
  total: number;
  entries: AuditEntry[];
  /** off: the fleet's owner turned the live feed off (engines from PR 6 on). */
  capture?: 'on' | 'off';
  error?: string;
}

// -- Client helper result shapes (permissive: success + error fields coexist) --

export interface RegisterResult {
  error?: string;
  fleetToken?: string;
  /** The HTTP status of a refusal (createFleet). */
  status?: number;
}

export interface TokenLoginResult {
  success?: boolean;
  fleetId?: string;
  report?: FleetReport;
  error?: string;
}

export interface ListFleetsResult {
  fleets?: Array<{ fleetId: string; agentCount?: number; agents?: string[] }>;
  error?: string;
}

export interface ClaimFleetResult {
  success?: boolean;
  fleetId?: string;
  fleetToken?: string;
  error?: string;
}

// -- Provider keys (BYOK) --
//
// A fleet can hold several provider keys at once — one per key the account
// connects — so these are lists, not a single value. The engine stores only a
// hash and the last four characters of each; the raw key never comes back.

export interface ProviderKey {
  /** Truncated identifier, e.g. "sk-wr-1a2b..." — enough to delete by prefix. */
  wrKey: string;
  provider: string;
  keyHint: string;
  createdAt: string;
  endpoint?: string;
  /** Set when the key is for one agent only: its calls are that agent's, whatever name they send. */
  agentId?: string;
  /** Removed and already off, but the engine couldn't save that yet: removing it again tries the save again. */
  pending?: boolean;
}

export interface ListKeysResult {
  success?: boolean;
  keys?: ProviderKey[];
  error?: string;
}

export interface StoreKeyResult {
  success?: boolean;
  /** Full proxy key — returned once, at creation, and never listed again. */
  proxyKey?: string;
  provider?: string;
  keyHint?: string;
  proxyUrl?: string;
  /** The agent the key is for, when one was named. */
  agentId?: string;
  error?: string;
}

export interface DeleteKeyResult {
  success?: boolean;
  removed?: { provider: string; keyHint: string };
  error?: string;
  /** With `error`: the key is off, but that isn't saved yet. It stays listed, marked pending. */
  pending?: boolean;
}

// -- Bedrock cross-account role --
//
// A separate, single-slot config per fleet (not a list like provider keys):
// the engine assumes this role via sts:AssumeRole rather than holding a key.
// externalId is write-only — bedrock_role_status never echoes it back, same
// as a provider key's raw value never being listed again.

export interface BedrockRoleStatus {
  configured: boolean;
  awsAccountId?: string;
  roleArn?: string;
  region?: string;
  createdAt?: string;
}

export interface StoreBedrockRoleResult {
  success?: boolean;
  error?: string;
}

export interface DeleteBedrockRoleResult {
  success?: boolean;
  error?: string;
}

// -- Performance --

export interface PerformanceModelSummary {
  provider: string;
  model: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export interface PerformanceRecommendation {
  id: string;
  detector: string;
  agentId: string;
  action: string;
  status: string;
  createdAt: string;
}

export interface PerformanceIndexResult {
  fleetId: string;
  period: { start: string; end: string };
  summary: {
    totalCalls: number;
    totalCost: number;
    /** Median response time (ms) on current engines. */
    avgLatencyMs: number | null;
    /** Attempts with no catalogue price: totalCost is a lower bound when > 0 (absent on older engines). */
    unpricedAttempts?: number;
    errorRate: number;
    /** Calls stopped by a governance rule in Enforce (absent on older engines). */
    blockedCount?: number;
    /** Calls from agents without a name, in every total but credited to no agent (absent on older engines). */
    unnamedCalls?: number;
    models: PerformanceModelSummary[];
    /** Prompt caching over the window, priced per model (absent on older engines). */
    cache?: CacheSummary;
  };
  /** The same totals over the window of the same length just before this one (absent on older engines). */
  previous?: PerformanceWindowTotals;
  recommendations: PerformanceRecommendation[];
  priceInfo: { version: string; ageDays: number; stale: boolean; expired: boolean };
  error?: string;
}

/** engine performance_index.previous: the "vs prior period" figures. */
export interface PerformanceWindowTotals {
  period: { start: string; end: string };
  totalCalls: number;
  /** Micros, as summary.totalCost. */
  totalCost: number;
  pricedAttempts: number;
  unpricedAttempts: number;
  /** Median response time (ms); null without calls. */
  avgLatencyMs: number | null;
}

export interface HourlyDataPoint {
  hour: string;
  calls: number;
  costMicros: number;
  errorCount: number;
  avgLatencyMs: number | null;
  inputTokens: number;
  outputTokens: number;
}

/** One agent's calls and spend over a window (engine performance_agent): Controls reads its daily spend and call count. */
export interface AgentPerformanceResult {
  fleetId: string;
  agentId: string;
  period: { start: string; end: string };
  hourly: HourlyDataPoint[];
  /** Input totals (cached input included) are absent from older engines. */
  totals: { calls: number; costMicros: number; inputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  error?: string;
}

/** performance_agents_totals: performance_agent's totals for each agent asked, in that order; `error` where one couldn't be read. */
export interface AgentsTotalsResult {
  fleetId: string;
  period: { start: string; end: string };
  agents: Array<{ agentId: string; totals: AgentPerformanceResult['totals']; error?: undefined } | { agentId: string; error: string; totals?: undefined }>;
}

export interface AgentScore {
  agentId: string;
  calls: number;
  /** % of calls that finished cleanly (0-100). Null with no calls in the window. */
  completeRate: number | null;
  /** How the agent's task-type cost compares to its seed estimate (0-100). Null with no declared task type, or no completed task yet. */
  costDiligence: number | null;
  /** This agent's median latency vs. the fleet's (0-100, capped at 100). Null with too few calls for a median. */
  speedScore: number | null;
  /** Mean of whichever of the three above are available, out of 10. Null if none are. */
  score: number | null;
}

export interface AgentScoresResult {
  fleetId: string;
  period: { start: string; end: string };
  agents: AgentScore[];
  error?: string;
}

export interface PerformanceEvidenceResult {
  finding: {
    id: string;
    detector: string;
    agentId: string;
    cohort: string;
    windowStart: string;
    windowEnd: string;
    measures: Record<string, number>;
    basis: string;
    coverage: string;
    limitations: string | null;
    evidenceCallIds: string[];
  } | null;
  calls: Array<Record<string, unknown>>;
  error?: string;
}

export interface PerformanceFeedbackResult {
  success: boolean;
  status?: string;
  error?: string;
}

// -- Recommendations contract v1 --

export interface RecommendationDetail {
  id: string;
  detector: string;
  agentId: string;
  source: string;
  cohort: string;
  action: string;
  status: string;
  verificationStatus: string;
  currentFindingId: string | null;
  feedbackCount: number;
  createdAt: string;
  updatedAt: string;
  summary?: string | null;
  // Agent Diagnosis detectors only (engine spec Rev 4.4 §5.7). `action` above
  // stays a string; the rule suggestion is `suggestedAction`.
  measures?: DiagnosisMeasures;
  limitations?: string | null;
  estWastedTokens?: number | null;
  estWastedCostMicros?: number | null;
  evidenceCount?: number;
  suggestedAction?: DiagnosisSuggestedAction;
  /** After "Mark as fixed": whether the pattern stopped. Judged a week after the mark; "checking" until then. */
  fixCheck?: RecommendationFixCheck;
  /** The rule made from this recommendation, with its last 7 days of actions (null counts: unknown, not zero). */
  linkedRule?: RecommendationLinkedRule;
}

export interface RecommendationFixCheck {
  state: 'checking' | 'stopped' | 'still_happening';
  markedAt: string;
  resultAfter: string;
  /** The finding's measures when it was marked fixed; null when that finding is gone. */
  before: DiagnosisMeasures | null;
}

export interface RecommendationLinkedRule {
  id: string;
  ruleType: string;
  mode: string;
  response: string;
  wouldAct: number | null;
  acted: number | null;
}

// -- Agent Diagnosis (diagnosis.v1) --

export type DiagnosisDetectorId =
  | 'review_handover_churn'
  | 'review_tool_loops'
  | 'review_spend_outliers'
  | 'review_tool_errors'
  | 'review_tool_silence'
  | 'review_provider_failures'
  | 'review_bad_endings'
  | 'review_model_change'
  | 'review_block_workaround'
  | 'review_long_context'
  | 'review_job_failures'
  | 'review_planted_instruction'
  | 'review_done_after_failure'
  | 'review_tool_change'
  | 'review_no_limit';

export type DiagnosisMeasures = Record<string, number | string>;

/** Suggested rules always start in Watch. */
export type DiagnosisSuggestedAction =
  | { kind: 'rule'; rule: 'loop_breaker' | 'spend_cap'; mode: 'watch'; appliesTo: string[]; params: Record<string, number | string | string[]> }
  | { kind: 'howto'; howtoId: 'handover_churn' | 'tool_errors' | 'tool_silence' | 'provider_failures' | 'bad_endings' | 'model_change' | 'block_workaround' | 'long_context' | 'job_failures' | 'planted_instruction' | 'done_after_failure' | 'tool_change' };

export interface DiagnosisFinding {
  recommendationId: string;
  /** The recommendation's current finding id: send as finding_version. */
  findingId: string;
  findingVersion: number;
  detector: DiagnosisDetectorId;
  detectorVersion: number;
  status: string;
  measures: DiagnosisMeasures;
  estWastedTokens: number | null;
  estWastedCostMicros: number | null;
  evidenceCallIds: string[];
  coverage: string;
  limitations: string | null;
  suggestedAction: DiagnosisSuggestedAction;
}

export interface DiagnosisReport {
  schema: 'diagnosis.v1';
  agentId: string;
  window: { from: string; to: string; days: 7; calls: number; watches: number };
  findings: DiagnosisFinding[];
  clear: Array<{ detector: DiagnosisDetectorId; note: string | null }>;
  notMeasured: Array<{ detector: DiagnosisDetectorId; code: string; reason: string }>;
}

export interface FleetDiagnosis {
  checkedAt: string | null;
  source: 'background' | 'manual' | null;
  reports: DiagnosisReport[];
  waiting: Array<{ agentId: string; calls7d: number }>;
  skipped: Array<{ agentId: string; calls7d: number }>;
  truncated: boolean;
  readyAgents: number;
  busiest: { agentId: string; calls7d: number } | null;
  minCalls: number;
  reused?: boolean;
}

export interface FleetHourlyDataPoint {
  hour: string;
  calls: number;
  completeCount: number;
  errorCount: number;
  costMicros: number;
  latencyP50Ms: number | null;
  latencyCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Attempts with no catalogue price, or no usage, in this hour (absent on older engines). */
  unpricedAttempts?: number;
  /** An upper bound on what the unpriced calls with no usage could have cost (engine PR 168). */
  missingSpendBoundMicros?: number;
  /** Unpriced attempts that can't be bounded. */
  unboundedAttempts?: number;
  /** Attempts dropped before they were recorded: their spend isn't in costMicros (absent on older engines). */
  droppedAttempts?: number;
}

export interface FleetHourlyResult {
  fleetId: string;
  period: { start: string; end: string };
  hourly: FleetHourlyDataPoint[];
  error?: string;
}

/**
 * engine performance_cost_forecast, as the dashboard reads it: Hourly cost's
 * figure. The engine also sends the old fleet-budget fields, which nothing
 * here shows any more (per-agent budgets are on agent_budgets_get).
 */
export interface PerformanceCostForecastResult {
  fleetId: string;
  /** Spend per working hour: the average over hours with calls in burnLookbackHours. */
  burnRateUsdPerHour: number;
  /** True when recent calls had no price on file: burnRateUsdPerHour is $0 because it's unpriced, not free. */
  costUnavailable?: boolean;
  burnLookbackHours?: number;
  burnActiveHours?: number;
  error?: string;
}

/** engine savings totals (savings.ts). */
export interface SavingsTotals { tokens: number; usdMicros: number; unpricedTokens: number; basis: 'cache_aware_input' }

/** engine performance_index summary.cache. */
export interface CacheSummary {
  /** Uncached input, cache reads and cache writes, each counted once. */
  freshInputTokens: number;
  readTokens: number;
  writeTokens: number;
  /** The three below cover only calls WhiteRoom marked for caching. reads × (input rate − cache-read rate), per model. */
  readSavedMicros: number;
  /** writes × (cache-write rate − input rate), per model. */
  writePremiumMicros: number;
  unpricedReadTokens: number;
  /** What the agents' own caching saved, net, never counted as WhiteRoom's (absent on older engines). */
  agentSavedMicros?: number;
}

/** Why an agent has no tasks-left figure (engine PR 297), checked in this order. */
export type TasksLeftReason = 'no_task_type' | 'not_enough_tasks' | 'no_budget' | 'partial_coverage';

/** One agent's daily budget against its spend today, and its cost prediction (a planning figure, never a limit). */
export interface AgentBudgetForecast {
  agentId: string;
  /** Null for an agent without a budget (listed when all agents are asked for). */
  budgetUsd: number | null;
  /** Optional daily token budget beside the dollar one; absent on older engines. */
  budgetTokens?: number | null;
  spentTodayUsd: number;
  tokensToday?: number;
  /** Spend per working hour over the last 14 days; null without priced calls. Not shown; newer engines leave it out. */
  burnRateUsdPerHour?: number | null;
  /** Calls the rest of today's budget covers at the agent's own average cost per call. */
  callsLeft: number | null;
  callsLeftReason: 'available' | 'no_history' | 'partial_coverage' | 'no_budget';
  /** The rest is the cost prediction (engine PR 297); all absent on older engines. */
  taskType?: string | null;
  /** Average cost and tokens of one predicted unit (see AgentBudgetsResult.unit); null without priced calls. */
  costPerTaskUsd?: number | null;
  tokensPerTask?: number | null;
  /** Units left today: whichever of the dollar and token budgets runs out first. */
  tasksLeft?: number | null;
  limitedBy?: 'usd' | 'tokens' | null;
  tasksLeftReason?: TasksLeftReason | null;
}

export interface AgentBudgetsResult {
  fleetId: string;
  budgetPeriod: 'day';
  budgetTimeZone: string;
  /** What one predicted "task" is: "call" today. Absent on engines without the per-agent prediction. */
  unit?: string;
  /** How far back the per-unit averages look, in hours. */
  rateLookbackHours?: number;
  agents: AgentBudgetForecast[];
}

export interface PaginatedRecommendationsResult {
  contractVersion: string;
  dataRevision: string;
  fleetId: string;
  recommendations: RecommendationDetail[];
  cursor: string | null;
  pageSize: number;
  total: number;
  error?: string;
}

export interface RecommendationGetResult {
  contractVersion: string;
  recommendation: RecommendationDetail | null;
  finding: Record<string, unknown> | null;
  error?: string;
}

export interface BriefSection {
  heading: string;
  content: string;
}

export interface RecommendationBriefResult {
  contractVersion: string;
  recommendationId: string;
  title: string;
  lane: string;
  sections: BriefSection[];
  generatedAt: string;
  error?: string;
}

export interface RecommendationExportMarkdownResult {
  contractVersion: string;
  markdown: string;
  error?: string;
}

// -- Control Builder types --

export interface ExecutableRule {
  ruleType: "tool_denylist";
  params: { tools: string[] };
}

export interface ProposedRule {
  ruleType: string;
  params: Record<string, unknown>;
}

export type EvaluatorType = "assertion" | "detection" | "denylist" | "enforcement" | "audit";

export interface EvidenceRecord {
  status: "observed" | "failed";
  timestamp: string;
  diagnostic?: string;
  metric?: number;
  requestId: string;
  testedRevision: number;
  testedPolicyVersion: number;
}

export interface ControlResult {
  liveEvidence?: EvidenceRecord;
  demoEvidence?: EvidenceRecord;
  liveIncomplete?: { droppedStatus: "observed" | "failed" };
  demoIncomplete?: { droppedStatus: "observed" | "failed" };
}

export interface ControlDefinition {
  controlId: string;
  revision: number;
  name: string;
  description: string;
  source: "core" | "catalog" | "custom";
  evaluator: EvaluatorType;
  requiredByUser: boolean;
  required: boolean;
  rules: ExecutableRule[];
  proposedRules?: ProposedRule[];
  testMethod: string;
  capability: "supported" | "unsupported";
  activation: "active" | "inactive" | "review";
  result: ControlResult;
  liveEligibility?: EligibleResult;
  demoEligibility?: EligibleResult;
}

export interface EligibleResult {
  eligible: boolean;
  status?: "observed" | "failed";
  reason?: string;
}

export interface ReadinessResult {
  status: "pass" | "fail" | "partial" | "empty" | "blocked";
  reason?: string;
  blocking?: string[];
}

export interface CustomControlInput {
  name: string;
  description: string;
  rules: Array<ExecutableRule | ProposedRule>;
  requiredByUser?: boolean;
  testMethod: string;
}

// -- Fleet governance rules (Controls page) --

export type GovernanceRuleType = 'spend_cap' | 'loop_breaker' | 'model_allowlist' | 'tool_list' | 'call_rate' | 'keyword' | 'send_limit' | 'outside_then_send' | 'block_streak' | 'trim_results' | 'data_deletion' | 'model_route' | 'step_order' | 'arg_limit';
export type GovernanceMode = 'off' | 'watch' | 'enforce';
/** What Enforce does (engine P2.3): notify, block, pause or stop. */
export type GovernanceResponse = 'notify' | 'block' | 'pause' | 'stop';
export type GovernanceReason = 'budget_exceeded' | 'loop_detected' | 'model_not_allowed' | 'tool_not_allowed' | 'rate_exceeded' | 'keyword_found' | 'destination_not_allowed' | 'outside_then_send' | 'data_deletion' | 'step_missing' | 'value_over_limit' | 'value_unreadable';
export type GovernanceScope = 'all' | string[];

export interface SpendCapParams { dailyCap: number; scope: 'run' | 'day'; unit: 'tokens' | 'dollars' }
export interface LoopBreakerParams { threshold: number; scope: 'run' | 'day'; ignoreTools: string[] }
export interface ModelAllowlistParams { allowedModels: string[] }
/** Tools an agent may not run; judged on the model's reply before the agent gets it. */
export interface ToolListParams {
  blockedTools: string[];
  /** Pause + Enforce only: Resume can approve the held call (Hold for approval). The engine stores true or leaves it out. */
  resumeApproves?: true;
}
/** More than maxCalls model calls in any 60 seconds. */
export interface CallRateParams { maxCalls: number }
/** Keywords rule (engine E4): words to find in what a call sends ("incoming"), the model's reply, or both. */
export type KeywordWhere = 'incoming' | 'replies' | 'both';
export interface KeywordParams {
  keywords: string[]; where: KeywordWhere; wholeWord: boolean;
  /** Sent instead of the list to a caller without the dashboard's secret (keywords is then empty). */
  keywordCount?: number;
}
/**
 * Where tools can send data (DLP spec 5.2): calls to these tools may send only
 * to these domains. An entry covers itself and every subdomain.
 */
export interface SendLimitParams {
  tools: string[]; domains: string[];
  /** Sent instead of the list to a caller without the dashboard's secret (domains is then empty). */
  domainCount?: number;
}
/**
 * Outside content, then send data (DLP spec 5.3): an agent used a tool in
 * readTools (or the provider's web search or web fetch), then asks for a tool
 * in sendTools in the same run. Only alerts, once per run. No sendTools is
 * "Not set up".
 */
export interface OutsideThenSendParams { readTools: string[]; sendTools: string[] }
/**
 * Repeated blocks: this many calls in a row, in one run, that another rule in
 * Enforce blocked. It can pause or stop the agent, or alert; it never blocks.
 */
export interface BlockStreakParams { threshold: number }
/**
 * Old tool results: once a request is about minTokens or more, tool results
 * older than the newest keepRecent turns are replaced with a short note before
 * it goes to the model. It holds the notify response but never alerts or blocks.
 */
export interface TrimResultsParams { keepRecent: number; minTokens: number }
/**
 * Data deletion: a tool in commandTools (the tools that run commands or SQL) is
 * asked to run a command that deletes from a database or a cloud account. No
 * commandTools is "Not set up".
 */
export interface DataDeletionParams { commandTools: string[] }
/** A Model routing ladder entry: a model id, or a deployment name with the model it runs. */
export type LadderEntry = string | { id: string; is: string };
/**
 * Model routing: the models an agent may use, strongest first. In Watch the
 * engine records which calls could use a cheaper one. It holds the notify
 * response but never alerts or blocks.
 */
export interface ModelRouteParams {
  ladder: LadderEntry[];
  /**
   * Tools whose calls always use the model the agent asked for: a tool's name,
   * or the start of one ending in "*". An engine that takes the list always
   * sends it, empty when none is set. Absent: this engine doesn't take one.
   */
  carefulTools?: string[];
  /** The rule stopped changing calls on its own and acts as Watch, until it is set to Enforce again. Read only. */
  suspended?: true;
  /** Sent on a save only, never read back: route this agent again now. */
  tryAgain?: string;
}
/**
 * Require a step first (job roles spec 4.1): a tool in `tools` can't be used
 * until a result from one of `after` is in the conversation, once per
 * conversation. Either list empty is "Not set up". A tool can't be in both.
 */
export interface StepOrderParams { tools: string[]; after: string[] }
/**
 * Limit a tool's values (job roles spec 4.2): `field` (a dot path) of each call
 * to `tool` is at most `value` (max) or on the `value` list (one_of). No tool
 * and field is "Not set up".
 */
export interface ArgLimitParams {
  tool: string; field: string; check: 'max' | 'one_of'; value: number | string[];
  /** Sent instead of a one_of list to a caller without the dashboard's secret (value is then empty). */
  valueCount?: number;
}
export type GovernanceParams = SpendCapParams | LoopBreakerParams | ModelAllowlistParams | ToolListParams | CallRateParams | KeywordParams | SendLimitParams | OutsideThenSendParams | BlockStreakParams | TrimResultsParams | DataDeletionParams | ModelRouteParams | StepOrderParams | ArgLimitParams;

export interface GovernanceRule {
  id: string;
  fleetId: string;
  ruleType: GovernanceRuleType;
  params: GovernanceParams;
  mode: GovernanceMode;
  /** Absent from older engines, where Enforce always blocks. */
  response?: GovernanceResponse;
  /** With response block, also sends the fleet's alert (engine E2; absent from older engines). */
  alsoNotify?: boolean;
  appliesTo: GovernanceScope;
  version: number;
  changedBy: string;
  changedAt: string;
  /** Set when the rule came from a Diagnosis suggestion. */
  sourceRecommendationId?: string;
  /** Model routing only: the rule's cheaper models that an enforcing Model allowlist rule excludes for its agents. Absent when there are none. */
  offAllowlist?: string[];
  /** Model routing only: agents the rule isn't routing for now after a problem, and the latest each will be routed again. Absent when there are none. */
  held?: Array<{ agentId: string; since: string; until: string }>;
  /** The job role the rule follows: its agents are the role's agents, kept in step by the engine. Absent for every other rule. */
  roleId?: string;
  /** Set by the fleet's organization (org baseline rules): the org rule it follows. Only the org console changes it. */
  orgRuleId?: string;
}

/** A job role (job roles spec 3.2): agents doing the same work, covered by the same rules. */
export interface JobRole {
  id: string;
  name: string;
  /** One line of plain text; null when there is none. */
  note: string | null;
  /** Its agents, by id, and when each joined. */
  agents: Array<{ id: string; since: string }>;
}

/** What a rule was set to (engine 0058): enough to show old → new and to put it back. */
export interface GovernanceRuleSnapshot {
  mode: GovernanceMode;
  response?: GovernanceResponse;
  alsoNotify?: boolean;
  appliesTo: GovernanceScope;
  params: GovernanceParams;
  /** The job role the rule followed then (job roles engines only). */
  roleId?: string;
}

export interface GovernanceHistoryEntry {
  id: string;
  ruleId: string;
  ruleType: GovernanceRuleType;
  description: string;
  by: string;
  time: string;
  /** Null before an add and after a removal; absent on older entries and older engines. */
  before?: GovernanceRuleSnapshot | null;
  after?: GovernanceRuleSnapshot | null;
}

/** A rule of a type this build doesn't know (a newer engine's): shown as a plain row, never edited or counted. */
export interface UnknownGovernanceRule { id: string; mode: GovernanceMode; appliesTo: GovernanceScope }

/** For each cheaper model the fleet's agents can use: the model asked for, the cheaper one, and the agents. And the agents with none. */
export interface RoutePlan {
  pairs: Array<{ requested: string; target: string; agents: string[] }>;
  noCheaper: Array<{ agentId: string; model: string }>;
  paired: string[];
  idle: string[];
}
export interface GovernanceListResult {
  fleetId: string;
  /** Only the rule types this build knows; governanceList moves the rest to unknownRules. */
  rules: GovernanceRule[];
  unknownRules?: UnknownGovernanceRule[];
  history: GovernanceHistoryEntry[];
  agents: string[];
  /** When each agent was last active (null: never); absent from older engines. */
  lastActiveAt?: Record<string, string | null>;
  /** Pause and Stop responses are offered (Gov v1 fleets). */
  govV1?: boolean;
  /** Whether a Tool list rule's Pause can keep the held call for approval on this fleet. Absent from older engines: read as no. */
  heldReplies?: 'supported' | 'unsupported';
  /** The rule types this engine accepts (engine E1); absent from older engines, which take the first six. */
  ruleTypes?: string[];
  /** Whether a Model routing rule can be set to Enforce on this fleet. Absent from older engines: read as no. */
  routeEnforce?: boolean;
  /** Whether Require a step first and Limit a tool's values can be set to Enforce on this fleet (Watch first). Absent from older engines: read as no. */
  procedureEnforce?: boolean;
  /** What Model routing can do for the fleet's agents, where it is offered: the pairs it can use and the agents it can't place. Absent from older engines. */
  routePlan?: RoutePlan;
  /** Stored rules the engine isn't running because it is an older version than the one that added their type. */
  skippedRules?: Array<{ id: string; ruleType: string; mode: string }>;
  /** The fleet's job roles, for the owner only. Absent where job roles aren't on: no job role controls are shown. */
  roles?: JobRole[];
}

/**
 * One row of a Where tools can send data rule's "Seen, not on the list"
 * (engine send_seen_list, DLP spec 5.2). `domain` is after the storage
 * cleaner, cut to 80 characters; `(none)` and `(unreadable)` are reserved.
 */
export interface SendSeenRow {
  tool: string;
  domain: string;
  agentId: string | null;
  firstSeen: string;
  lastSeen?: string;
  sends?: number;
  alertedAt?: string | null;
  /** False for (none), (unreadable), and a domain the storage cleaner or the 80-character cut changed: it can't be added as it is. */
  canAdd?: boolean;
}

export interface SendSeenListResult {
  ruleId: string;
  rows: SendSeenRow[];
  /** The rule has 500 rows: no more are added. */
  full?: boolean;
  /** The fleet has 15,000 rows across its rules: no more are added. */
  fleetFull?: boolean;
}

/** Rule actions in words (engine rule_actions). */
export interface RuleActionCounts {
  blocked: number; paused: number; stopped: number; toldYou: number; wouldAct: number;
  /** Block tools rules with targets that couldn't read a call's target (gap-closing spec C1); engines before it leave it out. */
  couldntCheck?: number;
  /** Requests an Old tool results rule trimmed. Absent from older engines: read as 0. */
  trimmed?: number;
  /** Calls a Model routing rule found could use a cheaper model (Watch). Never in wouldAct: nothing was caught. Absent from older engines: read as 0. */
  wouldRoute?: number;
  /** Calls a Model routing rule sent to a cheaper model (Enforce). Never a block. Absent from older engines: read as 0. */
  routed?: number;
}
/** One side of Model routing's measured comparison: how many runs, their calls and what they cost. */
export interface RouteNetArm {
  periods: number; calls: number; costMicros: number;
  /** From newer engines: calls that failed (no answer, a server error, a reply cut short) and calls the provider turned away as over quota. */
  armFailedCalls?: number; armThrottledCalls?: number;
  /** From newer engines: runs whose job was reported as having worked, and as not. */
  succeededRuns?: number; failedRuns?: number;
  /** From newer engines: over the runs reported as having worked, how many, the calls they made, and for those with times on record how many and how long they took. */
  completed?: { runs: number; calls: number; timedRuns: number; seconds: number };
}
/** One pair of models compared on sampled calls: how their actions matched, and what the comparison cost. */
export interface RouteAgreement { fromModel: string; toModel: string; sameCalls: number; sameTools: number; differentTools: number; oneText: number; bothText: number; costMicros: number }
export interface RouteNet {
  routed: RouteNetArm; control: RouteNetArm; unpricedPeriods: number; savedMicros: number | null;
  /** From newer engines: how many parts of the fleet are in the figure, how many still need more runs, and how many have calls with missing usage that could tip the figure either way. */
  groups?: { measured: number; waiting: number; inconclusive?: number; ineligible?: number };
  /** From newer engines: the figure if every call with missing usage cost the most it could, against routing and for it. Null with savedMicros. */
  savedRange?: { lowMicros: number; highMicros: number } | null;
}
export interface RuleActionsResult { fleetId: string; totals: RuleActionCounts; byAgent: Record<string, RuleActionCounts>; /** Per rule type, from the same rows as totals (newer engines). */ byRule?: Record<string, RuleActionCounts>; /** Per rule id (gr_…), from the same rows (engine E1a). */ byRuleId?: Record<string, RuleActionCounts> }
export interface RunRuleAction {
  /** `trim` is an Old tool results rule's own: it isn't a response a rule can be set to. */
  at: string; ruleId: string; ruleType: GovernanceRuleType; response: GovernanceResponse | 'trim' | 'route'; mode: GovernanceMode; occurrences: number;
  /** Timeline ids of the calls it was for, in timeline order (engine PR 298; empty on older rows, absent on older engines). */
  eventIds?: string[];
  ruleName?: string | null;
  outcome?: CallRuleAction['outcome'];
  /** The decision's reason code (model_not_allowed, …). Absent on older engines. */
  reason?: string | null;
}

/** A rule that acted, or would have, on one call (engine PR 298). */
export interface CallRuleAction { ruleId: string; ruleType: string; ruleName?: string | null; mode: string; response: string; outcome: 'blocked' | 'paused' | 'stopped' | 'notified' | 'would_block' | 'would_route' | 'routed' | 'trimmed' | 'couldnt_check'; reason?: string | null }

// -- Runs (engine list_runs / get_run_events; a run is one agent's shift) --

export interface RunSummary {
  runId: string;
  agentId: string;
  shift: number;
  startedAt: string;
  endedAt: string;
  lengthSeconds: number;
  calls: number;
  failedCalls: number;
  blockedCalls: number;
  spendMicros: number;
  unpricedAttempts: number;
  coverage: { calls: number; checked: number };
  /** What stood out (engine P2.1). Absent from older engines. */
  flags?: RunFlag[];
  /** Times a Watch rule would have acted in this run (engine E1a). Absent from older engines. */
  wouldActCalls?: number;
  /** Whether the job worked, as the customer's system reported (Agent Health item 3); absent when nothing was reported. */
  outcome?: 'success' | 'failure';
}

/**
 * A run flag: flags only, nothing was blocked. On Run detail, eventIds are the
 * timeline ids of the calls behind it, in timeline order (absent from the runs
 * list and older engines; the first is where See in timeline goes).
 */
export type RunFlag = { eventIds?: string[] } & (
  | { signal: 'repeating_call'; tool: string; calls: number }
  | { signal: 'error_streak'; calls: number }
  /** The run's last call failed or was blocked and the agent made no call for 30 minutes after (Agent Health item 7). */
  | { signal: 'ended_badly'; how: 'failed' | 'blocked' }
  /** After a rule blocked a call, the agent used a tool it hadn't used before (Agent Health item 5). */
  | { signal: 'workaround'; tool: string }
  /** A result from this tool looked like it was giving the agent instructions (Agent Health item 2). */
  | { signal: 'planted_instruction'; tool: string }
  /** The agent reported success right after a step with this tool failed (Agent Health item 4). */
  | { signal: 'done_after_failure'; tool: string }
);

export interface RunDaysResult {
  fleetId: string;
  /** Oldest first; days with no runs are left out. `flagged` and `ruleActivity` from engine PR 298. */
  days: RunDayCount[];
  /** True when the range held too many calls to count flagged runs (engine PR 298). */
  flaggedUnavailable?: boolean;
}

export interface RunDayCount { day: string; runs: number; flagged?: number; ruleActivity?: number }
export interface RunHourCount { hour: number; runs: number; ruleActivity?: number }

export interface ListRunsResult {
  fleetId: string;
  runs: RunSummary[];
  total: number;
  cursor: string | null;
}

export interface RunEvent {
  id: string;
  kind: 'call' | 'event';
  at: string;
  type: string;
  /** Calls: the model that answered. */
  model?: string | null;
  /** A call Model routing sent to a cheaper model: the model the agent asked for. Absent on every other call and on older engines. */
  askedModel?: string;
  /** A call a cheaper model refused and the agent's own model answered: the model that refused. Absent otherwise. */
  refusedModel?: string;
  /** Older engines: the tools the request offered, which is not use. Current engines: requested tools. */
  tools?: string[];
  /** Tools the model's reply asked for; null when the reply wasn't read (streamed). Absent on older engines. */
  requestedTools?: string[] | null;
  /** Tools the request offered the model. Not shown as use; kept for exports and investigations. */
  availableTools?: string[];
  durationMs?: number | null;
  /** Calls: the rules that acted, or would have, on this call (engine PR 298). */
  ruleActions?: CallRuleAction[];
  /** Calls: tools whose results this call's request sent back as errors (the step before failed). Null when not read; absent on older engines. */
  toolErrors?: string[] | null;
  detail?: Record<string, unknown>;
}

/** A run's header on Run detail. The totals and models come from engine PR 298; older engines send only the first six fields. */
export interface RunHeader {
  runId: string; agentId: string; shift: number; startedAt: string; endedAt: string;
  flags?: RunFlag[];
  /** Whether the job worked, as the customer's system reported; absent when nothing was reported. */
  outcome?: 'success' | 'failure';
  ruleActions?: RunRuleAction[];
  calls?: number;
  spendMicros?: number;
  unpricedAttempts?: number;
  failedCalls?: number;
  blockedCalls?: number;
  /** Calls a Watch rule would have blocked (distinct linked calls, a lower bound); null when it can't be told. */
  wouldBlockCalls?: number | null;
  /** list_runs' figure for the run (times a Watch rule would have acted): the fallback for older runs. */
  wouldActCalls?: number;
  /** The run's rule actions couldn't be read: Rule activity is unknown, not empty. */
  ruleActionsUnavailable?: boolean;
  /** Distinct models, in order of first use. */
  models?: string[];
  /** Calls in this run WhiteRoom couldn't record, so its totals may be low. Absent on older engines. */
  notRecordedCalls?: number;
}

export interface RunEventsResult {
  fleetId: string;
  run: RunHeader;
  events: RunEvent[];
  page: number;
  pages: number;
  total: number;
  eventFound: boolean | null;
}

/** engine audit_summary (Phase 1 spec H1). */
export interface AuditSummaryResult {
  fleetId: string;
  savingsBuckets: Array<{ day: string; agent: string; used: number; tasks: number; handovers: number; handoverSaved: number; offloadSaved: number; redoTokens?: number }>;
  /** The buckets' modelled savings, each agent's at its cache-aware input price (absent on older engines). */
  savings?: SavingsTotals;
  /** Each agent's smaller-context savings at its own price, lower-cased ids (engine E1b; absent on older engines). */
  savingsByAgent?: Record<string, { tokens: number; usdMicros: number | null }>;
  /** The same savings per local day, oldest first, adding up to `savings` (absent on older engines). */
  savingsByDay?: Array<{ day: string; tokens: number; usdMicros: number; unpricedTokens: number }>;
  /** The prompt caching WhiteRoom added, per local day, net of write premiums; with savingsByDay, each day's "Saved by WhiteRoom" (absent on older engines). */
  cacheByDay?: Array<{ day: string; usdMicros: number; unpricedReadTokens: number }>;
  /**
   * Model routing's price difference per local day: what its calls cost at the model asked for (baseline)
   * and at the cheaper one (cost), on the same usage. `applied` false is Watch: the calls could use a
   * cheaper model and nothing was changed. `applied` true is Enforce: they went to one. Neither is a
   * saving, and neither is in any of the figures above. Left out when its read failed; absent on older engines.
   */
  routeByDay?: Array<{
    day: string; applied: boolean; calls: number; unpricedCalls: number; baselineMicros: number; costMicros: number;
    /** Calls sent to the cheaper model that it didn't answer, and ones it refused, which then went as the agent wrote them. Not in `calls`. Absent on older engines. */
    failedCalls?: number; refusedCalls?: number;
  }>;
  /**
   * What Model routing saved, measured: the runs it routed against the runs it left on the model asked for.
   * `savedMicros` is signed (a loss is negative) and null until there are enough runs of each kind. In none
   * of the figures above. Left out when its read failed; absent on older engines.
   */
  routeNet?: RouteNet;
  /** From newer engines, when a rule compares models: how often two models chose the same action on sampled calls, by pair. */
  routeAgreement?: RouteAgreement[];
  governance: { blocks: number; wouldBlocks: number; byAgent: Record<string, { blocks: number; wouldBlocks: number }>; byRule: Record<string, { blocks: number; wouldBlocks: number }> };
}

/** engine rule_would_act. */
export interface RuleWouldActResult {
  fleetId: string; ruleId: string; byAgent: Record<string, number>; unversioned: boolean;
  /** When the counted version was saved; null when it's no longer current; absent from older engines (E3). */
  since?: string | null;
}

/** engine rule_would_act with `rules` (engine PR 345): results[i] answers rules[i]. */
export interface RuleWouldActBatchResult {
  fleetId: string;
  results: Array<Omit<RuleWouldActResult, 'fleetId'> & { ruleVersion: number }>;
}

/** Settings › Audit trail (engine audit_integrity, Phase 1 spec H2). */
export interface AuditIntegrity {
  fleetId: string;
  mode: 'legacy' | 'sequenced';
  headSeq: number;
  verifiedThroughSeq: number;
  verifiedAt: string | null;
  prunedBeforeTracking: boolean;
  legacyEvents: number;
  gaps: { count: number; recent: Array<{ type: string; from: string | null; to: string | null }> };
  anchoring: { enabled: boolean };
}

/**
 * One page of the full signed export (engine export_audit_full). Events are
 * passed through to the file as they come; the last page has the signed
 * manifest (head seq and hash, count) and nextFromSeq null.
 */
export interface AuditExportPage {
  fleetId: string;
  firstSeq: number;
  toSeq: number;
  fromSeq: number;
  events: Array<Record<string, unknown> & { seq: number }>;
  nextFromSeq: number | null;
  manifest?: Record<string, unknown> & { firstSeq: number; headSeq: number; count: number; signature: string };
}

/**
 * One page of the signed call log (engine export_calls). Calls are passed
 * through to the file as they come. Every page but the last has a signed
 * `state` to send back for the next; the last has the signed manifest.
 */
export interface CallExportPage {
  fleetId: string;
  calls: Array<Record<string, unknown>>;
  /** Calls returned so far, this page included. */
  count: number;
  state: Record<string, unknown> | null;
  manifest?: Record<string, unknown> & { count: number; digest: string; signature: string };
}

/** What a signed call log covers: one run, or a range of the viewer's days (optionally one agent). */
export type CallExportScope = { runId: string } | { fromDay: string; toDay: string; agentId?: string };

export interface VerifyAuditResult {
  valid: boolean | null;
  complete?: boolean;
  eventsVerified: number;
  firstBroken?: string | null;
  message: string;
  cached?: boolean;
}

// -- Industry checks (engine packs_get, pack_set, tool_tags_get, tool_tags_set, pack_status) --

/** A pack the engine ships: one industry's checks. "Pack" is never shown on screen. */
export interface PackSummary {
  id: string; version: number; name: string;
  /** The register areas the pack lists; null when it lists none (insurance) or an older engine sends none: Exhibit A's 13. */
  registerAreas?: string[] | null;
}
/** A pack's own words for its lines: `short` on the bar ("Registered as"), `dialog` as the editor's title. Null: "Lines written". */
export interface PackLinesTitle { short: string; dialog: string }
/**
 * The pack's counsel review: a UTC day, or null when its rule mapping is a draft (the Draft label shows).
 * Undefined: an older engine sent none, and nothing is said either way.
 */
export type CounselReviewedOn = string | null | undefined;
/** How a sign-off's own saved rows stood when it was signed: never today's rows. */
export interface SignoffCoverage { total: number; passed: number; incomplete: number; notChecked: number }
/** A pack a fleet turned on, and the pack's version then. */
export interface PackOn { packId: string; packVersion: number; turnedOnAt: string; turnedOnBy: string }
export interface PacksGetResult {
  fleetId: string; available: PackSummary[]; on: PackOn[]; tags: string[];
  /** The evidence frameworks offered to the fleet (SOC 2), beside the industry packs. Unset or empty: none. */
  frameworks?: Array<{ id: string; name: string }>;
}

/** One tag's whole tool list. `version` counts its changes; 0 before the first save. */
export interface ToolTagList { tag: string; tools: string[]; version: number; updatedBy: string; updatedAt: string }
export interface ToolTagsGetResult { fleetId: string; tags: ToolTagList[] }
/** A save: `saved`, or `stale` (409) with the list someone else saved, which nothing overwrote. */
export type ToolTagsSetResult =
  | { kind: 'saved'; tag: string; tools: string[]; version: number }
  | { kind: 'stale'; tools: string[]; version: number; error: string };

export type PackEvidence = 'configuration' | 'practice' | 'record' | 'owner_statement';
export type PackCheckStatus = 'passed' | 'not_passed' | 'not_set_up' | 'incomplete' | 'not_checked' | 'you_confirm';
/** The rule a row relates to. `source` is a key into the pack's sources. */
export interface PackRef { source: string; cite: string; note?: string }
export interface PackSource {
  name: string; where?: string; /** The pack lines it covers. Unset: every line. */ lines?: string[];
  /** Where it applies: "US" or place codes. Kept by readPackStatus only when the reply says where agents operate (`whereAsOf`). */
  in?: string[];
  /** A UTC day (YYYY-MM-DD): not in force before it. Kept on the same condition as `in`. */
  from?: string;
}
/**
 * Where one agent operates, as the owner set it, and the engine's answer for the pack's sources (regulations by agent
 * spec 4.1). `codes` null: not set. A source in neither list applies.
 */
export interface AgentWhere { codes: string[] | null; notHere: string[]; notYet: Array<{ source: string; from: string }> }
/** pack_status `whereSummary`: how many agents have a place set, and how many each source applies to today. */
export interface WhereSummary { set: number; notSet: number; bySource: Record<string, number> }
/** agent_jurisdictions_get, for one agent: `codes` null and `version` 0 when nothing is set. */
export interface AgentPlaces { agentId: string; codes: string[] | null; version: number }
/** agent_jurisdictions_set: `saved`, or `stale` (409) with what someone else saved, which nothing overwrote. */
export type AgentPlacesSetResult =
  | { kind: 'saved'; codes: string[] | null; version: number }
  | { kind: 'stale'; stored: { codes: string[] | null; version: number } | null };
/** A line of business the fleet can say it writes (lines written spec §3). */
export interface PackLine { id: string; label: string }
/**
 * One of the pack's agent types (pack_status `pack.agentTypes`): the rules for
 * that line of work, the register areas that map to it, and the rows
 * recommended for it. `areas` are register area ids; `recommendedChecks` are row ids.
 */
export interface PackAgentType { id: string; label: string; decision: string; refs: PackRef[]; areas: string[]; recommendedChecks: string[] }

/** One row of a pack_status reply, as the engine judged it. */
export interface PackCheckResult {
  id: string;
  check: string;
  evidence: PackEvidence;
  scope: 'fleet' | 'agent';
  evaluatedBy: 'engine' | 'dashboard' | 'owner';
  status: PackCheckStatus;
  label: string;
  fix: string | null;
  question: string | null;
  refs: PackRef[];
  reason: string | null;
  rules: Array<{ id: string; version: number }>;
  agents: { total: number; notPassed: string[]; more: number } | null;
  coverage: 'no_gaps_found' | 'incomplete' | null;
  limits: string[];
}

export type PackAgentState = 'registered' | 'live' | 'seen_only' | 'retired' | 'retired_calling';

export interface PackAgentItem {
  agentId: string;
  name: string | null;
  state: PackAgentState;
  /** False when coverage is incomplete: a gap in recording never reads as "not live". */
  stateCertain: boolean;
  rows: { available: number; passed: number; notPassed: number; notSetUp: number; incomplete: number; later: number };
  notPassed: string[];
  notSetUp: string[];
  coverage: 'no_gaps_found' | 'incomplete';
  /**
   * The sign-off that counts for this agent under the pack (engine sign-off summary, asked for with
   * `include_signoff`). Null: an engine before the summary, or it wasn't asked for. Never read as "no sign-off".
   */
  signoff: AgentSignoff | null;
  /** Change detection for the agent's signed-off reviews under this pack, combined; null when it's off, the engine is older, or none is signed off. */
  changed: ChangeWatch | null;
  /** Where it operates. Absent or null: an older engine, the feature is off, or a value this build can't read. Nothing shows then. */
  where?: AgentWhere | null;
}

/** Why an agent's sign-off has no answer. `unreadable`: the dashboard couldn't read what the engine sent for this agent. */
export type SignoffUnknownReason = 'timed_out' | 'too_many' | 'error' | 'unreadable';

/** A signed review, as the engine's sign-off summary sends it for one agent. */
export interface AgentSignoffSigned {
  kind: 'signed';
  reviewId: string;
  signoffId: string;
  /** The agent the sign-off was for: another than this one when the review was linked after signing. */
  signedAgentId: string | null;
  packId: string;
  packVersion: number;
  /** As signed. */
  outcome: ReviewOutcome;
  /** The review's state now: the outcome, or Review required. */
  state: ReviewOutcome | 'review_required';
  /** Why it reads Review required, as the engine names it. A reason this build doesn't know is kept. */
  reviewRequired: Array<ReviewRequiredReason | string>;
  signedAt: string;
  signer: string;
  role: 'owner' | 'reviewer';
  /** `endsOn`: a UTC day (YYYY-MM-DD), the last day the exception holds. */
  exceptions: Array<{ rowId: string; endsOn: string }>;
  evidence: {
    /** Exactly the pack's practice rows. */
    practice: Array<{ rowId: string; status: PackCheckStatus }>;
    statements: { confirmed: number; total: number };
  };
  baselineSource: 'production' | 'practice';
  /** Change detection for this review only; null when it's off for the fleet or the sign-off was for another agent. */
  changed: ChangeWatch | null;
}

/** One agent's answer in the sign-off summary. */
export type AgentSignoff =
  | { kind: 'none' }
  | { kind: 'unsigned'; reviewId: string }
  | AgentSignoffSigned
  | { kind: 'unknown'; reason: SignoffUnknownReason };

/**
 * What readPackStatus could confirm of a pack_status reply's own flags. A flag
 * that is missing or the wrong type is never read as its good value.
 */
export interface PackStatusFlags {
  /** The reply carries the sign-off summary (`stages.signoff` true). False: an engine before it, or it wasn't asked for. */
  signoff: boolean;
  /** `scope.recordingOn`; null when the reply doesn't say. */
  recordingOn: boolean | null;
  /** Some agents may be missing from the list: `scope.gapsFound`, `scanLimitHit` or `scanTimedOut` is true, or one of them couldn't be read. */
  agentsMayBeMissing: boolean;
  /** `scope.window.days`: how far back a call counts as recent; null when the reply doesn't say. */
  lookbackDays: number | null;
}

/** What change detection found since a sign-off (engine Phase 3), as the engine names it. */
export type ChangeReason = 'model_changed' | 'tools_changed' | 'tool_key_changed';
/** Why an agent's calls since a time aren't checked yet. */
export type ChangeGapReason = 'recording_off' | 'timed_out' | 'too_many_calls';

/** Change detection's view of a signed-off review, or (pack_status) of an agent's reviews. */
export interface ChangeWatch {
  /** When a change was first seen since the sign-off; null when none has been. */
  changedAt: string | null;
  /** Reasons this build doesn't know are kept: they read as a change in general words. */
  reasons: Array<{ reason: ChangeReason | string; firstSeenAt: string }>;
  /** When the agent's calls were last read; null when not yet. */
  lastCheckedAt: string | null;
  /** Calls since this time aren't checked yet, and why; null when there is no gap. */
  notCheckedSince: string | null;
  notCheckedReason: ChangeGapReason | string | null;
  /** A span since the sign-off whose calls weren't recorded, so weren't compared. */
  notRecorded: { from: string; to: string } | null;
  /** Whether tool sets are compared for this agent. */
  toolsCompared: boolean;
}

export interface PackQuestionResult {
  id: string;
  label: string;
  rowsAvailable: number;
  rowsLater: number;
  /** Null when no row under the question can be answered yet. */
  agents: { evaluated: number; allPassed: number; someNotPassed: number; incomplete: number } | null;
}

/** pack_status: every evaluated agent's rows under the pack's questions, in one reply. */
export interface PackStatusResult {
  fleetId: string;
  pack: {
    id: string; version: number; turnedOnAtVersion: number; name: string; reviewedOn: string; sources: Record<string, PackSource>;
    /** The pack's agent types. Absent from an older engine; readPackStatus sets [] for a missing or malformed list. */
    agentTypes?: PackAgentType[];
    /** The pack's lines, and the ones this fleet writes (null: not set). [] and null from an older engine (readPackStatus). */
    lines?: PackLine[];
    linesWritten?: string[] | null;
    /** Whether the pack offers the exam export. readPackStatus sets true when an older engine sends none or it isn't a boolean. */
    examExport?: boolean;
    /** The pack's words for its lines; null for "Lines written" (and from an older engine). */
    linesTitle?: PackLinesTitle | null;
    counselReviewedOn?: CounselReviewedOn;
  };
  asOf: string;
  stages: { configuration: boolean; practice: boolean; signoff: boolean; changes: boolean };
  scope: {
    expectedAgents: number; registered: number; seenOnly: number; retiredLeftOut: number; evaluated: number;
    window: { days: number; calls: number }; callsNotRecorded: number; unnamedCalls: number; recordingOn: boolean;
    retiredSeenCalling: string[]; scanLimitHit: boolean; scanTimedOut: boolean; gapsFound: boolean;
    contacts: 'supplied' | 'not_supplied' | 'too_many';
  };
  tagged: Array<{ tool: string; tag: string; seenOn: string[]; note?: string }>;
  summary: { passed: number; notPassed: number; notSetUp: number; incomplete: number; notChecked: number; youConfirm: number };
  questions: PackQuestionResult[];
  agents: { total: number; sort: string; items: PackAgentItem[] };
  checks: PackCheckResult[];
  /** When the sign-off summary was read; null when the reply has none. */
  signoffAsOf: string | null;
  /** True only when the engine answered for every agent and every answer could be read. */
  signoffComplete: boolean;
  /** Set by readPackStatus, not sent by the engine. */
  flags: PackStatusFlags;
  /** The UTC day the engine judged each source's date against. Null or absent: the reply says nothing about where agents operate. */
  whereAsOf?: string | null;
  /** Null or absent: none sent, or one this build can't read. */
  whereSummary?: WhereSummary | null;
}

// -- Reviews and sign-off (engine review_create, review_link, reviews_list, review_get, review_signoff; Rev 10) --

/** What a person picks at sign-off (D7). Review required is never picked: the engine sets it. */
export type ReviewOutcome = 'approved' | 'approved_with_exceptions' | 'not_approved';
export type ReviewState = 'not_signed_off' | ReviewOutcome | 'review_required';
/** Why a signed review reads Review required, as the engine names it. */
export type ReviewRequiredReason =
  | 'pack_version_changed' | 'settings_changed' | 'evidence_changed' | 'model_changed' | 'tools_changed'
  | 'tool_key_changed' | 'changes_unchecked' | 'agent_linked' | 'exception_expired';

/** One review: an industry test's run, bound to the owner, the fleet, the industry and its version, the agent type and the run's evidence. */
export interface Review {
  id: string;
  fleetId: string;
  createdBy: string;
  createdAt: string;
  packId: string;
  packVersion: number;
  agentType: string;
  practiceRunId: string;
  /** The agent the practice test ran as. */
  practiceAgentId: string;
  /** Started from the Sandbox, or on a production agent. */
  origin: 'sandbox' | 'production';
  /** The production agent it is linked to: null until the owner links one. */
  agentId: string | null;
  linkedBy: string | null;
  linkedAt: string | null;
  evidence: { digest: string; takenAt: string; rules: number; tags: number };
  run: {
    endedAt: string; validUntil: string; verdict: string | null; testVersion: number | null;
    adapterKind: string | null; adapter: string | null;
    /** For a custom adapter: what it does not prove. */
    note?: string;
  };
}

/** How a review stands now, worked out by the engine on every read. */
export interface ReviewStanding {
  state: ReviewState;
  reviewRequired: ReviewRequiredReason[];
  changesChecked: 'not_linked' | 'yes' | 'incomplete' | null;
  callsChecked: number;
}

export interface ReviewListItem extends Review, ReviewStanding {
  latest: { id: string; outcome: ReviewOutcome; signer: string; role: 'owner' | 'reviewer'; signedAt: string } | null;
}

export interface ReviewsListResult { fleetId: string; reviews: ReviewListItem[]; limit: number }

/** One row of a review: a practice-test row, a setting row or the owner's statement. */
export interface ReviewRowResult {
  id: string;
  check: string;
  evidence: 'practice' | 'configuration' | 'owner_statement';
  label: string;
  question: string | null;
  status: PackCheckStatus;
  reason: string | null;
  fix: string | null;
  from?: Array<{ id: string; status: string }>;
  rules?: Array<{ id: string; version: number }>;
  limits?: string[];
}

/** An exception at sign-off: a row that didn't pass, why that's accepted, who owns it and when it ends. */
export interface ReviewException { rowId: string; reason: string; owner: string; endsOn: string }

export interface ReviewSignoff {
  id: string;
  outcome: ReviewOutcome;
  /** "user:<id>", the signed-in person the dashboard named. */
  signer: string;
  role: 'owner' | 'reviewer';
  signedAt: string;
  packVersion: number;
  evidenceDigest: string;
  agentId: string | null;
  ownerStatement: boolean | null;
  exceptions: ReviewException[];
  auditEventId: string;
  baseline: { source: 'production' | 'practice'; models: string[]; toolSets: number | null; calls: number };
  /** Counted from the rows saved with this sign-off; null when the reply has none this build can read. Set by readReviewDetail. */
  coverage?: SignoffCoverage | null;
}

export interface ReviewDetail extends ReviewStanding {
  review: Review;
  /** Change detection's view; null when it's off, the engine is older, or the review isn't signed off for a linked agent. */
  changed?: ChangeWatch | null;
  rows: {
    practice: ReviewRowResult[];
    /** Null: the linked agent is no longer one the fleet expects. */
    settings: ReviewRowResult[] | null;
    statements: ReviewRowResult[];
  };
  /** Newest first. */
  signoffs: ReviewSignoff[];
  counselReviewedOn?: CounselReviewedOn;
}

/** What review_signoff sends. `owner_statement` is the owner's only. */
export interface ReviewSignoffInput {
  outcome: ReviewOutcome;
  exceptions: Array<{ row_id: string; reason: string; owner: string; ends_on: string }>;
  owner_statement?: boolean;
}

/** A rule that stops a tool for one agent (agent_footprint). None: no rule does. A tag is not a guard. */
export type FootprintGuard = 'blocked' | 'send_limited';
/** The owner's tags on a tool. needs_person is a label: nothing at runtime pauses the call or asks a person. */
export type FootprintTag = 'needs_person';

/**
 * agent_footprint (industry checks Rev 10, the footprint): one agent's
 * models, tools and the places its tools sent to, as WhiteRoom saw them in
 * its latest production calls. An inventory: nothing passes or fails.
 */
/**
 * The web addresses WhiteRoom saw a tool asked to use, most recent first.
 * `cut`: a cap was reached, so there may be more. `notRead`: calls whose
 * arguments weren't read. The owner's, and a hint only: never the owner's label.
 */
export interface FootprintSeen { places: Array<{ place: string; lastSeen: string }>; cut: boolean; notRead: number }

/** The kinds of data WhiteRoom looks for in a named agent's tool arguments and results. */
export type FootprintDataKind = 'key' | 'email' | 'card' | 'vin';
/** `sent`: in what the tool was sent (its arguments). `back`: in what it returned. */
export type FootprintDataWay = 'sent' | 'back';
/**
 * The kinds of data WhiteRoom saw going to a tool and coming back from it,
 * most recent first. Only the kind, never a value. `cut`: a cap was reached,
 * so there may be more. `notRead`: calls or results too large to read. The
 * owner's, and a hint only: never the owner's label.
 */
export interface FootprintData {
  kinds: Array<{ kind: FootprintDataKind; way: FootprintDataWay; lastSeen: string }>;
  cut: boolean;
  notRead: { sent: number; back: number };
}

export interface AgentFootprint {
  fleetId: string;
  agentId: string;
  asOf: string;
  /** The read's bounds: the window, the latest calls read, and the tools the engine reads from one call's request. */
  window: { days: number; calls: number; toolsPerCall: number };
  calls: { read: number; limitHit: boolean; first: string | null; last: string | null };
  /** Replies whose tools weren't read (a cut stream, an older stream, hashing off), and whether call recording is off. */
  incomplete: { unknownToolCalls: number; recordingOff: boolean };
  mayBeIncomplete: boolean;
  rulesOn: boolean;
  models: Array<{ provider: string; requested: string | null; answered: string | null; calls: number; firstSeen: string; lastSeen: string }>;
  modelsCut: boolean;
  tools: Array<{ name: string; offered: number; requested: number; providerRun: boolean; firstSeen: string; lastSeen: string; guards: FootprintGuard[]; tags: FootprintTag[];
    /** Absent: not available (off for the fleet, an older engine, or a reviewer's read). Absent is never read as "nothing seen". */
    seen?: FootprintSeen;
    /** The kinds of data seen. Absent: not available (off for the fleet, an older engine, or a reviewer's read), never "nothing seen". */
    data?: FootprintData }>;
  toolsCut: boolean;
  /** Only tools on a "Where tools can send data" rule, only places off its list; a place two agents sent to shows only for the first. */
  destinations: Array<{ domain: string; tool: string; firstSeen: string; lastSeen: string }>;
  destinationsCut: boolean;
  /**
   * How many places off a list are kept under another agent (so not in
   * `destinations`), for a tool this agent asked for. A count only. The
   * owner's: absent for a reviewer, and from an engine without it. Absent is
   * never read as 0.
   */
  destinationsElsewhere?: number;
}

/** agent_footprints: each agent asked, in that order: its footprint, or `error` where it couldn't be read. */
export interface AgentFootprintsResult {
  fleetId: string;
  footprints: Array<AgentFootprint | { agentId: string; error: string }>;
}

/** The compliance event types the Audit trail lists (Rev 8, section 6). Any other type in a reply is dropped. */
export type ComplianceEventType = 'agent_signed_off' | 'review_change_found' | 'agent_register_changed' | 'agent_jurisdictions_changed';

/**
 * Where the next page of compliance events starts: the engine's nextCursor,
 * sent back as it came. `time` is a microsecond UTC string: never parsed and
 * rebuilt, which would drop the microseconds and repeat or skip rows.
 */
export interface ComplianceCursor { time: string; seq: number }

/** One stored compliance event: its type, time and seq, and only the detail fields the engine sends for its type. */
export interface ComplianceEvent {
  type: ComplianceEventType;
  time: string;
  seq: number;
  agentId?: string;
  reviewId?: string;
  outcome?: string;
  packId?: string;
  packVersion?: number;
  /** The dashboard user who acted (a sign-off's signer, the register's saver), maybe as "user:<id>". */
  by?: string;
  role?: string;
  signoffId?: string;
  reasons?: string[];
  registerHash?: string;
  /** The places added and removed by a change to where the agent operates. */
  added?: string[];
  removed?: string[];
}

/** One page of the compliance_events read, newest first. `reachedStart`: nothing before this page. `hasLegacyEvents`: some events were moved to the legacy table and aren't listed. */
export interface ComplianceEventsPage {
  fleetId: string;
  events: ComplianceEvent[];
  nextCursor: ComplianceCursor | null;
  reachedStart: boolean;
  hasLegacyEvents: boolean;
}

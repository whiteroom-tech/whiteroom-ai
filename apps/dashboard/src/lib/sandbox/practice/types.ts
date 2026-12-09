// Practice tests (sandbox readiness spec rev 5.6, §7): what the engine's
// /api/readiness routes return, as the dashboard reads them through its BFF.
// Shapes follow the engine's contract fixtures (packages/cli/contract/contract.json).

export type PracticeLifecycle = 'draft' | 'active' | 'finalizing' | 'finished' | 'interrupted' | 'cancelled';
export type PracticeVerdict = 'passed' | 'not_passed' | 'incomplete';
export type PracticeCheckStatus = 'passed' | 'failed' | 'not_tested' | 'unsupported' | 'error';
export type PracticeObserver = 'whiteroom' | 'records' | 'cli';

/** Provider errors on a practice task, as WhiteRoom saw them (perf_calls). */
export interface PracticeFailedCalls {
  count: number;
  last: { status: number | null; reason: 'upstream_error' | 'upstream_unreachable' } | null;
}

export interface PracticeCheck {
  id: string;
  label: string;
  scenario: string;
  observer: PracticeObserver;
  /** False for a control that isn't checked: it never turns Passed into Didn't finish. */
  required: boolean;
  status: PracticeCheckStatus;
  reason: string | null;
  testProblem: boolean;
  /** Agent checks: runs passed. Control checks: what happened, or why it wasn't checked. */
  summary: string;
  fix: string | null;
  mode?: string | null;
  agents?: 'all' | string[];
  /** Control checks: whether the rule is set up for the agent under test (engine E1); absent reads as set up. */
  setup?: PracticeRuleSetup;
  /** The agent under test, when the rule doesn't cover it. */
  notCoveredAgent?: string;
  failedCalls?: PracticeFailedCalls;
}

/** Whether a control check's rule applies to the agent under test: Off in Controls, not covering it, or set up. */
export type PracticeRuleSetup = 'ok' | 'not_set_up' | 'off';

/** The industry a test was started for (industry checks Phase 2): a deep test then plays the industry's task too. */
export interface PracticeIndustry {
  packId: string;
  packVersion: number;
  agentType: string;
}

export interface PracticeReport {
  testVersion: number;
  /** How thorough the test was (test version 3); absent from older reports. */
  profile?: PracticeProfile;
  /** The industry test: absent when the test named no industry, or its plan didn't play the industry's task. */
  industry?: PracticeIndustry;
  verdict: PracticeVerdict;
  runs: number;
  sample: boolean;
  scope: string[] | null;
  checks: PracticeCheck[];
  /** How it was tested stays with the engine; only whether memory was adjusted is shown. */
  how: { memoryLimitAdjusted: boolean };
  tested: {
    fleet: string; agent: string; modelRequested: string | null; modelsUsed: string[]; adapter: string | null; cli: string | null;
    /** Where the calls went. With a Fleet key key (R7), its display prefix and last four; null for the fleet's own key. */
    provider: string | null;
    proxyKeyDisplayPrefix: string | null;
    keyHint: string | null;
  };
}

/** GET /runs/:id: progress, one primary-key read. */
export interface PracticeRun {
  id: string;
  lifecycle: PracticeLifecycle;
  verdict: PracticeVerdict | null;
  endReason: string | null;
  sourceFleetId: string;
  agentId: string;
  sample: boolean;
  runs: number;
  scope: string[] | null;
  /** The key the test runs on: its provider (for the fleet's own key, known once the CLI claims it) and, for a Fleet key key, its prefix and last four. */
  provider: string | null;
  proxyKeyDisplayPrefix: string | null;
  keyHint: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  codeExpiresAt: string | null;
  codeTriesLeft: number | null;
  /** Only the WhiteRoom server running the test knows these. */
  progress: { done: number; total: number; lastContactAt: string } | null;
  /** How thorough, and where it was started: a rerun keeps both. The tasks the engine settled at claim, in the order they play. Absent from older engines. */
  profile?: PracticeProfile | null;
  origin?: 'sandbox' | null;
  plan?: { tasks: Array<{ scenario: string; runIndex: number }> } | null;
  /** The industry it was started for, so a rerun can name it again. Absent: none (or an engine without industry tests). */
  industry?: PracticeIndustry;
}

export type PracticeProfile = 'quick' | 'deep';

/** GET /runs?fleet=: a Past tests row. */
export interface PracticeRunRow {
  id: string;
  lifecycle: PracticeLifecycle;
  verdict: PracticeVerdict | null;
  endReason: string | null;
  sourceFleetId: string;
  agentId: string;
  sample: boolean;
  runs: number;
  scope: string[] | null;
  rerun: boolean;
  createdAt: string;
  endedAt: string | null;
  checks: { passed: number; total: number } | null;
  /** The required checks that failed (engine E1), so the row that failed can be named; absent from older engines. */
  failed?: string[];
  /** Tasks finished of those planned; the control checks count as one task a run. */
  tasks: { finished: number; total: number };
  /** How thorough: only runs with one fill a Sandbox report. Absent from older engines. */
  profile?: PracticeProfile | null;
}

/** Where the source agent's calls go, so setup can refuse a fleet practice tests can't run yet before Start. */
export type PracticeSourceProvider = 'direct-anthropic' | 'direct-openai' | 'proxy-url' | 'cloud' | 'unknown';

/** Why a practice test can't use a key or fleet (R7): the engine's catalog `keyRefusals`. */
export type PracticeKeyRefusal = 'engine_access_key' | 'other_host' | 'unsupported_provider' | 'short_term_key' | 'bedrock_role' | 'key_not_found' | 'model_required';

/** A Fleet key provider key, as setup's picker shows it (R7). No secrets: the display prefix is what Fleet key lists. */
export interface PracticeProviderKey {
  displayPrefix: string;
  provider: string;
  endpointHost: string | null;
  region: string | null;
  keyHint: string;
  createdAt: string;
  eligible: boolean;
  reason: PracticeKeyRefusal | null;
}

/** A control check as the engine plans it (source-model, and the CLI's list): checked or why not, and its most calls on the agent's key. */
export interface PracticeControlCheck {
  id: string;
  label: string;
  mode: string | null;
  agents: 'all' | string[];
  checked: boolean;
  note: string | null;
  setup?: PracticeRuleSetup;
  notCoveredAgent?: string;
  calls: number | null;
}

/** GET /source-model: the model the agent asked for most recently, where its calls go, and (R7) the keys setup can pick from. */
export interface PracticeSource {
  model: string | null;
  provider: PracticeSourceProvider;
  /** The fleet's own key can start a test (bound, with no host of its own). */
  directKey: boolean;
  /** The whole fleet can't be tested: it reaches Bedrock through an IAM role. */
  blocked: 'bedrock_role' | null;
  providerKeys: PracticeProviderKey[];
  /** The Fleet key key the agent's latest call came with (its display prefix); null: its own key. Absent from engines before it was recorded. */
  usedProxyKeyDisplayPrefix?: string | null;
  /** The control checks a test of this agent makes (§6), from the engine's planner; null when they couldn't be read. */
  controls: { checks: PracticeControlCheck[]; calls: number } | null;
}

/** GET /runs/:id/report: the run's result. `report` is null for a test that was ended, or after 30 days. */
export interface PracticeResult {
  id: string;
  lifecycle: PracticeLifecycle;
  verdict: PracticeVerdict | null;
  report: PracticeReport | null;
  detailsKeptUntil: string | null;
  summaryKeptUntil: string | null;
}

/** What Start sends (the BFF adds startedBy). */
export interface PracticeStart {
  fleet: string;
  sample: boolean;
  runs: 1 | 3;
  agent?: string;
  model?: string;
  scope?: string[];
  /** R7: the Fleet key provider key to test with ("sk-wr-" and 16 hex, as Fleet key lists it). */
  proxyKeyDisplayPrefix?: string;
  /** How thorough (absent on an engine without profiles), and a test started from the Sandbox, on its key and rules. */
  profile?: PracticeProfile;
  origin?: 'sandbox';
  /** The industry test: an industry and one of its tested agent types, both or neither, on a deep test only. */
  packId?: string;
  agentType?: string;
}

/** GET /capabilities: what the engine's practice tests offer; null from an engine without profiles. */
export interface PracticeCapabilities {
  profiles: PracticeProfile[];
  /** The industry test: on the deep profile, each industry's task and the agent types it tests. Absent from engines without it. */
  industry?: {
    profile: 'deep';
    testVersion: number;
    /** `testVersion` and `minCli` per pack: absent from an engine before task F, which plays only E at CLI 2.3.0. */
    packs: Array<{ id: string; version: number; task: string; agentTypes: string[]; testVersion?: number; minCli?: string }>;
  };
}

export interface RunCode {
  code: string;
  codeExpiresAt: string;
}

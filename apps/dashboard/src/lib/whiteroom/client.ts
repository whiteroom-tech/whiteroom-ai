// Single entry point for the dashboard's calls to the WhiteRoom proxy.
// Replaces the raw fetch() calls that were duplicated across the dashboard,
// fleet, and onboarding pages, and centralizes the auth-header rule:
//   - keys starting with "sk-"  -> x-api-key
//   - anything else (fleet tokens) -> Authorization: Bearer
//   - no key -> unauthenticated (e.g. token_login)

import { complianceWords } from '@/lib/packs';
import { parseKeyUsage, type KeyUsageState } from '@/lib/key-usage';
import { readCodes } from '@/lib/where';
import { checkSignature, type SignatureCheck, type TrustedKeys } from '@/lib/export-verify';
import { BAD_PACKET_SIGNATURE, EVIDENCE_EXPORT, groupedOut, PACKET_KIND, PACKET_SCHEMA, packetRefusal, readEvidence, readSignedPacket, type EvidenceControl, type EvidenceRequestDetail, type EvidenceScopeBody, type EvidenceView, type SignedPacket } from '@/lib/evidence';
import { BAD_SIGNATURE_TEXT, exportRefusal, LEFT_OUT_HEADER, leftOutOf, readSignedExport, type ExportRefusal, type LeftOut, type SignedExport } from '@/lib/industry-export';
import { AGENT_KEY_MODES, IDENTITY_NAME_SOURCES, identityCredential, isUnboundCredential, type AgentKeyMode, type AgentKeyReadiness, type AgentKeyRuleResult, type IdentityMixRow, type ReadinessBlocker, type UnboundCredential } from '@/lib/agent-identity';
import type {
  HeldCall,
  HeldReply,
  AgentFootprint,
  AgentFootprintsResult,
  AuditExportPage,
  CallExportPage,
  CallExportScope,
  AuditIntegrity,
  VerifyAuditResult,
  AuditSummaryResult,
  RuleWouldActResult,
  RuleWouldActBatchResult,
  ListRunsResult,
  GovernanceResponse,
  RuleActionsResult,
  RunDaysResult,
  RunHourCount,
  RunEventsResult,
  FleetDiagnosis,
  AgentHold,
  AgentInfo,
  AuditLogResponse,
  AuditLogBatchResponse,
  BedrockRoleStatus,
  ClaimFleetResult,
  DeleteBedrockRoleResult,
  DeleteKeyResult,
  FleetReport,
  GovernanceListResult,
  GovernanceMode,
  GovernanceParams,
  GovernanceRule,
  JobRole,
  GovernanceRuleType,
  GovernanceScope,
  SendSeenListResult,
  SendSeenRow,
  ListFleetsResult,
  ListKeysResult,
  PerformanceEvidenceResult,
  PerformanceFeedbackResult,
  PerformanceIndexResult,
  AgentPerformanceResult,
  PerformanceLiveFeedResult,
  PaginatedRecommendationsResult,
  RecommendationGetResult,
  RecommendationBriefResult,
  RecommendationExportMarkdownResult,
  FleetHourlyResult,
  AgentScoresResult,
  AgentsTotalsResult,
  PerformanceCostForecastResult,
  AgentBudgetsResult,
  RegisterResult,
  StoreBedrockRoleResult,
  StoreKeyResult,
  TokenLoginResult,
  PackAgentType,
  PackLine,
  PackSource,
  PackCheckResult,
  PackRef,
  PacksGetResult,
  PackLinesTitle,
  CounselReviewedOn,
  SignoffCoverage,
  PackStatusResult,
  PackStatusFlags,
  AgentWhere,
  WhereSummary,
  AgentPlaces,
  AgentPlacesSetResult,
  PackEvidence,
  AgentSignoff,
  AgentSignoffSigned,
  SignoffUnknownReason,
  ChangeWatch,
  Review,
  ReviewDetail,
  ReviewRowResult,
  ReviewSignoff,
  ReviewSignoffInput,
  ReviewsListResult,
  ReviewState,
  ToolTagList,
  ToolTagsGetResult,
  ToolTagsSetResult,
  ComplianceCursor,
  ComplianceEvent,
  ComplianceEventsPage,
} from './types';
import { viewerTimeZone } from '@/lib/runs';
import { activeHold, activeHolds } from '@/lib/holds';
import { platform429Delay, withEngineReadRetry } from './engine-retry';
import { noteHeldSupport } from '@/lib/held-support';
import { knownRulesOnly } from '@/lib/governance';
import { isEngineAgentId } from '@/lib/engine-agent-id';
import { clearPackStatus } from '@/lib/pack-status-shared';
import type { ReplayResult, ReplayRun } from '@/lib/replay';
import { cleanToolName } from '@/lib/held-reply';
import type { FootprintData, FootprintSeen } from '@/lib/whiteroom/types';

/** The longest tool name a rule, a tag or a picker takes: the engine's limit (MAX_TAG in its governance.ts). */
export const TOOL_NAME_MAX = 128;

export const PROXY_URL = process.env.NEXT_PUBLIC_PROXY_URL || 'https://proxy.whiteroom.tech';

/**
 * Every failure thrown out of this module is one of these, so callers can
 * tell a real auth rejection from a network blip instead of treating any
 * thrown error as "credentials are bad" (which used to wipe them).
 *
 * `status` is the HTTP status of the failed response, or undefined when the
 * request never got a response at all (network error, timeout, redirect).
 */
export class WhiteRoomApiError extends Error {
  readonly status?: number;
  /** The engine's own reason for refusing a request it understood (400, 409, 422), to show people as is. */
  readonly reason?: string;
  /** The engine's machine-readable code for a refusal, when it sends one (its `reason` field, e.g. "pack_off"). */
  readonly code?: string;
  /** What a refusal names, when the engine says (its `detail` field: the row ids of a refused sign-off). */
  readonly detail?: string;

  constructor(message: string, status?: number, reason?: string, code?: string, detail?: string) {
    super(message);
    this.name = 'WhiteRoomApiError';
    this.status = status;
    this.reason = reason;
    this.code = code;
    this.detail = detail;
  }
}

/** What a refused id says where a page shows the engine's reason as is. */
const UNSUPPORTED_AGENT_ID_REASON = 'This agent’s id has characters the WhiteRoom API doesn’t take, so this isn’t available for it.';
/** Code of UnsupportedAgentIdError. */
export const AGENT_ID_UNSUPPORTED_CODE = 'agent_id_unsupported';

/**
 * The agent's id is one the engine's management API refuses (a space, say),
 * though its proxy recorded calls under it. Thrown before any request is sent,
 * so the page can say the read isn't available for that id.
 */
export class UnsupportedAgentIdError extends WhiteRoomApiError {
  constructor() {
    super(UNSUPPORTED_AGENT_ID_REASON, 400, UNSUPPORTED_AGENT_ID_REASON, AGENT_ID_UNSUPPORTED_CODE);
    this.name = 'UnsupportedAgentIdError';
  }
}

/** Marks the BFF's refusal of a rule change or pause/resume (lib/control-auth). */
export const CONTROL_DENIED = 'control_denied';

/**
 * The dashboard refused a control action for this account (not signed in, not
 * the fleet's owner). The session is fine; the message says why.
 */
export class ControlDeniedError extends WhiteRoomApiError {
  constructor(message: string) {
    super(message, 403);
    this.name = 'ControlDeniedError';
  }
}

/**
 * How a page should react to a failed rule change or pause/resume:
 * - `sign-out`: the credential was rejected; the session is gone.
 * - `refused`: this account may not do this (ControlDeniedError). Show the
 *   reason as it is; trying again gives the same answer, so offer no retry.
 * - `failed`: anything else (network, 5xx, engine refusal). Worth a retry.
 */
export function controlFailure(e: unknown): 'sign-out' | 'refused' | 'failed' {
  if (e instanceof ControlDeniedError) return 'refused';
  return isAuthError(e) ? 'sign-out' : 'failed';
}

/**
 * What a failed change says: the engine's own reason for refusing it, the
 * dashboard's refusal (not the owner), or `fallback`.
 */
export function changeFailureText(e: unknown, fallback: string): string {
  if (e instanceof WhiteRoomApiError && e.reason) return e.reason;
  if (controlFailure(e) === 'refused' && e instanceof Error) return e.message;
  return fallback;
}

/**
 * What a failed snooze, dismiss or mark fixed says. They are the fleet
 * owner's (Agent Health D6): a teammate is told so in the refusal's own
 * words, never asked to try again.
 */
export function feedbackErrorText(e: unknown): string {
  return e instanceof ControlDeniedError ? e.message : 'Failed to submit feedback. Try again.';
}

/**
 * True only for a genuine credential rejection (401/403). A timeout, network
 * failure, or 5xx is NOT an auth error — credentials should be kept and the
 * call retried. Nor is a control refusal: signing out wouldn't help.
 */
export function isAuthError(e: unknown): boolean {
  return e instanceof WhiteRoomApiError && !(e instanceof ControlDeniedError) && (e.status === 401 || e.status === 403);
}

/**
 * The auth-header rule, shared with the /api/fleet/engine BFF route (which
 * attaches the server-held fleet token with exactly the same logic).
 */
export function engineAuthHeaders(key?: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) {
    if (key.startsWith('sk-')) h['x-api-key'] = key;
    else h['Authorization'] = `Bearer ${key}`;
  }
  return h;
}

export interface PostOptions {
  /**
   * Skip the BFF even when running keyless in the browser. token_login must
   * stay direct: it authenticates BY the token in its request body, before
   * any cookie session exists to ride on.
   */
  direct?: boolean;
  /** Server-side only: extra headers for a direct call (the dashboard's service secret). */
  headers?: Record<string, string>;
  /** A longer wait than the usual one, for an action the engine takes longer on (pack_export). */
  timeoutMs?: number;
}

/**
 * Actions that only read, so asking again can't change anything. When the
 * engine was briefly unavailable they are asked once more (engine-retry.ts).
 * Anything that changes something is never retried here, so don't add one.
 */
const READ_ACTIONS: ReadonlySet<string> = new Set([
  'token_login', 'list_fleets', 'fleet_report', 'check_watch', 'audit_log', 'list_keys', 'key_usage', 'bedrock_role_status',
  'performance_index', 'performance_agent', 'performance_evidence', 'performance_fleet_hourly',
  'performance_agent_scores', 'performance_agents_totals', 'performance_recommendations_list', 'performance_recommendations_get',
  'performance_live_feed', 'performance_recommendations_export', 'performance_cost_forecast',
  'agent_budgets_get', 'agent_names_get', 'identity_mix', 'agent_key_rule_get', 'agent_key_readiness', 'replay_get', 'governance_list', 'get_diagnosis', 'audit_integrity', 'verify_audit', 'audit_summary',
  'rule_would_act', 'list_runs', 'rule_actions', 'run_days', 'get_run_events', 'alerts_get', 'health_history', 'job_outcomes',
  'fleet_data_settings_get', 'compression_preview', 'tools_seen', 'send_seen_list',
  'packs_get', 'tool_tags_get', 'pack_status', 'reviews_list', 'review_get', 'compliance_events', 'agent_jurisdictions_get', 'audit_public_key',
]);

/** Reads that aren't asked twice (so not in READ_ACTIONS) and change nothing: the shared compliance status stays. */
const KEEPS_PACK_STATUS: ReadonlySet<string> = new Set(['agent_footprint', 'agent_footprints', 'held_reply_get', 'gateway_keys_get']);

async function postRaw(
  body: Record<string, unknown>,
  key?: string,
  opts?: PostOptions,
): Promise<Response> {
  // One timeout for the whole call, retries included, so a retry never stretches it.
  // The BFF's own upstream timeout is 15s; give it headroom so its 502 arrives
  // instead of racing it with our own abort.
  const timeoutMs = opts?.timeoutMs ?? (viaBff(key, opts) ? 20_000 : 15_000);
  const time: CallTime = { signal: AbortSignal.timeout(timeoutMs), deadline: Date.now() + timeoutMs };
  if (typeof body.action !== 'string' || !READ_ACTIONS.has(body.action)) {
    const sent = postHandoff(body, key, opts, time);
    // Anything that may have changed something: the shared compliance status is read again, whether or not the change went through.
    return typeof body.action === 'string' && KEEPS_PACK_STATUS.has(body.action) ? sent : sent.finally(clearPackStatus);
  }
  // One retry round in all: a read already sent again below isn't asked a second round.
  let retried = false;
  const send = () => postHandoff(body, key, opts, time, () => { retried = true; });
  return withEngineReadRetry(send, { handoffRetried: true, retried: () => retried, deadline: time.deadline });
}

interface CallTime {
  signal: AbortSignal;
  /** Epoch ms the signal fires at: no retry wait starts that would end past it. */
  deadline: number;
}

/**
 * Browser + no explicit key = the caller has no credential to send: the
 * fleet token lives server-side in the httpOnly `wr_fleet_auth` cookie.
 * Those calls go through the same-origin BFF, which attaches the token on the
 * server. Explicit-key calls (a key typed at login) and server-side calls go
 * straight to the engine.
 */
function viaBff(key?: string, opts?: PostOptions): boolean {
  return typeof window !== 'undefined' && !key && !opts?.direct;
}

/**
 * Sends the request again, for any action, when the engine never saw it:
 * - a 503 whiteroom_handoff means the engine is switching instances and did
 *   nothing with the request (spec section 0): retried twice at most, after
 *   its Retry-After (capped at 1 s);
 * - the platform's own 429 (no WhiteRoom JSON body) means the engine was
 *   briefly unavailable and the request never reached it: retried about every
 *   second for up to ~5 s (engine-retry.ts). The engine's own 429 stands.
 * A deploy or restart never shows as an error.
 */
async function postHandoff(
  body: Record<string, unknown>,
  key: string | undefined,
  opts: PostOptions | undefined,
  time: CallTime,
  onRetry?: () => void,
): Promise<Response> {
  for (let handoffs = 0, waited = 0; ;) {
    const res = await postOnce(body, key, opts, time.signal);
    let delay: number | null = null;
    if (res.status === 503 && handoffs < 2) {
      const reason = await res.clone().json().then((b) => b?.whiteroom?.reason, () => null);
      if (reason === 'whiteroom_handoff') {
        handoffs++;
        const after = Number(res.headers.get('Retry-After'));
        delay = Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 1000) : 250;
      }
    } else {
      delay = await platform429Delay(res, waited, time.deadline);
      if (delay !== null) waited += delay;
    }
    // No wait that would end past the call's timeout: the answer in hand is returned instead.
    if (delay === null || Date.now() + delay >= time.deadline) return res;
    // This answer is dropped; free its body.
    await res.body?.cancel().catch(() => {});
    onRetry?.();
    await new Promise((r) => setTimeout(r, delay));
  }
}

async function postOnce(
  body: Record<string, unknown>,
  key: string | undefined,
  opts: PostOptions | undefined,
  /** The whole call's timeout (postRaw), shared by its retries. */
  signal: AbortSignal,
): Promise<Response> {
  try {
    if (viaBff(key, opts)) {
      return await fetch('/api/fleet/engine', {
        method: 'POST',
        signal,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    return await fetch(`${PROXY_URL}/api/white-room`, {
      method: 'POST',
      signal,
      redirect: 'error',
      cache: 'no-store',
      headers: { ...engineAuthHeaders(key), ...opts?.headers },
      body: JSON.stringify(body),
    });
  } catch (e) {
    // Network failure, timeout, or unexpected redirect: no response, no status.
    // The cause stays attached so the read retry can tell a timeout from a quick failure.
    const err = new WhiteRoomApiError(e instanceof Error ? e.message : 'Network error');
    throw Object.assign(err, { cause: e });
  }
}

/** The engine's machine-readable reason code in a refusal body, when it is one. */
const codeOf = (body: unknown): string | undefined => {
  const r = body && typeof body === 'object' ? (body as { reason?: unknown }).reason : undefined;
  return typeof r === 'string' && r.length <= 64 ? r : undefined;
};

/**
 * The error a failed response throws: the dashboard's refusal, the engine's own reason, or the bare status.
 * The reason says Compliance checks where an older engine still says Industry checks.
 */
async function failureOf(res: Response): Promise<WhiteRoomApiError> {
  if (res.status === 403) {
    const denied = await res.json().catch(() => null);
    if (denied?.code === CONTROL_DENIED && typeof denied.error === 'string') return new ControlDeniedError(denied.error);
    // The engine's own reason for a refusal, so a caller can tell its cases apart.
    const reason = typeof denied?.error === 'string' && denied.error.length <= 300 ? complianceWords(denied.error) : undefined;
    return new WhiteRoomApiError(`HTTP ${res.status}`, res.status, reason, codeOf(denied));
  }
  // A request the engine understood and refused says why ("That looks like a key or password…").
  if (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 422) {
    const refused = await res.json().catch(() => null);
    const reason = typeof refused?.error === 'string' && refused.error.length <= 300 ? complianceWords(refused.error) : undefined;
    const detail = typeof refused?.detail === 'string' && refused.detail.length <= 4000 ? refused.detail : undefined;
    return new WhiteRoomApiError(`HTTP ${res.status}`, res.status, reason, codeOf(refused), detail);
  }
  return new WhiteRoomApiError(`HTTP ${res.status}`, res.status);
}

async function apiCall<T>(
  body: Record<string, unknown>,
  key?: string,
  opts?: PostOptions,
): Promise<T> {
  // An id the engine's validator refuses is never sent: the 400 it would get is known.
  if (body.agent_id !== undefined && !isEngineAgentId(body.agent_id)) throw new UnsupportedAgentIdError();
  const res = await postRaw(body, key, opts);
  if (!res.ok) throw await failureOf(res);
  try {
    return (await res.json()) as T;
  } catch {
    // 200 with a non-JSON body (e.g. an HTML error page from a proxy layer).
    throw new WhiteRoomApiError(`Invalid JSON response (HTTP ${res.status})`, res.status);
  }
}

// -- Fleet provisioning & login --

/**
 * Creates the fleet without registering a placeholder agent.
 *
 * register_agent also creates a fleet, but only as a side effect of adding an
 * agent — which left an idle "setup-agent" in every operator's grid purely
 * from signing in. Real agents register themselves on their first proxied
 * call, so the dashboard should never invent one.
 *
 * Idempotent, so it is safe to assert on every load: a repeat call from the
 * owner returns the same token.
 */
export async function createFleet(fleetId: string, apiKey: string, opts?: { headers?: Record<string, string> }): Promise<RegisterResult> {
  const res = await postRaw({ action: 'create_fleet', fleet_id: fleetId }, apiKey, opts);
  if (!res.ok) return { error: `HTTP ${res.status}`, status: res.status };
  return res.json();
}

export async function registerAgent(
  fleetId: string,
  apiKey: string,
  opts: { agentId?: string; role?: string; taskType?: string; headers?: Record<string, string> } = {},
): Promise<RegisterResult> {
  const res = await postRaw(
    {
      action: 'register_agent',
      fleet_id: fleetId,
      agent_id: opts.agentId ?? 'setup-agent',
      agent_role: opts.role ?? 'worker',
      ...(opts.taskType && { task_type: opts.taskType }),
    },
    apiKey,
    opts.headers && { headers: opts.headers },
  );
  if (!res.ok) return { error: `HTTP ${res.status}` };
  return res.json();
}

/**
 * Sets an already-registered agent's declared task type — what kind of work
 * it does (e.g. "auto insurance policy drafting"). Keys the fleet's shared
 * per-task cost estimate (see performanceCostForecast below); agents sharing
 * the same taskType pool into one estimate.
 */
export async function updateAgentTaskType(
  fleetId: string,
  agentId: string,
  taskType: string,
  apiKey?: string,
): Promise<{ success?: boolean; error?: string }> {
  const res = await postRaw(
    { action: 'update_agent', fleet_id: fleetId, agent_id: agentId, task_type: taskType },
    apiKey,
  );
  if (!res.ok) throw new WhiteRoomApiError(`HTTP ${res.status}`, res.status);
  return requireSuccess(await res.json());
}

/**
 * Mutations answer HTTP 200 with {error} or {success:false} when the engine
 * refuses them (missing agent, mandatory rest…). Throws on those so callers
 * can't report a refused change as done.
 */
function requireSuccess<T extends { success?: boolean; error?: string }>(res: T): T {
  if (res.error || res.success === false) throw new Error(res.error ?? 'The engine refused the change.');
  return res;
}

/**
 * Whether a register_agent response means the fleet is usable.
 *
 * Deliberately checks for the token rather than the absence of `error`: the
 * engine answers HTTP 200 with BOTH a populated `error` ("Agent 'setup-agent'
 * already registered in fleet '…'") AND a valid `fleetToken` when the fleet
 * already exists, because register_agent is idempotent. Treating `error` as
 * failure therefore misreads a perfectly healthy fleet as broken.
 *
 * A genuine failure — the fleet being bound to a different API key — returns
 * 401 with no token at all, so the token is the only reliable signal.
 */
export function fleetProvisioned(
  res: RegisterResult,
): res is RegisterResult & { fleetToken: string } {
  return typeof res.fleetToken === 'string' && res.fleetToken.length > 0;
}

export function tokenLogin(fleetToken: string, opts?: { headers?: Record<string, string> }): Promise<TokenLoginResult> {
  // Always direct: token_login is the unauthenticated call that VALIDATES a
  // token — routing it through the cookie-authenticated BFF would deadlock
  // login (no cookie yet -> 401 before the engine ever sees the token).
  return apiCall<TokenLoginResult>(
    { action: 'token_login', fleet_token: fleetToken },
    undefined,
    { direct: true, headers: opts?.headers },
  );
}

export function claimFleet(fleetId: string, key?: string, opts?: { headers?: Record<string, string> }): Promise<ClaimFleetResult> {
  return apiCall<ClaimFleetResult>({ action: 'claim_fleet', fleet_id: fleetId }, key, opts);
}

export function listFleets(apiKey: string): Promise<ListFleetsResult> {
  return apiCall<ListFleetsResult>({ action: 'list_fleets' }, apiKey);
}

// -- Reporting & monitoring --

export async function fleetReport(fleetId: string, key?: string): Promise<FleetReport & { error?: string }> {
  // tz: savings group per agent-day in the viewer's days, as on Performance.
  const report = await apiCall<FleetReport & { error?: string }>({ action: 'fleet_report', fleet_id: fleetId, tz: viewerTimeZone() }, key);
  return report.holds ? { ...report, holds: activeHolds(report.holds) } : report;
}

export async function checkWatch(agentId: string, fleetId: string, key?: string): Promise<AgentInfo> {
  const agent = await apiCall<AgentInfo>({ action: 'check_watch', agent_id: agentId, fleet_id: fleetId }, key);
  noteHeldSupport(fleetId, agent);
  return 'hold' in agent ? { ...agent, hold: activeHold(agent.hold) } : agent;
}

export function auditLog(
  opts: { fleetId: string; agentId?: string; type?: string; search?: string; limit?: number },
  key?: string,
): Promise<AuditLogResponse> {
  return apiCall<AuditLogResponse>(
    {
      action: 'audit_log',
      fleet_id: opts.fleetId,
      agent_id: opts.agentId,
      type: opts.type,
      search: opts.search,
      limit: opts.limit,
    },
    key,
  );
}

/**
 * Several event types in one audit_log read (engine PR 345): up to
 * `limitPerType` newest of each, merged newest first. Older engines ignore
 * `types` and answer with every type, so only a top-level `types` echo means
 * the batch was honoured (lib/batched-reads falls back without it).
 */
export function auditLogBatch(
  opts: { fleetId: string; types: readonly string[]; limitPerType?: number; agentId?: string; search?: string },
  key?: string,
): Promise<AuditLogBatchResponse> {
  return apiCall<AuditLogBatchResponse>(
    {
      action: 'audit_log',
      fleet_id: opts.fleetId,
      types: opts.types,
      limit_per_type: opts.limitPerType,
      agent_id: opts.agentId,
      search: opts.search,
    },
    key,
  );
}

// -- Provider keys (BYOK) --
//
// The engine scopes provider keys to a fleet and allows several per fleet, so
// one account can connect an Anthropic key, an OpenAI key, and more, each
// getting its own proxy URL. Only a hash and the last four characters are
// stored server-side.

export interface FleetAuth {
  fleetId: string;
}

// Fleet key's calls. The page holds no credential, so each goes through the
// BFF, which adds the fleet session's token. fleet_id is always sent: the
// BFF's owner check needs it.
//
// The owner's actions (owner-actions.ts: a key for one agent or on the
// engine's cloud identity, removing a key, the Bedrock role, gateway signing
// keys) pass the BFF's owner check, which adds the dashboard's service
// credential. The engine takes all but one only with that credential: an
// ordinary key it also removes for the fleet's own credential (the CLI path).
function keyCall<T>(auth: FleetAuth, body: Record<string, unknown>): Promise<T> {
  return apiCall<T>({ ...body, fleet_id: auth.fleetId });
}

export function listProviderKeys(auth: FleetAuth): Promise<ListKeysResult> {
  return keyCall<ListKeysResult>(auth, { action: 'list_keys' });
}

/**
 * Which agent called on which key over the last `days` (the engine takes 1–30),
 * production calls only. Dashboard only: it goes through the BFF's owner check, which
 * adds the dashboard's service credential (as tools_seen does); the engine
 * caches it for a few minutes.
 * - null: nothing to show, the page stays as it was. An older engine's
 *   "Unknown action." (400), a refusal (403: not the owner, or the engine
 *   won't), or a reply this build can't read.
 * - `error`: it couldn't be read just now (5xx, 429, 408, any other 4xx, or
 *   no answer); the card offers Retry.
 * - A sign-in that has run out (401) is thrown, as on the page's other reads.
 */
export async function keyUsage(auth: FleetAuth, days: number): Promise<KeyUsageState> {
  try {
    return parseKeyUsage(await keyCall<unknown>(auth, { action: 'key_usage', days }));
  } catch (e) {
    if (!(e instanceof WhiteRoomApiError)) return 'error';
    if (e.status === 401) throw e;
    if (e.status === 403) return null;
    if (e.status === 400 && /unknown action/i.test(e.reason ?? '')) return null;
    return 'error';
  }
}

export function storeProviderKey(
  auth: FleetAuth,
  providerKey: string,
  endpoint?: string,
  provider?: string,
  /** A key for one agent only: the engine treats every call on it as that agent's. */
  boundAgent?: string,
): Promise<StoreKeyResult> {
  return keyCall<StoreKeyResult>(auth, {
    action: 'store_key',
    api_key: providerKey,
    ...(endpoint && { llm_endpoint: endpoint }),
    // Azure keys are opaque, so the engine can't infer the provider from the
    // key's prefix the way it does for sk-ant- / sk- keys — it has to be named.
    ...(provider && { provider }),
    ...(boundAgent && { bound_agent: boundAgent }),
  });
}

/**
 * `keyPrefix` comes from a listed key's `wrKey`, which the engine truncates
 * with a trailing "..." — strip it, since the match is a literal startsWith.
 */
export function deleteProviderKey(auth: FleetAuth, keyPrefix: string): Promise<DeleteKeyResult> {
  return keyCall<DeleteKeyResult>(auth, {
    action: 'delete_key',
    key_prefix: keyPrefix.replace(/\.+$/, ''),
  });
}

// -- Gateway signing keys (signed agent names) --
//
// Ed25519 public keys a fleet's gateway signs each agent's name with. Only
// public keys are sent or stored. Adding and revoking are the owner's.

export interface GatewayKey {
  kid: string;
  addedAt: string;
  lastUsedAt: string | null;
}

/** The fleet's active gateway keys, oldest first; a reply this build can't read is an error. */
export async function gatewayKeysGet(auth: FleetAuth): Promise<{ keys: GatewayKey[]; max: number }> {
  const res = await keyCall<{ keys?: unknown; max?: unknown; error?: string }>(auth, { action: 'gateway_keys_get' });
  if (!res || !Array.isArray(res.keys) || typeof res.max !== 'number') throw new WhiteRoomApiError(res?.error ?? 'Unexpected gateway_keys_get reply', 200);
  const keys = res.keys.filter((k): k is GatewayKey => !!k && typeof k.kid === 'string' && /^[0-9a-f]{16}$/.test(k.kid) && typeof k.addedAt === 'string');
  return { keys: keys.map((k) => ({ kid: k.kid, addedAt: k.addedAt, lastUsedAt: typeof k.lastUsedAt === 'string' ? k.lastUsedAt : null })), max: res.max };
}

/** Registers a gateway's public key. Throws with the engine's reason when it's refused. */
export async function gatewayKeyAdd(auth: FleetAuth, publicKey: string): Promise<void> {
  requireSuccess(await keyCall<{ success?: boolean; error?: string }>(auth, { action: 'gateway_key_add', public_key: publicKey }));
}

/** Revokes a gateway key. Throws with the engine's reason when it's refused. */
export async function gatewayKeyRevoke(auth: FleetAuth, kid: string): Promise<void> {
  requireSuccess(await keyCall<{ success?: boolean; error?: string }>(auth, { action: 'gateway_key_revoke', kid }));
}

// -- Bedrock cross-account role --
//
// A fleet holds at most one of these (register_bedrock_role is an upsert on
// the engine side), unlike provider keys which are a list.

export function getBedrockRoleStatus(auth: FleetAuth): Promise<BedrockRoleStatus> {
  return keyCall<BedrockRoleStatus>(auth, { action: 'bedrock_role_status' });
}

export function storeBedrockRole(
  auth: FleetAuth,
  role: { awsAccountId: string; roleArn: string; externalId: string; region: string },
): Promise<StoreBedrockRoleResult> {
  return keyCall<StoreBedrockRoleResult>(auth, {
    action: 'store_bedrock_role',
    aws_account_id: role.awsAccountId,
    role_arn: role.roleArn,
    external_id: role.externalId,
    region: role.region,
  });
}

export function deleteBedrockRole(auth: FleetAuth): Promise<DeleteBedrockRoleResult> {
  return keyCall<DeleteBedrockRoleResult>(auth, { action: 'delete_bedrock_role' });
}

// -- Agent control --

/** Pause. Gov v1 engines return the hold they set, which Home's Undo uses to resume only that pause. */
export async function pauseAgent(fleetId: string, agentId: string, key?: string): Promise<{ success?: boolean; error?: string; hold?: AgentHold | null }> {
  return requireSuccess(await apiCall<{ success?: boolean; error?: string; hold?: AgentHold | null }>({ action: 'pause_agent', fleet_id: fleetId, agent_id: agentId }, key));
}

/** Stop (Gov v1 fleets): the agent refuses every call until resumed, even after a restart. */
export async function stopAgent(fleetId: string, agentId: string, key?: string): Promise<{ success?: boolean; error?: string }> {
  return requireSuccess(await apiCall<{ success?: boolean; error?: string }>({ action: 'stop_agent', fleet_id: fleetId, agent_id: agentId }, key));
}

/** Removes the agent from the fleet. Its audit trail, rule history and rule actions stay; a new call brings it back. */
export async function removeAgent(fleetId: string, agentId: string, key?: string): Promise<{ success?: boolean; error?: string }> {
  return requireSuccess(await apiCall<{ success?: boolean; error?: string }>({ action: 'deregister_agent', fleet_id: fleetId, agent_id: agentId }, key));
}

/**
 * Resume. `expectedHoldVersion` (check_watch's holdVersion) names the hold that was seen: an engine with Hold for
 * approval lifts only that one and answers 409 `changed` otherwise (holdChanged); an older engine ignores it.
 */
export async function resumeAgent(fleetId: string, agentId: string, key?: string, expectedHoldVersion?: number | null): Promise<{ success?: boolean; error?: string; hold?: AgentHold | null }> {
  return requireSuccess(await apiCall<{ success?: boolean; error?: string; hold?: AgentHold | null }>({
    action: 'resume_agent', fleet_id: fleetId, agent_id: agentId,
    ...(typeof expectedHoldVersion === 'number' && { expected_hold_version: expectedHoldVersion }),
  }, key));
}

/** A Resume the engine refused because the agent's hold isn't the one that was seen. Nothing changed. */
export function holdChanged(e: unknown): boolean {
  return e instanceof WhiteRoomApiError && e.status === 409 && e.code === 'changed';
}

// -- Hold for approval (the owner's Resume dialog) --

/** Why the engine refused an approval (its 409 body). `hold`: the agent's hold now; undefined when the engine didn't say. */
export interface HeldReplyConflict {
  kind: 'conflict';
  reason: 'gone' | 'changed' | 'already_resumed';
  /** For `changed`: call, hold, rules, run, or after (the agent resumed, the call was withdrawn). */
  why?: string;
  /** For `gone`: how the kept call ended (used, unused, expired, dropped). */
  disposition?: string;
  hold?: AgentHold | null;
  /** The agent was resumed even though the call wasn't approved. */
  resumed: boolean;
}
/** The engine couldn't answer just now (503). Nothing changed. */
export interface HeldReplyUnavailable { kind: 'unavailable'; error: string | null }
export type HeldReplyGetResult = { kind: 'ok'; held: HeldReply | null; hold: AgentHold | null } | HeldReplyUnavailable;
export type HeldReplyApproveResult =
  | { kind: 'approved'; pickupBy: string }
  | HeldReplyConflict
  | HeldReplyUnavailable
  /** The BFF lost the engine's answer (502 outcome_unknown): the approval may or may not have been saved. */
  | { kind: 'unknown' };

const CONFLICT_REASONS = new Set(['gone', 'changed', 'already_resumed']);
const readHold = (v: unknown): AgentHold | null | undefined => {
  if (v === null) return null;
  // Anything but paused or stopped (a resume's tombstone) is no hold, as everywhere else.
  return obj(v) && str(v.state) ? activeHold(v as { state: string }) : undefined;
};

/** The 409 body both held-reply actions answer with, or null when it isn't one. */
export function readHeldReplyConflict(body: unknown): HeldReplyConflict | null {
  if (!obj(body) || !str(body.reason) || !CONFLICT_REASONS.has(body.reason)) return null;
  const hold = readHold(body.hold);
  return {
    kind: 'conflict', reason: body.reason as HeldReplyConflict['reason'], resumed: body.resumed === true,
    ...(str(body.why) && { why: body.why }), ...(str(body.disposition) && { disposition: body.disposition }),
    ...(hold !== undefined && { hold }),
  };
}

/** A 503's own words, when the engine sent them. */
async function unavailableOf(res: Response): Promise<HeldReplyUnavailable> {
  const body = await res.json().catch(() => null) as { error?: unknown; retryable?: unknown } | null;
  return { kind: 'unavailable', error: body?.retryable === true && str(body.error) && body.error.length <= 300 ? body.error : null };
}

const isHeldCall = (c: unknown): c is HeldCall => obj(c) && str(c.id) && str(c.name) && str(c.arguments);

/** The kept call as the dialog reads it; undefined for anything else. */
export function readHeldReply(v: unknown): HeldReply | null | undefined {
  if (v === null) return null;
  if (!obj(v) || !str(v.approvalId) || !num(v.holdVersion) || !Array.isArray(v.calls) || v.calls.length === 0 || !v.calls.every(isHeldCall)
    || !str(v.text) || !str(v.replyDigest) || !str(v.heldAt) || !str(v.expiresAt)) return undefined;
  return {
    approvalId: v.approvalId, holdVersion: v.holdVersion, calls: v.calls.map((c) => ({ id: c.id, name: c.name, arguments: c.arguments })),
    text: v.text, replyDigest: v.replyDigest, heldAt: v.heldAt, expiresAt: v.expiresAt,
  };
}

/**
 * The call a rule's Pause kept for this agent, for the owner's Resume dialog, with the agent's hold. The owner's
 * only, through the BFF. A 503 comes back as `unavailable`; any other failure throws, and Resume waits. Asked once,
 * never cached: the engine decrypts the call for this answer only.
 */
export async function heldReplyGet(fleetId: string, agentId: string, key?: string): Promise<HeldReplyGetResult> {
  const res = await postRaw({ action: 'held_reply_get', fleet_id: fleetId, agent_id: agentId }, key);
  if (res.status === 503) return unavailableOf(res);
  if (!res.ok) throw await failureOf(res);
  const body = await res.json().catch(() => null) as { held?: unknown; hold?: unknown } | null;
  const held = readHeldReply(body?.held);
  const hold = readHold(body?.hold);
  if (held === undefined || hold === undefined) throw unreadable('held_reply_get');
  return { kind: 'ok', held, hold };
}

/**
 * Approves the kept call and resumes the agent, in one save on the engine. Never sent again here, and never
 * turned into a plain Resume: an engine without the action refuses it. The engine's 409 (gone, changed,
 * already_resumed) and 503 come back as values; anything else throws.
 */
export async function heldReplyApprove(fleetId: string, agentId: string, approvalId: string, replyDigest: string, key?: string): Promise<HeldReplyApproveResult> {
  const res = await postRaw({ action: 'held_reply_approve', fleet_id: fleetId, agent_id: agentId, approval_id: approvalId, reply_digest: replyDigest }, key);
  if (res.status === 409) {
    const conflict = readHeldReplyConflict(await res.clone().json().catch(() => null));
    if (conflict) return conflict;
  }
  if (res.status === 503) return unavailableOf(res);
  if (res.status === 502) {
    const body = await res.clone().json().catch(() => null) as { error?: unknown } | null;
    if (body?.error === 'outcome_unknown') return { kind: 'unknown' };
  }
  if (!res.ok) throw await failureOf(res);
  const body = await res.json().catch(() => null) as { success?: unknown; disposition?: unknown; pickupBy?: unknown } | null;
  if (body?.success !== true || body.disposition !== 'approved' || !str(body.pickupBy)) throw unreadable('held_reply_approve');
  return { kind: 'approved', pickupBy: body.pickupBy };
}

// -- Performance --

/** A window of the viewer's days as instants; `to` null ends now. */
export interface ReadWindow { from: Date; to: Date | null }

/** `window` instead of hours_back: from (and to, when it ends before now). Older engines take only a from in the last 14 days. */
export function performanceIndex(fleetId: string, hoursBack?: number, key?: string, window?: ReadWindow): Promise<PerformanceIndexResult> {
  return apiCall<PerformanceIndexResult>({ action: 'performance_index', fleet_id: fleetId, ...windowBody(window, hoursBack ?? 24) }, key);
}

/** from/to for a window, else hours_back. */
function windowBody(window: ReadWindow | undefined, hoursBack: number | undefined): Record<string, unknown> {
  if (!window) return { hours_back: hoursBack };
  return { from: window.from.toISOString(), ...(window.to ? { to: window.to.toISOString() } : {}) };
}

export function performanceAgent(fleetId: string, agentId: string, hoursBack?: number, key?: string): Promise<AgentPerformanceResult> {
  return apiCall<AgentPerformanceResult>({ action: 'performance_agent', fleet_id: fleetId, agent_id: agentId, hours_back: hoursBack ?? 24 }, key);
}

/**
 * Batched reads an older engine answered "Unknown action" to (isUnknownAction). Kept for the tab's life, so each
 * is tried once and the per-agent reads are used from then on. Not kept on the server, which outlives an engine upgrade.
 */
const missingBatchReads = new Set<string>();

/** A batched read; null from an engine without the action (the caller reads per agent instead). */
async function batchRead<T>(body: Record<string, unknown> & { action: string }, key?: string): Promise<T | null> {
  if (missingBatchReads.has(body.action)) return null;
  try {
    return await apiCall<T>(body, key);
  } catch (e) {
    if (!isUnknownAction(e)) throw e;
    if (typeof window !== 'undefined') missingBatchReads.add(body.action);
    return null;
  }
}

/** Tests: forget which batched reads the engine lacks. */
export function _forgetMissingBatchReads(): void { missingBatchReads.clear(); }

/** Most agents one performance_agents_totals call takes (the engine's cap). */
export const AGENTS_TOTALS_MAX = 500;

/**
 * performance_agent's totals for up to AGENTS_TOTALS_MAX agents in one read: one entry per id asked, in that order.
 * Null from an engine without the action.
 */
export function performanceAgentsTotals(fleetId: string, agentIds: string[], hoursBack?: number, key?: string): Promise<AgentsTotalsResult | null> {
  return batchRead<AgentsTotalsResult>({ action: 'performance_agents_totals', fleet_id: fleetId, agent_ids: agentIds, hours_back: hoursBack ?? 24 }, key);
}

/** Every agent with calls in the fleet over the last 14 days (first 500, by id), for a business case's agent check. */
export function performanceAgentsRecent(fleetId: string, key: string): Promise<AgentsTotalsResult> {
  return apiCall<AgentsTotalsResult>({ action: 'performance_agents_totals', fleet_id: fleetId, hours_back: 336 }, key);
}

/**
 * performance_agents_totals over an explicit from/to window (a business case's month, server side). An engine that
 * reads only hours_back answers for its own window instead: the caller checks the returned period before using it.
 */
export function performanceAgentsTotalsWindow(fleetId: string, agentIds: string[], window: { from: Date; to: Date }, key: string): Promise<AgentsTotalsResult> {
  return apiCall<AgentsTotalsResult>({ action: 'performance_agents_totals', fleet_id: fleetId, agent_ids: agentIds, from: window.from.toISOString(), to: window.to.toISOString() }, key);
}

export function performanceEvidence(fleetId: string, findingId: string, key?: string): Promise<PerformanceEvidenceResult> {
  return apiCall<PerformanceEvidenceResult>({ action: 'performance_evidence', fleet_id: fleetId, finding_id: findingId }, key);
}

/** Successes and failures per agent in the last 7 days, as the customer's system reported (Agent Health item 3). Null from an engine without it. */
export async function jobOutcomes(fleetId: string, agentId?: string, key?: string): Promise<Record<string, { success: number; failure: number }> | null> {
  try {
    const res = await apiCall<{ agents: Record<string, { success: number; failure: number }> }>({ action: 'job_outcomes', fleet_id: fleetId, ...(agentId && { agent_id: agentId }) }, key);
    return res.agents ?? {};
  } catch (e) {
    if (e instanceof WhiteRoomApiError && e.status === 400 && /unknown action/i.test(e.reason ?? '')) return null;
    throw e;
  }
}

/** One Health history entry (Agent Health item 9). actor: "user:<id>" for a person's action, null for WhiteRoom's. */
export interface HealthHistoryEvent {
  agentId: string;
  detector: string;
  event: 'opened' | 'resolved' | 'snoozed' | 'dismissed' | 'marked_fixed' | 'alert_sent';
  actor: string | null;
  at: string;
}

/**
 * Health history, newest first, a page at a time; days are UTC. Dashboard
 * only. Null from an engine without it.
 */
export async function healthHistory(
  fleetId: string,
  opts: { fromDay: string; toDay: string; agentId?: string; cursor?: string | null },
  key?: string,
): Promise<{ events: HealthHistoryEvent[]; cursor: string | null } | null> {
  try {
    return await apiCall<{ events: HealthHistoryEvent[]; cursor: string | null }>({
      action: 'health_history', fleet_id: fleetId, from_day: opts.fromDay, to_day: opts.toDay,
      ...(opts.agentId && { agent_id: opts.agentId }), ...(opts.cursor && { cursor: opts.cursor }),
    }, key);
  } catch (e) {
    // An engine without health_history refuses it as an unknown action (400).
    if (e instanceof WhiteRoomApiError && e.status === 400 && /unknown action/i.test(e.reason ?? '')) return null;
    throw e;
  }
}

export function performanceFeedback(
  fleetId: string,
  opts: { recommendationId: string; findingVersion: string; action: string; reason?: string; snoozeDays?: number; idempotencyKey: string },
  key?: string,
): Promise<PerformanceFeedbackResult> {
  return apiCall<PerformanceFeedbackResult>({
    action: 'performance_feedback',
    fleet_id: fleetId,
    recommendation_id: opts.recommendationId,
    finding_version: opts.findingVersion,
    feedback_action: opts.action,
    reason: opts.reason,
    snooze_days: opts.snoozeDays,
    idempotency_key: opts.idempotencyKey,
  }, key);
}

/**
 * With `window`, its hours; `hoursBack` then goes too, for engines that only
 * read hours_back (they ignore from/to).
 */
export function performanceFleetHourly(
  fleetId: string,
  hoursBack?: number,
  key?: string,
  window?: ReadWindow,
): Promise<FleetHourlyResult> {
  return apiCall<FleetHourlyResult>({
    action: 'performance_fleet_hourly',
    fleet_id: fleetId,
    ...windowBody(window, hoursBack),
    ...(window && hoursBack ? { hours_back: hoursBack } : {}),
  }, key);
}

export function performanceAgentScores(
  fleetId: string,
  hoursBack?: number,
  key?: string,
): Promise<AgentScoresResult> {
  return apiCall<AgentScoresResult>({
    action: 'performance_agent_scores',
    fleet_id: fleetId,
    hours_back: hoursBack,
  }, key);
}

export function performanceRecommendationsList(
  fleetId: string,
  opts?: { status?: string; agentId?: string; cursor?: string; pageSize?: number; includeSummaries?: boolean },
  key?: string,
): Promise<PaginatedRecommendationsResult> {
  return apiCall<PaginatedRecommendationsResult>({
    action: 'performance_recommendations_list',
    fleet_id: fleetId,
    contract_version: '1',
    status: opts?.status,
    agent_id: opts?.agentId,
    cursor: opts?.cursor,
    page_size: opts?.pageSize,
    include_summaries: opts?.includeSummaries,
  }, key);
}

export function performanceRecommendationGet(
  fleetId: string,
  recommendationId: string,
  key?: string,
): Promise<RecommendationGetResult> {
  return apiCall<RecommendationGetResult>({
    action: 'performance_recommendations_get',
    fleet_id: fleetId,
    recommendation_id: recommendationId,
    contract_version: '1',
  }, key);
}

/**
 * Full-detail live feed, credentials removed — kept only for a short TTL (see
 * PerformanceLiveFeedResult), unlike auditLog which returns the permanent,
 * content-free record. Not fetched by default anywhere; callers should treat
 * this as an explicit reveal, not part of the page's normal load.
 */
export function performanceLiveFeed(
  fleetId: string,
  opts?: { agentId?: string; type?: string; search?: string; limit?: number },
  key?: string,
): Promise<PerformanceLiveFeedResult> {
  return apiCall<PerformanceLiveFeedResult>({
    action: 'performance_live_feed',
    fleet_id: fleetId,
    agent_id: opts?.agentId,
    type: opts?.type,
    search: opts?.search,
    limit: opts?.limit,
  }, key);
}

export function performanceRecommendationExport(
  fleetId: string,
  recommendationId: string,
  format: 'json' | 'markdown' = 'json',
  key?: string,
): Promise<RecommendationBriefResult | RecommendationExportMarkdownResult> {
  return apiCall<RecommendationBriefResult | RecommendationExportMarkdownResult>({
    action: 'performance_recommendations_export',
    fleet_id: fleetId,
    recommendation_id: recommendationId,
    contract_version: '1',
    format,
  }, key);
}

export function performanceCostForecast(fleetId: string, taskType?: string, key?: string): Promise<PerformanceCostForecastResult> {
  // tz: the daily budget resets at the viewer's midnight.
  return apiCall<PerformanceCostForecastResult>({ action: 'performance_cost_forecast', fleet_id: fleetId, task_type: taskType, tz: viewerTimeZone() }, key);
}

/**
 * Each agent with a daily budget, against its spend since the viewer's
 * midnight, with its cost prediction. `allAgents` lists every agent in the
 * fleet, budget or not (engines without it ignore the flag).
 */
export function agentBudgetsGet(fleetId: string, key?: string, opts: { allAgents?: boolean } = {}): Promise<AgentBudgetsResult> {
  return apiCall<AgentBudgetsResult>({ action: 'agent_budgets_get', fleet_id: fleetId, tz: viewerTimeZone(), ...(opts.allAgents && { all_agents: true }) }, key);
}

/**
 * Sets an agent's daily budget; null clears it (the token budget with it).
 * `budgetTokens` left out keeps the stored token budget; null clears it.
 * The owner's call (dashboard-only on the engine).
 */
export async function agentBudgetSet(fleetId: string, agentId: string, budgetUsd: number | null, key?: string, budgetTokens?: number | null): Promise<void> {
  requireSuccess(await apiCall<{ success?: boolean; error?: string }>({
    action: 'agent_budget_set', fleet_id: fleetId, agent_id: agentId, budget_usd: budgetUsd, ...(budgetTokens !== undefined && { budget_tokens: budgetTokens }),
  }, key));
}

// -- Agent identity (gap-closing spec A2, A3, 0.2) --

/**
 * Display names by agent id. Null from an engine without agent_names_get, or
 * on an odd reply: pages then show ids, as before, and offer no renaming.
 */
export async function agentNamesGet(fleetId: string, key?: string): Promise<Record<string, string> | null> {
  try {
    const res = await apiCall<{ names?: unknown }>({ action: 'agent_names_get', fleet_id: fleetId }, key);
    if (!res.names || typeof res.names !== 'object') return null;
    return Object.fromEntries(Object.entries(res.names as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch (e) {
    if (isAuthError(e)) throw e;
    return null;
  }
}

/** Sets an agent's display name; null clears it. The owner's call (dashboard only on the engine). */
export async function agentRename(fleetId: string, agentId: string, name: string | null, key?: string): Promise<string | null> {
  const res = requireSuccess(await apiCall<{ success?: boolean; error?: string; name?: string | null }>({ action: 'agent_rename', fleet_id: fleetId, agent_id: agentId, name }, key));
  return res.name ?? null;
}

/** How an agent's calls were identified: one run (`runId`), or its last 7 days of production calls. */
export async function identityMix(fleetId: string, target: { agentId: string } | { runId: string }, key?: string): Promise<IdentityMixRow[]> {
  const res = await apiCall<{ rows?: unknown }>({ action: 'identity_mix', fleet_id: fleetId, ...('runId' in target ? { run_id: target.runId } : { agent_id: target.agentId }) }, key);
  // A value this build doesn't know (a newer engine) reads as not known; a malformed row is left out.
  return Array.isArray(res.rows) ? res.rows.flatMap((r) => {
    const row = r as Partial<Record<keyof IdentityMixRow, unknown>> | null;
    if (!row || typeof row.calls !== 'number' || !Number.isFinite(row.calls) || row.calls < 0) return [];
    const credential = identityCredential(row.credential);
    const nameSource = (IDENTITY_NAME_SOURCES as readonly unknown[]).includes(row.nameSource) ? row.nameSource as IdentityMixRow['nameSource'] : 'unresolved';
    return [{ credential, nameSource, calls: row.calls, lastAt: typeof row.lastAt === 'string' ? row.lastAt : null }];
  }) : [];
}

/** A record of counts, anything else left out. */
function countsOnly(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0));
}

/** Unbound credentials in order, a value this build doesn't know as `other`, each once. */
function knownUnbound(list: readonly unknown[]): UnboundCredential[] {
  return [...new Set(list.map((c) => (isUnboundCredential(c) ? c : 'other')))];
}

/** "One key per agent": its mode, and the production calls that came in without the agent's own key. */
export async function agentKeyRuleGet(fleetId: string, key?: string): Promise<AgentKeyRuleResult> {
  const res = await apiCall<AgentKeyRuleResult>({ action: 'agent_key_rule_get', fleet_id: fleetId }, key);
  // A reply this build can't read is treated like an engine without the rule: the card stays hidden.
  const s = res?.summary;
  const ok = res && typeof res.applies === 'boolean' && (AGENT_KEY_MODES as readonly unknown[]).includes(res.mode)
    && (s === null || (s && typeof s.recorded === 'boolean' && typeof s.unboundCalls === 'number' && Array.isArray(s.agents) && s.byCredential && typeof s.byCredential === 'object'
      && s.agents.every((a) => a && typeof a.agentId === 'string' && typeof a.unboundCalls === 'number' && Array.isArray(a.unboundCredentials))));
  if (!ok) throw new WhiteRoomApiError('Unexpected agent_key_rule_get reply', 200);
  return { ...res, summary: s ? { ...s, signatureIssues: countsOnly(s.signatureIssues), agents: s.agents.map((a) => ({ ...a, unboundCredentials: knownUnbound(a.unboundCredentials) })) } : null };
}

/**
 * Switches "One key per agent". The owner's call (dashboard only on the
 * engine). Enforce takes the readiness token the card was shown: the engine
 * rechecks readiness and refuses the switch if anything changed since.
 */
export async function agentKeyRuleSet(fleetId: string, mode: AgentKeyMode, key?: string, readinessToken?: string): Promise<void> {
  requireSuccess(await apiCall<{ success?: boolean; error?: string }>({ action: 'agent_key_rule_set', fleet_id: fleetId, mode, ...(readinessToken !== undefined && { readiness_token: readinessToken }) }, key));
}

const BLOCKER_KINDS = new Set(['not_applicable', 'not_recorded', 'not_watching', 'watch_too_short', 'unbound_calls', 'capture_gaps', 'agents_not_seen', 'no_gateway_key']);

function isBlocker(b: unknown): b is ReadinessBlocker {
  const x = b as Record<string, unknown> | null;
  if (!x || typeof x.kind !== 'string' || !BLOCKER_KINDS.has(x.kind)) return false;
  if (x.kind === 'watch_too_short') return typeof x.readyAt === 'string';
  if (x.kind === 'unbound_calls') return typeof x.calls === 'number';
  if (x.kind === 'capture_gaps') return typeof x.gaps === 'number' && (x.lastAt === null || typeof x.lastAt === 'string');
  if (x.kind === 'agents_not_seen') return Array.isArray(x.agentIds) && x.agentIds.every((a) => typeof a === 'string');
  return true;
}

/**
 * Whether "One key per agent" can move to Enforce, and what blocks it. A
 * reply this build can't read throws, and the card offers no Enforce. A
 * blocker it doesn't know (a newer engine) still keeps Enforce closed.
 */
export async function agentKeyReadiness(fleetId: string, key?: string): Promise<AgentKeyReadiness> {
  const res = await apiCall<AgentKeyReadiness>({ action: 'agent_key_readiness', fleet_id: fleetId }, key);
  const ok = res && typeof res.ready === 'boolean' && typeof res.token === 'string' && Array.isArray(res.blockers) && Array.isArray(res.agents) && Array.isArray(res.retired)
    && res.agents.every((a) => a && typeof a.agentId === 'string' && typeof a.boundCalls === 'number')
    && res.retired.every((r) => r && typeof r.agentId === 'string');
  if (!ok) throw new WhiteRoomApiError('Unexpected agent_key_readiness reply', 200);
  const blockers = res.blockers.filter(isBlocker);
  // Ready only as the engine says, and only with every blocker read.
  return { ...res, ready: res.ready && res.blockers.length === 0, blockers };
}

/** Marks an agent retired, or not: a retired agent isn't expected on its own key before Enforce. The owner's call. */
export async function agentRetire(fleetId: string, agentId: string, retired: boolean, key?: string): Promise<void> {
  requireSuccess(await apiCall<{ success?: boolean; error?: string }>({ action: 'agent_retire', fleet_id: fleetId, agent_id: agentId, retired }, key));
}

/**
 * Starts a Replay of a draft rule over the last `days` days. The owner's call.
 * Returns the run's id, or null when the engine can't estimate this rule type.
 * An engine with Replay off for the fleet answers 404 (WhiteRoomApiError).
 */
export async function replayStart(fleetId: string, rule: { ruleType: string; params: unknown; appliesTo: unknown }, days: number, key?: string): Promise<string | null> {
  const res = await apiCall<{ success?: boolean; supported?: boolean; replay_id?: unknown; error?: string }>(
    { action: 'replay_start', fleet_id: fleetId, rule_type: rule.ruleType, params: rule.params, applies_to: rule.appliesTo, days }, key);
  if (res?.supported === false) return null;
  if (typeof res?.replay_id !== 'string') throw new WhiteRoomApiError('Unexpected replay_start reply', 200);
  return res.replay_id;
}

/** A Replay run. A reply this build can't read throws. */
export async function replayGet(fleetId: string, replayId: string, key?: string): Promise<ReplayRun> {
  const res = await apiCall<{ replay?: ReplayRun | null }>({ action: 'replay_get', fleet_id: fleetId, replay_id: replayId }, key);
  const r = res?.replay;
  const okResult = (x: unknown) => {
    if (x === null) return true;
    const v = x as ReplayResult | null;
    return typeof v === 'object' && v !== null && v.supported === true
      && typeof v.records === 'number' && typeof v.evaluated === 'number' && typeof v.matched === 'number'
      && (v.partial === null || (Array.isArray(v.partial) && v.partial.every((p) => p !== null && typeof p === 'object' && typeof p.kind === 'string')));
  };
  if (!r || typeof r.id !== 'string' || typeof r.from !== 'string' || typeof r.to !== 'string' || !['running', 'done', 'failed'].includes(r.status) || !okResult(r.result ?? null)) {
    throw new WhiteRoomApiError('Unexpected replay_get reply', 200);
  }
  if (r.status === 'done' && !r.result) throw new WhiteRoomApiError('Unexpected replay_get reply', 200);
  return { id: r.id, status: r.status, from: r.from, to: r.to, result: r.result ?? null };
}

// -- Fleet governance rules (Controls page) --

/** The fleet's rules. A rule type this build doesn't know comes back in unknownRules (knownRulesOnly). */
export async function governanceList(fleetId: string, key?: string): Promise<GovernanceListResult> {
  const listed = await apiCall<GovernanceListResult>({ action: 'governance_list', fleet_id: fleetId }, key);
  noteHeldSupport(fleetId, listed);
  return knownRulesOnly(listed);
}

/**
 * Tools the fleet's agents called lately, for the Controls tool pickers.
 * Dashboard only. An engine without tools_seen, or an odd reply, gives [],
 * which leaves the pickers as they were; any other failure throws, so the
 * caller can ask again later. Names over 128 characters (the engine's limit
 * for a rule's tool) are left out, so every name listed can be added whole.
 */
export async function toolsSeen(fleetId: string, key?: string): Promise<string[]> {
  let tools: unknown;
  try {
    ({ tools } = await apiCall<{ tools?: unknown }>({ action: 'tools_seen', fleet_id: fleetId }, key));
  } catch (e) {
    if (e instanceof WhiteRoomApiError && e.status === 400 && /unknown action/i.test(e.reason ?? '')) return [];
    throw e;
  }
  if (!Array.isArray(tools)) return [];
  return [...new Set(tools.filter((t): t is string => typeof t === 'string' && t.trim() === t && t.length > 0 && t.length <= TOOL_NAME_MAX))];
}

/**
 * A Where tools can send data rule's "Seen, not on the list" (engine
 * send_seen_list, DLP spec 5.2). Dashboard only: the BFF sends the secret for
 * the fleet's owner, and refuses anyone else. Rows that don't read are left
 * out; any failure throws, so the editor can say so and ask again.
 */
export async function sendSeenList(fleetId: string, ruleId: string, key?: string): Promise<SendSeenListResult> {
  const res = await apiCall<Partial<SendSeenListResult>>({ action: 'send_seen_list', fleet_id: fleetId, rule_id: ruleId }, key);
  const rows = (Array.isArray(res.rows) ? res.rows : []).filter((r): r is SendSeenRow => !!r && typeof r === 'object'
    && typeof r.tool === 'string' && typeof r.domain === 'string' && typeof r.firstSeen === 'string');
  return { ruleId, rows, ...(typeof res.full === 'boolean' && { full: res.full }), fleetFull: res.fleetFull === true };
}

export function governanceCreateRule(
  fleetId: string,
  rule: {
    ruleType: GovernanceRuleType; mode?: GovernanceMode; response?: GovernanceResponse; alsoNotify?: boolean; params?: GovernanceParams; appliesTo?: GovernanceScope; description?: string;
    /** The Diagnosis recommendation it comes from; the engine makes at most one rule per suggestion. */
    sourceRecommendationId?: string;
    /** The job role it follows. Send its agents in appliesTo too: an engine without job roles ignores roleId (spec 3.2). */
    roleId?: string;
  },
  key?: string,
): Promise<{ rule: GovernanceRule; existing?: boolean }> {
  return apiCall<{ rule: GovernanceRule; existing?: boolean }>({
    action: 'governance_create_rule',
    fleet_id: fleetId,
    rule_type: rule.ruleType,
    mode: rule.mode,
    response: rule.response,
    also_notify: rule.alsoNotify,
    params: rule.params,
    applies_to: rule.appliesTo,
    description: rule.description,
    source_recommendation_id: rule.sourceRecommendationId,
    role_id: rule.roleId,
  }, key);
}

// -- Agent Diagnosis --

/** The latest stored check with live statuses and readiness. Runs nothing. */
export function getDiagnosis(fleetId: string, key?: string): Promise<FleetDiagnosis> {
  return apiCall<FleetDiagnosis>({ action: 'get_diagnosis', fleet_id: fleetId }, key);
}

/** "Check now": checks every ready agent (about 12 s at most). */
export function diagnoseFleet(fleetId: string, opts: { force?: boolean } = {}, key?: string): Promise<FleetDiagnosis> {
  return apiCall<FleetDiagnosis>({ action: 'diagnose_fleet', fleet_id: fleetId, force: opts.force }, key);
}

export function governanceUpdateRule(
  fleetId: string,
  ruleId: string,
  updates: {
    mode?: GovernanceMode; response?: GovernanceResponse; alsoNotify?: boolean; params?: GovernanceParams; appliesTo?: GovernanceScope; description?: string; ifVersion?: number;
    /** Attach to or move to a job role (send its agents in appliesTo too); null takes it off its role, with the agents it keeps in appliesTo. */
    roleId?: string | null;
  },
  key?: string,
): Promise<{ rule: GovernanceRule }> {
  return apiCall<{ rule: GovernanceRule }>({
    action: 'governance_update_rule',
    fleet_id: fleetId,
    rule_id: ruleId,
    // The engine refuses (409) if the rule changed since this version was read.
    if_version: updates.ifVersion,
    mode: updates.mode,
    response: updates.response,
    also_notify: updates.alsoNotify,
    params: updates.params,
    applies_to: updates.appliesTo,
    description: updates.description,
    role_id: updates.roleId,
  }, key);
}

export function governanceDeleteRule(fleetId: string, ruleId: string, key?: string): Promise<{ success?: boolean }> {
  return apiCall<{ success?: boolean }>({ action: 'governance_delete_rule', fleet_id: fleetId, rule_id: ruleId }, key);
}

// -- Job roles (job roles spec 3.2): the owner's, through the BFF --

export function roleCreate(fleetId: string, role: { name: string; note?: string }, key?: string): Promise<{ role: JobRole }> {
  return apiCall<{ role: JobRole }>({ action: 'role_create', fleet_id: fleetId, name: role.name, note: role.note }, key);
}

export function roleUpdate(fleetId: string, roleId: string, changes: { name?: string; note?: string }, key?: string): Promise<{ role: Omit<JobRole, 'agents'>; changed: boolean }> {
  return apiCall<{ role: Omit<JobRole, 'agents'>; changed: boolean }>({ action: 'role_update', fleet_id: fleetId, role_id: roleId, name: changes.name, note: changes.note }, key);
}

/** Refused (409, code has_rules) while rules follow it. Its agents are left with no job role. */
export function roleDelete(fleetId: string, roleId: string, key?: string): Promise<{ members_removed: number }> {
  return apiCall<{ members_removed: number }>({ action: 'role_delete', fleet_id: fleetId, role_id: roleId }, key);
}

/**
 * Puts an agent in a job role, moves it, or takes it out (roleId null).
 * `fromRole` is the role the confirmation showed it in and `seenRules` the id
 * and version of each rule it showed: if either changed, the engine answers
 * 409 (code stale) and changes nothing.
 */
export function roleAssign(
  fleetId: string,
  change: { agentId: string; roleId: string | null; fromRole: string | null; seenRules: Array<{ id: string; version: number }> },
  key?: string,
): Promise<{ changed: boolean; role_id: string | null; rules: Array<{ id: string; appliesTo: string[] }> }> {
  return apiCall({ action: 'role_assign', fleet_id: fleetId, agent_id: change.agentId, role_id: change.roleId, from_role: change.fromRole, seen_rules: change.seenRules }, key);
}

// -- Runs (P1R) --

type RunsQuery = { fromDay: string; toDay: string; agentId?: string };

/**
 * POSTs a runs action with the days in the viewer's time zone. `unsupported`
 * when the engine predates the action: it answers 400 "Unknown action."
 * (white-room.ts, default case). An engine without `tz` ignores it and reads
 * the days as UTC.
 */
async function runsAction<T>(action: string, fleetId: string, q: RunsQuery, extra: Record<string, unknown>, key?: string): Promise<T | { unsupported: true }> {
  const res = await postRaw({
    action, fleet_id: fleetId, from_day: q.fromDay, to_day: q.toDay, tz: viewerTimeZone(),
    ...(q.agentId ? { agent_id: q.agentId } : {}),
    ...extra,
  }, key);
  if (res.status === 400) {
    const body = await res.clone().json().catch(() => null);
    if (typeof body?.error === 'string' && /^unknown action/i.test(body.error)) return { unsupported: true };
  }
  if (!res.ok) throw new WhiteRoomApiError(`HTTP ${res.status}`, res.status);
  return (await res.json()) as T;
}

/** Runs that started in a range of the viewer's days, newest first; `unsupported` sends Runs to the event feed. */
export function listRuns(
  fleetId: string,
  opts: RunsQuery & { cursor?: string | null; pageSize?: number; flagged?: boolean; ruleActivity?: boolean; hour?: number | null },
  key?: string,
): Promise<ListRunsResult | { unsupported: true }> {
  return runsAction<ListRunsResult>('list_runs', fleetId, opts, {
    ...(opts.cursor ? { cursor: opts.cursor } : {}),
    ...(opts.pageSize ? { page_size: opts.pageSize } : {}),
    ...(opts.flagged ? { flagged: true } : {}),
    ...(opts.ruleActivity ? { rule_activity: true } : {}),
    ...(opts.hour != null ? { hour: opts.hour } : {}),
  }, key);
}

/** Settings › Audit trail: how much of the chain is verified, and recorded gaps. */
export function auditIntegrity(fleetId: string, key?: string): Promise<AuditIntegrity> {
  return apiCall({ action: 'audit_integrity', fleet_id: fleetId }, key);
}

/** A full chain check; the engine runs at most one a minute per fleet and returns the last result meanwhile. */
export function verifyAudit(fleetId: string, key?: string): Promise<VerifyAuditResult> {
  return apiCall({ action: 'verify_audit', fleet_id: fleetId }, key);
}

/** The redacted audit trail with its chain check, signed (Ed25519) by WhiteRoom. */
export function exportAuditSigned(fleetId: string, key?: string): Promise<Record<string, unknown>> {
  return apiCall({ action: 'export_audit_signed', fleet_id: fleetId }, key);
}

/**
 * The keys to check a signed export against: this deployment's pinned keys
 * when it has them (/api/fleet/signing-key), else the key the engine
 * publishes (audit_public_key) in a request of its own. The engine's key
 * catches a changed, mixed-up or re-signed file; only a pin also holds
 * against an engine that answers wrongly about its own key. Null when no key
 * can be read: the export is then saved unchecked. The engine is asked only
 * when the dashboard says plainly that nothing is pinned: a pin that can't be
 * read is never swapped for the engine's word.
 */
export async function trustedSigningKeys(fleetId: string, key?: string): Promise<TrustedKeys | null> {
  try {
    const res = await fetch('/api/fleet/signing-key', { cache: 'no-store' });
    if (!res.ok) return null;
    const pin = await res.json() as { configured?: unknown; keys?: unknown };
    if (pin.configured !== false) {
      return pin.configured === true && Array.isArray(pin.keys) && pin.keys.length > 0 && pin.keys.every((k) => typeof k === 'string')
        ? { keys: pin.keys as string[], ephemeral: false } : null;
    }
  } catch {
    return null;
  }
  try {
    const r = await apiCall<{ publicKey?: unknown; ephemeral?: unknown; algorithm?: unknown }>({ action: 'audit_public_key', fleet_id: fleetId }, key);
    if (typeof r?.publicKey !== 'string' || r.algorithm !== 'ed25519') return null;
    return { keys: [r.publicKey], ephemeral: r.ephemeral === true };
  } catch {
    return null;
  }
}

/**
 * One page of the full signed export (engine export_audit_full). The first
 * call pins the newest event (toSeq); pass it back with fromSeq for the rest.
 */
export function exportAuditFullPage(
  fleetId: string,
  cursor?: { fromSeq: number; toSeq: number },
  key?: string,
): Promise<AuditExportPage> {
  return apiCall({
    action: 'export_audit_full', fleet_id: fleetId,
    ...(cursor ? { from_seq: cursor.fromSeq, to_seq: cursor.toSeq } : {}),
  }, key);
}

/**
 * One page of the signed call log (engine export_calls). The first call names
 * the scope; later calls send back the `state` the page before returned.
 */
export function exportCallsPage(
  fleetId: string,
  ask: CallExportScope | { state: Record<string, unknown> },
  key?: string,
): Promise<CallExportPage> {
  const body = 'state' in ask ? { state: ask.state }
    : 'runId' in ask ? { run_id: ask.runId }
    : { from_day: ask.fromDay, to_day: ask.toDay, tz: viewerTimeZone(), ...(ask.agentId ? { agent_id: ask.agentId } : {}) };
  return apiCall({ action: 'export_calls', fleet_id: fleetId, ...body }, key);
}

/** Totals over the stored audit trail since `from` (engine audit_summary): savings inputs per agent-day, governance decisions. */
/**
 * Audit totals since `from`, up to `to` when given (older engines ignore it
 * and read to now). With `hoursBack`, the engine uses the same hour window as
 * performance_index instead (older engines ignore it and use `from`).
 * `tz` sets the days savingsByDay is split into (default: the viewer's zone).
 */
export function auditSummary(fleetId: string, from: Date, key?: string, hoursBack?: number, tz: string = viewerTimeZone(), to?: Date | null): Promise<AuditSummaryResult> {
  return apiCall<AuditSummaryResult>({
    action: 'audit_summary', fleet_id: fleetId, from: from.toISOString(), tz,
    ...(hoursBack ? { hours_back: hoursBack } : {}), ...(to && !hoursBack ? { to: to.toISOString() } : {}),
  }, key);
}

/** Would-act counts per agent for one rule version (engine rule_would_act). */
export function ruleWouldAct(fleetId: string, ruleId: string, ruleVersion: number, key?: string): Promise<RuleWouldActResult> {
  return apiCall<RuleWouldActResult>({ action: 'rule_would_act', fleet_id: fleetId, rule_id: ruleId, rule_version: ruleVersion }, key);
}

/** The most rules one rule_would_act batch takes. */
export const RULE_WOULD_ACT_BATCH_MAX = 50;

/**
 * rule_would_act for up to 50 rule versions in one read (engine PR 345);
 * results[i] answers rules[i]. Older engines answer 400 ("rule_id is required.").
 */
export function ruleWouldActBatch(
  fleetId: string,
  rules: ReadonlyArray<{ ruleId: string; ruleVersion: number }>,
  key?: string,
): Promise<RuleWouldActBatchResult> {
  return apiCall<RuleWouldActBatchResult>({
    action: 'rule_would_act', fleet_id: fleetId,
    rules: rules.map((r) => ({ rule_id: r.ruleId, rule_version: r.ruleVersion })),
  }, key);
}

/** Rule actions for a range of the viewer's days; `unsupported` keeps the audit-log counts. */
export function ruleActions(fleetId: string, opts: RunsQuery, key?: string, hoursBack?: number): Promise<RuleActionsResult | { unsupported: true }> {
  // hours_back: the performance_index window; the days are for older engines.
  return runsAction<RuleActionsResult>('rule_actions', fleetId, opts, hoursBack ? { hours_back: hoursBack } : {}, key);
}

/** Runs per day of the viewer's, for the day strip; `unsupported` hides the strip. */
export function runDays(fleetId: string, opts: RunsQuery, key?: string): Promise<RunDaysResult | { unsupported: true }> {
  return runsAction<RunDaysResult>('run_days', fleetId, opts, {}, key);
}

/** Runs per hour (0–23) of one of the viewer's days (engine E1a); `unsupported` on older engines. */
export function runHours(fleetId: string, opts: { day: string; agentId?: string }, key?: string): Promise<{ hours: RunHourCount[] } | { unsupported: true }> {
  return runsAction('run_hours', fleetId, { fromDay: opts.day, toDay: opts.day, agentId: opts.agentId }, { day: opts.day }, key);
}

export function getRunEvents(
  fleetId: string,
  runId: string,
  opts: { cursor?: string | null; eventId?: string | null; kind?: 'all' | 'events' } = {},
  key?: string,
): Promise<RunEventsResult> {
  return apiCall<RunEventsResult>({
    action: 'get_run_events', fleet_id: fleetId, run_id: runId,
    ...(opts.cursor ? { cursor: opts.cursor } : {}),
    ...(opts.eventId ? { event_id: opts.eventId } : {}),
    kind: opts.kind ?? 'all',
  }, key);
}

// -- Alerts (P2.7) --

/** How often health check alerts arrive (Agent Health item 1). */
export type HealthAlertFrequency = 'off' | 'weekly' | 'daily' | 'live';
export interface HealthAlertSettings { frequency: HealthAlertFrequency; tz: string }

/**
 * Where rule alerts go. `teams` is absent from engines without Teams alerts
 * (engine E5); `health` from engines without health check alerts.
 */
export interface AlertsStatus { slack: { ending: string } | null; teams?: { ending: string } | null; health?: HealthAlertSettings }
export type AlertChannel = 'slack' | 'teams';

/**
 * Alerts actions. The engine answers a refused change with 400 and a plain
 * reason, which is thrown as the message; an engine without alerts makes
 * alerts_get return null so Settings hides the section.
 */
async function alertsAction<T>(body: Record<string, unknown>): Promise<T | null> {
  const res = await postRaw(body);
  const data = await res.json().catch(() => null);
  if (res.status === 400 && /^unknown action/i.test(String(data?.error ?? ''))) return null;
  if (res.status === 403 && data?.code === CONTROL_DENIED && typeof data.error === 'string') throw new ControlDeniedError(data.error);
  const message = typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`;
  // With its status, so a rejected session (401/403) reads as one, not as a fault to retry.
  if (!res.ok) throw new WhiteRoomApiError(message, res.status);
  if (data?.success === false) throw new Error(message);
  return data as T;
}

// Dashboard-only like the other two (engine #93): agent keys can't read it.
export const alertsGet = (fleetId: string) => alertsAction<AlertsStatus>({ action: 'alerts_get', fleet_id: fleetId });
export const alertsSetSlack = (fleetId: string, url: string | null) => alertsAction<AlertsStatus>({ action: 'alerts_set_slack', fleet_id: fleetId, slack_url: url });
export const alertsSetTeams = (fleetId: string, url: string | null) => alertsAction<AlertsStatus>({ action: 'alerts_set_teams', fleet_id: fleetId, teams_url: url });
/** `tz` is the zone a summary's morning is in: the browser's, when the owner saves. */
export const alertsSetHealth = (fleetId: string, frequency: HealthAlertFrequency, tz: string) => alertsAction<AlertsStatus>({ action: 'alerts_set_health', fleet_id: fleetId, frequency, tz });
export const alertsTest = (fleetId: string, channel: AlertChannel) => alertsAction<{ success: boolean }>({ action: 'alerts_test', fleet_id: fleetId, channel });

/** What WhiteRoom keeps for a fleet (Settings › Data and privacy). */
export interface DataSettings {
  handover_persistence: boolean;
  content_capture: boolean;
  personal_data: 'keep' | 'exclude';
  /** Saved notes are deleted this long after each is written (engines from PR 6 on). */
  handover_max_age_hours?: number;
  /** What carries from one job to the next (P0 #3a): explicit_run means only within a labeled run. */
  handover_carry_forward_effective?: 'same_run' | 'explicit_run' | 'off';
  /**
   * Saved progress only for agents the caller names (key, x-whiteroom-agent,
   * or user field wr-agent:<name>). Null: not chosen yet; the engine turns it
   * on the first time a call names an agent in the user field (engine PR 561).
   * The row shows only when it's true or false (Llama Stack / gateway fleets).
   */
  named_only_notes?: boolean | null;
}
// Same refusal handling as alerts; an engine without the action hides the section.
export const dataSettingsGet = (fleetId: string) => alertsAction<DataSettings>({ action: 'fleet_data_settings_get', fleet_id: fleetId });
export const dataSettingsSet = (fleetId: string, patch: Partial<DataSettings>) =>
  alertsAction<DataSettings & { success: boolean }>({ action: 'fleet_data_settings_set', fleet_id: fleetId, ...patch });

/** Settings › Smaller handovers. */
export type CompressionMode = 'off' | 'dry_run' | 'on';
export type CompressionItem = 'C1' | 'C2';
export interface CompressionPreview {
  compression_mode: CompressionMode;
  days: number;
  /** Changes that passed testing and apply in On; the rest are only counted. */
  cleared: string[];
  /** Only the changes this engine has. */
  items: Partial<Record<CompressionItem, { observed: number; wouldChange: number }>>;
}
export const compressionPreview = (fleetId: string) =>
  alertsAction<CompressionPreview>({ action: 'compression_preview', fleet_id: fleetId });
export const compressionModeSet = (fleetId: string, mode: CompressionMode) =>
  alertsAction<Pick<CompressionPreview, 'compression_mode' | 'cleared'> & { success: boolean }>({ action: 'compression_mode_set', fleet_id: fleetId, compression_mode: mode });

// -- Industry checks (build spec Rev 9) --
//
// Three outcomes are kept apart: an engine without packs answers 400 "Unknown
// action." (packsGet gives null, and the view hides); a failed or unreadable
// reply throws (the view says it couldn't load, with a retry); a good reply
// is returned as the engine judged it. A failure never reads as "no packs".

/** An engine that predates an action answers 400 "Unknown action." */
export function isUnknownAction(e: unknown): boolean {
  return e instanceof WhiteRoomApiError && e.status === 400 && /unknown action/i.test(e.reason ?? '');
}

const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const unreadable = (action: string) => new WhiteRoomApiError(`Unexpected ${action} reply`, 200);

/** Every field PackOn declares. */
function isPackOn(p: unknown): p is PacksGetResult['on'][number] {
  return obj(p) && str(p.packId) && num(p.packVersion) && str(p.turnedOnAt) && str(p.turnedOnBy);
}

/** The packs the engine ships and the ones this fleet has on. Null: the engine has no packs (older). Dashboard only. */
export async function packsGet(fleetId: string, key?: string): Promise<PacksGetResult | null> {
  let res: unknown;
  try {
    res = await apiCall<unknown>({ action: 'packs_get', fleet_id: fleetId }, key);
  } catch (e) {
    if (isUnknownAction(e)) return null;
    throw e;
  }
  const r = res as Partial<PacksGetResult> | null;
  const ok = obj(r) && Array.isArray(r.available) && Array.isArray(r.on) && strs(r.tags)
    && r.available.every((p) => obj(p) && str(p.id) && num(p.version) && str(p.name))
    && r.on.every(isPackOn);
  if (!ok) throw unreadable('packs_get');
  // registerAreas: a list of ids or null; anything else (an older engine sends none) reads as null.
  const available = r.available!.map((p) => ({ id: p.id, version: p.version, name: p.name, registerAreas: strs(p.registerAreas) ? p.registerAreas : null }));
  // frameworks: an older engine sends none, and a list that isn't one reads as none.
  const frameworks = Array.isArray(r.frameworks) ? r.frameworks.filter((f): f is { id: string; name: string } => obj(f) && str(f.id) && str(f.name)).map((f) => ({ id: f.id, name: f.name })) : [];
  return { fleetId, available, on: r.on!, tags: r.tags!, ...(frameworks.length > 0 && { frameworks }) };
}

/** Turns a pack on or off for the fleet. The owner's call. Turning one on creates and enforces no rule. */
export async function packSet(fleetId: string, packId: string, on: boolean, key?: string): Promise<PacksGetResult['on']> {
  const res = await apiCall<{ success?: unknown; on?: unknown }>({ action: 'pack_set', fleet_id: fleetId, pack_id: packId, on }, key);
  const list = res?.on;
  if (res?.success !== true || !Array.isArray(list) || !list.every(isPackOn)) throw unreadable('pack_set');
  return list as PacksGetResult['on'];
}

/** The lines a fleet writes, for a pack that is on; null clears (every line). Dashboard only. */
export async function packLinesSet(fleetId: string, packId: string, lines: string[] | null, key?: string): Promise<string[] | null> {
  const res = await apiCall<{ success?: unknown; lines?: unknown }>({ action: 'pack_lines_set', fleet_id: fleetId, pack_id: packId, lines }, key);
  if (res?.success !== true || !(res.lines === null || strs(res.lines))) throw unreadable('pack_lines_set');
  return res.lines as string[] | null;
}

function isTagList(t: unknown): t is ToolTagList {
  return obj(t) && str(t.tag) && strs(t.tools) && num(t.version) && str(t.updatedBy) && str(t.updatedAt);
}

/** The fleet's tagged tools, one list per tag. Dashboard only. */
export async function toolTagsGet(fleetId: string, key?: string): Promise<ToolTagsGetResult> {
  const res = await apiCall<{ tags?: unknown }>({ action: 'tool_tags_get', fleet_id: fleetId }, key);
  if (!Array.isArray(res?.tags) || !res.tags.every(isTagList)) throw unreadable('tool_tags_get');
  return { fleetId, tags: res.tags };
}

/**
 * Replaces a tag's whole tool list. `baseVersion` is the version the list was
 * read at (0 when there is none yet). A list someone else changed since comes
 * back `stale` with their list; nothing is overwritten. The same list sent
 * again succeeds and changes nothing, so a retry is safe.
 */
export async function toolTagsSet(fleetId: string, tag: string, tools: string[], baseVersion: number, key?: string): Promise<ToolTagsSetResult> {
  const res = await postRaw({ action: 'tool_tags_set', fleet_id: fleetId, tag, tools, base_version: baseVersion }, key);
  if (res.status === 409) {
    const body = await res.clone().json().catch(() => null) as { reason?: unknown; tools?: unknown; version?: unknown; error?: unknown } | null;
    if (body?.reason === 'stale' && strs(body.tools) && num(body.version)) {
      return { kind: 'stale', tools: body.tools, version: body.version, error: str(body.error) ? body.error : 'Someone else changed this list.' };
    }
  }
  if (!res.ok) throw await failureOf(res);
  const body = await res.json().catch(() => null) as { success?: unknown; tag?: unknown; tools?: unknown; version?: unknown } | null;
  if (body?.success !== true || !str(body.tag) || !strs(body.tools) || !num(body.version)) throw unreadable('tool_tags_set');
  return { kind: 'saved', tag: body.tag, tools: body.tools, version: body.version };
}

const STATUSES = new Set(['passed', 'not_passed', 'not_set_up', 'incomplete', 'not_checked', 'you_confirm']);
const EVIDENCE = new Set(['configuration', 'practice', 'record', 'owner_statement']);

/** A row: exactly the fields the Audit view and the review read. */
function isCheck(c: unknown): c is PackCheckResult {
  if (!obj(c)) return false;
  const a = c.agents;
  return str(c.id) && str(c.label) && STATUSES.has(c.status as string) && EVIDENCE.has(c.evidence as string)
    && (c.fix === null || str(c.fix)) && (c.reason === null || str(c.reason)) && (c.question === null || str(c.question))
    && Array.isArray(c.refs) && c.refs.every((r) => obj(r) && str(r.source) && str(r.cite) && (r.note === undefined || str(r.note)))
    && strs(c.limits)
    && (a === null || (obj(a) && strs(a.notPassed) && num(a.more)));
}

const AGENT_STATES = new Set(['registered', 'live', 'seen_only', 'retired', 'retired_calling']);

const nul = (v: unknown, ok: (v: unknown) => boolean) => v === null || ok(v);
const isoish = (v: unknown): v is string => str(v) && !Number.isNaN(Date.parse(v));

/**
 * Change detection's `changed` (engine Phase 3), read on its own: absent (an
 * older engine), off, or not a shape this build can show, it is null and
 * nothing new shows; it never fails the reply it came in.
 */
export function readChangeWatch(v: unknown): ChangeWatch | null {
  if (!obj(v)) return null;
  const nr = v.notRecorded;
  const ok = nul(v.changedAt, isoish) && nul(v.lastCheckedAt, isoish) && nul(v.notCheckedSince, isoish) && nul(v.notCheckedReason, str)
    && Array.isArray(v.reasons) && v.reasons.every((r) => obj(r) && str(r.reason) && isoish(r.firstSeenAt))
    && (nr === null || nr === undefined || (obj(nr) && isoish(nr.from) && isoish(nr.to)))
    && typeof v.toolsCompared === 'boolean';
  if (!ok) return null;
  return {
    changedAt: v.changedAt as string | null, reasons: (v.reasons as Array<{ reason: string; firstSeenAt: string }>).map((r) => ({ reason: r.reason, firstSeenAt: r.firstSeenAt })),
    lastCheckedAt: v.lastCheckedAt as string | null, notCheckedSince: v.notCheckedSince as string | null, notCheckedReason: (v.notCheckedReason as string | null) ?? null,
    notRecorded: obj(nr) ? { from: nr.from as string, to: nr.to as string } : null, toolsCompared: v.toolsCompared as boolean,
  };
}

const SIGNOFF_UNKNOWN = new Set(['timed_out', 'too_many', 'error']);
/** The engine sends at most this many exceptions (EXCEPTION_LIMITS.count). */
const MAX_EXCEPTIONS = 50;
/** A real UTC calendar day, YYYY-MM-DD: days are compared as text, so nothing else will do. */
const utcDay = (v: unknown): v is string => str(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const whole = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const id = (v: unknown): v is string => str(v) && v.length > 0;

/**
 * One agent's answer in the sign-off summary (engine concepts/signoff-summary.ts),
 * every field checked: null when it isn't one this build can rest a status on.
 * `practice`: the pack's practice row ids, which the evidence must list exactly
 * (none missing, none extra, none twice), each with a known status. `statements`:
 * how many owner-statement rows the pack has. A partial list is never "all done".
 */
export function readAgentSignoff(v: unknown, practice: readonly string[], statements: number): AgentSignoff | null {
  if (!obj(v)) return null;
  if (v.kind === 'none') return { kind: 'none' };
  if (v.kind === 'unsigned') return id(v.reviewId) ? { kind: 'unsigned', reviewId: v.reviewId } : null;
  if (v.kind === 'unknown') return SIGNOFF_UNKNOWN.has(v.reason as string) ? { kind: 'unknown', reason: v.reason as SignoffUnknownReason } : null;
  if (v.kind !== 'signed') return null;
  const { exceptions, evidence, reviewRequired: why } = v;
  const required = v.state === 'review_required';
  const ok = id(v.reviewId) && id(v.signoffId) && (v.signedAgentId === null || id(v.signedAgentId)) && id(v.packId) && whole(v.packVersion)
    && OUTCOMES.has(v.outcome as string) && (required || v.state === v.outcome)
    // Review required always comes with why; an outcome that stands comes with none.
    && strs(why) && why.every(id) && (why.length > 0) === required
    && isoish(v.signedAt) && str(v.signer) && (v.role === 'owner' || v.role === 'reviewer')
    && Array.isArray(exceptions) && exceptions.length <= MAX_EXCEPTIONS && exceptions.every((e) => obj(e) && id(e.rowId) && utcDay(e.endsOn))
    // The engine takes exceptions only with that outcome, and then at least one.
    && (exceptions.length > 0) === (v.outcome === 'approved_with_exceptions')
    && obj(evidence) && Array.isArray(evidence.practice)
    && evidence.practice.every((p) => obj(p) && id(p.rowId) && STATUSES.has(p.status as string))
    && evidence.practice.length === practice.length && new Set(evidence.practice.map((p) => (p as { rowId: string }).rowId)).size === practice.length
    && practice.every((rowId) => (evidence.practice as Array<{ rowId: string }>).some((p) => p.rowId === rowId))
    && obj(evidence.statements) && whole(evidence.statements.confirmed) && whole(evidence.statements.total)
    && evidence.statements.total === statements && evidence.statements.confirmed <= evidence.statements.total
    && (v.baselineSource === 'production' || v.baselineSource === 'practice')
    && (v.changed === null || readChangeWatch(v.changed) !== null);
  if (!ok) return null;
  const ev = evidence as AgentSignoffSigned['evidence'];
  return {
    kind: 'signed', reviewId: v.reviewId as string, signoffId: v.signoffId as string, signedAgentId: v.signedAgentId as string | null,
    packId: v.packId as string, packVersion: v.packVersion as number,
    outcome: v.outcome as AgentSignoffSigned['outcome'], state: v.state as AgentSignoffSigned['state'], reviewRequired: [...(why as string[])],
    signedAt: v.signedAt as string, signer: v.signer as string, role: v.role as AgentSignoffSigned['role'],
    exceptions: (exceptions as Array<{ rowId: string; endsOn: string }>).map((e) => ({ rowId: e.rowId, endsOn: e.endsOn })),
    evidence: { practice: ev.practice.map((p) => ({ rowId: p.rowId, status: p.status })), statements: { confirmed: ev.statements.confirmed, total: ev.statements.total } },
    baselineSource: v.baselineSource as AgentSignoffSigned['baselineSource'],
    changed: readChangeWatch(v.changed),
  };
}

/** A rule reference in the PackRef shape. */
const isRef = (r: unknown): r is PackRef => obj(r) && str(r.source) && str(r.cite) && (r.note === undefined || str(r.note));

/**
 * pack_status `pack.agentTypes` (spec compliance-per-agent-regulations §4.2):
 * every entry with string id, label and decision, string lists of areas and
 * recommended rows, and refs in the PackRef shape. Missing (an older engine)
 * or anything malformed reads as [], and the reply still loads.
 */
export function readAgentTypes(v: unknown): PackAgentType[] {
  if (!Array.isArray(v)) return [];
  const ok = v.every((t) => obj(t) && str(t.id) && str(t.label) && str(t.decision) && strs(t.areas) && strs(t.recommendedChecks)
    && Array.isArray(t.refs) && t.refs.every(isRef));
  if (!ok) return [];
  return v.map((t) => ({
    id: t.id, label: t.label, decision: t.decision, areas: [...t.areas], recommendedChecks: [...t.recommendedChecks],
    refs: t.refs.map((r: PackRef) => ({ source: r.source, cite: r.cite, ...(r.note !== undefined && { note: r.note }) })),
  }));
}

/** The pack's lines and the fleet's, read together so a written id is always one of the lines. */
function packLinesOf(pack: Record<string, unknown>, whereOn: boolean): { lines: PackLine[]; linesWritten: string[] | null; sources: Record<string, PackSource> } {
  const lines = readPackLines(pack.lines);
  // Each source's own lines, kept only as a list of text; the page doesn't read them, but nothing odd passes through.
  // Its `in` and `from` (where and from when it applies) are kept only with `whereAsOf` in the reply, and only in a shape this build reads (`in` is a place list like any other: "US" alone or listed places).
  const sources = Object.fromEntries(Object.entries(pack.sources as Record<string, Omit<PackSource, 'lines' | 'in' | 'from'> & { lines?: unknown; in?: unknown; from?: unknown }>).map(([k, { lines: l, in: places, from, ...s }]) => [k, {
    ...s, ...(strs(l) && { lines: [...l] }), ...(whereOn && readCodes(places) && { in: readCodes(places)! }), ...(whereOn && utcDay(from) && { from }),
  }]));
  return { lines, linesWritten: readLinesWritten(pack.linesWritten, lines), sources };
}

/**
 * One agent's `where` in a pack_status reply (regulations by agent spec 4.1), read on its own: null for anything this
 * build can't show (a place it doesn't list, a wrong shape), and nothing about where that agent operates shows.
 */
export function readAgentWhere(v: unknown): AgentWhere | null {
  if (!obj(v)) return null;
  const codes = v.codes === null ? null : readCodes(v.codes);
  if (v.codes !== null && !codes) return null;
  if (!strs(v.notHere) || !Array.isArray(v.notYet) || !v.notYet.every((n) => obj(n) && str(n.source) && utcDay(n.from))) return null;
  return { codes, notHere: [...v.notHere], notYet: (v.notYet as Array<{ source: string; from: string }>).map((n) => ({ source: n.source, from: n.from })) };
}

/** pack_status `whereSummary`, read on its own: null when missing or not whole counts. */
export function readWhereSummary(v: unknown): WhereSummary | null {
  if (!obj(v) || !whole(v.set) || !whole(v.notSet) || !obj(v.bySource) || !Object.values(v.bySource).every(whole)) return null;
  return { set: v.set, notSet: v.notSet, bySource: { ...(v.bySource as Record<string, number>) } };
}

/** pack_status `pack.lines`: [] when missing (an older engine) or malformed. */
export function readPackLines(v: unknown): PackLine[] {
  if (!Array.isArray(v) || !v.every((l) => obj(l) && str(l.id) && str(l.label))) return [];
  return v.map((l) => ({ id: l.id, label: l.label }));
}

/** pack_status `pack.linesWritten`: the ids among `lines`, or null (not set, missing or malformed). */
export function readLinesWritten(v: unknown, lines: PackLine[]): string[] | null {
  if (!strs(v) || v.length === 0) return null;
  const ids = new Set(lines.map((l) => l.id));
  return v.every((id) => ids.has(id)) ? [...v] : null;
}

/** A pack's lines wording, or null for the usual words: anything but two short strings reads as unset. */
export function readLinesTitle(v: unknown): PackLinesTitle | null {
  return obj(v) && str(v.short) && str(v.dialog) && v.short.trim() && v.dialog.trim() && v.short.length <= 60 && v.dialog.length <= 120
    ? { short: v.short, dialog: v.dialog } : null;
}

/** `counselReviewedOn` as sent: a day, null (a draft), or undefined when absent or unreadable (nothing is said). */
export function readCounselReviewedOn(v: unknown): CounselReviewedOn {
  return v === null ? null : utcDay(v) ? v : undefined;
}

/** A sign-off's saved rows, counted; null when they aren't the three lists of rows this build reads. */
export function readSignoffCoverage(v: unknown): SignoffCoverage | null {
  if (!obj(v)) return null;
  const lists = [v.practice, v.settings ?? [], v.statements];
  if (!lists.every((l) => Array.isArray(l) && l.every((x) => obj(x) && STATUSES.has(x.status as string)))) return null;
  const all = (lists as Array<Array<{ status: string }>>).flat();
  const n = (st: string) => all.filter((x) => x.status === st).length;
  return { total: all.length, passed: n('passed'), incomplete: n('incomplete'), notChecked: n('not_checked') };
}

/**
 * Whether a pack_status reply is one this build can show: exactly the fields
 * the Audit view and the review read are checked, no more and no fewer.
 * Anything else is "couldn't load". What the agent status rests on (each
 * agent's sign-off summary, the scope flags) is read on its own: unreadable,
 * it is "unknown" or "not certain" for that agent or flag, and the reply still loads.
 */
export function readPackStatus(r: unknown): PackStatusResult | null {
  if (!obj(r)) return null;
  const { pack, scope, questions, agents, checks, tagged } = r as Record<string, unknown>;
  const ok = str(r.fleetId)
    && obj(pack) && str(pack.id) && str(pack.name)
    && obj(pack.sources) && Object.values(pack.sources).every((v) => obj(v) && str(v.name))
    && obj(scope) && num(scope.evaluated) && typeof scope.gapsFound === 'boolean' && str(scope.contacts)
    && Array.isArray(questions) && questions.every((q) => obj(q) && str(q.id) && str(q.label)
      && (q.agents === null || (obj(q.agents) && num(q.agents.evaluated) && num(q.agents.allPassed))))
    && obj(agents) && Array.isArray(agents.items) && agents.items.every((a) => obj(a) && str(a.agentId)
      && (a.name === null || str(a.name)) && AGENT_STATES.has(a.state as string) && typeof a.stateCertain === 'boolean'
      && obj(a.rows) && ['available', 'passed', 'notPassed', 'notSetUp', 'incomplete', 'later'].every((k) => num((a.rows as Record<string, unknown>)[k])))
    && Array.isArray(checks) && checks.every(isCheck)
    && Array.isArray(tagged) && tagged.every((t) => obj(t) && str(t.tool));
  if (!ok) return null;
  const read = r as unknown as PackStatusResult;
  // The flags the agent status rules rest on (sidebar and Readiness build spec Rev 8, 9.3): missing or the wrong type is
  // "not certain", never the good value, and never fails the reply.
  const bool = (v: unknown): v is boolean => typeof v === 'boolean';
  const flags: PackStatusFlags = {
    signoff: obj(r.stages) && r.stages.signoff === true,
    recordingOn: bool(scope.recordingOn) ? scope.recordingOn : null,
    agentsMayBeMissing: scope.gapsFound !== false || scope.scanLimitHit !== false || scope.scanTimedOut !== false,
    lookbackDays: obj(scope.window) && Number.isInteger(scope.window.days) && (scope.window.days as number) > 0 ? scope.window.days as number : null,
  };
  const rowIds = (evidence: PackEvidence) => read.checks.filter((c) => c.evidence === evidence).map((c) => c.id);
  const practice = rowIds('practice');
  const statements = rowIds('owner_statement').length;
  // An engine before the summary (or one not asked) sends none: null for every agent. With it, an answer that can't be read is that agent's alone.
  const signoffOf = (v: unknown): AgentSignoff | null => (flags.signoff ? readAgentSignoff(v, practice, statements) ?? { kind: 'unknown', reason: 'unreadable' } : null);
  // Where agents operate (regulations by agent spec 4.1): shown only when the reply names the day it judged dates against.
  // Without it (an older engine, the feature off) nothing about places or dates is kept, whatever else the reply carries.
  const whereAsOf = utcDay(r.whereAsOf) ? r.whereAsOf : null;
  const items = read.agents.items.map((a) => ({
    ...a, notPassed: strs(a.notPassed) ? a.notPassed : [], notSetUp: strs(a.notSetUp) ? a.notSetUp : [],
    signoff: signoffOf(a.signoff), changed: readChangeWatch(a.changed), where: whereAsOf ? readAgentWhere(a.where) : null,
  }));
  return {
    // examExport: only a false hides the export; missing or another type (an older engine) shows it, as before.
    ...read, pack: { ...read.pack, agentTypes: readAgentTypes(pack.agentTypes), ...packLinesOf(pack, whereAsOf !== null), examExport: pack.examExport !== false,
      linesTitle: readLinesTitle(pack.linesTitle), counselReviewedOn: readCounselReviewedOn(pack.counselReviewedOn) }, agents: { ...read.agents, items }, flags,
    whereAsOf, whereSummary: whereAsOf ? readWhereSummary(r.whereSummary) : null,
    signoffAsOf: flags.signoff && isoish(r.signoffAsOf) ? r.signoffAsOf : null,
    signoffComplete: flags.signoff && r.signoffComplete === true && items.every((a) => a.signoff?.kind !== 'unknown'),
  };
}

/**
 * pack_status: the engine's answer for every evaluated agent, or one
 * (`agentId`). Called from the dashboard's server only (lib/pack-actions.ts),
 * which sends the agents whose contact is no longer eligible and the service secret. An
 * unreadable reply throws.
 */
export async function packStatus(
  fleetId: string, packId: string, opts: { agentId?: string; ineligibleContacts?: string[]; includeSignoff?: boolean }, key?: string, post?: PostOptions,
): Promise<PackStatusResult> {
  const res = await apiCall<unknown>({
    action: 'pack_status', fleet_id: fleetId, pack_id: packId,
    ...(opts.agentId !== undefined && { agent_id: opts.agentId }), ...(opts.ineligibleContacts && { ineligible_contacts: opts.ineligibleContacts }),
    // Each agent's sign-off summary, only where a status is shown: the engine does the extra reads only when asked, and an older one ignores it.
    ...(opts.includeSignoff === true && { include_signoff: true }),
  }, key, post);
  const read = readPackStatus(res);
  if (!read) throw unreadable('pack_status');
  return read;
}


// -- Where an agent operates (regulations by agent spec Rev 1.4, section 4) --
//
// Owner only, through the BFF, on the plan. An engine without the actions
// answers "Unknown action" (isUnknownAction); one with them off for the
// fleet, 404 not_available. The panel hides for both.

const placesOrNull = (v: unknown): v is string[] | null => v === null || readCodes(v) !== null;

/** Where one agent operates, as stored: no entry reads as not set (`codes` null, `version` 0). */
export async function agentJurisdictionsGet(fleetId: string, agentId: string): Promise<AgentPlaces> {
  const r = await apiCall<unknown>({ action: 'agent_jurisdictions_get', fleet_id: fleetId, agent_id: agentId });
  if (!obj(r) || r.fleetId !== fleetId || !Array.isArray(r.agents)) throw unreadable('agent_jurisdictions_get');
  const mine = r.agents.find((a) => obj(a) && a.agentId === agentId) as Record<string, unknown> | undefined;
  if (!mine) return { agentId, codes: null, version: 0 };
  // The engine lists only agents with places set, and a clear answers version 0 (which agentJurisdictionsSet keeps).
  // Should an entry ever come with codes null, it is read as not set at the version it carries, never as a failure.
  const codes = mine.codes === null ? null : readCodes(mine.codes);
  if ((mine.codes !== null && !codes) || !whole(mine.version)) throw unreadable('agent_jurisdictions_get');
  return { agentId, codes, version: mine.version };
}

/**
 * Sets where one agent operates: "US" alone or a list of places; null clears it. `baseVersion` is the version it
 * was read at (0 when nothing is set). A list someone else changed since comes back `stale` with theirs when the
 * engine sends it; nothing is overwritten. The same list sent again succeeds and changes nothing.
 */
export async function agentJurisdictionsSet(fleetId: string, agentId: string, codes: string[] | null, baseVersion: number): Promise<AgentPlacesSetResult> {
  const res = await postRaw({ action: 'agent_jurisdictions_set', fleet_id: fleetId, agent_id: agentId, codes, base_version: baseVersion });
  if (res.status === 409) {
    const body = await res.clone().json().catch(() => null) as { reason?: unknown; codes?: unknown; version?: unknown } | null;
    if (body?.reason === 'stale') return { kind: 'stale', stored: placesOrNull(body.codes) && whole(body.version) ? { codes: body.codes === null ? null : readCodes(body.codes), version: body.version } : null };
  }
  if (!res.ok) throw await failureOf(res);
  const body = await res.json().catch(() => null) as { success?: unknown; codes?: unknown; version?: unknown } | null;
  // A cleared entry has no row, so the engine may send no version for it: 0, as for one never set.
  const version = body?.codes === null && body.version === undefined ? 0 : body?.version;
  if (body?.success !== true || !placesOrNull(body.codes) || !whole(version)) throw unreadable('agent_jurisdictions_set');
  return { kind: 'saved', codes: body.codes === null ? null : readCodes(body.codes), version };
}


// -- Reviews and sign-off (build spec Rev 10, Phase 2) --
//
// Dashboard only: the browser sends these through the BFF, which adds the
// service secret for the fleet's owner, or takes a reviewer's path for the
// reads and sign-off (REVIEWER_ACTIONS). For review_get and review_signoff the
// BFF also adds the contacts the engine judges the contact row on; nothing
// about contacts is taken from the browser. Replies are checked for exactly
// the fields the pages read: anything else is "couldn't load".

const REVIEW_STATES = new Set(['not_signed_off', 'approved', 'approved_with_exceptions', 'not_approved', 'review_required']);
const OUTCOMES = new Set(['approved', 'approved_with_exceptions', 'not_approved']);

function isReview(r: unknown): r is Review {
  if (!obj(r) || !obj(r.run) || !obj(r.evidence)) return false;
  return str(r.id) && str(r.fleetId) && str(r.createdAt) && str(r.packId) && num(r.packVersion) && str(r.agentType)
    && str(r.practiceRunId) && str(r.practiceAgentId) && (r.origin === 'sandbox' || r.origin === 'production')
    && nul(r.agentId, str) && nul(r.linkedAt, str) && str(r.run.endedAt) && str(r.run.validUntil) && nul(r.run.adapterKind, str);
}

function isStanding(r: Record<string, unknown>): boolean {
  return REVIEW_STATES.has(r.state as string) && strs(r.reviewRequired);
}

function isReviewRow(r: unknown): r is ReviewRowResult {
  return obj(r) && str(r.id) && str(r.label) && STATUSES.has(r.status as string)
    && (r.evidence === 'practice' || r.evidence === 'configuration' || r.evidence === 'owner_statement')
    && nul(r.question, str) && nul(r.reason, str) && nul(r.fix, str);
}

function isSignoff(s: unknown): s is ReviewSignoff {
  return obj(s) && str(s.id) && OUTCOMES.has(s.outcome as string) && str(s.signer) && (s.role === 'owner' || s.role === 'reviewer')
    && str(s.signedAt) && num(s.packVersion) && nul(s.agentId, str) && (s.ownerStatement === null || typeof s.ownerStatement === 'boolean')
    && Array.isArray(s.exceptions) && s.exceptions.every((e) => obj(e) && str(e.rowId) && str(e.reason) && str(e.owner) && str(e.endsOn));
}

/** The fleet's newest reviews, each with its state and latest sign-off. The owner's or a reviewer's. */
export async function reviewsList(fleetId: string): Promise<ReviewsListResult> {
  const r = await apiCall<unknown>({ action: 'reviews_list', fleet_id: fleetId });
  const ok = obj(r) && r.fleetId === fleetId && Array.isArray(r.reviews)
    && r.reviews.every((x) => isReview(x) && isStanding(x as unknown as Record<string, unknown>)
      && nul((x as unknown as Record<string, unknown>).latest, (l) => obj(l) && OUTCOMES.has(l.outcome as string) && str(l.signer) && str(l.signedAt)));
  if (!ok) throw unreadable('reviews_list');
  return r as unknown as ReviewsListResult;
}

/** Whether a review_get reply is one this build can show. */
export function readReviewDetail(r: unknown): ReviewDetail | null {
  if (!obj(r) || !obj(r.rows)) return null;
  const rows = r.rows;
  const ok = isReview(r.review) && isStanding(r)
    && Array.isArray(rows.practice) && rows.practice.every(isReviewRow)
    && (rows.settings === null || (Array.isArray(rows.settings) && rows.settings.every(isReviewRow)))
    && Array.isArray(rows.statements) && rows.statements.every(isReviewRow)
    && Array.isArray(r.signoffs) && r.signoffs.every(isSignoff);
  if (!ok) return null;
  const read = r as unknown as ReviewDetail;
  return {
    ...read, changed: readChangeWatch(r.changed), counselReviewedOn: readCounselReviewedOn(r.counselReviewedOn),
    signoffs: read.signoffs.map((s) => ({ ...s, coverage: readSignoffCoverage((s as unknown as Record<string, unknown>).rows) })),
  };
}

/** One review in full: its state, rows and sign-off history. The owner's or a reviewer's. */
export async function reviewGet(fleetId: string, reviewId: string): Promise<ReviewDetail> {
  const read = readReviewDetail(await apiCall<unknown>({ action: 'review_get', fleet_id: fleetId, review_id: reviewId }));
  if (!read || read.review.fleetId !== fleetId || read.review.id !== reviewId) throw unreadable('review_get');
  return read;
}

/** A review of one finished industry test. The owner's. The same run gives the same review (`created` false). */
export async function reviewCreate(fleetId: string, practiceRunId: string): Promise<{ review: Review; created: boolean }> {
  const r = await apiCall<{ success?: unknown; created?: unknown; review?: unknown }>({ action: 'review_create', fleet_id: fleetId, practice_run_id: practiceRunId });
  if (r?.success !== true || typeof r.created !== 'boolean' || !isReview(r.review)) throw unreadable('review_create');
  return { review: r.review, created: r.created };
}

/** Links a review to a production agent the fleet expects, by its id (never by name). The owner's. */
export async function reviewLink(fleetId: string, reviewId: string, agentId: string): Promise<Review> {
  const r = await apiCall<{ success?: unknown; review?: unknown }>({ action: 'review_link', fleet_id: fleetId, review_id: reviewId, agent_id: agentId });
  if (r?.success !== true || !isReview(r.review)) throw unreadable('review_link');
  return r.review;
}

const FOOTPRINT_GUARDS: ReadonlySet<string> = new Set(['blocked', 'send_limited']);
const FOOTPRINT_TAGS: ReadonlySet<string> = new Set(['needs_person']);
const stringOrNull = (v: unknown) => v === null || str(v);
const SEEN_PLACE_MAX = 80;
const SEEN_PLACES_MAX = 20;
/**
 * A tool's `seen` as this build shows it, or null for one it can't: a wrong
 * shape, or a place that is empty, too long, or carries a control, zero-width
 * or bidirectional character. At most 20 places, a repeated one kept once.
 * The same object when nothing had to change.
 */
function readSeen(v: unknown): FootprintSeen | null {
  if (!obj(v) || typeof v.cut !== 'boolean' || !Number.isSafeInteger(v.notRead) || (v.notRead as number) < 0 || !Array.isArray(v.places)) return null;
  const ok = v.places.every((p) => obj(p) && str(p.place) && p.place.trim() !== '' && p.place.length <= SEEN_PLACE_MAX && !cleanToolName(p.place).changed && str(p.lastSeen));
  if (!ok) return null;
  const seen = v as unknown as FootprintSeen;
  const names = new Set<string>();
  const places = seen.places.filter((p) => !names.has(p.place) && !!names.add(p.place)).slice(0, SEEN_PLACES_MAX);
  return places.length === seen.places.length ? seen : { ...seen, places };
}

const DATA_KINDS: ReadonlySet<string> = new Set(['key', 'email', 'card', 'vin']);
const DATA_WAYS: ReadonlySet<string> = new Set(['sent', 'back']);
/** At most each kind each way. */
const DATA_KINDS_MAX = 8;
const count0 = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
/**
 * A tool's `data` as this build shows it, or null for one it can't: a wrong
 * shape, an unknown kind or way, a date that doesn't read, more than 8 kinds,
 * or a kind repeated the same way.
 */
function readData(v: unknown): FootprintData | null {
  if (!obj(v) || typeof v.cut !== 'boolean' || !obj(v.notRead) || !count0(v.notRead.sent) || !count0(v.notRead.back)) return null;
  if (!Array.isArray(v.kinds) || v.kinds.length > DATA_KINDS_MAX) return null;
  const pairs = new Set<string>();
  const ok = v.kinds.every((k) => obj(k) && DATA_KINDS.has(k.kind as string) && DATA_WAYS.has(k.way as string)
    && str(k.lastSeen) && !Number.isNaN(Date.parse(k.lastSeen)) && !pairs.has(`${k.kind}/${k.way}`) && !!pairs.add(`${k.kind}/${k.way}`));
  return ok ? v as unknown as FootprintData : null;
}

/** Whether an agent_footprint reply is one this build can show. */
export function readFootprint(r: unknown): AgentFootprint | null {
  if (!obj(r) || !str(r.fleetId) || !str(r.agentId) || !str(r.asOf)) return null;
  const { window: w, calls: c, incomplete: inc } = r;
  if (!obj(w) || !num(w.days) || !num(w.calls) || !num(w.toolsPerCall) || !obj(c) || !num(c.read) || typeof c.limitHit !== 'boolean' || !stringOrNull(c.first) || !stringOrNull(c.last)) return null;
  if (!obj(inc) || !num(inc.unknownToolCalls) || typeof inc.recordingOff !== 'boolean') return null;
  if (typeof r.mayBeIncomplete !== 'boolean' || typeof r.rulesOn !== 'boolean') return null;
  if (typeof r.modelsCut !== 'boolean' || typeof r.toolsCut !== 'boolean' || typeof r.destinationsCut !== 'boolean') return null;
  const models = Array.isArray(r.models) && r.models.every((m) => obj(m) && str(m.provider) && stringOrNull(m.requested) && stringOrNull(m.answered) && num(m.calls) && str(m.firstSeen) && str(m.lastSeen));
  const tools = Array.isArray(r.tools) && r.tools.every((t) => obj(t) && str(t.name) && num(t.offered) && num(t.requested) && typeof t.providerRun === 'boolean'
    && str(t.firstSeen) && str(t.lastSeen) && Array.isArray(t.guards) && t.guards.every((g) => FOOTPRINT_GUARDS.has(g as string))
    && Array.isArray(t.tags) && t.tags.every((g) => FOOTPRINT_TAGS.has(g as string)));
  const places = Array.isArray(r.destinations) && r.destinations.every((d) => obj(d) && str(d.domain) && str(d.tool) && str(d.firstSeen) && str(d.lastSeen));
  // Absent (a reviewer's read, an older engine) is fine and stays absent; present, it must be a whole count.
  if (Object.hasOwn(r, 'destinationsElsewhere') && !(Number.isSafeInteger(r.destinationsElsewhere) && (r.destinationsElsewhere as number) >= 0)) return null;
  if (!(models && tools && places)) return null;
  const read = r as unknown as AgentFootprint;
  // A tool's `seen` and `data` are hints: one this build can't read is dropped (it then reads as not available), and the footprint still shows.
  let changed = false;
  const hintTools = read.tools.map((t) => {
    let out: AgentFootprint['tools'][number] = t;
    if (Object.hasOwn(t, 'seen')) {
      const seen = readSeen(t.seen);
      if (!seen || seen !== t.seen) {
        const { seen: _was, ...rest } = out;
        out = seen ? { ...rest, seen } : rest;
      }
    }
    if (Object.hasOwn(t, 'data') && !readData(t.data)) {
      const { data: _was, ...rest } = out;
      out = rest;
    }
    if (out !== t) changed = true;
    return out;
  });
  return changed ? { ...read, tools: hintTools } : read;
}

/**
 * One agent's footprint, as WhiteRoom saw it. The owner's; a reviewer's only
 * with the id of a review linked to that agent (the engine checks the link).
 * An engine without the action answers "Unknown action" (isUnknownAction).
 */
export async function agentFootprint(fleetId: string, agentId: string, reviewId?: string): Promise<AgentFootprint> {
  const read = readFootprint(await apiCall<unknown>({ action: 'agent_footprint', fleet_id: fleetId, agent_id: agentId, ...(reviewId && { review_id: reviewId }) }));
  if (!read || read.fleetId !== fleetId || read.agentId !== agentId) throw unreadable('agent_footprint');
  if (!reviewId) return read;
  // A read that names a review is a reviewer's: the engine sends them no count of other agents' places, and none is kept here either.
  // The same for the places a tool was asked to use and the kinds of data seen: the owner's only.
  const forReviewer = { ...read, tools: read.tools.map((t) => { if (!Object.hasOwn(t, 'seen') && !Object.hasOwn(t, 'data')) return t; const { seen: _owners, data: _ownersData, ...rest } = t; return rest; }) };
  delete forReviewer.destinationsElsewhere;
  return forReviewer;
}

/** Most agents one agent_footprints call takes (the engine's cap). */
export const FOOTPRINTS_MAX = 25;

/**
 * The owner's footprint for up to FOOTPRINTS_MAX agents in one call: one entry per id asked, in that order. An
 * entry the engine marked failed, one this build can't show, or one that names another fleet or agent is an error
 * marker for the agent asked. Null from an engine without the action. Not a reviewer's: theirs is agentFootprint.
 */
export async function agentFootprints(fleetId: string, agentIds: string[]): Promise<AgentFootprintsResult | null> {
  const r = await batchRead<unknown>({ action: 'agent_footprints', fleet_id: fleetId, agent_ids: agentIds });
  if (r === null) return null;
  if (!obj(r) || r.fleetId !== fleetId || !Array.isArray(r.footprints)) throw unreadable('agent_footprints');
  const entries = r.footprints as unknown[];
  return {
    fleetId,
    footprints: agentIds.map((agentId, i) => {
      const read = readFootprint(entries[i]);
      return read && read.fleetId === fleetId && read.agentId === agentId ? read : { agentId, error: 'The footprint couldn’t be read. Try again.' };
    }),
  };
}

/**
 * Asks the engine to record the agent's register entry in the audit trail
 * (agent_register_noted, Phase 4). Owner only, through the BFF, which sends
 * the hash stored with the entry. An engine without the action answers
 * "Unknown action" (isUnknownAction); the save itself already stands.
 */
export async function agentRegisterNoted(fleetId: string, agentId: string): Promise<void> {
  const r = await apiCall<{ success?: unknown; error?: unknown }>({ action: 'agent_register_noted', fleet_id: fleetId, agent_id: agentId });
  if (!r || typeof r !== 'object' || r.error || r.success === false) throw unreadable('agent_register_noted');
}

/**
 * The BFF waits up to 40 s for the engine on pack_export, but only after its
 * own checks (sign-in, owner, plan, the register read). The browser's wait
 * starts before all of that, so it allows 15 s more: the BFF's answer arrives first.
 */
const PACK_EXPORT_BROWSER_MS = 55_000;

/**
 * The signed exam export (pack_export, Phase 4). Owner only, through the BFF,
 * which sends the register entries it holds. `file` is the reply exactly as
 * the engine signed it, to save unchanged; `signed` is the same reply read;
 * `leftOut` names registers the export couldn't include (the BFF's header).
 * A refusal comes back as words to show (exportRefusal), never thrown.
 */
export async function packExport(fleetId: string, packId: string): Promise<{ ok: true; file: string; signed: SignedExport; signature: Exclude<SignatureCheck, 'bad'>; leftOut: LeftOut | null } | ({ ok: false } & ExportRefusal)> {
  let res: Response;
  try {
    res = await postRaw({ action: 'pack_export', fleet_id: fleetId, pack_id: packId }, undefined, { timeoutMs: PACK_EXPORT_BROWSER_MS });
  } catch {
    return { ok: false, ...exportRefusal(0, null) };
  }
  let file: string;
  try {
    file = await res.text();
  } catch {
    return { ok: false, ...exportRefusal(0, null) };
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(file); } catch { /* read as a failure below */ }
  if (!res.ok) return { ok: false, ...exportRefusal(res.status, parsed) };
  const signed = readSignedExport(parsed);
  if (!signed || signed.export.fleetId !== fleetId || signed.export.pack.id !== packId) return { ok: false, ...exportRefusal(0, null) };
  // The signature covers { kind, schema, ...export, signedAt }. An export that names its own kind, schema or signedAt is refused, as the engine refuses to sign one.
  const exp = signed.export as unknown as Record<string, unknown>;
  // The kind and schema are this build's own, never the file's: nothing else WhiteRoom signs can stand in for an exam export.
  const signature: SignatureCheck = 'kind' in exp || 'schema' in exp || 'signedAt' in exp ? 'bad'
    : await checkSignature({ kind: 'industry_export', schema: 1, ...exp, signedAt: signed.signature.signedAt }, signed.signature, await trustedSigningKeys(fleetId));
  if (signature === 'bad') return { ok: false, reason: 'bad_signature', text: BAD_SIGNATURE_TEXT };
  return { ok: true, file, signed, signature, leftOut: leftOutOf(res.headers.get(LEFT_OUT_HEADER)) };
}

// -- Evidence for a framework (SOC 2 evidence spec Rev 1.4.1) --
//
// All five go through the BFF: the owner's, and for evidence_get and
// evidence_review a reviewer's. A refusal throws with the engine's code
// (WhiteRoomApiError.code) and its own words (.reason).

/** A framework's evidence for the fleet; with `criterion`, that request in full too. */
export async function evidenceGet(fleetId: string, framework: string, criterion?: string): Promise<EvidenceView> {
  const view = readEvidence(await apiCall<unknown>({ action: 'evidence_get', fleet_id: fleetId, framework, ...(criterion && { criterion }) }), fleetId);
  if (!view || (criterion !== undefined && view.request?.id !== criterion)) throw unreadable('evidence_get');
  return view;
}

/** What a scope save sends: the body, the agents left out, and the revision and agent list it was edited from. */
export interface EvidenceScopeInput {
  baseRev: number; agentsHash: string; body: EvidenceScopeBody; out: Array<{ id: string; reason: string }>; status: 'draft' | 'on' | 'off';
  /** The engine takes agents that share a reason as one entry (it says its limits): a long list is sent that way. */
  grouped?: boolean;
}

/** Saves a scope revision. Owner only. The same scope again saves nothing and is no error. */
export async function evidenceScopeSave(fleetId: string, framework: string, input: EvidenceScopeInput): Promise<void> {
  const b = input.body;
  const r = await apiCall<{ success?: unknown; changed?: unknown; rev?: unknown }>({
    action: 'evidence_scope_save', fleet_id: fleetId, framework, base_rev: input.baseRev, agents_hash: input.agentsHash, status: input.status, out: input.grouped ? groupedOut(input.out) : input.out,
    scope: { system_name: b.systemName, service: b.service, target_date: b.targetDate, providers: b.providers, own_requests: b.ownRequests, review_days: b.reviewDays, not_applicable: b.notApplicable },
  });
  if (r?.success !== true || typeof r.changed !== 'boolean' || !num(r.rev)) throw unreadable('evidence_scope_save');
}

/** Saves a new version of a request's control. Owner only. */
export async function evidenceControlSave(fleetId: string, framework: string, criterion: string, baseVersion: number, c: EvidenceControl['body']): Promise<void> {
  const r = await apiCall<{ success?: unknown; version?: unknown }>({
    action: 'evidence_control_save', fleet_id: fleetId, framework, criterion, base_version: baseVersion,
    description: c.description, frequency: c.frequency, owner: c.owner, due_date: c.dueDate, relies_on: c.reliesOn, refs: c.refs,
  });
  if (r?.success !== true || !num(r.version)) throw unreadable('evidence_control_save');
}

/** A reviewer's decision on a request as evidence_get showed it. Refused (409 changed) when anything it was made on moved. */
export async function evidenceReview(fleetId: string, framework: string, seen: Pick<EvidenceRequestDetail, 'id' | 'controlVersion' | 'factsDigest' | 'lastDecisionId'>, outcome: 'accepted' | 'returned', reason?: string): Promise<void> {
  const r = await apiCall<{ success?: unknown }>({
    action: 'evidence_review', fleet_id: fleetId, framework, criterion: seen.id, control_version: seen.controlVersion, facts_digest: seen.factsDigest, outcome,
    // Left out when the request has no decision: the BFF forwards a reviewer's fields by type, and null has none.
    ...(seen.lastDecisionId !== null && { last_decision_id: seen.lastDecisionId }), ...(reason && { reason }),
  });
  if (r?.success !== true) throw unreadable('evidence_review');
}

/**
 * The signed evidence packet (evidence_export). Owner only. `file` is the
 * reply exactly as the engine signed it, to save unchanged. The signature is
 * checked under the packet's own kind, so nothing else WhiteRoom signs can
 * stand in for one. A refusal comes back as words to show, never thrown.
 */
export async function evidenceExport(fleetId: string, framework: string, scopeRev: number): Promise<{ ok: true; file: string; signed: SignedPacket; signature: Exclude<SignatureCheck, 'bad'> } | { ok: false; reason: string; text: string }> {
  let res: Response;
  let file: string;
  try {
    res = await postRaw({ action: EVIDENCE_EXPORT, fleet_id: fleetId, framework, scope_rev: scopeRev }, undefined, { timeoutMs: PACK_EXPORT_BROWSER_MS });
    file = await res.text();
  } catch {
    return { ok: false, ...packetRefusal(0, null) };
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(file); } catch { /* read as a failure below */ }
  if (!res.ok) return { ok: false, ...packetRefusal(res.status, parsed) };
  const signed = readSignedPacket(parsed);
  // A signed packet for another fleet, framework or scope revision than the one asked isn't this download.
  const m = signed?.export.manifest;
  if (!signed || m?.fleetId !== fleetId || m.scopeRev !== scopeRev || signed.export.framework.id !== framework) return { ok: false, ...packetRefusal(0, null) };
  const exp = signed.export as unknown as Record<string, unknown>;
  const signature: SignatureCheck = 'kind' in exp || 'schema' in exp || 'signedAt' in exp ? 'bad'
    : await checkSignature({ kind: PACKET_KIND, schema: PACKET_SCHEMA, ...exp, signedAt: signed.signature.signedAt }, signed.signature, await trustedSigningKeys(fleetId));
  if (signature === 'bad') return { ok: false, reason: 'bad_signature', text: BAD_PACKET_SIGNATURE };
  return { ok: true, file, signed, signature };
}

/** Signs a review off as the signed-in person. The engine recomputes the rows and may refuse (rows_not_passed, exception_missing…). */
export async function reviewSignoff(fleetId: string, reviewId: string, input: ReviewSignoffInput): Promise<{ state: ReviewState; signoff: ReviewSignoff }> {
  const r = await apiCall<{ success?: unknown; state?: unknown; signoff?: unknown }>({ action: 'review_signoff', fleet_id: fleetId, review_id: reviewId, ...input });
  if (r?.success !== true || !REVIEW_STATES.has(r.state as string) || !isSignoff(r.signoff)) throw unreadable('review_signoff');
  return { state: r.state as ReviewState, signoff: r.signoff };
}

// -- Compliance events on Audit trail (Rev 8, section 6) --

/** Each listed type and the detail fields kept for it, with their kinds: nothing else from a reply reaches the page. */
const COMPLIANCE_FIELDS: Record<ComplianceEvent['type'], Record<string, (v: unknown) => boolean>> = {
  // packVersion is the pack's whole-number version (engine packs.ts `version: number`), as review_get and packs_get send it.
  agent_signed_off: { agentId: str, reviewId: str, outcome: str, packId: str, packVersion: (v) => Number.isSafeInteger(v), by: str, role: str },
  review_change_found: { agentId: str, reviewId: str, signoffId: str, reasons: strs },
  agent_register_changed: { agentId: str, registerHash: str, by: str },
  // Where an agent operates changed (regulations by agent spec 3.3): the places added and removed, as lists of text.
  agent_jurisdictions_changed: { agentId: str, added: strs, removed: strs, by: str },
};
/** A time the engine sent: kept as the string it came as (microseconds and all), only checked to be one. */
const isTime = (v: unknown): v is string => str(v) && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isCursor = (v: unknown): v is ComplianceCursor => obj(v) && isTime(v.time) && Number.isSafeInteger(v.seq);

/**
 * Whether a compliance_events reply is one this build can show. An event of a
 * type this build doesn't list is dropped; any other odd shape (a missing
 * time or seq, a detail of the wrong kind, a bad cursor) makes the whole page
 * unreadable (null), never a partial or empty list.
 */
export function readComplianceEvents(r: unknown): ComplianceEventsPage | null {
  if (!obj(r) || !str(r.fleetId) || !Array.isArray(r.events) || typeof r.reachedStart !== 'boolean' || typeof r.hasLegacyEvents !== 'boolean') return null;
  if (r.nextCursor !== null && !isCursor(r.nextCursor)) return null;
  const events: ComplianceEvent[] = [];
  for (const e of r.events) {
    if (!obj(e) || !str(e.type)) return null;
    if (!Object.hasOwn(COMPLIANCE_FIELDS, e.type)) continue;
    const type = e.type as ComplianceEvent['type'];
    if (!isCursor(e) || !obj(e.details)) return null;
    const out: ComplianceEvent = { type, time: e.time as string, seq: e.seq as number };
    for (const [f, ok] of Object.entries(COMPLIANCE_FIELDS[type])) {
      const v = e.details[f];
      if (v === undefined || v === null) continue;
      if (!ok(v)) return null;
      (out as unknown as Record<string, unknown>)[f] = v;
    }
    events.push(out);
  }
  const next = r.nextCursor === null ? null : { time: r.nextCursor.time, seq: r.nextCursor.seq };
  return { fleetId: r.fleetId, events, nextCursor: next, reachedStart: r.reachedStart, hasLegacyEvents: r.hasLegacyEvents };
}

/**
 * One page of the fleet's compliance events, newest first, from `cursor` (the
 * engine's nextCursor, sent back exactly as it came) or the newest. Owner
 * only, through the BFF, on the plan. An engine without the action answers
 * "Unknown action" (isUnknownAction); a fleet without compliance checks, 404 not_available.
 */
export async function complianceEvents(fleetId: string, cursor?: ComplianceCursor): Promise<ComplianceEventsPage> {
  const read = readComplianceEvents(await apiCall<unknown>({ action: 'compliance_events', fleet_id: fleetId, ...(cursor && { cursor: { time: cursor.time, seq: cursor.seq } }) }));
  if (!read || read.fleetId !== fleetId) throw unreadable('compliance_events');
  return read;
}

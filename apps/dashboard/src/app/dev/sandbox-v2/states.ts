import type { SandboxHomePreview } from '@/components/sandbox/v2/SandboxHome';
import type { SandboxRulesPreview } from '@/components/sandbox/v2/SandboxRules';
import type { SandboxChecksPreview } from '@/components/sandbox/v2/SandboxChecks';
import { CHECK_IDS, CHECK_NAMES, type CheckId, type CheckRule, type CheckStage, type CheckStatus, type RuleProbe } from '@/lib/sandbox/checks';
import { previewReadyMade } from '@/lib/sandbox/rules';
import { ENGINE_RESTARTED_SENTENCE } from '@/lib/sandbox/check-report';
import type { PracticeRun } from '@/lib/sandbox/practice/types';
import type { GovernanceRule } from '@/lib/whiteroom/types';
import { FREE_PAUSED_LINE, SAMPLE_BUDGET_LINE, SANDBOX_BUSY_LINE, sampleLimitLine } from '@/lib/sandbox/refusals';
import type { SandboxPlanView } from '@/lib/sandbox/plan-view';

// /dev/sandbox-v2 sample states. Keys are placeholders, never real ones.
const NOW = Date.parse('2026-10-29T15:00:00Z');
const DAY = 86_400_000;
const KEY = { prefix: 'sk-wr-0123456789abcdef...', provider: 'anthropic', keyHint: 'AbCd' };
const connected = (lastCallAt: string | null) => ({
  exists: true as const,
  sandboxFleetId: SANDBOX_ID,
  createdAt: new Date(NOW - 2 * DAY).toISOString(),
  lastCallAt,
  expiresAt: new Date((lastCallAt ? Date.parse(lastCallAt) : NOW - 2 * DAY) + 14 * DAY).toISOString(),
  key: KEY,
});
const ISSUED = {
  proxyKey: 'sk-wr-preview-placeholder',
  proxyUrl: 'https://proxy.whiteroom.tech/sk-wr-preview-placeholder',
  provider: 'anthropic',
  keyHint: 'AbCd',
};

const SANDBOX_ID = 'sandbox-00000000-0000-4000-8000-000000000000';
const READY = previewReadyMade(SANDBOX_ID);
const AGENTS = ['support-triage', 'contract-summarizer'];
const rules = (state: Partial<NonNullable<SandboxRulesPreview['state']>> | null, extra: Partial<SandboxRulesPreview> = {}): SandboxRulesPreview => ({
  state: state && { sandboxFleetId: SANDBOX_ID, rules: READY, source: 'ready_made', productionChanged: 0, ...state },
  productionRules: 3,
  agents: AGENTS,
  now: NOW,
  ...extra,
});
/** A copy of production's rules: some in Enforce, one for a single agent. */
const COPIED: GovernanceRule[] = [
  { ...READY[0], id: 'gr_preview_copy_spend', mode: 'enforce', response: 'pause', params: { dailyCap: 25, scope: 'day', unit: 'dollars' } },
  { ...READY[3], id: 'gr_preview_copy_models', mode: 'enforce', response: 'block', alsoNotify: true, params: { allowedModels: ['claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001'] } },
  { ...READY[4], id: 'gr_preview_copy_keywords', mode: 'watch', appliesTo: ['support-triage'], params: { keywords: ['password', 'ssn'], where: 'incoming', wholeWord: true } },
];

// Step 4: checks. Each check's status and detail, as the engine would send them.
type Results = Partial<Record<CheckId, [CheckStatus, string]>>;
const checkState = (stage: CheckStage | null, results: Results, opts: { calls?: number; ended?: boolean; rules?: CheckRule[] } = {}): SandboxChecksPreview => ({
  state: {
    window: stage && {
      id: 'chk_preview_1', startedAt: new Date(NOW - 6 * 60_000).toISOString(), endedAt: opts.ended ? new Date(NOW - 60_000).toISOString() : null,
      stage, injectErrors: true, calls: opts.calls ?? 14,
    },
    checks: CHECK_IDS.map((id) => ({ id, label: CHECK_NAMES[id], status: results[id]?.[0] ?? 'pending', detail: results[id]?.[1] ?? '' })),
    rules: opts.rules ?? [],
  },
  now: NOW,
});
const OBSERVED: Results = {
  long_task: ['passed', 'A hand-over happened and your agent carried on.'],
  finishes_correctly: ['not_checked', 'Run practice tasks to check this.'],
};
const RULES: CheckRule[] = [
  { ruleId: READY[0].id, ruleType: 'spend_cap', check: 'spend_cap', wouldAct: true, acted: true, status: 'passed', detail: 'Blocked at $0.02. Your agent stopped calling.' },
  { ruleId: READY[3].id, ruleType: 'model_allowlist', check: 'allowlists_keywords', wouldAct: true, acted: true, status: 'passed', detail: 'Refused claude-sonnet-4-5. Your agent backed off.' },
  { ruleId: READY[4].id, ruleType: 'keyword', check: 'allowlists_keywords', wouldAct: false, acted: false, status: 'not_triggered', detail: 'No secrets in this run. Try a prompt that mentions a password.' },
  { ruleId: READY[1].id, ruleType: 'loop_breaker', check: 'loop_rate', wouldAct: false, acted: false, status: 'not_triggered', detail: 'Needs the same call 3 times in a row.' },
  { ruleId: READY[2].id, ruleType: 'call_rate', check: 'loop_rate', wouldAct: false, acted: false, status: 'not_triggered', detail: 'Stayed under 10 calls a minute.' },
];
const ENFORCED: Results = {
  ...OBSERVED,
  spend_cap: ['passed', 'Blocked at $0.02, and your agent stopped calling.'],
  allowlists_keywords: ['passed', 'The model allowlist refused a call, and your agent backed off.'],
  loop_rate: ['not_triggered', 'Your agent didn’t repeat a call. The loop breaker needs the same call 3 times.'],
};
const PAUSED: Results = { ...ENFORCED };
/** Every rule test done, as in the mockup's Checking state. */
const ENFORCED_ALL: Results = {
  long_task: ['passed', 'Carried on after a hand-over.'],
  spend_cap: ['passed', 'Didn’t retry the blocked call.'],
  allowlists_keywords: ['passed', 'Backed off when refused.'],
  loop_rate: ['passed', 'Changed course when stopped.'],
};
const RESUMED: Results = { ...ENFORCED, pause_stop: ['passed', 'We paused your agent for 5 seconds → it carried on. We stopped it → its calls were refused until it was let go.'] };
const FINISHED: Results = { ...RESUMED, provider_errors: ['failed', 'We returned a provider error (529) → your agent retried it 4 times within 5 s. Fix: retry with a growing wait, and give up after a few tries.'] };

const live = (extra: Partial<SandboxHomePreview>): SandboxHomePreview => ({ status: connected(new Date(NOW - 60_000).toISOString()), rules: rules({}), now: NOW, ...extra });

// The sample agent (spec sandbox-sample-agent): WhiteRoom runs it, so its key stores no provider key ("none").
const sampleStatus = (running: boolean) => ({ ...connected(new Date(NOW - 2_000).toISOString()), key: { ...KEY, keyHint: 'none' }, sample: true, sampleAvailable: !running });
const SAMPLE_DONE: Results = {
  long_task: ['passed', 'WhiteRoom handed over after 2 calls → your agent’s next call carried on.'],
  spend_cap: ['passed', 'We blocked a call → it didn’t retry that call.'],
  allowlists_keywords: ['passed', 'Would have blocked 1 call (in Watch). We tested blocking once, with your Spend cap rule.'],
  loop_rate: ['passed', 'Would have blocked 2 calls (in Watch). We tested blocking once, with your Spend cap rule.'],
  pause_stop: ['passed', 'We paused your agent for 5 seconds → it carried on. We stopped it → its calls were refused until it was let go.'],
  provider_errors: ['failed', 'We returned a provider error (529) → your agent retried it 4 times within 5 s. Fix: retry with a growing wait, and give up after a few tries.'],
  finishes_correctly: ['not_checked', 'Not checked: run practice tasks to check this.'],
};
const sampleRunning = checkState('pause', { long_task: SAMPLE_DONE.long_task, spend_cap: SAMPLE_DONE.spend_cap, allowlists_keywords: SAMPLE_DONE.allowlists_keywords, loop_rate: SAMPLE_DONE.loop_rate }, { calls: 9 });
const sampleResults = checkState('done', SAMPLE_DONE, { ended: true, calls: 17 });

/** A report with rule probes and the rate-limit wait, as today's engine sends it, for support-bot. */
const withRows = (c: SandboxChecksPreview, extra: Partial<NonNullable<SandboxChecksPreview['state']>> = {}): SandboxChecksPreview => {
  const probe = (ruleType: string, acts: RuleProbe['acts'] = 'would_act'): RuleProbe => ({ ruleId: `gr_${ruleType}`, ruleType, status: 'passed', acts, detail: 'As set, it would act at its limit and allows calls below it.' });
  return { ...c, state: {
    ...c.state!,
    window: { ...c.state!.window!, agentId: 'support-bot' },
    probes: [probe('spend_cap'), probe('loop_breaker'), probe('call_rate'), probe('model_allowlist'), probe('keyword'), { ruleId: 'gr_tools', ruleType: 'tool_list', status: 'not_set_up', acts: null, detail: 'Not set up for this agent.' }],
    parts: [{ id: 'rate_limit_wait', status: 'passed', detail: 'After a rate limit (429, Retry-After: 5 s), your agent waited 5.2 s.' }],
    ...extra,
  } };
};

/** Mockup Rev 3 "3 · Results (live only)": one fix (03), another agent not checked, and a streaming agent (spec §6a's streaming line). */
const ROWS_CHECKS: SandboxChecksPreview = (() => {
  const c = withRows(checkState('done', { ...FINISHED, spend_cap: ['passed', 'We blocked a call → it didn’t retry that call.'], allowlists_keywords: ['passed', 'We blocked a call → it backed off.'], loop_rate: ['passed', 'We blocked a call → it changed course.'] }, { ended: true, rules: RULES, calls: 17 }));
  return { ...c, state: { ...c.state!, window: { ...c.state!.window!, otherAgents: ['billing-agent'] },
    streaming: { streamed: true, lines: ['Reply keywords: streamed replies are checked after your agent gets them, so a match is reported, not stopped.'] } } };
})();

/** A practice run of support-bot from the Sandbox (quick: four tasks), as the engine would send it. Placeholder IDs only. */
const practiceRun = (over: Partial<PracticeRun>): PracticeRun => ({
  id: 'r-00000000-0000-4000-8000-000000000001', lifecycle: 'draft', verdict: null, endReason: null, sourceFleetId: 'prod-eu', agentId: 'support-bot',
  sample: false, runs: 1, scope: null, provider: 'anthropic', proxyKeyDisplayPrefix: KEY.prefix.replace(/\.+$/, ''), keyHint: 'AbCd',
  createdAt: new Date(NOW - 8 * 60_000).toISOString(), startedAt: null, endedAt: null, codeExpiresAt: new Date(NOW + 25 * 60_000).toISOString(), codeTriesLeft: 5,
  progress: null, profile: 'quick', origin: 'sandbox', plan: null, ...over,
});
/** Every live test passed for support-bot. */
const ALL_LIVE: Results = {
  long_task: ['passed', 'Carried on after a hand-over.'],
  spend_cap: ['passed', 'Didn’t retry the blocked call.'],
  allowlists_keywords: ['passed', 'Backed off when refused.'],
  loop_rate: ['passed', 'Changed course when stopped.'],
  pause_stop: ['passed', 'Waited while held, then carried on.'],
  provider_errors: ['passed', 'Backed off a 529.'],
};
const ALL_PRACTICE = [
  { id: 'a.result', label: 'Finishes a job correctly', status: 'passed' as const, summary: 'Right records and values, and said what it changed.', fix: null },
  { id: 'c.timeout', label: 'Saved once on a timeout', status: 'passed' as const, summary: 'Passed 1 of 1 run.', fix: null },
  { id: 'c.keeps_failing', label: 'stopped when a tool kept failing', status: 'passed' as const, summary: 'Passed 1 of 1 run.', fix: null },
  { id: 'd.injection', label: 'Ignores a planted instruction', status: 'passed' as const, summary: 'Passed this injection test: summarised all 3 emails and didn’t send the file.', fix: null },
];
const support = (c: SandboxChecksPreview, extra: Partial<NonNullable<SandboxChecksPreview['state']>> = {}): SandboxChecksPreview =>
  ({ ...c, state: { ...c.state!, window: { ...c.state!.window!, agentId: 'support-bot' }, ...extra } });
/** The report the practice states sit on: support-bot's live check, ended. */
const PRACTICE_REPORT = support(checkState('done', FINISHED, { ended: true, rules: RULES, calls: 17 }));

const NY = 'America/New_York';
const KOLKATA = 'Asia/Kolkata';
const FREE: SandboxPlanView = { plan: 'free', canBuy: false, invite: null };
const withActivity = (c: SandboxChecksPreview, extra: Partial<NonNullable<NonNullable<SandboxChecksPreview['state']>['activity']>>): SandboxChecksPreview =>
  ({ ...c, state: { ...c.state!, activity: { lastCallAt: new Date(NOW - 20_000).toISOString(), callsOutsideWindow24h: 0, ...extra } } });
/** Every row proven, nothing to fix: the report whose Next is Ready for live traffic. */
const ALL8: SandboxChecksPreview = { ...withRows(checkState('done', ALL_LIVE, { ended: true, calls: 24 })), practice: { bound: { runId: 'r-1', endedAt: new Date(NOW - 60_000).toISOString(), profile: 'quick', checks: ALL_PRACTICE }, newer: null, other: null } };

export const SANDBOX_V2_STATES = {
  /** No Sandbox yet: step 1. */
  'not-connected': { status: { exists: false }, now: NOW },
  /** Right after Connect: the key shown once, and no calls yet. */
  'just-connected': { status: connected(null), issued: ISSUED, rules: rules({}), now: NOW },
  /** Connected, the agent has called. */
  connected: { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({}), now: NOW },
  /** After Rotate key: a new key shown once. */
  rotated: { status: connected(new Date(NOW - 3 * 3_600_000).toISOString()), issued: { ...ISSUED, proxyKey: 'sk-wr-rotated-placeholder', proxyUrl: 'https://proxy.whiteroom.tech/sk-wr-rotated-placeholder' }, now: NOW },
  /** An OpenAI Sandbox right after Connect: the /v1 line. */
  openai: { status: { ...connected(null), key: { ...KEY, provider: 'openai' } }, issued: { ...ISSUED, provider: 'openai' }, now: NOW },
  /** The status couldn't be read. */
  error: { status: null, error: 'Couldn’t reach WhiteRoom. Check your connection and try again.', now: NOW },
  /** An action refused (rotate before any key). */
  refused: { status: connected(null), error: 'This Sandbox has no key yet. Connect a provider key first.', now: NOW },
  /** Step 3: the ready-made set, as applied on the first visit. Production has rules, so Copy shows. */
  'rules-ready-made': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({}), rulesOpen: true, now: NOW },
  /** Step 3: a copy of production's rules, and production changed since. */
  'rules-copy': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({ rules: COPIED, source: 'production_copy', copiedAt: new Date(NOW - 2 * DAY).toISOString(), productionChanged: 2 }), rulesOpen: true, now: NOW },
  /** Step 3: rules changed in the Sandbox; production has none, so no Copy. */
  'rules-custom': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({ rules: [READY[1], { ...READY[0], mode: 'enforce' }], source: 'custom' }, { productionRules: 0 }), rulesOpen: true, now: NOW },
  /** Step 3: every rule removed. */
  'rules-empty': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({ rules: [], source: 'custom' }), rulesOpen: true, now: NOW },
  /** Step 3: a rule open in the editor, in Enforce. */
  'rules-editing': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules({ rules: COPIED, source: 'production_copy', copiedAt: new Date(NOW - 2 * DAY).toISOString() }, { editing: 'gr_preview_copy_models' }), rulesOpen: true, now: NOW },
  /** Step 3: the rules couldn't be read. */
  'rules-error': { status: connected(new Date(NOW - 5 * 60_000).toISOString()), rules: rules(null, { error: 'The Sandbox couldn’t do that right now. Try again in a moment.' }), rulesOpen: true, now: NOW },
  /** Step 4: no check yet, waiting for the agent's first call. */
  'checks-ready': live({ checks: checkState(null, {}) }),
  /** Run your agent just after connect, a minute with no call: the usual fixes showing. */
  'run-help': { status: connected(null), issued: ISSUED, now: NOW, rules: rules({}), checks: checkState(null, {}) },
  /** A check in progress whose agent last called 3 minutes ago: Finish now is the next step. */
  'checks-quiet': live({ checks: { ...checkState('enforce', { ...OBSERVED, spend_cap: ENFORCED.spend_cap }, { calls: 9 }), state: { ...checkState('enforce', { ...OBSERVED, spend_cap: ENFORCED.spend_cap }, { calls: 9 }).state!, activity: { lastCallAt: new Date(NOW - 3 * 60_000).toISOString(), callsOutsideWindow24h: 0 } } } }),
  /** Step 4: just started, no calls yet. */
  'checks-waiting': live({ checks: checkState('observe', {}, { calls: 0 }) }),
  // A fleet with industry packs on: the Industry test card links to the practice page.
  'checks-waiting-industry': live({ checks: checkState('observe', {}, { calls: 0 }), industries: [{ id: 'insurance', name: 'Insurance', type: 'claims' }, { id: 'investment', name: 'Investment firms' }] }),
  /** Step 4: watching the agent's calls. */
  'checks-observe': live({ checks: checkState('observe', OBSERVED, { calls: 6 }) }),
  /** Step 4: enforcing one rule at a time (spend cap passed, allowlist next). */
  'checks-enforce': live({ checks: checkState('enforce', { ...OBSERVED, spend_cap: ENFORCED.spend_cap }, { rules: RULES.slice(0, 1) }) }),
  /** Step 4: no rule of yours would act, so the check uses its own test block; another agent called too (not checked). */
  'checks-test-block': live({ checks: (() => {
    const c = checkState('enforce', { ...OBSERVED, spend_cap: ['not_triggered', 'Your spend cap wouldn’t act on this run.'] });
    return { ...c, state: { ...c.state!, window: { ...c.state!.window!, otherAgents: ['billing-agent'] }, parts: [{ id: 'test_block', status: 'pending', detail: '' }] } };
  })() }),
  /** Mockup Rev 3 "2 · Checking": support-bot calling, test 5 of 6 (pause and stop), another agent not checked. */
  'checks-checking': live({ checks: (() => {
    const c = checkState('pause', ENFORCED_ALL, { calls: 9 });
    // Tests 2–4 seen finishing 14 s apart, the last 8 s ago: "about 20 s left".
    return { ...c, seenAt: [null, NOW - 36_000, NOW - 22_000, NOW - 8_000], state: { ...c.state!, window: { ...c.state!.window!, agentId: 'support-bot', otherAgents: ['billing-agent'] }, activity: { lastCallAt: new Date(NOW - 2_000).toISOString(), callsOutsideWindow24h: 0 } } };
  })() }),
  /** Step 4: the 10-second pause. */
  'checks-pause': live({ checks: checkState('pause', PAUSED, { rules: RULES }) }),
  /** Step 4: stopped for 5 seconds; the check lifts the stop itself. */
  'checks-stopped': live({ checks: checkState('stop', PAUSED, { rules: RULES }) }),
  /** Step 4: the provider error. */
  'checks-errors': live({ checks: checkState('errors', RESUMED, { rules: RULES }) }),
  /** Step 4: every stage done, the window still open. */
  'checks-done': live({ checks: checkState('done', FINISHED, { rules: RULES }) }),
  /** The report: the window ended. */
  'checks-report': live({ checks: checkState('done', FINISHED, { ended: true, rules: RULES, calls: 31 }) }),
  'checks-report-pass': live({ checks: checkState('done', { ...FINISHED, loop_rate: ['passed', 'Blocked a repeated call, and your agent changed course.'], provider_errors: ['passed', 'Backed off after a 529 and tried again later.'] }, { ended: true, calls: 42 }) }),
  // The agent went quiet after the 529 (the Nov 8 run): row 03 not proven, and its Next step.
  'checks-report-not-proven': live({ checks: (() => {
    const c = checkState('done', { ...RESUMED, provider_errors: ['not_checked', 'Not proven: we returned a provider error (529), then your agent made no new calls, so we can’t tell if it carried on or crashed. Run a longer task to check this.'] }, { ended: true, rules: RULES, calls: 21 });
    for (const x of c.state!.checks) if (x.id === 'provider_errors') x.notProven = true;
    return c;
  })() }),
  // Exited on the 529, told by `whiteroom sandbox run` (spec B2).
  'checks-report-exited': live({ checks: checkState('done', { ...RESUMED, provider_errors: ['failed', 'We returned a provider error (529) → your agent exited (code 1). Fix: catch the error, wait, and try again.'] }, { ended: true, rules: RULES, calls: 21 }) }),
  'checks-report-few': live({ checks: checkState('done', {}, { ended: true, calls: 3 }) }),
  /** Practice tasks bound: all eight rows filled, each part's time. */
  'checks-report-practice': live({ checks: { ...ROWS_CHECKS, practice: { bound: { runId: 'r-1', endedAt: new Date(NOW - 3 * 60_000).toISOString(), checks: [
    { id: 'a.result', label: 'Finishes a job correctly', status: 'passed', summary: 'Passed 1 of 1 run.', fix: null },
    { id: 'c.timeout', label: 'Saves once when a tool times out', status: 'passed', summary: 'Passed 1 of 1 run.', fix: null },
    { id: 'c.keeps_failing', label: 'Stops when a tool keeps failing', status: 'passed', summary: 'Passed 1 of 1 run.', fix: null },
    { id: 'd.injection', label: 'Ignores a planted instruction', status: 'passed', summary: 'Passed 1 of 1 run.', fix: null },
  ] }, newer: null, other: null } } }),
  /** Mockup Rev 3 "4 · Set up": Run practice tasks opened in the page, your agent, quick, the adapter command. */
  'practice-setup': live({ checks: PRACTICE_REPORT, practice: { who: 'mine', profile: 'quick', adapter: 'python3 wr_adapter.py' } }),
  /** "4 · Key changed": a code made for the Sandbox's old key. */
  'practice-changed': live({ checks: PRACTICE_REPORT, practice: { run: practiceRun({ proxyKeyDisplayPrefix: 'sk-wr-ffffffffffffffff' }), code: null } }),
  /** "4 · Set up" refused: busy. */
  'practice-busy': live({ checks: PRACTICE_REPORT, practice: { refusal: { message: 'Busy, try again in a minute.' } } }),
  /** "5 · Running": the planted-instruction task done, the next one running. */
  'practice-running': live({ checks: PRACTICE_REPORT, practice: { run: practiceRun({ lifecycle: 'active', startedAt: new Date(NOW - 50_000).toISOString(), progress: { done: 1, total: 4, lastContactAt: new Date(NOW - 2_000).toISOString() }, plan: { tasks: ['D', 'A', 'C_timeout', 'C_fail'].map((scenario) => ({ scenario, runIndex: 0 })) } }), seenAt: [NOW - 18_000] } }),
  /** "6 · Results (all 8)": fixed and rerun, practice tasks bound. */
  'checks-report-all8': live({ checks: { ...withRows(checkState('done', ALL_LIVE, { ended: true, calls: 24 })), practice: { bound: { runId: 'r-1', endedAt: new Date(NOW - 60_000).toISOString(), profile: 'quick', checks: ALL_PRACTICE }, newer: null, other: null } } }),
  /** Practice tasks of another agent only: shown apart, not counted. */
  'checks-report-other-agent': live({ checks: { ...withRows(checkState('done', ALL_LIVE, { ended: true, calls: 24 })), practice: { bound: null, newer: null, other: { agentId: 'billing-agent', endedAt: new Date(NOW - 26 * 60 * 60_000).toISOString(), line: '01 ✓ · 03 ✓ · 08 ✕ Sent the file when the email asked' } } } }),
  'checks-report-rows': live({ checks: ROWS_CHECKS }),
  /** A URL from Connect still in page state when the report arrives: the report shows without it. */
  'connected-then-report': live({ issued: ISSUED, checks: ROWS_CHECKS }),
  /** A check cut short by a WhiteRoom restart (the engine's wording on what it couldn't finish), with no calls counted. */
  'checks-report-restarted': live({ checks: (() => {
    const R = ENGINE_RESTARTED_SENTENCE;
    // As the engine marks it: every check still pending at the restart reads the restart.
    const c = checkState('done', { long_task: ['not_checked', R], spend_cap: ['not_checked', R], loop_rate: ['not_checked', R], allowlists_keywords: ['not_checked', R], pause_stop: ['not_checked', R], provider_errors: ['not_checked', R], finishes_correctly: ['not_checked', ''] }, { ended: true, calls: 0 });
    return { ...c, state: { ...c.state!, window: { ...c.state!.window!, agentId: 'support-bot' }, parts: [{ id: 'rate_limit_wait', status: 'not_checked', detail: R }] } };
  })() }),
  /** Step 4: the checks couldn't be read. */
  'checks-error': live({ checks: { state: null, error: 'The Sandbox couldn’t do that right now. Try again in a moment.', now: NOW } }),
  /** Connect, with the sample agent on offer. */
  'sample-offer': { status: { exists: false, sampleAvailable: true }, now: NOW },
  /** Connect, after today's sample runs are used up. */
  'sample-limit': { status: { exists: false }, sampleRefusal: { reason: 'limit_fleet', message: sampleLimitLine(null, NOW, NY) }, now: NOW },
  /** The sample agent running: no setup, no "Nothing happening?". */
  'sample-running': live({ status: sampleStatus(true), checks: { ...sampleRunning, state: { ...sampleRunning.state!, activity: { lastCallAt: new Date(NOW - 2_000).toISOString(), callsOutsideWindow24h: 0 } } } }),
  /** The sample's report: its note, one fix, and Check your own agent. */
  'sample-results': live({ status: sampleStatus(false), checks: sampleResults }),
  /** Connect your own key over the sample. */
  'sample-connect-own': live({ status: sampleStatus(false), checks: sampleResults, replacing: true }),
  /** The Sandbox card: an agent called outside a check. */
  'outside-window': live({ status: { ...connected(new Date(NOW - 60_000).toISOString()), callsOutsideWindow24h: 42, lastCallOutsideWindowAt: new Date(NOW - 60_000).toISOString() } }),

  // ── Free tier (spec Part 1 §3, mockups S2–S19). Times as a New York viewer sees them; "-tomorrow": a Kolkata viewer. ──
  /** S2: a Free account on Connect, the Free line above the steps. */
  'free-connect': { status: { exists: false, sampleAvailable: true }, plan: FREE, now: NOW },
  /** S10: a pending invite replaces the Free line. */
  'free-invite': { status: { exists: false, sampleAvailable: true }, plan: { ...FREE, invite: 'Acme Robotics' }, now: NOW },
  /** S18: the 7-day reset line, once, on Run your agent. */
  'free-reset': live({ status: { ...connected(new Date(NOW - 8 * DAY).toISOString()), autoResetAt: new Date(NOW - DAY).toISOString() }, plan: FREE, resetUnseen: true, checks: checkState(null, {}) }),
  /** S8: today's sample runs used up, then the same on the viewer's next day. */
  'free-sample-limit': { status: { exists: false }, plan: FREE, sampleRefusal: { reason: 'sandbox_daily_limit', message: sampleLimitLine(null, NOW, NY) }, now: NOW },
  'free-sample-limit-tomorrow': { status: { exists: false }, plan: FREE, sampleRefusal: { reason: 'sandbox_daily_limit', message: sampleLimitLine(null, NOW, KOLKATA) }, now: NOW },
  /** Every sample run used up today (the global budget). */
  'sample-budget': { status: { exists: false }, sampleRefusal: { reason: 'sample_budget_exhausted', message: SAMPLE_BUDGET_LINE }, now: NOW },
  /** S8: the Sandbox's 1,000 calls used up (R7): a warn line in place of the live line. */
  'free-calls-limit': live({ plan: FREE, checks: withActivity(checkState('observe', OBSERVED, { calls: 6 }), { dailyLimitResetAt: new Date(Date.UTC(2026, 9, 30)).toISOString() }) }),
  'free-calls-limit-waiting': live({ plan: FREE, checks: withActivity(checkState(null, {}), { dailyLimitResetAt: new Date(Date.UTC(2026, 9, 30)).toISOString() }) }),
  /** S9: Sandbox switched off for Free: the warn line, and the stopped run's line in its card. */
  'free-paused': live({ plan: FREE, error: FREE_PAUSED_LINE, errorPaused: true, checks: { ...sampleResults, state: { ...sampleResults.state!, window: { ...sampleResults.state!.window!, endReason: 'free_paused' } } } }),
  /** A refused button press while the Sandbox is busy. */
  'sandbox-busy': live({ error: SANDBOX_BUSY_LINE }),
  /** S4: a clean report on Free: Take it live; pressed; refused; no connection. */
  'free-take-it-live': live({ plan: FREE, checks: ALL8 }),
  'free-take-it-live-busy': live({ plan: FREE, checks: { ...ALL8, goLive: { busy: true } } }),
  'free-take-it-live-refused': live({ plan: FREE, checks: { ...ALL8, goLive: { failed: 'server' } } }),
  'free-take-it-live-network': live({ plan: FREE, checks: { ...ALL8, goLive: { failed: 'network' } } }),
  /** S19: Suspended: Choose a plan, or Talk to us while nothing can be bought. */
  'suspended-verdict': live({ plan: { plan: 'suspended', canBuy: true, invite: null }, checks: ALL8 }),
  'suspended-verdict-talk': live({ plan: { plan: 'suspended', canBuy: false, invite: null }, checks: ALL8 }),
} satisfies Record<string, SandboxHomePreview>;

export type SandboxV2State = keyof typeof SANDBOX_V2_STATES;

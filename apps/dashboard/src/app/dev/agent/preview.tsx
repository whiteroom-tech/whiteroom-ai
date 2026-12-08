'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { AgentDetail } from '@/components/agent/AgentDetail';
import type { AgentInfo, AuditEntry, FleetDiagnosis, GovernanceRule, RunSummary } from '@/lib/whiteroom/types';
import type { HealthHistoryEvent } from '@/lib/whiteroom/client';
import type { AgentWeek } from '@/lib/home-agents';
import type { RegisterView } from '@/lib/agent-register-actions';
import type { ContactView } from '@/lib/agent-contact-actions';
import type { IdentityMixRow } from '@/lib/agent-identity';
import type { RegisterEntry } from '@/lib/agent-register';
import { runDaysState, lastDays, type RunDaysState } from '@/lib/agent-page';
import { STALE_NOTE, UNKNOWN_AGENT, type WhereLoad, type WhereNote } from '@/components/identity/AgentWherePanel';
import { dayStart } from '@/lib/runs';

// Every state of the agent page (Dashboard UX spec C5, mockup version C), with made-up data: no real names, ids or keys.
const ID = 'lead-agent';
const FLEET = 'acme-claims-prod';
const HOUR = 3600_000;
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

const ENTRIES: AuditEntry[] = [
  { id: '1', type: 'task_complete', timestamp: iso(1), agentId: ID, taskName: 'Qualify inbound lead', model: 'claude-haiku-4-5' },
  { id: '3', type: 'watch_start', timestamp: iso(4), agentId: ID },
  { id: '4', type: 'governance_block', timestamp: iso(9), agentId: ID, ruleType: 'spend_cap', reason: 'budget_exceeded' },
  { id: '5', type: 'task_complete', timestamp: iso(15), agentId: ID, taskName: 'Look up carrier filing' },
];
const SCORE = { agentId: ID, calls: 412, completeRate: 100, costDiligence: 82, speedScore: 57, score: 8 };
const WEEK: AgentWeek = { input: 412_000, saved: 225_800, rules: { blocks: 2, wouldBlocks: 58 }, score: SCORE };
const WEEK_PROBLEM: AgentWeek = { ...WEEK, score: { ...SCORE, completeRate: 84, costDiligence: null, score: 7 } };
const WEEK_NEW: AgentWeek = { input: 0, saved: 0, rules: { blocks: 0, wouldBlocks: 0 } };

const ruleBase = { fleetId: FLEET, changedBy: 'preview', changedAt: iso(2_880), version: 1 };
const RULES: GovernanceRule[] = [
  { ...ruleBase, id: 'r1', ruleType: 'loop_breaker', mode: 'enforce', response: 'block', appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } },
  { ...ruleBase, id: 'r2', ruleType: 'model_allowlist', mode: 'watch', response: 'block', appliesTo: 'all', params: { allowedModels: ['claude-haiku-4-5-20251001'] } },
  { ...ruleBase, id: 'r3', ruleType: 'spend_cap', mode: 'watch', response: 'block', appliesTo: [ID], params: { dailyCap: 20, scope: 'day', unit: 'dollars' } },
  { ...ruleBase, id: 'r6', ruleType: 'call_rate', mode: 'off', response: 'block', appliesTo: [ID], params: { maxCalls: 60 } },
];

// The week's runs, by day: the mockup's counts, newest run #41. Times are hours into each of the viewer's days.
// Saturday has none: a day with no runs can be picked.
const PER_DAY = [3, 2, 5, 4, 6, 0, 2];
const HOURS = [8, 9.5, 11.6, 14, 15.3, 17.8];
const LENGTHS = [9, 31, 27, 2, 18, 12, 22];
function weekRuns(problem: boolean): { byDay: Record<string, RunSummary[]>; all: RunSummary[] } {
  const days = lastDays();
  const byDay: Record<string, RunSummary[]> = {};
  const all: RunSummary[] = [];
  let n = 41;
  for (let i = days.length - 1; i >= 0; i--) {
    const rows: RunSummary[] = [];
    for (let k = PER_DAY[i] - 1; k >= 0; k--) {
      const start = dayStart(days[i]).getTime() + HOURS[k] * HOUR;
      const len = LENGTHS[(41 - n) % LENGTHS.length];
      const extra: Partial<RunSummary> = n === 41 ? (problem ? { flags: [{ signal: 'repeating_call', tool: 'search', calls: 6 }] } : { wouldActCalls: 6 })
        : n === 39 ? { blockedCalls: 2 }
          : problem && n === 38 ? { failedCalls: 4, flags: [{ signal: 'error_streak', calls: 4 }, { signal: 'ended_badly', how: 'failed' }] }
            : problem && (n === 37 || n === 23) ? { flags: [{ signal: 'ended_badly', how: 'failed' }] } : {};
      rows.push({
        runId: `${ID}~${n}`, agentId: ID, shift: n, startedAt: new Date(start).toISOString(), endedAt: new Date(start + len * 60_000).toISOString(), lengthSeconds: len * 60,
        calls: 12, failedCalls: 0, blockedCalls: 0, wouldActCalls: 0, spendMicros: 310_000, unpricedAttempts: 0, coverage: { calls: 12, checked: 12 }, flags: [], ...extra,
      });
      n--;
    }
    byDay[days[i]] = rows;
    all.push(...rows);
  }
  return { byDay, all };
}
function runDaysFor(byDay: Record<string, RunSummary[]>): RunDaysState {
  return runDaysState({ fleetId: FLEET, days: Object.entries(byDay).filter(([, r]) => r.length).map(([day, r]) => ({ day, runs: r.length, flagged: r.filter((x) => x.flags?.length).length })).sort((a, b) => a.day.localeCompare(b.day)) });
}

const LIFETIME = { tokensUsed: 4_030_000, tasksCompleted: 1204, minutesWorked: 5_212 };
const LAST = { watchNumber: 41, tasksCompleted: 12, tokensUsed: 4_100, minutesWorked: 10 };
const hold = (state: 'paused' | 'stopped') => ({ state, by: 'dashboard', reason: null, at: iso(12) });
const WORKING: AgentInfo = { agentId: ID, status: 'working', govV1: true, taskType: 'lead intake', watchNumber: 41, currentShift: { watchNumber: 41, tasksCompleted: 12, minutesWorked: 9.4, tokensUsed: 12_400 }, lifetime: LIFETIME };
const AGENTS: Record<string, AgentInfo | null> = {
  normal: WORKING,
  paused: { ...WORKING, hold: hold('paused'), currentShift: null, lastShift: LAST },
  stopped: { ...WORKING, hold: hold('stopped'), currentShift: null, lastShift: LAST },
  // An older fleet: a short pause that ends on its own, with no hold.
  resting: { agentId: ID, status: 'resting', taskType: 'lead intake', watchNumber: 41, tasksCompleted: 12, minutesWorked: 9.4, restPercent: '40', alarmAt: new Date(Date.now() + 3 * 60_000).toISOString() },
  problem: { ...WORKING, taskType: undefined },
  oldproblem: WORKING,
  new: { agentId: ID, status: 'idle', govV1: true, watchNumber: 0, tasksCompleted: 0, currentShift: null },
  // Established, but no calls in the last 7 days: its last run was earlier.
  quiet: { ...WORKING, status: 'idle', currentShift: null, lastShift: LAST },
  // A run that has gone on for about a day: hours, not 1525.2 min.
  longrun: { ...WORKING, currentShift: { watchNumber: 41, tasksCompleted: 0, minutesWorked: 1525.2, tokensUsed: 0 } },
  loading: null,
};

const report = (findings: FleetDiagnosis['reports'][number]['findings'], notMeasured: FleetDiagnosis['reports'][number]['notMeasured'] = []): FleetDiagnosis => ({
  checkedAt: iso(120), source: 'background', truncated: false, readyAgents: 1, busiest: null, minCalls: 50, waiting: [], skipped: [],
  reports: [{ schema: 'diagnosis.v1', agentId: ID, window: { from: iso(10_080), to: iso(0), days: 7, calls: 412, watches: 8 }, findings,
    clear: [{ detector: 'review_spend_outliers', note: null }, { detector: 'review_tool_errors', note: null }, { detector: 'review_tool_silence', note: null }],
    notMeasured }],
});
const HEALTHY = report([]);
const WAITING: FleetDiagnosis = { ...HEALTHY, reports: [], readyAgents: 0, waiting: [{ agentId: ID, calls7d: 0 }] };
const PROBLEM = report([{
  recommendationId: 'rec1', findingId: 'f1', findingVersion: 1, detector: 'review_tool_loops', detectorVersion: 1, status: 'open', measures: {},
  estWastedTokens: null, estWastedCostMicros: null, evidenceCallIds: [], coverage: 'full', limitations: null,
  suggestedAction: { kind: 'rule', rule: 'loop_breaker', mode: 'watch', appliesTo: [ID], params: { threshold: 20 } },
}], [{ detector: 'review_long_context', code: 'too_few', reason: 'Needs more long tasks.' }]);

const ev = (hoursAgo: number, detector: string, event: HealthHistoryEvent['event'], actor: string | null = null): HealthHistoryEvent => ({ agentId: ID, detector, event, actor, at: new Date(Date.now() - hoursAgo * HOUR).toISOString() });
const DAY = 24;
// A problem found and cleared a while back.
const HISTORY: HealthHistoryEvent[] = [ev(12 * DAY + 5, 'review_tool_loops', 'resolved'), ev(13 * DAY - 2, 'review_tool_loops', 'opened')];
// Twelve entries, newest first: the list shows ten and says two more.
const HISTORY_PROBLEM: HealthHistoryEvent[] = [
  ev(2, 'review_tool_loops', 'alert_sent'), ev(2, 'review_tool_loops', 'opened'),
  ev(2 * DAY - 4, 'review_tool_errors', 'snoozed', 'user:preview'), ev(2 * DAY - 3.8, 'review_tool_errors', 'alert_sent'), ev(2 * DAY - 3.8, 'review_tool_errors', 'opened'),
  ev(5 * DAY + 6, 'review_bad_endings', 'resolved'), ev(8 * DAY - 1, 'review_bad_endings', 'marked_fixed', 'user:preview'),
  ev(9 * DAY + 3, 'review_bad_endings', 'alert_sent'), ev(9 * DAY + 3, 'review_bad_endings', 'opened'),
  ...HISTORY, ev(13 * DAY - 2, 'review_tool_loops', 'alert_sent'),
].sort((a, b) => b.at.localeCompare(a.at));

const ME = { userId: 'u-owner', email: 'owner@example.com', name: 'Sam Lee' };
const CONTACT: ContactView = { ok: true, contact: null, candidates: [ME, { userId: 'u-2', email: 'ops@example.com', name: 'Ops Team' }] };
const ENTRY: RegisterEntry = {
  v: 1, agentId: ID, status: 'in_use', useCase: 'Qualifies inbound leads and drafts a first reply for the sales team.', area: 'marketing',
  consumerImpact: false, financialImpact: false, decisionRole: 'supports', riskRating: 'medium', lastTested: { on: '2026-11-30', what: 'Sandbox practice test' },
  evidence: [{ name: 'Lead policy', where: 'Page 4' }], tools: [{ tool: 'lookup_account', system: 'CRM', dataTypes: [] }, { tool: 'send_email', system: 'Email', dataTypes: [] }],
};
const REGISTER: Extract<RegisterView, { ok: true }> = { ok: true, role: 'owner', entry: ENTRY, noted: true, updatedAt: iso(5 * 1440) };
const IDENTITY: IdentityMixRow[] = [{ credential: 'bound_key', nameSource: 'explicit', calls: 396, lastAt: iso(1) }, { credential: 'fleet_key', nameSource: 'explicit', calls: 16, lastAt: iso(300) }];

const STATES: [string, string][] = [
  ['normal', 'Normal'], ['paused', 'Paused'], ['stopped', 'Stopped'], ['resting', 'Resting'], ['problem', 'Has a problem'], ['new', 'New, no calls'], ['quiet', 'Quiet week (no calls in 7 days)'],
  ['failed', 'Read failed'], ['loading', 'Loading'], ['notfound', 'Not found'], ['runsfailed', 'Runs per day failed'], ['runsloading', 'Runs per day still loading'],
  ['dayfailed', 'A day’s runs fail to load'], ['oldengine', 'Older engine'], ['reviewer', 'Reviewer'], ['oldproblem', 'Problem found over 30 days ago'], ['longrun', 'A run of about a day'],
];

// Setup › Where it operates (regulations by agent spec 7.6), by &where=: what the read came to, and what a save answers.
const WHERE: Record<string, WhereLoad> = {
  set: { kind: 'ok', codes: ['US-CO', 'US-NY'], version: 3 },
  all: { kind: 'ok', codes: ['US'], version: 2 },
  notset: { kind: 'ok', codes: null, version: 0 },
  failed: { kind: 'error' },
  // A save someone else got in before: theirs is shown, and the panel says so.
  stale: { kind: 'ok', codes: ['US-NY'], version: 1 },
  // A save for an agent the engine doesn't know yet.
  unknown: { kind: 'ok', codes: null, version: 0 },
  // A save the engine refuses for another reason.
  refused: { kind: 'ok', codes: ['US-NY'], version: 1 },
};
function whereSave(which: string) {
  return (codes: string[] | null, current: Extract<WhereLoad, { kind: 'ok' }>): { load: WhereLoad; note: WhereNote | null } => {
    if (which === 'stale') return { load: { kind: 'ok', codes: ['US-NJ', 'US-NY'], version: current.version + 1 }, note: { tone: 'warn', text: STALE_NOTE } };
    if (which === 'unknown') return { load: current, note: { tone: 'bad', text: UNKNOWN_AGENT } };
    if (which === 'refused') return { load: current, note: { tone: 'bad', text: 'Couldn’t save. Try again.' } };
    return { load: { kind: 'ok', codes, version: codes ? current.version + 1 : 0 }, note: { tone: 'ok', text: codes ? 'Saved.' : 'Cleared.' } };
  };
}

/**
 * /dev/agent?state=…: the state is in the address, so each one can be opened and photographed on its own.
 * &where=set|all|notset|failed|stale|unknown|refused: Setup with the Where it operates panel in that state
 * (stale, unknown and refused show on Save). Without it there is no panel, as for a fleet with no
 * compliance checks on, an older engine, or a viewer who isn't the owner.
 */
export function AgentPreview() {
  const search = useSearchParams();
  const router = useRouter();
  const asked = search.get('state') ?? 'normal';
  const which = STATES.some(([k]) => k === asked) ? asked : 'normal';
  const isNew = which === 'new';
  // No calls this week: the new agent, and the established one with a quiet week.
  const empty = isNew || which === 'quiet';
  const problem = which === 'problem' || which === 'oldproblem';
  // Nothing is drawn on the server: the sample's times are made in the browser, so the two can't disagree.
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const { byDay, all } = weekRuns(problem);
  const agent = which in AGENTS ? AGENTS[which] : WORKING;
  const failed = which === 'failed';
  const whereKey = search.get('where') ?? '';
  const where = Object.hasOwn(WHERE, whereKey) && which !== 'reviewer' ? WHERE[whereKey] : undefined;
  return (
    <AppShell>
      {/* One row, as tall as the old preview bar, so positions measured here compare with before. */}
      <div style={{ height: 51, boxSizing: 'border-box', padding: '0 24px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', flex: 'none' }}>
        Preview with sample data
        <span className="wr-select">
          <select aria-label="Sample state" value={which} onChange={(e) => router.replace(`/dev/agent?state=${e.target.value}${whereKey ? `&where=${encodeURIComponent(whereKey)}` : ''}`)}>
            {STATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </span>
      </div>
      {ready && <AgentDetail
        key={`${which}/${whereKey}`}
        fleetId={FLEET}
        agentId={ID}
        from="home"
        preview={{
          agent,
          notFound: which === 'notfound',
          failing: failed,
          entries: empty ? [] : ENTRIES,
          week: empty ? WEEK_NEW : problem ? WEEK_PROBLEM : WEEK,
          rules: RULES,
          runs: empty ? [] : all.slice(0, 5),
          runsState: failed ? { kind: 'failed' } : undefined,
          runDays: failed || which === 'runsfailed' ? { kind: 'failed' } : which === 'runsloading' ? { kind: 'loading' } : which === 'oldengine' ? { kind: 'unsupported' } : empty ? runDaysState({ fleetId: FLEET, days: [] }) : runDaysFor(byDay),
          // A short wait, as a real read has, so the day's "Loading…" can be seen.
          loadDay: (day) => new Promise((done, fail) => setTimeout(() => (which === 'dayfailed' ? fail(new Error('sample')) : done(byDay[day] ?? [])), 250)),
          // A new agent: the health check is waiting for more calls before it looks.
          diagnosis: empty ? WAITING : problem ? PROBLEM : HEALTHY,
          healthHistory: isNew || which === 'oldproblem' ? [] : problem ? HISTORY_PROBLEM : HISTORY,
          // The quiet agent's system still reported jobs this week.
          jobs: isNew ? null : which === 'quiet' ? { success: 5, failure: 0 } : problem ? { success: 36, failure: 14 } : { success: 42, failure: 8 },
          name: isNew ? null : 'Lead intake',
          contact: which === 'reviewer' ? undefined : CONTACT,
          register: failed ? { ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' } : which === 'reviewer' ? { ...REGISTER, role: 'reviewer' } : isNew ? { ...REGISTER, entry: null, noted: false, updatedAt: null } : REGISTER,
          identity: empty ? [] : IDENTITY,
          where, whereSave: whereSave(whereKey),
          rename: async (_f, _a, name) => name,
          registerDeps: { save: async (_f, _a, entry) => ({ ok: true, entry: entry as RegisterEntry, updatedAt: new Date().toISOString() }), note: async () => {} },
        }}
      />}
    </AppShell>
  );
}

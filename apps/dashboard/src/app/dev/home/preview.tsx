'use client';

import { useMemo, useState } from 'react';
import { Button } from '@whiteroom/ui';
import { AppShell } from '@/components/AppShell';
import { LiveStatus, PageHeader } from '@/components/citadel/PageChrome';
import { HomeView, type AgentsView } from '@/components/home/HomeContent';
import { LiveFeedPanel } from '@/components/home/LiveFeedPanel';
import { EmptyHome } from '@/components/home/EmptyHome';
import { latestChanges } from '@/lib/home-changes';
import { addDays, localDay } from '@/lib/runs';
import type { AgentHold, AgentInfo, AuditEntry, FleetReport } from '@/lib/whiteroom/types';
import { sampleReadiness, type ReadyState } from './readiness-sample';

// Sample fleets for /dev/home. The default is a quiet day like the mockup's
// (seven agents waiting, nothing on hold); ?busy=1 is a working day with a
// paused agent, a stopped one and one removed while held; ?view=table opens
// the table; ?empty=1 is the no-agents state. The This week card: ?week=loading
// (the week's first read still out), ?week=failed (its hourly read failed),
// ?week=none (no calls in 7 days); ?dots=off hides the earlier days' flagged dots
// (a failed 7-day read). ?n=25 or ?n=1000 is a fleet that size. ?ready= is the compliance
// mark's reads (readiness-sample.ts): ok, loading, failed, checks-failed, risk-failed, old, cut,
// new-agent, off (the default: no mark), free, reviewer.
const t = (hhmm: string) => `${new Date().toISOString().slice(0, 10)}T${hhmm}:00Z`;
const ago = (days: number, hhmm = '15:00') => `${addDays(localDay(), -days)}T${hhmm}:00Z`;
const BASE = {
  totals: { workMinutes: 22, tokens: 1_645_000, tasks: 119, handovers: 18 },
  energySavings: { compressionRatio: 93.9, estimatedTokensSaved: 1_650_000, estimatedCostSaved: '$8.9800', totalCostSaved: '$12.3100', cacheCostSaved: '$3.3300', estimatedEnergySaved: '0.49 kWh', formula: '' },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
  govV1: true,
};
const last = (n: number, tasks: number) => ({ currentShift: null, lastShift: { watchNumber: n, tasksCompleted: tasks, tokensUsed: 0, minutesWorked: 0 } });
const QUIET_AGENTS: AgentInfo[] = [
  { agentId: 'code-reviewer', status: 'idle', ...last(4, 6) },
  { agentId: 'contract-summarizer', status: 'idle', ...last(8, 6) },
  { agentId: 'invoice-reconciler', status: 'idle', ...last(9, 7) },
  { agentId: 'lead-agent', status: 'idle', ...last(115, 1) },
  { agentId: 'market-researcher', status: 'idle', ...last(7, 7) },
  { agentId: 'ops-scheduler', status: 'idle', ...last(8, 6) },
  { agentId: 'support-triage', status: 'idle', ...last(8, 7) },
];
const QUIET: FleetReport = { ...BASE, fleetId: 'demo-fleet', agentCount: 7, holds: {}, status: { working: [], resting: [], idle: QUIET_AGENTS.map((a) => a.agentId), handover_out: [] } };

const BUSY: FleetReport = {
  ...BASE, fleetId: 'acme-claims-prod', agentCount: 5,
  status: { working: ['lead-agent', 'writer-agent'], resting: ['scout-agent'], idle: ['archive-agent'], handover_out: [] },
  holds: { 'archive-agent': { state: 'stopped', by: 'dashboard', reason: null, at: t('13:52') }, 'old-scraper': { state: 'paused', by: 'dashboard', reason: null, at: t('11:05') } },
};
const BUSY_AGENTS: (AgentInfo & { stale?: boolean })[] = [
  { agentId: 'lead-agent', status: 'working', currentShift: { watchNumber: 8, tasksCompleted: 62, minutesWorked: 9.4, tokensUsed: 0 } },
  { agentId: 'writer-agent', status: 'working', currentShift: { watchNumber: 5, tasksCompleted: 31, minutesWorked: 6.2, tokensUsed: 0 } },
  { agentId: 'scout-agent', status: 'resting', ...last(3, 17) },
  { agentId: 'archive-agent', status: 'idle', ...last(2, 9), hold: { state: 'stopped', by: 'dashboard', reason: null, at: t('13:52') } },
  { agentId: 'billing-agent-with-a-long-name', status: 'working', currentShift: { watchNumber: 1, tasksCompleted: 2, minutesWorked: 0.8, tokensUsed: 0 }, stale: true },
];

// Change events as the engine records them; latestChanges words them.
const CHANGES: AuditEntry[] = [
  { id: 'c1', type: 'governance_rule_changed', timestamp: t('14:30'), ruleId: 'gr_loop', ruleType: 'loop_breaker', message: 'Loop breaker: Added new Loop breaker rule', by: 'user:u1' },
  { id: 'c2', type: 'deregister', timestamp: ago(2), agentId: 'keyword-test' },
  { id: 'c3', type: 'governance_rule_changed', timestamp: ago(2, '14:00'), ruleId: 'gr_kw', ruleType: 'keyword', message: 'Keywords: Removed Keywords rule', by: 'user:u1' },
  { id: 'c4', type: 'governance_rule_changed', timestamp: ago(3), ruleId: 'gr_kw', ruleType: 'keyword', message: 'Keywords: Added new Keywords rule', by: 'user:u1' },
  { id: 'c5', type: 'agent_paused', timestamp: ago(4), agentId: 'ops-scheduler', by: 'user:u1' },
];
const ACTORS = [{ action: 'add_rule', agentId: null, ruleId: 'gr_loop', userId: 'u1', by: 'R Haque', at: t('14:30') }];

const LIVE: AuditEntry[] = [
  { id: 'l1', type: 'task_complete', timestamp: t('14:16'), agentId: 'lead-agent', tokensUsed: 14210, details: [{ name: 'web_fetch', args: '{"url":"https://content.naic.org/model-laws"}' }] },
  { id: 'l2', type: 'task_complete', timestamp: t('14:16'), agentId: 'writer-agent', taskName: 'reply: Here is the Q3 claims summary.' },
];

const tally = (blocks: number, wouldBlocks: number) => ({ blocks, wouldBlocks, paused: 0, stopped: 0, toldYou: 0 });
const score = (agentId: string, s: number, speedScore: number | null) => ({ agentId, calls: 40, completeRate: 100, costDiligence: null, speedScore, score: s });
const QUIET_WEEK = {
  calls: 1180, costUsd: 3.17, partial: false, rules: tally(0, 120),
  agents: {
    'code-reviewer': { input: 412_000, saved: 225_800, rules: tally(0, 60), score: score('code-reviewer', 8, 57) },
    'contract-summarizer': { input: 289_000, saved: 222_900, score: score('contract-summarizer', 10, 100) },
    'invoice-reconciler': { input: 371_000, saved: 147_200, score: score('invoice-reconciler', 10, 96) },
    'lead-agent': { input: 1_364_000, saved: 2_230_000, rules: tally(0, 59), score: score('lead-agent', 8, 61) },
    'market-researcher': { input: 296_000, saved: 227_200, score: score('market-researcher', 10, 100) },
    'ops-scheduler': { input: 318_000, saved: 28_300, score: score('ops-scheduler', 10, 92) },
    'support-triage': { input: 329_000, saved: 105_400, score: score('support-triage', 10, 99) },
  },
};
const BUSY_WEEK = {
  calls: 1180, costUsd: 14.2, partial: false, rules: tally(2, 47),
  agents: {
    'lead-agent': { input: 1_364_000, saved: 61_000, rules: tally(2, 5), score: score('lead-agent', 9, 88) },
    'writer-agent': { saved: 30_500, score: score('writer-agent', 8, 70) },
    'scout-agent': { saved: 9_800, rules: tally(0, 42), score: score('scout-agent', 7, null) },
    'archive-agent': { saved: 0 },
  },
};

// The six days before today, oldest first: calls, spend and flagged runs per day.
const EARLIER = [[212, 2.61, 0], [148, 1.74, 1], [0, 0, 0], [301, 3.92, 3], [96, 0.88, 0], [250, 2.68, 0]] as const;
const weekDays = () => Object.fromEntries(EARLIER.map(([calls, costUsd], i) => [addDays(localDay(), i - 6), { calls, costUsd, partial: false }]));
const flaggedDays = () => Object.fromEntries(EARLIER.map(([, , flagged], i) => [addDays(localDay(), i - 6), flagged]));
export type WeekState = 'ok' | 'loading' | 'failed' | 'none';

/** A fleet of `n` made-up agents, a few of them working, with a week each. */
function bigFleet(n: number) {
  const ids = Array.from({ length: n }, (_, i) => `agent-${String(i + 1).padStart(4, '0')}`);
  const agents: AgentInfo[] = ids.map((agentId, i) => (i % 9 === 0
    ? { agentId, status: 'working', currentShift: { watchNumber: 3, tasksCompleted: 12 + (i % 40), minutesWorked: 4.5, tokensUsed: 0 } }
    : { agentId, status: 'idle', ...last(2 + (i % 7), 1 + (i % 9)) }));
  const report: FleetReport = { ...BASE, fleetId: 'sample-fleet', agentCount: n, holds: {}, status: { working: agents.filter((a) => a.status === 'working').map((a) => a.agentId), resting: [], idle: agents.filter((a) => a.status === 'idle').map((a) => a.agentId), handover_out: [] } };
  const week = {
    calls: 40 * n, costUsd: 0.4 * n, partial: false, rules: tally(0, n),
    agents: Object.fromEntries(ids.map((id, i) => [id, { input: 120_000 + (i % 13) * 41_000, saved: 30_000 + (i % 11) * 17_500, ...(i % 4 === 0 && { rules: tally(i % 8 === 0 ? 1 : 0, 3 + (i % 20)) }), score: score(id, 7 + (i % 4), 60 + (i % 40)) }])),
  };
  return { agents, report, week };
}

export function HomePreview({ empty = false, busy = false, view: initialView = 'cards', weekState = 'ok', dots = true, n = 0, ready = 'off' }: { empty?: boolean; busy?: boolean; view?: AgentsView | null; weekState?: WeekState; dots?: boolean; n?: number; ready?: ReadyState }) {
  const [view, setView] = useState<AgentsView | null>(initialView);
  const [big] = useState(() => (n > 0 ? bigFleet(n) : null));
  // Pause, Stop and Resume change the sample agents in place; nothing is sent.
  const [holds, setHolds] = useState<Record<string, AgentHold | null>>({});
  const base = big ? big.agents : busy ? BUSY_AGENTS : QUIET_AGENTS;
  const agents = base.map((a) => (a.agentId in holds ? { ...a, hold: holds[a.agentId] } : a));
  const report = big ? big.report : busy ? BUSY : QUIET;
  const baseWeek = big ? big.week : busy ? BUSY_WEEK : QUIET_WEEK;
  const agentIds = base.map((a) => a.agentId).join('\n');
  const readiness = useMemo(() => sampleReadiness(agentIds.split('\n'), ready), [agentIds, ready]);
  const week = weekState === 'loading' ? null
    : weekState === 'failed' ? { ...baseWeek, calls: null, costUsd: null }
    : { ...baseWeek, days: weekState === 'none' ? {} : weekDays() };
  const reportHolds = Object.fromEntries(Object.entries({ ...report.holds, ...holds }).filter((e): e is [string, AgentHold] => !!e[1]));
  if (empty) {
    return (
      <AppShell>
        <PageHeader title="Overview" fleetId="acme-claims-prod" badge={<LiveStatus at={null} empty />} />
        <EmptyHome />
      </AppShell>
    );
  }
  return (
    <AppShell>
      <PageHeader title="Overview" fleetId={busy ? 'acme-claims-prod' : 'demo-fleet'} badge={<LiveStatus at={Date.now()} />}>
        <Button>Refresh</Button>
      </PageHeader>
      <HomeView
        report={{ ...report, holds: reportHolds }}
        agents={agents}
        changes={latestChanges(CHANGES, ACTORS, 4)}
        flaggedToday={busy ? 2 : 0}
        lastActive={{ day: addDays(localDay(), -3), runs: 47 }}
        today={busy && weekState !== 'none' ? { calls: 173, costUsd: 2.37 } : { calls: 0, costUsd: 0 }}
        failing={false}
        view={view}
        onViewChange={setView}
        todayRules={busy ? tally(2, 47) : tally(0, 0)}
        week={week}
        readiness={readiness}
        owners={{ owners: agents[1] ? { [agents[1].agentId]: { label: 'Dana Okafor', eligible: true } } : {}, partial: false }}
        flaggedDays={dots && weekState !== 'loading' ? flaggedDays() : null}
        liveFeed={<LiveFeedPanel fleetId="preview" refreshSignal={0} preview={LIVE} previewOpen={busy} />}
        fleet={{ fleetId: 'preview', preview: true }}
        onActed={(id, hold) => { if (id) setHolds((h) => ({ ...h, [id]: hold ?? null })); }}
      />
    </AppShell>
  );
}

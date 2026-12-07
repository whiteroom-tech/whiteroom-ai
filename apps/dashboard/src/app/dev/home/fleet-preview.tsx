'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@whiteroom/ui';
import { AppShell } from '@/components/AppShell';
import { LiveStatus, PageHeader } from '@/components/citadel/PageChrome';
import { HomeView, type AgentsView } from '@/components/home/HomeContent';
import type { AgentHold, AgentInfo, FleetReport } from '@/lib/whiteroom/types';
import { sampleReadiness, type ReadyState } from './readiness-sample';

// /dev/home?agents=<n>: Overview with a made-up fleet of that size (1 to 1,000), to check the
// agent list's paging. &view=cards|table picks the view; without it the fleet's size does.
// &live=1 changes one agent's status every 3 seconds, as a refresh would. &ready=<state>: the compliance
// mark (readiness-sample.ts); its reads "land" 1.5 s after the page opens and after Refresh. &slowweek=1: the
// last 7 days land 2 s after the page opens, as on a real page where the report comes first. Nothing is fetched.
const last = (n: number, tasks: number) => ({ currentShift: null, lastShift: { watchNumber: n, tasksCompleted: tasks, tokensUsed: 0, minutesWorked: 0 } });
const tally = (blocks: number, wouldBlocks: number) => ({ blocks, wouldBlocks, paused: 0, stopped: 0, toldYou: 0 });

function sampleFleet(n: number, turn: number) {
  // Some ids are long and have spaces, as a staging fleet's do.
  const ids = Array.from({ length: n }, (_, i) => `agent-${String(i + 1).padStart(4, '0')}${i % 5 === 3 ? ' hispanic_latino u1' : ''}`);
  // Every ninth agent is working; with &live=1 one more starts each turn, somewhere down the list.
  const working = (i: number) => i % 9 === 4 || (turn > 0 && i === (turn * 7) % n);
  const agents: AgentInfo[] = ids.map((agentId, i) => (working(i)
    ? { agentId, status: 'working', currentShift: { watchNumber: 3, tasksCompleted: 12 + (i % 40), minutesWorked: 4.5, tokensUsed: 0 } }
    : { agentId, status: 'idle', ...last(2 + (i % 7), 1 + (i % 9)) }));
  const report: FleetReport = {
    fleetId: 'sample-fleet', agentCount: n, holds: {}, govV1: true,
    totals: { workMinutes: 22, tokens: 1_645_000, tasks: 119, handovers: 18 },
    energySavings: { compressionRatio: 93.9, estimatedTokensSaved: 1_650_000, estimatedCostSaved: '$8.9800', totalCostSaved: '$12.3100', cacheCostSaved: '$3.3300', estimatedEnergySaved: '0.49 kWh', formula: '' },
    compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
    status: { working: agents.filter((a) => a.status === 'working').map((a) => a.agentId), resting: [], idle: agents.filter((a) => a.status === 'idle').map((a) => a.agentId), handover_out: [] },
  };
  const week = {
    calls: 40 * n, costUsd: 0.4 * n, partial: false, rules: tally(0, n), days: {},
    agents: Object.fromEntries(ids.map((id, i) => [id, {
      input: 120_000 + (i % 13) * 41_000, saved: 30_000 + (i % 11) * 17_500, ...(i % 4 === 0 && { rules: tally(i % 8 === 0 ? 1 : 0, 3 + (i % 20)) }),
      score: { agentId: id, calls: 40, completeRate: 100, costDiligence: null, speedScore: 60 + (i % 40), score: 7 + (i % 4) },
    }])),
  };
  return { agents, report, week };
}

export function FleetPreview({ agents: n, view: initialView = null, live = false, ready = 'off', slowWeek = false }: { agents: number; view?: AgentsView | null; live?: boolean; ready?: ReadyState; slowWeek?: boolean }) {
  const [view, setView] = useState<AgentsView | null>(initialView);
  const [turn, setTurn] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [holds, setHolds] = useState<Record<string, AgentHold | null>>({});
  const [marksIn, setMarksIn] = useState(false);
  const [weekIn, setWeekIn] = useState(!slowWeek);
  useEffect(() => {
    if (!slowWeek) return;
    const t = setTimeout(() => setWeekIn(true), 2000);
    return () => clearTimeout(t);
  }, [slowWeek]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setTurn((x) => x + 1), 3000);
    return () => clearInterval(t);
  }, [live]);
  useEffect(() => {
    setMarksIn(false);
    const t = setTimeout(() => setMarksIn(true), 1500);
    return () => clearTimeout(t);
  }, [refreshSignal]);
  const sample = useMemo(() => sampleFleet(n, turn), [n, turn]);
  const agents = sample.agents.map((a) => (a.agentId in holds ? { ...a, hold: holds[a.agentId] } : a));
  const ids = agents.map((a) => a.agentId).join('\n');
  const marks = useMemo(() => sampleReadiness(ids.split('\n'), ready), [ids, ready]);
  const readiness = ready === 'off' || marksIn ? marks : { kind: 'loading' as const };
  const reportHolds = Object.fromEntries(Object.entries(holds).filter((e): e is [string, AgentHold] => !!e[1]));
  return (
    <AppShell>
      <PageHeader title="Overview" fleetId="sample-fleet" badge={<LiveStatus at={Date.now()} />}>
        <Button onClick={() => setRefreshSignal((x) => x + 1)}>Refresh</Button>
      </PageHeader>
      <HomeView
        report={{ ...sample.report, holds: reportHolds }} agents={agents} changes={[]} today={{ calls: 173, costUsd: 2.37 }} failing={false}
        view={view} onViewChange={setView} todayRules={tally(2, 47)} week={weekIn ? sample.week : null} flaggedToday={0}
        liveFeed={null} fleet={{ fleetId: 'preview', preview: true }} readiness={readiness} refreshSignal={refreshSignal}
        onActed={(id, hold) => { if (id) setHolds((h) => ({ ...h, [id]: hold ?? null })); }}
      />
    </AppShell>
  );
}

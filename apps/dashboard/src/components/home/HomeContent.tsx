'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Hint, pageOf, pageOfIndex, pageSpan, Pager, SegmentedControl, SelectChip, SkeletonCard, StatCard, StatusPill } from '@whiteroom/ui';
import { AGENTS_PER_PAGE, inKeptOrder } from '@/lib/agent-paging';
import { fleetOwnersView } from '@/lib/agent-contact-actions';
import { ownerText, type FleetOwners } from '@/lib/home-owners';
import { checkWatch, fleetReport, isAuthError, listRuns, performanceFleetHourly, ruleActions, runDays } from '@/lib/whiteroom/client';
import type { AgentHold, AgentInfo, FleetHourlyResult, FleetReport } from '@/lib/whiteroom/types';
import { usePoll } from '@/hooks/usePoll';
import { safeGet, safeSet } from '@/lib/safe-storage';
import { HELP } from '@/lib/metric-definitions';
import { ROUTED_WORDS, tallyFromRuleActions, tallyTotal, type GovernanceTally } from '@/lib/governance';
import { AGENT_SORTS, attentionAfter, attentionAfterText, FIND_FROM, homeWeek, keepLastGood, loadWeekReads, weekFailures, shownAgents, TABLE_FROM, WEEK_POLL_MS, type AgentSort, type AgentWeek, type HomeWeek } from '@/lib/home-agents';
import { CHANGE_TYPES, lastActiveDay, latestChanges, ruleOutcomes, type ChangeRow } from '@/lib/home-changes';
import { auditLogByType } from '@/lib/batched-reads';
import { fetchControlActors, oldestTime, type ControlActor } from '@/lib/control-actors';
import { addDays, ignoresFlagged, localDay, runHref, runsDays, zoneName } from '@/lib/runs';
import { ROUTES } from '@/lib/routes';
import {
  afterFanOut, agentState, inferredNameNote, fanOutDue, FANOUT_START, hasUnknownAgents, mergeFanOut, overlayStatuses, reportStatuses, hoursSinceLocalMidnight, runLine, runRest, todayLeadMinutes, savedByWhiteRoom, savedByWhiteRoomHint, stateSummary, todayTotals
} from '@/lib/home';
import { LiveFeedPanel } from './LiveFeedPanel';
import { Disclosure } from '@/components/agent/Disclosure';
import { dayLabel, fmtCount, fmtTokens, partialMark, plural, usd } from '@/lib/format';
import { RULE_ACTIVITY } from '@/lib/vocab';
import { auditViewUrl } from '@/lib/audit-view';
import { SectionHeader } from '@/components/citadel/PageChrome';
import { AgentActions, type PageToast, type PageToasts } from '@/components/home/AgentActions';
import { HomeFacts } from '@/components/home/HomeFacts';
import { ScoreRing } from '@/components/home/ScoreRing';
import { LoadingLine, RefreshFailed } from '@/components/citadel/States';
import { EmptyHome } from './EmptyHome';
import { flaggedByDay, ruleBarTotal, weekChartDays } from '@/lib/home-week-chart';
import { useHomeReadiness } from '@/hooks/useHomeReadiness';
import { failingAgents, READINESS_OFF, type Readiness } from '@/lib/home-readiness';
import { ChecksKey, ReadinessCell, ReadinessHead, ReadinessMark, readinessTableClass } from './HomeReadiness';
import { hasTileTrend, homeChartCss, InputMeter, RuleBar, RuleBarLegend, SavedMeter, ThisWeekCard, TileTrend, type AgentBarMax } from './HomeCharts';

export type AgentsView = 'cards' | 'table';

/** Home's main read (the report and today's numbers), every 30 s. */
export const HOME_POLL_MS = 30_000;
/** Today's numbers reuse the week's hourly read sent this recently (half a main poll). */
const SHARED_HOURLY_MS = HOME_POLL_MS / 2;
/** How long the first week read waits for the first report's agents: a report that fails or hangs mustn't hold the week's figures back. */
export const FIRST_AGENTS_WAIT_MS = 8_000;

/** A promise with its resolve, for a value that arrives later. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The most recent day with runs, for the quiet-day box. */
export interface LastActive { day: string; runs: number }

/**
 * Home: the five-second check (mockup › Home). Today (one lead line and four
 * numbers), This week with the latest rule and agent changes beside it, the
 * agents as cards or a table, the live feed (a closed row) and a closing line.
 */
export function HomeContent({ fleetId, authKey, onAuthError, onUpdated, refreshSignal }: {
  fleetId: string;
  authKey?: string;
  onAuthError?: (msg: string) => void;
  /** Reports each refresh, for the header: when, whether it failed, and whether the fleet has no agents yet. */
  onUpdated?: (at: number | null, failing: boolean, empty: boolean) => void;
  /** Bumped by the header's Refresh button. */
  refreshSignal: number;
}) {
  const [report, setReport] = useState<FleetReport | null>(null);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  // null until the first load, so a report that lands first doesn't say "No changes yet".
  const [changes, setChanges] = useState<ChangeRow[] | null>(null);
  const [changesFailing, setChangesFailing] = useState(false);
  // The agents' contacts, for the fleet's owner only. Read when the fleet opens and on Refresh; a refused or failed read shows nothing.
  const [owners, setOwners] = useState<{ fleetId: string; value: FleetOwners } | null>(null);
  useEffect(() => {
    let live = true;
    const set = (v: FleetOwners | null) => { if (live) setOwners(v && { fleetId, value: v }); };
    fleetOwnersView(fleetId).then((v) => set(v.ok ? { owners: v.owners, partial: v.partial } : null)).catch(() => set(null));
    return () => { live = false; };
  }, [fleetId, refreshSignal]);
  // Today's figures carry the day they were read for, so they're dropped (not shown as today's) after midnight.
  const [flaggedToday, setFlaggedToday] = useState<{ day: string; count: number } | null>(null);
  const [lastActive, setLastActive] = useState<LastActive | null>(null);
  // Flagged runs on each of the last 7 days, for the This week dots; null hides the earlier days' dots.
  // They carry the day they were read for: after midnight that day is unknown until the next read, never 0.
  const [flaggedDays, setFlaggedDays] = useState<{ before: string; byDay: Record<string, number> } | null>(null);
  const [today, setToday] = useState<{ day: string; calls: number; costUsd: number; partial: boolean } | null>(null);
  const [todayFailing, setTodayFailing] = useState(false);
  const [failing, setFailing] = useState(false);
  // The viewer's pick, if any; without one, big fleets open on the table (TABLE_FROM).
  const [view, setView] = useState<AgentsView | null>(() => { const v = safeGet('wr_home_agents_view'); return v === 'table' || v === 'cards' ? v : null; });
  const [week, setWeek] = useState<HomeWeek | null>(null);
  const [todayRules, setTodayRules] = useState<{ day: string; tally: GovernanceTally } | null>(null);
  // The first report's agents, for the first week read: it's sent with the report, not after it.
  const [firstAgents] = useState(() => deferred<string[]>());
  const reportIn = useRef(false);
  // The week's hourly read as it started: today's figures come from it when it's recent.
  const weekHourly = useRef<{ at: number; read: Promise<FleetHourlyResult | null> } | null>(null);
  const fanOutClock = useRef(FANOUT_START);
  const fanOutDetails = useRef<AgentInfo[]>([]);
  // No agents yet (README › Screens › 8): check every 5 s for the first call.
  const empty = report !== null && report.agentCount === 0;
  const emptyRef = useRef(false);

  const fetchReport = useCallback(async (stale: () => boolean) => {
    const data = await fleetReport(fleetId, authKey);
    if (stale()) return;
    if (data.error) throw new Error(data.error);
    let details: AgentInfo[];
    if (data.agentDetails?.length) {
      details = data.agentDetails;
    } else if (fanOutDue(fanOutClock.current, Date.now(), hasUnknownAgents(data, fanOutDetails.current))) {
      // One agent's failed lookup must not empty the panel or show made-up
      // numbers: it keeps its last good detail (mergeFanOut), and the fan-out
      // retries with a backoff (afterFanOut). Between fan-outs, the last
      // details get the report's fresh statuses.
      const statuses = reportStatuses(data);
      const results = await Promise.all([...statuses.keys()].map((id) =>
        checkWatch(id, fleetId, authKey).then((d): AgentInfo | null => d, () => null),
      ));
      if (stale()) return;
      const merged = mergeFanOut(statuses, results, fanOutDetails.current);
      details = merged.details;
      fanOutDetails.current = details;
      fanOutClock.current = afterFanOut(fanOutClock.current, Date.now(), merged.complete);
    } else {
      details = overlayStatuses(data, fanOutDetails.current);
    }
    // The report's holds are current; older engines don't send them.
    if (data.holds) details = details.map((d) => ({ ...d, hold: data.holds![d.agentId] ?? null }));
    emptyRef.current = data.agentCount === 0;
    setReport(data);
    setAgents(details);
    reportIn.current = true;
    firstAgents.resolve(details.map((d) => d.agentId));
  }, [fleetId, authKey]);

  const fetchToday = useCallback(async (stale: () => boolean) => {
    // The day and its window are fixed when the read starts: a read that answers after midnight is still that day's.
    // The week's hourly read holds today's hours too: one sent moments ago (on load, every 5 minutes) serves both.
    const shared = weekHourly.current;
    const now = Date.now();
    const reuse = shared && now - shared.at < SHARED_HOURLY_MS && localDay(shared.at) === localDay(now) ? shared : null;
    const sharedRes = reuse ? await reuse.read : null;
    if (stale()) return;
    const ok = (r: FleetHourlyResult | null): r is FleetHourlyResult & { hourly: NonNullable<FleetHourlyResult['hourly']> } => !!r && !r.error && Array.isArray(r.hourly);
    // A shared read that failed doesn't fail today's figures: they're read on their own.
    const at = reuse && ok(sharedRes) ? reuse.at : Date.now();
    const res = reuse && ok(sharedRes) ? sharedRes : await performanceFleetHourly(fleetId, hoursSinceLocalMidnight(at), authKey);
    if (stale()) return;
    if (!ok(res)) throw new Error('hourly unavailable');
    setToday({ day: localDay(at), ...todayTotals(res.hourly, at) });
  }, [fleetId, authKey]);

  // The last 7 days (each agent's input sent and saved, rule activity and score) and today's rule
  // activity are extra: a failure hides them rather than failing the page. The week changes
  // slowly, so it's reread every 5 minutes; today's rule activity once a minute.
  // The week's reads go with the first report; only each agent's input waits for the
  // report's agent list, and the week rereads when the agents change.
  const agentIds = agents.map((a) => a.agentId);
  const agentIdsRef = useRef(agentIds);
  agentIdsRef.current = agentIds;
  const agentsKey = idsKey(agentIds);
  // The compliance mark's reads (owner, your risk, compliance status) are their own: sent when the page opens and on
  // Refresh, never by the 30-second poll below, and a failure there changes nothing else on the page.
  const readiness = useHomeReadiness(fleetId, agentIds, refreshSignal);
  // The agents the last week read asked about; null before the first.
  const weekAgents = useRef<string | null>(null);
  const { refresh: refreshWeek } = usePoll(async (stale) => {
    // Before the first report, its agents when it lands; after it, the ones shown.
    // If the first report fails or is slow, the week's figures go ahead without per-agent input (the next read has it).
    const ids = reportIn.current ? Promise.resolve(agentIdsRef.current)
      : Promise.race([firstAgents.promise, new Promise<string[]>((done) => setTimeout(() => done([]), FIRST_AGENTS_WAIT_MS))]);
    const agentIds = ids.then((list) => { if (!stale()) weekAgents.current = idsKey(list); return list; });
    // The This week dots: one 7-day run_days read with each week read, quiet day or not. It never
    // holds the week's figures back, and a failed read hides only the earlier days' dots.
    const dotsTo = localDay();
    void runDays(fleetId, { fromDay: addDays(dotsTo, -6), toDay: dotsTo }, authKey).catch(() => null).then((res) => { if (stale()) return; const byDay = flaggedByDay(res); setFlaggedDays(byDay && { before: dotsTo, byDay }); });
    const { start, audit, scores, rules, hourly, inputs } = await loadWeekReads(fleetId, authKey, {
      hourly: true, agentIds, onHourly: (read) => { weekHourly.current = { at: Date.now(), read }; },
    });
    if (stale()) return;
    // A read that failed keeps its last good figures; the others refresh.
    const next = homeWeek(audit, scores, rules, hourly, start.getTime(), inputs);
    setWeek((prev) => keepLastGood(prev, next, weekFailures({ audit, scores, rules, hourly, inputs })));
  }, { intervalMs: WEEK_POLL_MS, enabled: !!fleetId && !empty });
  useEffect(() => {
    if (weekAgents.current !== null && weekAgents.current !== agentsKey) refreshWeek();
  }, [agentsKey, refreshWeek]);

  const { refresh: refreshTodayRules } = usePoll(async (stale) => {
    const day = localDay();
    const res = await ruleActions(fleetId, { fromDay: day, toDay: day }, authKey).catch(() => null);
    // A failed read keeps the last tally; only an engine without rule actions clears it.
    if (stale() || !res) return;
    setTodayRules('unsupported' in res ? null : { day, tally: tallyFromRuleActions(res.totals) });
  }, { intervalMs: 60_000, enabled: !!fleetId && !empty });

  const actorsRef = useRef<ControlActor[]>([]);
  // Latest changes: rule and agent changes only, read by type so a busy
  // fleet's call events can't push them out, with who made each one.
  const { refresh: refreshChanges } = usePoll(async (stale) => {
    const reads = await auditLogByType(fleetId, CHANGE_TYPES, 5, authKey);
    if (stale()) return;
    // One type missing would quietly drop its changes: a partial read is a
    // failed refresh, so the last good list stays and the card says so.
    if (reads.some((r) => !r || 'error' in r || !Array.isArray(r.entries))) { setChangesFailing(true); return; }
    const entries = reads.flatMap((r) => r!.entries);
    // Names from just before the oldest change read, added to the ones already
    // known: a failed lookup (which returns none) never turns a name back into
    // "a teammate".
    const oldest = oldestTime(entries.map((e) => ({ time: String(e.timestamp ?? '') })));
    const fresh = await fetchControlActors(fleetId, oldest);
    if (stale()) return;
    const key = (a: ControlActor) => `${a.userId}|${a.action}|${a.at}|${a.agentId ?? ''}|${a.ruleId ?? ''}`;
    const known = new Map(actorsRef.current.map((a) => [key(a), a]));
    for (const a of fresh) known.set(key(a), a);
    actorsRef.current = [...known.values()];
    setChanges(latestChanges(entries, actorsRef.current, 4));
    setChangesFailing(false);
  }, { intervalMs: 60_000, enabled: !!fleetId && !empty });

  // Today's flagged runs, for the fact line; older engines don't flag runs.
  const { refresh: refreshFlagged } = usePoll(async (stale) => {
    const at = Date.now();
    const res = await listRuns(fleetId, { ...runsDays('today', at), flagged: true, pageSize: 10 }, authKey).catch(() => null);
    // A failed read keeps the last count; only an engine that can't flag runs clears it.
    if (stale() || !res) return;
    setFlaggedToday('unsupported' in res || ignoresFlagged(res.runs) ? null : { day: localDay(at), count: res.total });
  }, { intervalMs: 60_000, enabled: !!fleetId && !empty });

  // The last day with runs (up to 30 days back), for the quiet-day box: read only on a quiet day.
  const { refresh: refreshLastActive } = usePoll(async (stale) => {
    const today = localDay();
    const res = await runDays(fleetId, { fromDay: addDays(today, -29), toDay: today }, authKey).catch(() => null);
    // A failed read keeps the last day; only an engine without run_days clears it.
    if (stale() || !res) return;
    setLastActive('unsupported' in res ? null : lastActiveDay(res, today));
  }, { intervalMs: WEEK_POLL_MS, enabled: !!fleetId && !empty && today?.calls === 0 });

  const { refresh } = usePoll(async (stale) => {
    try {
      // Today's numbers failing alone shouldn't fail the page, but the two
      // cards must say they're out of date rather than look live.
      const todayOk = fetchToday(stale).then(() => true, () => false);
      await fetchReport(stale);
      const ok = await todayOk;
      if (stale()) return;
      setTodayFailing(!ok);
      setFailing(false);
      onUpdated?.(Date.now(), false, emptyRef.current);
    } catch (e) {
      if (stale()) return;
      if (isAuthError(e)) { onAuthError?.('Session expired. Please sign in again.'); return; }
      // Keep the last good data on screen and say so (README › Live updates).
      setFailing(true);
      onUpdated?.(null, true, emptyRef.current);
    }
  }, { intervalMs: empty ? 5_000 : HOME_POLL_MS, enabled: !!fleetId });

  // The last active day is read only on a quiet day, on Refresh as on the timer.
  const quietRef = useRef(false);
  useEffect(() => { quietRef.current = today?.calls === 0; }, [today]);
  // The header's Refresh button bumps refreshSignal; skip the initial value,
  // since usePoll already fetched on mount.
  const firstSignal = useRef(refreshSignal);
  useEffect(() => {
    // The week first, so today's figures share its hourly read.
    if (refreshSignal !== firstSignal.current) { refreshWeek(); refresh(); refreshTodayRules(); refreshChanges(); refreshFlagged(); if (quietRef.current) refreshLastActive(); }
  }, [refreshSignal, refresh, refreshWeek, refreshTodayRules, refreshChanges, refreshFlagged, refreshLastActive]);

  function changeView(v: AgentsView) {
    setView(v);
    safeSet('wr_home_agents_view', v);
  }

  if (!report) return <HomeSkeleton failing={failing} />;
  // Figures read for an earlier day aren't shown as today's; the polls bring today's within a minute.
  const day = localDay();
  if (empty) return <EmptyHome />;

  return (
    <HomeView
      report={report}
      agents={agents}
      changes={changes}
      changesFailing={changesFailing}
      flaggedToday={flaggedToday?.day === day ? flaggedToday.count : null}
      lastActive={lastActive}
      flaggedDays={flaggedDays?.byDay ?? null}
      flaggedBefore={flaggedDays?.before}
      today={today?.day === day ? today : null}
      todayFailing={todayFailing}
      failing={failing}
      view={view}
      onViewChange={changeView}
      week={week}
      readiness={readiness}
      refreshSignal={refreshSignal}
      todayRules={todayRules?.day === day ? todayRules.tally : null}
      liveFeed={<LiveFeedPanel fleetId={fleetId} authKey={authKey} refreshSignal={refreshSignal} />}
      fleet={{ fleetId, authKey }}
      owners={owners?.fleetId === fleetId ? owners.value : null}
      onActed={() => { refresh(); refreshChanges(); }}
      onAuthError={onAuthError}
    />
  );
}

/**
 * Home's layout from plain data, so it can be previewed with sample data
 * (/dev/home) without a fleet.
 */
export function HomeView({ report, agents, changes, changesFailing = false, flaggedToday = null, lastActive = null, flaggedDays = null, flaggedBefore, today, todayFailing = false, failing, view: viewPref, onViewChange, week = null, readiness = READINESS_OFF, refreshSignal = 0, todayRules = null, liveFeed, fleet, onActed, onAuthError, owners = null }: {
  report: FleetReport;
  agents: AgentInfo[];
  /** Latest rule and agent changes; null while the first load is pending. */
  changes: ChangeRow[] | null;
  changesFailing?: boolean;
  /** Today's flagged runs; null when unknown. */
  flaggedToday?: number | null;
  /** The last day before today with runs; null when unknown or none in 30 days. */
  lastActive?: LastActive | null;
  /** Flagged runs on each of the last 7 days (the This week dots); null when unknown. */
  flaggedDays?: Record<string, number> | null;
  /** The day that read took as today; later days' flagged runs are unknown. */
  flaggedBefore?: string;
  today: { calls: number; costUsd: number; partial?: boolean } | null;
  todayFailing?: boolean;
  failing: boolean;
  /** The viewer's pick; null lets the fleet's size choose (table above TABLE_FROM agents). */
  view: AgentsView | null;
  onViewChange: (v: AgentsView) => void;
  /** The last 7 days; null until it loads (or if it can't). */
  week?: HomeWeek | null;
  /** The compliance mark (status, with owner and your risk in its popover), from its own reads; off by default. */
  readiness?: Readiness;
  /** Bumped by the header's Refresh: the agent list is put in order again. */
  refreshSignal?: number;
  /** Today's rule activity; null when unknown. */
  todayRules?: GovernanceTally | null;
  liveFeed: React.ReactNode;
  /** The fleet, for Pause/Stop/Resume. `preview` (/dev/home) shows the controls without sending anything. */
  fleet?: { fleetId: string; authKey?: string; preview?: boolean };
  /** Each agent's contact, for the fleet's owner. null (anyone else, or not read): no owner line shows. */
  owners?: FleetOwners | null;
  /** After Pause, Stop or Resume: reload now rather than at the next poll (a preview applies the hold itself). */
  onActed?: (agentId?: string, hold?: AgentHold | null) => void;
  onAuthError?: (message: string) => void;
}) {
  const router = useRouter();
  const pane = useRef<HTMLDivElement>(null);
  const wide = useWidePane(pane);
  const [weekOpen, setWeekOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const view: AgentsView = viewPref ?? (agents.length > TABLE_FROM ? 'table' : 'cards');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<AgentSort>('attention');
  // One toast for the page: a Pause on one card replaces another card's toast.
  const [toast, setToast] = useState<PageToast | null>(null);
  const toasts: PageToasts = { current: toast, show: setToast, update: (key, t) => setToast((cur) => (cur?.key === key ? t : cur)) };
  const weeks = week?.agents ?? {};
  // Search and sort only while their controls are shown (above FIND_FROM agents): a fleet that shrinks can't stay filtered.
  const finding = agents.length > FIND_FROM;
  const failingChecks = useMemo(() => failingAgents(readiness), [readiness]);
  const fresh = shownAgents(agents, weeks, finding ? search : '', finding ? sort : 'attention', failingChecks);
  // The list a page at a time: the whole fleet is searched and sorted first, then cut, so agents needing attention are on page 1.
  // A new search, sort, view or fleet starts at page 1; a refresh keeps the page (held inside the pages there are).
  const [page, setPage] = useState(0);
  const listKey = `${report.fleetId}\n${view}\n${finding ? sort : ''}\n${finding ? search.trim() : ''}`;
  const [pagedFor, setPagedFor] = useState(listKey);
  if (pagedFor !== listKey) { setPagedFor(listKey); setPage(0); }
  // The order is kept between the 30-second refreshes, so no row moves to another page under the pointer: a row whose
  // status or figures change is updated where it is (a paused agent stays on its page, saying Paused), a new agent goes
  // last. It is worked out again on load, on Refresh, on a new search, sort, view or fleet, on going back to page 1,
  // and once each when the week's figures and the compliance marks arrive (rule activity and Most input / Most saved need
  // the week; an agent failing its checks sorts into the attention group). Those two arrivals are taken up only while
  // page 1 is shown (or on Refresh): a viewer on a later page keeps their rows until they go back to page 1.
  // The week counts as arrived on the first read that holds figures for the agents; a failed or empty one doesn't.
  const [resorts, setResorts] = useState(0);
  const arrived = { week: !!week && Object.keys(week.agents ?? {}).length > 0, marks: readiness.kind === 'ok' };
  const [taken, setTaken] = useState({ week: arrived.week, marks: arrived.marks, refresh: refreshSignal });
  const onFirstPage = pageSpan(fresh.length, pagedFor === listKey ? page : 0, AGENTS_PER_PAGE).page === 0;
  if ((onFirstPage || taken.refresh !== refreshSignal) && (taken.week !== arrived.week || taken.marks !== arrived.marks || taken.refresh !== refreshSignal)) {
    setTaken({ ...arrived, refresh: refreshSignal });
  }
  const orderKey = `${listKey}\n${taken.refresh}\n${resorts}\n${taken.week ? 'week' : ''}\n${taken.marks ? 'marks' : ''}`;
  const [kept, setKept] = useState<{ key: string; ids: string[] } | null>(null);
  const keptIds = kept?.key === orderKey ? kept.ids : null;
  if (!keptIds) setKept({ key: orderKey, ids: fresh.map((a) => a.agentId) });
  const sorted = inKeptOrder(fresh, keptIds, (a) => a.agentId);
  const paged = pageOf(sorted, pagedFor === listKey ? page : 0, AGENTS_PER_PAGE);
  const toPage = (p: number) => { if (p === 0 && paged.page !== 0) setResorts((r) => r + 1); setPage(p); };
  // Agents after this page that need someone (on hold, silent, or failing their checks): one line by the pager, to the first one's page.
  const later = paged.pages > 1 ? attentionAfter(sorted, paged.to, failingChecks) : null;
  const jump = later ? { text: attentionAfterText(later.count), page: pageOfIndex(later.index, AGENTS_PER_PAGE) } : null;
  const weekOf = (id: string) => weeks[id.toLowerCase()];
  const quiet = !!today && today.calls === 0 && !todayFailing;
  const nameNote = inferredNameNote(agents);
  const working = agents.filter((a) => agentState(a) === 'working' || agentState(a) === 'handover').length;
  const saved = savedByWhiteRoom(report.energySavings);
  const todaySub = todayFailing ? 'not updated, retrying' : 'counted hourly';
  // The charts: the week's hourly read by day, ending on today's own figures (the tiles').
  const chartDays = weekChartDays({ days: week?.days, daysBefore: week?.daysBefore, today, flaggedDays, flaggedBefore, flaggedToday });
  const tileDays = week?.days ? chartDays : null;
  // Each bar column is scaled to the largest value in it, over the whole fleet (a search doesn't rescale it).
  const barMax = agents.reduce<AgentBarMax>((m, a) => {
    const w = weekOf(a.agentId);
    return { input: Math.max(m.input, w?.input ?? 0), saved: Math.max(m.saved, w?.saved ?? 0), rules: Math.max(m.rules, w?.rules ? ruleBarTotal(w.rules) : 0) };
  }, { input: 0, saved: 0, rules: 0 });
  const canAct = (a: AgentInfo) => !!fleet && (report.govV1 || a.govV1);
  const actions = (a: AgentInfo) => canAct(a)
    ? <AgentActions agent={a} fleetId={fleet!.fleetId} authKey={fleet!.authKey} onChanged={(c) => onActed?.(a.agentId, c?.hold)} onAuthError={onAuthError} preview={fleet!.preview} toasts={toasts} />
    : null;

  const agentsSection = (
    <section key="agents" aria-labelledby="home-agents" className="wr-home-section wr-home-mid__agents">
      <SectionHeader
        id="home-agents"
        title={<>Agents <span className="wr-home-count">{fmtCount(agents.length)}</span><Hint text={HELP.agents} /></>}
        sub="Status now · tokens, savings, rule activity and score for the last 7 days."
        meta={<SegmentedControl<AgentsView> label="Agents view" value={view} onChange={onViewChange} options={[{ value: 'cards', label: 'Cards' }, { value: 'table', label: 'Table' }]} />}
      />
      {(finding || nameNote) && (
        <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
          {finding && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input type="search" className="wr-input" aria-label="Find an agent" placeholder="Find an agent" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: '1 1 14rem', minWidth: 0, maxWidth: '22rem' }} />
              <SelectChip label="Sort" value={sort} onChange={setSort} options={AGENT_SORTS} />
            </div>
          )}
          {nameNote && <p className="wr-home-note">{nameNote}</p>}
        </div>
      )}
      {agents.length === 0 ? (
        <p className="wr-home-card wr-home-empty">No agents connected yet. They appear here on their first call through WhiteRoom.</p>
      ) : sorted.length === 0 ? (
        <p className="wr-home-card wr-home-empty">No agent matches &ldquo;{search}&rdquo;.</p>
      ) : view === 'cards' ? (
        <div className="wr-home-agents">
          {paged.rows.map((a) => {
            const w = weekOf(a.agentId);
            const line = runLine(a);
            return (
              <div key={a.agentId} className="wr-agent-card">
                <div className="wr-agent-card__head">
                  {/* Name and status wrap together; a long name moves the status below it, never the score. */}
                  <span className="wr-agent-card__who">
                    <Link prefetch={false} href={agentHref(a.agentId)} className="wr-agent-card__name">{a.agentId}</Link>
                    <StatusPill state={agentState(a)} />
                    <ReadinessMark agentId={a.agentId} readiness={readiness} />
                    {owners && <span className="wr-home-table__cap" style={{ flexBasis: '100%' }} data-owner>{ownerText(owners, a.agentId)}</span>}
                  </span>
                  <span className="wr-agent-card__end">
                    {w?.score?.score != null && <ScoreRing score={w.score.score} />}
                    {actions(a)}
                  </span>
                </div>
                <div className="wr-agent-card__line">
                  {line.label}{line.run !== null && <> <Link prefetch={false} href={runHref(`${a.agentId}~${line.run}`)} className="wr-link">#{line.run}</Link></>} · {runRest(line)}
                </div>
                {w && <WeekLine agentId={a.agentId} w={w} max={barMax} />}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="wr-home-card wr-home-tablebox">
          <table className={`wr-home-table${readinessTableClass(readiness)}`}>
            <caption className="wr-sr-only">Agents</caption>
            <thead>
              <tr>
                <th scope="col">Agent</th><th scope="col">Status</th><th scope="col">Last run</th>
                <th scope="col" className="is-num">Input sent</th><th scope="col" className="is-num">Input saved, est.</th>
                <th scope="col">{RULE_ACTIVITY}</th><th scope="col">Score</th><ReadinessHead readiness={readiness} /><th scope="col" className="wr-home-table__act"><span className="wr-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {paged.rows.map((a) => {
                const w = weekOf(a.agentId);
                const line = runLine(a);
                const outcomes = w?.rules ? ruleOutcomes(w.rules) : '';
                const speed = w?.score?.speedScore;
                return (
                  // The name is the row's link; a click anywhere else on the row (not on a link or button) opens it too.
                  // Not a click in the compliance mark's popover: it is drawn outside the row, but React passes its clicks up to it.
                  <tr key={a.agentId} onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button,[role=menu],[role=status],[role=alert],dialog,[data-readiness-popover]')) router.push(agentHref(a.agentId)); }}>
                    <td className="wr-home-table__agent"><Link prefetch={false} href={agentHref(a.agentId)} className="wr-home-table__name">{a.agentId}</Link>{owners && <> <span className="wr-home-table__owner" data-owner>{ownerText(owners, a.agentId)}</span></>}</td>
                    <td><StatusPill state={agentState(a)} /></td>
                    <td>{line.tasks ? <>{line.run !== null && <><Link prefetch={false} href={runHref(`${a.agentId}~${line.run}`)} className="wr-link">#{line.run}</Link> </>}<span className="wr-home-table__cap">{line.run !== null ? '· ' : ''}{line.tasks}</span></> : <span className="wr-home-muted">—</span>}</td>
                    <td className="is-num">{w?.input !== undefined ? <Bit inCell end bar={<InputMeter agentId={a.agentId} value={w.input} max={barMax.input} />}>{fmtTokens(w.input)}</Bit> : '—'}</td>
                    <td className="is-num" style={{ color: w?.saved ? 'var(--ok)' : undefined }} title={w ? savedTitle(w) : undefined}>{w?.saved ? <Bit inCell end bar={<SavedMeter agentId={a.agentId} value={w.saved} max={barMax.saved} />}>{fmtTokens(w.saved)}</Bit> : '—'}</td>
                    <td className="wr-home-table__cap wr-home-table__rules" style={{ color: outcomes ? 'var(--tx)' : undefined }}>{outcomes && w?.rules ? <Bit inCell bar={<RuleBar agentId={a.agentId} rules={w.rules} max={barMax.rules} />}>{outcomes}</Bit> : '—'}</td>
                    <td>{w?.score?.score != null ? <span className="wr-home-table__score"><ScoreRing score={w.score.score} />{speed != null && <span className="wr-home-table__cap">Speed {(speed / 10).toFixed(1).replace(/\.0$/, '')}</span>}</span> : <span className="wr-home-muted">—</span>}</td>
                    <ReadinessCell agentId={a.agentId} readiness={readiness} />
                    <td className="is-num wr-home-table__act">{actions(a)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {view === 'table' && sorted.length > 0 && <ChecksKey readiness={readiness} />}
      {barMax.rules > 0 && sorted.length > 0 && <RuleBarLegend />}
      {sorted.length > 0 && <div className={homeChartCss.pager}><Pager label="Agents" one="agent" per={AGENTS_PER_PAGE} page={paged.page} total={sorted.length} onPage={toPage} anchorId="home-agents" jump={jump} /></div>}
      <p className="wr-home-note" style={{ marginTop: 8 }}>
        {sort === 'attention' || !finding ? 'Agents needing attention first. ' : ''}Score out of 10: clean calls, speed and cost (once a task type is set), averaged.
      </p>
    </section>
  );
  // The collapsed view: This week and Latest changes are closed rows, each saying its value in one line.
  // (Latest changes would open for a change someone else made in the last 24 h, but the page doesn't know who is viewing.)
  const changesLine = changes === null
    ? (changesFailing ? 'Couldn’t load changes. Retrying…' : 'Loading…')
    : `${changes.length === 0 ? 'No rule or agent changes yet' : `${changes[0].time}: ${changes[0].text}`}${changesFailing ? ' · couldn’t refresh' : ''}`;
  const changesCard = (
    <Disclosure key="changes" id="home-changes" title="Latest changes" summary={changesLine} tone={changes !== null && changesFailing ? 'warn' : undefined} open={changesOpen} onToggle={() => setChangesOpen((v) => !v)} flush>
      <div className="wr-home-changes">
        <p className="wr-home-changes__sub" style={{ padding: '12px 18px 4px' }}>Rule and agent changes, newest first.</p>
      {changes !== null && changesFailing && <p role="status" className="wr-home-empty">Couldn&rsquo;t refresh changes. Showing the last ones loaded; retrying&hellip;</p>}
      {changes === null
        ? <LoadingLine>{changesFailing ? 'Couldn’t load changes. Retrying…' : 'Loading…'}</LoadingLine>
        : changes.length === 0
          ? <p className="wr-home-empty">No rule or agent changes yet.</p>
          : changes.map((c) => (
            <Link prefetch={false} key={c.key} href={c.href} className="wr-home-change">
              <span className="wr-home-change__time">{c.time}</span>
              <span className="wr-home-change__text">{c.text}</span>
              <span aria-hidden="true" className="wr-home-muted">&rarr;</span>
            </Link>
          ))}
      </div>
    </Disclosure>
  );
  const weekCalls = chartDays.reduce((n, d) => n + (d.calls ?? 0), 0);
  const weekFlagged = chartDays.reduce((n, d) => n + (d.flagged ?? 0), 0);
  // Calls and flagged runs only: spend and rule activity are in the fact line and the tiles.
  const weekLine = week === null ? 'Loading…' : !week.days ? 'Couldn’t load this week' : [
    `${fmtCount(weekCalls)} model ${plural(weekCalls, 'call')}`,
    ...(weekFlagged ? [`${fmtCount(weekFlagged)} flagged ${plural(weekFlagged, 'run')}`] : []),
  ].join(' · ');
  const weekRow = (
    <Disclosure key="week" id="home-week" title="This week" summary={weekLine} tone={week?.days && weekFlagged > 0 ? 'warn' : undefined} open={weekOpen} onToggle={() => setWeekOpen((v) => !v)} flush>
      <ThisWeekCard days={chartDays} loaded={week !== null} failed={!!week && !week.days} todayFailed={todayFailing} />
    </Disclosure>
  );

  return (
    <div ref={pane} className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <div className="wr-home">
        {failing && <RefreshFailed />}
        <section aria-labelledby="home-today" className="wr-home-today">
          <h2 id="home-today" className="wr-home-today__title">Today · since 12:00 am {zoneName()}{todayLeadMinutes() > 0 && <> · may include calls from up to {todayLeadMinutes()} minutes before midnight</>}</h2>
          <HomeFacts
            agents={agents} holds={report.holds} holdsKnown={report.holds !== undefined} flaggedToday={flaggedToday} todayRules={todayRules}
            fleet={fleet?.preview ? undefined : fleet} onResumed={() => onActed?.()}
            quiet={quiet && (
              <>
                Quiet so far today.
                {lastActive && <> <strong>Last activity {dayLabel(lastActive.day)}:</strong> {fmtCount(lastActive.runs)} {plural(lastActive.runs, 'run')}.</>}
                {week && weekSentence(week) && <> This week: {weekSentence(week)}.</>}
                {' '}<Link prefetch={false} href={ROUTES.runs} className="wr-link">Open Audit &rarr;</Link>
              </>
            )}
          />
          <div className={`wr-home-strip ${homeChartCss.strip ?? ''}`}>
            <StatCard variant="card" label="Agents working" hint={HELP.agentsWorking} value={working} suffix={`/ ${fmtCount(report.agentCount)}`} sub={stateSummary(agents) || ' '} />
            <StatCard variant="card" label="Model calls" hint={HELP.modelCallsToday} value={today ? fmtCount(today.calls) : '—'} sub={today && today.calls === 0 && !todayFailing ? 'no calls yet today' : todaySub} trend={hasTileTrend(tileDays, 'calls') ? <TileTrend days={tileDays} field="calls" /> : undefined} />
            <StatCard
              variant="card"
              label="Spend"
              hint={saved ? `${HELP.spendToday} ${savedByWhiteRoomHint(saved)}` : HELP.spendToday}
              value={today ? `${usd(today.costUsd)}${partialMark(!!today.partial)}` : '—'}
              sub={saved && !todayFailing ? `${usd(saved.usd)}${partialMark(saved.partial)} saved all time, est.` : todaySub}
              trend={hasTileTrend(tileDays, 'costUsd') ? <TileTrend days={tileDays} field="costUsd" /> : undefined}
            />
            <StatCard
              variant="card" label={RULE_ACTIVITY} hint={HELP.ruleActions}
              value={todayRules ? fmtCount(tallyTotal(todayRules)) : '—'}
              sub={todayRules ? ruleOutcomes(todayRules, true) : 'not available yet'}
              subHref={todayRules && tallyTotal(todayRules) > 0 ? `${ROUTES.runs}?show=rules&day=${localDay()}` : undefined}
            />
          </div>
        </section>

        {/* This week sits above the agents with Latest changes beside it; on a narrow pane Latest changes goes below the agents.
            The order on the page is the order in the document, so the keyboard follows what is seen. */}
        {/* Both rows closed: side by side they share one height. One open: each keeps its own, so the closed one doesn't stretch. */}
        <div className="wr-home-mid" data-wide={wide || undefined} style={{ alignItems: weekOpen || changesOpen ? 'start' : undefined }}>
          {[
            weekRow,
            wide && changesCard,
            agentsSection,
            !wide && changesCard,
          ]}
        </div>

        {liveFeed}

        <p className="wr-home-close">
          Calls through WhiteRoom are recorded · <Link prefetch={false} href={ROUTES.runs} className="wr-link">Open Audit &rarr;</Link> · <Link prefetch={false} href={auditViewUrl(ROUTES.runs, '', 'trail')} className="wr-link">Check audit trail &rarr;</Link>
        </p>
      </div>
    </div>
  );
}

/** Latest changes sits beside This week from this pane width (the page column, padding and scrollbar included). */
export const WIDE_PANE_PX = 1180;

/**
 * Whether the pane is wide enough for Latest changes to sit beside This week. Measured before the first
 * paint, so nothing jumps; false where there is nothing to measure (a server render, a test).
 */
function useWidePane(pane: React.RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    const measure = () => setWide(el.offsetWidth >= WIDE_PANE_PX);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [pane]);
  return wide;
}

/** The agent list as one value, so a new agent rereads the week but a reorder doesn't. */
const idsKey = (ids: string[]) => [...ids].sort().join('\n');

/** A figure with its thin bar over it; the words stay as they were. `inCell`: in a table cell, where the bar uses the cell's padding. */
function Bit({ bar, inCell = false, end = false, children, ...rest }: { bar: React.ReactNode; inCell?: boolean; /** A number column: the bar sits at the right, over the number. */ end?: boolean; children: React.ReactNode } & React.HTMLAttributes<HTMLSpanElement>) {
  return <span {...rest} className={[homeChartCss.bit, inCell && homeChartCss.inCell, end && homeChartCss.end].filter(Boolean).join(' ')}><span className={homeChartCss.bitBar}>{bar}</span><span>{children}</span></span>;
}

/** "412K input sent · 225.8K input saved · 60 would have acted": only the parts that are known, each under its bar. */
function WeekLine({ agentId, w, max }: { agentId: string; w: AgentWeek; max: AgentBarMax }) {
  const outcomes = w.rules ? ruleOutcomes(w.rules) : '';
  const bits: React.ReactNode[] = [];
  if (w.input !== undefined) bits.push(<Bit key="u" bar={<InputMeter agentId={agentId} value={w.input} max={max.input} />}>{fmtTokens(w.input)} input sent</Bit>);
  if (w.saved) bits.push(<Bit key="s" style={{ color: 'var(--ok)' }} title={savedTitle(w)} bar={<SavedMeter agentId={agentId} value={w.saved} max={max.saved} />}>{fmtTokens(w.saved)} input saved</Bit>);
  if (outcomes && w.rules) bits.push(<Bit key="r" bar={<RuleBar agentId={agentId} rules={w.rules} max={max.rules} />}>{outcomes}</Bit>);
  if (bits.length === 0) return null;
  return <div className="wr-agent-card__week">{bits.map((b, i) => <span key={i}>{i > 0 && ' · '}{b}</span>)}</div>;
}

/** The saved figure's tooltip: what the tokens are worth at the agent's own prices, when the engine prices them. */
function savedTitle(w: AgentWeek): string | undefined {
  return w.saved && w.savedUsd != null ? `${fmtTokens(w.saved)} input tokens saved, about ${usd(w.savedUsd)} at this agent's prices (est.)` : undefined;
}

/** "$3.17 spent, rules would have acted 120 times": the spend and the rules each when known; '' when neither is. */
export function weekSentence(w: HomeWeek): string {
  const parts: string[] = [];
  if (w.costUsd !== null) parts.push(`${usd(w.costUsd)}${partialMark(w.partial)} spent`);
  if (w.rules) parts.push(weekRules(w.rules));
  return parts.join(', ');
}

/** The week's rules in a sentence: "rules would have acted 120 times" (times, not calls: two rules on one call count twice). */
export function weekRules(t: GovernanceTally): string {
  const calls = (n: number) => `${fmtCount(n)} ${plural(n, 'call')}`;
  const bits: string[] = [];
  if (t.blocks) bits.push(`blocked ${calls(t.blocks)}`);
  if (t.wouldBlocks) bits.push(`would have acted ${fmtCount(t.wouldBlocks)} ${plural(t.wouldBlocks, 'time')}`);
  if (bits.length) return `rules ${bits.join(' and ')}`;
  const n = tallyTotal(t);
  if (n) return `rules acted ${fmtCount(n)} ${plural(n, 'time')}`;
  // Nothing caught, but calls did go to a cheaper model: that is activity, and the table below says it too.
  return t.routed ? `${calls(t.routed)} ${ROUTED_WORDS}` : 'no rule activity';
}

/** Skeleton blocks at the final sizes while the first load runs; no spinner. */
function HomeSkeleton({ failing }: { failing: boolean }) {
  return (
    <div className="wr-page-body" style={{ flex: 1, minHeight: 0 }}>
      <div className="wr-home" aria-busy="true">
        {failing && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Couldn&rsquo;t load the fleet yet. Retrying&hellip;</p>}
        <div className="wr-home-strip">
          {[0, 1, 2, 3].map((i) => <SkeletonCard key={i} />)}
        </div>
        <SkeletonCard height={220} />
        <SkeletonCard height={190} />
      </div>
    </div>
  );
}

/** Agent detail for one agent. */
function agentHref(agentId: string): string {
  return `/agents/${encodeURIComponent(agentId)}`;
}

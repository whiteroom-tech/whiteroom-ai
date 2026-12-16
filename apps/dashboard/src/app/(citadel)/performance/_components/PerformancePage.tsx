'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { performanceIndex, performanceEvidence, performanceFeedback, performanceRecommendationGet, performanceFleetHourly, auditSummary, ruleActions as fetchRuleActions, performanceCostForecast, governanceList, isAuthError, feedbackErrorText } from '@/lib/whiteroom/client';
import { addDays, clampSpan, dayStart, localDay, runsDays, runsWindow, spanLabel, viewInstants, windowKey, type RunsRange, type RunsView } from '@/lib/runs';
import { legacyHoursBack, NEEDS_WINDOWS, PERF_MAX_DAYS, perfOldest, perfRangeParams, perfViewFromParams, windowUnsupported, rulesRunsHref } from '@/lib/performance-range';
import { syncQueryParams } from '@/lib/url';
import { agentTotalsFromBuckets, cacheSavedTotal, routeWatchTotal, dailySavingsFromBuckets, savedByDay, savingsDollars, type DaySavings, type GovSavings } from '@/lib/analytics-metrics';
import { LoadFailed, LoadingLine, RefreshFailed } from '@/components/citadel/States';
import { usePoll } from '@/hooks/usePoll';
import { WEEK_POLL_MS } from '@/lib/home-agents';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { useViewerZone } from '@/hooks/useViewerZone';
import { NO_EXTRAS, readSnapshot, saveSnapshot, updateSnapshot, type OverviewExtras } from '@/lib/performance-snapshot';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { LiveStatus, PageHeader } from '@/components/citadel/PageChrome';
import type { PerformanceIndexResult, PerformanceEvidenceResult, FleetHourlyResult } from '@/lib/whiteroom/types';
import { rangeHoldsWeek, WEEK_HOURS, WEEK_READ_TTL_MS, weekHourlyFrom } from '@/lib/performance-overview';
import { priorFits, priorWindow } from '@/lib/performance-charts';
import { countsFromRuleActions, governanceFromSummary, type GovernanceCounts } from '@/lib/governance';
import { Banner } from '@whiteroom/ui';
import { RangeDates, RangeMenu } from '@/components/citadel/RangePicker';
import { SNOOZE_DAYS } from '@/lib/diagnosis/copy';
import { feedbackOrThrow, sendWithFindingRecovery } from '@/lib/diagnosis/feedback';
import { IndexView, type FeedbackResult } from './IndexView';
import type { BusinessCaseMarker } from '@/lib/roi/marker';
import { EvidenceView } from './AgentEvidence';

type ViewMode = 'index' | 'evidence';

/** An agent's own page: where ?view=agent and agent links now go. */
const agentPage = (agentId: string) => `/agents/${encodeURIComponent(agentId)}`;

/** Said when the engine can't read 30 days or a custom range yet. */
const OLD_ENGINE_NOTE = '30 days and Custom aren’t available yet. Showing 7 days.';

export function PerformancePage({ retentionDays, businessCase = null, linkedCases = null }: {
  /** How many days the account's plan keeps; bounds the Custom pickers. */
  retentionDays?: number;
  /** Cost's business case row, read by the server component on load; never fetched here. Null: no row. */
  businessCase?: BusinessCaseMarker | null;
  /** Business cases tracking a fleet, by fleet id, read with the page like businessCase: the current fleet's wins. */
  linkedCases?: Record<string, BusinessCaseMarker> | null;
}) {
  const auth = useFleetAuth();
  const { fleetId, authKey, resetSession } = auth;
  const authenticated = auth.status === 'authenticated';
  const router = useRouter();
  const searchParams = useSearchParams();

  // View, agent, and range live in the URL (?view=…&agent=…&range=…&from=…&to=…) so
  // they survive refresh and can be deep-linked; invalid values fall back to
  // defaults. Per-agent numbers live on the agent's own page: an old
  // ?view=agent link goes there, and so does ?view=evidence, which needs a
  // finding id that isn't in the URL.
  // Read once on arrival: the evidence view writes ?view=evidence itself, which mustn't send it away.
  const [legacyAgent] = useState(() => {
    const v = searchParams.get('view');
    const a = searchParams.get('agent');
    return (v === 'agent' || v === 'evidence') && a ? a : null;
  });
  useEffect(() => { if (legacyAgent) router.replace(agentPage(legacyAgent)); }, [legacyAgent, router]);
  const [view, setView] = useState<ViewMode>('index');
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [selectedRecId, setSelectedRecId] = useState<string | null>(null);
  // Recommendations opened past its first rows: held here so it's still open after "See why" and back; another fleet starts closed.
  const [recsExpanded, setRecsExpanded] = useState(false);
  useEffect(() => { setRecsExpanded(false); }, [fleetId]);
  // The range, as on Runs: Today, 7 or 30 of the viewer's days, or a custom
  // from-day/to-day (at most 31 days, within what the plan keeps).
  const oldest = perfOldest(retentionDays);
  const [rangeView, setRangeView] = useState<RunsView>(() => perfViewFromParams(searchParams, oldest));
  // The engine can't read 30 days or Custom (older than explicit windows): those are off, with a note,
  // until the page loads again (an engine upgrade shows on the next load).
  const [windowsOff, setWindowsOff] = useState(false);
  const span = runsWindow(rangeView);
  // A new saved zone moves the days, so it re-renders this page (and re-keys it).
  const zone = useViewerZone();
  // The window on screen as resolved now: fetching, matching data to it and the
  // snapshot cache all use this one key (its days and zone).
  const currentKey = windowKey(rangeView);

  // Keep the URL in sync: defaults drop their param; leaving agent/evidence
  // views removes ?agent.
  useEffect(() => {
    // An old per-agent link is on its way to the agent's page: rewriting this
    // page's URL now would replace that navigation.
    if (legacyAgent) return;
    syncQueryParams(router, {
      ...perfRangeParams(rangeView),
      view: view === 'index' ? null : view,
      agent: view === 'index' ? null : selectedAgent,
    });
  }, [router, rangeView, view, selectedAgent, legacyAgent]);
  const openAgent = useCallback((id: string) => router.push(agentPage(id)), [router]);
  // The overview as last shown for this fleet and range: on a return visit it's
  // on screen at once, and the refresh below replaces it.
  const [shown] = useState(() => readSnapshot(fleetId, currentKey));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // When the shown index data arrived, for the refresh-failed line.
  const [loadedAt, setLoadedAt] = useState<number | null>(shown?.loadedAt ?? null);
  // audit_summary failed: savings and rule counts are unknown, not zero (M13).
  const [auditFailed, setAuditFailed] = useState(shown?.auditFailed ?? false);

  const [indexData, setIndexData] = useState<PerformanceIndexResult | null>(shown?.indexData ?? null);
  const [hourlyData, setHourlyData] = useState<FleetHourlyResult | null>(shown?.hourlyData ?? null);
  const [evidenceData, setEvidenceData] = useState<PerformanceEvidenceResult | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<{ recId: string; message: string } | null>(null);
  const [govSavings, setGovSavings] = useState<GovSavings | null>(shown?.govSavings ?? null);
  const [govCounts, setGovCounts] = useState<GovernanceCounts | null>(shown?.govCounts ?? null);
  const [savingsDays, setSavingsDays] = useState<DaySavings[] | null>(shown?.savingsDays ?? null);
  const [agentIds, setAgentIds] = useState<string[] | null>(shown?.agentIds ?? null);
  const [extra, setExtra] = useState<OverviewExtras>(shown?.extras ?? NO_EXTRAS);
  // The window the overview on screen was read for. Only data for the current
  // window is shown as it; while another loads, the old figures keep their own dates.
  const [dataSpan, setDataSpan] = useState<{ key: string; fromDay: string; toDay: string } | null>(shown ? { key: currentKey, ...span } : null);

  // Monotonic request ids, one per fetch key: a response is applied only if it
  // is still the newest request for that key, so rapid Today→7 days→30 days clicks (or
  // switching agents mid-flight) can't render a stale response.
  const indexReq = useRef(0);
  // By day's week of hourly rows, kept a few minutes per fleet (WEEK_READ_TTL_MS).
  const weekRead = useRef<{ fleetId: string; at: number; data: FleetHourlyResult } | null>(null);
  // The last durable rule counts (engine rule_actions) for a fleet and range: a refresh of the same range keeps them
  // until its own land, so the audit log's counts (no paused, stopped or alerted) never stand in for a moment and
  // flip what the Rules card says, or reopen By rule after it was closed.
  const durable = useRef<{ fleetId: string; key: string; counts: GovernanceCounts; byRuleId: OverviewExtras['byRuleId'] } | null>(null);
  // The last rule counts shown for a fleet and range: a failed read of the same range keeps them, so By rule's
  // trigger doesn't clear and the next good read doesn't reopen it after it was closed.
  const lastCounts = useRef<{ fleetId: string; key: string; counts: GovernanceCounts } | null>(null);
  const evidenceReq = useRef(0);
  // When the last read succeeded, for the poll's pace.
  const lastGoodRead = useRef(0);
  // The foreground read in flight (a range change, Try again, midnight), else 0.
  // A background poll waits for it rather than start a newer read over it.
  const foreground = useRef(0);

  /**
   * Reads the overview. A background read (the poll) leaves the page as it
   * is while it runs: no dimming, and the last error stands until it succeeds.
   */
  const fetchIndex = useCallback(async ({ background = false }: { background?: boolean } = {}) => {
    if (!fleetId) return;
    if (background && foreground.current) return;
    const req = ++indexReq.current;
    const stale = () => indexReq.current !== req;
    if (!background) { foreground.current = req; setLoading(true); setError(''); }
    // The range's days as instants, worked out now, so a tab left open past midnight moves on.
    // One clock reading for both, so the key always names the days actually read.
    const now = Date.now();
    const days = runsWindow(rangeView, now);
    const key = windowKey(rangeView, now);
    const w = viewInstants(rangeView, now);
    try {
      const weekStart = dayStart(addDays(localDay(now), -6)); // the Savings chart's 7 calendar days
      // Totals the engine computes over the whole stored audit trail (Phase 1
      // spec H1): the range for savings and rule counts, and 7 calendar days
      // for the chart.
      // By day needs the week's input by hour: the range's read when it holds the 7 days, else
      // its own read, reused for a few minutes (it changes by the day, not each refresh).
      const holdsWeek = rangeHoldsWeek(w, weekStart);
      const cachedWeek = weekRead.current?.fleetId === fleetId && Date.now() - weekRead.current.at < WEEK_READ_TTL_MS ? weekRead.current.data : null;
      const weekHourlyRead = holdsWeek || cachedWeek ? null : performanceFleetHourly(fleetId, WEEK_HOURS, authKey).catch(() => null);
      const [idx, hourly, audit, week, forecast, gov, weekHourlyOwn] = await Promise.all([
        // An engine older than explicit windows refuses 30 days with its own reason.
        performanceIndex(fleetId, undefined, authKey, w).catch((e: unknown) => { if (windowUnsupported({ error: e }, w.to)) return null; throw e; }),
        // Extra like the reads below: a failure leaves the chart out, not the page. A rejected
        // session still fails the read, since this request can be the one that sees it.
        performanceFleetHourly(fleetId, legacyHoursBack(w), authKey, w).catch((e: unknown) => { if (isAuthError(e)) throw e; return null; }),
        auditSummary(fleetId, w.from, authKey, undefined, undefined, w.to).catch(() => null),
        auditSummary(fleetId, weekStart, authKey).catch(() => null),
        // Hourly cost: the fleet's rate per working hour, last 14 days.
        performanceCostForecast(fleetId, undefined, authKey).catch(() => null),
        // Control: the rules, for their modes and names.
        governanceList(fleetId, authKey).catch(() => null),
        weekHourlyRead,
      ]);
      if (stale()) return;
      if (weekHourlyRead && weekHourlyOwn && !weekHourlyOwn.error) weekRead.current = { fleetId, at: Date.now(), data: weekHourlyOwn };
      // 30 days or Custom on an engine that can't read them: off, with a note, and back to 7 days.
      if (!idx || windowUnsupported(idx, w.to)) {
        setWindowsOff(true);
        setRangeView({ range: '7d', day: null });
        return;
      }
      if (idx.error) { setError(idx.error); return; }
      const loadedNow = Date.now();
      // A failed hourly read clears the chart rather than leave the last range's under the new label (M13).
      const hourlyShown = !hourly || hourly.error ? null : hourly;
      const daysShown = week?.savingsBuckets ? dailySavingsFromBuckets(week.savingsBuckets, 7, loadedNow) : null;
      // The engine's savings (audit M07): per agent-day, each agent at its own input price.
      const fromAudit = audit?.savingsBuckets ? governanceFromSummary(audit.governance) : null;
      const kept = fromAudit && durable.current?.fleetId === fleetId && durable.current.key === key ? durable.current : null;
      const extras: OverviewExtras = {
        workingHour: forecast && !forecast.error && typeof forecast.burnRateUsdPerHour === 'number'
          ? { usdPerHour: forecast.burnRateUsdPerHour, lookbackHours: forecast.burnLookbackHours ?? null, unpriced: !!forecast.costUnavailable } : null,
        rules: gov?.rules ?? null,
        unknownRules: gov?.unknownRules,
        byRuleId: kept?.byRuleId,
        weekHourly: weekHourlyFrom(holdsWeek, hourlyShown, weekHourlyRead ? weekHourlyOwn : cachedWeek),
        usdByDay: week?.savingsByDay ? savedByDay(week.savingsByDay, week.cacheByDay) : null,
        cacheSaved: cacheSavedTotal(audit?.cacheByDay),
        savedByDay: audit?.savingsByDay ? savedByDay(audit.savingsByDay, audit.cacheByDay) : null,
        routeWatch: routeWatchTotal(audit?.routeByDay, audit?.routeNet, audit?.routeAgreement),
      };
      const snapshot = {
        indexData: idx,
        hourlyData: hourlyShown,
        savingsDays: daysShown,
        govSavings: audit?.savingsBuckets ? savingsDollars(audit.savingsBuckets, audit.savings) : null,
        govCounts: kept?.counts ?? fromAudit ?? (lastCounts.current?.fleetId === fleetId && lastCounts.current.key === key ? lastCounts.current.counts : null),
        agentIds: audit?.savingsBuckets ? agentTotalsFromBuckets(audit.savingsBuckets).map((t) => t.agent) : null,
        auditFailed: !audit?.savingsBuckets,
        loadedAt: loadedNow,
        extras,
      };
      setIndexData(snapshot.indexData);
      setLoadedAt(snapshot.loadedAt);
      setHourlyData(snapshot.hourlyData);
      setSavingsDays(snapshot.savingsDays);
      setGovSavings(snapshot.govSavings);
      setGovCounts(snapshot.govCounts);
      if (snapshot.govCounts) lastCounts.current = { fleetId, key, counts: snapshot.govCounts };
      setAgentIds(snapshot.agentIds);
      setAuditFailed(snapshot.auditFailed);
      setExtra(extras);
      setDataSpan({ key, fromDay: days.fromDay, toDay: days.toDay });
      setError('');
      lastGoodRead.current = Date.now();
      saveSnapshot(fleetId, key, snapshot);
      if (fromAudit) {
        // Durable counts (engine rule_actions) replace the audit log's when they arrive.
        // The range's days in the viewer's zone: the same window as the reads above.
        void fetchRuleActions(fleetId, days, authKey).then(
          (d) => {
            if (stale() || 'unsupported' in d) return;
            const counts = countsFromRuleActions(d, fromAudit.byRule);
            durable.current = { fleetId, key, counts, byRuleId: d.byRuleId };
            lastCounts.current = { fleetId, key, counts };
            setGovCounts(counts);
            const withIds = { ...extras, byRuleId: d.byRuleId };
            setExtra(withIds);
            updateSnapshot(fleetId, key, { govCounts: counts, extras: withIds });
          },
          () => {},
        );
      }
    } catch (e) {
      if (stale()) return;
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      setError('Failed to load performance data.');
    } finally {
      // Whichever read finishes newest ends the loading state, so a superseded
      // one can never leave the page dimmed.
      if (foreground.current === req) foreground.current = 0;
      if (!stale()) setLoading(false);
    }
  }, [fleetId, rangeView, authKey, resetSession]);

  // A range already seen shows its last overview at once; the refresh replaces it.
  const showRange = (next: RunsView) => {
    setRangeView(next);
    const now = Date.now(); // one reading for the days and their key
    const d = runsWindow(next, now);
    const key = windowKey(next, now);
    const snap = readSnapshot(fleetId, key);
    if (!snap) return;
    setDataSpan({ key, ...d });
    setIndexData(snap.indexData);
    setHourlyData(snap.hourlyData);
    setSavingsDays(snap.savingsDays);
    setGovSavings(snap.govSavings);
    setGovCounts(snap.govCounts);
    setAgentIds(snap.agentIds);
    setAuditFailed(snap.auditFailed);
    setExtra(snap.extras ?? NO_EXTRAS);
    setLoadedAt(snap.loadedAt);
  };
  // The menu: Custom starts from the last 30 days until an end is moved, as on Runs.
  const pickRange = (r: RunsRange) => {
    if (r === rangeView.range) return;
    if (r !== 'custom') { showRange({ range: r, day: null }); return; }
    const d = runsDays('30d');
    showRange({ range: 'custom', day: null, from: d.fromDay, to: d.toDay });
  };
  // A custom end moved: kept to 31 days within what the plan keeps; the end moved wins.
  const moveEnd = (end: 'from' | 'to', day: string) => {
    const c = clampSpan(end === 'from' ? day : span.fromDay, end === 'to' ? day : span.toDay, { today: localDay(), oldest, moved: end, maxDays: PERF_MAX_DAYS });
    if (c.from === span.fromDay && c.to === span.toDay && rangeView.range === 'custom') return;
    showRange({ range: 'custom', day: null, from: c.from, to: c.to });
  };

  const fetchEvidence = useCallback(async (findingId: string) => {
    if (!fleetId) return;
    const req = ++evidenceReq.current;
    const stale = () => evidenceReq.current !== req;
    setLoading(true);
    try {
      const data = await performanceEvidence(fleetId, findingId, authKey);
      if (stale()) return;
      if (data.error) { setError(data.error); return; }
      setEvidenceData(data);
    } catch (e) {
      if (stale()) return;
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      setError('Failed to load evidence.');
    }
    finally { if (!stale()) setLoading(false); }
  }, [fleetId, authKey, resetSession]);

  // The overview keeps itself current, as the header's "Live · updated" says: every
  // few minutes (its heavy totals change slowly, as on Home), every minute while a
  // read is failing, which is what "Retrying" promises. One steady minute tick that
  // reads only when one of those is due, so the pace never re-arms the poll.
  // usePoll pauses while the tab is hidden, and reads once when the overview opens.
  const failing = useRef(false);
  failing.current = !!error;
  usePoll(() => {
    const due = failing.current || Date.now() - lastGoodRead.current >= WEEK_POLL_MS;
    return due ? fetchIndex({ background: true }) : undefined;
  }, {
    intervalMs: 60_000,
    enabled: authenticated && view === 'index' && !legacyAgent,
  });
  // The Savings chart is 7 local calendar days: just after local midnight the
  // page reads again so it moves to the new day, even for a range whose own
  // days don't move (a custom range in the past). The timer only counts
  // midnights; the read is the one below, so a midnight that also moves the
  // range's days still reads once.
  const [midnights, setMidnights] = useState(0);
  useEffect(() => {
    if (!authenticated || view !== 'index') return;
    const next = dayStart(addDays(localDay(), 1)).getTime() + 5_000;
    // Bumping `midnights` re-runs this effect, which arms the next midnight.
    const t = setTimeout(() => setMidnights((n) => n + 1), next - Date.now());
    return () => clearTimeout(t);
  }, [authenticated, view, midnights, zone]);
  // A new window (range, custom days, saved zone), fleet or day reads at once, dimmed.
  const readFor = useRef(`${fleetId}|${currentKey}|${midnights}`);
  useEffect(() => {
    const next = `${fleetId}|${currentKey}|${midnights}`;
    if (readFor.current === next) return;
    readFor.current = next;
    if (authenticated && view === 'index' && !legacyAgent) void fetchIndex();
  }, [fleetId, currentKey, midnights, authenticated, view, legacyAgent, fetchIndex]);
  useEffect(() => { if (authenticated && view === 'evidence' && selectedFindingId) fetchEvidence(selectedFindingId); }, [authenticated, view, selectedFindingId, fetchEvidence]);

  // The tiles' dashed lines: the whole days before the range, by hour. Past days never change,
  // so a reply is kept per fleet and window and read again only when the range, the fleet or
  // the local day changes. It is sent once the tiles are on screen (never with the first reads),
  // and only when the index, loaded for this fleet, has a prior period. A refused or failed read (an engine near its
  // history limit, or one older than windows) means no dashed line and no error; it isn't kept,
  // and isn't tried again until its window is shown again (switch away and back), so a refresh or a failure retry sends nothing.
  // A read still out is waited for, never asked twice (`priorAsked`, by window id); a good reply is kept
  // for its own window and drawn if that window is the one on screen.
  const priorReads = useRef(new Map<string, FleetHourlyResult>());
  const priorAsked = useRef(new Map<string, Promise<void>>());
  const priorWanted = useRef<string | null>(null);
  const priorRefused = useRef<string | null>(null);
  const [priorHourly, setPriorHourly] = useState<{ id: string; data: FleetHourlyResult } | null>(null);
  // Only for the fleet whose overview is on screen: after a fleet switch, the last fleet's tiles stay (dimmed) until the new index lands.
  const indexIsFleets = !!indexData && (indexData.fleetId ?? fleetId) === fleetId;
  const hasPrevious = indexIsFleets && !loading && !!indexData?.previous;
  const shownKey = dataSpan?.key ?? null;
  const shownFrom = dataSpan?.fromDay ?? null;
  const shownTo = dataSpan?.toDay ?? null;
  const priorId = fleetId && shownKey ? `${fleetId}|${shownKey}` : null;
  useEffect(() => {
    if (!authenticated || view !== 'index' || legacyAgent || !fleetId || !priorId || !shownFrom || !shownTo || shownKey !== currentKey || !hasPrevious) return;
    priorWanted.current = priorId;
    if (priorRefused.current !== priorId) priorRefused.current = null;
    const kept = priorReads.current.get(priorId);
    if (kept) { setPriorHourly((p) => (p?.id === priorId ? p : { id: priorId, data: kept })); return; }
    if (priorAsked.current.has(priorId) || priorRefused.current === priorId) return;
    const w = priorWindow({ fromDay: shownFrom, toDay: shownTo }, zone ?? undefined);
    // Refused while its window is still on screen: not asked again until the window is shown again.
    const refused = () => { if (priorWanted.current === priorId) priorRefused.current = priorId; };
    // No hours_back: an engine that reads only that would answer with the current window.
    priorAsked.current.set(priorId, performanceFleetHourly(fleetId, undefined, authKey, w).then(
      (res) => {
        priorAsked.current.delete(priorId);
        if (!res || res.error || !priorFits(res.period, w)) { refused(); return; }
        priorReads.current.set(priorId, res);
        if (priorWanted.current === priorId) setPriorHourly({ id: priorId, data: res });
      },
      () => { priorAsked.current.delete(priorId); refused(); },
    ));
  }, [authenticated, view, legacyAgent, fleetId, authKey, priorId, shownKey, shownFrom, shownTo, currentKey, hasPrevious, zone]);

  async function handleFeedback(recId: string, findingVersion: string, action: 'dismiss' | 'snooze' | 'implemented', reason?: string, recover?: boolean): Promise<FeedbackResult> {
    if (!fleetId) return 'failed';
    setFeedbackLoading(recId);
    setFeedbackError(null);
    try {
      const send = async (fv: string) => {
        const res = await performanceFeedback(fleetId, {
          recommendationId: recId, findingVersion: fv, action, reason,
          snoozeDays: action === 'snooze' ? SNOOZE_DAYS : undefined,
          idempotencyKey: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        }, authKey);
        feedbackOrThrow(res);
      };
      let result: FeedbackResult = 'done';
      if (recover) {
        const sent = await sendWithFindingRecovery({ send, reload: () => performanceRecommendationGet(fleetId, recId, authKey) }, findingVersion);
        if (sent.kind === 'failed') throw sent.error;
        result = sent.kind;
      } else {
        await send(findingVersion);
      }
      fetchIndex();
      return result;
    } catch (e) {
      setFeedbackError({ recId, message: feedbackErrorText(e) });
      return 'failed';
    }
    finally { setFeedbackLoading(null); }
  }

  // Whether the overview on screen was read for the window picked now.
  const dataMatches = dataSpan?.key === currentKey;
  // "today", "last 7 days", "Oct 1 – Oct 20", for the lead line and section metas. (The Savings chart is always 7 days.)
  // Figures from another window (dimmed while the picked one loads) say their own dates.
  const rangeLabel = dataMatches || !dataSpan ? spanLabel(rangeView) : spanLabel({ range: 'custom', day: null, from: dataSpan.fromDay, to: dataSpan.toDay });
  // The overview is shown only as what it is: the picked window's, or another's while that loads.
  const overviewShown = view === 'index' && !!indexData && (dataMatches || loading);

  // A refetch is in flight while the previous data is still on screen
  // (e.g. switching 24h→3d, or picking another agent).
  const refreshing = loading && (view === 'index' ? indexData != null : evidenceData != null);

  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  // An old per-agent link: on its way to the agent's page.
  if (legacyAgent) return <LoadingLine>Opening {legacyAgent}&hellip;</LoadingLine>;

  return (
    <div className="flex flex-col" style={{ minWidth: 0, minHeight: 0, flex: 1 }}>
      <PageHeader
        fleetId={fleetId}
        badge={view === 'index' ? <LiveStatus at={dataMatches ? loadedAt : null} failing={!!error && !!indexData} /> : undefined}
        title={view === 'index' ? 'Performance and Cost' : <>
          <button onClick={() => { setView('index'); setSelectedAgent(null); setSelectedFindingId(null); }} className="wr-crumb-btn">Performance and Cost</button>
          {selectedAgent && (
            <>
              <span style={{ color: 'var(--tx3)' }}>/</span>
              <button onClick={() => openAgent(selectedAgent)} className="wr-crumb-btn wr-agent-name">{selectedAgent}</button>
            </>
          )}
          <span style={{ color: 'var(--tx3)' }}>/</span>
          <span style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--tx)' }}>Evidence</span>
        </>}
      >
        <RangeMenu value={rangeView.range} onChange={pickRange} unavailable={windowsOff ? NEEDS_WINDOWS : []} unavailableTitle="Not available yet" />
      </PageHeader>

      {/* Custom's days, and why 30 days and Custom are off: outside the dimmed body, so they stay usable while a range loads. */}
      {view === 'index' && (rangeView.range === 'custom' || windowsOff) && (
        <div className="wr-runs-filters" style={{ padding: '16px 24px 0' }}>
          {rangeView.range === 'custom' && (
            <RangeDates idPrefix="perf" fromDay={span.fromDay} toDay={span.toDay} oldest={oldest} today={localDay()} maxDays={PERF_MAX_DAYS}
              onFrom={(d) => moveEnd('from', d)} onTo={(d) => moveEnd('to', d)} />
          )}
          {windowsOff && <span className="wr-cap">{OLD_ENGINE_NOTE}</span>}
        </div>
      )}

      {/* Content — dimmed while a range fetch is in flight over data already
          on screen, so stale charts read as "refreshing", not current. */}
      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', ...(refreshing ? { opacity: 0.55, pointerEvents: 'none' as const, transition: 'opacity 0.15s' } : { transition: 'opacity 0.15s' }) }}>
        {/* With data on screen, a failed refresh keeps it and says so; with
            nothing yet, the error stands alone. */}
        {error && (view === 'index' ? overviewShown : evidenceData)
          ? <div style={{ marginBottom: 16 }}><RefreshFailed since={view === 'index' ? loadedAt : null} /></div>
          : error && view === 'index'
            ? <div style={{ marginBottom: 16 }}><LoadFailed what="performance data" onRetry={() => void fetchIndex()} /></div>
            : error && <div style={{ marginBottom: 16 }}><Banner variant="error">{error}</Banner></div>}
        {loading && !overviewShown && view === 'index' && <LoadingLine padded={false}>Loading performance&hellip;</LoadingLine>}

        {overviewShown && <IndexView data={indexData} hourlyData={hourlyData} auditFailed={auditFailed} govSavings={govSavings} govCounts={govCounts} savingsDays={savingsDays} agentIds={agentIds} rangeLabel={rangeLabel} fleetId={fleetId!} authKey={authKey}
          workingHour={extra.workingHour} rules={extra.rules} unknownRules={extra.unknownRules} byRuleId={extra.byRuleId} weekHourly={extra.weekHourly} usdByDay={extra.usdByDay} cacheSaved={extra.cacheSaved ?? null} routeWatch={extra.routeWatch ?? null}
          span={dataSpan} savedByDay={extra.savedByDay ?? null} priorHourly={priorHourly && indexIsFleets && priorHourly.id === priorId ? priorHourly.data : null}
          recsExpanded={recsExpanded} onRecsExpanded={setRecsExpanded} businessCase={(fleetId && linkedCases?.[fleetId]) || businessCase} runsHref={rulesRunsHref(rangeView, dataMatches || !dataSpan ? null : dataSpan)}
          onSelectAgent={openAgent} onSelectEvidence={(id, agent, recId) => { setSelectedAgent(agent); setSelectedFindingId(id); setSelectedRecId(recId ?? null); setView('evidence'); }} onFeedback={handleFeedback} feedbackLoading={feedbackLoading} feedbackError={feedbackError} />}
        {view === 'evidence' && evidenceData && <EvidenceView data={evidenceData} fleetId={fleetId} recommendationId={selectedRecId} authKey={authKey} />}
      </div>

    </div>
  );
}


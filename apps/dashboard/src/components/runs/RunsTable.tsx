'use client';

import { RULE_ACTIVITY } from '@/lib/vocab';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Button, DataTable, Hint, Icon, SegmentedControl, SelectChip, Toast, FONT_MONO } from '@whiteroom/ui';
import { counted, fmtCount, fmtTime, plural, usd } from '@/lib/format';
import { exportCallsPage, trustedSigningKeys, fleetReport, isAuthError, listRuns, runDays, runHours } from '@/lib/whiteroom/client';
import type { RunDayCount, RunHourCount, RunSummary } from '@/lib/whiteroom/types';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { usePoll } from '@/hooks/usePoll';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { LiveStatus, PageHeader } from '@/components/citadel/PageChrome';
import { LoadingLine, RefreshFailed } from '@/components/citadel/States';
import { RangeDates, RangeMenu } from '@/components/citadel/RangePicker';
import { EventFeedRuns } from '@/components/runs/EventFeedRuns';
import { reportStatuses } from '@/lib/home';
import { addDays, clampSpan, collectRuns, runDayLabel, hourLabel, exportDays, fmtClockLength, fmtStarted, ignoresFlagged, ignoresHour, ignoresRuleActivity, localDay, MAX_SPAN_DAYS, oldestKept, runHref, runsDays, runsExportHeader, runsExportRow, runsFiltersFromParams, runsFiltersUrl, RUNS_LIST_URL_KEY, runsTitle, runsWindow, spanLabel, standOut, stripDays, stripEndFor, validDay, zoneName, type ExportSpan, type RunsFilters, type RunsRange, type RunsShow, type RunsView } from '@/lib/runs';
import { DayStrip } from '@/components/runs/DayStrip';
import { HourStrip } from '@/components/runs/HourStrip';
import { ExportRunsDialog } from '@/components/runs/RunsDialogs';
import { buildCallExport, CallExportRefused } from '@/lib/call-export';
import { SIGNATURE_LINE } from '@/lib/export-verify';
import { saveBlob } from '@/lib/download';
import { safeSessionSet } from '@/lib/safe-storage';
import { buildWorkbook, downloadWorkbook } from '@/lib/xlsx';
import css from '@/components/runs/runs.module.css';

const PAGE = 25;
/** An export reads at most this many pages of 50; past it, the file says it's the newest N. */
const EXPORT_MAX_PAGES = 100;

const STRIP_DAYS = 30;

/**
 * What stood out, as the table and phone list show it: one chip with the run's
 * one stand-out text. Every mark and colour is as it always was: a flag's ⚠ in
 * the warn colour, a shield for a rule (red when it blocked), red with its
 * icon for failed calls. A clean run is "—".
 */
export function StandOutCell({ run }: { run: RunSummary }) {
  const s = standOut(run);
  if (s.tone === 'clean') return <span style={{ color: 'var(--tx3)' }}>—</span>;
  return (
    <span className={`wr-standout ${css.chip} ${css[s.tone] ?? ''}`.trimEnd()}>
      {s.tone === 'blocked' || s.tone === 'rule' ? <span className={css.icon}><ShieldIcon /></span>
        : s.tone === 'flag' ? <span className={css.icon}><Icon name="alert" size={14} /></span>
        : s.tone === 'failed' ? <span className={css.icon}><Icon name="alertCircle" size={14} /></span> : null}
      <span className="wr-standout__text">{s.text}</span>
    </span>
  );
}

function ShieldIcon() {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ flex: 'none' }}><path d="M7 1.5l5 2v3.5c0 3-2.2 4.8-5 5.5-2.8-.7-5-2.5-5-5.5V3.5z" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>;
}

/** A run's name as one real link: "lead-agent #12" (opens in a new tab with a middle click). */
function RunLink({ run, onOpen, className = 'wr-runlink' }: { run: RunSummary; onOpen: () => void; className?: string }) {
  return (
    <Link href={runHref(run.runId)} className={className} onClick={onOpen}>
      <span style={{ fontFamily: FONT_MONO }}>{run.agentId}</span> <span className="wr-runlink__n">#{run.shift}</span>
    </Link>
  );
}

/**
 * Phones (below 640px): each run is a stacked row, so nothing is cut off:
 * run and time, then what stood out, then length and spend.
 */
export function RunsPhoneList({ runs, groupOf, onOpen }: {
  runs: RunSummary[];
  groupOf: (r: RunSummary) => { key: string; label: React.ReactNode };
  /** Called before a run opens. */
  onOpen: () => void;
}) {
  return (
    <div className="wr-runs-list">
      <ul aria-label="Runs, newest first">
        {runs.map((r, i) => {
          const g = groupOf(r);
          const startsGroup = i === 0 || groupOf(runs[i - 1]).key !== g.key;
          return (
            <li key={r.runId}>
              {startsGroup && <div className="wr-table__group">{g.label}</div>}
              <Link href={runHref(r.runId)} className="wr-runs-list__row" onClick={onOpen}>
                <span className="wr-runs-list__top">
                  <span style={{ fontFamily: FONT_MONO, fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>{r.agentId}</span>
                  <span style={{ color: 'var(--tx2)' }}>#{r.shift}</span>
                  <span style={{ marginLeft: 'auto', color: 'var(--tx2)', whiteSpace: 'nowrap' }} title={fmtStarted(r.startedAt)}>{fmtTime(r.startedAt)}</span>
                </span>
                <StandOutCell run={r} />
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>
                  {fmtClockLength(r.lengthSeconds)} · {usd(r.spendMicros / 1e6)}{r.unpricedAttempts ? '+' : ''}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Focus `id` once the render that removed the focused control has landed. */
function focusSoon(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/** /dev/runs: sample data in place of the engine. */
export interface RunsSample {
  /** Every sample run: the agent list, and whether flags and rule counts are known. */
  runs: RunSummary[];
  /** Runs per day, for the day chart. */
  dayCounts: RunDayCount[];
  /** The sample runs a filter lists. */
  list: (q: { fromDay: string; toDay: string; flagged: boolean; ruleActivity: boolean; hour: number | null; agentId?: string }) => RunSummary[];
  /** Runs per hour of one day. */
  hours: (day: string) => RunHourCount[];
}

/**
 * Runs (README › Screens › 2a): one row per run, a run being one stretch of
 * work by one agent. Falls back to the event feed when the engine has no
 * list_runs yet.
 */
export function RunsTable({ preview, retentionDays, viewSwitch }: {
  /** /dev/runs: sample data; nothing is fetched. */
  preview?: RunsSample;
  /** How many days the account's plan keeps; bounds the date pickers. */
  retentionDays?: number;
  /** Audit's view switch (Runs, Audit trail), shown above the filters. */
  viewSwitch?: React.ReactNode;
} = {}) {
  const auth = useFleetAuth();
  const { fleetId, authKey, resetSession } = auth;
  const params = useSearchParams();

  // The filters live in the address and nowhere else: Back/Forward, a link to
  // this page and a pick here all change the same thing, so what's shown always
  // matches the URL. Picks are written with history.replaceState, which Next's
  // router follows (useSearchParams updates) without a server round trip.
  const paramsKey = params.toString();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filters = useMemo(() => runsFiltersFromParams(params, retentionDays), [paramsKey, retentionDays]);
  const { range, agent, show, day, hour, from, to } = filters;
  const writeFilters = useCallback((f: RunsFilters) => {
    const url = runsFiltersUrl(window.location.pathname, window.location.search, f);
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', url);
  }, []);
  const flaggedOnly = show === 'flagged';
  const rulesOnly = show === 'rules';
  // Flagged shows once the engine reports flags (P2.1); Rule activity once it counts each run's rule actions (E1a).
  const [flagsKnown, setFlagsKnown] = useState(() => !!preview?.runs.some((r) => r.flags));
  const [rulesKnown, setRulesKnown] = useState(() => !!preview?.runs.some((r) => r.wouldActCalls !== undefined));
  // Hour counts are kept with the day and agent they're for, so the last day's never show under a new heading.
  const [hoursFor, setHoursFor] = useState<{ key: string; hours: RunHourCount[] } | null>(null);
  const hoursKey = `${day ?? ''}|${agent}`;
  // What the engine can do for this day and agent, checked again when either changes (not on
  // every filter change: clearing an unsupported hour mustn't offer the hours again).
  // hoursOk: it counts runs by hour. hourPickOk: it filters the list by hour; if one ignores
  // it, the chart stays (its counts are right) but its bars can't be picked.
  const [capsFor, setCapsFor] = useState<{ key: string; hoursOk: boolean; hourPickOk: boolean } | null>(null);
  const { hoursOk, hourPickOk } = capsFor?.key === hoursKey ? capsFor : { hoursOk: true, hourPickOk: true };
  const setCaps = useCallback((key: string, patch: { hoursOk?: boolean; hourPickOk?: boolean }) =>
    setCapsFor((prev) => ({ ...(prev?.key === key ? prev : { key, hoursOk: true, hourPickOk: true }), ...patch })), []);
  const oldest = oldestKept(retentionDays);
  const view: RunsView = { range, day, from, to };
  // Day counts are kept with the agent and window they're for (like the hours), so a new agent's or
  // window's rows never sit under the last one's totals while its own counts load.
  const [dayCountsFor, setDayCountsFor] = useState<{ key: string; days: RunDayCount[] } | null>(null);
  // The agent and window whose day counts last failed to load (cleared when they load).
  const [stripFailedFor, setStripFailedFor] = useState<string | null>(null);
  // The engine said it couldn't count flagged runs over this range (too many calls): no amber segment or key.
  const [flaggedUnavailable, setFlaggedUnavailable] = useState(false);
  // Bumped by Show more and by every filter change: a load already in flight is dropped when it lands.
  const listGen = useRef(0);
  const [runs, setRuns] = useState<RunSummary[] | null>(preview?.runs ?? null);
  const [total, setTotal] = useState(preview?.runs.length ?? 0);
  // A new filter keeps the old rows on screen, dimmed, until its own arrive.
  const [loading, setLoading] = useState(false);

  // Paging belongs to one *filter epoch*: a number that goes up on every filter change,
  // however it came (a pick, Back/Forward, a link), A → B → A included. Anything kept
  // for an earlier epoch reads as its default, so a list never starts at an old length,
  // and a Show more page that lands after the filter changed (even back) is dropped.
  const filterKey = `${range}|${day}|${hour}|${from}|${to}|${agent}|${show}`;
  const [seen, setSeen] = useState({ key: filterKey, epoch: 0 });
  // The day strip shows 30 days ending on `stripEnd`, following the shown
  // days. Pinned to a day only when paged back; null follows today, so a tab
  // left open past midnight moves on with it.
  const [stripPin, setStripPin] = useState<string | null>(() => {
    const end = runsWindow(view).toDay;
    return end === localDay() ? null : end;
  });
  if (seen.key !== filterKey) {
    // React's "adjust state when a prop changes": re-renders before paint, so no frame shows old paging.
    const nextEpoch = seen.epoch + 1;
    setSeen({ key: filterKey, epoch: nextEpoch });
    // The strip follows the shown days to the new filter.
    const end = stripEndFor(runsWindow(view), stripPin ?? localDay(), STRIP_DAYS);
    setStripPin(end >= localDay() ? null : end);
    listGen.current++;
    // The preview fetches nothing: it keeps its sample, and lists it below.
    if (!preview) setLoading(true);
  }
  const epoch = seen.key === filterKey ? seen.epoch : seen.epoch + 1;
  const epochNow = useRef(epoch);
  epochNow.current = epoch;
  const stripEnd = stripPin ?? localDay();
  const pinStrip = (end: string) => setStripPin(end >= localDay() ? null : end);
  // /dev/runs only: how many sample rows Show more has revealed.
  const [previewFor, setPreviewFor] = useState({ epoch: 0, limit: PAGE });
  const previewLimit = previewFor.epoch === epoch ? previewFor.limit : PAGE;
  // Where Show more continues from: none until this epoch's first page is in.
  const [nextFor, setNextFor] = useState<{ epoch: number; cursor: string | null }>({ epoch: 0, cursor: null });
  const next = nextFor.epoch === epoch ? nextFor.cursor : null;
  // Whether Show more has added rows this epoch, and how many are open (polls then keep that many current).
  const paging = useRef({ epoch: 0, expanded: false, shown: 0 });
  const pagingNow = () => (paging.current.epoch === epochNow.current ? paging.current : { epoch: epochNow.current, expanded: false, shown: 0 });
  // Show more's own wait: cleared when its load lands or fails, so the button never sticks.
  const [moreBusy, setMoreBusy] = useState(false);
  const [agents, setAgents] = useState<string[]>(() => (preview ? [...new Set(preview.runs.map((r) => r.agentId))].sort() : []));
  const [unsupported, setUnsupported] = useState(false);
  const [failing, setFailing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  // Each signed download is one run of this counter: Cancel, or leaving the page, moves it on and the fetch loop stops.
  const signRun = useRef(0);
  useEffect(() => () => { signRun.current++; }, []);
  const [toast, setToast] = useState<string | null>(null);
  const hours = hoursFor?.key === hoursKey ? hoursFor.hours : null;
  const setHours = (h: RunHourCount[] | null, key = hoursKey) => setHoursFor(h ? { key, hours: h } : null);

  // A new filter starts from the first page (its new epoch), so no request
  // ever pairs the new filter with an old length. The old rows stay, dimmed.
  function changeFilter(change: { range?: RunsRange; agent?: string; show?: RunsShow; day?: string | null; hour?: number | null; from?: string; to?: string }) {
    const today = localDay();
    const nextView: RunsView = { range, day, from, to };
    if (change.range !== undefined) {
      nextView.range = change.range;
      nextView.day = null;
      // Custom starts from the last 30 days until an end is moved.
      if (change.range === 'custom' && !(from && to)) { const w = runsDays('30d'); nextView.from = w.fromDay; nextView.to = w.toDay; }
    }
    if (change.day !== undefined) nextView.day = change.day;
    if (change.from !== undefined || change.to !== undefined) {
      // The end not moved keeps what the picker showed (the 30-day fallback when unset).
      const shownSpan = runsWindow({ range, day, from, to });
      const c = clampSpan(change.from ?? shownSpan.fromDay, change.to ?? shownSpan.toDay, { today, oldest, moved: change.from !== undefined ? 'from' : 'to' });
      Object.assign(nextView, { range: 'custom', day: null, from: c.from, to: c.to });
    }
    const nextHour = change.hour !== undefined ? change.hour : nextView.day === day ? hour : null;
    // Picking what's already picked (the active range or Show option) changes nothing: no reload, no dimming.
    const same = nextView.range === range && nextView.day === day && (nextView.from ?? null) === from && (nextView.to ?? null) === to
      && (change.agent ?? agent) === agent && (change.show ?? show) === show && nextHour === hour;
    if (same) return;
    // Into the address; the new epoch then resets paging and the strip follows the shown days.
    // An hour belongs to its day: a different day (or none) drops it.
    writeFilters({
      range: nextView.range, day: nextView.day, from: nextView.from ?? null, to: nextView.to ?? null,
      agent: change.agent ?? agent, show: change.show ?? show, hour: nextHour,
    });
  }

  const listQuery = useCallback(() => ({ ...runsWindow({ range, day, from, to }), agentId: agent === 'all' ? undefined : agent, flagged: flaggedOnly, ruleActivity: rulesOnly, hour: day ? hour : null }),
    [range, day, from, to, agent, flaggedOnly, rulesOnly, hour]);

  // Each load (and poll) reads as many rows as are shown: one page to start, and after Show more
  // the rows already open, in pages of 50, so every shown row stays current.
  const load = useCallback(async (stale: () => boolean) => {
    if (!fleetId || preview) return;
    const gen = listGen.current;
    const forEpoch = epochNow.current;
    try {
      const open = pagingNow();
      const want = open.expanded ? Math.max(PAGE, open.shown) : PAGE;
      const got: RunSummary[] = [];
      let cursor: string | null = null;
      let count = 0;
      for (let first = true; got.length < want; first = false) {
        const res = await listRuns(fleetId, { ...listQuery(), cursor, pageSize: Math.min(50, want - got.length) }, authKey);
        if (stale() || gen !== listGen.current) return;
        if ('unsupported' in res) { setUnsupported(true); return; }
        if (first) {
          // An engine without flags (or rule counts) ignores the filter and lists every run: show All.
          if ((flaggedOnly && ignoresFlagged(res.runs)) || (rulesOnly && ignoresRuleActivity(res.runs))) { writeFilters({ ...filters, show: 'all' }); return; }
          // An engine without the hour filter lists the whole day: drop the hourly view rather than
          // mislabel it, and stop offering hours for this day and agent.
          if (day && hour !== null && ignoresHour(res.runs, hour)) { setCaps(`${day}|${agent}`, { hourPickOk: false }); writeFilters({ ...filters, hour: null }); return; }
          count = res.total;
        }
        got.push(...res.runs);
        cursor = res.cursor;
        if (!cursor || res.runs.length === 0) break;
      }
      if (forEpoch !== epochNow.current) return;
      setRuns(got);
      paging.current = { ...pagingNow(), shown: got.length };
      setNextFor({ epoch: forEpoch, cursor });
      if (got.some((r) => r.flags)) setFlagsKnown(true);
      if (got.some((r) => r.wouldActCalls !== undefined)) setRulesKnown(true);
      setTotal(count);
      setLoading(false);
      setFailing(false);
      setUpdatedAt(Date.now());
    } catch (e) {
      if (stale() || gen !== listGen.current) return;
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      // The old rows stay usable (not dimmed) under the refresh-failed note; the poll retries.
      setLoading(false);
      setFailing(true);
    }
  }, [fleetId, authKey, listQuery, day, hour, agent, filters, flaggedOnly, rulesOnly, resetSession, preview, writeFilters, setCaps]);

  /** Show more: the next page after the rows shown, appended. */
  async function showMore() {
    if (preview) { setPreviewFor((p) => ({ epoch, limit: (p.epoch === epoch ? p.limit : PAGE) + PAGE })); return; }
    if (!fleetId || !next) return;
    const forEpoch = epoch;
    listGen.current++;
    setMoreBusy(true);
    try {
      const res = await listRuns(fleetId, { ...listQuery(), cursor: next, pageSize: PAGE }, authKey);
      if (epochNow.current !== forEpoch) return;
      // A poll this dropped (it bumped listGen) isn't redone by anything else: ask again now.
      if ('unsupported' in res) { refresh(); return; }
      // A poll that started while this page loaded counted the shorter list: drop it when it lands.
      listGen.current++;
      setRuns((prev) => {
        const have = new Set((prev ?? []).map((r) => r.runId));
        const all = [...(prev ?? []), ...res.runs.filter((r) => !have.has(r.runId))];
        paging.current = { epoch: forEpoch, expanded: true, shown: all.length };
        return all;
      });
      setNextFor({ epoch: forEpoch, cursor: res.cursor });
      setTotal(res.total);
    } catch (e) {
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      if (epochNow.current === forEpoch) { setToast('Couldn’t load more runs. Try again.'); refresh(); }
    } finally {
      setMoreBusy(false);
    }
  }

  const { refresh } = usePoll(load, { intervalMs: 30_000, enabled: auth.status === 'authenticated' && !unsupported && !preview });
  // usePoll fetches on mount; refetch only when the filter or page changes.
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) { firstQuery.current = false; return; }
    refresh();
  }, [range, day, hour, from, to, agent, show, refresh]);

  // The picked day's hours load on their own poll, keyed on the day and agent only: paging the
  // list or picking an hour doesn't refetch them, and a poll keeps a new run's hour current. A
  // failed refresh keeps the last counts (they're extra); the preview counts its own sample.
  useEffect(() => {
    if (preview && day) setHours(preview.hours(day));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, agent, preview]);
  const loadHours = useCallback(async (stale: () => boolean) => {
    if (!fleetId || preview || !day || !hoursOk) return;
    let h: Awaited<ReturnType<typeof runHours>> | null = null;
    try {
      h = await runHours(fleetId, { day, agentId: agent === 'all' ? undefined : agent }, authKey);
    } catch (e) {
      // An expired session signs out here as the list would; anything else keeps the last counts.
      if (!stale() && isAuthError(e)) resetSession('Your session expired. Please sign in again.');
      return;
    }
    if (stale()) return;
    if ('unsupported' in h) { setCaps(`${day}|${agent}`, { hoursOk: false }); if (hour !== null) writeFilters({ ...filters, hour: null }); } else setHours(h.hours, `${day}|${agent}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleetId, authKey, preview, day, agent, hour, filters, hoursOk, resetSession, writeFilters, setCaps]);
  const { refresh: refreshHours } = usePoll(loadHours, { intervalMs: 30_000, enabled: auth.status === 'authenticated' && !unsupported && !preview && !!day && hoursOk });
  const firstHours = useRef(true);
  useEffect(() => {
    if (firstHours.current) { firstHours.current = false; return; }
    refreshHours();
  }, [day, agent, hoursOk, refreshHours]);

  // The strip depends only on the agent and its own 30 days, so it loads on
  // its own: paging the list or picking a day on it doesn't refetch it, and a slow strip never holds up the
  // list. It's extra: if it fails or the engine predates run_days, it hides.
  const loadStrip = useCallback(async (stale: () => boolean) => {
    if (!fleetId || preview) return;
    let days: Awaited<ReturnType<typeof runDays>>;
    try {
      days = await runDays(fleetId, { fromDay: addDays(stripEnd, 1 - STRIP_DAYS), toDay: stripEnd, agentId: agent === 'all' ? undefined : agent }, authKey);
    } catch (e) {
      // An expired session signs out as the list would; any other failed refresh keeps the last counts (they're extra).
      if (stale()) return;
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      setStripFailedFor(`${agent}|${stripEnd}`);
      return;
    }
    if (stale()) return;
    setStripFailedFor(null);
    // Only an engine without run_days hides the chart.
    if ('unsupported' in days) { setDayCountsFor(null); setFlaggedUnavailable(false); return; }
    setDayCountsFor({ key: `${agent}|${stripEnd}`, days: days.days });
    setFlaggedUnavailable(!!days.flaggedUnavailable);
  }, [fleetId, authKey, agent, stripEnd, preview, resetSession]);
  const { refresh: refreshStrip } = usePoll(loadStrip, { intervalMs: 60_000, enabled: auth.status === 'authenticated' && !unsupported && !preview });
  const firstStrip = useRef(true);
  useEffect(() => {
    if (firstStrip.current) { firstStrip.current = false; return; }
    refreshStrip();
  }, [agent, stripEnd, refreshStrip]);

  // The agent filter lists every agent in the fleet, not just this page's.
  useEffect(() => {
    if (!fleetId || unsupported || preview) return;
    fleetReport(fleetId, authKey).then((r) => { if (!r.error) setAgents([...reportStatuses(r).keys()].sort()); }, () => {});
  }, [fleetId, authKey, unsupported, preview]);

  const agentOptions = useMemo(() => {
    const names = agent !== 'all' && !agents.includes(agent) ? [...agents, agent] : agents;
    return [{ value: 'all', label: 'All agents' }, ...names.map((a) => ({ value: a, label: a }))];
  }, [agents, agent]);

  // The run page's back link returns to this list, filters and all.
  const remember = () => safeSessionSet(RUNS_LIST_URL_KEY, `${window.location.pathname}${window.location.search}`);

  async function exportRuns(choice: { span: ExportSpan; agent: string }) {
    setExporting(true);
    setExportError(null);
    try {
      // What's shown keeps the page's day, hour and Show filter; the presets are whole days.
      const shownView = choice.span === 'shown';
      const { fromDay, toDay } = shownView ? runsWindow(view) : exportDays(choice.span as Exclude<ExportSpan, 'shown'>);
      const filter = shownView ? { flagged: flaggedOnly, ruleActivity: rulesOnly, hour: day ? hour : null } : { flagged: false, ruleActivity: false, hour: null };
      const agentId = choice.agent === 'all' ? undefined : choice.agent;
      const got = preview
        ? { runs: preview.list({ fromDay, toDay, ...filter, agentId }), truncated: false }
        : fleetId
          ? await collectRuns((cursor) => listRuns(fleetId, { fromDay, toDay, agentId, cursor, pageSize: 50, ...filter }, authKey), EXPORT_MAX_PAGES)
          : null;
      if (!got) return;
      if ('unsupported' in got) { setExportError('This engine can’t list runs yet, so there’s nothing to export.'); return; }
      const { runs: all, truncated } = got;
      downloadWorkbook(buildWorkbook([{ name: 'Runs', header: runsExportHeader(), rows: all.map((r) => runsExportRow(r, window.location.origin)) }]),
        `whiteroom-runs-${fromDay}-to-${toDay}${agentId ? `-${agentId}` : ''}${truncated ? `-newest-${all.length}` : ''}.xlsx`);
      setExportOpen(false);
      const days = shownView ? exportShown ?? spanLabel(view) : choice.span === 'yesterday' ? 'yesterday' : choice.span === '7d' ? 'the last 7 days' : 'the last 30 days';
      setToast(truncated
        ? `Downloaded the newest ${fmtCount(all.length)} runs for ${days}. ${agentId ? 'Pick a shorter range' : 'Pick one agent or a shorter range'} for the rest.`
        : `Downloaded ${counted(all.length, 'run')} for ${days} · ${agentId ?? 'all agents'} · times in ${zoneName()}.`);
    } catch (e) {
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      setExportError('Couldn’t export runs. Try again.');
    } finally {
      setExporting(false);
    }
  }

  /** The same days and agents as a signed log of their calls. Whole days: the hour and Show filters don't apply. */
  async function exportSignedLog(choice: { span: ExportSpan; agent: string }) {
    if (preview) { setExportOpen(false); setToast('Preview: nothing was downloaded.'); return; }
    if (!fleetId) return;
    const run = ++signRun.current;
    const current = () => signRun.current === run;
    setSigning(true);
    setExportError(null);
    try {
      const { fromDay, toDay } = choice.span === 'shown' ? runsWindow(view) : exportDays(choice.span);
      const agentId = choice.agent === 'all' ? undefined : choice.agent;
      const file = await buildCallExport(fleetId, { fromDay, toDay, agentId }, () => {}, { fetchPage: (id, ask) => exportCallsPage(id, ask, authKey), keys: () => trustedSigningKeys(fleetId, authKey), isCancelled: () => !current() });
      if (!file || !current()) return;
      saveBlob(file.blob, `whiteroom-calls-${fromDay}-to-${toDay}${agentId ? `-${agentId}` : ''}.json`);
      setExportOpen(false);
      setToast(`Downloaded ${counted(file.calls, 'call')}. ${SIGNATURE_LINE[file.signature]}`);
    } catch (e) {
      if (!current()) return;
      if (isAuthError(e)) { resetSession('Your session expired. Please sign in again.'); return; }
      setExportError(e instanceof CallExportRefused ? e.plain : 'Couldn’t download the signed log. Try again.');
    } finally {
      if (current()) setSigning(false);
    }
  }

  const span = runsWindow(view);
  const inSpan = (d: string) => d >= span.fromDay && d <= span.toDay;
  // /dev/runs counts its whole sample, whatever the agent.
  const dayCounts = preview ? preview.dayCounts : dayCountsFor?.key === `${agent}|${stripEnd}` ? dayCountsFor.days : null;
  const counts = new Map(dayCounts?.map((c) => [c.day, c.runs]));
  const groupOf = (r: RunSummary) => {
    const d = localDay(Date.parse(r.startedAt));
    // Day totals count every run, so they'd mislead under Flagged or Rule activity.
    const n = show !== 'all' || hour !== null ? undefined : counts.get(d);
    return { key: d, label: <><strong>{runDayLabel(d, Date.now(), false)}</strong>{n !== undefined && <span style={{ fontWeight: 400, color: 'var(--tx2)' }}>&nbsp;·&nbsp;{n} {plural(n, 'run')}</span>}</> };
  };
  const today = localDay();
  // /dev/runs fetches nothing: its sample lists what the filter shows.
  const listed = preview && runs ? preview.list({ ...span, flagged: flaggedOnly, ruleActivity: rulesOnly, hour, agentId: agent === 'all' ? undefined : agent }) : runs;
  const shown = preview && listed ? listed.slice(0, previewLimit) : listed;
  const shownTotal = preview && listed ? listed.length : total;
  const more = !!shown && shown.length < shownTotal && (!!preview || !!next);

  // The chart: its days, what the brand bars cover, and that span's run count when it's all on the chart.
  // While a new agent's or window's counts load, the chart stays (so focus on ‹ › isn't lost) with empty
  // bars rather than the last counts; a failed load shows it with a note, even on the first load. It
  // hides only when the engine has no run_days.
  const stripFailed = stripFailedFor === `${agent}|${stripEnd}`;
  const strip = dayCounts ? stripDays(dayCounts, STRIP_DAYS, stripEnd) : dayCountsFor || stripFailed ? stripDays([], STRIP_DAYS, stripEnd) : null;
  const stripStart = addDays(stripEnd, 1 - STRIP_DAYS);
  const spanOnStrip = span.fromDay >= stripStart && span.toDay <= stripEnd;
  const spanRuns = dayCounts && strip && spanOnStrip ? strip.filter((d) => inSpan(d.day)).reduce((n, d) => n + d.runs, 0) : null;
  const spanName = spanLabel(view);
  const legend = `${spanName.charAt(0).toUpperCase()}${spanName.slice(1)}${spanRuns !== null ? ` · ${counted(spanRuns, 'run')}` : ''}${hoursOk ? ' · select a day to see its hours' : ''}`;
  const md = (d: string) => (d === today ? 'today' : runDayLabel(d, Date.now(), false).replace(/^\w+, /, ''));
  const chartTitle = `Runs per day · ${stripEnd === today ? 'last 30 days' : `${md(stripStart)} – ${md(stripEnd)}`}`;

  if (auth.status !== 'authenticated' && !preview) return <FleetLogin auth={auth} />;
  if (unsupported) return <EventFeedRuns />;

  // The export offers the page's own view first when it's narrower than a preset.
  const exportShown = day || range === 'custom' || range === 'today' || show !== 'all'
    ? `${hour !== null && day ? `${hourLabel(hour)} · ` : ''}${spanLabel(view)}${show === 'flagged' ? ' · flagged' : show === 'rules' ? ' · rule activity' : ''}`
    : null;
  const emptyText = `No ${flaggedOnly ? 'flagged runs' : rulesOnly ? 'runs with rule activity' : 'runs'} ${day ? (day === today ? 'today' : `on ${runDayLabel(day, Date.now(), false)}`) : range === 'custom' ? `from ${runDayLabel(span.fromDay, Date.now(), false)} to ${runDayLabel(span.toDay, Date.now(), false)}` : range === 'today' ? 'today' : `in the last ${range === '7d' ? 7 : 30} days`}${agent !== 'all' ? ` for ${agent}` : ''}.${flaggedOnly ? ' A run is flagged when it repeats the same call, or several calls fail in a row.' : rulesOnly ? ' A run shows here when a rule blocked a call or, in Watch, would have.' : ''}`;

  return (
    <div className="wr-runs-page">
      <PageHeader title="Audit" fleetId={fleetId ?? (preview ? 'Demo fleet' : null)} badge={<LiveStatus at={updatedAt ?? (preview ? Date.now() : null)} failing={failing} />}>
        <RangeMenu value={day ? null : range} onChange={(r) => changeFilter({ range: r })} />
        <Button onClick={() => { setExportError(null); setExportOpen(true); }}>Export .xlsx</Button>
      </PageHeader>

      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        {viewSwitch && <div className="wr-runs-filters">{viewSwitch}</div>}
        <div className="wr-runs-filters">
          {(flagsKnown || rulesKnown || show !== 'all') && (
            <SegmentedControl<RunsShow> label="Show" value={show} onChange={(v) => changeFilter({ show: v })} size={26} options={[
              { value: 'all', label: 'All' },
              ...(flagsKnown || flaggedOnly ? [{ value: 'flagged' as const, label: 'Flagged' }] : []),
              ...(rulesKnown || rulesOnly ? [{ value: 'rules' as const, label: RULE_ACTIVITY }] : []),
            ]} />
          )}
          <SelectChip label="Agent" value={agent} onChange={(a) => changeFilter({ agent: a })} options={agentOptions} height={30} />
          {range === 'custom' && !day ? (
            <RangeDates idPrefix="runs" fromDay={span.fromDay} toDay={span.toDay} oldest={oldest} today={today} maxDays={MAX_SPAN_DAYS}
              onFrom={(d) => changeFilter({ from: d })} onTo={(d) => changeFilter({ to: d })} />
          ) : (
            <span className="wr-runs-filters__dates">
              <label htmlFor="runs-day">Jump to day</label>
              <input id="runs-day" type="date" className="wr-date" value={day ?? ''} min={oldest ?? undefined} max={today} onChange={(e) => changeFilter({ day: validDay(e.target.value) })} />
              {day && (
                <button type="button" className="wr-runs-chip" aria-label={`Clear ${runDayLabel(day, Date.now(), false)}`} onClick={() => { changeFilter({ day: null }); focusSoon('runs-day'); }}>
                  {runDayLabel(day, Date.now(), false)}<span aria-hidden="true">✕</span>
                </button>
              )}
            </span>
          )}
        </div>
        {strip && (
          <DayStrip
            days={strip}
            title={chartTitle}
            legend={legend}
            flaggedKnown={!flaggedUnavailable && !!dayCounts?.some((d) => d.flagged !== undefined)}
            selected={day}
            inRange={inSpan}
            onPick={(d) => changeFilter({ day: d })}
            onEarlier={oldest && stripStart <= oldest ? undefined : () => pinStrip(addDays(stripEnd, -STRIP_DAYS))}
            onLater={stripEnd >= today ? undefined : () => pinStrip(addDays(stripEnd, STRIP_DAYS))}
            // No counts for these days yet, and the last try failed: say so rather than draw empty bars.
            note={!dayCounts && stripFailed ? 'Couldn’t load the runs per day for these days. Retrying…' : undefined}
            // Still loading (a new agent or window): the days stay, with gaps rather than zeros that aren't known.
            pending={!dayCounts}
          />
        )}
        {day && hoursOk && hours && (
          <HourStrip dayName={runDayLabel(day, Date.now(), false)} hours={hours} selected={hour} onPick={hourPickOk ? (h) => changeFilter({ hour: h }) : undefined} onBack={() => { changeFilter({ range: '30d' }); focusSoon('runs-per-day'); }} />
        )}
        {failing && runs && <RefreshFailed since={updatedAt} />}

        <section className="wr-panel" aria-labelledby="runs-table-title" aria-busy={loading || undefined}>
          <div className="wr-panel__head">
            <h2 id="runs-table-title" className="wr-panel__title">{shown ? runsTitle({ shown: shown.length, total: shownTotal, view, show, hour }) : 'Runs'}</h2>
            <span className="wr-panel__actions" style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', fontWeight: 500 }}>Times in {zoneName()}</span>
          </div>
          <div className={loading ? 'wr-runs-body is-loading' : 'wr-runs-body'}>
            {!shown ? (
              failing ? <LoadingLine>Couldn&rsquo;t load runs yet. Retrying&hellip;</LoadingLine> : <LoadingLine />
            ) : shown.length === 0 ? (
              <p className="wr-runs-empty">
                {emptyText}
                {!day && range !== '30d' && <Button size={32} onClick={() => changeFilter({ range: '30d' })}>Show 30 days</Button>}
              </p>
            ) : (
              <>
              {/* Both views are rendered and CSS shows one (globals.css, 640px): choosing in JS with
                  matchMedia would flash the wrong one and mismatch the server render. The hidden
                  one is display: none, which also takes it out of the accessibility tree, so
                  screen readers meet one list. Show more is shared, below both. */}
              <RunsPhoneList runs={shown} groupOf={groupOf} onOpen={remember} />
              <div className="wr-runs-table">
              <DataTable<RunSummary>
                caption="Runs, newest first"
                rows={shown}
                rowKey={(r) => r.runId}
                group={groupOf}
                rowHeight={44}
                columns={[
                  { key: 'run', header: 'Run', width: 'minmax(200px, 1.6fr)', render: (r) => <RunLink run={r} onOpen={remember} /> },
                  // The day is in the group header above, so the row shows the time.
                  { key: 'started', header: 'Started', width: '110px', render: (r) => <span title={fmtStarted(r.startedAt)}>{fmtTime(r.startedAt)}</span> },
                  { key: 'length', header: 'Length', width: '90px', numeric: true, render: (r) => fmtClockLength(r.lengthSeconds) },
                  { key: 'spend', header: <>Spend<Hint text="A + means some calls have no price on file, so the real spend is higher. <$0.01 is under one cent." /></>, width: '100px', numeric: true, render: (r) => { const v = usd(r.spendMicros / 1e6); return <span style={{ color: v === '<$0.01' ? 'var(--tx3)' : undefined }} title={r.unpricedAttempts ? 'Some calls have no price on file, so this is a lower bound' : undefined}>{v}{r.unpricedAttempts ? '+' : ''}</span>; } },
                  { key: 'stood', header: 'What stood out', width: 'minmax(260px, 2.2fr)', render: (r) => <StandOutCell run={r} /> },
                ]}
              />
              </div>
              {more && !loading && (
                <div className="wr-table__foot">
                  <Button size={32} busy={moreBusy} busyLabel="Loading…" onClick={() => void showMore()}>Show more runs</Button>
                </div>
              )}
              </>
            )}
          </div>
        </section>

        <p style={{ marginBlock: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          {retentionDays ? <>Runs are kept {retentionDays} days on your plan.</> : <>Runs are kept as long as your plan keeps history.</>}
        </p>
      </div>

      <ExportRunsDialog open={exportOpen} agents={agents} initialAgent={agent} shown={exportShown} busy={exporting} error={exportError} onDownload={(c) => void exportRuns(c)} onDownloadSigned={(c) => void exportSignedLog(c)} signedBusy={signing} onCancel={() => { signRun.current++; setSigning(false); setExportOpen(false); }} />
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}

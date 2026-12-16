'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Banner, Button, Panel, TextInput, Toast, FONT_MONO } from '@whiteroom/ui';
import { agentNamesGet, type agentRename, auditLog, checkWatch, controlFailure, getDiagnosis, holdChanged, isAuthError, listRuns, pauseAgent, removeAgent, resumeAgent, runDays, stopAgent, updateAgentTaskType, type HealthHistoryEvent } from '@/lib/whiteroom/client';
import type { AgentInfo, AuditEntry, FleetDiagnosis, GovernanceRule, RunSummary } from '@/lib/whiteroom/types';
import type { AgentWeek } from '@/lib/home-agents';
import { usePoll } from '@/hooks/usePoll';
import { fmtTime } from '@/lib/format';
import { formatInZone } from '@/lib/zone-time';
import { ROUTES } from '@/lib/routes';
import { LiveStatus, PageHeader } from '@/components/citadel/PageChrome';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { UNNAMED_CALLS_REFUSED } from '@/lib/setup';
import { StopNotes } from '@/components/citadel/StopNotes';
import { HeldResumeDialog } from '@/components/agent/HeldResumeDialog';
import { useHeldResume } from '@/components/agent/useHeldResume';
import { asksForHeldCall, heldBannerLine } from '@/lib/held-reply';
import { ActivityRows } from '@/components/home/ActivityRows';
import { RecentRuns, type LoadDayRuns, type RecentRunsState } from '@/components/agent/RecentRuns';
import { AgentWeekCard } from '@/components/agent/AgentWeekCard';
import { HealthStrip } from '@/components/agent/HealthStrip';
import { useJobOutcomes } from '@/components/agent/JobOutcomes';
import { Disclosure } from '@/components/agent/Disclosure';
import { RulesOnAgent } from '@/components/agent/RulesOnAgent';
import { AgentNamePanel } from '@/components/identity/AgentNamePanel';
import { AgentContactPanel, ContactPanelView, contactNow } from '@/components/identity/AgentContactPanel';
import { AgentRegisterPanel, RegisterPanelView, type RegisterDeps } from '@/components/identity/AgentRegisterPanel';
import { AgentSetupPanel, SetupPanelView, setupAskable } from '@/components/identity/AgentSetupPanel';
import type { saveAgentSetup, SetupView } from '@/lib/agent-setup-actions';
import { BASE_AREAS } from '@/lib/agent-register';
import { AgentWherePanel, WherePanelView, type WhereLoad, type WhereNote } from '@/components/identity/AgentWherePanel';
import { WHERE_PANEL_ID } from '@/lib/where';
import { AgentTitle } from '@/components/agent/AgentTitle';
import { AgentIdentityPanel } from '@/components/identity/IdentityMix';
import { fetchControlActors, holdWho, type ControlActor } from '@/lib/control-actors';
import { RefreshFailed } from '@/components/citadel/States';
import { agentState, clock, latestActivity } from '@/lib/home';
import { localDay, runHref, runsDays } from '@/lib/runs';
import type { ContactView } from '@/lib/agent-contact-actions';
import type { RegisterView } from '@/lib/agent-register-actions';
import type { IdentityMixRow } from '@/lib/agent-identity';
import { scoreParts } from '@/lib/agent-scores';
import { healthMarks, neverCalled, runDaysState, runsRowSummary, setupSummary, type RunDaysState } from '@/lib/agent-page';
import css from './agent-page.module.css';
import {
  agentHealthLine, breakEndsAt, canPause, canResume, headerAction, isNotFound, lastModel, nowCard, statusWords,
} from '@/lib/agent-detail';

type Pending = 'pausing' | 'stopping' | 'resuming' | 'removing' | null;

/**
 * Whether the Recent runs heading and its first runs are already in sight: inside the scrolling page body (or
 * the window), below any sticky bar and above a phone's bottom tabs.
 */
export function runsInView(button: HTMLElement, row: HTMLElement): boolean {
  let top = 0;
  let bottom = window.innerHeight;
  for (let el = row.parentElement; el; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) {
      const r = el.getBoundingClientRect();
      top = Math.max(top, r.top);
      bottom = Math.min(bottom, r.bottom);
      break;
    }
  }
  const menu = document.querySelector('.citadel-mobile-menu');
  if (menu && getComputedStyle(menu).position === 'sticky') top = Math.max(top, menu.getBoundingClientRect().bottom);
  const tabs = document.querySelector('.wr-tabbar');
  if (tabs && getComputedStyle(tabs).display !== 'none') bottom = Math.min(bottom, tabs.getBoundingClientRect().top);
  // The first run, or the line standing in for it while a day's runs load.
  const firstRun = row.querySelector('.wr-agent-run') ?? row.querySelector('[aria-live] > *');
  const head = button.getBoundingClientRect();
  const end = firstRun?.getBoundingClientRect().bottom ?? head.bottom;
  return head.top >= top && end <= bottom;
}

/**
 * After a day is picked: the Recent runs row (whose button is given) scrolls to the top of the view only when
 * its heading or first runs are out of sight, at once when motion is reduced; the keyboard moves to its button.
 */
export function revealRuns(button: HTMLElement | null): void {
  const row = button?.closest('section');
  if (!button || !row) return;
  if (!runsInView(button, row)) {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }
  button.focus({ preventScroll: true });
}

/** "Oct 24" in the viewer's time zone. */
const shortDate = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric' });

/**
 * Agent detail, minimal and chart-first (Dashboard UX spec C5, version C):
 * four tiles for one agent's last 7 days (input saved, score, rule activity,
 * runs), one health strip (amber and never collapsed while a problem is
 * open), then six rows that each say their value now: Recent runs (open on
 * arrival), then Now, Rules on this agent, Setup, How it connects, Recent
 * activity (closed). Picking a day on the Runs tile opens Recent runs on that day. Nothing about open or
 * closed is kept between visits. The header has one
 * Pause / Resume button (Pause shows a toast with Undo) and a ⋯ menu with
 * Stop… and Remove…. Actions are not optimistic: the status reads
 * "Pausing…" / "Resuming…" until the engine reports it, and a failure stays
 * on screen.
 */
/** The reads beside the agent page's status poll that are tried again once it works. */
type SideRead = 'runs' | 'days' | 'week';
const SIDE_READS: readonly SideRead[] = ['runs', 'days', 'week'];

export function AgentDetail({ fleetId, authKey, agentId, from, onAuthError, preview }: {
  fleetId: string;
  authKey?: string;
  agentId: string;
  /** Where the visitor came from, for the breadcrumb. */
  from: 'home' | 'runs';
  onAuthError?: (msg: string) => void;
  /** Sample data for /dev/agent: nothing is fetched and actions do nothing. */
  preview?: {
    /** null: the first-load placeholder. */
    agent: AgentInfo | null; entries: AuditEntry[]; week?: AgentWeek; rules?: GovernanceRule[]; runs?: RunSummary[]; diagnosis?: FleetDiagnosis | null; healthHistory?: HealthHistoryEvent[]; jobs?: { success: number; failure: number } | null;
    /** The states a read can leave the page in. */
    notFound?: boolean; failing?: boolean; runsState?: RecentRunsState;
    /** Runs per day; left out, the card lists the newest runs as an engine without the counts does. */
    runDays?: RunDaysState; loadDay?: LoadDayRuns;
    /** Setup and How it connects, which read on their own on the real page. */
    name?: string | null; contact?: ContactView; register?: RegisterView; identity?: IdentityMixRow[];
    /** Where it operates: what the read came to, and a save that stands in for the engine's. Left out: no panel. */
    where?: WhereLoad; whereSave?: (codes: string[] | null, current: Extract<WhereLoad, { kind: 'ok' }>) => { load: WhereLoad; note: WhereNote | null };
    /** In place of the saves, so the sample changes on screen and nothing is sent. */
    rename?: typeof agentRename; registerDeps?: RegisterDeps;
    /** Hosting and platform: the owner's answer as the read came to, and a save in place of the real one. Left out: no panel. */
    setup?: SetupView; setupSave?: typeof saveAgentSetup;
  };
}) {
  const [agent, setAgent] = useState<AgentInfo | null>(preview?.agent ?? null);
  const [notFound, setNotFound] = useState(!!preview?.notFound);
  const [entries, setEntries] = useState<AuditEntry[]>(preview?.entries ?? []);
  const [failing, setFailing] = useState(!!preview?.failing);
  const [pending, setPending] = useState<Pending>(null);
  // No retry for a refusal: asking again gets the same answer.
  const [actionError, setActionError] = useState<{ text: string; retry?: () => void } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRoot = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  // The fleet's rules as the Rules panel read them, for the hold banner's held-call line.
  const [rules, setRules] = useState<GovernanceRule[] | null>(preview?.rules ?? null);
  const taskInput = useRef<HTMLDivElement>(null);
  const [runs, setRuns] = useState<RecentRunsState>(preview ? preview.runsState ?? { kind: 'ok', runs: preview.runs ?? [] } : { kind: 'loading' });
  // Runs per day, the chart over Recent runs: its own read, so it never holds the page or the list back.
  const [days, setDays] = useState<RunDaysState>(preview ? preview.runDays ?? { kind: 'unsupported' } : { kind: 'loading' });
  // Every row is closed to start with, for every agent; nothing about it is kept between visits.
  const [setupOpen, setSetupOpen] = useState(false);
  // Recent runs is the page's main job: open on arrival (Collapsed view Rev 1). The rest start closed.
  const [runsOpen, setRunsOpen] = useState(true);
  const [nowOpen, setNowOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesSum, setRulesSum] = useState('Loading…');
  // The day whose runs Recent runs lists; null lists the five newest.
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  // A day's bar on the Runs tile: the Recent runs row opens on that day and the keyboard moves to the row's
  // button. When its heading or first runs are out of sight, the row scrolls to the top of the view (below any
  // sticky bar, via the row's scroll-margin) so the first runs show above a phone's bottom tabs.
  const pickDay = useCallback((day: string) => {
    setPickedDay(day);
    setRunsOpen(true);
    requestAnimationFrame(() => revealRuns(document.getElementById('agent-runs-button')));
  }, []);
  // Closing Recent runs lets go of the picked day, so the tile shows no bar selected.
  const toggleRuns = () => {
    if (runsOpen) setPickedDay(null);
    setRunsOpen(!runsOpen);
  };
  const [activityOpen, setActivityOpen] = useState(false);
  // What the Setup row says while closed, from the panels inside it.
  const [week, setWeek] = useState<AgentWeek | undefined>(preview?.week);
  const [contact, setContact] = useState<ContactView | null>(preview?.contact ?? null);
  const [register, setRegister] = useState<RegisterView | null>(preview?.register ?? null);
  const [where, setWhere] = useState<WhereLoad | null>(preview?.where ?? null);
  const [whereNote, setWhereNote] = useState<WhereNote | null>(null);
  // A review's Change link (#where-it-operates) opens Setup; the panel scrolls itself into view once it is drawn.
  // Also when the link is followed with the page already open (the hash alone changes).
  useEffect(() => {
    const open = () => { if (window.location.hash === `#${WHERE_PANEL_ID}`) setSetupOpen(true); };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const [diagnosis, setDiagnosis] = useState<FleetDiagnosis | null>(preview?.diagnosis ?? null);
  // Its display name (A2), shown with the id; null until read, or when it has none.
  const [name, setName] = useState<string | null>(preview?.name ?? null);
  // Whether this engine has names at all: without them there's nothing to rename.
  const [namesOn, setNamesOn] = useState(preview?.name !== undefined && !!preview);
  useEffect(() => {
    if (preview) return;
    let live = true;
    // A new agent starts with no name shown until its own read lands.
    setName(null);
    setNamesOn(false);
    agentNamesGet(fleetId, authKey).then(
      (all) => { if (live) { setNamesOn(all !== null); setName(all?.[agentId] ?? null); } },
      (e) => { if (live && isAuthError(e)) onAuthError?.('Session expired. Please sign in again.'); },
    );
    return () => { live = false; };
  }, [fleetId, agentId, authKey, preview, onAuthError]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(preview ? Date.now() : null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const router = useRouter();
  const [actors, setActors] = useState<ControlActor[]>([]);
  // Who set the hold: looked up once per hold, not on every poll.
  const holdAt = agent?.hold?.at;
  useEffect(() => {
    if (!holdAt || preview) return;
    let live = true;
    // The hold can show up (a poll, another tab) before its row is written: try once more shortly.
    let retry: ReturnType<typeof setTimeout> | undefined;
    fetchControlActors(fleetId, holdAt).then((a) => {
      if (!live) return;
      setActors(a);
      if (a.length === 0) retry = setTimeout(() => { fetchControlActors(fleetId, holdAt).then((b) => { if (live) setActors(b); }); }, 5_000);
    });
    return () => { live = false; clearTimeout(retry); };
  }, [fleetId, holdAt, preview]);
  const resumingHold = useRef(false);
  // Whether the resume request in progress has returned.
  const resumeSent = useRef(false);
  // A Resume the engine refused because the hold isn't the one this page showed: the next status read says whether to
  // say so. No hold by then means it was resumed already (another tab, a teammate), which is what was asked: no error.
  const holdChangedAsk = useRef(false);
  const [taskDraft, setTaskDraft] = useState<string | null>(null);
  const [taskSaving, setTaskSaving] = useState(false);
  const [taskNote, setTaskNote] = useState<{ ok: boolean; text: string } | null>(null);
  // The Resume gate depends on the clock, not only on new data: tick every
  // 15s so it enables between polls.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Reads beside the status poll (recent runs, runs per day, the last 7 days' tiles). The first status read that
  // works after one of them failed reads that one, and only that one, once more; if it fails again it says so until
  // a reload. A failed status read (the engine away) allows another try once it's back, and so does a read that
  // worked in between. The activity read has no say: a flapping one never re-reads the others.
  const failedReads = useRef<Record<SideRead, boolean>>({ runs: false, days: false, week: false });
  const triedAgain = useRef<Record<SideRead, boolean>>({ runs: false, days: false, week: false });
  const [readAgain, setReadAgain] = useState<Record<SideRead, number>>({ runs: 0, days: 0, week: 0 });
  const sideRead = useCallback((read: SideRead, ok: boolean) => {
    failedReads.current[read] = !ok;
    if (ok) triedAgain.current[read] = false;
  }, []);
  const onWeekRead = useCallback((ok: boolean) => sideRead('week', ok), [sideRead]);

  const load = useCallback(async (stale: () => boolean) => {
    let statusOk = false;
    try {
      // The activity request starts alongside the status one, not after it.
      const logP = auditLog({ fleetId, agentId, limit: 50 }, authKey).catch((e: unknown) => e as Error);
      const res = await checkWatch(agentId, fleetId, authKey);
      if (stale()) return;
      if (isNotFound(res)) { setNotFound(true); return; }
      const err = (res as { error?: string }).error;
      if (err) throw new Error(err);
      setNotFound(false);
      setAgent({ ...res, agentId });
      statusOk = true;
      if (holdChangedAsk.current) {
        holdChangedAsk.current = false;
        if (res.hold) setActionError({ text: 'The agent’s hold changed. Check it again.' });
      }
      const again = SIDE_READS.filter((k) => failedReads.current[k] && !triedAgain.current[k]);
      if (again.length > 0) {
        for (const k of again) triedAgain.current[k] = true;
        setReadAgain((n) => ({ ...n, ...Object.fromEntries(again.map((k) => [k, n[k] + 1])) }));
      }
      const log = await logP;
      if (stale()) return;
      if (log instanceof Error) throw log;
      // An error payload is a failed refresh, not an empty history.
      if ('error' in log || !Array.isArray(log.entries)) throw new Error('activity unavailable');
      setEntries(log.entries);
      setFailing(false);
      setUpdatedAt(Date.now());
    } catch (e) {
      if (stale()) return;
      if (isAuthError(e)) { onAuthError?.('Session expired. Please sign in again.'); return; }
      if (!statusOk) triedAgain.current = { runs: false, days: false, week: false };
      setFailing(true);
    }
  }, [agentId, fleetId, authKey, onAuthError]);

  const { refresh, tick } = usePoll(load, { intervalMs: 10_000, enabled: !!fleetId && !preview });

  // Recent runs, also the Now card's link to the last run: read again when the
  // run number changes or a run ends, so the list and the link stay current.
  // Another agent starts from Loading, never with the last one's runs. Waits
  // for the agent's status, so a visit reads the list once, not twice.
  const runNumber = agent ? `${agent.currentShift?.watchNumber ?? agent.lastShift?.watchNumber ?? agent.watchNumber ?? '-'}:${agent.currentShift ? 'running' : 'ended'}` : undefined;
  const runsFor = useRef<string | null>(null);
  useEffect(() => {
    if (preview || runNumber === undefined) return;
    if (runsFor.current !== `${fleetId}/${agentId}`) { runsFor.current = `${fleetId}/${agentId}`; setRuns({ kind: 'loading' }); }
    let live = true;
    listRuns(fleetId, { ...runsDays('7d'), agentId, pageSize: 5 }, authKey).then(
      (res) => { if (!live) return; sideRead('runs', true); setRuns('unsupported' in res ? { kind: 'unsupported' } : { kind: 'ok', runs: res.runs }); },
      (e: unknown) => {
        if (!live) return;
        if (isAuthError(e)) { onAuthError?.('Session expired. Please sign in again.'); return; }
        sideRead('runs', false);
        setRuns((r) => (r.kind === 'ok' ? r : { kind: 'failed' }));
      },
    );
    return () => { live = false; };
  }, [fleetId, authKey, agentId, preview, runNumber, onAuthError, sideRead, readAgain.runs]);
  // The chart's 7 days end on today. An idle agent's run number doesn't change at midnight, so the day itself
  // (from the 15-second tick above, no timer of its own) reads the counts once more for the new 7 days.
  const today = localDay(now);
  useEffect(() => {
    if (preview || runNumber === undefined) return;
    let live = true;
    // The day counts go out beside the list, never before or after it: a slow or failed one leaves the list as it is.
    runDays(fleetId, { ...runsDays('7d'), agentId }, authKey).then(
      (res) => { if (!live) return; sideRead('days', true); setDays(runDaysState(res)); },
      (e: unknown) => {
        if (!live) return;
        if (isAuthError(e)) { onAuthError?.('Session expired. Please sign in again.'); return; }
        sideRead('days', false);
        // A refresh that fails keeps the bars it had.
        setDays((d) => (d.kind === 'ok' ? d : { kind: 'failed' }));
      },
    );
    return () => { live = false; };
  }, [fleetId, authKey, agentId, preview, runNumber, onAuthError, sideRead, readAgain.days, today]);

  const jobs = useJobOutcomes(fleetId, agentId, authKey, preview ? preview.jobs ?? null : undefined);

  // The fleet health check, read again on the same 5-minute cadence as
  // Performance. A check that's off or fails shows nothing.
  useEffect(() => {
    if (preview) return;
    setDiagnosis(null);
    let live = true;
    // A failed read hides the line rather than keep an old result; an expired session signs out.
    const read = () => {
      getDiagnosis(fleetId, authKey).then(
        (d) => { if (live) setDiagnosis(d); },
        (e: unknown) => {
          if (!live) return;
          setDiagnosis(null);
          if (isAuthError(e)) onAuthError?.('Session expired. Please sign in again.');
        },
      );
    };
    read();
    const id = setInterval(read, 5 * 60_000);
    return () => { live = false; clearInterval(id); };
  }, [fleetId, authKey, preview, onAuthError]);

  // The ⋯ menu, as a menu: focus moves to its first item on open, arrow keys
  // move between items, Escape closes it and returns focus to ⋯; a click
  // outside closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const items = () => [...(menuRoot.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    items()[0]?.focus();
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); return; }
        if (e.key === 'Tab') { setMenuOpen(false); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const list = items();
          const at = list.indexOf(document.activeElement as HTMLButtonElement);
          const down = e.key === 'ArrowDown';
          // From outside the items, Down goes to the first and Up to the last.
          const next = at === -1 ? (down ? 0 : list.length - 1) : (at + (down ? 1 : -1) + list.length) % list.length;
          list[next]?.focus();
        }
        return;
      }
      if (!menuRoot.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menuOpen]);

  // Clear the pending pill once the engine reports the status we asked for.
  useEffect(() => {
    if (!pending || !agent) return;
    const s = agentState(agent);
    const held = s === 'paused' || s === 'stopped';
    // Releasing a hold is done once it's gone, whatever the watch status
    // underneath, and only after the resume request has returned: a status
    // read before it (Undo right after Pause) proves nothing.
    const resumed = resumeSent.current && (resumingHold.current ? !held : s !== 'resting' && !held);
    if ((pending === 'pausing' && (s === 'resting' || held)) || (pending === 'stopping' && s === 'stopped') || (pending === 'resuming' && resumed)) setPending(null);
  }, [pending, agent]);

  // While waiting for confirmation, check more often than the 10s poll. A
  // tick, not a refresh: a refresh would cancel a request still in flight,
  // so a slow engine would never confirm.
  useEffect(() => {
    // Removing ends on Home; there's no status to wait for.
    if (!pending || pending === 'removing') return;
    const id = setInterval(tick, 2000);
    const giveUp = setTimeout(() => {
      setPending(null);
      setActionError({ text: 'WhiteRoom accepted the request but hasn’t confirmed the new status yet. It may still change; refresh in a moment.', retry: refresh });
    }, 20_000);
    return () => { clearInterval(id); clearTimeout(giveUp); };
  }, [pending, refresh, tick]);

  /** /dev/agent: actions change the sample agent on screen, and nothing is sent. */
  const previewHold = (state: 'paused' | 'stopped' | null) =>
    setAgent((a) => (a ? { ...a, hold: state ? { state, by: 'dashboard', reason: null, at: new Date().toISOString() } : null } : a));

  async function pause() {
    // A Gov v1 fleet holds the agent until someone resumes it, so Pause offers
    // Undo; an older fleet pauses it for a moment and it starts again on its own.
    const held = !!agent?.govV1;
    const toastFor = (): { text: string; undo?: () => void } => held
      ? { text: `${agentId} paused. It makes no calls until you resume it. ${UNNAMED_CALLS_REFUSED}`, undo: () => void resume(true) }
      : { text: `${agentId} is paused for a moment. It starts again on its own.` };
    if (preview) { if (held) previewHold('paused'); setToast(toastFor()); return; }
    setActionError(null);
    setPending('pausing');
    try {
      await pauseAgent(fleetId, agentId, authKey);
      refresh();
      setToast(toastFor());
    } catch (e) {
      setPending(null);
      const failure = controlFailure(e);
      if (failure === 'sign-out') { onAuthError?.('Session expired. Please sign in again.'); return; }
      setActionError(failure === 'refused'
        ? { text: (e as Error).message }
        : { text: `Couldn’t pause ${agentId}. ${e instanceof Error ? e.message : ''} Nothing changed.`, retry: pause });
    }
  }

  async function stop() {
    setConfirmStop(false);
    // A pause toast's Undo would release the stop.
    setToast(null);
    if (preview) { previewHold('stopped'); return; }
    setActionError(null);
    setPending('stopping');
    try {
      await stopAgent(fleetId, agentId, authKey);
      refresh();
    } catch (e) {
      setPending(null);
      const failure = controlFailure(e);
      if (failure === 'sign-out') { onAuthError?.('Session expired. Please sign in again.'); return; }
      setActionError(failure === 'refused'
        ? { text: (e as Error).message }
        : { text: `Couldn’t stop ${agentId}. ${e instanceof Error ? e.message : ''} Nothing changed.`, retry: stop });
    }
  }

  async function remove() {
    setConfirmRemove(false);
    setToast(null);
    if (preview) return;
    setActionError(null);
    setPending('removing');
    try {
      await removeAgent(fleetId, agentId, authKey);
      router.push(ROUTES.home);
    } catch (e) {
      setPending(null);
      const failure = controlFailure(e);
      if (failure === 'sign-out') { onAuthError?.('Session expired. Please sign in again.'); return; }
      setActionError(failure === 'refused'
        ? { text: (e as Error).message }
        : { text: `Couldn’t remove ${agentId}. ${e instanceof Error ? e.message : ''} Nothing changed.`, retry: remove });
    }
  }

  /**
   * `held`: releasing a hold just made here (Undo), before a poll has shown it.
   * `expected`: the hold's version as check_watch gave it, so only the hold that was seen is lifted.
   */
  async function resume(held = false, expected?: number | null) {
    // A pause toast would now be wrong.
    setToast(null);
    if (preview) { previewHold(null); return; }
    setActionError(null);
    resumingHold.current = held || !!agent?.hold;
    resumeSent.current = false;
    holdChangedAsk.current = false;
    setPending('resuming');
    try {
      await resumeAgent(fleetId, agentId, authKey, expected);
      resumeSent.current = true;
      refresh();
    } catch (e) {
      setPending(null);
      const failure = controlFailure(e);
      if (failure === 'sign-out') { onAuthError?.('Session expired. Please sign in again.'); return; }
      // The hold isn't the one this page showed (a Stop, or another pause, since): nothing changed, so show it as it is now.
      if (holdChanged(e)) { holdChangedAsk.current = true; refresh(); return; }
      setActionError(failure === 'refused'
        ? { text: (e as Error).message }
        : { text: `Couldn’t resume ${agentId}. ${e instanceof Error ? e.message : ''}`, retry: () => void resume(held, expected) });
    }
  }

  // Resume on a rule's pause that kept the held call asks the engine for it first (Hold for approval).
  const heldResume = useHeldResume({
    fleetId, agentId, authKey,
    resumePlain: (expected) => void resume(false, expected),
    onClosed: (text) => { setToast({ text }); refresh(); },
    onFailure: (e) => {
      if (controlFailure(e) === 'sign-out') onAuthError?.('Session expired. Please sign in again.');
      else setActionError({ text: (e as Error).message });
    },
    returnFocus: () => resumeButton.current?.focus(),
  });
  /** The header's Resume: the dialog when a call is kept, else a plain Resume naming the hold this page shows. */
  function resumeFromHeader() {
    if (!preview && agent && asksForHeldCall(agent)) { setToast(null); setActionError(null); heldResume.open(agent.holdVersion); return; }
    void resume(false, agent?.hold ? agent.holdVersion : undefined);
  }

  async function saveTaskType() {
    const value = (taskDraft ?? '').trim();
    if (!value || taskSaving) return;
    setTaskSaving(true);
    setTaskNote(null);
    try {
      if (!preview) await updateAgentTaskType(fleetId, agentId, value, authKey);
      // Show the saved value right away instead of the old one until the
      // next poll brings it back.
      setAgent((a) => (a ? { ...a, taskType: value } : a));
      setTaskDraft(null);
      setTaskNote({ ok: true, text: 'Saved.' });
      if (!preview) refresh();
    } catch {
      setTaskNote({ ok: false, text: 'Couldn’t save. Try again.' });
    } finally {
      setTaskSaving(false);
    }
  }

  const back = from === 'runs'
    ? <Link href={ROUTES.runs} className="wr-crumb">&larr; Runs</Link>
    : <Link href={ROUTES.home} className="wr-crumb">&larr; Overview</Link>;
  const title = <AgentTitle agentId={agentId} name={name} />;
  // "← Overview" sits on its own line above the title, as on the run page.
  const crumb = <div className="wr-agent-crumb">{back}</div>;

  const state = agent ? (pending ?? agentState(agent)) : null;
  const words = state ? statusWords(state) : null;
  const action = agent ? headerAction(agent) : 'pause';
  const pauseGate = agent ? canPause(agent) : { allowed: false };
  const resumeGate = agent ? canResume(agent, now) : { allowed: false };
  const gate = action === 'resume' ? resumeGate : pauseGate;
  const stopGate = !!agent?.govV1 && agent.hold?.state !== 'stopped';
  const model = lastModel(entries);
  const activity = latestActivity(entries, 8, Date.now(), { agentShown: true });
  const breakEnd = agent ? breakEndsAt(agent) : null;
  const health = agentHealthLine(diagnosis, agentId, now);
  // The Now card says the header's words, pending ones included, so the two never disagree.
  const card = agent && words ? nowCard(agent, runs.kind === 'ok' ? runs.runs : null, shortDate, words.text) : null;
  const marks = useMemo(() => healthMarks(diagnosis, agentId), [diagnosis, agentId]);
  const goToTaskType = () => {
    setSetupOpen(true);
    // After the Setup body shows: a hidden field can't take focus.
    requestAnimationFrame(() => {
      taskInput.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      taskInput.current?.querySelector('input')?.focus({ preventScroll: true });
    });
  };
  const costPart = week?.score ? scoreParts(week.score).find((p) => p.label === 'Cost') : undefined;
  const costNotScored = !!costPart && costPart.value == null;
  const setup = setupSummary({
    name: namesOn ? name : undefined,
    contact: contactNow(contact),
    taskType: agent?.taskType,
    costNotScored,
    register: register?.ok ? { entry: register.entry, updatedAt: register.updatedAt } : register?.kind === 'error' ? 'error' : undefined,
    where: where?.kind === 'ok' ? where.codes : where?.kind === 'error' ? 'error' : undefined,
  });
  const runsSum = runsRowSummary(runs);
  // Amber when Cost has no score for want of a task type; otherwise only a missing value is amber.
  const setupWarn = !!agent && !agent.taskType && costNotScored;
  const openChecks = useMemo(() => (diagnosis?.reports.find((r) => r.agentId === agentId)?.findings ?? []).filter((f) => f.status === 'open').map((f) => f.detector), [diagnosis, agentId]);

  if (notFound) {
    return (
      <>
        {crumb}
        <PageHeader title={title} fleetId={fleetId} />
        <div style={{ padding: 24 }}>
          <Panel title="Agent not found">
            <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>
              There’s no agent called <span style={{ fontFamily: FONT_MONO, color: 'var(--tx)' }}>{agentId}</span> in this fleet. <Link href={ROUTES.home} className="wr-link">Back to Overview &rarr;</Link>
            </p>
          </Panel>
        </div>
      </>
    );
  }

  return (
    <>
      {crumb}
      <PageHeader
        title={title}
        fleetId={fleetId}
        badge={<LiveStatus at={updatedAt} failing={failing} />}
      >
        {words && (
          <span className="wr-agent-status" data-tone={words.tone}>
            <span className="wr-agent-status__dot" aria-hidden="true" />{words.text}
          </span>
        )}
        {/* The model yields before the actions: cut with … rather than run under them. */}
        {model && <span className="wr-agent-model" title={model}>{model}</span>}
        <Button
          ref={resumeButton}
          variant="primary"
          disabled={!agent || !gate.allowed || !!pending}
          title={gate.why}
          onClick={action === 'resume' ? resumeFromHeader : () => void pause()}
          busy={pending === 'pausing' || pending === 'resuming'}
          busyLabel={pending === 'resuming' ? 'Resuming…' : 'Pausing…'}
        >
          {action === 'resume' ? 'Resume' : 'Pause'}
        </Button>
        <div ref={menuRoot} className="wr-agent-menu">
          <Button ref={menuButton} aria-label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!agent || !!pending} onClick={() => setMenuOpen((o) => !o)}>&#x22EF;</Button>
          {menuOpen && (
            <div role="menu" className="wr-agent-menu__list">
              {agent?.govV1 && <button type="button" role="menuitem" className="wr-agent-menu__item" disabled={!stopGate} onClick={() => { setMenuOpen(false); setConfirmStop(true); }}>Stop&hellip;</button>}
              <button type="button" role="menuitem" className="wr-agent-menu__item" onClick={() => { setMenuOpen(false); setConfirmRemove(true); }}>Remove&hellip;</button>
            </div>
          )}
        </div>
      </PageHeader>

      <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div className="wr-agent-page">
          {actionError && (
            <Banner variant="error" actions={<>{actionError.retry && <Button size={28} onClick={() => { const r = actionError.retry; setActionError(null); r?.(); }}>Try again</Button>}<Button variant="ghost" size={28} onClick={() => setActionError(null)}>Dismiss</Button></>}>
              {actionError.text}
            </Banner>
          )}
          {agent?.hold && (
            <Banner variant="warn" icon={agent.hold.state === 'stopped' ? 'square' : 'pause'}>
              {agentId} was {agent.hold.state} at {fmtTime(agent.hold.at)} {holdWho(agent.hold, agentId, actors)}. It refuses every call until someone resumes it, even after a restart.{heldBannerLine(agent, rules, now)}
            </Banner>
          )}
          {failing && (
            <RefreshFailed />
          )}
          {state === 'resting' && (
            <Banner variant="info" icon="clock">
              {agentId} is paused{breakEnd ? ` until ${clock(breakEnd)}` : ' for a moment'}. It starts again on its own{action === 'resume' && resumeGate.allowed ? '; you can also resume it now.' : '.'}
            </Banner>
          )}

          {!agent || !card ? (
            <>
              <div className={css.tiles} aria-busy="true">
                {[0, 1, 2, 3].map((i) => <div key={i} style={{ height: 214, borderRadius: 14, background: 'var(--card)', border: '1px solid var(--line)' }} />)}
              </div>
              <div style={{ height: 56, borderRadius: 14, background: 'var(--card)', border: '1px solid var(--line)' }} />
            </>
          ) : (
            <>
            <AgentWeekCard
              fleetId={fleetId} authKey={authKey} agentId={agentId} preview={preview?.week} hasTaskType={!!agent.taskType} onSetTaskType={goToTaskType} jobs={jobs} onWeek={setWeek}
              readAgain={readAgain.week} onRead={onWeekRead}
              runs={runs} days={days} pickedDay={pickedDay} onPickDay={pickDay} neverCalled={neverCalled(agent)}
            />
            <HealthStrip fleetId={fleetId} agentId={agentId} authKey={authKey} preview={preview?.healthHistory} line={health} marks={marks} open={openChecks} />
            <div className={css.rows}>
              <Disclosure id="agent-runs" title="Recent runs" flush tone={runsSum.warn ? 'warn' : undefined} summary={runsSum.text} open={runsOpen} onToggle={toggleRuns}>
                <RecentRuns agentId={agentId} state={runs} days={days} picked={pickedDay} onPick={setPickedDay} fleetId={fleetId} authKey={authKey} onAuthError={onAuthError} loadDay={preview?.loadDay} />
              </Disclosure>

              <Disclosure
                id="agent-now" title="Now" open={nowOpen} onToggle={() => setNowOpen((o) => !o)}
                summary={`${card.status} · ${card.run ? card.figures.map((f) => [f.value, f.label.replace(/\s*so far$/, '')].filter(Boolean).join(' ')).join(' · ') : 'No runs yet.'}`}
              >
                <div style={{ display: 'grid', gap: 6 }}>
                  {card.run ? (
                    <div className={css.nowFigs}>
                      {card.figures.map((f) => <span key={f.label}><span className={css.nowN}>{f.value}</span> <span className="wr-agent-cap">{f.label}</span></span>)}
                      <span className={`wr-agent-cap ${css.end}`}>
                        {card.run.label} {card.runId ? <Link href={runHref(card.runId)} className="wr-link" style={{ fontFamily: FONT_MONO }}>#{card.run.number}</Link> : <span style={{ fontFamily: FONT_MONO }}>#{card.run.number}</span>}
                        {card.runDate ? ` · ${card.runDate}` : ''}
                      </span>
                    </div>
                  ) : <div className="wr-agent-cap">No runs yet.</div>}
                  {card.allTime && <div className="wr-agent-cap">{card.allTime}</div>}
                </div>
              </Disclosure>

              <Disclosure id="agent-rules" title="Rules on this agent" flush summary={rulesSum} open={rulesOpen} onToggle={() => setRulesOpen((o) => !o)}>
                <RulesOnAgent fleetId={fleetId} authKey={authKey} agentId={agentId} preview={preview ? (preview.rules ?? []) : undefined} onRules={setRules} onSummary={setRulesSum} />
              </Disclosure>

              <Disclosure
                id="agent-setup" title="Setup" tone={setupWarn ? 'warn' : undefined} open={setupOpen} onToggle={() => setSetupOpen((o) => !o)}
                summary={setup.map((p, i) => <span key={i}>{i > 0 && ' · '}{p.label ? `${p.label} ` : ''}{p.warn ? <span className={css.w}>{p.value}</span> : p.value}</span>)}
              >
                <div className={`wr-agent-grid ${css.setupGrid}`}>
                  <div className="wr-agent-col">
                    {namesOn && <AgentNamePanel fleetId={fleetId} agentId={agentId} authKey={authKey} name={name} onSaved={setName} rename={preview?.rename} />}

                    {preview
                      ? <ContactPanelView view={contact} saving={false} note={null} onChange={(userId) => setContact((v) => (v?.ok ? { ...v, contact: v.candidates.find((c) => c.userId === userId) ?? null } : v))} />
                      : <AgentContactPanel key={`${fleetId}/${agentId}`} fleetId={fleetId} agentId={agentId} onView={setContact} />}

                    {preview
                      ? where && <WherePanelView load={where} note={whereNote} onRetry={() => setWhere(preview.where ?? null)}
                          onSave={(codes) => { if (where.kind !== 'ok' || !preview.whereSave) return; const got = preview.whereSave(codes, where); setWhere(got.load); setWhereNote(got.note); }} />
                      : <AgentWherePanel key={`${fleetId}/${agentId}/where`} fleetId={fleetId} agentId={agentId} onLoad={setWhere} />}

                    <Panel title="Task type">
                      <p className="wr-agent-cap" style={{ margin: '0 0 6px' }}>
                        {taskNote ? <span role="status" style={{ color: taskNote.ok ? 'var(--ok)' : 'var(--bad)' }}>{taskNote.text}</span> : 'Used to estimate cost per task on Performance and Cost'}
                      </p>
                      <div ref={taskInput} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <TextInput
                            ariaLabel="Task type"
                            value={taskDraft ?? agent.taskType ?? ''}
                            onChange={setTaskDraft}
                            placeholder="e.g. claims triage"
                            className="w-full"
                          />
                        </div>
                        <Button disabled={taskDraft === null || !taskDraft.trim()} busy={taskSaving} busyLabel="Saving…" onClick={saveTaskType}>Save</Button>
                      </div>
                    </Panel>
                  </div>

                  <div className="wr-agent-col">
                    {preview
                      ? <RegisterPanelView view={register} agentId={agentId} fleetId={fleetId} onSaved={setRegister} deps={preview.registerDeps} areas={BASE_AREAS} />
                      : <AgentRegisterPanel key={`${fleetId}/${agentId}/register`} fleetId={fleetId} agentId={agentId} onView={setRegister} />}
                    {preview
                      ? preview.setup && preview.setupSave && <SetupPanelView view={preview.setup} fleetId={fleetId} agentId={agentId} save={preview.setupSave} />
                      : setupAskable(register) && <AgentSetupPanel key={`${fleetId}/${agentId}/setup`} fleetId={fleetId} agentId={agentId} />}
                  </div>
                </div>
              </Disclosure>

              {(!preview || preview.identity) && <AgentIdentityPanel fleetId={fleetId} agentId={agentId} authKey={authKey} preview={preview?.identity} onAuthError={onAuthError} />}

              <Disclosure
                id="agent-activity" title="Recent activity" flush open={activityOpen} onToggle={() => setActivityOpen((o) => !o)}
                summary={activity[0] ? `${activity[0].time} · ${activity[0].text}` : 'Nothing yet for this agent.'}
              >
                <ActivityRows rows={activity} empty="Nothing yet for this agent." />
              </Disclosure>
            </div>
            </>
          )}
        </div>
      </div>

      {toast && <Toast message={toast.text} action={toast.undo ? { label: 'Undo', onClick: toast.undo } : undefined} onClose={() => setToast(null)} />}
      <HeldResumeDialog {...heldResume.dialog} />
      <ConfirmDialog
        open={confirmStop}
        title={`Stop ${agentId}?`}
        body={<>The agent refuses every call until someone resumes it, even after a restart. Stop overrides a pause.<StopNotes /></>}
        confirmLabel="Stop agent"
        confirmPhrase={agentId}
        onConfirm={stop}
        onCancel={() => setConfirmStop(false)}
      />
      <ConfirmDialog
        open={confirmRemove}
        title={`Remove ${agentId}?`}
        body={<>It leaves this fleet’s agent lists. Its audit trail, rule history and rule actions stay.<span style={{ display: 'block', marginTop: 8 }}>If it makes another call through WhiteRoom, it comes back. To keep it from working, stop it instead.</span></>}
        confirmLabel="Remove agent"
        confirmPhrase={agentId}
        onConfirm={remove}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}


'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, Icon, SkeletonCard } from '@whiteroom/ui';
import { PageHeader } from '@/components/citadel/PageChrome';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { useCopy } from '@/components/citadel/CopyChip';
import { analytics } from '@/lib/analytics';
import Link from 'next/link';
import {
  connectSandboxFleet, getSandboxFleetStatus, isSampleLimit, isUnavailable, outsideWindowText, sampleRefusalOf, sandboxSetting,
  resetSandboxFleet, rotateSandboxFleetKey, SandboxFleetError, startSandboxSample,
  type ConnectRefusal, type IssuedSandboxKey, type SampleRefusal, type SandboxFleetStatus,
} from '@/lib/sandbox/fleet';
import { FREE_PAUSED_LINE, NETWORK_LINE, refusalCode, refusalWords } from '@/lib/sandbox/refusals';
import { OTHER_PLAN, RESET_SEEN_KEY, sandboxPlanLine, type SandboxPlanView } from '@/lib/sandbox/plan-view';
import { getSandboxPlan } from '@/lib/sandbox/sandbox-plan';
import { ROUTES } from '@/lib/routes';
import { ConnectForm, type ConnectRequest } from './ConnectForm';
import { practiceHref, SandboxChecks, STEP_CARD_ID, type CheckPhase, type SandboxChecksPreview } from './SandboxChecks';
import { IndustryTestCard, PracticeCoversCard, SandboxRulesCard, WhatWeCheckCard, YourSandboxCard } from './SandboxAside';
import { SandboxPractice, type SandboxPracticePreview } from './SandboxPractice';
import type { PracticeProfile } from '@/lib/sandbox/practice/types';
import { industriesOffered, type OfferedIndustry } from '@/lib/sandbox/industry/offered';
import { SANDBOX_STEPS, sandboxStepOf, type SandboxStep } from '@/lib/sandbox/steps';
import { checkStateOf, type CheckState } from '@/lib/sandbox/checks';
import { runCommand } from '@/lib/sandbox/helper';
import { SandboxRules, type SandboxRulesPreview } from './SandboxRules';
import { SANDBOX_RULES_ID, type SandboxRulesState } from '@/lib/sandbox/rules';
import { PROXY_ORIGIN } from '@/lib/setup';
import s from '../guided.module.css';
import v from './v2.module.css';

/** After Reset: what it cleared. Rules and the key stay (the engine's reset keeps them). */
export const RESET_NOTICE = 'Sandbox reset. Its calls and check results are cleared.';

/** The one line under the title, on the Connect step. */
export const SANDBOX_LEAD = 'Test your agent before it goes live. Nothing here touches your live agents.';

/** Under "Try a sample agent" on the Connect step (spec sandbox-sample-agent §5.1). */
export const SAMPLE_OFFER = 'Watch our sample agent go through the checks. About a minute, on our key.';
/** Connecting your own key over the sample. */
export const SAMPLE_REPLACE = 'This replaces the sample. Its calls and results are cleared; your rules stay.';

/** /dev/sandbox-v2: a fixed state instead of the engine. Actions change only the page. */
export interface SandboxHomePreview {
  status: SandboxFleetStatus | null;
  issued?: IssuedSandboxKey | null;
  error?: string;
  now?: number;
  /** Sandbox rules, once connected. */
  rules?: SandboxRulesPreview;
  /** The checks card, once connected. */
  checks?: SandboxChecksPreview;
  /** Connect your own key over the sample, already open. */
  replacing?: boolean;
  /** `error` is the Sandbox switched off for Free: a warn line with no action (§3.6). */
  errorPaused?: boolean;
  /** A refused sample start, as the engine words it. */
  sampleRefusal?: { reason: SampleRefusal; message: string };
  /** The rules editor, already open (Edit rules). */
  rulesOpen?: boolean;
  /** Practice tasks open in the page, as they'd show. */
  practice?: SandboxPracticePreview;
  /** The account's plan (Free line, invite line, the verdict); none: today's page. */
  plan?: SandboxPlanView;
  /** The 7-day reset line, not yet seen on this browser. */
  resetUnseen?: boolean;
  /** The industries the practice page can test, by name: the Industry test card's line. */
  industries?: OfferedIndustry[];
}

type Confirm = 'rotate' | 'reset' | null;

/** The Connect card: the page focuses its heading when the step changes to it. */
const CONNECT_CARD_ID = 'sandbox-connect';

/** Which Sandbox and key a status names; null when there's no key. */
const keyOf = (st: SandboxFleetStatus | null) => (st?.exists && st.key ? `${st.sandboxFleetId}:${st.key.prefix}` : null);

const message = (e: unknown) => (e instanceof SandboxFleetError ? refusalWords(e, 'other', Date.now()) ?? e.message : NETWORK_LINE);
/** The Sandbox switched off for Free (free_paused), by its code. */
const isPaused = (e: unknown) => e instanceof SandboxFleetError && refusalCode(e) === 'free_paused';

/** The 7-day reset `at` hasn't been shown on this browser yet. Storage that can't be read: shown (it's one line). */
function resetUnseen(at: string | undefined): boolean {
  if (!at) return false;
  try { return window.localStorage.getItem(RESET_SEEN_KEY) !== at; } catch { return true; }
}
function markResetSeen(at: string): void {
  try { window.localStorage.setItem(RESET_SEEN_KEY, at); } catch { /* shown again next visit: harmless */ }
}

/**
 * Sandbox (spec sandbox-v2 §2 steps 1–2): connect the agent's provider key,
 * then point the agent at its Sandbox URL. `onUnavailable` runs when the
 * engine has no Sandbox v2 yet, so the page can fall back to what /sandbox
 * did before.
 */
/**
 * `planLine`: a line from the page that opened the Sandbox (the home fleet's "cleared"), first under the header.
 * `secondary`: quiet links at the foot of the page (My business cases), hidden while a test runs.
 */
export function SandboxHome({ fleet, preview, onUnavailable, planLine, secondary }: { fleet: string; preview?: SandboxHomePreview; onUnavailable?: () => void; planLine?: React.ReactNode; secondary?: React.ReactNode }) {
  const [status, setStatus] = useState<SandboxFleetStatus | null>(preview ? preview.status : null);
  // The Sandbox key: page state only. It stays on screen for this visit and is
  // gone on reload, since the engine keeps only its hash.
  const [issued, setIssued] = useState<IssuedSandboxKey | null>(preview?.issued ?? null);
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState(preview?.error ?? '');
  // The error is the paused line: warn, nothing to press. Set with the error, from its code.
  const [errorPaused, setErrorPaused] = useState(!!preview?.errorPaused);
  const fail = (e: unknown) => { setError(message(e)); setErrorPaused(isPaused(e)); };
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [replacing, setReplacing] = useState(!!preview?.replacing);
  // The sample agent: starting it, and why it was last refused.
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleRefusal, setSampleRefusal] = useState<{ reason: SampleRefusal | 'engine' | 'network'; message: string } | null>(preview?.sampleRefusal ?? null);
  const [notice, setNotice] = useState('');
  // The account's plan, for the Free line and the verdict: today's page until it's read (or if it can't be).
  const [plan, setPlan] = useState<SandboxPlanView>(preview?.plan ?? OTHER_PLAN);
  // The industries the practice page can test, by name (none until read, or when it can't be).
  const [industries, setIndustries] = useState<OfferedIndustry[]>(preview?.industries ?? []);
  // The 7-day reset line: decided once per visit, when the Sandbox first says when it was reset.
  const [resetLine, setResetLine] = useState(!!preview?.resetUnseen);
  const resetDecided = useRef(!!preview);
  // The latest check state, from the checks card's own reads: decides Run your agent or Results.
  const [checks, setChecks] = useState<CheckState | null>(null);
  // Bumped when the checks card must start over (a reset, a sample run, your key over the sample).
  const [resets, setResets] = useState(0);
  // The rules, for the card beside the step; and the editor, open from Edit rules.
  const [rules, setRules] = useState<{ state: SandboxRulesState | null; failed: boolean }>({ state: null, failed: false });
  const [rulesOpen, setRulesOpen] = useState(!!preview?.rulesOpen);
  const onRules = useCallback((state: SandboxRulesState | null, failed: boolean) => setRules({ state, failed }), []);
  // Practice tasks open in the page (Run practice tasks), and the run that just finished there, for the report to bind.
  const [practice, setPractice] = useState<{ profile: PracticeProfile } | null>(preview?.practice ? { profile: preview.practice.profile ?? 'quick' } : null);
  const [practiceRun, setPracticeRun] = useState<string | null>(null);
  const openPractice = useCallback((profile: PracticeProfile = 'quick') => {
    // A run bound from the last visit to the card is done with: the report picks its run again (newest first).
    setPracticeRun(null);
    setPractice({ profile });
    analytics.capture('sandbox_practice_opened', { profile });
    requestAnimationFrame(() => window.scrollTo?.({ top: 0 }));
  }, []);
  /** Back on the report: its heading gets focus, where the page was before practice tasks opened. */
  const focusReport = useCallback(() => requestAnimationFrame(() => {
    // The verdict when there's a report, else the step card's heading.
    const head = document.querySelector<HTMLElement>(`#${STEP_CARD_ID} h3[data-tone]`) ?? document.querySelector<HTMLElement>(`#${STEP_CARD_ID} h2`);
    if (head) { if (!head.hasAttribute('tabindex')) head.tabIndex = -1; head.focus(); }
  }), []);
  const backToReport = useCallback(() => { setPractice(null); focusReport(); }, [focusReport]);
  const practiceDone = useCallback((runId: string) => { setPracticeRun(runId); setPractice(null); focusReport(); }, [focusReport]);
  /** A new key, Sandbox or run: an open practice card, and the run bound from it, were for the old one. */
  const resetPractice = () => { setPracticeRun(null); setPractice(null); };
  // A URL got from Get a new Sandbox URL on this page: it shows above the check or report too, so it's seen before the page is left.
  const [rotatedHere, setRotatedHere] = useState(false);
  // When a key was connected on this page (for the first-call event).
  const connectedAt = useRef<number | null>(null);
  const copiedEvent = useCallback(() => analytics.capture('sandbox_v2_setting_copied'), []);
  // Where people stop (first-run UX spec §9): Connect refusals, by category only.
  const refusedEvent = useCallback((reason: ConnectRefusal) => analytics.capture('sandbox_v2_connect_refused', { reason }), []);
  const now = preview?.now ?? Date.now();
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);

  // Busy reads retry quietly until the page goes (Part 2 §10.6).
  const gone = useRef<AbortController | null>(null);
  useEffect(() => { const c = new AbortController(); gone.current = c; return () => c.abort(); }, []);

  /** Reads the Sandbox again; `keepError` keeps the message of the action that prompted it. */
  const load = useCallback(async (keepError = false) => {
    setLoading(true);
    try {
      const next = await getSandboxFleetStatus(fleet, gone.current?.signal);
      if (!resetDecided.current) {
        resetDecided.current = true;
        const at = next.exists ? next.autoResetAt : undefined;
        if (at && resetUnseen(at)) { setResetLine(true); markResetSeen(at); }
      }
      // A different Sandbox or key than before (expired, reconnected elsewhere):
      // the key on screen no longer works, so it goes.
      const before = statusRef.current;
      if (before && keyOf(before) !== keyOf(next)) setIssued(null);
      setStatus(next);
      if (!keepError) setError('');
    } catch (e) {
      if (isUnavailable(e) && onUnavailable) { onUnavailable(); return; }
      fail(e);
    } finally {
      setLoading(false);
    }
  }, [fleet, onUnavailable]);

  useEffect(() => {
    if (preview) return;
    void load();
  }, [load, preview]);

  useEffect(() => {
    if (preview) return;
    let live = true;
    getSandboxPlan(fleet).then((p) => { if (live) setPlan(p); }, () => {});
    return () => { live = false; };
  }, [fleet, preview]);

  // The industries the practice page can test (its industry test isn't in the in-page practice tasks), for a link there.
  const connectedOwn = status?.exists === true && status.key !== null && status.sample !== true;
  useEffect(() => {
    if (preview) return;
    // A fleet or key change: no card until this one's industries are read.
    setIndustries([]);
    if (!connectedOwn) return;
    let live = true;
    industriesOffered(fleet).then((names) => { if (live) setIndustries(names); }, () => {});
    return () => { live = false; };
  }, [fleet, preview, connectedOwn]);

  // One callback for the steps below: a new one each render would re-run their reads.
  const reload = useCallback(() => { void load(); }, [load]);

  async function connect(req: ConnectRequest, detected = false): Promise<string | null> {
    if (preview) {
      setIssued({ proxyKey: 'sk-wr-<preview-key>', proxyUrl: `${PROXY_ORIGIN}/sk-wr-<preview-key>`, provider: req.provider, keyHint: req.api_key.slice(-4) });
      setReplacing(false);
      return null;
    }
    setBusy(true); setNotice('');
    const afterSample = status?.exists === true && status.sample === true;
    try {
      const done = await connectSandboxFleet(fleet, req);
      // A new key: the old Sandbox's results don't apply to it.
      setChecks(null);
      // Over the sample, the engine cleared its results: the checks card starts over.
      if (afterSample) setResets((n) => n + 1);
      resetPractice();
      setSampleRefusal(null);
      connectedAt.current = Date.now();
      analytics.capture('sandbox_v2_connected', { provider: req.provider, detected, after_sample: afterSample });
      setStatus(done.status);
      setIssued(done.issued);
      // A URL from Connect shows while waiting, not above a later report (only a rotate on this page does).
      setRotatedHere(false);
      setReplacing(false);
      setError('');
      return null;
    } catch (e) {
      // Refused by the engine (with its status), or no answer at all (network: sandboxPost's status 0).
      const httpStatus = e instanceof SandboxFleetError ? e.status : 0;
      if (!preview) analytics.capture('sandbox_v2_connect_refused', httpStatus > 0 ? { reason: 'engine', status: httpStatus } : { reason: 'network' });
      // Sandbox switched off for Free: the page's warn line (§3.6), not a red line in the form.
      if (isPaused(e)) { fail(e); return null; }
      return message(e);
    } finally {
      setBusy(false);
    }
  }

  async function startSample() {
    if (preview) return;
    setSampleBusy(true); setNotice(''); setError(''); setSampleRefusal(null);
    try {
      // One key per press: a repeat of this start is charged once. Never retried by itself.
      // randomUUID needs a secure page (https or localhost): elsewhere the start goes without a key, as before.
      const next = await startSandboxSample(fleet, globalThis.crypto?.randomUUID?.());
      // A new run: its own check, so the card and the steps start over.
      setChecks(null);
      setIssued(null);
      setRotatedHere(false);
      setReplacing(false);
      setStatus(next);
      setResets((n) => n + 1);
      resetPractice();
      analytics.capture('sandbox_v2_sample_started');
    } catch (e) {
      const known = e instanceof SandboxFleetError ? sampleRefusalOf(e) : null;
      const reason = known ?? (e instanceof SandboxFleetError && e.status > 0 ? 'engine' : 'network');
      analytics.capture('sandbox_v2_sample_refused', { reason });
      const words = e instanceof SandboxFleetError ? refusalWords(e, 'sample', Date.now()) : null;
      // Sandbox switched off for Free: the page's error slot, as every other action (§3.6).
      if (reason === 'free_paused') { setError(words ?? FREE_PAUSED_LINE); setErrorPaused(true); return; }
      setSampleRefusal({ reason, message: words ?? message(e) });
      // Connected elsewhere meanwhile: show their Sandbox.
      if (reason === 'connected') void load(true);
    } finally {
      setSampleBusy(false);
    }
  }

  async function act(kind: 'rotate' | 'reset') {
    setConfirm(null);
    if (preview) { setNotice(kind === 'reset' ? RESET_NOTICE : ''); return; }
    const id = status?.exists ? status.sandboxFleetId : undefined;
    setBusy(true); setNotice(''); setError('');
    try {
      if (kind === 'rotate') {
        const done = await rotateSandboxFleetKey(fleet, id);
        setStatus(done.status);
        setIssued(done.issued);
        setRotatedHere(true);
      } else {
        setStatus(await resetSandboxFleet(fleet, id));
        setRotatedHere(false);
        // A refusal from before the reset (the day's limit, busy) no longer describes what Run the sample again would do.
        setSampleRefusal(null);
        // The old results are gone: the steps bar goes back to Run your agent now, not on the next read.
        setChecks(null);
        // The checks card starts over: its old report is gone too.
        setResets((n) => n + 1);
        resetPractice();
        setNotice(RESET_NOTICE);
      }
    } catch (e) {
      fail(e);
      // 404 / 409: the Sandbox changed under the page (expired, reconnected elsewhere).
      if (e instanceof SandboxFleetError && (e.status === 404 || e.status === 409)) void load(true);
    } finally {
      setBusy(false);
    }
  }

  const connected = status?.exists === true && status.key !== null ? status : null;
  const sample = connected?.sample === true;
  const outside = connected && !sample ? outsideWindowText(connected) : null;
  // Today's sample runs are used up (or every run is): the button gives way to a line saying so.
  const sampleLimit = isSampleLimit(sampleRefusal?.reason);
  const sampleOffered = !connected && (status?.sampleAvailable === true || sampleLimit);
  // Run the sample again goes once a start is refused for the limit.
  const sampleAgain = sampleLimit ? undefined : () => void startSample();
  const showForm = !loading && status !== null && (!connected || replacing);
  // Practice tasks open from a report, so the steps bar stays on Results while they're open.
  const step = practice && connected && !replacing && !sample ? 'results' : sandboxStepOf({ connected: !!connected, replacing, checks });

  // Once per page, when the Sandbox has loaded: someone opened it, and on which step. Never ids or names.
  const openedSent = useRef(false);
  useEffect(() => {
    if (preview || openedSent.current || loading || status === null) return;
    openedSent.current = true;
    analytics.capture('sandbox_v2_opened', { step, connected: !!connected });
  }, [preview, loading, status, step, connected]);
  // Last call, live: the checks' own reads carry it every few seconds; the Sandbox status only on load.
  const lastCallAt = checks?.activity?.lastCallAt ?? connected?.lastCallAt ?? null;

  // The first call after connecting on this page: how long it took. Never ids, keys or names.
  const firstCallSent = useRef(false);
  useEffect(() => {
    const at = connectedAt.current;
    if (preview || firstCallSent.current || at === null || !lastCallAt || Date.parse(lastCallAt) < at) return;
    firstCallSent.current = true;
    analytics.capture('sandbox_v2_first_call', { seconds_since_connect: Math.max(0, Math.round((Date.parse(lastCallAt) - at) / 1000)) });
  }, [preview, lastCallAt]);

  // Edit rules: open the editor under the step and bring it into view.
  // The frame that focuses the editor: cancelled if the page goes first.
  const rulesFrame = useRef<number | null>(null);
  useEffect(() => () => { if (rulesFrame.current !== null) cancelAnimationFrame(rulesFrame.current); }, []);
  // Changing the key closes the editor: back from Connect, the step shows as it was, not an editor left open.
  useEffect(() => { if (replacing) setRulesOpen(false); }, [replacing]);
  const editRules = useCallback(() => {
    setRulesOpen(true);
    if (rulesFrame.current !== null) cancelAnimationFrame(rulesFrame.current);
    rulesFrame.current = requestAnimationFrame(() => {
      rulesFrame.current = null;
      const el = document.getElementById(SANDBOX_RULES_ID);
      if (!el) return;
      el.querySelector<HTMLElement>('h2')?.setAttribute('tabindex', '-1');
      el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    });
  }, []);

  // A new step: focus its card's heading (not on the first render).
  const shownStep = useRef<SandboxStep | null>(null);
  useEffect(() => {
    if (loading || status === null) return;
    // Results: the report moves focus to its verdict itself.
    if (shownStep.current !== null && shownStep.current !== step && step !== 'results') {
      const head = document.querySelector<HTMLElement>(`#${step === 'connect' ? CONNECT_CARD_ID : STEP_CARD_ID} h2`);
      if (head) { head.tabIndex = -1; head.focus(); }
    }
    shownStep.current = step;
  }, [step, loading, status]);

  // One info line above the steps (§5): the page's own line (cleared after 30 days, S17) first and alone on
  // that visit; else the 7-day reset, else (Connect, Free) an invite or the Free line.
  const ownLine = planLine ? null : sandboxPlanLine(plan, { resetUnseen: resetLine, connect: step === 'connect' });

  const pageRef = useRef<HTMLDivElement>(null);
  const wide = useWide(pageRef);
  const href = practiceHref(checks?.window?.agentId);
  const yourSandbox = connected && (
    <YourSandboxCard connected={connected} lastCallAt={lastCallAt} now={now} busy={busy}
      onNewUrl={() => setConfirm('rotate')} onChangeKey={() => setReplacing(true)} onReset={() => setConfirm('reset')} />
  );
  const rulesCard = <SandboxRulesCard state={rules.state} loadFailed={rules.failed} onEdit={editRules} />;
  // The right-hand cards for each phase of the check (mockup Rev 3). What we check is closed once a key is connected, waiting included (the collapsed view).
  // Run practice tasks opens them in the page (not for the sample agent's Sandbox: its report leads to your own key).
  const onPractice = connected && !sample ? openPractice : undefined;
  const aside = (phase: CheckPhase) => <>
    {yourSandbox}
    {connected && !sample && <IndustryTestCard industries={industries} href={href} />}
    {phase !== 'results' && <WhatWeCheckCard open={false} practiceHref={href} onPractice={onPractice && (() => onPractice())} />}
    {rulesCard}
  </>;

  return <>
    <PageHeader title="Sandbox" />
    <div className={s.content}>
      <div className={v.page} ref={pageRef}>
        {planLine}
        {step === 'connect' && <p className={v.lead2}>{SANDBOX_LEAD}</p>}
        {/* Switched off for Free: a warn line with nothing to press (§3.6). */}
        {error && (errorPaused
          ? <Banner variant="warn">{error}</Banner>
          : <Banner variant="error" actions={status === null && !loading && !preview ? <Button size={28} onClick={() => void load()}>Try again</Button> : undefined}>{error}</Banner>)}
        {notice && <Banner variant="info" icon="check">{notice}</Banner>}

        {loading && <SkeletonCard label="Opening your Sandbox…" style={{ maxWidth: 480 }} />}

        {status !== null && ownLine && (
          <div className="wr-plan-banner">
            <Banner variant="info" actions={ownLine.kind === 'invite'
              ? <Link href={ROUTES.organization} className="wr-btn wr-btn--primary wr-btn--h32">See invite</Link> : undefined}>{ownLine.text}</Banner>
          </div>
        )}
        {status !== null && <SandboxSteps current={step} />}

        {showForm && (
          <div className={v.cols}>
            <div className={v.mainCol}>
              <section id={CONNECT_CARD_ID} className={v.card}>
                <h2 className={v.cardTitle}>{sample ? 'Connect your own key' : connected ? 'Connect a different key' : 'Paste your agent’s API key'}</h2>
                <div className={v.stack}>
                  {connected && <p className={v.text}>{sample ? SAMPLE_REPLACE : 'Your Sandbox URL changes when you connect a new provider key. Update your agent after.'}</p>}
                  <ConnectForm busy={busy || sampleBusy} onConnect={connect} onRefused={preview ? undefined : refusedEvent} onCancel={connected ? () => setReplacing(false) : undefined} />
                  {sampleOffered && (
                    <div className={v.sampleOr}>
                      {sampleLimit
                        ? <p className={v.text} role="status">{sampleRefusal!.message}</p>
                        : <>
                          <strong>No key handy?</strong>
                          <Button size={32} onClick={() => void startSample()} busy={sampleBusy} busyLabel="Starting…" disabled={busy}>Try a sample agent</Button>
                          <p className={v.text}>{SAMPLE_OFFER}</p>
                          {sampleRefusal && <p className={v.text} role="alert">{sampleRefusal.message}</p>}
                        </>}
                    </div>
                  )}
                </div>
              </section>
            </div>
            <aside className={v.rcol} aria-label="About your Sandbox">
              {/* Open only for a Sandbox never connected (closed on a phone, where it stacks under the step); closed while changing a key. */}
              <WhatWeCheckCard open={wide && !connected} />
            </aside>
          </div>
        )}

        {connected && !replacing && practice && !sample && (
          <div className={v.cols}>
            <div className={v.mainCol}>
              <SandboxPractice key={`practice-${practice.profile}`} fleet={fleet} agent={(checks ?? preview?.checks?.state)?.window?.agentId ?? null} provider={connected.key!.provider}
                sandboxKey={connected.key!.prefix.replace(/\.+$/, '')} initialProfile={practice.profile} preview={preview?.practice && { now: preview.now, ...preview.practice }}
                onBack={backToReport} onFinished={practiceDone} />
            </div>
            <aside className={v.rcol} aria-label="About your Sandbox">
              <PracticeCoversCard />
              {yourSandbox}
            </aside>
          </div>
        )}

        {/* The report stays mounted under the practice card (no reload or lost place on Back to results). */}
        {connected && !replacing && (
          <div hidden={!!practice && !sample}>
          <SandboxChecks
            key={`checks-${connected.sandboxFleetId}-${resets}`}
            fleet={fleet}
            sandboxFleetId={connected.sandboxFleetId}
            preview={preview ? preview.checks ?? { state: checkStateOf({ window: null, checks: [] }), now } : undefined}
            onStale={reload}
            onState={setChecks}
            setupAlways={!sample && !!issued && rotatedHere}
            provider={connected.key!.provider}
            // WhiteRoom runs the sample: nothing to set up, and its report leads to your own key.
            sample={sample ? { onOwnKey: () => setReplacing(true), onAgain: sampleAgain, busy: sampleBusy, refusal: sampleRefusal?.message } : undefined}
            setup={sample ? undefined : issued
              ? <RunSetup issued={issued} onCopied={preview ? undefined : copiedEvent} />
              : <ReturnSetup prefix={connected.key!.prefix} busy={busy} onNewUrl={() => setConfirm('rotate')} />}
            aside={aside}
            onPractice={onPractice}
            practiceRun={practiceRun}
            practiceOpen={!!practice}
            rules={rules.state?.rules ?? []}
            plan={plan}
            below={<>
              {/* In the open: it says the agent ran with nothing checked or blocked. */}
              {outside && <Banner variant="warn">{outside}</Banner>}
              <SandboxRules
                key={connected.sandboxFleetId}
                fleet={fleet}
                sandboxFleetId={connected.sandboxFleetId}
                preview={preview ? preview.rules ?? { state: null, productionRules: 0, now } : undefined}
                onStale={reload}
                open={rulesOpen}
                onClose={() => setRulesOpen(false)}
                onState={onRules}
              />
            </>}
          />
          </div>
        )}
        {/* Not inside an active test: a practice run open, or a check window still running. */}
        {secondary && status !== null && !practice && !(checks?.window && !checks.window.endedAt) && secondary}
      </div>
    </div>

    <ConfirmDialog
      open={confirm === 'rotate'}
      tone="neutral"
      title="Get a new Sandbox URL?"
      body="Your current Sandbox URL and key stop working at once. We’ll show the new ones, ready to copy."
      confirmLabel="Get a new URL"
      busy={busy}
      onConfirm={() => void act('rotate')}
      onCancel={() => setConfirm(null)}
    />
    <ConfirmDialog
      open={confirm === 'reset'}
      title="Reset your Sandbox?"
      body="This clears its calls and check results. Your rules and key stay, so your agent keeps working."
      confirmLabel="Reset Sandbox"
      busy={busy}
      onConfirm={() => void act('reset')}
      onCancel={() => setConfirm(null)}
    />
  </>;
}

/**
 * Two columns fit: the page's own width, measured, at the same 860 px the
 * layout's container query stacks at (v2.module.css .cols). What we check
 * starts open beside the step; stacked under it, it starts closed.
 */
export const TWO_COLUMNS_PX = 860;
function useWide(ref: React.RefObject<HTMLElement | null>): boolean {
  // Closed until measured: the same first render on the server and the client (no hydration mismatch), and a phone never shows it open then closed.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => setWide(el.getBoundingClientRect().width > TWO_COLUMNS_PX);
    on();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

/** The steps bar: Connect, Run your agent, Results. Done steps are ticked; the current one is marked for screen readers. */
export function SandboxSteps({ current }: { current: SandboxStep }) {
  const at = SANDBOX_STEPS.findIndex((x) => x.id === current);
  return (
    <ol className={v.steps3} aria-label="Sandbox steps">
      {SANDBOX_STEPS.map((x, i) => (
        <li key={x.id} className={i < at ? v.stepDone : i === at ? v.stepNow : undefined} aria-current={i === at ? 'step' : undefined}>
          <span className={v.stepNum} aria-hidden="true">{i < at ? <Icon name="check" size={12} /> : i + 1}</span>
          <span>{x.title}</span>
          {i < at && <span className={s.srOnly}> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

/** Run your agent, right after connect or rotate (first-run UX spec §7.2): the line to copy first, on screen until the page is left. */
export function RunSetup({ issued, onCopied }: { issued: IssuedSandboxKey; onCopied?: () => void }) {
  const setting = sandboxSetting(issued.provider, issued.proxyUrl);
  const line = `${setting.name}=${setting.value}`;
  const { copied, copy } = useCopy(line);
  // Copied once on this visit: the next step stays on screen after the button resets.
  const [done, setDone] = useState(false);
  useEffect(() => { if (copied && !done) { setDone(true); onCopied?.(); } }, [copied, done, onCopied]);
  return <>
    <p className={v.text}>Add this to your agent’s .env, then run it as you normally do. The checks start on its first call.</p>
    <div className={v.codeRow}>
      <code className={v.codeLine}>{line}</code>
      <Button size={32} variant="primary" onClick={() => void copy()} aria-label="Copy the setting">{copied ? 'Copied' : 'Copy'}</Button>
    </div>
    <p className={v.copiedLine} aria-live="polite">{done ? <><Icon name="check" size={13} /> Copied. Now run your agent.</> : null}</p>
    <RunOneCommand provider={issued.provider} />
  </>;
}

/** The other way to run it: one command that asks for the Sandbox URL, so nothing is edited first. */
function RunOneCommand({ provider }: { provider: string }) {
  const command = runCommand(provider);
  const { copied, copy } = useCopy(command);
  return <>
    <p className={v.text}>Or run it with one command. Replace &lt;your agent command&gt;, then paste the Sandbox URL when it asks.</p>
    <div className={v.codeRow}>
      <code className={v.codeLine}>{command}</code>
      <Button size={32} variant="secondary" onClick={() => void copy()} aria-label="Copy the command">{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  </>;
}

/** Run your agent on a later visit: the URL can't be shown again (only its hash is kept), so say which one and offer a new one. */
export function ReturnSetup({ prefix, busy, onNewUrl }: { prefix: string; busy: boolean; onNewUrl: () => void }) {
  return <>
    <p className={v.text}>
      Your agent uses the Sandbox URL that starts with <span className={v.mono}>{prefix}</span>. Run it as you normally do and checks start by themselves.
    </p>
    <button type="button" className={v.linkButton} onClick={onNewUrl} disabled={busy}>Lost the URL? Get a new one</button>
  </>;
}

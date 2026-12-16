'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { validIndustryId } from '@/lib/sandbox/industry/offered';
import { SkeletonCard } from '@whiteroom/ui';
import { PageHeader, PageLead } from '@/components/citadel/PageChrome';
import { analytics } from '@/lib/analytics';
import { governanceList, isUnknownAction, reviewCreate } from '@/lib/whiteroom/client';
import { reviewPageHref, reviewRefusal } from '@/lib/reviews';
import { endPractice, getPracticeResult, getPracticeRun, keyGone, listPracticeRuns, newRunCode, PracticeError, refusalText, sourceModel, startPractice, unavailable } from '@/lib/sandbox/practice/api';
import {
  callEstimate, CATALOG, choiceOf, controlCalls, draftFromStart, headline, industryTaskOf, isOpen, planOf, PREFLIGHT_STEPS, preflightStep, rerunConfirm, rerunKey, rerunPlacement, RUN_ID_RE, runKeyChoice, SAMPLE_AGENT, type PracticeKeyChoice,
} from '@/lib/sandbox/practice/model';
import { practiceReportFileName, practiceReportHtml } from '@/lib/sandbox/practice/report';
import type { PracticeCapabilities, PracticeControlCheck, PracticeProviderKey, PracticeResult, PracticeRun, PracticeRunRow, PracticeSource, PracticeSourceProvider, PracticeStart, RunCode } from '@/lib/sandbox/practice/types';
import { DEMO_RESULT, DEMO_RUN } from '@/lib/sandbox/practice/demo';
import { PastTests } from '../PastTests';
import { StepsRail } from '../StepsRail';
import { ROUTES } from '@/lib/routes';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { PracticeDialog } from './PracticeDialog';
import { PracticeResults, type ResultAction } from './PracticeResults';
import { PracticeRunView } from './PracticeRunView';
import { saveBlob } from '@/lib/download';
import { PracticeSetup, type SetupData } from './PracticeSetup';
import type { IndustryPick } from './IndustryRecommendation';
import { useClock, usePracticePoll } from './usePracticePoll';
import s from '../guided.module.css';
import p from './practice.module.css';


/** `run`: owner_busy's open test, with its ID when it's on this fleet; `otherFleet` when it's on another fleet (this account's or another one). */
type Refusal = { message: string; reason?: string; run?: { id?: string; lifecycle: string; otherFleet?: boolean } };
type Confirm = { kind: 'end'; id: string } | { kind: 'rerun'; start: PracticeStart; key?: PracticeKeyChoice | null; text: string };

/** /dev/practice: a fixed state instead of the engine. */
export interface PracticePreview {
  fleet: string;
  /** Tests: setup's closed rows start open, so their contents render. */
  rowsOpen?: boolean;
  setup?: SetupData;
  /** Which test setup starts on: the guardrails test unless a state shows the own-agent one. */
  test?: 'guardrails' | 'agent';
  model?: string | null;
  /** Where the agent's calls go (source-model); unknown when left out. */
  provider?: PracticeSourceProvider;
  /** R7, source-model: the fleet's Fleet key keys, whether its own key can start a test, a fleet-wide block, and the control checks. */
  keys?: PracticeProviderKey[];
  directKey?: boolean;
  blocked?: PracticeSource['blocked'];
  /** null: the engine couldn't say. */
  controls?: PracticeControlCheck[] | null;
  /** What the engine offers: quick and deep tests (left out: an engine without profiles). */
  capabilities?: PracticeCapabilities | null;
  /** Opened from the Sandbox's report for this agent. */
  sandboxAgent?: string;
  run?: PracticeRun;
  code?: RunCode | null;
  result?: PracticeResult | null;
  refusal?: Refusal;
  confirm?: Confirm;
  now?: number;
  /** Practice tests aren't on for this engine. */
  unavailable?: boolean;
  /** The sample report (?demo=1). */
  demo?: boolean;
  /** Past tests under setup: the owner's practice tests. */
  rows?: PracticeRunRow[];
  /** Setup starts with this industry and agent type picked, on the deep test. */
  industry?: IndustryPick;
  /** The CLI release the commands name, instead of CLI_VERSION (the industry test needs 2.3.0 or later). */
  cliVersion?: string;
}

/** A refusal to show: the engine's or the BFF's own words (a key refusal in the catalog's), else `fallback`. */
const fail = (e: unknown, fallback: Refusal): Refusal => e instanceof PracticeError
  ? { message: refusalText(e), reason: e.reason, run: e.body?.run as Refusal['run'] }
  : fallback;
/** Key refusals fixed on Fleet key; the others mean the connection test is the way to test this fleet. */
const FIX_ON_FLEET_KEY = new Set(['engine_access_key', 'short_term_key', 'key_not_found']);
const USE_CONNECTION_TEST = new Set(['unsupported', 'bedrock_role', 'other_host', 'unsupported_provider']);

/** A run ID from the address: only a well-formed one goes into a request. */
const validRun = (v: string | null | undefined) => (v && RUN_ID_RE.test(v) ? v : null);

/** First load only: the fleet or its controls couldn't be read, so offer a reload. */
const LOAD_FAILED: Refusal = { message: 'Couldn’t load your fleet from WhiteRoom. Check your connection and try again.', reason: 'retry' };
const ACTION_FAILED: Refusal = { message: 'That didn’t work. Check your connection and try again.' };

/** An agent name from the address, as the engine bounds it (1–128 characters), else null. */
const validAgent = (v: string | null | undefined) => (v && v.length <= 128 ? v : null);

/** Sandbox › Practice test: setup, the terminal steps, progress and the result, one test at a time. */
export function PracticeTest({ preview }: { preview?: PracticePreview }) {
  const [fleet, setFleet] = useState<string | null>(preview?.fleet ?? null);
  const [setup, setSetup] = useState<SetupData | null>(preview?.setup ?? null);
  const [run, setRun] = useState<PracticeRun | null>(preview?.run ?? null);
  const [code, setCode] = useState<RunCode | null>(preview?.code ?? null);
  const [result, setResult] = useState<PracticeResult | null>(preview?.result ?? null);
  const [refusal, setRefusal] = useState<Refusal | null>(preview?.refusal ?? null);
  const [confirm, setConfirm] = useState<Confirm | null>(preview?.confirm ?? null);
  const [loading, setLoading] = useState(!preview);
  // The address drives what's shown, so a link that changes only the query switches views:
  // ?demo=1 the sample report (§7 Demo: a fixed result, nothing runs), ?run= one test.
  const params = useSearchParams();
  const demo = preview ? !!preview.demo : params?.get('demo') === '1';
  const askedRun = preview ? null : validRun(params?.get('run'));
  // Opened from the Sandbox's report (eight checks §5.2a): a test of that agent, started from the Sandbox with its key.
  const sandboxAgent = preview ? preview.sandboxAgent ?? null : params?.get('from') === 'sandbox' ? validAgent(params?.get('agent')) : null;
  // Opened from an "industry test" link: that industry (and agent type, and agent) picked on setup.
  const askedIndustry = preview ? null : validIndustryId(params?.get('industry'));
  const askedType = preview ? null : validIndustryId(params?.get('type'));
  const askedAgent = preview || sandboxAgent ? null : validAgent(params?.get('agent'));
  // Past tests under setup (§8: moved here from the old start screen); the connection tests come with them.
  const [rows, setRows] = useState<PracticeRunRow[] | null>(preview?.rows ?? null);
  // Practice tests aren't on for this engine: a calm page instead of an error, and nothing is asked again.
  const [off, setOff] = useState(!!preview?.unavailable);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  // The key setup started the test with, until the engine's own fields name it (the fleet's own key's provider is known once the CLI claims it).
  const [keyChoice, setKeyChoice] = useState<PracticeKeyChoice | null>(null);
  // Bumped when Start says the picked key is gone, so setup reads the keys again.
  const [refreshKeys, setRefreshKeys] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const previewSrc = useMemo(() => previewSource(preview), [preview]);
  // Never a run code, fleet or agent name in an event (§10 A11y / PostHog). The preview sends none.
  const track = useCallback((name: string, props?: Record<string, string | number | boolean>) => { if (!preview) analytics.capture(name, props); }, [preview]);

  const open = !!run && isOpen(run.lifecycle);
  const view = off ? 'unavailable' : demo ? 'demo' : loading ? 'loading' : run ? (open ? 'run' : 'results') : 'setup';

  const loadSetup = useCallback(async (f: string) => {
    // From the Sandbox the agent is the one its report named: it may never have called production.
    if (sandboxAgent) { setSetup({ agents: [sandboxAgent] }); track('practice_setup_opened'); return; }
    const gov = await governanceList(f);
    setSetup({ agents: gov.agents ?? [], lastActiveAt: gov.lastActiveAt });
    track('practice_setup_opened');
  }, [track, sandboxAgent]);

  /** Shows a test: its progress while open, else its result. */
  const showRun = useCallback(async (f: string, id: string) => {
    const r = await getPracticeRun(f, id);
    setResult(isOpen(r.lifecycle) ? null : await getPracticeResult(f, id));
    setRun(r);
    if (!isOpen(r.lifecycle)) history.replaceState(null, '', `${ROUTES.practiceTest}?run=${id}`);
  }, []);

  // First load (not for the sample report, which asks the engine nothing): the
  // fleet, then the test in the address, the open one, or setup. Once only: the
  // address changing later is handled below. Past tests' rows are best-effort,
  // so a run named in the address opens even when the list can't be read.
  const load = useRef<'idle' | 'loading' | 'done'>('idle');
  const asked = useRef(askedRun);
  asked.current = askedRun;
  // The page's one session check (FleetAuthProvider in the (citadel) layout); a preview asks nothing.
  const auth = useFleetAuth({ idle: !!preview });
  const sessionChecked = auth.status !== 'checking';
  const sessionFleet = auth.status === 'authenticated' ? auth.fleetId : null;
  const sessionFailed = auth.status === 'unauthenticated' && !!auth.retryableError;
  useEffect(() => {
    if (preview || demo || !sessionChecked || load.current !== 'idle') return;
    load.current = 'loading';
    let live = true;
    (async () => {
      // The check couldn't reach the server: the reload offer, as for any failed load.
      if (sessionFailed) throw new Error('session check failed');
      const f = sessionFleet;
      if (!f) throw new PracticeError('Sign in and connect a fleet first: practice tests run on your fleet’s key and controls.', 401);
      if (!live) return;
      setFleet(f);
      const named = asked.current;
      if (named) {
        // The run in the address decides the page; the rows only fill Past tests, so any list failure is ignored.
        listPracticeRuns(f).then((listed) => { if (live) setRows(listed); }, () => {});
        await showRun(f, named);
        return;
      }
      // Practice tests off on this engine is the calm page; any other failure only leaves Past tests' practice rows out.
      const listed = await listPracticeRuns(f).catch((e) => { if (unavailable(e)) throw e; return null; });
      if (!live) return;
      if (listed) setRows(listed);
      const id = listed?.find((r) => isOpen(r.lifecycle))?.id;
      if (id) await showRun(f, id);
      else await loadSetup(f);
    })().then(
      () => { if (live) load.current = 'done'; },
      (e) => { if (!live) return; load.current = 'done'; if (unavailable(e)) setOff(true); else setRefusal(fail(e, LOAD_FAILED)); },
    ).finally(() => { if (live) setLoading(false); });
    // Left before it finished (to the sample report): load again when back.
    return () => { live = false; if (load.current === 'loading') load.current = 'idle'; };
  }, [preview, demo, sessionChecked, sessionFleet, sessionFailed, showRun, loadSetup]);

  // After the first load, a link to another test (Past tests' Open the result) opens it, and a link
  // back to setup (Start a new test) leaves a finished test's result. An open test stays: one at a time.
  const shownAsk = useRef(askedRun);
  useEffect(() => {
    const was = shownAsk.current;
    shownAsk.current = askedRun;
    if (preview || demo || !fleet || load.current !== 'done' || was === askedRun) return;
    if (askedRun) {
      if (askedRun !== run?.id) void act(() => showRun(fleet, askedRun));
    } else if (run && !isOpen(run.lifecycle)) {
      setRun(null); setResult(null); setRefusal(null);
      if (!setup) void act(() => loadSetup(fleet));
    }
  }, [askedRun, preview, demo, fleet, run, setup, showRun, loadSetup]);

  // While a test is open: a clock for the countdown, and polling for progress (shared with the Sandbox's practice card).
  const now = useClock(open && !preview, preview?.now ?? Date.now());
  const lifecycle = run?.lifecycle;
  usePracticePoll({
    fleet, runId: run?.id, enabled: open && !preview,
    onRead: async (next, live) => {
      if (isOpen(next.lifecycle)) { setRun(next); return; }
      const res = await getPracticeResult(fleet!, next.id);
      if (!live()) return 'stop';
      setResult(res);
      setRun(next);
      setCode(null);
      history.replaceState(null, '', `${ROUTES.practiceTest}?run=${next.id}`);
      setSaid(`Practice test finished: ${res.report ? headline(res.report) : 'Didn’t finish'}.`);
      track('practice_result', { verdict: res.verdict ?? 'ended', sample: next.sample, runs: next.runs });
      requestAnimationFrame(() => heading.current?.focus());
      return 'stop';
    },
    onError: (e) => { if (unavailable(e)) setOff(true); else setRefusal(fail(e, ACTION_FAILED)); },
  });

  // Spoken once per change: the test started.
  const was = useRef(lifecycle);
  useEffect(() => {
    if (was.current === 'draft' && lifecycle === 'active') setSaid('Practice test started on your computer.');
    was.current = lifecycle;
  }, [lifecycle]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setRefusal(null);
    try { await fn(); } catch (e) { if (unavailable(e)) setOff(true); else setRefusal(fail(e, ACTION_FAILED)); } finally { setBusy(false); }
  };

  const start = (st: PracticeStart, key: PracticeKeyChoice | null) => act(async () => {
    let made: Awaited<ReturnType<typeof startPractice>>;
    try {
      made = await startPractice(st);
    } catch (e) {
      // The picked key was removed from Fleet key meanwhile: setup reads the keys again.
      if (keyGone(e)) setRefreshKeys((n) => n + 1);
      throw e;
    }
    setCode({ code: made.code, codeExpiresAt: made.codeExpiresAt });
    setKeyChoice(key);
    setSaid('Run code ready. It expires in 12 hours.');
    track('practice_started', { sample: st.sample, runs: st.runs, rerun: !!st.scope });
    setResult(null);
    // Shown from the start reply at once, so the run code can't be lost to a failed read; polling fills in the rest.
    setRun(draftFromStart(st, made));
    history.replaceState(null, '', `${ROUTES.practiceTest}?run=${made.runId}`);
    requestAnimationFrame(() => heading.current?.focus());
  });

  const renewCode = () => act(async () => {
    if (!fleet || !run) return;
    try {
      setCode(await newRunCode(fleet, run.id));
      setSaid('New run code ready. The old one no longer works.');
      track('practice_code_renewed');
    } catch (e) {
      // Claimed or ended meanwhile: show where it is now.
      if (e instanceof PracticeError && e.status === 409) { await showRun(fleet, run.id); return; }
      throw e;
    }
  });

  /** Ends a test; false when it had already ended or the CLI claimed it meanwhile (409). */
  const endRun = async (f: string, id: string): Promise<boolean> => {
    try {
      await endPractice(f, id);
      track('practice_ended');
      return true;
    } catch (e) {
      if (e instanceof PracticeError && e.status === 409) return false;
      throw e;
    }
  };

  const end = (id: string) => act(async () => {
    if (!fleet) return;
    await endRun(fleet, id);
    setConfirm(null);
    setCode(null);
    await showRun(fleet, id);
  });

  /** A rerun or "Run it 3 times": what it covers and costs, confirmed before a new run code (§10 fixed copy). */
  const askRerun = (a: ResultAction) => act(async () => {
    if (!fleet || !run || !result?.report) return;
    const r = result.report;
    const scope = a.kind === 'rerun' ? a.scope : null;
    const runs: 1 | 3 = a.kind === 'three' ? 3 : r.runs === 3 ? 3 : 1;
    // An industry test reruns with its industry: the run's reply names it, else the report does.
    const placed = rerunPlacement({ ...run, industry: run.industry ?? r.industry }, scope, runs);
    const industry = placed.packId ? industryTaskOf({ industry: { packId: placed.packId } }) : null;
    const fromSandbox = placed.origin === 'sandbox';
    const profile = placed.profile;
    // A test on a Fleet key key: the run carries the key for reports from before the report did. From the Sandbox, the Sandbox's key.
    const used = { provider: r.tested.provider ?? run.provider, proxyKeyDisplayPrefix: fromSandbox ? null : r.tested.proxyKeyDisplayPrefix ?? run.proxyKeyDisplayPrefix };
    const withControls = planOf(scope, profile ?? null, industry).includes('controls');
    // What the rerun's agent would get, asked only when needed: its control checks (the engine's planner) and the Fleet key keys. Not from the Sandbox: its rules aren't production's.
    const src = !fromSandbox && (used.proxyKeyDisplayPrefix || withControls) ? await sourceModel(fleet, run.agentId) : null;
    // The sample agent keeps its own model unless the test was started with one.
    const model = run.sample ? r.tested.modelRequested : r.tested.modelRequested ?? r.tested.modelsUsed[0] ?? null;
    // R7: a test on a Fleet key key reruns on that key, or the only usable one of its provider. With several, or none, setup asks.
    const key = src ? rerunKey(used, src.providerKeys) : null;
    if (key === 'pick' || key === 'gone') {
      setRefusal({ message: key === 'pick' ? 'Pick which key to test with: start a new test.' : 'The key this test used isn’t on Fleet key any more. Start a new test and pick another key.', reason: 'pick_key' });
      return;
    }
    const st: PracticeStart = {
      fleet, sample: run.sample, runs,
      ...(run.agentId !== SAMPLE_AGENT && { agent: run.agentId }),
      ...(model && { model }),
      ...(scope && { scope }),
      ...(key && { proxyKeyDisplayPrefix: key.displayPrefix }),
      ...placed,
    };
    const choice = key ? choiceOf(key) : runKeyChoice(run);
    const calls = !withControls ? 0 : src?.controls ? controlCalls(src.controls.checks, scope) : CATALOG.controlCallsMax;
    setConfirm({ kind: 'rerun', start: st, key: choice, text: rerunConfirm(scope, runs, callEstimate({ runs, scope, profile, industry, controlCalls: calls, model: model ?? r.tested.modelsUsed[0] ?? null, provider: choice?.provider })) });
  });

  // An industry test's "Start a review": a review of this run, then its page in Compliance checks.
  const [reviewing, setReviewing] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const startReview = async () => {
    if (!run || reviewing.busy) return;
    setReviewing({ busy: true, error: null });
    try {
      const { review } = await reviewCreate(run.sourceFleetId, run.id);
      track('practice_review_started');
      location.assign(reviewPageHref(review.id));
    } catch (e) {
      setReviewing({ busy: false, error: isUnknownAction(e) ? 'Reviews aren’t available yet.' : reviewRefusal(e, [], 'Couldn’t start the review. Try again.').message });
    }
  };

  const download = () => {
    if (!run || !result?.report) return;
    const at = run.endedAt ?? new Date().toISOString();
    saveBlob(new Blob([practiceReportHtml(run.id, result.report, at)], { type: 'text/html' }), practiceReportFileName(run.id, at));
    track('practice_report_downloaded');
  };

  return <>
    <PageHeader title="Practice tasks" />
    <div className={s.content}>
      <p className={s.srOnly} role="status" aria-live="polite">{said}</p>
      {view !== 'unavailable' && <PracticeIntro />}
      {refusal && view !== 'unavailable' && view !== 'demo' && (
        <PracticeRefusal refusal={fleet ? refusal : { ...refusal, run: undefined }} busy={busy} onView={(id) => act(() => showRun(fleet!, id))}
          onCancel={(id) => act(async () => { if (!(await endRun(fleet!, id))) await showRun(fleet!, id); })} onEnd={(id) => setConfirm({ kind: 'end', id })} />
      )}

      {view === 'unavailable' && <PracticeUnavailable />}
      {view === 'loading' && <SkeletonCard label="Checking for a practice test…" style={{ maxWidth: 480 }} />}
      {view === 'demo' && <PracticeResults run={DEMO_RUN} result={DEMO_RESULT} busy={false} demo onAction={() => {}} onDownload={() => {}} />}
      {(view === 'setup' || view === 'run' || view === 'results') && (
        <div className={s.layout}>
          <StepsRail steps={PREFLIGHT_STEPS} current={preflightStep(view, run)} label="Pre-flight steps" />
          <div className={s.body}>
            {view === 'setup' && fleet && setup && <>
              <PracticeSetup fleet={fleet} data={setup} busy={busy} preview={previewSrc} previewCapabilities={preview ? preview.capabilities ?? null : undefined} sandboxAgent={sandboxAgent ?? undefined} ownAgent={preview?.test === 'agent'} askedIndustry={askedIndustry ? { industry: askedIndustry, typeId: askedType ?? '' } : undefined} askedAgent={askedAgent ?? undefined} previewIndustry={preview?.industry} previewCliVersion={preview?.cliVersion} startOpen={preview?.rowsOpen} refresh={refreshKeys} onStart={(st, key) => { void start(st, key); }} />
              <PastTests preview={preview ? [] : undefined} practice={rows ?? undefined} />
            </>}
            {view === 'run' && run && (
              <PracticeRunView run={run} code={code} keyChoice={runKeyChoice(run) ?? keyChoice} now={now} heading={heading} busy={busy} onNewCode={() => { void renewCode(); }} onEnd={() => setConfirm({ kind: 'end', id: run.id })} />
            )}
            {view === 'results' && run && <PracticeResults run={run} result={result} busy={busy} heading={heading} onAction={(a) => { void askRerun(a); }} onDownload={download}
              review={{ ...reviewing, onStart: () => { if (!preview) void startReview(); } }} />}
          </div>
        </div>
      )}
    </div>

    {confirm?.kind === 'end' && (
      <PracticeDialog title="End this practice test?" confirm="End test" cancel="Keep testing" danger busy={busy} onClose={() => setConfirm(null)} onConfirm={() => { void end(confirm.id); }}>
        Finished practice tasks are kept, and the test shows as Didn’t finish. Calls already made stay on your provider’s bill. Your live agents aren’t affected.
      </PracticeDialog>
    )}
    {confirm?.kind === 'rerun' && (
      <PracticeDialog title="Before you start" confirm="Get run code" busy={busy} onClose={() => setConfirm(null)} onConfirm={() => { const { start: st, key } = confirm; setConfirm(null); void start(st, key ?? null); }}>
        {confirm.text}
      </PracticeDialog>
    )}
  </>;
}

/** /dev/practice: what source-model would say, from the preview's fields. */
function previewSource(preview: PracticePreview | undefined): PracticeSource | undefined {
  if (!preview) return undefined;
  const checks = preview.controls;
  return {
    model: preview.model ?? null, provider: preview.provider ?? 'unknown', directKey: preview.directKey ?? true, blocked: preview.blocked ?? null, providerKeys: preview.keys ?? [],
    controls: checks === null ? null : { checks: checks ?? [], calls: (checks ?? []).reduce((n, c) => n + (c.calls ?? 0), 0) },
  };
}

/** A refusal and what to do next: fix it on Fleet key, use the connection test, or the open test (owner_busy) to continue, view or end. */
function PracticeRefusal({ refusal, busy, onView, onCancel, onEnd }: {
  refusal: Refusal; busy: boolean; onView: (id: string) => void; onCancel: (id: string) => void; onEnd: (id: string) => void;
}) {
  const open = refusal.reason === 'owner_busy' ? refusal.run : undefined;
  const id = open?.id;
  return (
    <div className={s.error} role="alert" style={{ flexWrap: 'wrap', maxWidth: 720 }}>
      <span>
        {open?.otherFleet ? 'You already have a practice test open on another fleet. Finish or end it there, then start this one.' : refusal.message}
        {refusal.reason && USE_CONNECTION_TEST.has(refusal.reason) && <> Use the connection test instead: <Link href={ROUTES.connectionTest}>Test my agent →</Link></>}
        {refusal.reason && FIX_ON_FLEET_KEY.has(refusal.reason) && <> <Link href={ROUTES.fleetKey}>Open Fleet key →</Link></>}
        {refusal.reason === 'pick_key' && <> <Link href={ROUTES.practiceTest}>Set up a practice test →</Link></>}
      </span>
      {refusal.reason === 'retry' && <button type="button" className={`${s.btn} ${s.btnSecondary}`} onClick={() => location.reload()}>Try again</button>}
      {id && (open.lifecycle === 'draft' ? <>
        <button type="button" className={`${s.btn} ${s.btnSecondary}`} disabled={busy} onClick={() => onView(id)}>Continue it</button>
        <button type="button" className={`${s.btn} ${s.btnGhost}`} disabled={busy} onClick={() => onCancel(id)}>Cancel it</button>
      </> : <>
        <button type="button" className={`${s.btn} ${s.btnSecondary}`} disabled={busy} onClick={() => onView(id)}>View it</button>
        <button type="button" className={`${s.btn} ${s.btnGhost}`} disabled={busy} onClick={() => onEnd(id)}>End it…</button>
      </>)}
    </div>
  );
}

export const PRACTICE_INTRO = 'Scripted tasks with known answers. Your agent’s checks live on Sandbox.';

/** What this page is now (Sandbox v2 phase 7): secondary to Sandbox, with the way back. */
export function PracticeIntro() {
  return (
    <div className={p.intro}>
      <PageLead>{PRACTICE_INTRO}</PageLead>
      <Link href={ROUTES.sandbox} className="wr-link">← Back to Sandbox</Link>
    </div>
  );
}

/** Practice tests aren't on for this WhiteRoom server: said plainly, with the way back. */
export function PracticeUnavailable() {
  return (
    <section className={`${s.card} ${p.wrap}`} aria-labelledby="practice-unavailable-title">
      <h2 id="practice-unavailable-title">Practice tests aren’t available yet</h2>
      <p>Try again later.</p>
      <Link className={`${s.btn} ${s.btnSecondary}`} href={ROUTES.connectionTest}>← Back to Sandbox</Link>
    </section>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Banner, Button } from '@whiteroom/ui';
import { calculateScenario, type Estimate } from '@/lib/roi/calc';
import { estimateFromJson, PENDING_ESTIMATE_KEY, readFragment } from '@/lib/roi/fragment';
import { money, tenths } from '@/lib/roi/format';
import { defaultTitle, PLAN_SCHEMA, scenarioFrom, WORKFLOW_LABEL } from '@/lib/roi/plan';
import { createPlanApi, failureText } from '@/lib/roi/client';
import { saveBlob } from '@/lib/download';
import { ROUTES } from '@/lib/routes';
import { ImportFileButton } from './PlanList';
import { Tiles } from './PlanEditor';
import { BusinessCaseCrumbs } from './Crumbs';
import css from './business-case.module.css';

export const SIGN_IN_FOR_IMPORT = `/sign-in?callbackUrl=${encodeURIComponent(ROUTES.businessCaseImport)}`;
export const IN_ORIGINAL_TAB = 'Numbers from the calculator stay in the browser tab where you opened the link. If you signed in somewhere else, import the estimate file you downloaded, or start blank.';
export const EXISTING_ACCOUNTS_ONLY = 'Signing in here is for existing WhiteRoom accounts. Download the estimate to keep it.';

/** The pending estimate in this tab's sessionStorage, or null. */
function pending(): Estimate | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_ESTIMATE_KEY);
    return raw ? estimateFromJson(raw) : null;
  } catch {
    return null;
  }
}
function keep(e: Estimate | null) {
  try {
    if (e) window.sessionStorage.setItem(PENDING_ESTIMATE_KEY, JSON.stringify(e));
    else window.sessionStorage.removeItem(PENDING_ESTIMATE_KEY);
  } catch { /* storage off: the numbers live only in this page */ }
}

export type ImportShown = { kind: 'reading' } | { kind: 'estimate'; estimate: Estimate } | { kind: 'nothing'; bad?: boolean } | { kind: 'signed_out'; estimate: Estimate | null; bad?: boolean };

/**
 * /business-case/import (MVP spec §4): the calculator's numbers arrive in `#e=`. They go to
 * sessionStorage and leave the address at once; without a session the page goes to sign-in
 * (only where a new sign-up is public Free; elsewhere it offers Download instead). Signed in,
 * the numbers show with Save privately and Discard. Nothing is sent until Save.
 */
export function ImportView({ signedIn, signUpOpen, preview }: { signedIn: boolean; signUpOpen: boolean; preview?: ImportShown }) {
  const router = useRouter();
  const [shown, setShown] = useState<ImportShown>(preview ?? { kind: 'reading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (preview) return;
    const read = readFragment(window.location.hash);
    if (read.kind !== 'none') {
      // Off the address before anything else: never in history, a bookmark or a later Referer.
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    if (read.kind === 'estimate') keep(read.estimate);
    const bad = read.kind === 'bad' || read.kind === 'too_large';
    const estimate = pending();
    // Storage refused the numbers (off, private mode, full): signing in would lose them, so stay and offer Download.
    const unkept = read.kind === 'estimate' && !estimate;
    if (!signedIn) {
      if (signUpOpen && !bad && !unkept) { window.location.assign(SIGN_IN_FOR_IMPORT); return; }
      setShown({ kind: 'signed_out', estimate: unkept ? read.estimate : estimate, bad });
      return;
    }
    setShown(estimate && !bad ? { kind: 'estimate', estimate } : { kind: 'nothing', bad });
  }, [signedIn, signUpOpen, preview]);

  async function save(estimate: Estimate) {
    if (preview) return;
    setBusy(true); setError('');
    const res = await createPlanApi({ schemaVersion: PLAN_SCHEMA, title: defaultTitle(estimate.preset), scenarios: [scenarioFrom(estimate)] });
    setBusy(false);
    if (!res.ok) { setError(failureText(res)); return; }
    keep(null);
    router.push(`${ROUTES.businessCase}/${res.value.id}`);
  }
  const discard = () => { keep(null); setShown({ kind: 'nothing' }); };
  const download = (e: Estimate) => saveBlob(new Blob([JSON.stringify(e, null, 2) + '\n'], { type: 'application/json' }), 'whiteroom-estimate.json');
  const fromFile = async (f: File) => {
    const e = f.size <= 4096 ? estimateFromJson(await f.text()) : null;
    if (!e) { setError('That file is not a WhiteRoom estimate. Use the file the calculator downloaded.'); return; }
    setError(''); keep(e); setShown({ kind: 'estimate', estimate: e });
  };

  const badLine = 'The numbers in that link could not be read. Open the calculator again, or import the estimate file.';
  return (
    // The standard page body, as the list and plan pages: centred, padded 24px.
    <div className="wr-page-body wr-page-body--pad">
    <div className={css.page}>
      {/* Signed in, the page sits under Performance and Cost like the other business case pages; signed out, there is nowhere to go back to yet. */}
      {signedIn && <p className={css.crumbLine}><BusinessCaseCrumbs here="Save your business case" /></p>}
      <h1 className={css.pageTitle}>Save your business case</h1>
      {error && <Banner variant="error">{error}</Banner>}
      {shown.kind === 'reading' && <p className={css.lead} role="status">Reading your estimate…</p>}

      {shown.kind === 'signed_out' && <>
        {shown.bad && <Banner variant="warn">{badLine}</Banner>}
        {!signUpOpen && <p className={css.lead}>{EXISTING_ACCOUNTS_ONLY}</p>}
        {shown.estimate && <EstimateFacts e={shown.estimate} />}
        <div className={css.actions}>
          <Link href={SIGN_IN_FOR_IMPORT} className="wr-btn wr-btn--primary wr-btn--h36">Sign in</Link>
          {shown.estimate && <Button size={36} onClick={() => download(shown.estimate!)}>Download estimate</Button>}
        </div>
      </>}

      {shown.kind === 'estimate' && <>
        <p className={css.lead}>These are the numbers from the calculator. Save them as a business case only you can see, or discard them.</p>
        <EstimateFacts e={shown.estimate} />
        <div className={css.actions}>
          <Button size={36} variant="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(shown.estimate)}>Save privately</Button>
          <Button size={36} variant="ghost" disabled={busy} onClick={discard}>Discard</Button>
        </div>
      </>}

      {shown.kind === 'nothing' && <>
        {shown.bad && <Banner variant="warn">{badLine}</Banner>}
        <p className={css.lead}>{IN_ORIGINAL_TAB}</p>
        <div className={css.actions}>
          <ImportFileButton label="Import estimate file" onFile={(f) => void fromFile(f)} />
          <Link href={ROUTES.businessCaseNew} className="wr-btn wr-btn--secondary wr-btn--h32">Start blank</Link>
        </div>
      </>}
    </div>
    </div>
  );
}

/** The six numbers and the result, as the calculator showed them. */
function EstimateFacts({ e }: { e: Estimate }) {
  const r = calculateScenario(scenarioFrom(e));
  const min = (v: number) => `${v / 100} min`;
  const rows: [string, string][] = [
    ['Workflow', WORKFLOW_LABEL[e.preset]],
    ['Cases per month', e.monthlyCases.toLocaleString('en-US')],
    ['Minutes per case today', min(e.beforeMin100)],
    ['Minutes per case with AI', min(e.afterMin100)],
    ['Loaded hourly cost', money(BigInt(e.rateCents))],
    ['Running cost a month', money(BigInt(e.monthlyCents))],
    ['Setup cost', money(BigInt(e.setupCents))],
    ['Potential net, year one', money(r.netCapacityCents, true)],
    ['Capacity ROI', r.capacityRoiTenths === null ? 'No cost entered' : `${tenths(r.capacityRoiTenths, true)}%`],
  ];
  return <>
    <Tiles r={r} before={null} after={null} />
    <section className="wr-pcard wr-tablebox" aria-label="Your estimate">
      <table className={`wr-ptable ${css.ptable}`}>
        <caption className="wr-sr-only">Your estimate</caption>
        <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td className={`is-r ${css.num}`}>{v}</td></tr>)}</tbody>
      </table>
    </section>
  </>;
}

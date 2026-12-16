'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Hint, SegmentedControl, StatCard, CardRow, SectionCard } from '@whiteroom/ui';
import { PageHeader } from '@/components/citadel/PageChrome';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { FieldSelect } from '@/app/(citadel)/controls/_components/pickers';
import { calculateScenario, PRESETS, type NumericKey, type Preset, type ScenarioResult } from '@/lib/roi/calc';
import { blankDraft, draftFrom, draftTitle, EXPLAIN, FIELD_SPECS, readDraft, readScenario, type Draft, type DraftScenario, type ScenarioRead, type TextKey } from '@/lib/roi/draft';
import { bpsPct, hours, money, moneyCents, tenths } from '@/lib/roi/format';
import { NOTES_MAX, SCENARIO_KEYS, SCENARIO_LABEL, TITLE_MAX, WORKFLOW_LABEL, type PlanDoc, type ScenarioKey } from '@/lib/roi/plan';
import { createPlanApi, failureText, planFile, planFileName, readPlanApi, savePlanApi, type PlanWire } from '@/lib/roi/client';
import { saveBlob } from '@/lib/download';
import { ROUTES } from '@/lib/routes';
import type { ActualsView } from '@/lib/roi/actuals';
import { Actuals } from './Actuals';
import { CashChart } from './CashChart';
import { BusinessCaseCrumbs } from './Crumbs';
import css from './business-case.module.css';

export const PRINT_LINE = 'Estimate based on supplied assumptions.';
export const LEAVE_WARNING = 'You have unsaved changes to this business case. Leave without saving?';
const NUMERIC_KEYS = Object.keys(FIELD_SPECS) as NumericKey[];
/** The five numbers a result needs; everything else is optional. */
const REQUIRED_KEYS = NUMERIC_KEYS.filter((k) => !FIELD_SPECS[k].optional);

/** The draft of a saved plan, or of a new one (blank, or from an import). */
function draftOf(plan: Pick<PlanWire, 'title' | 'scenarios'>): Draft {
  return { title: plan.title, scenarios: plan.scenarios.map(draftFrom) };
}

/** Pays back, as the tile and the table say it. */
export function paybackText(r: ScenarioResult): string {
  const p = r.payback;
  if (p.kind === 'unknown') return 'Unknown';
  if (p.kind === 'no_setup') return 'No setup to recover';
  if (p.kind === 'not_recovered') return 'Not in 12 months';
  return `Month ${p.month}`;
}

const cashText = (r: ScenarioResult) => (r.cashNetCents === null ? 'Unknown' : money(r.cashNetCents, true));
const cashRoiText = (r: ScenarioResult) => (r.cashNetCents === null ? 'Unknown' : r.cashRoiTenths === null ? 'No cost entered' : `${tenths(r.cashRoiTenths, true)}%`);
const tone = (v: bigint | null) => (v === null ? undefined : v < BigInt(0) ? css.neg : undefined);
const hoursLabel = (r: ScenarioResult) => (r.staffTimeUp ? 'Additional staff hours' : 'Staff hours released');

export interface PlanEditorProps {
  /** The saved plan, or null for a new one. */
  plan: PlanWire | null;
  /** /dev preview: nothing is sent, Save only says so. */
  preview?: boolean;
  /** Monthly actuals for a saved plan, read on the server; absent while WR_ROI_ACTUALS is off. */
  actuals?: ActualsView | null;
}

export function PlanEditor({ plan, preview = false, actuals = null }: PlanEditorProps) {
  const router = useRouter();
  const [saved, setSaved] = useState<PlanWire | null>(plan);
  const [draft, setDraft] = useState<Draft>(() => (plan ? draftOf(plan) : { title: '', scenarios: [blankDraft()] }));
  // A blank new plan has nothing to lose: leaving it untouched asks nothing.
  const [baseline, setBaseline] = useState<string>(() => JSON.stringify(draft));
  const [active, setActive] = useState<ScenarioKey>('expected');
  const [open, setOpen] = useState({ assumptions: !plan, scenarios: false, cash: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; stale?: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [removeKey, setRemoveKey] = useState<ScenarioKey | null>(null);

  const dirty = JSON.stringify(draft) !== baseline;
  const doc: PlanDoc | null = useMemo(() => readDraft(draft), [draft]);
  const reads = useMemo(() => draft.scenarios.map(readScenario), [draft]);
  const results = useMemo(() => {
    const out: Partial<Record<ScenarioKey, ScenarioResult>> = {};
    reads.forEach((r) => { if (r.ok) out[r.scenario.key] = calculateScenario(r.scenario); });
    return out;
  }, [reads]);
  const expected = results.expected;
  const expectedInput = reads[0]?.ok ? reads[0].scenario : null;

  // Leaving with unsaved changes: the browser's own prompt on reload or close, and a
  // confirmation before any in-app link (the sidebar included).
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      if (!window.confirm(LEAVE_WARNING)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', beforeUnload); document.removeEventListener('click', onClick, true); };
  }, []);

  // Paper is white: print in the light theme whatever the screen uses, then put it back.
  useEffect(() => {
    let was: string | null = null;
    const shell = () => document.querySelector('.wr-shell');
    const before = () => { const s = shell(); if (!s) return; was = s.getAttribute('data-theme'); s.setAttribute('data-theme', 'light'); };
    const after = () => { const s = shell(); if (!s) return; if (was === null) s.removeAttribute('data-theme'); else s.setAttribute('data-theme', was); };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);

  const activeIndex = Math.max(0, draft.scenarios.findIndex((s) => s.key === active));
  const current = draft.scenarios[activeIndex];
  const currentRead = reads[activeIndex];
  const errors = currentRead && !currentRead.ok ? currentRead.errors : {};

  const setScenario = (fn: (s: DraftScenario) => DraftScenario) =>
    setDraft((d) => ({ ...d, scenarios: d.scenarios.map((s, i) => (i === activeIndex ? fn(s) : s)) }));
  const setText = (k: TextKey, v: string) => setScenario((s) => ({ ...s, text: { ...s.text, [k]: v } }));
  const touch = (k: string) => setTouched((t) => new Set(t).add(`${current.key}.${k}`));
  const shownError = (k: TextKey | 'notes') => (touched.has(`${current.key}.${k}`) ? errors[k] : undefined);

  const addScenario = (key: ScenarioKey) => {
    setDraft((d) => {
      const copy: DraftScenario = { ...d.scenarios[0], key, text: { ...d.scenarios[0].text } };
      const next = [...d.scenarios, copy].sort((a, b) => SCENARIO_KEYS.indexOf(a.key) - SCENARIO_KEYS.indexOf(b.key));
      return { ...d, scenarios: next };
    });
    setActive(key);
    setOpen((o) => ({ ...o, assumptions: true }));
  };
  const removeScenario = (key: ScenarioKey) => {
    setDraft((d) => ({ ...d, scenarios: d.scenarios.filter((s) => s.key !== key) }));
    if (active === key) setActive('expected');
    setRemoveKey(null);
  };

  async function save(asCopy = false) {
    setNotice('');
    if (!doc) {
      setTouched(new Set(draft.scenarios.flatMap((s) => [...NUMERIC_KEYS, 'reduction', 'accBefore', 'accAfter', 'notes'].map((k) => `${s.key}.${k}`))));
      setError({ text: 'Some inputs need fixing before you can save. They are marked in Assumptions.' });
      setOpen((o) => ({ ...o, assumptions: true }));
      return;
    }
    if (preview) { setNotice('Preview: nothing is saved.'); return; }
    setSaving(true);
    setError(null);
    const copyDoc = asCopy ? { ...doc, title: `Copy of ${doc.title}`.slice(0, TITLE_MAX) } : doc;
    const res = saved && !asCopy ? await savePlanApi(saved.id, saved.revision, doc) : await createPlanApi(copyDoc);
    setSaving(false);
    if (!res.ok) {
      setError(res.code === 'stale_revision'
        ? { text: 'This business case was saved somewhere else since you opened it. Reload to see that version, or save yours as a copy.', stale: true }
        : { text: failureText(res) });
      return;
    }
    const next = res.value;
    const nextDraft = draftOf(next);
    setSaved(next);
    setDraft(nextDraft);
    setBaseline(JSON.stringify(nextDraft));
    dirtyRef.current = false;
    setNotice(asCopy ? 'Saved as a copy. You are now editing the copy.' : 'Saved.');
    if (!saved || asCopy || saved.id !== next.id) router.replace(`${ROUTES.businessCase}/${next.id}`);
  }

  async function reload() {
    if (!saved) return;
    const res = await readPlanApi(saved.id);
    if (!res.ok) { setError({ text: failureText(res) }); return; }
    const d = draftOf(res.value);
    setSaved(res.value); setDraft(d); setBaseline(JSON.stringify(d)); setError(null); setNotice('Reloaded the saved version.');
  }

  const download = () => { if (doc) saveBlob(planFile(doc), planFileName(doc.title)); };
  // A new plan with no name yet reads as new; it saves under the workflow's default name.
  const title = draft.title.trim() || (saved ? draftTitle(draft) : 'New business case');
  const savedOn = saved ? new Date(saved.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null;

  return (
    <div className={css.printRoot}>
      <PageHeader title={<BusinessCaseCrumbs here={title} />}>
        {dirty && <span className={css.dirty} role="status">Unsaved changes</span>}
        <Button size={32} variant="ghost" onClick={() => window.print()} disabled={!expected}>Print</Button>
        <Button size={32} variant="ghost" onClick={download} disabled={!doc}>Download</Button>
        <Button size={32} variant="primary" onClick={() => void save()} busy={saving} busyLabel="Saving…" disabled={!dirty && !!saved}>Save</Button>
      </PageHeader>
      <div className={`${css.scroll} wr-page-body wr-page-body--pad`}>
        <div className={css.page}>
          <p className={css.meta}>Private to you{savedOn ? ` · saved ${savedOn}` : ' · not saved yet'}{saved ? ` · revision ${saved.revision}` : ''}</p>
          <h1 className={`${css.printOnly} ${css.pageTitle}`}>{draftTitle(draft)}</h1>
          <p className={`${css.printOnly} ${css.meta}`}>Calculation roi-v1 · USD · {PRINT_LINE}</p>
          {error && <Banner variant="error" actions={error.stale ? <><Button size={28} onClick={() => void reload()}>Reload</Button><Button size={28} onClick={() => void save(true)}>Save as copy</Button></> : undefined}>{error.text}</Banner>}
          {notice && <Banner variant="info" icon="check">{notice}</Banner>}

          {expected && expectedInput ? <Tiles r={expected} before={expectedInput.acceptanceBeforeBps} after={expectedInput.acceptanceAfterBps} /> : <EmptyTiles missing={!reads[0]?.ok && REQUIRED_KEYS.some((k) => k in (reads[0] as { errors: object }).errors)} />}

          <SectionCard id="bc-plan" title="Plan" className={css.plan}>
            <CardRow heading id="bc-assumptions-button" bodyId="bc-assumptions-panel" keepMounted label="Assumptions" open={open.assumptions} onToggle={() => setOpen((o) => ({ ...o, assumptions: !o.assumptions }))}
              tone={reads.some((r) => !r.ok) ? 'warn' : undefined} note={expectedInput ? assumptionLine(expectedInput.estimate) : 'Not complete yet'}>
              <div className={css.rowBody}>
                <div className={css.form}>
                  <div className={`${css.field} ${css.wide}`}>
                    <span className={css.labelRow}><label htmlFor="bc-title">Name</label><Hint text={EXPLAIN.name} size={12} /></span>
                    <input id="bc-title" className={`wr-input ${css.input}`} value={draft.title} maxLength={TITLE_MAX} placeholder={draftTitle({ ...draft, title: '' })}
                      onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
                  </div>
                </div>
                {draft.scenarios.length > 1 && (
                  <div className={`${css.picker} ${css.noPrint}`}>
                    <span className={css.fieldLabel}>Editing</span>
                    <SegmentedControl label="Scenario to edit" value={active} onChange={(v) => setActive(v as ScenarioKey)}
                      options={draft.scenarios.map((s) => ({ value: s.key, label: SCENARIO_LABEL[s.key] }))} />
                  </div>
                )}
                {draft.scenarios.map((s, i) => (
                  <ScenarioInputs key={s.key} hidden={i !== activeIndex} printTitle={draft.scenarios.length > 1 ? SCENARIO_LABEL[s.key] : undefined}
                    s={s} errors={i === activeIndex ? { shown: shownError } : { shown: () => undefined }}
                    onText={setText} onBlur={touch} onPreset={(p) => setScenario((x) => ({ ...x, preset: p }))} onNotes={(v) => setScenario((x) => ({ ...x, notes: v }))} />
                ))}
              </div>
            </CardRow>

            <CardRow heading id="bc-scenarios-button" bodyId="bc-scenarios-panel" keepMounted label="Scenarios" open={open.scenarios} onToggle={() => setOpen((o) => ({ ...o, scenarios: !o.scenarios }))}
              note={draft.scenarios.map((s) => `${SCENARIO_LABEL[s.key]} ${results[s.key] ? cashText(results[s.key]!) : '—'}`).join(' · ')}>
              <div className={css.rowBody}>
                <ScenarioTable draft={draft} results={results} reads={reads} />
                <div className={`${css.actions} ${css.noPrint}`}>
                  {(['conservative', 'upside'] as const).filter((k) => !draft.scenarios.some((s) => s.key === k)).map((k) => (
                    <Button key={k} size={32} onClick={() => addScenario(k)}>Add {SCENARIO_LABEL[k].toLowerCase()}</Button>
                  ))}
                  {draft.scenarios.filter((s) => s.key !== 'expected').map((s) => (
                    <Button key={s.key} size={32} variant="ghost" onClick={() => setRemoveKey(s.key)}>Remove {SCENARIO_LABEL[s.key].toLowerCase()}</Button>
                  ))}
                </div>
                <p className="wr-cap">Each scenario is a full copy of the inputs, with no hidden multipliers. Bold cells differ from Expected.</p>
              </div>
            </CardRow>

            <CardRow heading id="bc-cash-button" bodyId="bc-cash-panel" keepMounted label="Cash by month" open={open.cash} onToggle={() => setOpen((o) => ({ ...o, cash: !o.cash }))}
              note={expected ? cashSummary(expected) : 'Not complete yet'}>
              <div className={css.rowBody}>
                <CashByMonth draft={draft} results={results} />
              </div>
            </CardRow>
            <p className="wr-cap wr-pcard__foot">Freed-up hours aren&rsquo;t money until spending goes down. A blank box means you don&rsquo;t know yet; 0 means zero.</p>
          </SectionCard>
          {saved && actuals && <Actuals planId={saved.id} view={actuals} savedAt={saved.updatedAt} preview={preview} />}
        </div>
      </div>
      <div className={`${css.printOnly} ${css.footer}`}>{PRINT_LINE}</div>

      <ConfirmDialog open={removeKey !== null} tone="neutral" title={`Remove the ${removeKey ? SCENARIO_LABEL[removeKey].toLowerCase() : ''} scenario?`}
        body={`Its numbers go when you save. ${draft.scenarios.length > 2 ? 'Expected and the other scenario stay.' : 'Expected stays.'}`} confirmLabel="Remove"
        onConfirm={() => removeKey && removeScenario(removeKey)} onCancel={() => setRemoveKey(null)} />
    </div>
  );
}

function assumptionLine(e: { monthlyCases: number; beforeMin100: number; afterMin100: number; rateCents: number; monthlyCents: number; setupCents: number }): string {
  const min = (v: number) => String(v / 100);
  return `${e.monthlyCases.toLocaleString('en-US')} cases a month · ${min(e.beforeMin100)} → ${min(e.afterMin100)} min · ${money(BigInt(e.rateCents))}/h · ${money(BigInt(e.monthlyCents))}/mo · ${money(BigInt(e.setupCents))} setup`;
}

function cashSummary(r: ScenarioResult): string {
  if (!r.cumulativeCents) return 'Cash unknown until you enter the spending that falls';
  const p = r.payback;
  const tail = p.kind === 'months' ? `back above zero in month ${p.month}` : p.kind === 'no_setup' ? 'no setup to recover' : 'not back above zero in 12 months';
  return `Starts at ${money(r.cumulativeCents[0], true)} · ${tail}`;
}

export function Tiles({ r, before, after }: { r: ScenarioResult; before: number | null; after: number | null }) {
  const roi = r.cashNetCents === null ? 'Add the spending you’ll cut to see this' : r.cashRoiTenths === null ? 'No cost entered' : `${tenths(r.cashRoiTenths, true)}% cash ROI`;
  return <>
    {r.qualityFalls && before !== null && after !== null && (
      <Banner variant="warn">Accepted cases fall from {bpsPct(before)} to {bpsPct(after)} in this plan. Review quality before expanding.</Banner>
    )}
    <div className="wr-perf-stripbox">
    <div className="wr-perf-strip wr-perf-strip--4">
      <StatCard variant="card" label="Net cash, year one" hint={TILE_HINT.cash} value={r.cashNetCents === null ? 'Unknown' : <span className={tone(r.cashNetCents)}>{money(r.cashNetCents, true)}</span>} sub={roi} />
      <StatCard variant="card" label="Pays back" hint={TILE_HINT.payback} value={paybackText(r)} sub={`${money(r.investmentCents)} invested in year one`} />
      <StatCard variant="card" label={hoursLabel(r)} hint={TILE_HINT.hours} value={hours(r.releasedHoursTenths)}
        sub={r.staffTimeUp ? `a month · costs ${money(-r.monthlyLaborValueCents)}` : `a month · worth ${money(r.monthlyLaborValueCents)}`} />
      <StatCard variant="card" label="Cost per accepted case" hint={TILE_HINT.perCase} value={r.costPerAcceptedProgramCents === null ? '—' : moneyCents(r.costPerAcceptedProgramCents)}
        sub={r.costPerAcceptedBeforeCents === null ? (before === null ? 'Enter acceptance rates to see this' : 'No accepted cases before AI') : `from ${moneyCents(r.costPerAcceptedBeforeCents)} before AI`} />
    </div>
    </div>
  </>;
}

/** What each result tile means, behind its ⓘ. */
const TILE_HINT = {
  cash: 'What you save in year one, minus everything the agent costs in year one. Needs the spending you’ll cut.',
  payback: 'The month when total savings catch up with total costs.',
  hours: 'Hours people get back each month, and what that time is worth. It is freed-up time, not money, until spending goes down.',
  perCase: 'Staff time plus the agent’s cost, divided by the cases that pass review. Needs the acceptance rates.',
} as const;

/** The four tiles before the five required numbers are in: same size, so the form doesn't move. */
function EmptyTiles({ missing }: { missing: boolean }) {
  const tiles: [string, string][] = [['Net cash, year one', TILE_HINT.cash], ['Pays back', TILE_HINT.payback], ['Staff hours released', TILE_HINT.hours], ['Cost per accepted case', TILE_HINT.perCase]];
  return (
    <div className="wr-perf-stripbox">
      <div className="wr-perf-strip wr-perf-strip--4">
        {tiles.map(([label, hint]) => (
          <StatCard key={label} variant="card" label={label} hint={hint} value="—" sub={missing ? 'Fill in the five numbers in Assumptions' : 'Fix the marked inputs in Assumptions'} />
        ))}
      </div>
    </div>
  );
}

function ScenarioInputs({ s, hidden, printTitle, errors, onText, onBlur, onPreset, onNotes }: {
  s: DraftScenario;
  hidden: boolean;
  printTitle?: string;
  errors: { shown: (k: TextKey | 'notes') => string | undefined };
  onText: (k: TextKey, v: string) => void;
  onBlur: (k: string) => void;
  onPreset: (p: Preset) => void;
  onNotes: (v: string) => void;
}) {
  const id = (k: string) => `bc-${s.key}-${k}`;
  const input = (k: TextKey, label: string, explain: string) => {
    const err = errors.shown(k);
    return (
      <div className={css.field} key={k}>
        <span className={css.labelRow}><label htmlFor={id(k)}>{label}</label><Hint text={explain} size={12} /></span>
        <input id={id(k)} className={`wr-input ${css.input}`} inputMode="decimal" autoComplete="off" value={s.text[k]}
          aria-invalid={err ? true : undefined} aria-describedby={err ? `${id(k)}-err` : undefined}
          onChange={(e) => onText(k, e.target.value)} onBlur={() => onBlur(k)} />
        {err && <span id={`${id(k)}-err`} className={css.err}>{err}</span>}
      </div>
    );
  };
  const accErr = errors.shown('accBefore') ?? errors.shown('accAfter');
  const notesErr = errors.shown('notes');
  return (
    // Hidden scenarios stay in the page so print shows every scenario's inputs.
    <div className={hidden ? css.printOnly : undefined}>
      {printTitle && <h3 className={`${css.subTitle} ${css.printOnly}`}>{printTitle}</h3>}
      <h4 className={css.groupTitle}>Needed for the result</h4>
      <div className={css.form}>
        {REQUIRED_KEYS.map((k) => input(k, FIELD_SPECS[k].label + (FIELD_SPECS[k].money ? ' ($)' : ''), FIELD_SPECS[k].explain))}
      </div>
      <h4 className={css.groupTitle}>Optional <span className={css.optional}>each one makes the case stronger</span></h4>
      <div className={css.form}>
        {input('reduction', 'Spending you’ll cut a month ($)', EXPLAIN.reduction)}
        {input('setupCents', 'Setup cost ($)', FIELD_SPECS.setupCents.explain)}
        <div className={css.field}>
          <span className={css.labelRow}><label htmlFor={id('preset')}>Workflow</label><Hint text={EXPLAIN.workflow} size={12} /></span>
          <FieldSelect id={id('preset')} label="Workflow" value={s.preset} onChange={(v) => onPreset(v as Preset)}>
            {PRESETS.map((p) => <option key={p} value={p}>{WORKFLOW_LABEL[p]}</option>)}
          </FieldSelect>
        </div>
        <div className={css.field}>
          <span className={css.labelRow}><span className={css.fieldLabel} id={id('acc')}>Accepted cases, before / with AI (%)</span><Hint text={EXPLAIN.acceptance} size={12} /></span>
          <div className={css.pair} role="group" aria-labelledby={id('acc')}>
            <input id={id('accBefore')} aria-label="Accepted before AI, percent" className={`wr-input ${css.input}`} inputMode="decimal" autoComplete="off" value={s.text.accBefore}
              aria-invalid={errors.shown('accBefore') ? true : undefined} onChange={(e) => onText('accBefore', e.target.value)} onBlur={() => onBlur('accBefore')} />
            <input id={id('accAfter')} aria-label="Accepted with AI, percent" className={`wr-input ${css.input}`} inputMode="decimal" autoComplete="off" value={s.text.accAfter}
              aria-invalid={errors.shown('accAfter') ? true : undefined} onChange={(e) => onText('accAfter', e.target.value)} onBlur={() => onBlur('accAfter')} />
          </div>
          {accErr && <span className={css.err}>{accErr}</span>}
        </div>
        <div className={`${css.field} ${css.wide}`}>
          <label htmlFor={id('notes')}>Notes</label>
          <textarea id={id('notes')} className={`wr-input ${css.input}`} value={s.notes} maxLength={NOTES_MAX} onChange={(e) => onNotes(e.target.value)} onBlur={() => onBlur('notes')}
            aria-invalid={notesErr ? true : undefined} aria-describedby={notesErr ? `${id('notes')}-err` : undefined} />
          {notesErr ? <span id={`${id('notes')}-err`} className={css.err}>{notesErr}</span> : <span className={css.help}>Don&rsquo;t include personal or claim details.</span>}
        </div>
      </div>
    </div>
  );
}

function ScenarioTable({ draft, results, reads }: { draft: Draft; results: Partial<Record<ScenarioKey, ScenarioResult>>; reads: ScenarioRead[] }) {
  const keys = draft.scenarios.map((s) => s.key);
  const exp = results.expected;
  const reduction = (k: ScenarioKey) => {
    const read = reads[keys.indexOf(k)];
    const v = read?.ok ? read.scenario.monthlyLaborReductionCents : null;
    return v === null ? 'Unknown' : money(BigInt(v), true);
  };
  type Row = [string, (r: ScenarioResult, k: ScenarioKey) => string];
  const rows: Row[] = [
    ['Spending you’ll cut a month', (_r, k) => reduction(k)],
    ['Staff hours a month', (r) => `${hours(r.releasedHoursTenths)} ${r.staffTimeUp ? 'added' : 'released'}`],
    ['Total cost, year one', (r) => money(r.investmentCents)],
    ['Net cash, year one', cashText],
    ['Return on cost', cashRoiText],
    ['Return if all freed time were savings', (r) => (r.capacityRoiTenths === null ? 'No cost entered' : `${tenths(r.capacityRoiTenths, true)}%`)],
    ['Cost per accepted case', (r) => (r.costPerAcceptedProgramCents === null ? '—' : moneyCents(r.costPerAcceptedProgramCents))],
    ['Pays back', paybackText],
  ];
  return (
    <div className="wr-tablebox">
      <table className={`wr-ptable ${css.ptable}`}>
        <caption className="wr-sr-only">Year one, by scenario</caption>
        <thead><tr><th scope="col">Year one</th>{keys.map((k) => <th key={k} scope="col" className="is-r">{SCENARIO_LABEL[k]}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {keys.map((k) => {
                const r = results[k];
                const text = r ? f(r, k) : 'Not complete';
                const changed = k !== 'expected' && !!exp && !!r && f(exp, 'expected') !== text;
                return <td key={k} className={`is-r ${css.num}${changed ? ` ${css.changed}` : ''}`}>{text}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CashByMonth({ draft, results }: { draft: Draft; results: Partial<Record<ScenarioKey, ScenarioResult>> }) {
  const exp = results.expected;
  if (!exp) return <p className="wr-cap">Enter the numbers in Assumptions to see cash by month.</p>;
  const shown = draft.scenarios.map((s) => s.key).filter((k) => results[k]?.cumulativeCents);
  if (!exp.cumulativeCents) return <p className="wr-cap">Cash is unknown until you enter the spending that falls a month. Staff hours released are capacity, not cash.</p>;
  return <>
    <CashChart balances={exp.cumulativeCents} summary={`Expected scenario, cumulative cash by month. ${cashSummary(exp)}.`} />
    <div className="wr-tablebox">
      <table className={`wr-ptable ${css.ptable}`}>
        <caption className="wr-sr-only">Cumulative cash by month</caption>
        <thead><tr><th scope="col">Month</th>{shown.map((k) => <th key={k} scope="col" className="is-r">{SCENARIO_LABEL[k]}</th>)}</tr></thead>
        <tbody>
          {exp.cumulativeCents.map((_, m) => (
            <tr key={m}>
              <th scope="row">{m === 0 ? 'Start (setup)' : `Month ${m}`}</th>
              {shown.map((k) => { const v = results[k]!.cumulativeCents![m]; return <td key={k} className={`is-r ${css.num}${tone(v) ? ` ${tone(v)}` : ''}`}>{money(v, true)}</td>; })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p className="wr-cap">Starts at minus the setup cost; each month adds the spending that falls, less the running cost.</p>
  </>;
}


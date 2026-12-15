'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Banner, Button, Tag } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { div, parseNumber, parseSignedMoney } from '@/lib/roi/calc';
import {
  ACCESS_LOST, ACTUALS_FOOTER, actualsReport, LINK_SENTENCE, monthFromWire, monthLabel, partialText,
  type ActualsView, type Measures, type MonthWire, type ReportRow,
} from '@/lib/roi/actuals';
import { actualsFailureText, fleetAgentsApi, linkFleetApi, monthCostApi, saveMonthApi, type MonthCostWire } from '@/lib/roi/client';
import { bpsPct, hours, money, moneyCents, wireText } from '@/lib/roi/format';
import css from './business-case.module.css';

// The business case's Actuals section (Agent ROI MVP spec Rev 2.0 §6): Track actuals (link a
// fleet and agents), the report by month and year to date, and Record a month. Collapsed rows,
// as the plan's. Every figure comes from the server's read or the person's own entries;
// anything missing reads as unknown or not entered, never $0.

const dash = '—';
const signedHours = (tenths: bigint) => `${tenths < BigInt(0) ? '−' : ''}${hours(tenths)}`;
const minutes = (h100: bigint | null) => (h100 === null ? dash : `${(Number(h100) / 100).toFixed(1)} min`);

export function Actuals({ planId, view, preview = false }: { planId: string; view: ActualsView; preview?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState({ track: false, report: true, record: false });
  const [relinking, setRelinking] = useState(false);
  const link = view.link;
  const months = useMemo(() => view.months.map(monthFromWire), [view.months]);
  const report = useMemo(() => (link ? actualsReport(link.forecast, months) : null), [link, months]);
  const lost = view.access === 'lost';
  const latest = view.recordable[0];
  const latestRecorded = latest ? months.some((m) => m.month === latest) : false;
  const done = () => { if (!preview) router.refresh(); };

  return (
    <div className={css.rows} id="actuals">
      <h2 className={css.sectionTitle}>Actuals</h2>
      {lost && <Banner variant="warn">{ACCESS_LOST}. Recorded months stay here; new months can&rsquo;t be recorded.</Banner>}
      {report?.lead && (
        report.lead.kind === 'quality' || report.lead.kind === 'partial'
          ? <Banner variant="warn">{report.lead.text}</Banner>
          : <p className={css.lead} role="status">{report.lead.text}</p>
      )}

      <Disclosure id="bc-track" title={link ? 'Tracking' : 'Track actuals'} open={open.track} onToggle={() => setOpen((o) => ({ ...o, track: !o.track }))}
        summary={link ? `${link.fleetLabel} · ${link.agentIds.length} ${link.agentIds.length === 1 ? 'agent' : 'agents'} · since ${shortDate(link.linkedAt)}` : 'Not tracking yet'}
        tone={lost ? 'warn' : undefined}>
        {link && !relinking ? (
          <>
            <p className={css.note} style={{ marginTop: 0 }}>Agents: {link.agentIds.join(', ')}</p>
            <p className={css.note}>{LINK_SENTENCE}</p>
            <div className={`${css.actions} ${css.noPrint}`} style={{ marginTop: 12 }}>
              <Button size={32} onClick={() => setRelinking(true)} disabled={view.fleets.length === 0}>Change fleet or agents</Button>
            </div>
          </>
        ) : (
          <LinkPicker planId={planId} view={view} relink={!!link} preview={preview} onCancel={link ? () => setRelinking(false) : undefined}
            onLinked={() => { setRelinking(false); done(); }} />
        )}
      </Disclosure>

      {link && report && (
        <Disclosure id="bc-report" title="By month" open={open.report} onToggle={() => setOpen((o) => ({ ...o, report: !o.report }))}
          summary={report.ytd ? report.ytd.label : 'Nothing recorded yet'} tone={report.lead?.kind === 'quality' ? 'warn' : undefined}>
          {report.ytd ? <ReportTables rows={report.rows} ytd={report.ytd} /> : <p className={css.note} style={{ marginTop: 0 }}>Record a month to compare it with the plan.</p>}
        </Disclosure>
      )}

      {link && (
        <Disclosure id="bc-record" title="Record a month" open={open.record} onToggle={() => setOpen((o) => ({ ...o, record: !o.record }))}
          summary={lost ? 'Not available' : latest ? `${monthLabel(latest, true)} ${latestRecorded ? 'recorded' : 'not recorded yet'}` : dash}>
          {lost ? <p className={css.note} style={{ marginTop: 0 }}>{ACCESS_LOST}.</p> : (
            <RecordForm planId={planId} view={view} preview={preview} onSaved={done} />
          )}
        </Disclosure>
      )}
      <p className={css.note}>{ACTUALS_FOOTER}</p>
    </div>
  );
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function LinkPicker({ planId, view, relink, preview, onCancel, onLinked }: {
  planId: string; view: ActualsView; relink: boolean; preview: boolean; onCancel?: () => void; onLinked: () => void;
}) {
  const [fleetId, setFleetId] = useState(view.link?.fleetId ?? '');
  const [agents, setAgents] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set(view.link?.agentIds ?? []));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!fleetId) { setAgents(null); return; }
    if (preview) { setAgents(['claims-intake', 'claims-review', 'doc-reader']); return; }
    let live = true;
    setAgents(null); setError('');
    void fleetAgentsApi(planId, fleetId).then((r) => {
      if (!live) return;
      if (r.ok) setAgents(r.value.agents);
      else setError(actualsFailureText(r));
    });
    return () => { live = false; };
  }, [planId, fleetId, preview]);

  if (view.fleets.length === 0) return <p className={css.note} style={{ marginTop: 0 }}>You don&rsquo;t own or manage a fleet yet. Once you do, you can track this business case against it.</p>;

  const toggle = (a: string) => setChosen((s) => { const next = new Set(s); if (next.has(a)) next.delete(a); else next.add(a); return next; });
  const picked = agents ? agents.filter((a) => chosen.has(a)) : [];

  async function submit() {
    setError('');
    if (preview) { onLinked(); return; }
    setBusy(true);
    const r = await linkFleetApi(planId, fleetId, picked);
    setBusy(false);
    if (r.ok) onLinked(); else setError(actualsFailureText(r));
  }

  return (
    <div className={css.noPrint}>
      <div className={css.form}>
        <div className={css.field}>
          <label htmlFor="bc-fleet">Fleet</label>
          <span className="wr-select" style={{ height: '2.5rem' }}>
            <select id="bc-fleet" value={fleetId} onChange={(e) => { setFleetId(e.target.value); setChosen(new Set()); }}>
              <option value="">Choose a fleet</option>
              {view.fleets.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </span>
        </div>
        {fleetId && (
          <fieldset className={`${css.field} ${css.wide}`} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={css.fieldLabel}>Agents</legend>
            {agents === null ? (!error && <span className={css.help}>Loading agents…</span>)
              : agents.length === 0 ? <span className={css.help}>This fleet has no agents yet.</span>
              : <div className={css.picker} style={{ marginBottom: 0 }}>
                  {agents.map((a) => (
                    <label key={a} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" checked={chosen.has(a)} onChange={() => toggle(a)} /> {a}
                    </label>
                  ))}
                </div>}
          </fieldset>
        )}
      </div>
      <p className={css.note}>{LINK_SENTENCE}</p>
      {relink && <p className={css.note}>Linking again sets a new forecast from the Expected scenario as last saved. Recorded months stay.</p>}
      {error && <p className={css.err} role="alert">{error}</p>}
      <div className={css.actions} style={{ marginTop: 12 }}>
        <Button size={32} variant="primary" onClick={() => void submit()} busy={busy} busyLabel="Saving…" disabled={!fleetId || picked.length === 0}>Track actuals</Button>
        {onCancel && <Button size={32} variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

type FieldKey = 'cases' | 'accepted' | 'hours' | 'other' | 'reduction';
const blank: Record<FieldKey, string> = { cases: '', accepted: '', hours: '', other: '', reduction: '' };

function entryText(m: MonthWire | undefined): Record<FieldKey, string> {
  if (!m) return blank;
  return {
    cases: wireText(m.cases, 0),
    accepted: m.accepted === null ? '' : wireText(m.accepted, 0),
    hours: wireText(Math.round(m.humanSeconds / 36), 2),
    other: wireText(m.otherCostCents, 2, true),
    reduction: m.spendReductionCents === null ? '' : wireText(m.spendReductionCents, 2, true),
  };
}

function RecordForm({ planId, view, preview, onSaved }: { planId: string; view: ActualsView; preview: boolean; onSaved: () => void }) {
  const [month, setMonth] = useState(view.recordable[0] ?? '');
  const recorded = view.months.find((m) => m.month === month);
  const [text, setText] = useState<Record<FieldKey, string>>(() => entryText(recorded));
  // Other running costs start as the plan's figure; once typed in, they're the person's.
  const [otherEdited, setOtherEdited] = useState(!!recorded);
  const [cost, setCost] = useState<MonthCostWire | null>(null);
  const [costError, setCostError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const m = view.months.find((x) => x.month === month);
    setText(entryText(m)); setOtherEdited(!!m); setNotice(''); setError('');
    if (!month) return;
    setCost(null); setCostError('');
    if (preview) {
      setCost({ month, agentCostMicros: '61200000', costPartial: null, defaultOtherCents: 443880 });
      return;
    }
    let live = true;
    void monthCostApi(planId, month).then((r) => {
      if (!live) return;
      if (r.ok) setCost(r.value); else setCostError(actualsFailureText(r));
    });
    return () => { live = false; };
  }, [planId, month, view.months, preview]);

  // The plan's figure fills Other running costs until the person types their own.
  const otherText = !otherEdited && cost ? wireText(cost.defaultOtherCents, 2, true) : text.other;
  const set = (k: FieldKey, v: string) => { setText((t) => ({ ...t, [k]: v })); if (k === 'other') setOtherEdited(true); };

  const read = () => {
    const cases = parseNumber(text.cases, 0);
    const accepted = text.accepted.trim() === '' ? null : parseNumber(text.accepted, 0);
    const h100 = parseNumber(text.hours, 2);
    const other = parseNumber(otherText, 2, true);
    const reduction = text.reduction.trim() === '' ? null : parseSignedMoney(text.reduction);
    const errors: Partial<Record<FieldKey, string>> = {};
    if (cases === null) errors.cases = 'Enter a whole number of cases.';
    if (text.accepted.trim() !== '' && (accepted === null || (cases !== null && accepted > cases))) errors.accepted = 'A whole number, no more than the cases handled.';
    if (h100 === null) errors.hours = 'Enter hours, like 410 or 410.5.';
    if (other === null) errors.other = 'Enter an amount, like 4,500.';
    if (text.reduction.trim() !== '' && reduction === null) errors.reduction = 'Enter an amount, or leave blank if unknown.';
    const first = Object.values(errors)[0];
    if (first) return { error: first, entry: null };
    return { error: null, entry: { cases: cases!, accepted, humanSeconds: h100! * 36, otherCostCents: other!, spendReductionCents: reduction } };
  };

  async function save() {
    setNotice(''); setError('');
    const r = read();
    if (!r.entry) { setError(r.error ?? ''); return; }
    if (preview) { setNotice('Preview: nothing is saved.'); return; }
    setBusy(true);
    const res = await saveMonthApi(planId, month, r.entry);
    setBusy(false);
    if (!res.ok) { setError(actualsFailureText(res)); return; }
    setNotice(`${monthLabel(month, true)} saved.`);
    onSaved();
  }

  const field = (k: FieldKey, label: string, source: string, help?: string, value = text[k]) => (
    <div className={css.field} key={k}>
      <label htmlFor={`bc-m-${k}`}>{label}</label>
      <input id={`bc-m-${k}`} className={css.input} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => set(k, e.target.value)}
        aria-describedby={`bc-m-${k}-src`} />
      <span id={`bc-m-${k}-src`} className={css.help}>{source}{help ? ` · ${help}` : ''}</span>
    </div>
  );

  return (
    <div className={css.noPrint}>
      <div className={css.picker}>
        <label className={css.fieldLabel} htmlFor="bc-month">Month</label>
        <span className="wr-select" style={{ height: '2.5rem' }}>
          <select id="bc-month" value={month} onChange={(e) => setMonth(e.target.value)}>
            {view.recordable.map((m) => <option key={m} value={m}>{monthLabel(m, true)}{view.months.some((x) => x.month === m) ? ' (recorded)' : ''}</option>)}
          </select>
        </span>
      </div>
      <div className={css.form}>
        <div className={css.field}>
          <span className={css.fieldLabel}>Agent model cost</span>
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
            {cost ? moneyCents(div(BigInt(cost.agentCostMicros), BigInt(10_000))) : costError ? 'Not available' : 'Reading…'}
            {cost?.costPartial && <> <Tag tone="warn">Partial</Tag></>}
          </span>
          <span className={css.help}>
            WhiteRoom measured · list prices, estimated
            {cost?.costPartial ? ` · ${partialText(cost.costPartial)}` : ''}
          </span>
          {costError && <span className={css.err}>{costError}</span>}
        </div>
        {field('cases', 'Cases handled by the agent workflow', 'You entered')}
        {field('accepted', 'Cases accepted', 'You entered', 'same definition as the plan, optional')}
        {field('hours', 'Human hours on those cases', 'You entered', 'incl. review and rework')}
        {field('other', 'Other running costs ($)', otherEdited ? 'You entered' : 'Plan assumption', 'the plan’s monthly cost less model cost', otherText)}
        {field('reduction', 'Actual spending reduction ($)', 'You entered', 'optional; blank means unknown')}
      </div>
      {error && <p className={css.err} role="alert">{error}</p>}
      {notice && <Banner variant="info" icon="check">{notice}</Banner>}
      <div className={css.actions} style={{ marginTop: 12 }}>
        <Button size={32} variant="primary" onClick={() => void save()} busy={busy} busyLabel="Saving…" disabled={!month || !cost}>Save month</Button>
      </div>
    </div>
  );
}

function measureCells(m: Measures, opts: { partial: boolean; acceptedEntered: boolean; reductionEntered: boolean }) {
  const p = opts.partial ? ' (partial)' : '';
  return [
    m.cases.toLocaleString('en-US'),
    minutes(m.minutesPerCase),
    signedHours(m.hoursReleased),
    m.costPerAcceptedCents === null ? (opts.acceptedEntered ? dash : 'Not entered') : moneyCents(m.costPerAcceptedCents) + p,
    m.acceptanceBps === null ? (opts.acceptedEntered ? dash : 'Not entered') : bpsPct(Number(m.acceptanceBps)),
    m.netCashCents === null ? 'Unknown' : money(m.netCashCents, true) + p,
  ];
}

const MEASURES = ['Cases', 'Human minutes per case', 'Hours released vs. before', 'Cost per accepted case', 'Acceptance', 'Net cash'];

function ReportTables({ rows, ytd }: { rows: ReportRow[]; ytd: NonNullable<ReturnType<typeof actualsReport>['ytd']> }) {
  const planCells = (m: Measures) => [
    m.cases.toLocaleString('en-US'), minutes(m.minutesPerCase), signedHours(m.hoursReleased),
    m.costPerAcceptedCents === null ? 'Not set' : moneyCents(m.costPerAcceptedCents),
    m.acceptanceBps === null ? 'Not set' : bpsPct(Number(m.acceptanceBps)),
    m.netCashCents === null ? 'Unknown' : money(m.netCashCents, true),
  ];
  const anyPartial = rows.some((r) => r.partial);
  // Year to date: the newest recorded month's calendar year (rows are newest first).
  const inYear = rows.filter((r) => r.month.slice(0, 4) === rows[0].month.slice(0, 4));
  const ytdActual = measureCells(ytd.actual, { partial: inYear.some((r) => r.partial), acceptedEntered: inYear.every((r) => r.acceptedEntered), reductionEntered: inYear.every((r) => r.reductionEntered) });
  const ytdPlan = planCells(ytd.forecast);
  return <>
    <h3 className={css.sectionTitle} style={{ marginTop: 0 }}>Year to date · {ytd.label}</h3>
    <div className={css.tableWrap}>
      <table className={css.table}>
        <caption className="wr-sr-only">Year to date, forecast and actual</caption>
        <thead><tr><th scope="col">Measure</th><th scope="col">Forecast</th><th scope="col">Actual</th></tr></thead>
        <tbody>
          {MEASURES.map((label, i) => <tr key={label}><th scope="row">{label}</th><td>{ytdPlan[i]}</td><td>{ytdActual[i]}</td></tr>)}
        </tbody>
      </table>
    </div>
    <h3 className={css.sectionTitle}>By month</h3>
    <div className={css.tableWrap}>
      <table className={css.table}>
        <caption className="wr-sr-only">Each recorded month against the plan</caption>
        <thead><tr><th scope="col">Month</th>{MEASURES.map((l) => <th key={l} scope="col">{l}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Plan, a month</th>{planCells(rows[0].forecast).map((c, i) => <td key={i}>{c}</td>)}</tr>
          {rows.map((r) => (
            <tr key={r.month}>
              <th scope="row">{monthLabel(r.month, true)}{r.partial && <> <Tag tone="warn">Partial</Tag></>}</th>
              {measureCells(r.actual, { partial: !!r.partial, acceptedEntered: r.acceptedEntered, reductionEntered: r.reductionEntered }).map((c, i) => <td key={i}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {anyPartial && <p className={css.note}>{rows.filter((r) => r.partial).map((r) => `${monthLabel(r.month, true)}: ${partialText(r.partial!)}`).join('. ')}.</p>}
    <p className={css.note}>Agent cost is what WhiteRoom measured at list prices. Cost per accepted case adds labor at the plan&rsquo;s rate, other running costs and a twelfth of setup. Months aren&rsquo;t annualized.</p>
  </>;
}

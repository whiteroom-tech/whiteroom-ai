'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useRowOpen } from '@/hooks/useRowOpen';
import { Banner, Button, Tag, CardRow, SectionCard } from '@whiteroom/ui';
import { FieldSelect, GroupPicker } from '@/app/(citadel)/controls/_components/pickers';
import { div, parseNumber, parseSignedMoney, REDUCTION_LIMIT } from '@/lib/roi/calc';
import {
  ACCESS_LOST, ACTUALS_FOOTER, actualsReport, CASES_MAX, HUMAN_SECONDS_MAX, LINK_SENTENCE, OTHER_COST_MAX, monthFromWire, monthLabel, partialText,
  type ActualsView, type Measures, type MonthWire, type ReportRow,
} from '@/lib/roi/actuals';
import { actualsFailureText, fleetAgentsApi, linkFleetApi, monthCostApi, saveMonthApi, type MonthCostWire } from '@/lib/roi/client';
import { bpsPct, hours, money, moneyCents, tenths, wireText } from '@/lib/roi/format';
import css from './business-case.module.css';

// The business case's Actuals section (Agent ROI MVP spec Rev 2.0 §6): Track actuals, the
// report by month and year to date, and Record a month. One card of closed rows, each with
// its value in one line. Figures come from the server or the person's own entries; anything
// missing reads as unknown or not entered, never $0.

const dash = '—';
// A minus only when the hours shown aren't zero: -0.4 h shows as "0 h", never "−0 h".
const signedHours = (tenths: bigint) => `${tenths <= BigInt(-5) ? '−' : ''}${hours(tenths)}`;
/** Hundredths of a minute to one decimal, half away from zero like every other figure here: 1215 -> "12.2 min". */
export const minutes = (h100: bigint | null) => (h100 === null ? dash : `${tenths(div(h100, BigInt(10)))} min`);

/** Record a month opens by itself (the collapsed view's attention trigger): in the first 10 days of a month, last month not recorded yet, on a linked plan with access. */
export function recordMonthDue(view: Pick<ActualsView, 'link' | 'access' | 'recordable'>, recorded: readonly string[], now: number = Date.now()): boolean {
  const last = view.recordable[0];
  return !!view.link && view.access === 'ok' && !!last && !recorded.includes(last) && new Date(now).getUTCDate() <= 10;
}

/** Track actuals opens by itself: the plan was saved in the last 7 days, isn't linked, and there is a fleet to link. */
export function trackActualsDue(view: Pick<ActualsView, 'link' | 'fleets'>, savedAt: string | undefined, now: number = Date.now()): boolean {
  const at = savedAt ? Date.parse(savedAt) : NaN;
  return !view.link && !!view.fleets?.length && Number.isFinite(at) && now - at <= 7 * 86_400_000;
}

export function Actuals({ planId, view, savedAt, preview = false }: {
  planId: string;
  view: ActualsView;
  /** When the plan was last saved: Track actuals opens by itself for a week after. */
  savedAt?: string;
  preview?: boolean;
}) {
  const router = useRouter();
  const [relinking, setRelinking] = useState(false);
  const link = view.link;
  const months = useMemo(() => view.months.map(monthFromWire), [view.months]);
  const report = useMemo(() => (link ? actualsReport(link.forecast, months) : null), [link, months]);
  const lost = view.access === 'lost';
  const latest = view.recordable[0];
  const latestRecorded = latest ? months.some((m) => m.month === latest) : false;
  const done = () => { if (!preview) router.refresh(); };
  // Record a month and Track actuals open when due (useRowOpen: nothing shuts a row by itself). Once, on arrival:
  // #actuals with months recorded opens By month (a month saved later, the hash still there, doesn't).
  // "Due" depends on the clock, so it is read only after mount: the server's markup and the first client render are
  // the same (all closed), and the rows open right after.
  const hasMonths = !!link && months.length > 0;
  const [now, setNow] = useState<number | null>(null);
  const [reportOpen, toggleReport, setReportOpen] = useRowOpen([]);
  useEffect(() => {
    setNow(Date.now());
    if (hasMonths && window.location.hash === '#actuals') setReportOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arrival only, on purpose (see above)
  }, []);
  const [recordOpen, toggleRecord] = useRowOpen([], now !== null && recordMonthDue(view, months.map((m) => m.month), now));
  const [trackOpen, toggleTrack, setTrackOpen] = useRowOpen([], now !== null && trackActualsDue(view, savedAt, now));

  const leadWarn = report?.lead && (report.lead.kind === 'quality' || report.lead.kind === 'partial');
  return (
    <SectionCard id="actuals" title="Actuals">
      {lost && <p className={`wr-cap wr-pgroup__note ${css.warnNote}`} role="status">{ACCESS_LOST}. Recorded months stay here; new months can&rsquo;t be recorded.</p>}
      {report?.lead && <p className={`wr-cap wr-pgroup__note${leadWarn ? ` ${css.warnNote}` : ''}`} role="status">{report.lead.text}</p>}

      <CardRow heading id="bc-track-button" bodyId="bc-track-panel" keepMounted label={link ? 'Tracking' : 'Track actuals'} open={trackOpen} onToggle={toggleTrack}
        tone={lost ? 'warn' : undefined} note={link ? `${link.fleetLabel} · ${link.agentIds.length} ${link.agentIds.length === 1 ? 'agent' : 'agents'} · since ${shortDate(link.linkedAt)}` : 'Not tracking yet'}>
        <div className={css.rowBody}>
          {link && !relinking ? (
            <>
              <p className="wr-cap">Agents: {link.agentIds.join(', ')}</p>
              <p className="wr-cap">{LINK_SENTENCE}</p>
              <div className={`${css.actions} ${css.noPrint}`}>
                <Button size={32} onClick={() => setRelinking(true)} disabled={view.fleets?.length === 0}>Change fleet or agents</Button>
              </div>
            </>
          ) : view.fleets === null ? (
            // Not mounted, so no agent list is requested for a picker that can't be shown.
            <FleetsUnavailable preview={preview} onCancel={link ? () => setRelinking(false) : undefined} />
          ) : (
            // Linked: the row closes, its one line now naming the fleet.
            <LinkPicker planId={planId} view={view} fleets={view.fleets} relink={!!link} preview={preview} onCancel={link ? () => setRelinking(false) : undefined}
              onLinked={() => {
                setRelinking(false); setTrackOpen(false);
                // The button that was pressed is now hidden: keep the keyboard on the row it closed.
                document.getElementById('bc-track-button')?.focus();
                done();
              }} />
          )}
        </div>
      </CardRow>

      {link && report && (
        <CardRow heading id="bc-report-button" bodyId="bc-report-panel" keepMounted label="By month" open={reportOpen} onToggle={toggleReport}
          tone={report.lead?.kind === 'quality' ? 'warn' : undefined} note={report.ytd ? report.ytd.label : 'Nothing recorded yet'}>
          <div className={css.rowBody}>
            {report.ytd ? <ReportTables rows={report.rows} ytd={report.ytd} /> : <p className="wr-cap">Record a month to compare it with the plan.</p>}
          </div>
        </CardRow>
      )}

      {link && (
        // Closed, the form isn't mounted, so it reads no month's cost until it is opened.
        <CardRow heading id="bc-record-button" bodyId="bc-record-panel" label="Record a month" open={recordOpen} onToggle={toggleRecord}
          note={lost ? 'Not available' : latest ? `${monthLabel(latest, true)} ${latestRecorded ? 'recorded' : 'not recorded yet'}` : dash}>
          {/* Access lost: the line above says so; nothing to record here. */}
          {!lost && <div className={css.rowBody}><RecordForm planId={planId} view={view} preview={preview} onSaved={done} /></div>}
        </CardRow>
      )}
      <p className="wr-cap wr-pcard__foot">{ACTUALS_FOOTER}</p>
    </SectionCard>
  );
}

// UTC, as the months are: the same date on the server and in the browser, whatever the zone.
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function LinkPicker({ planId, view, fleets, relink, preview, onCancel, onLinked }: {
  planId: string; view: ActualsView; fleets: NonNullable<ActualsView['fleets']>; relink: boolean; preview: boolean; onCancel?: () => void; onLinked: () => void;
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
      else setError(actualsFailureText(r, 'read'));
    });
    return () => { live = false; };
  }, [planId, fleetId, preview]);

  if (fleets.length === 0) return <p className="wr-cap">You don&rsquo;t own or manage a fleet yet.</p>;

  const picked = agents ? agents.filter((a) => chosen.has(a)) : [];

  async function submit() {
    setError('');
    if (preview) { onLinked(); return; }
    setBusy(true);
    const r = await linkFleetApi(planId, fleetId, picked);
    setBusy(false);
    if (r.ok) onLinked(); else setError(actualsFailureText(r, 'save'));
  }

  return (
    <div className={`${css.stack} ${css.noPrint}`}>
      <div className={css.form}>
        <div className={css.field}>
          <label htmlFor="bc-fleet">Fleet</label>
          <FieldSelect id="bc-fleet" label="Fleet" value={fleetId} onChange={(v) => { setFleetId(v); setChosen(new Set()); }}>
            <option value="">Choose a fleet</option>
            {fleets.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </FieldSelect>
        </div>
        {fleetId && (
          <fieldset className={`${css.field} ${css.wide} ${css.fieldset}`}>
            <legend className={css.fieldLabel}>Agents</legend>
            {agents === null ? (!error && <span className={css.help}>Loading agents…</span>)
              : agents.length === 0 ? <span className={css.help}>This fleet has no agents yet.</span>
              // The agent picker Controls uses: chosen agents as chips, a menu to add the fleet's others.
              : <GroupPicker values={picked} onChange={(next) => setChosen(new Set(next))} groups={[{ label: 'Agents', options: agents.map((a) => ({ id: a, label: a })) }]}
                  addLabel="+ Add agent" ariaLabel="Add an agent" />}
          </fieldset>
        )}
      </div>
      <p className="wr-cap">{LINK_SENTENCE}</p>
      {relink && <p className="wr-cap">Linking again sets a new forecast from the Expected scenario as last saved. Recorded months stay.</p>}
      {error && <p className={css.err} role="alert">{error}</p>}
      <div className={css.actions}>
        <Button size={32} variant="primary" onClick={() => void submit()} busy={busy} busyLabel="Saving…" disabled={!fleetId || picked.length === 0}>Track actuals</Button>
        {onCancel && <Button size={32} variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

/** The fleet list couldn't be read: say so, never "no fleets". Try again reads the page again. */
function FleetsUnavailable({ preview, onCancel }: { preview: boolean; onCancel?: () => void }) {
  const router = useRouter();
  return (
    <div className={`${css.stack} ${css.noPrint}`}>
      <p className={css.err} role="alert">Couldn&rsquo;t load your fleets. Try again.</p>
      <div className={css.actions}>
        <Button size={32} onClick={() => { if (!preview) router.refresh(); }}>Try again</Button>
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
  const [text, setText] = useState<Record<FieldKey, string>>(() => entryText(view.months.find((m) => m.month === month)));
  const [cost, setCost] = useState<MonthCostWire | null>(null);
  const [costError, setCostError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Another month picked: its saved entry (or blanks), no notice. Only here, so a refresh after
  // a save (new view.months) keeps what is on screen and the "saved" notice.
  const pick = (m: string) => {
    setMonth(m); setText(entryText(view.months.find((x) => x.month === m))); setNotice(''); setError('');
  };

  // The month's agent cost, read once per month picked.
  useEffect(() => {
    if (!month) return;
    setCost(null); setCostError('');
    if (preview) {
      setCost({ month, agentCostMicros: '61200000', costPartial: null });
      return;
    }
    let live = true;
    void monthCostApi(planId, month).then((r) => {
      if (!live) return;
      if (r.ok) setCost(r.value); else setCostError(actualsFailureText(r, 'read'));
    });
    return () => { live = false; };
  }, [planId, month, preview]);

  const set = (k: FieldKey, v: string) => setText((t) => ({ ...t, [k]: v }));
  const planMonthly = view.link ? money(BigInt(view.link.forecast.estimate.monthlyCents)) : null;

  const read = () => {
    const cases = parseNumber(text.cases, 0);
    const accepted = text.accepted.trim() === '' ? null : parseNumber(text.accepted, 0);
    const h100 = parseNumber(text.hours, 2);
    const other = text.other.trim() === '' ? 0 : parseNumber(text.other, 2, true);
    const reduction = text.reduction.trim() === '' ? null : parseSignedMoney(text.reduction);
    const errors: Partial<Record<FieldKey, string>> = {};
    // The server's limits (checkMonthEntry), checked here so a refusal is never a field name.
    if (cases === null || cases > CASES_MAX) errors.cases = 'Enter a whole number of cases, up to 10,000,000.';
    if (text.accepted.trim() !== '' && (accepted === null || (cases !== null && accepted > cases))) errors.accepted = 'A whole number, no more than the cases handled.';
    if (h100 === null || h100 * 36 > HUMAN_SECONDS_MAX) errors.hours = 'Enter hours, like 410 or 410.5, up to 240,000,000.';
    if (other === null || other > OTHER_COST_MAX) errors.other = 'Enter other running costs, like 4,500, up to $100,000,000, or leave blank if none.';
    if (text.reduction.trim() !== '' && (reduction === null || Math.abs(reduction) > REDUCTION_LIMIT)) errors.reduction = 'Enter an amount up to $100,000,000 either way, or leave blank if unknown.';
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
    if (!res.ok) { setError(actualsFailureText(res, 'save')); return; }
    setNotice(`${monthLabel(month, true)} saved.`);
    onSaved();
  }

  const field = (k: FieldKey, label: string, source: string, help?: string, value = text[k]) => (
    <div className={css.field} key={k}>
      <label htmlFor={`bc-m-${k}`}>{label}</label>
      <input id={`bc-m-${k}`} className={`wr-input ${css.input}`} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => set(k, e.target.value)}
        aria-describedby={`bc-m-${k}-src`} />
      <span id={`bc-m-${k}-src`} className={css.help}>{source}{help ? ` · ${help}` : ''}</span>
    </div>
  );

  return (
    <div className={`${css.stack} ${css.noPrint}`}>
      <div className={css.picker}>
        <label className={css.fieldLabel} htmlFor="bc-month">Month</label>
        <FieldSelect id="bc-month" label="Month" value={month} onChange={pick}>
          {view.recordable.map((m) => <option key={m} value={m}>{monthLabel(m, true)}{view.months.some((x) => x.month === m) ? ' (recorded)' : ''}</option>)}
        </FieldSelect>
      </div>
      <div className={css.form}>
        <div className={css.field}>
          <span className={css.fieldLabel}>Agent model cost</span>
          <span className={css.figure}>
            {cost ? moneyCents(div(BigInt(cost.agentCostMicros), BigInt(10_000))) : costError ? 'Not available' : 'Reading…'}
            {cost?.costPartial && <Tag tone="warn">Partial</Tag>}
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
        {field('other', 'Other running costs ($)', 'You entered', `optional; blank counts as $0${planMonthly ? ` · plan: ${planMonthly} a month, model cost included` : ''}`)}
        {field('reduction', 'Actual spending reduction ($)', 'You entered', 'optional; blank means unknown')}
      </div>
      {error && <p className={css.err} role="alert">{error}</p>}
      {notice && <Banner variant="info" icon="check">{notice}</Banner>}
      <div className={css.actions}>
        <Button size={32} variant="primary" onClick={() => void save()} busy={busy} busyLabel="Saving…" disabled={!month || !cost}>Save month</Button>
      </div>
    </div>
  );
}

function measureCells(m: Measures, opts: { partial: boolean; acceptedEntered: boolean }) {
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
  const ytdActual = measureCells(ytd.actual, { partial: ytd.partialMonths.length > 0, acceptedEntered: ytd.acceptedEntered });
  const ytdPlan = planCells(ytd.forecast);
  return <>
    <h4 className={css.subTitle}>Year to date · {ytd.label}</h4>
    <div className="wr-tablebox">
      <table className={`wr-ptable ${css.ptable}`}>
        <caption className="wr-sr-only">Year to date, forecast and actual</caption>
        <thead><tr><th scope="col">Measure</th><th scope="col" className="is-r">Forecast</th><th scope="col" className="is-r">Actual</th></tr></thead>
        <tbody>
          {MEASURES.map((label, i) => <tr key={label}><th scope="row">{label}</th><td className={`is-r ${css.num}`}>{ytdPlan[i]}</td><td className={`is-r ${css.num}`}>{ytdActual[i]}</td></tr>)}
        </tbody>
      </table>
    </div>
    <div className="wr-tablebox">
      <table className={`wr-ptable ${css.ptable}`}>
        <caption className="wr-sr-only">Each recorded month against the plan</caption>
        <thead><tr><th scope="col">Month</th>{MEASURES.map((l) => <th key={l} scope="col" className="is-r">{l}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Plan, a month</th>{planCells(rows[0].forecast).map((c, i) => <td key={i} className={`is-r ${css.num}`}>{c}</td>)}</tr>
          {rows.map((r) => (
            <tr key={r.month}>
              <th scope="row"><span className={css.rowTag}>{monthLabel(r.month, true)}{r.partial && <Tag tone="warn">Partial</Tag>}</span></th>
              {measureCells(r.actual, { partial: !!r.partial, acceptedEntered: r.acceptedEntered }).map((c, i) => <td key={i} className={`is-r ${css.num}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {anyPartial && <p className="wr-cap">{rows.filter((r) => r.partial).map((r) => `${monthLabel(r.month, true)}: ${partialText(r.partial!)}`).join('. ')}.</p>}
    <p className="wr-cap">Agent cost is what WhiteRoom measured at list prices. Cost per accepted case adds labor at the plan&rsquo;s rate, other running costs and a twelfth of setup. Months aren&rsquo;t annualized.</p>
  </>;
}

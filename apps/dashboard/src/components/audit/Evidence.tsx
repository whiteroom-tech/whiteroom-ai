'use client';

// Compliance checks › SOC 2 (SOC 2 evidence spec Rev 1.4.1). The fleet's
// owner sets a scope, describes a control for each request and downloads the
// signed packet with a readable report; a reviewer of the fleet reads the same
// rows and accepts or returns them. Every state, count and coverage result is
// the engine's (evidence_get), read again after each save. The framework's id
// and name come in, and its rows and numbers come from the engine's catalog;
// the scope's provider words are SOC 2's.

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Banner, Button, Disclosure, Panel, SegmentedControl, SegmentStrip, StatusPill, type ChartToken } from '@whiteroom/ui';
import { DialogFrame } from '@/components/citadel/DialogFrame';
import { PlanLine } from '@/components/audit/PlanLine';
import { saveBlob } from '@/lib/download';
import { counted } from '@/lib/format';
import { SIGNATURE_LINE, type SignatureCheck } from '@/lib/export-verify';
import { reviewSignerNames } from '@/lib/review-actions';
import { dayWords } from '@/lib/where';
import { PLAN_REQUIRED } from '@/lib/industry-plan-words';
import { ControlDeniedError, evidenceControlSave, evidenceExport, evidenceGet, evidenceReview, evidenceScopeSave, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { evidenceReportHtml } from '@/lib/evidence-report';
import {
  activityNote, bySection, COUNTED_STATES, countsLine, coverageLines, DOWNLOAD_FAILED, FACT_STATUS, incompleteWhy, KNOWN_AGENTS_LINE, limitsOf, MANAGEMENT_LINE, needsAttention, packetFileName, providerDecided, providerDecision,
  reasonText, requestIdWords, STATE_LABEL, STATE_TONE, utcTime, whyLine,
  type CountedState, type EvidenceControl, type EvidenceProvider, type EvidenceRequest, type EvidenceRequestDetail, type EvidenceScopeBody, type EvidenceView, type SignedPacket,
} from '@/lib/evidence';
import css from './evidence.module.css';

export type EvidenceLoad =
  | { kind: 'loading' }
  | { kind: 'error' }
  /** The engine or the dashboard said no: its words, and whether it is the plan. */
  | { kind: 'refused'; text: string; plan?: boolean }
  | { kind: 'ok'; view: EvidenceView };

/** What a failed read comes to: a refusal with its words, or a failure worth a retry. */
export function evidenceLoadOf(e: unknown): EvidenceLoad {
  if (e instanceof ControlDeniedError) return { kind: 'refused', text: e.message };
  if (e instanceof WhiteRoomApiError && e.code === PLAN_REQUIRED && e.reason) return { kind: 'refused', text: e.reason, plan: true };
  if (e instanceof WhiteRoomApiError && (e.status === 404 || e.status === 403) && e.reason) return { kind: 'refused', text: e.reason };
  return { kind: 'error' };
}

/** What a refused save says: the engine's own words for a refusal it names, else `fallback`. Its field-level messages (bad_scope, bad_control) name wire fields, so they aren't shown. */
function saveFailure(e: unknown, fallback: string): Failure {
  const code = e instanceof WhiteRoomApiError ? e.code : undefined;
  const stale = code === 'stale_rev' || code === 'agents_changed' || code === 'stale_version' || code === 'changed';
  if (e instanceof ControlDeniedError) return { text: e.message, stale, code };
  // The server route's own limit, not the engine's.
  if (e instanceof WhiteRoomApiError && e.status === 413) return { text: 'That is too much to save at once. Leave fewer agents out, or give them one short shared reason.', stale, code };
  const named = e instanceof WhiteRoomApiError && e.reason && code && code !== 'bad_scope' && code !== 'bad_control';
  return { text: named ? e.reason! : fallback, stale, code };
}

type Failure = { text: string; stale: boolean; code?: string };
type Read = typeof evidenceGet;
type PageView = { ticket: () => number; show: (view: EvidenceView, ticket: number) => void };
/** A reviewer's probe reply already shown once: a later mount reads again, so it never shows that reply's old counts. */
const shownOnce = new WeakSet<EvidenceView>();

/** One framework's evidence for a fleet. A reply that lands after the fleet or framework changed is dropped. `reload` keeps what shows until the new reply lands. */
function useEvidence(fleetId: string, framework: string, read: Read, initial?: EvidenceView) {
  const key = `${fleetId}/${framework}`;
  const [fresh] = useState(() => (initial && !shownOnce.has(initial) ? initial : undefined));
  const [state, setState] = useState<{ key: string; load: EvidenceLoad }>(() => ({ key, load: fresh ? { kind: 'ok', view: fresh } : { kind: 'loading' } }));
  const current = useRef(key);
  current.current = key;
  // Only the newest read lands: an older one that answers later is dropped.
  const asks = useRef(0);
  /** `keep`: a failed read leaves what shows (a form being typed in) and answers false. */
  const load = useCallback(async (keep = false): Promise<boolean> => {
    const asked = `${fleetId}/${framework}`, n = ++asks.current;
    const next: EvidenceLoad = await read(fleetId, framework).then((view): EvidenceLoad => ({ kind: 'ok', view }), evidenceLoadOf);
    if (current.current !== asked || n !== asks.current) return true;
    if (keep && next.kind !== 'ok') return false;
    setState({ key: asked, load: next });
    return true;
  }, [fleetId, framework, read]);
  const first = useRef(!!fresh);
  useEffect(() => {
    // The reviewer's probe already read it: the first load is that reply, once.
    if (first.current) { first.current = false; shownOnce.add(fresh!); return; }
    void load();
  }, [load, fresh]);
  /**
   * A request's own read after a save brings the whole view back, so the page shows it without reading again.
   * `ticket` is taken before that read and `show` lands it only if nothing asked since: like the page's own reads, only the newest lands.
   */
  const page = useMemo<PageView>(() => ({
    ticket: () => ++asks.current,
    show: (view, ticket) => { if (ticket === asks.current && current.current === `${fleetId}/${framework}`) setState({ key: `${fleetId}/${framework}`, load: { kind: 'ok', view } }); },
  }), [fleetId, framework]);
  return { load: state.key === key ? state.load : { kind: 'loading' } as EvidenceLoad, reload: load, page };
}

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const body = { margin: 0, fontSize: 'var(--fs-md)' } as const;
const STATE_TOKEN: Record<CountedState, ChartToken> = { gap: 'bad', incomplete: 'warn', stale: 'warn', awaiting_review: 'chart-neutral', reviewed: 'ok' };

/** SOC 2 on Compliance checks, for the owner or a reviewer. `chooser`: the page's Pack control. */
export function EvidencePanel({ fleetId, framework, chooser = null, reviewer = false, criterion = null, initial, read = evidenceGet }: {
  fleetId: string; framework: { id: string; name: string }; chooser?: React.ReactNode; reviewer?: boolean;
  /** The address's `criterion`: that request's row starts open. */
  criterion?: string | null;
  initial?: EvidenceView; read?: Read;
}) {
  const { load, reload, page } = useEvidence(fleetId, framework.id, read, initial);
  const [editing, setEditing] = useState(false);
  const view = load.kind === 'ok' ? load.view : null;
  const on = view?.scope && view.scope.status !== 'draft';
  return (
    <div className={css.page} data-evidence={load.kind}>
      <div className={css.top}>
        {chooser}
        {view && on && !reviewer && !editing && <DownloadForAuditor fleetId={fleetId} view={view} onChanged={() => void reload(true)} />}
      </div>
      {load.kind === 'loading' && <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>}
      {load.kind === 'error' && <Banner variant="error" actions={<Button size={28} onClick={() => void reload()}>Try again</Button>}>Couldn’t load {framework.name} evidence.</Banner>}
      {load.kind === 'refused' && <Panel title={`${framework.name} evidence`}>{load.plan ? <PlanLine line={load.text} owner={!reviewer} /> : <p style={{ ...body, color: 'var(--tx2)' }}>{load.text}</p>}</Panel>}
      {view && (editing && !reviewer
        ? <ScopeEditor fleetId={fleetId} view={view} onReload={() => reload(true)} onDone={() => { setEditing(false); void reload(); }} onCancel={() => setEditing(false)} />
        : !on
          ? <NotSetUp view={view} reviewer={reviewer} onSet={() => setEditing(true)} />
          : <EvidenceOn fleetId={fleetId} view={view} reviewer={reviewer} startOpen={criterion} onEditScope={() => setEditing(true)} onChanged={() => void reload(true)} onView={page} read={read} />)}
    </div>
  );
}

/** Before the scope is on: what this is, in two sentences, and Set scope. */
function NotSetUp({ view, reviewer, onSet }: { view: EvidenceView; reviewer: boolean; onSet: () => void }) {
  const fw = view.framework;
  const what = fw.categories.map((c) => c.label).join(', ');
  return (
    <Panel title={`${fw.name} evidence`} count={view.scope ? 'Draft saved' : undefined}>
      <div style={{ display: 'grid', gap: 10 }}>
        <p style={body}>See what WhiteRoom can show about your agents for a {fw.name} audit, and track the rest in one list. WhiteRoom has facts for {fw.withFacts} of the {fw.requests} {what} criteria. The other {fw.requests - fw.withFacts} need your own records.</p>
        {reviewer ? <p style={cap}>The owner hasn’t turned this on yet.</p>
          : <div><Button variant="primary" size={36} onClick={onSet}>{view.scope ? 'Continue' : 'Set scope'}</Button></div>}
      </div>
    </Panel>
  );
}

// ── On: tiles, scope, requests ────────────────────────────────────────────

function Tile({ title, big, children }: { title: string; big: React.ReactNode; children?: React.ReactNode }) {
  return <section className={`wr-panel ${css.tile}`}><h2 className={css.tileTitle}>{title}</h2><div className={css.big}>{big}</div>{children}</section>;
}

function EvidenceOn({ fleetId, view, reviewer, startOpen, onEditScope, onChanged, onView, read }: {
  /** `onChanged`: read the page again, keeping what shows if that fails. `onView`: a newer view a row already read. */
  fleetId: string; view: EvidenceView; reviewer: boolean; startOpen: string | null; onEditScope: () => void; onChanged: () => void; onView: PageView; read: Read;
}) {
  const c = view.counts, scope = view.scope!;
  const cov = coverageLines(view.coverage);
  const what = `${view.framework.categories.map((x) => x.label).join(', ')} criteria`;
  const bar = <SegmentStrip label="Requests by state" segments={COUNTED_STATES.map((s) => ({ count: c[s], token: STATE_TOKEN[s], label: STATE_LABEL[s].toLowerCase() }))} />;
  const ready = c.awaiting_review + c.stale;
  return (
    <>
      {scope.status === 'off' && <Banner variant="warn" actions={reviewer ? undefined : <Button size={28} onClick={onEditScope}>Turn on</Button>}>This is turned off. Nothing can be changed until it is turned on again.</Banner>}
      <div className={css.tiles}>
        {reviewer ? (
          <>
            <Tile title="Awaiting your review" big={ready.toLocaleString('en-US')}><p style={cap}>Ready for you to accept or return</p></Tile>
            <Tile title="Reviewed" big={<>{c.reviewed.toLocaleString('en-US')} <small>of {c.total.toLocaleString('en-US')}</small></>}>{bar}<p style={cap}>{what}</p></Tile>
            <Tile title="Not ready yet" big={(c.gap + c.incomplete).toLocaleString('en-US')}><p style={cap}>With the owner</p></Tile>
          </>
        ) : (
          <>
            <Tile title="Reviewed by your reviewer" big={<>{c.reviewed.toLocaleString('en-US')} <small>of {c.total.toLocaleString('en-US')}</small></>}>{bar}<p style={cap}>{what}</p></Tile>
            <Tile title="Needs attention" big={needsAttention(c).toLocaleString('en-US')}><p style={cap}>{countsLine(c, COUNTED_STATES.slice(0, 4)) || 'Nothing'}</p></Tile>
            <Tile title="Agents in scope" big={scope.agentsIn.length.toLocaleString('en-US')}>
              <p style={cap}>{scope.agentsOut.length ? `${scope.agentsOut.length.toLocaleString('en-US')} left out, with a reason` : 'None left out'}</p>
            </Tile>
          </>
        )}
        <Tile title="Coverage" big={<span className={css.word} data-tone={cov.complete ? 'ok' : 'warn'}>{cov.complete ? 'No gaps found' : 'Incomplete'}</span>}>
          <p style={cap}>{cov.known}<br />{cov.activity}</p>
        </Tile>
      </div>
      <p style={cap}>{MANAGEMENT_LINE}</p>
      <ScopeCard view={view} reviewer={reviewer} onEdit={onEditScope} />
      <Requests fleetId={fleetId} view={view} reviewer={reviewer} startOpen={startOpen} onChanged={onChanged} onView={onView} read={read} />
    </>
  );
}

/** Agents the scope's editor draws at once; the rest are found by its search. */
const LISTED = 200;
/** Agents the scope's card names; the rest are counted. */
const NAMED = 30;

function ScopeCard({ view, reviewer, onEdit }: { view: EvidenceView; reviewer: boolean; onEdit: () => void }) {
  const scope = view.scope!, b = scope.body, fw = view.framework;
  const [open, setOpen] = useState<string | null>(null);
  // A long list names NAMED agents until asked for them all: a reviewer has no other place to read it.
  const [all, setAll] = useState(false);
  const named = all ? Infinity : NAMED;
  const id = useId();
  const fresh = view.agents.new;
  const undecided = b.providers.filter((p) => !providerDecided(p)).length;
  const row = (key: string, label: string, note: string, tone: 'warn' | undefined, children: React.ReactNode) => (
    <Disclosure key={key} label={label} note={note} tone={tone} open={open === key} onToggle={() => setOpen(open === key ? null : key)} controls={`${id}-${key}`}>
      <div className={css.rowBody}>{children}</div>
    </Disclosure>
  );
  const times = [b.targetDate && `Target date ${dayWords(b.targetDate)}`, `Settings read ${utcTime(view.settingsReadAt)}`, `Agents last scanned ${utcTime(view.agentsScannedAt)}`].filter(Boolean).join(' · ');
  return (
    <Panel title="Scope" count={times} bodyPadding={0} actions={!reviewer && scope.status === 'on' ? <Button size={28} onClick={onEdit}>Edit scope</Button> : undefined}>
      {fresh !== null && fresh.length > 0 && (
        <p className={css.warnLine} data-new-agents>{counted(fresh.length, 'new agent')} {fresh.length === 1 ? 'needs' : 'need'} a decision{reviewer ? ' from the owner' : ': put it in scope or leave it out'}. Until then, requests that rest on a fact about each agent are Incomplete.</p>
      )}
      {row('service', 'Service', b.systemName, undefined, <p style={body}>{b.service}</p>)}
      {row('agents', 'Agents', [`${scope.agentsIn.length.toLocaleString('en-US')} in scope`, scope.agentsOut.length > 0 && `${scope.agentsOut.length.toLocaleString('en-US')} left out`].filter(Boolean).join(' · '), undefined, <>
        <p style={body}>In scope: {view.agents.in.slice(0, named).map((a, i) => <span key={a.id}>{i > 0 && ', '}{a.name ? `${a.name} ` : ''}<span className={css.mono}>{a.id}</span></span>)}{view.agents.in.length > named && ` and ${(view.agents.in.length - named).toLocaleString('en-US')} more`}</p>
        {scope.agentsOut.length > 0 && <ul className={`${css.list} ${css.plain}`}>{scope.agentsOut.slice(0, named).map((a) => <li key={a.id}>Left out: <span className={css.mono}>{a.id}</span>. Reason: {a.reason}</li>)}</ul>}
        {scope.agentsOut.length > named && <p style={cap}>{(scope.agentsOut.length - named).toLocaleString('en-US')} more left out.</p>}
        {!all && (view.agents.in.length > NAMED || scope.agentsOut.length > NAMED) && <div><Button size={28} onClick={() => setAll(true)}>Show all {(view.agents.in.length + scope.agentsOut.length).toLocaleString('en-US')} agents</Button></div>}
        <p style={cap}>{KNOWN_AGENTS_LINE}</p>
      </>)}
      {row('providers', 'Providers', b.providers.length === 0 ? 'None listed' : `${b.providers.length} listed · ${undecided ? `${undecided} not decided` : 'all decided'}`, undecided ? 'warn' : undefined,
        b.providers.length === 0 ? <p style={cap}>No model or tool provider is listed yet.</p> : (
          <ul className={css.list}>{b.providers.map((p) => <li key={p.name}><strong>{p.name}</strong>: {providerDecision(p)}{p.note && `. ${p.note}`}</li>)}</ul>
        ))}
      {row('vendor', fw.vendor.name, 'Listed as a vendor', undefined, <p style={body}>{fw.vendor.line}</p>)}
    </Panel>
  );
}

type Filter = 'attention' | 'facts' | 'all';

function Requests({ fleetId, view, reviewer, startOpen, onChanged, onView, read }: { fleetId: string; view: EvidenceView; reviewer: boolean; startOpen: string | null; onChanged: () => void; onView: PageView; read: Read }) {
  const [filter, setFilter] = useState<Filter>('attention');
  const [open, setOpen] = useState<string | null>(startOpen);
  const id = useId();
  // People already named, kept across rows: opening the next row asks only for someone new.
  const known = useRef<Record<string, string>>({});
  const mine = (r: EvidenceRequest) => (reviewer ? r.state === 'awaiting_review' || r.state === 'stale' : r.state !== 'reviewed' && r.state !== 'not_applicable');
  const fits = (r: EvidenceRequest) => filter === 'all' || (filter === 'facts' ? r.live.length > 0 : mine(r));
  // The row the address names shows whatever the filter.
  const shown = view.requests.filter((r) => fits(r) || r.id === open);
  const catalog = shown.filter((r) => !r.own), own = shown.filter((r) => r.own);
  const note = activityNote(view.coverage);
  // The filter's numbers are the catalog's, as the tiles' are: the owner's own requests are counted on their own line.
  const all = view.requests.filter((r) => !r.own);
  const total = view.counts.total, attention = all.filter(mine).length, withFacts = all.filter((r) => r.live.length > 0).length;
  // Sections only when the whole catalog's ids make some worth a heading: more than one, and not one per row.
  const whole = bySection(view.framework.id, all);
  const sections = whole.length > 1 && whole.length < all.length ? bySection(view.framework.id, catalog) : [];
  // Each section's count is of the whole catalog, whatever the filter shows, and of what the tiles count: a row marked not applicable is in neither.
  const reviewedOf = (section: string) => {
    const rows = (whole.find((s) => s.id === section)?.rows ?? []).filter((r) => r.state !== 'not_applicable');
    return `${rows.filter((r) => r.state === 'reviewed').length} of ${rows.length} reviewed`;
  };
  // The address's request: the keyboard lands on its row.
  useEffect(() => { if (startOpen) document.getElementById(`request-${startOpen}`)?.focus(); }, [startOpen]);
  /** `under`: the row sits under a section's heading, one level down. */
  const line = (r: EvidenceRequest, first: boolean, under = false) => {
    const why = whyLine(r, view.facts, reviewer), who = r.owner ?? r.ownerRole;
    return (
      <Disclosure key={r.id} first={first} heading level={under ? 4 : 3} id={`request-${r.id}`} label={<><span className={css.rid}>{requestIdWords(r.id)}</span> <span className={css.rtitle}>{r.title}</span></>}
        note={<>
          <span className={css.state} data-tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</span>
          {why && <> · {why}</>}
          {who && <> · {r.owner ? 'Owner' : 'Suggested owner'}: {who}</>}
          {r.dueDate && <> · Due {dayWords(r.dueDate)}</>}
          {r.live.length > 0 && <> <span className={css.tag}>{counted(r.live.length, 'WhiteRoom fact')}</span></>}
        </>}
        open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} controls={`${id}-${r.id}`}>
        <RequestBody fleetId={fleetId} framework={view.framework.id} request={r} view={view} reviewer={reviewer} known={known} onChanged={onChanged} onView={onView} read={read} />
      </Disclosure>
    );
  };
  return (
    <Panel title="Evidence requests" count={`${catalog.length.toLocaleString('en-US')} shown`} bodyPadding={0} className={css.requests}
      actions={<SegmentedControl<Filter> label="Show" size={26} value={filter} onChange={setFilter}
        options={[
          { value: 'attention', label: `${reviewer ? 'Awaiting your review' : 'Needs attention'} (${attention})` },
          ...(withFacts > 0 ? [{ value: 'facts' as const, label: `WhiteRoom facts (${withFacts})` }] : []),
          { value: 'all', label: `All (${total})` },
        ]} />}>
      {note && <p className={css.warnLine} data-activity-note>{note}</p>}
      {shown.length === 0 && <p className={css.empty}>{filter === 'facts' ? 'WhiteRoom has no facts for these requests.' : reviewer ? 'Nothing is waiting for you.' : 'Nothing needs attention.'}</p>}
      {sections.length === 0 ? catalog.map((r, i) => line(r, i === 0 && !note)) : sections.map((sec) => (
        <section key={sec.id} data-section={sec.id}>
          <h3 className={css.group}><span className={css.rid}>{sec.id}</span> {sec.name} <span>{reviewedOf(sec.id)}</span></h3>
          {sec.rows.map((r) => line(r, false, true))}
        </section>
      ))}
      {own.length > 0 && <h3 className={css.group}>Your own requests <span>{countsLine(view.ownCounts) || 'None'} · counted on their own</span></h3>}
      {own.map((r) => line(r, false, true))}
    </Panel>
  );
}

// ── One request ───────────────────────────────────────────────────────────

function RequestBody({ fleetId, framework, request, view, reviewer, known, onChanged, onView, read }: {
  fleetId: string; framework: string; request: EvidenceRequest; view: EvidenceView; reviewer: boolean;
  known: React.MutableRefObject<Record<string, string>>; onChanged: () => void; onView: PageView; read: Read;
}) {
  const [detail, setDetail] = useState<EvidenceRequestDetail | 'error' | null>(null);
  const [names, setNames] = useState<Record<string, string>>(() => known.current);
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState<'accepted' | 'returned' | null>(null);
  const asks = useRef(0);
  // The page's own callbacks change each render; the read below must not start again because of that.
  const page = useRef({ onView, onChanged });
  page.current = { onView, onChanged };
  /** `saved`: after a save here. The reply holds the whole page's new numbers too, so the page shows it without a second read. */
  const load = useCallback(async (saved = false) => {
    const n = ++asks.current;
    const ticket = saved ? page.current.onView.ticket() : 0;
    try {
      const whole = await read(fleetId, framework, request.id);
      // The page takes it even if this row has closed or asked again: it is the newest read of the page unless the ticket says otherwise.
      if (saved) page.current.onView.show(whole, ticket);
      if (n !== asks.current) return;
      const got = whole.request!;
      setDetail(got);
      const ids = [...new Set([got.control?.preparedBy, ...got.decisions.map((d) => d.actor)].filter((x): x is string => !!x))];
      // Asked only for people not named yet.
      const unknown = ids.filter((id) => !(id in known.current));
      if (unknown.length) {
        const more = await reviewSignerNames(fleetId, unknown).catch(() => ({}));
        known.current = { ...known.current, ...more };
        if (n === asks.current) setNames(known.current);
      }
    } catch {
      if (n !== asks.current) return;
      setDetail('error');
      // The page's numbers still need the save: read on its own.
      if (saved) page.current.onChanged();
    }
  }, [fleetId, framework, request.id, known, read]);
  useEffect(() => { void load(); }, [load]);
  if (detail === null) return <p className={css.rowBody} style={cap}>Loading…</p>;
  if (detail === 'error') return <div className={css.rowBody}><Banner variant="error" actions={<Button size={28} onClick={() => { setDetail(null); void load(); }}>Try again</Button>}>Couldn’t load this request.</Banner></div>;
  const who = (id: string) => names[id] ?? 'Someone';
  const facts = view.facts.filter((f) => request.live.includes(f.check));
  const control = detail.control, last = detail.decisions[0];
  const closed = view.scope!.status !== 'on';
  const done = () => { setEditing(false); setAsk(null); void load(true); };
  const canDecide = reviewer && !closed && control !== null && detail.factsDigest !== null;
  const canAccept = canDecide && (detail.state === 'awaiting_review' || detail.state === 'stale');
  return (
    <div className={css.detail} data-request-detail={request.id}>
      {/* The closed row already says the first reason. */}
      {detail.reasons.length > 1 && <ul className={css.reasons}>{detail.reasons.map((r, i) => <li key={i}>{reasonText(r, view.facts)}</li>)}</ul>}
      <section className={facts.length ? css.wide : undefined}>
        <h4>What WhiteRoom saw</h4>
        {facts.length === 0 ? <p style={cap}>WhiteRoom has no record for this. It sees only the calls that pass through it. Use your own records.</p> : (
          <ul className={css.facts}>{facts.map((f) => {
            const failing = f.agents ? f.agents.notPassed.length + f.agents.more : 0;
            return (
              <li key={f.check} data-fact={f.check}>
                <p className={css.factHead}>
                  <StatusPill label={FACT_STATUS[f.status] ?? f.status} tone={f.status === 'passed' ? 'ok' : f.status === 'not_passed' || f.status === 'not_set_up' ? 'bad' : 'warn'} />
                  <span>{f.label}</span>
                  {control && !control.body.reliesOn.includes(f.check) && <span style={{ ...cap, fontWeight: 500 }}>The control doesn’t rely on it</span>}
                </p>
                {f.status !== 'passed' && f.reason && <p style={cap}>{f.reason}</p>}
                {f.agents && failing > 0 && <p style={cap}>{counted(failing, 'agent')}: {f.agents.notPassed.map((a, i) => <span key={a}>{i > 0 && ', '}<span className={css.mono}>{a}</span></span>)}{f.agents.more > 0 && ` and ${f.agents.more.toLocaleString('en-US')} more`}</p>}
                {f.status !== 'passed' && f.fix && !reviewer && <p style={cap}>To fix: {f.fix}</p>}
                {f.limits.length > 0 && <p style={cap}>Limits: {f.limits.join(' ')}</p>}
              </li>
            );
          })}</ul>
        )}
      </section>
      <section>
        <h4>{reviewer ? 'The control' : 'Your control'}</h4>
        {editing ? <ControlEditor fleetId={fleetId} framework={framework} detail={detail} facts={facts} onSaved={done} onCancel={() => setEditing(false)} onReload={() => { setEditing(false); void load(true); }} />
          : control ? (
            <>
              <p style={body}>{control.body.description}</p>
              <p style={cap}>{[`Owner: ${control.body.owner}`, control.body.frequency && `Runs: ${control.body.frequency}`, control.body.dueDate && `Due ${dayWords(control.body.dueDate)}`, `Written by ${who(control.preparedBy)}`].filter(Boolean).join(' · ')}</p>
            </>
          ) : <p style={cap}>Not written yet.</p>}
        {!reviewer && !editing && !closed && <div className={css.btns}><Button size={32} onClick={() => setEditing(true)}>{control ? 'Edit' : 'Write the control'}</Button></div>}
      </section>
      {!editing && (
        <section>
          <h4>{reviewer ? 'The owner’s records' : 'Your records'}</h4>
          {control?.body.refs.length ? <ul className={`${css.list} ${css.plain}`}>{control.body.refs.map((x, i) => <li key={i}>{x.label}{x.id && <> · <span className={css.mono}>{x.id}</span></>}{x.date && ` · ${dayWords(x.date)}`}</li>)}</ul>
            : <p style={cap}>None yet.</p>}
          <p style={cap}>References are text. WhiteRoom doesn’t fetch or hold the documents.</p>
        </section>
      )}
      <section>
        <h4>Review</h4>
        {!last ? <p style={cap}>{detail.state === 'awaiting_review' ? (reviewer ? 'Ready for you.' : 'Waiting for your reviewer.') : 'Not ready for review.'}</p> : (
          <ul className={css.list}>{detail.decisions.map((d) => (
            <li key={d.id}>{d.outcome === 'accepted' ? 'Accepted' : 'Returned'} by {who(d.actor)} on {utcTime(d.decidedAt)}{!d.current && <span style={{ color: 'var(--tx2)' }}> · on an earlier version</span>}{d.reason && <>. {d.reason}</>}</li>
          ))}</ul>
        )}
        {detail.earlierDecisions > 0 && <p style={cap}>{counted(detail.earlierDecisions, 'earlier decision')} not shown.</p>}
        {last && detail.state === 'stale' && <p style={cap}>The control, the scope or a fact changed since it was accepted, so it needs another look.</p>}
        {canDecide && (
          <div className={css.btns}>
            {canAccept && <Button variant="primary" size={32} onClick={() => setAsk('accepted')}>Accept</Button>}
            <Button size={32} onClick={() => setAsk('returned')}>Return</Button>
          </div>
        )}
      </section>
      {request.procedure && <section><h4>What to check</h4><p style={body}>{request.procedure}</p></section>}
      {ask && <DecisionDialog fleetId={fleetId} framework={framework} detail={detail} outcome={ask} onDone={done} onCancel={() => setAsk(null)} onStale={() => { setAsk(null); void load(true); }} />}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className={css.field}><span>{label}{hint && <small> {hint}</small>}</span>{children}</label>;
}

const blankRef = { label: '', id: '', date: '' };

function ControlEditor({ fleetId, framework, detail, facts, onSaved, onCancel, onReload }: {
  /** `onReload`: someone else saved this control first; the form closes on their version, so it is never overwritten unseen. */
  fleetId: string; framework: string; detail: EvidenceRequestDetail; facts: EvidenceView['facts']; onSaved: () => void; onCancel: () => void; onReload: () => void;
}) {
  const c = detail.control?.body;
  const [description, setDescription] = useState(c?.description ?? '');
  const [frequency, setFrequency] = useState(c?.frequency ?? '');
  const [owner, setOwner] = useState(c?.owner ?? detail.ownerRole ?? '');
  const [dueDate, setDueDate] = useState(c?.dueDate ?? '');
  // A new control rests on every fact WhiteRoom has for the request until the owner says otherwise.
  const [relies, setRelies] = useState<string[]>(c?.reliesOn ?? facts.map((f) => f.check));
  const [refs, setRefs] = useState(c?.refs.map((r) => ({ label: r.label, id: r.id, date: r.date ?? '' })) ?? []);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const kept = refs.filter((r) => r.label.trim());
  const ready = description.trim() && owner.trim();
  async function save() {
    if (busy || !ready) return;
    setBusy(true);
    setFailed(null);
    const next: EvidenceControl['body'] = { description: description.trim(), frequency: frequency.trim(), owner: owner.trim(), dueDate: dueDate || null, reliesOn: relies, refs: kept.map((r) => ({ label: r.label.trim(), id: r.id.trim(), date: r.date || null })) };
    try {
      await evidenceControlSave(fleetId, framework, detail.id, detail.controlVersion, next);
      onSaved();
    } catch (e) {
      setFailed(saveFailure(e, 'Couldn’t save the control. Nothing changed. Try again.'));
      setBusy(false);
    }
  }
  const setRef = (i: number, patch: Partial<typeof blankRef>) => setRefs(refs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div className={css.form}>
      <Field label="What the control is" hint={`${description.length}/500`}><textarea className="wr-input" rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <div className={css.cols}>
        <Field label="Who owns it"><input className="wr-input" maxLength={100} value={owner} onChange={(e) => setOwner(e.target.value)} /></Field>
        <Field label="How often it runs" hint="optional"><input className="wr-input" maxLength={100} value={frequency} onChange={(e) => setFrequency(e.target.value)} /></Field>
        <Field label="Due date" hint="optional"><input className="wr-input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
      </div>
      {facts.length > 0 && (
        <fieldset className={css.set}>
          <legend>WhiteRoom facts it relies on</legend>
          {facts.map((f) => (
            <label key={f.check} className={css.check}>
              <input type="checkbox" checked={relies.includes(f.check)} onChange={(e) => setRelies(e.target.checked ? [...relies, f.check] : relies.filter((x) => x !== f.check))} />
              <span>{f.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className={css.set}>
        <legend>Your records <small>up to 10 · text only</small></legend>
        {refs.map((r, i) => (
          <div key={i} className={css.cols}>
            <Field label="What it is"><input className="wr-input" maxLength={100} value={r.label} onChange={(e) => setRef(i, { label: e.target.value })} /></Field>
            <Field label="Its id" hint="optional"><input className="wr-input" maxLength={100} value={r.id} onChange={(e) => setRef(i, { id: e.target.value })} /></Field>
            <Field label="Date" hint="optional"><input className="wr-input" type="date" value={r.date} onChange={(e) => setRef(i, { date: e.target.value })} /></Field>
            <Button size={32} variant="ghost" className={css.remove} aria-label={`Remove record ${i + 1}`} onClick={() => setRefs(refs.filter((_, k) => k !== i))}>Remove</Button>
          </div>
        ))}
        {refs.length < 10 && <div><Button size={32} onClick={() => setRefs([...refs, { ...blankRef }])}>Add a reference</Button></div>}
      </fieldset>
      {detail.decisions.length > 0 && <p style={cap}>Saving sends this request back to your reviewer.</p>}
      {failed && <p role="alert" className={css.alert}>{failed.stale ? 'Someone else changed this control. Reload to see it; what you typed here won’t be kept.' : failed.text}</p>}
      <div className={css.btns}>
        {failed?.stale ? <Button variant="primary" size={36} onClick={onReload}>Reload</Button>
          : <Button variant="primary" size={36} busy={busy} busyLabel="Saving…" disabled={!ready} onClick={() => void save()}>Save</Button>}
        <Button size={36} disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function DecisionDialog({ fleetId, framework, detail, outcome, onDone, onCancel, onStale }: {
  fleetId: string; framework: string; detail: EvidenceRequestDetail; outcome: 'accepted' | 'returned'; onDone: () => void; onCancel: () => void; onStale: () => void;
}) {
  const titleId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const accept = outcome === 'accepted';
  async function decide() {
    if (busy || (!accept && !reason.trim())) return;
    setBusy(true);
    setFailed(null);
    try {
      await evidenceReview(fleetId, framework, detail, outcome, reason.trim() || undefined);
      onDone();
    } catch (e) {
      // Someone else decided, or something it rests on moved: the words say so, and closing reads it again.
      setFailed(saveFailure(e, 'Couldn’t save your decision. Nothing changed. Try again.'));
      setBusy(false);
    }
  }
  return (
    <DialogFrame open busy={busy} onCancel={failed?.stale ? onStale : onCancel} labelledBy={titleId}>
      <div className={css.dialog}>
        <h2 id={titleId} className="ctl-dlg__title">{accept ? 'Accept this request?' : 'Return to the owner'}</h2>
        <p className="ctl-dlg__body">{accept ? 'You are accepting the control and the evidence as shown now. If either changes, it comes back to you.' : 'Say what is missing.'}</p>
        {!accept && <Field label="Reason" hint={`${reason.length}/500`}><textarea className="wr-input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        {failed && <p role="alert" className={css.alert}>{failed.text}</p>}
        <div className="wr-dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <Button size={36} disabled={busy} onClick={failed?.stale ? onStale : onCancel}>{failed?.stale ? 'Close' : 'Cancel'}</Button>
          {!failed?.stale && <Button variant="primary" size={36} busy={busy} busyLabel="Saving…" disabled={!accept && !reason.trim()} onClick={() => void decide()}>{accept ? 'Accept' : 'Return'}</Button>}
        </div>
      </div>
    </DialogFrame>
  );
}

// ── The scope ─────────────────────────────────────────────────────────────

const STEPS = ['Service and date', 'Agents', 'Providers'] as const;
type Decision = 'undecided' | 'no' | 'carve_out' | 'inclusive';
const decisionOf = (p: EvidenceProvider): Decision => (p.subservice === false ? 'no' : p.subservice === true && p.method ? p.method : 'undecided');
const withDecision = (p: EvidenceProvider, d: Decision): EvidenceProvider => ({ ...p, subservice: d === 'undecided' ? null : d !== 'no', method: d === 'carve_out' || d === 'inclusive' ? d : null });
const today = () => new Date().toISOString().slice(0, 10);
const twice = (ids: string[]) => new Set(ids).size !== ids.length;

/** One agent in the scope's list. Memoized: a fleet can list 2,000, and typing one reason redraws only its row. `reason` undefined: in scope. */
const AgentRow = memo(function AgentRow({ id, name, isNew, reason, max, onChange }: { id: string; name: string | null; isNew: boolean; reason: string | undefined; max: number; onChange: (id: string, reason: string | undefined) => void }) {
  const left = reason !== undefined;
  return (
    <li>
      <span className={css.agentName}>{name && <>{name} </>}<span className={css.mono}>{id}</span>{isNew && <StatusPill label="New" tone="warn" />}</span>
      <label className={css.check}><input type="checkbox" aria-label={`${id} in scope`} checked={!left} onChange={(e) => onChange(id, e.target.checked ? undefined : '')} /><span>In scope</span></label>
      {left && <input className="wr-input" aria-label={`Why ${id} is left out`} placeholder="Why it is left out" maxLength={max} value={reason} onChange={(e) => onChange(id, e.target.value)} />}
    </li>
  );
});

/** The scope's three steps and its optional settings. Kept as typed until saved; the engine keeps a draft until it is turned on. */
function ScopeEditor({ fleetId, view, onReload, onDone, onCancel }: { fleetId: string; view: EvidenceView; onReload: () => Promise<boolean>; onDone: () => void; onCancel: () => void }) {
  const scope = view.scope, b = scope?.body;
  const wasOn = scope?.status === 'on', off = scope?.status === 'off';
  const [step, setStep] = useState(0);
  const [systemName, setSystemName] = useState(b?.systemName ?? '');
  const [service, setService] = useState(b?.service ?? '');
  const [targetDate, setTargetDate] = useState(b?.targetDate ?? '');
  const [providers, setProviders] = useState<EvidenceProvider[]>(b?.providers ?? []);
  const [own, setOwn] = useState(b?.ownRequests ?? []);
  const [reviewDays, setReviewDays] = useState(b?.reviewDays ? String(b.reviewDays) : '');
  const [out, setOut] = useState<Record<string, string>>(() => Object.fromEntries((scope?.agentsOut ?? []).map((a) => [a.id, a.reason])));
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'on' | 'off' | null>(null);
  const [failed, setFailed] = useState<Failure | null>(null);
  const moreId = useId();
  // The revision this form was opened on. A reload after new agents brings a newer view; the save still names this one, so another owner's scope saved meanwhile is refused as stale, never overwritten.
  const [openedRev] = useState(scope?.rev ?? 0);
  // Every agent the scope has decided or WhiteRoom expects, once, by id.
  const agents = useMemo(() => {
    const byId = new Map<string, string | null>();
    for (const a of [...view.agents.in, ...view.agents.expected]) if (!byId.has(a.id)) byId.set(a.id, a.name);
    for (const a of scope?.agentsOut ?? []) if (!byId.has(a.id)) byId.set(a.id, null);
    return [...byId].map(([id, name]) => ({ id, name })).sort((x, y) => x.id.localeCompare(y.id));
  }, [view.agents, scope]);
  // Marked New only against a saved scope: on first set-up every agent would be.
  const fresh = useMemo(() => new Set(view.scope ? view.agents.new ?? [] : []), [view.scope, view.agents.new]);
  const lim = limitsOf(view);
  const inCount = agents.filter((a) => !(a.id in out)).length, outCount = agents.length - inCount;
  // The list: what the search and the choice show, drawn LISTED at a time.
  const [find, setFind] = useState('');
  const [show, setShow] = useState<'all' | 'in' | 'out'>('all');
  const [sharedReason, setSharedReason] = useState('');
  const noReasonYet = (id: string) => id in out && !out[id].trim();
  /** Agents unticked one at a time in this edit: they keep their place at the top while a reason is typed. */
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set());
  /**
   * An agent unticked here, or new to the scope, stays at the top whatever
   * the search and the choice say: neither can be lost past the rows drawn or
   * behind a filter, and a row doesn't move while its reason is typed.
   */
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    const first = (a: { id: string }) => (a.id in out && (unticked.has(a.id) || !out[a.id].trim())) || fresh.has(a.id);
    const fits = agents.filter((a) => !first(a) && (show === 'all' || (show === 'out') === (a.id in out)) && (!q || a.id.toLowerCase().includes(q) || !!a.name?.toLowerCase().includes(q)));
    return [...agents.filter(first), ...fits];
  }, [agents, find, show, out, fresh, unticked]);
  const missing = agents.filter((a) => noReasonYet(a.id)).length;
  // The shown agents the shared reason would reach: those in scope, and those left out with no reason yet. A typed reason is never replaced.
  const toLeave = shown.filter((a) => !out[a.id]?.trim()).length, toPutBack = shown.filter((a) => a.id in out).length;
  /** What was left out before the last change to all shown, for Undo. */
  const [before, setBefore] = useState<Record<string, string> | null>(null);
  /** Every agent shown, not only those drawn: left out under one reason, or put back. */
  const setShown = (reason: string | undefined) => {
    setBefore(out);
    setOut((o) => {
      const n = { ...o };
      for (const a of shown) { if (reason === undefined) delete n[a.id]; else if (!n[a.id]?.trim()) n[a.id] = reason; }
      return n;
    });
  };
  const days = reviewDays.trim() === '' ? null : Number(reviewDays);
  // A draft needs this too: an agent left out with no reason would be saved as in scope.
  const noReason = missing > 0 ? `Give a reason for ${missing === 1 ? 'the agent' : `each of the ${missing.toLocaleString('en-US')} agents`} left out without one. ${missing === 1 ? 'It is' : 'They are'} at the top of the list.` : null;
  // What is wrong with the agents: said on their step as well as before a save.
  const agentProblem = inCount === 0 ? 'Put at least one agent in scope.'
    : inCount > lim.agentsIn ? `A scope holds at most ${lim.agentsIn.toLocaleString('en-US')} agents. Leave ${(inCount - lim.agentsIn).toLocaleString('en-US')} out.`
    : outCount > lim.agentsOut ? `At most ${lim.agentsOut.toLocaleString('en-US')} agents can be left out. Put ${(outCount - lim.agentsOut).toLocaleString('en-US')} back in scope.`
    : noReason;
  const problem = !systemName.trim() || !service.trim() || !targetDate ? 'Add the system name, what the service does and a target date.'
    : agentProblem ? agentProblem
    : providers.some((p) => !p.name.trim()) ? 'Name each provider, or remove it.'
    : twice(providers.map((p) => p.name.trim().toLowerCase())) ? 'List each provider once.'
    : twice(own.map((o) => o.id.trim())) ? 'Give each of your own requests its own id.'
    : own.some((o) => !/^[A-Za-z0-9_.-]{1,40}$/.test(o.id) || !o.title.trim()) ? 'Each of your own requests needs an id (letters, digits, dot, dash, underscore) and a title.'
    : days !== null && (!Number.isInteger(days) || days < 1 || days > 730) ? 'Review again after a whole number of days, from 1 to 730.'
    : null;

  const said = step === 2 || wasOn ? problem : step === 1 ? agentProblem : noReason;

  async function save(status: 'draft' | 'on' | 'off') {
    if (busy) return;
    setBusy(status);
    setFailed(null);
    const next: EvidenceScopeBody = {
      systemName: systemName.trim(), service: service.trim(), targetDate: targetDate || null,
      providers: providers.filter((p) => p.name.trim()).map((p) => ({ ...p, name: p.name.trim(), note: p.note.trim() })),
      ownRequests: own.filter((o) => o.id.trim() && o.title.trim()).map((o) => ({ id: o.id.trim(), title: o.title.trim() })),
      reviewDays: days !== null && Number.isInteger(days) ? days : null,
      // Not offered on screen: kept as stored.
      notApplicable: b?.notApplicable ?? [],
    };
    try {
      await evidenceScopeSave(fleetId, view.framework.id, { baseRev: openedRev, agentsHash: view.agents.hash, body: next, out: Object.entries(out).filter(([, r]) => r.trim()).map(([id, reason]) => ({ id, reason: reason.trim() })), status, grouped: view.limits !== undefined });
      onDone();
    } catch (e) {
      setFailed(saveFailure(e, 'Couldn’t save the scope. Nothing changed. Check each step and try again.'));
      setBusy(null);
    }
  }
  const setProvider = (i: number, p: EvidenceProvider) => setProviders(providers.map((x, k) => (k === i ? p : x)));
  /** `reason` undefined: back in scope. */
  const setAgent = useCallback((id: string, reason: string | undefined) => {
    // A change by hand ends Undo: it would take that change back too.
    setBefore(null);
    if (reason === '') setUnticked((u) => new Set(u).add(id));
    setOut((o) => { const n = { ...o }; if (reason === undefined) delete n[id]; else n[id] = reason; return n; });
  }, []);
  return (
    <Panel title={wasOn || off ? 'Edit scope' : 'Set scope'} count={scope?.status === 'draft' ? 'Draft saved' : undefined}>
      <div className={css.form} data-scope-step={step}>
        <ol className={css.steps}>{STEPS.map((n, i) => <li key={n}><button type="button" aria-current={step === i ? 'step' : undefined} onClick={() => setStep(i)}>{i + 1}. {n}</button></li>)}</ol>
        {step === 0 && (
          <>
            <Field label="System name"><input className="wr-input" maxLength={100} value={systemName} onChange={(e) => setSystemName(e.target.value)} /></Field>
            <Field label="What the service does" hint={`${service.length}/500`}><textarea className="wr-input" rows={3} maxLength={500} value={service} onChange={(e) => setService(e.target.value)} /></Field>
            <Field label="Target date" hint="today or later"><input className="wr-input" type="date" min={today()} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} style={{ maxWidth: 220 }} /></Field>
            <p style={cap}>WhiteRoom shows settings as they are when you look. It holds no history, so the target date never dates the facts.</p>
          </>
        )}
        {step === 1 && (
          <>
            <p style={cap}>WhiteRoom knows {agents.length.toLocaleString('en-US')} {agents.length === 1 ? 'agent' : 'agents'} on this fleet: registered, or seen calling in the last 30 days. Leave one out only with a reason.</p>
            {view.agents.new === null && <p className={css.alert} data-tone="warn">The agent scan was cut short, so WhiteRoom couldn’t check for new agents.</p>}
            {/* A long list: find agents, then decide on all of them at once. */}
            {(agents.length > 20 || find !== '' || show !== 'all') && (
              <div className={css.bulk} data-agent-tools>
                <input className="wr-input" type="search" aria-label="Find agents" placeholder="Find agents by name or id" value={find} onChange={(e) => setFind(e.target.value)} />
                <SegmentedControl<'all' | 'in' | 'out'> label="Show agents" size={26} value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'in', label: 'In scope' }, { value: 'out', label: 'Left out' }]} />
                <input className="wr-input" aria-label="One reason for all shown" placeholder="One reason for all shown" maxLength={lim.outReason} value={sharedReason} onChange={(e) => setSharedReason(e.target.value)} />
                <Button size={32} disabled={!sharedReason.trim() || toLeave === 0} onClick={() => setShown(sharedReason.trim())}>Leave out {toLeave.toLocaleString('en-US')} shown</Button>
                <Button size={32} variant="ghost" disabled={toPutBack === 0} onClick={() => setShown(undefined)}>Put {toPutBack.toLocaleString('en-US')} back</Button>
                {before && <Button size={32} variant="ghost" onClick={() => { setOut(before); setBefore(null); }}>Undo</Button>}
              </div>
            )}
            {shown.length === 0 ? <p style={cap}>No agent matches.</p> : (
              <ul className={css.agents} aria-label="Agents">
                {shown.slice(0, LISTED).map((a) => <AgentRow key={a.id} id={a.id} name={a.name} isNew={fresh.has(a.id)} reason={out[a.id]} max={lim.outReason} onChange={setAgent} />)}
              </ul>
            )}
            {shown.length > LISTED && <p style={cap}>Showing the first {LISTED} of {shown.length.toLocaleString('en-US')}. Find agents to see the others. Leave out and Put back act on all {shown.length.toLocaleString('en-US')}.</p>}
            <p style={cap}>{inCount.toLocaleString('en-US')} in scope · {outCount.toLocaleString('en-US')} left out · at most {lim.agentsIn.toLocaleString('en-US')} in scope</p>
          </>
        )}
        {step === 2 && (
          <>
            <p style={cap}>List each model and tool provider your agents call. One with no decision keeps every request Incomplete.</p>
            {providers.map((p, i) => (
              <div key={i} className={css.cols}>
                <Field label="Provider"><input className="wr-input" maxLength={100} value={p.name} onChange={(e) => setProvider(i, { ...p, name: e.target.value })} /></Field>
                <Field label="How it is treated">
                  <select className="wr-input" value={decisionOf(p)} onChange={(e) => setProvider(i, withDecision(p, e.target.value as Decision))}>
                    <option value="undecided">Not decided</option>
                    <option value="no">Not a subservice organization</option>
                    <option value="carve_out">Subservice organization, carve-out</option>
                    <option value="inclusive">Subservice organization, inclusive</option>
                  </select>
                </Field>
                <Field label="Note" hint="optional"><input className="wr-input" maxLength={200} value={p.note} onChange={(e) => setProvider(i, { ...p, note: e.target.value })} /></Field>
                <Button size={32} variant="ghost" className={css.remove} aria-label={`Remove ${p.name || `provider ${i + 1}`}`} onClick={() => setProviders(providers.filter((_, k) => k !== i))}>Remove</Button>
              </div>
            ))}
            {providers.length < 20 && <div><Button size={32} onClick={() => setProviders([...providers, { name: '', subservice: null, method: null, note: '' }])}>Add a provider</Button></div>}
            <p style={cap}><strong>{view.framework.vendor.name}</strong> is listed as a vendor. {view.framework.vendor.line}</p>
          </>
        )}
        <div className={css.more}>
          <Disclosure first label="Optional settings" note={[own.length > 0 && counted(own.length, 'request of your own', 'requests of your own'), days ? `Review again after ${days} days` : 'No re-review'].filter(Boolean).join(' · ')} open={more} onToggle={() => setMore(!more)} controls={moreId}>
            <div className={css.form}>
              <fieldset className={css.set}>
                <legend>Requests of your own <small>up to 50 · listed after the catalog’s and counted on their own</small></legend>
                {own.map((o, i) => (
                  <div key={i} className={css.cols}>
                    <Field label="Your control id"><input className="wr-input" maxLength={40} value={o.id} onChange={(e) => setOwn(own.map((x, k) => (k === i ? { ...x, id: e.target.value } : x)))} /></Field>
                    <Field label="Title"><input className="wr-input" maxLength={200} value={o.title} onChange={(e) => setOwn(own.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} /></Field>
                    <Button size={32} variant="ghost" className={css.remove} aria-label={`Remove ${o.id || `request ${i + 1}`}`} onClick={() => setOwn(own.filter((_, k) => k !== i))}>Remove</Button>
                  </div>
                ))}
                {own.length < 50 && <div><Button size={32} onClick={() => setOwn([...own, { id: '', title: '' }])}>Add a request</Button></div>}
              </fieldset>
              <Field label="Review again after" hint="days · leave empty for never"><input className="wr-input" inputMode="numeric" value={reviewDays} onChange={(e) => setReviewDays(e.target.value)} style={{ maxWidth: 120 }} /></Field>
            </div>
          </Disclosure>
        </div>
        {wasOn && <p style={cap}>Saving a change sends every reviewed request back to your reviewer.</p>}
        {!wasOn && step === 2 && <p style={cap}>Turning it on changes no rule.</p>}
        {said && <p style={cap} data-scope-problem>{said}</p>}
        {failed && (
          <p role="alert" className={css.alert}>
            {failed.code === 'stale_rev' ? 'Someone else changed the scope. Reload to see it; what you typed here won’t be kept.' : failed.text}
            {/* Another save of the scope: the form closes on it, so it is never overwritten unseen. New agents: the list is read again and what was typed stays. */}
            {failed.stale && <> <Button size={28} onClick={() => (failed.code === 'stale_rev' ? onDone() : void onReload().then((ok) => setFailed(ok ? null : { text: 'Couldn’t reload. Try again.', stale: true, code: failed.code })))}>Reload</Button></>}
          </p>
        )}
        <div className={css.btns}>
          {step > 0 && <Button size={36} disabled={!!busy} onClick={() => setStep(step - 1)}>Back</Button>}
          {step < 2 && <Button size={36} variant={wasOn ? 'secondary' : 'primary'} disabled={!!busy} onClick={() => setStep(step + 1)}>Next</Button>}
          {(step === 2 || wasOn) && <Button variant="primary" size={36} busy={busy === 'on'} busyLabel="Saving…" disabled={!!problem || (!!busy && busy !== 'on')} onClick={() => void save('on')}>{wasOn ? 'Save' : 'Turn on'}</Button>}
          {!wasOn && !off && <Button size={36} busy={busy === 'draft'} busyLabel="Saving…" disabled={!!noReason || (!!busy && busy !== 'draft')} onClick={() => void save('draft')}>Save draft</Button>}
          <Button size={36} variant="ghost" disabled={!!busy} onClick={onCancel}>Cancel</Button>
          {wasOn && <Button size={36} variant="ghost" className={css.off} busy={busy === 'off'} busyLabel="Turning off…" disabled={!!noReason || (!!busy && busy !== 'off')} onClick={() => void save('off')}>Turn off</Button>}
        </div>
      </div>
    </Panel>
  );
}

// ── Download for your auditor ─────────────────────────────────────────────

type Download =
  | { kind: 'idle' } | { kind: 'ask' } | { kind: 'busy' }
  | { kind: 'done'; file: string; signed: SignedPacket; signature: Exclude<SignatureCheck, 'bad'>; reportFailed: boolean }
  | { kind: 'refused'; text: string; reason: string };

/**
 * One click saves the signed file and the readable report made from it. An
 * incomplete packet asks first and says why. Save signed file stays on screen
 * afterwards, for a browser that let only one file through.
 */
export function DownloadForAuditor({ fleetId, view, onChanged, run = evidenceExport, save = saveBlob }: {
  fleetId: string; view: EvidenceView; onChanged: () => void; run?: typeof evidenceExport; save?: typeof saveBlob;
}) {
  const [state, setState] = useState<Download>({ kind: 'idle' });
  const titleId = useId();
  /** False when the report couldn't be built or saved. */
  const saveReport = (signed: SignedPacket) => { try { save(new Blob([evidenceReportHtml(signed)], { type: 'text/html' }), packetFileName(signed, 'html')); return true; } catch { return false; } };
  const cov = coverageLines(view.coverage);
  const open = needsAttention(view.counts) + needsAttention(view.ownCounts);
  const complete = open === 0 && cov.complete;
  async function download() {
    setState({ kind: 'busy' });
    try {
      const got = await run(fleetId, view.framework.id, view.scope!.rev);
      if (!got.ok) {
        setState({ kind: 'refused', text: got.text, reason: got.reason });
        // Something was saved meanwhile: the page shows it before the next try.
        if (got.reason === 'changed') onChanged();
        return;
      }
      // The signed file, unchanged: what the engine signed is what is saved.
      save(new Blob([got.file], { type: 'application/json' }), packetFileName(got.signed, 'json'));
      setState({ kind: 'done', file: got.file, signed: got.signed, signature: got.signature, reportFailed: !saveReport(got.signed) });
    } catch {
      setState({ kind: 'refused', text: DOWNLOAD_FAILED, reason: 'failed' });
    }
  }
  const why = [
    open > 0 && `${open.toLocaleString('en-US')} of ${(view.counts.total + view.ownCounts.total).toLocaleString('en-US')} requests ${open === 1 ? 'isn’t' : 'aren’t'} reviewed.`,
    view.coverage.knownAgents.status !== 'reconciled' && `${cov.known}.`,
    view.coverage.activity.status !== 'no_gaps_found' && `${cov.activity}.`,
  ].filter((x): x is string => typeof x === 'string');
  return (
    <div className={css.download} data-download={state.kind}>
      <div className={css.btns}>
        {state.kind === 'done' && <Button size={32} onClick={() => save(new Blob([state.file], { type: 'application/json' }), packetFileName(state.signed, 'json'))}>Save signed file</Button>}
        {state.kind === 'done' && <Button size={32} onClick={() => setState({ ...state, reportFailed: !saveReport(state.signed) })}>Save report</Button>}
        <Button variant="primary" size={32} busy={state.kind === 'busy'} busyLabel="Preparing…" onClick={() => (complete ? void download() : setState({ kind: 'ask' }))}>Download for your auditor</Button>
      </div>
      {state.kind === 'busy' && <p style={cap}>This can take up to half a minute.</p>}
      {state.kind === 'done' && (
        <p style={cap} role="status">
          Saved two files: the signed record (JSON) and a report to read or print. {SIGNATURE_LINE[state.signature]}
          {!state.signed.export.manifest.complete && <strong className={css.word} data-tone="warn"> Incomplete: {incompleteWhy(state.signed.export).join(' ')}</strong>}
          {state.reportFailed && <span className={css.word} data-tone="bad"> The report couldn’t be saved. Use Save report.</span>}
        </p>
      )}
      {state.kind === 'refused' && <p role="alert" className={css.alert}>{state.text}</p>}
      <DialogFrame open={state.kind === 'ask'} onCancel={() => setState({ kind: 'idle' })} labelledBy={titleId}>
        <div className={css.dialog}>
          <h2 id={titleId} className="ctl-dlg__title">Download an incomplete packet?</h2>
          <div className="ctl-dlg__body">{why.map((w) => <p key={w} style={{ margin: '0 0 6px' }}>{w}</p>)}<p style={{ margin: 0 }}>The report and the file will both say Incomplete, and why.</p></div>
          <div className="wr-dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <Button size={36} onClick={() => setState({ kind: 'idle' })}>Cancel</Button>
            <Button variant="primary" size={36} onClick={() => void download()}>Download</Button>
          </div>
        </div>
      </DialogFrame>
    </div>
  );
}

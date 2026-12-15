'use client';

// The Org baseline card (org baseline rules spec Rev 2, §3.1, §3.2): above
// the Controls tab, for owners and admins, behind WR_ORG_BASELINE. Empty
// state and the Set up baseline sheet; then progress (first setup only); then
// four tiles, a row per rule, Fleets and Changes, with the editor, Needs
// attention, Fleets and Changes in the panel beside it. Writes go through the
// B-P2 server actions; progress is polled through a status-only action.
// Each fleet is judged with its department's rules too (department managers
// MVP §5.3); with WR_ORG_DEPARTMENTS on, a Departments row lists them, each
// with Manage rules. The rule editor here is the department editor's too.

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Banner, Button, MeterBar, Panel, SegmentedControl, SplitBar, StatCard, Tag, type ChartToken, type TagTone } from '@whiteroom/ui';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { Chip, MarkerChip } from '@/app/(citadel)/controls/_components/pickers';
import { isMarker, KEYWORD_MAX, KEYWORD_MAX_CHARS, keywordFits, newMarker } from '@/lib/controls-view';
import { fmtCount, possessive } from '@/lib/format';
import { NOTIFY } from '@/lib/vocab';
import { readOrgBaselineStatus, retryOrgBaselineFleet, saveOrgBaseline, setOrgBaselineExclusions } from '@/lib/org-baseline-actions';
import type { SnapshotFleet } from '@/lib/org-snapshot';
import {
  BLENDED_USD_PER_M, capHint, caughtByFleet, caughtLine, caughtVerb, changeLines, CHANGES_SHOWN, confirmedRules, coverage, departmentLine, departmentRulesByFleet,
  deptRuleProblem, deptStartParams, enforceConfirm, firstSetup, isWeaker, needsAttention, offConfirm, ORG_MODELS_DAYS, paramsProblem, PENDING_MS,
  responseOf, RULE_CAT, RULE_NAME, starterParams, startingCap, summarize, valueLine, weakerConfirm, wouldHaveActed,
  type Attention, type BaselineData, type BaselineDepartment, type BaselineStart, type BaselineStatus,
  type ChangeLine, type RuleSnap,
} from '@/lib/org-baseline-card-view';
import { tabHref } from '@/lib/org-console';
import { RESPONSE_LABEL } from '@/lib/governance';
import { ORG_RULE_TYPES, type OrgRuleType } from '@/lib/org-baseline-params';
import { allowedResponses } from '@/lib/org-rule-responses';
import type { OrgRule, OrgRuleMode, OrgRuleResponse } from '@/lib/org-rules-model';
import { AlertTile, WINDOW_LABEL } from '../shared';
import type { OrgWindow } from '@/lib/org-window';

/** The server actions, swappable in previews and tests. */
export interface BaselineActions {
  save: typeof saveOrgBaseline;
  exclude: typeof setOrgBaselineExclusions;
  retry: typeof retryOrgBaselineFleet;
  status: typeof readOrgBaselineStatus;
}
const ACTIONS: BaselineActions = { save: saveOrgBaseline, exclude: setOrgBaselineExclusions, retry: retryOrgBaselineFleet, status: readOrgBaselineStatus };

/** The progress poll's waits: 2 s, then 4, 8, and every 15 s after. */
export const POLL_MS = [2000, 4000, 8000, 15000] as const;

/**
 * While a fleet is pending, reads org_rule_status again (only that, not the
 * page), backing off, and not while the tab is hidden. Starts over with each
 * page read. A refusal that says the caller may no longer see it (`denied`:
 * a manager unmarked) ends the poll, and is returned to say so.
 */
export function useLiveStatuses(data: BaselineData, isPending: (statuses: readonly BaselineStatus[], now: number) => boolean, status: BaselineActions['status']): { statuses: BaselineStatus[]; readAt: string; denied?: string } {
  const [live, setLive] = useState<{ statuses: BaselineStatus[]; readAt: string; of: string } | null>(null);
  // A refused poll, until the page reads again (a fresh read may find the mark back).
  const [refused, setDenied] = useState<{ error: string; of: string } | null>(null);
  const denied = refused && refused.of === data.readAt ? refused.error : null;
  const cur = live && live.of === data.readAt ? live : { statuses: data.statuses, readAt: data.readAt, of: data.readAt };
  const [polls, setPolls] = useState({ n: 0, of: data.readAt });
  const n = polls.of === data.readAt ? polls.n : 0;
  const anyRules = data.rules.length > 0 || !!data.departments?.some((d) => d.rules.length > 0);
  const pending = anyRules && !denied && isPending(cur.statuses, Date.parse(cur.readAt));
  useEffect(() => {
    if (!pending) return;
    let gone = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.hidden) return; // the visibility listener starts it again
      const r = await status().catch(() => null);
      if (gone) return;
      if (r?.ok) setLive({ statuses: r.statuses, readAt: r.readAt, of: data.readAt });
      else if (r?.denied) setDenied({ error: r.error, of: data.readAt });
      setPolls({ n: n + 1, of: data.readAt });
    };
    t = setTimeout(tick, POLL_MS[Math.min(n, POLL_MS.length - 1)]);
    const onVis = () => { if (!document.hidden) { clearTimeout(t); t = setTimeout(tick, 0); } };
    document.addEventListener('visibilitychange', onVis);
    return () => { gone = true; clearTimeout(t); document.removeEventListener('visibilitychange', onVis); };
  }, [pending, n, data.readAt, status]);
  return denied ? { ...cur, denied } : cur;
}

type Sel = OrgRuleType | 'attention' | 'fleets' | 'changes' | 'departments' | null;

const MODE_TAG: Record<OrgRuleMode, { tone: TagTone; text: string }> = {
  enforce: { tone: 'block', text: 'Enforce' }, watch: { tone: 'brand', text: 'Watch' }, off: { tone: 'muted', text: 'Off' },
};
export function ModeTag({ rule }: { rule: Pick<OrgRule, 'mode' | 'response' | 'ruleType'> }) {
  // Enforce · Only alert me stops nothing: Alert only, as the grid and the fleet page tag it.
  if (rule.mode === 'enforce' && responseOf(rule) === 'notify') return <Tag tone="warn">{NOTIFY.tag}</Tag>;
  return <Tag tone={MODE_TAG[rule.mode].tone}>{MODE_TAG[rule.mode].text}</Tag>;
}

export const fleetsWord = (n: number) => `${n} fleet${n === 1 ? '' : 's'}`;
const snapOf = (r: Pick<OrgRule, 'mode' | 'response' | 'alsoNotify' | 'params'>): RuleSnap => ({ mode: r.mode, response: r.response, alsoNotify: r.alsoNotify, params: r.params });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Dates in UTC until mounted, then in the browser's zone: the server and first client render match. */
function useMounted(): boolean {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}
function when(iso: string, mounted: boolean, withTime = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', ...(withTime && { hour: 'numeric', minute: '2-digit' }), ...(!mounted && { timeZone: 'UTC' }) });
}

export function OrgBaselineCard({ data, fleets, fleetIds, windowDays, actions = ACTIONS }: {
  data: BaselineData;
  /** The snapshot's fleets (what each org rule did in the window). */
  fleets: readonly SnapshotFleet[];
  /** The org's fleets as the console lists them (members' owned fleets). */
  fleetIds: readonly string[];
  windowDays: OrgWindow;
  actions?: BaselineActions;
}) {
  const router = useRouter();
  const cov = useMemo(() => coverage(fleetIds, data.excluded), [fleetIds, data.excluded]);
  const [sheet, setSheet] = useState(false);
  const [pick, setPick] = useState<Sel>(null);
  const dept = useMemo(() => departmentRulesByFleet(data), [data]);
  // A pending fleet (covered and taking rules, or left out and losing them) keeps the poll going.
  const live = useLiveStatuses(data, (st, at) => summarize(cov, data.rules, st, at, dept).pending > 0 || leftOutPending(cov.leftOut, st, at), actions.status);
  const statuses = live.statuses;
  const now = Date.parse(live.readAt);
  const sum = summarize(cov, data.rules, statuses, now, dept);
  const attention = needsAttention(cov, data.rules, statuses, now, dept);

  if (data.failed) {
    return (
      <Panel title="Org baseline" actions={<span className="wr-orgb-cap">Rules every fleet in the org starts with</span>}>
        <p role="alert" className="wr-orgb-hint" style={{ margin: 0 }}>Couldn’t load org rules. Reload.</p>
      </Panel>
    );
  }

  if (data.rules.length === 0) {
    return (
      <>
        <Panel title="Org baseline" actions={<span className="wr-orgb-cap">Rules every fleet in the org starts with</span>} bodyPadding={0}>
          <div className="wr-orgb-empty">
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600 }}>No org rules yet.</div>
            <p className="wr-orgb-hint" style={{ maxWidth: '62ch', margin: 0 }}>Set them once and every fleet gets them. They start in Watch, so nothing is blocked until you choose.</p>
            <Button variant="primary" size={36} onClick={() => setSheet(true)} disabled={cov.eligible.length === 0}>Set up baseline</Button>
            {cov.eligible.length === 0 && <p className="wr-orgb-hint" style={{ margin: 0 }}>Your members have no fleets to set rules on yet. Sandbox fleets never get org rules.</p>}
          </div>
        </Panel>
        <SetupSheet open={sheet} onClose={() => setSheet(false)} start={data.setup} eligible={cov.eligible} excluded={cov.leftOut} actions={actions} onDone={() => router.refresh()} />
      </>
    );
  }

  // The progress view is for first-time setup only; later saves show a line on the live card.
  if (sum.pending > 0 && firstSetup(data.changes)) {
    const done = sum.full;
    return (
      <Panel title="Org baseline" actions={<span className="wr-orgb-cap">Adding rules to fleets…</span>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} role="status">
          <div style={{ fontSize: 'var(--fs-md)' }}>Added to {done} of {fleetsWord(sum.covered)}</div>
          <div className="wr-orgb-prog"><i style={{ width: `${sum.covered ? (done / sum.covered) * 100 : 0}%` }} /></div>
        </div>
      </Panel>
    );
  }

  const byType = new Map(data.rules.map((r) => [r.ruleType, r]));
  const caught = new Map(data.rules.map((r) => [r.id, caughtByFleet(r, fleets, cov.covered)]));
  const watch = wouldHaveActed(data.rules, fleets, cov.covered);
  const acted = watch.reduce((t, x) => t + x.n, 0);
  // Fleets in Needs attention that miss the org's rule of a type (a department's own rule of the type isn't counted here).
  const statusOf = new Map(statuses.map((st) => [st.fleetId, st]));
  const notOn = new Map(data.rules.map((r) => [r.ruleType, attention.filter((a) => a.kind === 'add' && !confirmedRules(statusOf.get(a.fleetId), [r]).length).length]));
  const lines = changeLines(data.changes, data.rules, statuses, cov.covered);
  const winLabel = WINDOW_LABEL[windowDays];
  const SPARK: ChartToken[] = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'];

  return (
    <div className="wr-org-cols wr-org-cols--top">
      <Panel title="Org baseline" actions={<span className="wr-orgb-cap">Fleets can add stricter rules, not looser ones</span>} bodyPadding={0}>
        {sum.pending > 0 && <div role="status" className="wr-orgb-hint wr-orgb-adding">Adding to {fleetsWord(sum.pending)}…</div>}
        <section aria-label="Org baseline totals" className="wr-org-strip wr-org-strip--4 wr-orgb-tiles">
          <StatCard variant="card" label="Org rules" value={String(sum.rulesOn)} sub={[`${sum.enforce} enforce`, `${sum.watch} watch`, sum.off > 0 && `${sum.off} off`].filter(Boolean).join(' · ')} />
          <StatCard variant="card" label="Fully applied" value={`${sum.full} of ${sum.covered}`}
            sub={[sum.partly > 0 && `${sum.partly} partly`, sum.notAdded > 0 && `${sum.notAdded} not added`, `${sum.leftOut} left out`].filter(Boolean).join(' · ')} />
          <div className="wr-orgb-acted">
            <StatCard variant="card" label="Would have acted" value={fmtCount(acted)} sub={`Watch rules · ${winLabel}`} />
            {acted > 0 && (
              <div className="wr-orgb-spark">
                <SplitBar height={6} tabStop={false} label="Would have acted, by rule" format={fmtCount}
                  parts={watch.map((w, i) => ({ label: RULE_NAME[w.rule.ruleType], value: w.n, token: SPARK[i % SPARK.length] }))} />
              </div>
            )}
          </div>
          {sum.attention > 0 ? (
            <AlertTile label="Needs attention" value={String(sum.attention)} sub={attention.length === 1 ? `${attention[0].fleetId} · ${attentionWhat(attention[0])}` : `${sum.attention} fleets to check`}
              action="Lists them beside the card" onClick={() => setPick('attention')} />
          ) : (
            <StatCard variant="card" label="Needs attention" value="None" sub="Every fleet is up to date" />
          )}
        </section>

        {ORG_RULE_TYPES.map((t) => {
          const r = byType.get(t);
          const missing = notOn.get(t) ?? 0;
          return (
            <button key={t} type="button" className="wr-orgb-row" aria-pressed={pick === t} onClick={() => setPick(pick === t ? null : t)}>
              <span className="wr-orgb-row__name">{RULE_NAME[t]}</span>
              {r ? <ModeTag rule={r} /> : <Tag tone="muted">Not set</Tag>}
              <span className="wr-orgb-row__val">{r ? valueLine(t, r.params) : 'Not in the baseline. Pick to add it.'}</span>
              {r && <span className="wr-orgb-row__caught">{caughtLine(r, caught.get(r.id) ?? [])}</span>}
              {missing > 0 && <Tag tone="warn">{missing} not applied</Tag>}
              <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
            </button>
          );
        })}
        <button type="button" className="wr-orgb-row" aria-pressed={pick === 'fleets'} onClick={() => setPick(pick === 'fleets' ? null : 'fleets')}>
          <span className="wr-orgb-row__name">Fleets</span>
          <span className="wr-orgb-row__val">{[fleetsWord(sum.covered), sum.leftOut > 0 && `${sum.leftOut} left out`, 'Sandbox fleets never included'].filter(Boolean).join(' · ')}</span>
          <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
        </button>
        <button type="button" className="wr-orgb-row" aria-pressed={pick === 'changes'} onClick={() => setPick(pick === 'changes' ? null : 'changes')}>
          <span className="wr-orgb-row__name">Changes</span>
          <span className="wr-orgb-row__val">{lines[0] ? <ChangeOneLine line={lines[0]} /> : 'No changes yet'}</span>
          <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
        </button>
        {data.departmentsOn && (
          <button type="button" className="wr-orgb-row" aria-pressed={pick === 'departments'} onClick={() => setPick(pick === 'departments' ? null : 'departments')}>
            <span className="wr-orgb-row__name">Departments</span>
            <span className="wr-orgb-row__val">{departmentsWord(data.departments ?? [])}</span>
            <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
          </button>
        )}
      </Panel>

      {/* The panel beside the card shows only with something in it: a picked row, or fleets that need attention. Idle, the card runs full width. */}
      {(pick !== null || attention.length > 0) && <Panel id="org-baseline-side">
        {pick && pick !== 'attention' && pick !== 'fleets' && pick !== 'changes' && pick !== 'departments' ? (
          <RuleEditor key={`${pick}|${byType.get(pick)?.version ?? 0}`} type={pick} rule={byType.get(pick) ?? null} covered={cov.covered} fleets={fleets}
            windowDays={windowDays} start={data.setup} save={(r) => actions.save([r])} onClose={() => setPick(null)} onSaved={() => { setPick(null); router.refresh(); }} />
        ) : pick === 'departments' ? (
          <DepartmentsList departments={data.departments ?? []} windowDays={windowDays} />
        ) : pick === 'fleets' ? (
          <FleetsPanel eligible={cov.eligible} leftOut={cov.leftOut} actions={actions} onSaved={() => router.refresh()} />
        ) : pick === 'changes' ? (
          <ChangesPanel lines={lines} />
        ) : (
          <AttentionPanel attention={attention} covered={sum.covered} actions={actions} onRetried={() => router.refresh()} />
        )}
      </Panel>}
    </div>
  );
}

/** A left-out fleet still waiting (within the pending window) for its org rules to come off. */
function leftOutPending(leftOut: readonly string[], statuses: readonly BaselineStatus[], now: number): boolean {
  const out = new Set(leftOut);
  return statuses.some((s) => out.has(s.fleetId) && s.status === 'pending' && now - Date.parse(s.updatedAt) < PENDING_MS);
}

export const attentionWhat = (a: Attention) => (a.kind === 'remove' ? 'Couldn’t take org rules off' : a.kind === 'stale' ? 'Removal failed' : a.rules.map((t) => RULE_NAME[t]).join(', '));

/** "3 departments · 2 have rules". */
function departmentsWord(departments: readonly BaselineDepartment[]): string {
  const n = departments.length;
  if (!n) return 'No departments yet. Add them on People and fleets.';
  const k = departments.filter((d) => d.rules.some((r) => r.mode !== 'off')).length;
  return `${n} department${n === 1 ? '' : 's'} · ${k} ${k === 1 ? 'has' : 'have'} rules`;
}

/** The Departments row, opened: each department's rules in one line, with Manage rules (its Department rules page). */
function DepartmentsList({ departments, windowDays }: { departments: readonly BaselineDepartment[]; windowDays: OrgWindow }) {
  return (
    <div className="wr-orgb-side">
      <SideHead kick="Org baseline" title="Departments" />
      <p className="wr-orgb-hint">A department’s rules sit beside the org’s on its people’s fleets. The stricter rule applies.</p>
      {departments.length === 0 && <p className="wr-orgb-hint">No departments yet. Add them on People and fleets.</p>}
      {departments.map((d) => (
        <div key={d.id} className="wr-orgb-dept">
          <Tag tone="brand">{d.name}</Tag>
          <span className="wr-orgb-hint">{departmentLine(d.rules)}</span>
          <Link href={tabHref('controls', windowDays, { dept: d.id })} className="wr-btn wr-btn--secondary wr-btn--h32" aria-label={`Manage ${d.name} rules`}>Manage rules</Link>
        </div>
      ))}
    </div>
  );
}

function ChangeOneLine({ line }: { line: ChangeLine }) {
  const mounted = useMounted();
  return <>{[line.actor, line.text, line.applied !== null && `applied to ${line.applied} of ${line.of}`, when(line.createdAt, mounted)].filter(Boolean).join(' · ')}</>;
}

function SideHead({ kick, title }: { kick: string; title: string }) {
  return (
    <div>
      <div className="wr-orgb-kick">{kick}</div>
      <h2 className="wr-orgb-title">{title}</h2>
    </div>
  );
}

/** Retry for the fleets in Needs attention: one at a time, each fleet's refusal kept beside it. */
export function useRetry(retry: BaselineActions['retry'], onRetried: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const run = async (fleetId: string) => {
    setBusy(fleetId);
    // A rejected action (network drop, a deploy) must not leave every Retry disabled.
    const r = await retry(fleetId).catch(() => ({ ok: false as const, error: 'Couldn’t reach WhiteRoom. Try again.' }));
    setBusy(null);
    if (!r.ok) setErr((e) => ({ ...e, [fleetId]: r.error }));
    else { setErr((e) => { const { [fleetId]: _, ...rest } = e; void _; return rest; }); onRetried(); }
  };
  return { busy, err, run };
}

/** One fleet in Needs attention: what's wrong, the engine's reason, what to do, and Retry. */
export function AttentionRow({ a, what, reason = a.reason, retry }: { a: Attention; what: string; reason?: string; retry: ReturnType<typeof useRetry> }) {
  return (
    <div className="wr-orgb-attn">
      <div><b className="wr-org-mono">{a.fleetId}</b> · {what}</div>
      <div style={{ color: 'var(--tx2)' }}>{reason}</div>
      {a.next && <div className="wr-orgb-hint">{a.next}</div>}
      {retry.err[a.fleetId] && <div style={{ color: 'var(--warn)', fontSize: 'var(--fs-sm)' }}>{retry.err[a.fleetId]}</div>}
      {a.retry && (
        <div>
          {retry.busy === a.fleetId
            ? <span role="status" className="wr-orgb-hint">Checking {a.fleetId}…</span>
            : <Button size={32} onClick={() => retry.run(a.fleetId)} disabled={retry.busy !== null}>Retry</Button>}
        </div>
      )}
    </div>
  );
}

function AttentionPanel({ attention, covered, actions, onRetried }: { attention: Attention[]; covered: number; actions: BaselineActions; onRetried: () => void }) {
  const retry = useRetry(actions.retry, onRetried);
  return (
    <div className="wr-orgb-side">
      <SideHead kick="Org baseline" title={attention.length ? 'Needs attention' : 'Every fleet is up to date'} />
      {attention.length === 0 && <p className="wr-orgb-hint">{covered === 0 ? 'No fleet gets org rules right now.' : covered === 1 ? 'Your 1 fleet has every org rule.' : `All ${covered} fleets have every org rule.`}</p>}
      {attention.map((a) => <AttentionRow key={a.fleetId} a={a} what={attentionWhat(a)} retry={retry} />)}
      <p className="wr-orgb-hint">Pick a rule to change it. Before you choose Enforce, you’ll see what it would have done.</p>
    </div>
  );
}

function ChangesPanel({ lines }: { lines: ChangeLine[] }) {
  const mounted = useMounted();
  return (
    <div className="wr-orgb-side">
      <SideHead kick="Org baseline" title="Changes" />
      {lines.length === 0 && <p className="wr-orgb-hint">No changes yet.</p>}
      <div>
        {lines.slice(0, CHANGES_SHOWN).map((l) => (
          <div key={l.id} className="wr-orgb-change">
            <div style={{ fontWeight: 500 }}>{l.text}</div>
            <div className="wr-orgb-hint">{[l.actor, when(l.createdAt, mounted, true), l.applied !== null && `applied to ${l.applied} of ${fleetsWord(l.of)}`].filter(Boolean).join(' · ')}</div>
          </div>
        ))}
      </div>
      <p className="wr-orgb-hint">Each fleet’s own history shows these too.</p>
    </div>
  );
}

function FleetsPanel({ eligible, leftOut, actions, onSaved }: { eligible: string[]; leftOut: string[]; actions: BaselineActions; onSaved: () => void }) {
  const [out, setOut] = useState<Set<string>>(() => new Set(leftOut));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = !same([...out].sort(), [...leftOut].sort());
  const save = async () => {
    setBusy(true); setError(null);
    const r = await actions.exclude([...out]);
    setBusy(false);
    if (r.ok) onSaved(); else setError(r.error);
  };
  return (
    <div className="wr-orgb-side">
      <SideHead kick="Org baseline" title="Fleets" />
      <p className="wr-orgb-hint">Every fleet your members own, except Sandbox fleets. Leave one out and org rules come off it.</p>
      <FleetChecklist eligible={eligible} out={out} onChange={setOut} />
      <p className="wr-orgb-hint">{eligible.length - out.size} of {fleetsWord(eligible.length)}. {out.size} left out. A new fleet gets org rules as soon as it’s linked to a member.</p>
      {error && <Banner variant="error">{error}</Banner>}
      <div className="wr-orgb-actions">
        <Button variant="primary" size={36} onClick={save} disabled={!dirty} busy={busy} busyLabel="Saving…">Save</Button>
        <Button size={36} onClick={() => setOut(new Set(leftOut))} disabled={!dirty || busy}>Cancel</Button>
      </div>
    </div>
  );
}

function FleetChecklist({ eligible, out, onChange }: { eligible: string[]; out: Set<string>; onChange: (s: Set<string>) => void }) {
  return (
    <div role="group" aria-label="Fleets the baseline covers" className="wr-orgb-fleetlist">
      {eligible.map((f) => (
        <label key={f}>
          <input type="checkbox" checked={!out.has(f)} onChange={() => { const n = new Set(out); if (n.has(f)) n.delete(f); else n.add(f); onChange(n); }} />
          <span className="wr-org-mono">{f}</span>
        </label>
      ))}
    </div>
  );
}

// ── The editor ──────────────────────────────────────────────────────

interface Draft { mode: OrgRuleMode; response: OrgRuleResponse | null; alsoNotify: boolean; params: Record<string, unknown> }

/** A department's rule beside the org's (department managers MVP §3.2): its name and the org's rule of the kind. */
export interface DeptScope { name: string; org: OrgRule | null }

/**
 * An org rule's editor, or (`dept`) a department rule's: the org's rule read
 * only on top, the department's below, Off until set (Off takes it away),
 * stricter only. The same Watch-first and confirm flows either way.
 */
export function RuleEditor({ type, rule, covered, fleets, windowDays, start, dept, save: send, onClose, onSaved }: {
  type: OrgRuleType;
  rule: OrgRule | null;
  covered: string[];
  fleets: readonly SnapshotFleet[];
  windowDays: OrgWindow;
  /** Starting values for a rule not set yet. */
  start?: BaselineStart;
  dept?: DeptScope;
  save: (rule: Record<string, unknown>) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(() => {
    if (rule) return snapOf(rule);
    const params = starterParams(start?.models ?? [], startingCap(start?.busiestDayUsd ?? null))[type];
    return dept ? { mode: 'off', response: null, alsoNotify: false, params: deptStartParams(type, dept.org, params) } : { mode: 'watch', response: null, alsoNotify: false, params };
  });
  const [confirm, setConfirm] = useState<'enforce' | 'weaker' | 'off' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resp = responseOf({ ruleType: type, response: d.response });
  const dirty = rule ? !same(d, snapOf(rule)) : !dept || d.mode !== 'off';
  // A department's Off takes its rule away: nothing to check.
  const problem = !dept ? paramsProblem(type, d.params) : d.mode === 'off' ? null : deptRuleProblem(type, dept.org, d.params);
  const removing = !!dept && !!rule && d.mode === 'off';
  const orgModels = dept?.org && dept.org.mode !== 'off' && type === 'model_allowlist' && Array.isArray(dept.org.params.allowedModels) ? dept.org.params.allowedModels as string[] : undefined;
  const byFleet = rule ? caughtByFleet(rule, fleets, covered) : covered.map((fleetId) => ({ fleetId, n: 0 }));
  const shown = byFleet.slice(0, 6);
  const rest = byFleet.slice(6);
  const restN = rest.reduce((t, x) => t + x.n, 0);
  const max = Math.max(1, ...byFleet.map((x) => x.n));
  const verb = rule ? caughtVerb(rule) : caughtVerb({ mode: 'watch', ruleType: type, response: d.response });
  const name = RULE_NAME[type];
  const weaker = !removing && !!rule && isWeaker(type, snapOf(rule), d);
  const enf = confirm === 'enforce'
    ? enforceConfirm(dept ? `${dept.name} ${name}` : name, resp, covered.length, byFleet, windowDays, { wasOff: !rule || rule.mode === 'off', paramsEdited: !!rule && !same(d.params, rule.params), weaker })
    : null;
  const weak = confirm === 'weaker' ? weakerConfirm(name, covered.length, dept?.name) : confirm === 'off' && dept ? offConfirm(dept.name, name, covered.length) : null;

  const commit = async () => {
    setBusy(true); setError(null);
    const r = await send(removing
      ? { ruleType: type, version: rule!.version, remove: true }
      : { ruleType: type, version: rule?.version ?? null, mode: d.mode, response: d.mode === 'enforce' ? d.response ?? resp : d.response, alsoNotify: d.mode === 'enforce' && resp === 'block' ? d.alsoNotify : false, params: d.params });
    setBusy(false); setConfirm(null);
    if (r.ok) onSaved(); else setError(r.error);
  };
  const save = () => {
    if (removing) return setConfirm('off');
    // Watch → Enforce asks first; a change that's also looser says so in the same dialog.
    if (d.mode === 'enforce' && rule?.mode !== 'enforce') return setConfirm('enforce');
    if (weaker) return setConfirm('weaker');
    void commit();
  };
  const fields = !dept || d.mode !== 'off';

  return (
    <div className="wr-orgb-side">
      <SideHead kick={dept ? `Department rule · ${dept.name}` : `Org rule · ${RULE_CAT[type]}`} title={name} />
      {dept && (
        <div>
          <div className="wr-orgb-flabel">Org rule</div>
          <div className="wr-orgb-ro">{dept.org ? <><ModeTag rule={dept.org} /> {dept.org.mode !== 'off' && valueLine(type, dept.org.params)}</> : 'Not set'}</div>
        </div>
      )}
      {dept && <div className="wr-orgb-flabel" style={{ marginBottom: -8 }}>{dept.name} rule</div>}
      <SegmentedControl<OrgRuleMode> label="Mode" size={34} value={d.mode} onChange={(mode) => setD({ ...d, mode })}
        options={[{ value: 'off', label: 'Off' }, { value: 'watch', label: 'Watch' }, { value: 'enforce', label: 'Enforce' }]} />
      {dept && d.mode === 'off' && <p className="wr-orgb-hint" style={{ margin: 0 }}>{rule ? `${possessive(dept.name)} rule comes off. The org rule still applies.` : `No ${dept.name} rule. The org rule still applies.`}</p>}
      {d.mode === 'enforce' && (
        <label className="wr-orgb-field">
          <span>When enforced</span>
          <select className="wr-orgb-input" value={resp} onChange={(e) => setD({ ...d, response: e.target.value as OrgRuleResponse })}>
            {allowedResponses(type).map((v) => <option key={v} value={v}>{RESPONSE_LABEL[v]}</option>)}
          </select>
        </label>
      )}
      {d.mode === 'enforce' && resp === 'block' && (
        <label className="wr-orgb-check">
          <input type="checkbox" checked={d.alsoNotify} onChange={(e) => setD({ ...d, alsoNotify: e.target.checked })} /> Also alert
        </label>
      )}
      {fields && <RuleFields type={type} params={d.params} choices={orgModels} onChange={(params) => setD({ ...d, params })} />}
      {!dept && !rule && type === 'spend_cap' && <p className="wr-orgb-hint" style={{ margin: 0 }}>{capHint(start?.busiestDayUsd ?? null)}</p>}
      {!dept && !rule && type === 'model_allowlist' && <p className="wr-orgb-hint" style={{ margin: 0 }}>{modelsHint(start?.models ?? null)}</p>}
      {problem && <p className="wr-orgb-hint" style={{ color: 'var(--warn)' }}>{problem}</p>}

      <div>
        <div className="wr-orgb-flabel">{verb}, by fleet · {WINDOW_LABEL[windowDays]}</div>
        {rule && !same(d.params, rule.params) && <p className="wr-orgb-hint" style={{ color: 'var(--warn)', margin: '2px 0 4px' }}>These are for the current settings.</p>}
        {!rule && <p className="wr-orgb-hint" style={{ margin: '2px 0 4px' }}>Nothing yet: this rule isn’t on any fleet.</p>}
        {rule && shown.map((x) => (
          <div key={x.fleetId} className="wr-orgb-bf">
            <span className="wr-org-mono">{x.fleetId}</span>
            <MeterBar value={x.n} max={max} label={`${x.fleetId}, ${verb.toLowerCase()}`} format={fmtCount} interactive={false} />
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.n ? fmtCount(x.n) : '—'}</span>
          </div>
        ))}
        {rule && rest.length > 0 && <p className="wr-orgb-hint" style={{ marginTop: 6 }}>The other {fleetsWord(rest.length)}: {restN ? fmtCount(restN) : 'none'}</p>}
      </div>

      {error && <Banner variant="error">{error}</Banner>}
      <div className="wr-orgb-actions">
        <Button variant="primary" size={36} onClick={save} disabled={!dirty || !!problem} busy={busy && !confirm} busyLabel="Saving…">Save for {fleetsWord(covered.length)}</Button>
        <Button size={36} onClick={onClose} disabled={busy}>Cancel</Button>
      </div>

      <ConfirmDialog open={!!enf} tone="neutral" title={enf?.title ?? ''} body={enf?.body ?? ''} confirmLabel="Enforce" cancelLabel="Keep watching" busy={busy}
        onConfirm={commit} onCancel={() => { setConfirm(null); setD({ ...d, mode: rule?.mode === 'off' ? 'off' : 'watch' }); }} />
      <ConfirmDialog open={!!weak} tone="neutral" title={weak?.title ?? ''} body={weak?.body ?? ''} confirmLabel={confirm === 'off' ? 'Turn it off' : 'Make it weaker'} busy={busy}
        onConfirm={commit} onCancel={() => setConfirm(null)} />
    </div>
  );
}

/**
 * A rule's values: allowlist chips, the cap, keywords and markers, the loop
 * and block counts. `choices`: a department's allowlist, picked from the org's
 * models.
 */
function RuleFields({ type, params, onChange, setup = false, choices }: {
  type: OrgRuleType; params: Record<string, unknown>; onChange: (p: Record<string, unknown>) => void; setup?: boolean; choices?: readonly string[];
}) {
  const [typed, setTyped] = useState('');
  const set = (p: Record<string, unknown>) => onChange({ ...params, ...p });
  const listOf = (k: string) => (Array.isArray(params[k]) ? (params[k] as string[]) : []);
  const numberInput = (k: string, label: string, width = 90) => (
    <input type="number" className="wr-orgb-input" aria-label={label} style={{ width }} min={1} step={1}
      value={typeof params[k] === 'number' && Number.isFinite(params[k]) ? String(params[k]) : ''}
      onChange={(e) => set({ [k]: e.target.value === '' ? NaN : Number(e.target.value) })} />
  );
  if (type === 'model_allowlist' && choices) {
    const models = listOf('allowedModels');
    return (
      <fieldset className="wr-orgb-field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="wr-orgb-flabel">Allows only</legend>
        {choices.map((m) => (
          <label key={m} className="wr-orgb-check">
            <input type="checkbox" checked={models.includes(m)} onChange={() => set({ allowedModels: models.includes(m) ? models.filter((x) => x !== m) : [...models, m] })} />
            <span className="wr-org-mono">{m}</span>
          </label>
        ))}
        <p className="wr-orgb-hint" style={{ margin: 0 }}>Pick from the org’s {choices.length} models. Calls must pass both lists.</p>
      </fieldset>
    );
  }
  if (type === 'model_allowlist') {
    const models = listOf('allowedModels');
    const add = () => { const m = typed.trim(); if (m && !models.includes(m) && m.length <= 128) set({ allowedModels: [...models, m] }); setTyped(''); };
    return (
      <div className="wr-orgb-field">
        {!setup && <span>Allowed models</span>}
        {models.length > 0 && <div className="wr-orgb-chips">{models.map((m) => <Chip key={m} label={m} onRemove={() => set({ allowedModels: models.filter((x) => x !== m) })} />)}</div>}
        <div className="wr-orgb-addrow">
          <input className="wr-orgb-input" aria-label="Add a model" placeholder="Model ID or deployment name" value={typed} maxLength={128}
            onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <Button size={32} onClick={add} disabled={!typed.trim()}>Add</Button>
        </div>
      </div>
    );
  }
  if (type === 'spend_cap') {
    return (
      <div className="wr-orgb-field">
        {!setup && <span>Per agent, per day (UTC)</span>}
        {params.unit === 'tokens'
          ? <div className="wr-orgb-addrow" style={{ alignItems: 'center' }}>{numberInput('dailyCap', 'Tokens per agent per day', 130)} <span>tokens</span></div>
          : <div className="wr-orgb-addrow" style={{ alignItems: 'center' }}>$ {numberInput('dailyCap', 'Dollars per agent per day', 110)} {setup && <span>per agent per day</span>}</div>}
        {!setup && params.unit !== 'tokens' && <p className="wr-orgb-hint" style={{ margin: 0 }}>Counted at ${BLENDED_USD_PER_M} per million tokens. A fleet can set a lower cap, not a higher one.</p>}
      </div>
    );
  }
  if (type === 'keyword') {
    const words = listOf('keywords');
    const repeat = words.some((w) => w.toLowerCase() === typed.trim().toLowerCase());
    const add = () => { const k = typed.trim(); if (k && !repeat && keywordFits(words)) set({ keywords: [...words, k] }); setTyped(''); };
    return (
      <div className="wr-orgb-field">
        {!setup && <span>Words and markers · looks in incoming data</span>}
        {words.length > 0 && (
          <div className="wr-orgb-chips">
            {words.map((k, i) => {
              const remove = () => set({ keywords: words.filter((_, j) => j !== i) });
              return isMarker(k) ? <MarkerChip key={k} code={k} onRemove={remove} /> : <Chip key={k} label={`“${k}”`} removeLabel={`Remove ${k}`} onRemove={remove} />;
            })}
          </div>
        )}
        <div className="wr-orgb-addrow">
          <input className="wr-orgb-input" aria-label="Keyword or phrase" placeholder="Client names, deal codenames…" value={typed} maxLength={KEYWORD_MAX_CHARS}
            onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <Button size={32} onClick={add} disabled={!typed.trim() || repeat || !keywordFits(words)}>Add</Button>
        </div>
        <button type="button" className="wr-orgb-link" onClick={() => set({ keywords: [...words, newMarker()] })} disabled={!keywordFits(words)}>+ Add a marker</button>
        {!keywordFits(words) && <p className="wr-orgb-hint" style={{ margin: 0 }}>A rule holds up to {KEYWORD_MAX} keywords. Remove one to add another.</p>}
        {!setup && <p className="wr-orgb-hint" style={{ margin: 0 }}>Fleet owners can see this list.</p>}
      </div>
    );
  }
  if (type === 'loop_breaker') {
    return <div className="wr-orgb-addrow wr-orgb-field" style={{ alignItems: 'center', flexDirection: 'row' }}>Same call {numberInput('threshold', 'Same call, times in a run', 80)} times in a run</div>;
  }
  return <div className="wr-orgb-addrow wr-orgb-field" style={{ alignItems: 'center', flexDirection: 'row' }}>{numberInput('threshold', 'Blocks in a row, in a run', 80)} blocks in a row, then pause the agent</div>;
}

// ── Set up baseline ─────────────────────────────────────────────────

function modelsHint(models: string[] | null): string {
  return models === null ? 'Couldn’t read the models your agents used. Add the ones you approve.'
    : models.length === 0 ? `Your agents haven’t called a model in the last ${ORG_MODELS_DAYS} days. Add the ones you approve.`
    : `Models used in the last ${ORG_MODELS_DAYS} days. Remove any you don’t approve.`;
}

export function SetupSheet({ open, onClose, start: initial, eligible, excluded, actions, onDone }: {
  open: boolean;
  onClose: () => void;
  start?: BaselineStart;
  eligible: string[];
  excluded: string[];
  actions: BaselineActions;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const models = initial?.models ?? null;
  const busiest = initial?.busiestDayUsd ?? null;
  const [params, setParams] = useState(() => starterParams(models ?? [], startingCap(busiest)));
  const [on, setOn] = useState<Record<OrgRuleType, boolean>>({ model_allowlist: true, spend_cap: true, keyword: true, loop_breaker: true, block_streak: true });
  const [out, setOut] = useState<Set<string>>(() => new Set(excluded));
  const [change, setChange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The rules saved, the fleets to leave out not yet: Start only retries the second step.
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const covered = eligible.length - out.size;
  const chosen = ORG_RULE_TYPES.filter((t) => on[t]);
  const problem = chosen.map((t) => paramsProblem(t, params[t])).find(Boolean) ?? null;
  const leaveOut = !same([...out].sort(), [...excluded].sort());
  // Rules first, then the fleets left out: a failed second step is said, never left half done in silence.
  const start = async () => {
    setBusy(true); setError(null);
    if (!saved) {
      const r = await actions.save(chosen.map((t) => ({ ruleType: t, version: null, mode: 'watch', response: null, alsoNotify: false, params: params[t] })));
      if (!r.ok) { setBusy(false); setError(r.error); return; }
      setSaved(true);
    }
    if (leaveOut) {
      const r = await actions.exclude([...out]);
      if (!r.ok) { setBusy(false); setError(`Rules saved, but the fleets you chose aren’t left out yet: ${r.error}`); return; }
    }
    setBusy(false);
    onClose(); onDone();
  };
  const close = () => { onClose(); if (saved) onDone(); };
  const row = (t: OrgRuleType, body: React.ReactNode) => (
    <div className="wr-orgb-srow" key={t}>
      <label className="wr-orgb-srow__top">
        <input type="checkbox" checked={on[t]} disabled={saved} onChange={(e) => setOn({ ...on, [t]: e.target.checked })} />
        <b>{RULE_NAME[t]}</b>
      </label>
      {on[t] && body}
    </div>
  );
  const fields = (t: OrgRuleType) => <RuleFields type={t} setup params={params[t]} onChange={(p) => setParams({ ...params, [t]: p })} />;

  return (
    <dialog ref={ref} className="wr-orgb-sheet" aria-labelledby="orgb-sheet-title" onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}
      onClick={(e) => { if (e.target === ref.current && !busy) close(); }}>
      <div className="wr-orgb-sheet__body">
        <div>
          <div className="wr-orgb-kick">Org baseline</div>
          <h2 id="orgb-sheet-title" className="wr-orgb-title" style={{ fontSize: 'var(--fs-xl)' }}>Rules every fleet starts with</h2>
          <p className="wr-orgb-hint" style={{ margin: '6px 0 0' }}>All start in Watch: nothing is blocked until you choose Enforce.</p>
        </div>
        {row('model_allowlist', <>
          {fields('model_allowlist')}
          <p className="wr-orgb-hint" style={{ margin: 0 }}>{modelsHint(models)}</p>
        </>)}
        {row('spend_cap', <>
          {fields('spend_cap')}
          <p className="wr-orgb-hint" style={{ margin: 0 }}>{capHint(busiest)}</p>
        </>)}
        {row('keyword', fields('keyword'))}
        {row('loop_breaker', fields('loop_breaker'))}
        {row('block_streak', fields('block_streak'))}
        <div className="wr-orgb-srow">
          <div className="wr-orgb-srow__top"><b>Fleets</b></div>
          <div>
            {covered} of {fleetsWord(eligible.length)}. {out.size} left out.{' '}
            <button type="button" className="wr-orgb-link" aria-expanded={change} onClick={() => setChange(!change)}>{change ? 'Done' : 'Change'}</button>
          </div>
          {change && <FleetChecklist eligible={eligible} out={out} onChange={setOut} />}
          <p className="wr-orgb-hint" style={{ margin: 0 }}>Sandbox fleets never get org rules.</p>
        </div>
        {problem && <p className="wr-orgb-hint" style={{ color: 'var(--warn)', margin: 0 }}>{problem}</p>}
        {error && <Banner variant="error">{error}</Banner>}
      </div>
      <div className="wr-orgb-sheet__foot">
        <Button variant="primary" size={44} onClick={start} disabled={chosen.length === 0 || covered === 0 || !!problem} busy={busy} busyLabel="Starting…">
          {saved ? `Leave out ${fleetsWord(out.size)}` : `Start watching in ${fleetsWord(covered)}`}
        </Button>
        <Button size={44} onClick={close} disabled={busy}>{saved ? 'Close' : 'Cancel'}</Button>
      </div>
    </dialog>
  );
}

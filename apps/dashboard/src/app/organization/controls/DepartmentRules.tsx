'use client';

// A department's rules page (department managers MVP spec Rev 1.1, §3.1,
// §3.2): the department manager's Controls, and what an org owner or admin
// opens from the Org baseline card's Departments row with Manage rules.
// Tiles for the department's fleets with Needs attention and Retry; one row
// per kind with the org's rule and the department's side by side; the editor
// beside it is the org card's, in its department form. Behind
// WR_ORG_DEPARTMENTS. The poll and Retry are the department's own actions,
// limited to its fleets, and stop for a manager whose mark has gone.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, StatCard, Tag } from '@whiteroom/ui';
import { fmtCount } from '@/lib/format';
import { readDepartmentBaselineStatus, retryDepartmentBaselineFleet, saveDepartmentBaseline } from '@/lib/org-baseline-actions';
import {
  caughtByFleet, coverage, departmentRulesByFleet, needsAttention, responseOf, RULE_NAME, shortValue, summarize, type Attention, type BaselineData,
} from '@/lib/org-baseline-card-view';
import { isOrgRuleType, ORG_RULE_TYPES, type OrgRuleType } from '@/lib/org-baseline-params';
import { tabHref } from '@/lib/org-console';
import type { OrgRule } from '@/lib/org-rules-model';
import type { SnapshotFleet } from '@/lib/org-snapshot';
import type { OrgWindow } from '@/lib/org-window';
import { AlertTile, WINDOW_LABEL } from '../shared';
import { AttentionRow, attentionWhat, fleetsWord, ModeTag, RuleEditor, useLiveStatuses, useRetry } from './OrgBaseline';

/** The server actions, swappable in previews and tests. */
export interface DepartmentRuleActions {
  save: typeof saveDepartmentBaseline;
  status: typeof readDepartmentBaselineStatus;
  retry: typeof retryDepartmentBaselineFleet;
}
const ACTIONS: DepartmentRuleActions = { save: saveDepartmentBaseline, status: readDepartmentBaselineStatus, retry: retryDepartmentBaselineFleet };

const VIEWER: Record<'owner' | 'admin' | 'manager', string> = { owner: 'You are the org owner', admin: 'You are an org admin', manager: 'Department manager' };

function Side({ rule, still }: { rule: OrgRule | undefined; still?: string[] }) {
  if (rule) return <><ModeTag rule={rule} />{rule.mode !== 'off' && <span>{shortValue(rule.ruleType, rule.params)}</span>}</>;
  return <span>Not set{still?.length ? ` · still on ${still.join(', ')}` : ''}</span>;
}

export function DepartmentRules({ data, departmentId, viewer, fleets, fleetIds, windowDays, actions = ACTIONS }: {
  data: BaselineData;
  departmentId: string;
  /** Why this viewer may edit these rules: shown in the header. A manager has no way back to the org's Controls. */
  viewer: 'owner' | 'admin' | 'manager';
  /** The snapshot's fleets (what each rule did in the window). */
  fleets: readonly SnapshotFleet[];
  /** The fleets the console lists for this viewer. */
  fleetIds: readonly string[];
  windowDays: OrgWindow;
  actions?: DepartmentRuleActions;
}) {
  const router = useRouter();
  const [pick, setPick] = useState<OrgRuleType | null>(null);
  /** This page's last save: what its progress line says, until the page is left. */
  const [last, setLast] = useState<{ removal: boolean } | null>(null);
  const dept = data.departments?.find((d) => d.id === departmentId);
  const bound = useMemo(() => ({ status: () => actions.status(departmentId), retry: (f: unknown) => actions.retry(departmentId, f) }), [actions, departmentId]);
  // The department's fleets: its people's, covered by the baseline.
  const covered = useMemo(() => coverage(fleetIds, data.excluded).covered.filter((f) => data.fleetDepartment?.[f] === departmentId), [fleetIds, data, departmentId]);
  const cov = { eligible: covered, covered, leftOut: [] };
  const byFleet = useMemo(() => departmentRulesByFleet(data), [data]);
  const live = useLiveStatuses(data, (st, at) => summarize(cov, data.rules, st, at, byFleet).pending > 0, bound.status);
  const retry = useRetry(bound.retry, () => router.refresh());
  const now = Date.parse(live.readAt);
  const sum = summarize(cov, data.rules, live.statuses, now, byFleet);
  const attention = needsAttention(cov, data.rules, live.statuses, now, byFleet);
  const back = tabHref('controls', windowDays);

  if (!dept) {
    return (
      <Panel title="Department rules">
        <p className="wr-orgb-hint" style={{ marginTop: 0 }}>That department no longer exists.</p>
        {viewer !== 'manager' && <Link href={back} className="wr-btn wr-btn--secondary wr-btn--h36">Back to org Controls</Link>}
      </Panel>
    );
  }
  const org = new Map(data.rules.map((r) => [r.ruleType, r]));
  const mine = new Map(dept.rules.map((r) => [r.ruleType, r]));
  const n = covered.length;

  // The department's removed rules, by id (its saves keep each rule's id): a fleet whose engine still has one shows Removal failed.
  // Matched on the department's id, so its saves still count after a rename.
  const removed = new Map(data.changes.flatMap((e) => (e.kind === 'save' && e.departmentId === dept.id
    ? e.changes.flatMap((c) => (!c.after && c.ruleId && isOrgRuleType(c.ruleType) ? [[c.ruleId, c.ruleType] as const] : []))
    : [])));
  const statusOf = new Map(live.statuses.map((s) => [s.fleetId, s]));
  const stillOn = (f: string) => (statusOf.get(f)?.on ?? []).filter((id) => removed.has(id));
  const stillOnOf = (t: OrgRuleType) => covered.filter((f) => stillOn(f).some((id) => removed.get(id) === t));
  const stale = covered.filter((f) => stillOn(f).length > 0);
  const reasonOf = (a: Attention) => (a.kind === 'stale' && stillOn(a.fleetId).length
    ? [`The old ${dept.name} rule is still on this fleet.`, statusOf.get(a.fleetId)?.error].filter(Boolean).join(' ')
    : a.reason);

  const progress = sum.pending > 0
    ? last ? `${last.removal ? 'Removing from' : 'Adding to'} ${n - sum.pending} of ${fleetsWord(n)}…` : `Updating ${sum.pending} of ${fleetsWord(n)}…`
    : !last ? null
    : last.removal
      ? stale.length ? `Removed from ${n - stale.length} of ${fleetsWord(n)}. ${stale.join(', ')} still ${stale.length === 1 ? 'has' : 'have'} the old rule.` : `Removed from all ${fleetsWord(n)}.`
      : sum.attention ? `Added to ${sum.full} of ${fleetsWord(n)}. ${sum.attention} need${sum.attention === 1 ? 's' : ''} attention.` : `Added to all ${fleetsWord(n)}.`;

  // What the rules on these fleets (the org's and the department's) did in the window.
  let blocked = 0;
  let would = 0;
  for (const r of [...data.rules, ...dept.rules]) {
    const caught = caughtByFleet(r, fleets, covered).reduce((t, x) => t + x.n, 0);
    if (r.mode === 'enforce' && responseOf(r) !== 'notify') blocked += caught;
    else if (r.mode === 'watch') would += caught;
  }
  const winLabel = WINDOW_LABEL[windowDays];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>
          {dept.name} · {VIEWER[viewer]} · {dept.people} {dept.people === 1 ? 'person' : 'people'} · {fleetsWord(n)}
        </p>
        {viewer !== 'manager' && <Link href={back} className="wr-btn wr-btn--secondary wr-btn--h36">Back to org Controls</Link>}
      </div>
      {live.denied && <p role="alert" style={{ margin: 0, color: 'var(--warn)' }}>{live.denied}</p>}
      <Panel title={`Fleets in ${dept.name}`} actions={<span className="wr-orgb-cap">{winLabel}</span>} bodyPadding={0}>
        <section aria-label={`Fleets in ${dept.name}`} className="wr-org-strip wr-org-strip--4 wr-orgb-tiles">
          <StatCard variant="card" label="Fully applied" value={`${sum.full} of ${n}`} sub={sum.pending > 0 ? `${sum.pending} updating` : [sum.partly > 0 && `${sum.partly} partly`, sum.notAdded > 0 && `${sum.notAdded} not added`].filter(Boolean).join(' · ') || 'Every rule on'} />
          {attention.length > 0
            ? <AlertTile label="Needs attention" value={String(attention.length)} sub={attention.length === 1 ? `${attention[0].fleetId} · ${attentionWhat(attention[0])}` : `${attention.length} fleets to check`} action="Listed below" onClick={() => document.getElementById('dept-attention')?.focus()} />
            : <StatCard variant="card" label="Needs attention" value="None" sub="Every fleet is up to date" />}
          <StatCard variant="card" label="Blocked" value={fmtCount(blocked)} sub={winLabel} />
          <StatCard variant="card" label="Would have blocked" value={fmtCount(would)} sub={`Watch rules · ${winLabel}`} />
        </section>
        {attention.length > 0 && (
          <div id="dept-attention" tabIndex={-1} className="wr-orgb-side" style={{ padding: '0 20px 16px' }}>
            <div className="wr-orgb-flabel">Needs attention</div>
            {attention.map((a) => (
              <AttentionRow key={a.fleetId} a={a} what={a.kind === 'stale' ? 'Removal failed' : attentionWhat(a)} reason={reasonOf(a)} retry={retry} />
            ))}
          </div>
        )}
      </Panel>
      <div className="wr-org-cols wr-org-cols--top">
        <Panel title="Department rules" actions={<span className="wr-orgb-cap">The stricter rule applies.</span>} bodyPadding={0}>
          {progress && <div role="status" className="wr-orgb-hint wr-orgb-adding">{progress}</div>}
          {ORG_RULE_TYPES.map((t) => (
            <button key={t} type="button" className="wr-orgb-row" aria-pressed={pick === t} onClick={() => setPick(pick === t ? null : t)}>
              <span className="wr-orgb-row__name">{RULE_NAME[t]}</span>
              <span className="wr-orgb-row__val wr-orgb-pair" style={{ whiteSpace: 'normal' }}>
                <span><Tag tone="org">Org</Tag><Side rule={org.get(t)} /></span>
                <span><Tag tone="brand">{dept.name}</Tag><Side rule={mine.get(t)} still={stillOnOf(t)} /></span>
              </span>
              <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
            </button>
          ))}
        </Panel>
        <Panel id="department-rules-side">
          {pick ? (
            <RuleEditor key={`${pick}|${mine.get(pick)?.version ?? 0}`} type={pick} rule={mine.get(pick) ?? null} covered={covered} fleets={fleets} windowDays={windowDays}
              start={data.setup} dept={{ name: dept.name, org: org.get(pick) ?? null }}
              save={async (r) => {
                const out = await actions.save(dept.id, [r]);
                if (out.ok) setLast({ removal: r.remove === true });
                return out;
              }}
              onClose={() => setPick(null)} onSaved={() => { setPick(null); router.refresh(); }} />
          ) : (
            <div className="wr-orgb-side">
              <div>
                <div className="wr-orgb-kick">Department rules · {dept.name}</div>
                <h2 className="wr-orgb-title">Pick a rule to change it</h2>
              </div>
              <p className="wr-orgb-hint" style={{ margin: 0 }}>{dept.name} can add rules stricter than the org’s, never looser. They sit beside the org’s rules on {fleetsWord(n)}.</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

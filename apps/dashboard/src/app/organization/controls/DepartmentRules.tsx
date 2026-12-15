'use client';

// A department's rules page (department managers MVP spec Rev 1.1, §3.1,
// §3.2): opened from the Org baseline card's Departments row with Manage rules.
// One row per kind with the org's rule and the department's side by side; the
// editor beside it is the org card's, in its department form. In M2 only org
// owners and admins reach it, behind WR_ORG_DEPARTMENTS; the department's
// manager gets the same page with M3.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, Tag } from '@whiteroom/ui';
import { readOrgBaselineStatus, saveDepartmentBaseline } from '@/lib/org-baseline-actions';
import { coverage, departmentRulesByFleet, RULE_NAME, shortValue, summarize, type BaselineData } from '@/lib/org-baseline-card-view';
import { ORG_RULE_TYPES, type OrgRuleType } from '@/lib/org-baseline-params';
import { tabHref } from '@/lib/org-console';
import type { OrgRule } from '@/lib/org-rules-model';
import type { SnapshotFleet } from '@/lib/org-snapshot';
import type { OrgWindow } from '@/lib/org-window';
import { fleetsWord, ModeTag, RuleEditor, useLiveStatuses } from './OrgBaseline';

/** The server actions, swappable in previews and tests. */
export interface DepartmentRuleActions {
  save: typeof saveDepartmentBaseline;
  status: typeof readOrgBaselineStatus;
}
const ACTIONS: DepartmentRuleActions = { save: saveDepartmentBaseline, status: readOrgBaselineStatus };

function Side({ rule }: { rule: OrgRule | undefined }) {
  return rule ? <><ModeTag rule={rule} />{rule.mode !== 'off' && <span>{shortValue(rule.ruleType, rule.params)}</span>}</> : <span>Not set</span>;
}

export function DepartmentRules({ data, departmentId, viewer, fleets, fleetIds, windowDays, actions = ACTIONS }: {
  data: BaselineData;
  departmentId: string;
  /** Why this viewer may edit these rules: shown in the header. */
  viewer: 'owner' | 'admin';
  /** The snapshot's fleets (what each rule did in the window). */
  fleets: readonly SnapshotFleet[];
  /** The org's fleets as the console lists them. */
  fleetIds: readonly string[];
  windowDays: OrgWindow;
  actions?: DepartmentRuleActions;
}) {
  const router = useRouter();
  const [pick, setPick] = useState<OrgRuleType | null>(null);
  const dept = data.departments?.find((d) => d.id === departmentId);
  // The department's fleets: its people's, covered by the baseline.
  const covered = useMemo(() => coverage(fleetIds, data.excluded).covered.filter((f) => data.fleetDepartment?.[f] === departmentId), [fleetIds, data, departmentId]);
  const cov = { eligible: covered, covered, leftOut: [] };
  const byFleet = useMemo(() => departmentRulesByFleet(data), [data]);
  const live = useLiveStatuses(data, (st, at) => summarize(cov, data.rules, st, at, byFleet).pending > 0, actions.status);
  const sum = summarize(cov, data.rules, live.statuses, Date.parse(live.readAt), byFleet);
  const back = tabHref('controls', windowDays);

  if (!dept) {
    return (
      <Panel title="Department rules">
        <p className="wr-orgb-hint" style={{ marginTop: 0 }}>That department no longer exists.</p>
        <Link href={back} className="wr-btn wr-btn--secondary wr-btn--h36">Back to org Controls</Link>
      </Panel>
    );
  }
  const org = new Map(data.rules.map((r) => [r.ruleType, r]));
  const mine = new Map(dept.rules.map((r) => [r.ruleType, r]));
  const progress = sum.pending > 0 ? `Updating ${sum.pending} of ${fleetsWord(covered.length)}…`
    : sum.attention > 0 ? `Added to ${sum.full} of ${fleetsWord(covered.length)}. ${sum.attention} need${sum.attention === 1 ? 's' : ''} attention: Retry from org Controls.`
    : null;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <p style={{ margin: 0, color: 'var(--tx2)', fontSize: 'var(--fs-md)' }}>
          {dept.name} · {viewer === 'owner' ? 'You are the org owner' : 'You are an org admin'} · {dept.people} {dept.people === 1 ? 'person' : 'people'} · {fleetsWord(covered.length)}
        </p>
        <Link href={back} className="wr-btn wr-btn--secondary wr-btn--h36">Back to org Controls</Link>
      </div>
      <div className="wr-org-cols wr-org-cols--top">
        <Panel title="Department rules" actions={<span className="wr-orgb-cap">The stricter rule applies.</span>} bodyPadding={0}>
          {progress && <div role="status" className="wr-orgb-hint wr-orgb-adding">{progress}</div>}
          {ORG_RULE_TYPES.map((t) => (
            <button key={t} type="button" className="wr-orgb-row" aria-pressed={pick === t} onClick={() => setPick(pick === t ? null : t)}>
              <span className="wr-orgb-row__name">{RULE_NAME[t]}</span>
              <span className="wr-orgb-row__val wr-orgb-pair" style={{ whiteSpace: 'normal' }}>
                <span><Tag tone="org">Org</Tag><Side rule={org.get(t)} /></span>
                <span><Tag tone="brand">{dept.name}</Tag><Side rule={mine.get(t)} /></span>
              </span>
              <span className="wr-orgb-row__chev" aria-hidden="true">›</span>
            </button>
          ))}
        </Panel>
        <Panel id="department-rules-side">
          {pick ? (
            <RuleEditor key={`${pick}|${mine.get(pick)?.version ?? 0}`} type={pick} rule={mine.get(pick) ?? null} covered={covered} fleets={fleets} windowDays={windowDays}
              start={data.setup} dept={{ name: dept.name, org: org.get(pick) ?? null }} save={(r) => actions.save(dept.id, [r])}
              onClose={() => setPick(null)} onSaved={() => { setPick(null); router.refresh(); }} />
          ) : (
            <div className="wr-orgb-side">
              <div>
                <div className="wr-orgb-kick">Department rules · {dept.name}</div>
                <h2 className="wr-orgb-title">Pick a rule to change it</h2>
              </div>
              <p className="wr-orgb-hint" style={{ margin: 0 }}>{dept.name} can add rules stricter than the org’s, never looser. They sit beside the org’s rules on {fleetsWord(covered.length)}.</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

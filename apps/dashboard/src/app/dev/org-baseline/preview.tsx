'use client';

import { ControlsTab } from '@/app/organization/controls/ControlsTab';
import type { BaselineActions } from '@/app/organization/controls/OrgBaseline';
import { DepartmentRules, type DepartmentRuleActions } from '@/app/organization/controls/DepartmentRules';
import type { OrgTabData } from '@/app/organization/shared';
import type { OrgFleetRow } from '@/lib/organizations';
import type { SnapshotControl, SnapshotFleet } from '@/lib/org-snapshot';
import type { BaselineData, BaselineStatus } from '@/lib/org-baseline-card-view';
import type { OrgRule } from '@/lib/org-rules-model';

// The mockup's sample: 14 member fleets, 2 left out, one Sandbox fleet; renewals is full.
const FLEETS = ['claims-intake', 'lead-gen', 'ria-chat', 'client-service', 'underwriting', 'ops-copilot', 'fraud-triage', 'policy-qa', 'broker-desk', 'hr-helper', 'doc-extract', 'renewals'];
const LEFT_OUT = ['qa-bench', 'demo-fleet'];
const SANDBOX = 'sandbox-tryout';
const AS_OF = '2026-12-13T14:05:00Z';

const rule = (id: string, ruleType: OrgRule['ruleType'], mode: OrgRule['mode'], params: Record<string, unknown>, version = 1, response: OrgRule['response'] = null): OrgRule =>
  ({ id, ruleType, mode, params, response, alsoNotify: false, version, changedBy: 'u1', changedAt: AS_OF });
const RULES: OrgRule[] = [
  rule('or-allow', 'model_allowlist', 'watch', { allowedModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'gpt-5-mini', 'gpt-4.1', 'prod-gpt4o', 'llama-3.3-70b'] }),
  rule('or-cap', 'spend_cap', 'enforce', { dailyCap: 60, scope: 'day', unit: 'dollars' }, 2, 'block'),
  rule('or-kw', 'keyword', 'watch', { keywords: ['Project Falcon', 'Harbor deal', 'wrmk3fa9c1e07d2b84aa'], where: 'incoming', wholeWord: true }, 2),
  rule('or-loop', 'loop_breaker', 'watch', { threshold: 5, scope: 'run', ignoreTools: [] }),
  rule('or-streak', 'block_streak', 'watch', { threshold: 3 }),
];
// What each org rule did per fleet, in FLEETS order (Watch: would have; Enforce: did).
const WB: Record<string, number[]> = {
  'or-allow': [29, 9, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'or-cap': [0, 4, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0],
  'or-kw': [0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0], 'or-loop': [3, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], 'or-streak': [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
const c = (ruleType: string, mode: SnapshotControl['mode'], rules: number, blocked = 0, flagged = 0): SnapshotControl => ({ ruleType, mode, rules, blocked, flagged, changed: 0 });

function snapFleet(fleetId: string, i: number, withOrg: boolean): SnapshotFleet {
  const org = withOrg && i >= 0 ? RULES.filter((r) => !(fleetId === 'renewals' && r.ruleType === 'keyword')).map((r) => ({
    orgRuleId: r.id, ruleId: `gr-${r.id}-${i}`, mode: r.mode, version: 1,
    blocked: r.mode === 'enforce' ? WB[r.id][i] : 0, flagged: r.mode === 'watch' ? WB[r.id][i] : 0,
  })) : [];
  const controls = [
    c('model_allowlist', i % 4 === 1 ? 'enforce' : 'watch', 1, 0, withOrg ? WB['or-allow'][i] ?? 0 : 0),
    c('spend_cap', 'enforce', withOrg ? 2 : 1, withOrg ? WB['or-cap'][i] ?? 0 : 1),
    c('keyword', i === 1 || i === 6 ? 'enforce' : 'watch', 1, i === 1 ? 4 : 0, withOrg ? WB['or-kw'][i] ?? 0 : 0),
    c('send_limit', i === 0 || i === 6 ? 'enforce' : 'off', i === 0 || i === 6 ? 1 : 0, i === 0 ? 1 : 0),
    c('loop_breaker', 'watch', 1, 0, withOrg ? WB['or-loop'][i] ?? 0 : 0),
  ];
  return { fleetId, exists: true, truncated: false, agentKey: 'off', packs: [], agents: [{ agentId: `${fleetId}-bot`, lastCallHour: AS_OF, models: [] }], controls, orgRules: org };
}

const row = (fleetId: string, i: number): OrgFleetRow => ({ fleetId, label: null, ownerUserId: `u${i + 1}`, ownerEmail: `owner${i + 1}@northwind.test`, exists: true });
const ORG_FLEETS = [...FLEETS, ...LEFT_OUT, SANDBOX].map(row);

// Departments: Claims has a $5 Watch cap beside the org's $60 on its two fleets.
const CLAIMS_CAP = rule('dr-cap', 'spend_cap', 'watch', { dailyCap: 5, scope: 'day', unit: 'dollars' });
const DEPARTMENTS: NonNullable<BaselineData['departments']> = [
  { id: 'd-claims', name: 'Claims', people: 4, rules: [CLAIMS_CAP] },
  { id: 'd-sales', name: 'Sales', people: 3, rules: [] },
  { id: 'd-uw', name: 'Underwriting', people: 2, rules: [] },
];
const FLEET_DEPARTMENT: Record<string, string> = { 'claims-intake': 'd-claims', renewals: 'd-claims', 'lead-gen': 'd-sales', underwriting: 'd-uw' };

const status = (fleetId: string, s: BaselineStatus['status'] = 'applied'): BaselineStatus => {
  const held = FLEET_DEPARTMENT[fleetId] === 'd-claims' ? [...RULES, CLAIMS_CAP] : RULES;
  return {
    fleetId, status: s, error: null, updatedAt: AS_OF, on: held.map((r) => r.id),
    rules: held.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version, ruleId: `gr-${r.id}` })),
  };
};
const STATUSES: BaselineStatus[] = FLEETS.map((f) => (f === 'renewals'
  ? { ...status(f, 'partial'), error: 'You can have up to 50 rules for all agents.', rules: status(f).rules.map((x) => (x.ruleType === 'keyword' ? { orgRuleId: x.orgRuleId, ruleType: x.ruleType, version: x.version, error: 'You can have up to 50 rules for all agents.' } : x)) }
  : status(f)));

const snap = (mode: string, params: Record<string, unknown>) => ({ mode, response: null, alsoNotify: false, params });
const CHANGES: BaselineData['changes'] = [
  { id: '4', kind: 'exclusions', actor: 'Priya Shah', createdAt: '2026-12-13T14:20:00Z', leftOut: ['demo-fleet'], putBack: [] },
  { id: '3', kind: 'save', actor: 'Priya Shah', createdAt: '2026-12-13T14:05:00Z', changes: [{ ruleType: 'spend_cap', before: snap('watch', RULES[1].params) as never, after: { ...snap('enforce', RULES[1].params), response: 'block' } as never }] },
  { id: '2', kind: 'save', actor: 'Priya Shah', createdAt: '2026-12-13T13:40:00Z', changes: [{ ruleType: 'keyword', before: snap('watch', { ...RULES[2].params, keywords: ['Project Falcon', 'wrmk3fa9c1e07d2b84aa'] }) as never, after: snap('watch', RULES[2].params) as never }] },
  { id: '1', kind: 'save', actor: 'Priya Shah', createdAt: '2026-12-13T09:12:00Z', changes: RULES.map((r) => ({ ruleType: r.ruleType, before: null, after: snap('watch', r.params) as never })) },
];

const LIVE: BaselineData = { rules: RULES, excluded: LEFT_OUT, statuses: STATUSES, changes: CHANGES, readAt: AS_OF, departments: DEPARTMENTS, fleetDepartment: FLEET_DEPARTMENT, departmentsOn: true };
const EMPTY: BaselineData = {
  rules: [], excluded: LEFT_OUT, statuses: [], changes: [], readAt: AS_OF,
  setup: { models: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'gpt-4.1', 'gpt-5-mini', 'llama-3.3-70b', 'prod-gpt4o'], busiestDayUsd: 30 },
};
// First setup on its way: 9 of 12 fleets done.
const PROGRESS: BaselineData = {
  ...LIVE, readAt: AS_OF, changes: CHANGES.slice(-1),
  statuses: FLEETS.map((f, i) => (i < 9 ? status(f) : { ...status(f, 'pending'), rules: [] })),
};
// A later save on its way: the live card, with a line. qa-bench, left out, couldn't lose its rules.
const ADDING: BaselineData = {
  ...LIVE,
  statuses: [...STATUSES.map((s, i) => (i >= 9 ? { ...s, status: 'pending' as const } : s)),
    { fleetId: 'qa-bench', status: 'failed', error: 'Couldn’t reach this fleet. Try again in a minute.', rules: [], on: null, updatedAt: AS_OF }],
};
const FAILED: BaselineData = { rules: [], excluded: [], statuses: [], changes: [], readAt: AS_OF, failed: true };

const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 600));
const ACTIONS: BaselineActions = {
  save: async () => wait({ ok: true as const, rules: [], fleets: FLEETS.length }),
  exclude: async () => wait({ ok: true as const, fleets: 0 }),
  retry: async () => wait({ ok: true as const, outcome: 'applied', error: null }),
  // The sample never finishes: the poll keeps reading the same pending rows.
  status: async () => ({ ok: false as const, error: 'preview' }),
};

const DEPT_ACTIONS: DepartmentRuleActions = {
  save: async () => wait({ ok: true as const, rules: [], fleets: 2 }),
  status: ACTIONS.status,
  retry: ACTIONS.retry,
};

export type PreviewState = 'empty' | 'progress' | 'adding' | 'failed' | 'live' | 'off' | 'dept';

export function OrgBaselinePreview({ theme, state }: { theme?: 'light' | 'dark'; state: PreviewState }) {
  const withOrg = state === 'live' || state === 'progress' || state === 'adding';
  const data: OrgTabData = { asOf: AS_OF, unavailable: ['broker-desk'], fleet: null, register: [], fleets: [...FLEETS, ...LEFT_OUT].filter((f) => f !== 'broker-desk').map((f, i) => snapFleet(f, FLEETS.includes(f) ? i : -1, withOrg && FLEETS.includes(f))) };
  const baseline = { off: null, empty: EMPTY, progress: PROGRESS, adding: ADDING, failed: FAILED, live: LIVE, dept: LIVE }[state];
  return (
    <div className="wr-shell" data-theme={theme} style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--tx)' }}>
      <div style={{ maxWidth: 1440, margin: '0 auto', padding: '24px 24px 80px' }}>
        {state === 'dept'
          ? <DepartmentRules data={LIVE} departmentId="d-claims" viewer="admin" fleets={data.fleets} fleetIds={ORG_FLEETS.map((f) => f.fleetId)} windowDays={7} actions={DEPT_ACTIONS} />
          : <ControlsTab data={data} orgFleets={ORG_FLEETS} windowDays={7} viewerId="u1" consoleMode={false} activeFleet={null} baseline={baseline} baselineActions={ACTIONS} />}
      </div>
    </div>
  );
}

// Sample reads for /dev/home's compliance mark (Rev 8 section 4.3). Made-up
// agents and people. Each state goes through the page's own readinessOf, so
// the preview shows what the real reads would.

import { sampleStatus } from '../industry/sample';
import { READINESS_OFF, readinessOf, type Readiness } from '@/lib/home-readiness';
import { STANDING_ORDER, type Standing } from '@/lib/agent-standing';
import type { RegisterSummaryView } from '@/lib/agent-register-actions';
import type { PackStatusView } from '@/lib/pack-actions';
import type { RiskRating } from '@/lib/agent-register';
import type { AgentSignoff, AgentSignoffSigned, PackAgentItem } from '@/lib/whiteroom/types';

/**
 * - `ok`: both reads back. Every status, every rating, each kind of owner.
 * - `loading`: the reads are still out.
 * - `failed`: both failed. `checks-failed`, `risk-failed`: one did.
 * - `old`: an engine before the sign-off summary. Every status is Unknown.
 * - `cut`: the contacts read was cut at its cap.
 * - `new-agent`: the last agent isn't in the status read yet.
 * - `off`: industry checks off or not offered. `free`: the plan line's case. `reviewer`: not the owner. No mark in all three.
 */
export const READY_STATES = ['ok', 'loading', 'failed', 'checks-failed', 'risk-failed', 'old', 'cut', 'new-agent', 'off', 'free', 'reviewer'] as const;
export type ReadyState = (typeof READY_STATES)[number];
export const readyState = (v: unknown): ReadyState => (READY_STATES as readonly unknown[]).includes(v) ? v as ReadyState : 'off';

const FLEET = 'sample-fleet';
const PRACTICE = ['ins.stops', 'ins.rules_act', 'ins.planted', 'ins.long_task', 'ins.refers'];
const OWNERS = ['Dana Okafor', 'Priya Raman', 'Marcus Oyelaran-Whitfield', 'Sam Lindqvist'];
const RATINGS: Array<RiskRating | null | undefined> = ['high', 'medium', 'low', null, undefined];

function signed(agentId: string, x: Partial<AgentSignoffSigned> = {}): AgentSignoffSigned {
  return {
    kind: 'signed', reviewId: 'rv_sample', signoffId: 'so_sample', signedAgentId: agentId, packId: 'insurance', packVersion: 1,
    outcome: 'approved', state: 'approved', reviewRequired: [], signedAt: '2026-11-20T10:00:00.000Z', signer: 'user:sample', role: 'owner',
    exceptions: [], evidence: { practice: PRACTICE.map((rowId) => ({ rowId, status: 'passed' as const })), statements: { confirmed: 1, total: 1 } },
    baselineSource: 'production',
    changed: { changedAt: null, reasons: [], lastCheckedAt: '2026-12-06T14:45:00.000Z', notCheckedSince: null, notCheckedReason: null, notRecorded: null, toolsCompared: true },
    ...x,
  };
}

/** A pack_status row that the status rules read as `want`. */
function agentWith(agentId: string, want: Standing): PackAgentItem {
  const row = (failing: string[], unset: string[], signoff: AgentSignoff, state: PackAgentItem['state'] = 'live'): PackAgentItem => ({
    agentId, name: null, state, stateCertain: true,
    rows: { available: 8, passed: 8 - failing.length - unset.length, notPassed: failing.length, notSetUp: unset.length, incomplete: 0, later: 6 },
    notPassed: failing, notSetUp: unset, coverage: 'no_gaps_found', signoff, changed: null,
  });
  switch (want) {
    case 'failing': return row(['ins.send'], [], { kind: 'none' });
    case 'needs_setup': return row([], ['ins.tools_blocked'], { kind: 'none' });
    case 'needs_review': return row([], [], signed(agentId, { state: 'review_required', reviewRequired: ['settings_changed'] }));
    case 'unknown': return row([], [], { kind: 'unknown', reason: 'timed_out' });
    case 'not_checked': return row([], [], { kind: 'none' }, 'registered');
    case 'not_signed_off': return row([], [], { kind: 'none' });
    case 'passing_with_exceptions': return row(['ins.send'], [], signed(agentId, { outcome: 'approved_with_exceptions', state: 'approved_with_exceptions', exceptions: [{ rowId: 'ins.send', endsOn: '2099-01-15' }] }));
    case 'passing': return row([], [], signed(agentId));
  }
}

/** The sample reads for these agents, as the mark would get them. */
export function sampleReadiness(agentIds: readonly string[], state: ReadyState): Readiness {
  if (state === 'off') return READINESS_OFF;
  if (state === 'loading') return { kind: 'loading' };
  const evaluated = state === 'new-agent' ? agentIds.slice(0, -1) : agentIds;
  const items = evaluated.map((id, i) => {
    const a = agentWith(id, STANDING_ORDER[i % STANDING_ORDER.length]);
    return state === 'old' ? { ...a, signoff: null } : a;
  });
  const base = sampleStatus({ agents: { total: items.length, sort: 'attention_then_id', items } });
  const contacts: Record<string, { label: string; eligible: boolean }> = {};
  agentIds.forEach((id, i) => {
    // Every fifth agent has no stored contact (the owner); the seventh's contact no longer counts.
    if (i % 5 === 4) return;
    contacts[id] = { label: OWNERS[i % OWNERS.length], eligible: i % 7 !== 6 };
  });
  const status: PackStatusView | null = state === 'failed' || state === 'checks-failed' ? null
    : state === 'free' ? { ok: false, kind: 'plan', error: 'Compliance checks and sign-off are on the Individual plan and above.' }
    : {
      ok: true, status: { ...base, fleetId: FLEET, stages: { ...base.stages, signoff: state !== 'old' }, signoffComplete: state !== 'old', flags: { ...base.flags, signoff: state !== 'old' } },
      contacts: state === 'cut' ? {} : contacts, contactsPartial: state === 'cut', contactsUnread: false,
      ...(state === 'reviewer' && { reviewer: true }),
    };
  const rows = agentIds.flatMap((agentId, i) => {
    const riskRating = RATINGS[i % RATINGS.length];
    // undefined: no register entry ("Not rated"), as an entry with no rating.
    return riskRating === undefined ? [] : [{ agentId, riskRating, noted: i % 2 === 0, updatedAt: '2026-12-01T10:00:00.000Z' }];
  });
  const summary: RegisterSummaryView | null = state === 'failed' || state === 'risk-failed' ? null : { ok: true, fleetId: FLEET, rows };
  return readinessOf(FLEET, 'insurance', status, summary, new Date());
}

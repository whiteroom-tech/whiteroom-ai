// Job roles on Controls (job roles spec 3.2, 15.3): what the Rules by job role
// card, the Job roles side panel and its URLs read. Pure: no reads here.

import type { GovernanceHistoryEntry, GovernanceRule, JobRole } from '@/lib/whiteroom/types';
import { leadCounts } from '@/lib/controls-view';

/** The engine's limits (concepts/job-roles.ts), as the inputs' maxLength. The engine checks the rest and says what to fix. */
export const ROLE_NAME_MAX = 60;
export const ROLE_NOTE_MAX = 300;

/** What the side panel shows: the list, the Add form, or one role. */
export type RolesView = { kind: 'list' } | { kind: 'add' } | { kind: 'role'; roleId: string };

/** The side panel from the URL: `?view=roles`, `&role=new` for Add job role, or `&role=jr_…` for one role. A rule or suggestion in the URL wins. */
export function rolesViewOf(params: { get(name: string): string | null }): RolesView | null {
  if (params.get('rule') || params.get('rec') || params.get('view') !== 'roles') return null;
  const role = params.get('role');
  if (role === 'new') return { kind: 'add' };
  return role ? { kind: 'role', roleId: role } : { kind: 'list' };
}

/** One line: runs of spaces and line breaks made one space, trimmed (the engine does the same). */
export function cleanRoleText(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** "2 Enforce · 3 Watch": the parts that have rules, or "No rules yet". Off and not-set-up rules aren't counted, as on the lead line. */
export function roleModeWords(rules: readonly GovernanceRule[]): string {
  const m = leadCounts(rules);
  const parts = [m.enforce && `${m.enforce} Enforce`, m.alert && `${m.alert} Alert only`, m.watch && `${m.watch} Watch`].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No rules yet';
}

/** Every rule that follows a role, by role id, whatever its mode: the role panel lists them all. */
export function rulesByRole(rules: readonly GovernanceRule[]): Map<string, GovernanceRule[]> {
  const out = new Map<string, GovernanceRule[]>();
  for (const r of rules) if (r.roleId) out.set(r.roleId, [...(out.get(r.roleId) ?? []), r]);
  return out;
}

/** The role an agent is in, or null. */
export function roleOfAgent(roles: readonly JobRole[], agentId: string): JobRole | null {
  return roles.find((r) => r.agents.some((a) => a.id === agentId)) ?? null;
}

/**
 * Putting an agent in a job role, moving it, or taking it out (`to` null), as
 * the confirmation shows it (spec 15.3): the rules that start and stop for it,
 * the enforcing ones it loses, and what the engine is sent to check nothing
 * changed meanwhile (`fromRole`, `seenRules`: else it answers 409). A rule
 * that blocks by pausing or stopping the agent asks for the role's name typed.
 */
export type MembershipChange = {
  agentId: string;
  from: JobRole | null;
  to: JobRole | null;
  starts: GovernanceRule[];
  stops: GovernanceRule[];
  /** Enforcing rules that stop for it: named in the warning. */
  lost: GovernanceRule[];
  title: string;
  action: string;
  /** Typed to confirm, when a rule that starts can pause or stop the agent. */
  confirmName: string | null;
  fromRole: string | null;
  roleId: string | null;
  seenRules: Array<{ id: string; version: number }>;
};

export function membershipChange(roles: readonly JobRole[], rules: ReadonlyMap<string, GovernanceRule[]>, agentId: string, to: string | null): MembershipChange | null {
  const from = roleOfAgent(roles, agentId);
  const target = to ? roles.find((r) => r.id === to) ?? null : null;
  if (to && !target) return null;
  if ((from?.id ?? null) === to) return null;
  const starts = target ? rules.get(target.id) ?? [] : [];
  const stops = from ? rules.get(from.id) ?? [] : [];
  const enforcing = (r: GovernanceRule) => r.mode === 'enforce';
  const halts = starts.some((r) => enforcing(r) && (r.response === 'pause' || r.response === 'stop'));
  const title = !target ? `Remove ${agentId} from ${from!.name}?` : from ? `Move ${agentId} to ${target.name}?` : `Add ${agentId} to ${target.name}?`;
  return {
    agentId, from, to: target, starts, stops,
    lost: stops.filter(enforcing),
    title,
    action: !target ? 'Remove from job role' : from ? 'Move agent' : 'Assign job role',
    confirmName: halts && target ? target.name : null,
    fromRole: from?.id ?? null,
    roleId: to,
    seenRules: [...starts, ...stops].map((r) => ({ id: r.id, version: r.version })),
  };
}

/**
 * A history line with no Undo: a job role's rule, or a move onto or off one.
 * Its snapshots say (role_id), else the rule does now. An Undo there would send
 * agents the engine refuses for a role's rule; a move is changed back in Who.
 */
export function roleHistory(h: Pick<GovernanceHistoryEntry, 'ruleId' | 'before' | 'after'>, rules: readonly Pick<GovernanceRule, 'id' | 'roleId'>[]): boolean {
  return !!(h.before?.roleId || h.after?.roleId || rules.find((r) => r.id === h.ruleId)?.roleId);
}

// The org console's Org baseline card (org baseline rules spec Rev 2, §3.1,
// §3.2), worked out from what the page read: the org's rules, the fleets left
// out, each fleet's last sync (org_rule_status) and the engine snapshot. Pure
// functions, no server imports (types only), unit-tested. Every count is taken
// from the fleet list the page has now.

import { RESPONSE_LABEL, RULE_CATEGORY, RULE_LABELS } from '@/lib/governance';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { isMarker } from '@/lib/controls-view';
import { fmtCount, possessive } from '@/lib/format';
import { MODE_LABEL } from '@/lib/vocab';
import { fleetRules, isOrgRuleType, keywordSet, ORG_RULE_TYPES, orgRuleParams, THRESHOLD_RANGE, type OrgRuleType } from '@/lib/org-baseline-params';
import { defaultResponse } from '@/lib/org-rule-responses';
// Types only: erased from the browser bundle.
import type { OrgRule, OrgRuleMode, OrgRuleResponse, RuleResult } from '@/lib/org-rules-model';
import type { SnapshotFleet } from '@/lib/org-snapshot';

/** One fleet's last sync (org_rule_status). */
export interface BaselineStatus {
  fleetId: string;
  status: 'pending' | 'applied' | 'partial' | 'failed';
  error: string | null;
  rules: RuleResult[];
  /**
   * The org-managed rule ids the engine said were on the fleet (migration
   * 027). null: written before it, or no reply has said yet; such a row is
   * read as before (`legacy`) until a sync writes the list.
   */
  on: string[] | null;
  updatedAt: string;
}

/** A rule's state before or after a change, as the audit log keeps it. */
export interface RuleSnap { mode: OrgRuleMode; response: OrgRuleResponse | null; alsoNotify: boolean; params: Record<string, unknown> }

interface EntryBase { id: string; actor: string | null; createdAt: string }
/**
 * One baseline entry of the org's audit log: a rule save, fleets left out or
 * put back, or one whose details this page can't read (kept, so the counts
 * of older saves aren't worked back through it).
 */
export type BaselineChange =
  /**
   * `ruleId`: the rule's id, kept by saves since departments (M2); older entries have none.
   * `department`: its name then, for a save of a department's rules; none for the org's.
   * `departmentId`: that department's id (it outlives a rename).
   */
  | (EntryBase & { kind: 'save'; department?: string; departmentId?: string; changes: Array<{ ruleType: string; ruleId?: string; before: RuleSnap | null; after: RuleSnap | null }> })
  | (EntryBase & { kind: 'exclusions'; leftOut: string[]; putBack: string[] })
  | (EntryBase & { kind: 'unreadable' });

/** Everything the card needs, read by the page for an owner or admin with WR_ORG_BASELINE on. */
export interface BaselineData {
  rules: OrgRule[];
  excluded: string[];
  statuses: BaselineStatus[];
  changes: BaselineChange[];
  /** The server's clock when read, ISO: a pending fleet older than PENDING_MS is no longer in progress. */
  readAt: string;
  /** The read failed: the card says so, and the grid shows no Org tags. */
  failed?: true;
  /** Starting values for rules not set yet; read only while some type is unset. */
  setup?: BaselineStart;
  /** The org's departments with their rules (department managers MVP §5.3), whatever WR_ORG_DEPARTMENTS says: their fleets hold them. */
  departments?: BaselineDepartment[];
  /** Each console fleet's department, by its owner's place: the fleets with no department aren't in it. */
  fleetDepartment?: Record<string, string>;
  /** WR_ORG_DEPARTMENTS on: the Departments row and its Manage rules. */
  departmentsOn?: true;
}

export interface BaselineDepartment { id: string; name: string; people: number; rules: OrgRule[] }

/** Each fleet's department rules, for the counts below: fleets with none aren't in it. */
export function departmentRulesByFleet(data: Pick<BaselineData, 'departments' | 'fleetDepartment'>): Map<string, OrgRule[]> {
  const rules = new Map((data.departments ?? []).map((d) => [d.id, d.rules]));
  return new Map(Object.entries(data.fleetDepartment ?? {}).flatMap(([f, d]) => (rules.get(d)?.length ? [[f, rules.get(d)!]] : [])));
}

/** The setup sheet's (and an unset rule's) starting values, read when needed. */
export interface BaselineStart { models: string[] | null; busiestDayUsd: number | null }

/** The engine's /internal/org-models window: the allowlist starts with the models agents asked for in these last days. */
export const ORG_MODELS_DAYS = 7;
/** The spend cap's blended rate (decision O3): dollars per million tokens. */
export const BLENDED_USD_PER_M = 3;
/** The longest a save's fan-out keeps starting batches after the response; fleets not reached stay pending. */
export const FAN_OUT_DEADLINE_MS = 120_000;
/** A fleet still pending this long after a save wasn't reached: the deadline plus a last batch's time. */
export const PENDING_MS = FAN_OUT_DEADLINE_MS + 60_000;
/** How many audit entries the Changes list shows. */
export const CHANGES_SHOWN = 10;

export const RULE_NAME = Object.fromEntries(ORG_RULE_TYPES.map((t) => [t, RULE_LABELS[t]])) as Record<OrgRuleType, string>;
export const RULE_CAT = Object.fromEntries(ORG_RULE_TYPES.map((t) => [t, RULE_CATEGORY[t]])) as Record<OrgRuleType, string>;

const nameOf = (t: string) => (isOrgRuleType(t) ? RULE_NAME[t] : t);

/** The response a rule acts with: its own, else the engine's default for the type. */
export const responseOf = (r: { ruleType: string; response: OrgRuleResponse | null }): OrgRuleResponse => r.response ?? defaultResponse(r.ruleType);

/** What's wrong with these values, in the words the save would refuse them with, or null. */
export function paramsProblem(type: OrgRuleType, p: Record<string, unknown>): string | null {
  const r = orgRuleParams(type, p);
  return typeof r === 'string' ? r : null;
}

// ── Fleets ──────────────────────────────────────────────────────────

export interface Coverage { eligible: string[]; covered: string[]; leftOut: string[] }

/** Eligible = the console's fleets, never Sandbox ones (B4); covered = eligible less left out. */
export function coverage(fleetIds: readonly string[], excluded: readonly string[]): Coverage {
  const eligible = [...new Set(fleetIds)].filter((f) => !isSandboxFleetId(f));
  const out = new Set(excluded);
  return { eligible, covered: eligible.filter((f) => !out.has(f)), leftOut: eligible.filter((f) => out.has(f)) };
}

export type FleetState = 'full' | 'partial' | 'none' | 'pending';

/** Of these rules, the ones the engine has confirmed on this fleet at their current settings, and still has on (when known). */
export function confirmedRules(s: BaselineStatus | undefined, rules: readonly OrgRule[]): OrgRule[] {
  if (!s) return [];
  return rules.filter((r) => (!s.on || s.on.includes(r.id)) && s.rules.some((x) => x.orgRuleId === r.id && x.version === r.version && !!x.ruleId && !x.error));
}

/** Org-managed rule ids on the fleet that it shouldn't hold: a removal that failed. */
const stillOn = (s: BaselineStatus | undefined, wanted: readonly OrgRule[]): string[] => (s?.on ?? []).filter((id) => !wanted.some((w) => w.id === id));

const fresh = (s: BaselineStatus | undefined, now: number) => s?.status === 'pending' && now - Date.parse(s.updatedAt) < PENDING_MS;

/**
 * A covered fleet's state against what it should hold (`wanted`, fleetRules):
 * `pending` while a save's sync is on its way (not past PENDING_MS); `full`
 * when the engine has confirmed every wanted rule at its current settings and
 * its `on` list holds no other, whatever the row's status says (department
 * managers MVP §5.5: an empty wanted list is full only once `on` is known
 * empty); otherwise `partial` (some on) or `none`. A row without `on` reads
 * as before: an empty wanted list is full unless its last sync failed.
 */
export function fleetState(s: BaselineStatus | undefined, wanted: readonly OrgRule[], now: number): FleetState {
  if (!s?.on && wanted.length === 0 && s?.status !== 'failed') return 'full';
  if (fresh(s, now)) return 'pending';
  const on = confirmedRules(s, wanted).length;
  if (on === wanted.length && stillOn(s, wanted).length === 0 && (s?.on || on > 0)) return 'full';
  return on > 0 ? 'partial' : 'none';
}

/**
 * A covered fleet missing a rule (`add`), or holding one it shouldn't
 * (`stale`: Removal failed); or a left-out fleet still holding them (`remove`).
 */
export interface Attention { fleetId: string; kind: 'add' | 'stale' | 'remove'; rules: OrgRuleType[]; reason: string; next: string; retry: boolean }

const FULL = /up to \d+ rules/i;
const OWNER_OPEN = /owner needs to open it/i;
const GONE = /no longer exists/i;

/** What to do about a fleet that couldn't take a rule, from the reason; Retry only where it can help. */
export function nextStep(reason: string): { next: string; retry: boolean } {
  if (GONE.test(reason)) return { next: 'It drops off this list when the fleet is unlinked from its owner.', retry: false };
  if (FULL.test(reason)) return { next: 'Ask its owner to remove one, then Retry.', retry: true };
  if (OWNER_OPEN.test(reason)) return { next: 'Ask its owner to open it once, then Retry.', retry: true };
  return { next: '', retry: true }; // the Retry button says it
}

/**
 * Each covered fleet missing a rule it should hold (the org's, then its
 * department's: `dept`, by fleet), or still holding one it shouldn't, when not
 * in progress, with the rules, the engine's reason and what to do; then each
 * left-out fleet whose rules couldn't be taken off.
 */
export function needsAttention(cov: Coverage, rules: readonly OrgRule[], statuses: readonly BaselineStatus[], now: number, dept: ReadonlyMap<string, readonly OrgRule[]> = new Map()): Attention[] {
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const out: Attention[] = [];
  for (const f of cov.covered) {
    const s = by.get(f);
    const wanted = fleetRules(rules, dept.get(f));
    const state = fleetState(s, wanted, now);
    if (state === 'full' || state === 'pending') continue;
    const on = new Set(confirmedRules(s, wanted).map((r) => r.id));
    const missing = wanted.filter((r) => !on.has(r.id));
    if (!missing.length) {
      const reason = s?.error ?? 'A rule that should be gone is still on this fleet.';
      out.push({ fleetId: f, kind: 'stale', rules: [], reason, ...nextStep(reason) });
      continue;
    }
    const ruleError = missing.map((r) => s?.rules.find((x) => x.orgRuleId === r.id)?.error).find(Boolean);
    const reason = ruleError ?? s?.error ?? (s && s.status !== 'pending' ? 'WhiteRoom didn’t confirm these rules.' : 'Not added yet.');
    out.push({ fleetId: f, kind: 'add', rules: missing.map((r) => r.ruleType), reason, ...nextStep(reason) });
  }
  for (const f of cov.leftOut) {
    const s = by.get(f);
    // Left out: fine once a sync said nothing is on (or it never had any). Otherwise it failed or never answered.
    const off = s?.on ? s.status !== 'pending' && s.on.length === 0 : s?.status === 'applied' && !s.rules.some((x) => x.ruleId);
    if (!s || fresh(s, now) || off) continue;
    const reason = s.error ?? 'Not taken off yet.';
    out.push({ fleetId: f, kind: 'remove', rules: [], reason, ...nextStep(reason) });
  }
  return out;
}

export interface Summary {
  rulesOn: number; enforce: number; watch: number; off: number;
  covered: number; eligible: number; leftOut: number;
  full: number; partly: number; notAdded: number; pending: number;
  /** Fleets under Needs attention: covered ones missing a rule, and left-out ones still holding them. */
  attention: number;
}

/** The tiles' counts. Rules are the org's; each fleet is judged with its department's rules too (`dept`). */
export function summarize(cov: Coverage, rules: readonly OrgRule[], statuses: readonly BaselineStatus[], now: number, dept: ReadonlyMap<string, readonly OrgRule[]> = new Map()): Summary {
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const n = { full: 0, partial: 0, none: 0, pending: 0 };
  for (const f of cov.covered) n[fleetState(by.get(f), fleetRules(rules, dept.get(f)), now)]++;
  return {
    rulesOn: rules.filter((r) => r.mode !== 'off').length,
    enforce: rules.filter((r) => r.mode === 'enforce').length,
    watch: rules.filter((r) => r.mode === 'watch').length,
    off: rules.filter((r) => r.mode === 'off').length,
    covered: cov.covered.length, eligible: cov.eligible.length, leftOut: cov.leftOut.length,
    full: n.full, partly: n.partial, notAdded: n.none, pending: n.pending,
    attention: needsAttention(cov, rules, statuses, now, dept).length,
  };
}

/**
 * First-time setup: the only rule save in the log is the one that set the
 * baseline up (every rule new). After any later save the live card stays,
 * with a line saying it's adding.
 */
export function firstSetup(changes: readonly BaselineChange[]): boolean {
  if (changes.some((c) => c.kind === 'unreadable')) return false;
  // A full window may not reach back to the setup save, so it can't prove this is the first.
  if (changes.length >= CHANGES_SHOWN) return false;
  const saves = changes.filter((c): c is Extract<BaselineChange, { kind: 'save' }> => c.kind === 'save' && !c.department);
  return saves.length === 1 && saves[0].changes.every((c) => !c.before && c.after);
}

// ── What a rule caught ──────────────────────────────────────────────

/** What one org rule did in each covered fleet, in the window: acted (Enforce) or would have (Watch). */
export function caughtByFleet(rule: OrgRule, fleets: readonly SnapshotFleet[], covered: readonly string[]): Array<{ fleetId: string; n: number }> {
  const cov = new Set(covered);
  const out: Array<{ fleetId: string; n: number }> = [];
  for (const f of fleets) {
    if (!f.exists || !cov.has(f.fleetId)) continue;
    const o = (f.orgRules ?? []).filter((x) => x.orgRuleId === rule.id);
    // Watch: would-acts are flagged; Enforce: blocks, pauses and stops, or alerts for Only alert me.
    const n = o.reduce((t, x) => t + (rule.mode === 'enforce' ? (responseOf(rule) === 'notify' ? x.flagged : x.blocked) : rule.mode === 'watch' ? x.flagged : 0), 0);
    out.push({ fleetId: f.fleetId, n });
  }
  return out.sort((a, b) => b.n - a.n || a.fleetId.localeCompare(b.fleetId));
}

const DONE: Record<OrgRuleResponse, string> = { block: 'Blocked', pause: 'Paused', stop: 'Stopped', notify: 'Alerted' };
const WOULD: Record<OrgRuleResponse, string> = { block: 'Would have blocked', pause: 'Would have paused', stop: 'Would have stopped', notify: 'Would have alerted' };

/** "Would have blocked" in Watch, "Blocked" in Enforce; Repeated blocks says paused. */
export function caughtVerb(rule: { mode: OrgRuleMode; ruleType: string; response: OrgRuleResponse | null }): string {
  return rule.mode === 'enforce' ? DONE[responseOf(rule)] : WOULD[responseOf(rule)];
}

/** A rule row's one line: "Would have blocked 41 in 3 fleets". */
export function caughtLine(rule: OrgRule, byFleet: ReadonlyArray<{ n: number }>): string {
  if (rule.mode === 'off') return 'Off';
  const n = byFleet.reduce((t, x) => t + x.n, 0);
  const f = byFleet.filter((x) => x.n > 0).length;
  return n === 0 ? 'Nothing caught' : `${caughtVerb(rule)} ${fmtCount(n)} in ${f} fleet${f === 1 ? '' : 's'}`;
}

/** Would have acted: what the org's Watch rules would have done in covered fleets, in the window. */
export function wouldHaveActed(rules: readonly OrgRule[], fleets: readonly SnapshotFleet[], covered: readonly string[]): Array<{ rule: OrgRule; n: number }> {
  return rules.filter((r) => r.mode === 'watch').map((rule) => ({ rule, n: caughtByFleet(rule, fleets, covered).reduce((t, x) => t + x.n, 0) }));
}

// ── Values ──────────────────────────────────────────────────────────

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function money(p: Record<string, unknown>): string {
  const cap = num(p.dailyCap) ?? 0;
  const amount = p.unit === 'tokens' ? `${fmtCount(cap)} tokens` : `$${fmtCount(cap)}`;
  return `${amount} per agent per ${p.scope === 'run' ? 'run' : 'day'}`;
}

/** A rule's value in one line, markers counted, never shown. */
export function valueLine(ruleType: OrgRuleType, p: Record<string, unknown>): string {
  switch (ruleType) {
    case 'model_allowlist': {
      const m = list(p.allowedModels);
      return m.length <= 2 ? `${m.length} model${m.length === 1 ? '' : 's'}: ${m.join(', ')}` : `${m.length} models: ${m.slice(0, 2).join(', ')}, +${m.length - 2}`;
    }
    case 'spend_cap': return money(p);
    case 'keyword': {
      const all = list(p.keywords);
      const words = all.filter((k) => !isMarker(k));
      const markers = all.length - words.length;
      const parts = [...words.map((w) => `“${w}”`), ...(markers ? [`${markers} marker${markers === 1 ? '' : 's'}`] : [])];
      return parts.length ? parts.join(', ') : 'No words yet';
    }
    case 'loop_breaker': return `Same call ${num(p.threshold) ?? '?'} times in a run`;
    case 'block_streak': return `${num(p.threshold) ?? '?'} blocks in a row in a run`;
  }
}

/** A rule's value in a few words, with its unit: "$10", "6 models", "5 same calls", "2 blocks in a row". */
export function shortValue(ruleType: OrgRuleType, p: Record<string, unknown>): string {
  const n = (k: string) => fmtCount(num(p[k]) ?? 0);
  const count = (x: number, one: string) => `${fmtCount(x)} ${one}${x === 1 ? '' : 's'}`;
  switch (ruleType) {
    case 'model_allowlist': return count(list(p.allowedModels).length, 'model');
    case 'spend_cap': return `${p.unit === 'tokens' ? `${n('dailyCap')} tokens` : `$${n('dailyCap')}`}${p.scope === 'run' ? ' per run' : ''}`;
    case 'keyword': return count(list(p.keywords).length, 'word');
    case 'loop_breaker': return `${n('threshold')} same calls`;
    case 'block_streak': return `${n('threshold')} blocks in a row`;
  }
}

/** A department's rules in one line, for the org card's Departments list. */
export function departmentLine(rules: readonly OrgRule[]): string {
  const on = rules.filter((r) => r.mode !== 'off');
  return on.length ? on.map((r) => `${RULE_NAME[r.ruleType]} ${shortValue(r.ruleType, r.params)} (${MODE_LABEL[r.mode]})`).join(' · ') : 'No rules of its own';
}

/**
 * What's wrong with a department rule's values beside the org's rule (§3.2),
 * or null. Stricter only: when the org's rule is on, a number with the same
 * unit and window must be lower, models are picked from the org's, and
 * keywords add at least one word. When it is Off, or absent, any value the
 * engine takes. The server checks this again on save. Checked at save only,
 * by design (§3.5): a department rule sits beside the org's and both act, so a
 * later org change can make it no longer stricter but never makes the org's
 * rule weaker.
 */
export function deptRuleProblem(ruleType: OrgRuleType, org: Pick<OrgRule, 'mode' | 'params'> | null, p: Record<string, unknown>): string | null {
  const o = org && org.mode !== 'off' ? org.params : null;
  const stricter = () => `Only stricter than the org’s ${shortValue(ruleType, o!)}.`;
  switch (ruleType) {
    case 'spend_cap': {
      const cap = num(p.dailyCap);
      if (cap === null) return 'Enter a number.';
      if (cap <= 0) return 'Enter an amount above 0.';
      if (o && p.unit === o.unit && p.scope === o.scope && cap >= (num(o.dailyCap) ?? Infinity)) return stricter();
      break;
    }
    case 'loop_breaker':
    case 'block_streak': {
      const t = num(p.threshold);
      if (t === null) return 'Enter a number.';
      if (!Number.isInteger(t)) return 'Enter a whole number.';
      const [min, max] = THRESHOLD_RANGE[ruleType];
      if (t < min || t > max) return `Enter ${min} to ${max.toLocaleString('en-US')}.`;
      if (o && (ruleType === 'block_streak' || p.scope === o.scope) && t >= (num(o.threshold) ?? Infinity)) return stricter();
      break;
    }
    case 'model_allowlist': {
      const models = list(p.allowedModels);
      if (!models.length) return 'Pick at least one model.';
      if (o && models.some((m) => !list(o.allowedModels).includes(m))) return 'Pick from the org’s models.';
      break;
    }
    case 'keyword': {
      if (!list(p.keywords).length) return 'Enter at least one word.';
      const has = new Set(o ? keywordSet(o.keywords) : []);
      if (keywordSet(p.keywords).every((k) => has.has(k))) return 'Enter at least one word the org’s list doesn’t have.';
      break;
    }
  }
  return paramsProblem(ruleType, p);
}

/** A department rule not set yet starts just under the org's (its models, a number one lower), else from the setup values. */
export function deptStartParams(ruleType: OrgRuleType, org: Pick<OrgRule, 'params'> | null, start: Record<string, unknown>): Record<string, unknown> {
  if (!org) return start;
  const p = org.params;
  const below = (k: string, min: number) => ({ ...p, [k]: Math.max(min, (num(p[k]) ?? min + 1) - 1) });
  switch (ruleType) {
    case 'model_allowlist': return { allowedModels: list(p.allowedModels) };
    case 'keyword': return { ...p, keywords: [] };
    case 'spend_cap': return below('dailyCap', 1);
    case 'loop_breaker': return below('threshold', 1);
    case 'block_streak': return below('threshold', 2);
  }
}

// ── Starting values (setup) ─────────────────────────────────────────

/** About twice the busiest agent's average day, in whole dollars; $50 when there's no spend to go by. */
export function startingCap(busiestDayUsd: number | null): number {
  if (!busiestDayUsd || busiestDayUsd <= 0) return 50;
  return Math.max(1, Math.ceil(busiestDayUsd * 2));
}

/**
 * The busiest agent's average day, in dollars at the blended rate (O3): the
 * agent with the most tokens in the window, over the window's days. Null with
 * no tokens (or an engine that doesn't send them).
 */
export function busiestAgentDayUsd(fleets: readonly SnapshotFleet[], windowDays: number, fleetIds: readonly string[]): number | null {
  const ids = new Set(fleetIds);
  let top = 0;
  for (const f of fleets) {
    if (!f.exists || !ids.has(f.fleetId)) continue;
    for (const a of f.agents ?? []) top = Math.max(top, (a.models ?? []).reduce((t, m) => t + (m.tokens ?? 0), 0));
  }
  return top > 0 ? (top / windowDays / 1_000_000) * BLENDED_USD_PER_M : null;
}

/** The cap's hint under the field, honest that it's an average. */
export function capHint(busiestDayUsd: number | null): string {
  const usd = (v: number) => (v >= 1 ? `$${fmtCount(Math.round(v))}` : `$${v.toFixed(2)}`);
  return `${busiestDayUsd ? `About twice your busiest agent’s average day (${usd(busiestDayUsd)}).` : 'No spend in the last 30 days to go by.'} Counted at $${BLENDED_USD_PER_M} per million tokens.`;
}

/** The setup sheet's starting rules (§1 table), all Watch. */
export function starterParams(models: readonly string[], cap: number): Record<OrgRuleType, Record<string, unknown>> {
  return {
    model_allowlist: { allowedModels: [...new Set(models)].sort() },
    spend_cap: { dailyCap: cap, scope: 'day', unit: 'dollars' },
    keyword: { keywords: [], where: 'incoming', wholeWord: true },
    loop_breaker: { threshold: 5, scope: 'run', ignoreTools: [] },
    block_streak: { threshold: 3 },
  };
}

// ── Confirms ────────────────────────────────────────────────────────

const RANK: Record<OrgRuleMode, number> = { off: 0, watch: 1, enforce: 2 };
const RESP_RANK: Record<OrgRuleResponse, number> = { notify: 0, block: 1, pause: 2, stop: 3 };

/**
 * Whether a change makes the rule weaker: a lower mode, a softer response,
 * dropping Also alert while blocking, a higher cap or count (a cap in another
 * unit or period can't be compared, so it asks too), more models allowed or
 * fewer keywords. Turning a rule on from Off never is. A blank or unreadable
 * number, or a change to any other setting (scope, whole-word matching,
 * ignored tools…), can't be judged, so it asks too.
 */
export function isWeaker(ruleType: OrgRuleType, before: RuleSnap, after: RuleSnap): boolean {
  if (before.mode === 'off') return false;
  if (RANK[after.mode] < RANK[before.mode]) return true;
  const rb = responseOf({ ruleType, response: before.response });
  const ra = responseOf({ ruleType, response: after.response });
  if (before.mode === 'enforce' && after.mode === 'enforce') {
    if (RESP_RANK[ra] < RESP_RANK[rb]) return true;
    if (ra === 'block' && rb === 'block' && before.alsoNotify && !after.alsoNotify) return true;
  }
  const b = before.params;
  const a = after.params;
  // Higher is looser; an unreadable new value is unknown, so it counts as looser.
  const looser = (k: string) => { const x = num(a[k]); return x === null || x > (num(b[k]) ?? Infinity); };
  const compared: Record<OrgRuleType, string[]> = {
    spend_cap: ['dailyCap'], loop_breaker: ['threshold'], block_streak: ['threshold'], model_allowlist: ['allowedModels'], keyword: ['keywords'],
  };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!compared[ruleType].includes(k) && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) return true;
  switch (ruleType) {
    case 'spend_cap': return looser('dailyCap');
    case 'loop_breaker':
    case 'block_streak': return looser('threshold');
    case 'model_allowlist': { const was = new Set(list(b.allowedModels)); return list(a.allowedModels).some((m) => !was.has(m)); }
    case 'keyword': { const now = new Set(list(a.keywords).map((k) => k.toLowerCase())); return list(b.keywords).some((k) => !now.has(k.toLowerCase())); }
  }
}

const ACTS: Record<OrgRuleResponse, string> = { block: 'block the call', pause: 'pause the agent', stop: 'stop the agent', notify: 'send an alert and let the call through' };
const WINDOW_WORDS: Record<number, string> = { 1: 'In the last 24 hours', 7: 'In the last 7 days', 30: 'In the last 30 days' };
const CURRENT = 'These are for the current settings.';

/**
 * Watch → Enforce, asked first (§3.2), naming the counts by fleet. A rule
 * that was Off (or new) has nothing to go by. Values changed in the same edit:
 * the counts are for the settings in force now. A change that also loosens
 * the rule says that too, in the same dialog.
 */
export function enforceConfirm(name: string, response: OrgRuleResponse, fleets: number, byFleet: ReadonlyArray<{ fleetId: string; n: number }>, windowDays: number,
  opts: { wasOff?: boolean; paramsEdited?: boolean; weaker?: boolean } = {}): { title: string; body: string } {
  const hit = byFleet.filter((x) => x.n > 0);
  const total = hit.reduce((t, x) => t + x.n, 0);
  const when = WINDOW_WORDS[windowDays] ?? `In the last ${windowDays} days`;
  const past = opts.wasOff ? 'It was off, so there’s nothing to go by.'
    : total === 0 ? `${when} it wouldn’t have acted in any fleet.`
    : `${when} it would have acted ${fmtCount(total)} time${total === 1 ? '' : 's'} in ${hit.length} fleet${hit.length === 1 ? '' : 's'}: ${hit.map((x) => `${x.fleetId} (${fmtCount(x.n)})`).join(', ')}.`;
  const parts = [`When it acts, it will ${ACTS[response]}.`, past];
  if (opts.paramsEdited && !opts.wasOff) parts.push(CURRENT);
  if (opts.weaker) parts.push('This change also loosens its settings, so fleets that rely on it will be less protected.');
  return { title: `Enforce the ${name} in ${fleets} fleet${fleets === 1 ? '' : 's'}?`, body: parts.join(' ') };
}

/** A looser org rule, or (`dept`, its name) a looser department rule beside the org's. */
export function weakerConfirm(name: string, fleets: number, dept?: string): { title: string; body: string } {
  return {
    title: `Make ${dept ? possessive(dept) : 'the org’s'} ${name} weaker in ${fleets} fleet${fleets === 1 ? '' : 's'}?`,
    body: `Fleets that rely on it will be less protected. ${dept ? 'The org’s rule stays.' : 'Their own rules stay as they are.'}`,
  };
}

/** A department rule turned Off (§3.2): it comes off the department's fleets; the org's stays. */
export function offConfirm(dept: string, name: string, fleets: number): { title: string; body: string } {
  return { title: 'Make it weaker?', body: `${possessive(dept)} ${name} rule comes off ${fleets} fleet${fleets === 1 ? '' : 's'}. The org’s rule stays.` };
}

// ── Changes (the org's audit log) ───────────────────────────────────

const modeWord = (m: OrgRuleMode) => MODE_LABEL[m];
type SaveChange = Extract<BaselineChange, { kind: 'save' }>['changes'][number];

function paramsLine(ruleType: string, b: Record<string, unknown>, a: Record<string, unknown>): string | null {
  const added = (x: string[], y: string[]) => y.filter((v) => !x.includes(v));
  switch (ruleType) {
    case 'model_allowlist': {
      const was = list(b.allowedModels); const now = list(a.allowedModels);
      const plus = added(was, now); const minus = added(now, was);
      const one = (verb: string, xs: string[]) => (xs.length === 1 ? `${verb} ${xs[0]}` : `${verb} ${xs.length} models`);
      return [plus.length && one('Added', plus), minus.length && one('Removed', minus)].filter(Boolean).join(', ') || null;
    }
    case 'keyword': {
      const was = list(b.keywords); const now = list(a.keywords);
      const say = (k: string) => (isMarker(k) ? 'a marker' : `“${k}”`);
      const plus = added(was, now); const minus = added(now, was);
      const one = (verb: string, xs: string[]) => (xs.length === 1 ? `${verb} ${say(xs[0])}` : `${verb} ${xs.length} words`);
      return [plus.length && one('Added', plus), minus.length && one('Removed', minus)].filter(Boolean).join(', ') || null;
    }
    case 'spend_cap': return num(b.dailyCap) !== num(a.dailyCap) || b.unit !== a.unit || b.scope !== a.scope ? `${money(b)} → ${money(a)}` : null;
    case 'loop_breaker':
    case 'block_streak': return num(b.threshold) !== num(a.threshold) ? `${num(b.threshold)} → ${num(a.threshold)}` : null;
  }
  return null;
}

/** One rule's change in words: "Model allowlist Watch → Enforce". */
export function changeText(c: SaveChange): string {
  const name = nameOf(c.ruleType);
  if (!c.before && c.after) return `${name} added, ${modeWord(c.after.mode)}`;
  if (c.before && !c.after) return `${name} removed`;
  if (!c.before || !c.after) return name;
  const parts: string[] = [];
  if (c.before.mode !== c.after.mode) parts.push(`${modeWord(c.before.mode)} → ${modeWord(c.after.mode)}`);
  const p = paramsLine(c.ruleType, c.before.params ?? {}, c.after.params ?? {});
  if (p) parts.push(p);
  const rb = responseOf({ ruleType: c.ruleType, response: c.before.response });
  const ra = responseOf({ ruleType: c.ruleType, response: c.after.response });
  if (rb !== ra) parts.push(`when enforced, ${RESPONSE_LABEL[ra].toLowerCase()}`);
  if (c.before.alsoNotify !== c.after.alsoNotify) parts.push(c.after.alsoNotify ? 'also alert' : 'no extra alert');
  return `${name} ${parts.join(', ') || 'changed'}`;
}

const fleetsText = (verb: string, fs: string[]) => (fs.length === 1 ? `${verb} ${fs[0]}` : `${verb} ${fs.length} fleets`);

/** An entry in words: the setup save reads "Baseline set up · 5 rules, all Watch". */
export function entryText(e: BaselineChange): string {
  if (e.kind === 'unreadable') return 'Changed';
  if (e.kind === 'exclusions') return [e.leftOut.length && fleetsText('Left out', e.leftOut), e.putBack.length && fleetsText('Put back', e.putBack)].filter(Boolean).join(', ') || 'Fleets unchanged';
  if (e.department !== undefined) return `${e.department}: ${e.changes.map(changeText).join('; ') || 'changed'}`;
  if (e.changes.length > 1 && e.changes.every((c) => !c.before && c.after)) {
    const modes = new Set(e.changes.map((c) => c.after!.mode));
    const how = modes.size === 1 ? `all ${modeWord([...modes][0])}` : [...modes].map((m) => `${e.changes.filter((c) => c.after!.mode === m).length} ${modeWord(m)}`).join(', ');
    return `Baseline set up · ${e.changes.length} rules, ${how}`;
  }
  return e.changes.map(changeText).join('; ');
}

export interface ChangeLine { id: string; actor: string; text: string; createdAt: string; applied: number | null; of: number }

type Target = { ruleType: string; id: string; version: number } | { ruleType: string; removed: true; id?: string };

/**
 * The Changes row and list: each entry, newest first. A save says how many
 * covered fleets have taken it: it brought each rule it changed to a version,
 * and a fleet took it when the engine confirmed that version or a later one.
 * The versions are worked back from the current ones; past a rule's removal,
 * or past an entry this page couldn't read, they can't be, and the count is
 * left out. A removal is taken once the engine's `on` no longer holds that
 * rule's id (department managers MVP §5.5: a department's rule of the same
 * kind may stay); an older entry without the id, once no rule of its type is
 * left. Fleets left out or put back carry no count.
 */
export function changeLines(entries: readonly BaselineChange[], rules: readonly OrgRule[], statuses: readonly BaselineStatus[], covered: readonly string[]): ChangeLine[] {
  const cur = new Map<string, { id: string; version: number } | null>(rules.map((r) => [r.ruleType, { id: r.id, version: r.version }]));
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const sorted = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const out: ChangeLine[] = [];
  let lost = false;
  for (const e of sorted) {
    if (e.kind === 'unreadable') { lost = true; continue; }
    const line = { id: e.id, actor: e.actor ?? 'An admin', text: entryText(e), createdAt: e.createdAt, of: covered.length };
    // Fleets left out or put back, and a department's rules (its own page counts those), carry no count.
    if (e.kind === 'exclusions' || e.department !== undefined) { out.push({ ...line, applied: null }); continue; }
    const targets: Array<Target | null> = [];
    for (const c of e.changes) {
      const now = lost ? null : cur.get(c.ruleType);
      if (c.after) {
        targets.push(now ? { ruleType: c.ruleType, id: now.id, version: now.version } : null);
        cur.set(c.ruleType, now && c.before && now.version > 1 ? { id: now.id, version: now.version - 1 } : null);
      } else {
        targets.push({ ruleType: c.ruleType, removed: true, id: c.ruleId });
        // Before a removal the rule had another id and version this page doesn't have.
        cur.set(c.ruleType, null);
      }
    }
    const known = !lost && targets.every(Boolean);
    const applied = known
      ? covered.filter((f) => {
          const s = by.get(f);
          if (!s) return false;
          return (targets as Target[]).every((t) => ('removed' in t
            ? s.status !== 'pending' && (t.id && s.on ? !s.on.includes(t.id) : !s.rules.some((x) => x.ruleType === t.ruleType && x.ruleId))
            : s.rules.some((x) => x.orgRuleId === t.id && x.version >= t.version && !!x.ruleId && !x.error)));
        }).length
      : null;
    out.push({ ...line, applied });
  }
  return out;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** An audit entry (baseline.save or baseline.exclusions), kept as unreadable when its details aren't shaped as those write them. */
export function parseChange(row: { id: string; actor: string | null; createdAt: string; action: string; details: unknown }): BaselineChange {
  const base = { id: row.id, actor: row.actor, createdAt: row.createdAt };
  const d = row.details && typeof row.details === 'object' ? (row.details as Record<string, unknown>) : null;
  if (row.action === 'baseline.exclusions' && d) return { ...base, kind: 'exclusions', leftOut: strings(d.leftOut), putBack: strings(d.putBack) };
  // A department's save never changes an org rule's version, so one this page can't read leaves the org's counts alone.
  const department = row.action === 'department_rules.save' ? (typeof d?.department === 'string' ? d.department : 'A department') : undefined;
  const departmentId = department !== undefined && typeof d?.departmentId === 'string' ? { departmentId: d.departmentId } : {};
  if (department !== undefined && (!d || !Array.isArray(d.changes))) return { ...base, kind: 'save', department, ...departmentId, changes: [] };
  if ((row.action !== 'baseline.save' && department === undefined) || !d || !Array.isArray(d.changes)) return { ...base, kind: 'unreadable' };
  const snap = (v: unknown): RuleSnap | null => {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (o.mode !== 'off' && o.mode !== 'watch' && o.mode !== 'enforce') return null;
    return { mode: o.mode, response: (typeof o.response === 'string' ? o.response : null) as OrgRuleResponse | null, alsoNotify: o.alsoNotify === true, params: o.params && typeof o.params === 'object' ? (o.params as Record<string, unknown>) : {} };
  };
  const changes: SaveChange[] = [];
  for (const c of d.changes) {
    if (!c || typeof c !== 'object' || typeof (c as Record<string, unknown>).ruleType !== 'string') return department !== undefined ? { ...base, kind: 'save', department, ...departmentId, changes: [] } : { ...base, kind: 'unreadable' };
    const o = c as Record<string, unknown>;
    changes.push({ ruleType: o.ruleType as string, ...(typeof o.ruleId === 'string' && { ruleId: o.ruleId }), before: snap(o.before), after: snap(o.after) });
  }
  if (department !== undefined) return { ...base, kind: 'save', department, ...departmentId, changes };
  return changes.length ? { ...base, kind: 'save', changes } : { ...base, kind: 'unreadable' };
}

// ── The grid ────────────────────────────────────────────────────────

/** The rule types of the org rules the engine holds in this fleet: the grid's Org tags. */
export function orgTypesIn(fleet: SnapshotFleet | undefined, rules: readonly OrgRule[]): Set<string> {
  if (!fleet?.exists) return new Set();
  const typeOf = new Map(rules.map((r) => [r.id, r.ruleType]));
  return new Set((fleet.orgRules ?? []).map((o) => typeOf.get(o.orgRuleId)).filter((t): t is OrgRuleType => !!t));
}

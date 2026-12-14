// The org console's Org baseline card (org baseline rules spec Rev 2, §3.1,
// §3.2), worked out from what the page read: the org's rules, the fleets left
// out, each fleet's last sync (org_rule_status) and the engine snapshot. Pure
// functions, no server imports, unit-tested. Every count is taken from the
// fleet list the page has now.

import { RESPONSE_LABEL, RULE_CATEGORY, RULE_LABELS } from '@/lib/governance';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { isMarker } from '@/lib/controls-view';
import { fmtCount } from '@/lib/format';
import { MODE_LABEL } from '@/lib/vocab';
import type { SnapshotFleet } from '@/lib/org-snapshot';

export const BASELINE_TYPES = ['model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak'] as const;
export type BaselineType = (typeof BASELINE_TYPES)[number];
export type BaselineMode = 'off' | 'watch' | 'enforce';
export type BaselineResponse = 'notify' | 'block' | 'pause' | 'stop';

/** One org rule as the page has it (org_rules; the same shape as org-baseline-sync's OrgRule). */
export interface BaselineRule {
  id: string;
  ruleType: BaselineType;
  params: Record<string, unknown>;
  mode: BaselineMode;
  response: BaselineResponse | null;
  alsoNotify: boolean;
  version: number;
  changedBy: string | null;
  changedAt: string;
}

/** One fleet's last sync (org_rule_status). */
export interface BaselineStatus {
  fleetId: string;
  status: 'pending' | 'applied' | 'partial' | 'failed';
  error: string | null;
  rules: Array<{ orgRuleId: string; ruleType: string; version: number; ruleId?: string; error?: string }>;
  updatedAt: string;
}

/** A rule's state before or after a change, as the audit log keeps it. */
export interface RuleSnap { mode: BaselineMode; response: BaselineResponse | null; alsoNotify: boolean; params: Record<string, unknown> }

/** One `baseline.save` entry of the org's audit log. */
export interface BaselineChange {
  id: string;
  actor: string | null;
  createdAt: string;
  changes: Array<{ ruleType: string; before: RuleSnap | null; after: RuleSnap | null }>;
}

/** Everything the card needs, read by the page for an owner or admin with WR_ORG_BASELINE on. */
export interface BaselineData {
  rules: BaselineRule[];
  excluded: string[];
  statuses: BaselineStatus[];
  changes: BaselineChange[];
  /** The server's clock when read, ISO: a pending fleet older than PENDING_MS is no longer in progress. */
  readAt: string;
  /** Read only when the org has no rules yet: the setup sheet's starting values. */
  setup?: { models: string[] | null; busiestDayUsd: number | null };
}

/** The engine's /internal/org-models window: the allowlist starts with the models agents asked for in these last days. */
export const ORG_MODELS_DAYS = 7;
/** The spend cap's blended rate (decision O3): dollars per million tokens. */
export const BLENDED_USD_PER_M = 3;
/** A save's fan-out gives up starting batches after 2 minutes: a fleet still pending after this wasn't reached. */
export const PENDING_MS = 3 * 60_000;

export const RULE_NAME: Record<BaselineType, string> = {
  model_allowlist: RULE_LABELS.model_allowlist, spend_cap: RULE_LABELS.spend_cap, keyword: RULE_LABELS.keyword,
  loop_breaker: RULE_LABELS.loop_breaker, block_streak: RULE_LABELS.block_streak,
};
export const RULE_CAT: Record<BaselineType, string> = {
  model_allowlist: RULE_CATEGORY.model_allowlist, spend_cap: RULE_CATEGORY.spend_cap, keyword: RULE_CATEGORY.keyword,
  loop_breaker: RULE_CATEGORY.loop_breaker, block_streak: RULE_CATEGORY.block_streak,
};

const isType = (t: string): t is BaselineType => (BASELINE_TYPES as readonly string[]).includes(t);
const nameOf = (t: string) => (isType(t) ? RULE_NAME[t] : t);

/** The response a rule acts with: its own, else the engine's default for the type. */
export const responseOf = (r: Pick<BaselineRule, 'ruleType' | 'response'>): BaselineResponse => r.response ?? (r.ruleType === 'block_streak' ? 'pause' : 'block');

/** The "When enforced" choices, as the fleet's Controls page offers them for each type (controls-view TYPE_RESPONSES). */
export const RESPONSES_FOR: Record<BaselineType, BaselineResponse[]> = {
  model_allowlist: ['block', 'pause', 'stop', 'notify'], spend_cap: ['block', 'pause', 'stop', 'notify'], keyword: ['block', 'pause', 'stop', 'notify'],
  loop_breaker: ['block', 'pause', 'stop', 'notify'], block_streak: ['pause', 'stop', 'notify'],
};
export const RESPONSE_TEXT = RESPONSE_LABEL;

// ── Fleets ──────────────────────────────────────────────────────────

/** The fleets the baseline can cover (B4): the console's fleets, never Sandbox ones, in the page's order. */
export function eligibleFleets(fleetIds: readonly string[]): string[] {
  return [...new Set(fleetIds)].filter((f) => !isSandboxFleetId(f));
}

export interface Coverage { eligible: string[]; covered: string[]; leftOut: string[] }

/** Covered = eligible less left out; only fleets still in the org count as left out. */
export function coverage(fleetIds: readonly string[], excluded: readonly string[]): Coverage {
  const eligible = eligibleFleets(fleetIds);
  const out = new Set(excluded);
  return { eligible, covered: eligible.filter((f) => !out.has(f)), leftOut: eligible.filter((f) => out.has(f)) };
}

export type FleetState = 'full' | 'partial' | 'none' | 'pending';

/** The org rules the engine has confirmed on this fleet at their current settings. */
export function confirmedRules(s: BaselineStatus | undefined, rules: readonly BaselineRule[]): BaselineRule[] {
  if (!s) return [];
  return rules.filter((r) => s.rules.some((x) => x.orgRuleId === r.id && x.version === r.version && !!x.ruleId && !x.error));
}

/**
 * A covered fleet's state: `full` only when the engine has confirmed every org
 * rule at its current settings; `pending` while a save's sync is on its way
 * (not past PENDING_MS); otherwise `partial` (some on) or `none`.
 */
export function fleetState(s: BaselineStatus | undefined, rules: readonly BaselineRule[], now: number): FleetState {
  if (rules.length === 0) return 'full';
  if (s?.status === 'pending' && now - Date.parse(s.updatedAt) < PENDING_MS) return 'pending';
  const on = confirmedRules(s, rules).length;
  if (on === rules.length && s?.status === 'applied') return 'full';
  return on > 0 ? 'partial' : 'none';
}

export interface Attention { fleetId: string; rules: BaselineType[]; reason: string; next: string }

const FULL = /up to \d+ rules/i;
const OWNER_OPEN = /owner needs to open it/i;

/** What to do about a fleet that couldn't take a rule, from the reason. */
export function nextStep(reason: string): string {
  if (FULL.test(reason)) return 'Ask its owner to remove one, then Retry.';
  if (OWNER_OPEN.test(reason)) return 'Ask its owner to open it once, then Retry.';
  return 'Retry.';
}

/** Each covered fleet missing an org rule (not in progress), with the rules, the engine's reason and what to do. */
export function needsAttention(cov: Coverage, rules: readonly BaselineRule[], statuses: readonly BaselineStatus[], now: number): Attention[] {
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const out: Attention[] = [];
  for (const f of cov.covered) {
    const s = by.get(f);
    const state = fleetState(s, rules, now);
    if (state === 'full' || state === 'pending') continue;
    const on = new Set(confirmedRules(s, rules).map((r) => r.id));
    const missing = rules.filter((r) => !on.has(r.id));
    const ruleError = missing.map((r) => s?.rules.find((x) => x.orgRuleId === r.id)?.error).find(Boolean);
    const reason = ruleError ?? s?.error ?? (s?.status === 'pending' ? 'Not added yet.' : s ? 'WhiteRoom didn’t confirm these rules.' : 'Not added yet.');
    out.push({ fleetId: f, rules: missing.map((r) => r.ruleType), reason, next: nextStep(reason) });
  }
  return out;
}

export interface Summary {
  rulesOn: number; enforce: number; watch: number; off: number;
  covered: number; eligible: number; leftOut: number;
  full: number; partly: number; notAdded: number; pending: number;
  attention: number;
}

export function summarize(cov: Coverage, rules: readonly BaselineRule[], statuses: readonly BaselineStatus[], now: number): Summary {
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const n = { full: 0, partial: 0, none: 0, pending: 0 };
  for (const f of cov.covered) {
    const st = fleetState(by.get(f), rules, now);
    n[st === 'full' ? 'full' : st === 'partial' ? 'partial' : st === 'none' ? 'none' : 'pending']++;
  }
  return {
    rulesOn: rules.filter((r) => r.mode !== 'off').length,
    enforce: rules.filter((r) => r.mode === 'enforce').length,
    watch: rules.filter((r) => r.mode === 'watch').length,
    off: rules.filter((r) => r.mode === 'off').length,
    covered: cov.covered.length, eligible: cov.eligible.length, leftOut: cov.leftOut.length,
    full: n.full, partly: n.partial, notAdded: n.none, pending: n.pending,
    attention: n.partial + n.none,
  };
}

// ── What a rule caught ──────────────────────────────────────────────

/** What one org rule did in each covered fleet, in the window: acted (Enforce) or would have (Watch). */
export function caughtByFleet(rule: BaselineRule, fleets: readonly SnapshotFleet[], covered: readonly string[]): Array<{ fleetId: string; n: number }> {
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

const DONE: Record<BaselineResponse, string> = { block: 'Blocked', pause: 'Paused', stop: 'Stopped', notify: 'Alerted' };
const WOULD: Record<BaselineResponse, string> = { block: 'Would have blocked', pause: 'Would have paused', stop: 'Would have stopped', notify: 'Would have alerted' };

/** "Would have blocked" in Watch, "Blocked" in Enforce; Repeated blocks says paused. */
export function caughtVerb(rule: Pick<BaselineRule, 'mode' | 'ruleType' | 'response'>): string {
  return rule.mode === 'enforce' ? DONE[responseOf(rule)] : WOULD[responseOf(rule)];
}

/** A rule row's one line: "Would have blocked 41 in 3 fleets". */
export function caughtLine(rule: BaselineRule, byFleet: ReadonlyArray<{ n: number }>): string {
  if (rule.mode === 'off') return 'Off';
  const n = byFleet.reduce((t, x) => t + x.n, 0);
  const f = byFleet.filter((x) => x.n > 0).length;
  return n === 0 ? 'Nothing caught' : `${caughtVerb(rule)} ${fmtCount(n)} in ${f} fleet${f === 1 ? '' : 's'}`;
}

/** Would have acted: what the org's Watch rules would have done in covered fleets, in the window. */
export function wouldHaveActed(rules: readonly BaselineRule[], fleets: readonly SnapshotFleet[], covered: readonly string[]): Array<{ rule: BaselineRule; n: number }> {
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
export function valueLine(ruleType: BaselineType, p: Record<string, unknown>): string {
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

// ── Starting values (setup) ─────────────────────────────────────────

/** About twice the busiest agent's day, in whole dollars; $50 when there's no spend to go by. */
export function startingCap(busiestDayUsd: number | null): number {
  if (!busiestDayUsd || busiestDayUsd <= 0) return 50;
  return Math.max(1, Math.ceil(busiestDayUsd * 2));
}

/**
 * The busiest agent's day, in dollars at the blended rate (O3): the agent with
 * the most tokens in the window, over the window's days. Null with no tokens
 * (or an engine that doesn't send them).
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

/** The setup sheet's starting rules (§1 table), all Watch. */
export function starterParams(models: readonly string[], cap: number): Record<BaselineType, Record<string, unknown>> {
  return {
    model_allowlist: { allowedModels: [...new Set(models)].sort() },
    spend_cap: { dailyCap: cap, scope: 'day', unit: 'dollars' },
    keyword: { keywords: [], where: 'incoming', wholeWord: true },
    loop_breaker: { threshold: 5, scope: 'run', ignoreTools: [] },
    block_streak: { threshold: 3 },
  };
}

// ── Confirms ────────────────────────────────────────────────────────

const RANK: Record<BaselineMode, number> = { off: 0, watch: 1, enforce: 2 };
const RESP_RANK: Record<BaselineResponse, number> = { notify: 0, block: 1, pause: 2, stop: 3 };

/**
 * Whether a change makes the rule weaker: a lower mode, a softer response, a
 * higher cap or count, more models allowed or fewer keywords.
 */
export function isWeaker(ruleType: BaselineType, before: RuleSnap, after: RuleSnap): boolean {
  if (RANK[after.mode] < RANK[before.mode]) return true;
  if (after.mode === 'off') return false;
  const rb = responseOf({ ruleType, response: before.response });
  const ra = responseOf({ ruleType, response: after.response });
  if (before.mode === 'enforce' && after.mode === 'enforce' && RESP_RANK[ra] < RESP_RANK[rb]) return true;
  const b = before.params;
  const a = after.params;
  switch (ruleType) {
    case 'spend_cap': return a.unit === b.unit && a.scope === b.scope && (num(a.dailyCap) ?? 0) > (num(b.dailyCap) ?? 0);
    case 'loop_breaker':
    case 'block_streak': return (num(a.threshold) ?? 0) > (num(b.threshold) ?? 0);
    case 'model_allowlist': { const was = new Set(list(b.allowedModels)); return list(a.allowedModels).some((m) => !was.has(m)); }
    case 'keyword': { const now = new Set(list(a.keywords).map((k) => k.toLowerCase())); return list(b.keywords).some((k) => !now.has(k.toLowerCase())); }
  }
}

const ACTS: Record<BaselineResponse, string> = { block: 'block the call', pause: 'pause the agent', stop: 'stop the agent', notify: 'send an alert and let the call through' };
const WINDOW_WORDS: Record<number, string> = { 1: 'In the last 24 hours', 7: 'In the last 7 days', 30: 'In the last 30 days' };

/** Watch → Enforce, asked first (§3.2), naming the counts by fleet. */
export function enforceConfirm(name: string, response: BaselineResponse, fleets: number, byFleet: ReadonlyArray<{ fleetId: string; n: number }>, windowDays: number): { title: string; body: string } {
  const hit = byFleet.filter((x) => x.n > 0);
  const total = hit.reduce((t, x) => t + x.n, 0);
  const when = WINDOW_WORDS[windowDays] ?? `In the last ${windowDays} days`;
  const past = total === 0
    ? `${when} it wouldn’t have acted in any fleet.`
    : `${when} it would have acted ${fmtCount(total)} time${total === 1 ? '' : 's'} in ${hit.length} fleet${hit.length === 1 ? '' : 's'}: ${hit.map((x) => `${x.fleetId} (${fmtCount(x.n)})`).join(', ')}.`;
  return { title: `Enforce the ${name} in ${fleets} fleet${fleets === 1 ? '' : 's'}?`, body: `When it acts, it will ${ACTS[response]}. ${past}` };
}

export function weakerConfirm(name: string, fleets: number): { title: string; body: string } {
  return { title: `Make the org’s ${name} weaker in ${fleets} fleet${fleets === 1 ? '' : 's'}?`, body: 'Fleets that rely on it will be less protected. Their own rules stay as they are.' };
}

// ── Changes (the org's audit log) ───────────────────────────────────

const modeWord = (m: BaselineMode) => MODE_LABEL[m];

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
    case 'spend_cap': return num(b.dailyCap) !== num(a.dailyCap) || b.unit !== a.unit ? `${money(b).replace(/ per .*/, '')} → ${money(a).replace(/ per .*/, '')}` : null;
    case 'loop_breaker':
    case 'block_streak': return num(b.threshold) !== num(a.threshold) ? `${num(b.threshold)} → ${num(a.threshold)}` : null;
  }
  return null;
}

/** One rule's change in words: "Model allowlist Watch → Enforce". */
export function changeText(c: BaselineChange['changes'][number]): string {
  const name = nameOf(c.ruleType);
  if (!c.before && c.after) return `${name} added, ${modeWord(c.after.mode)}`;
  if (c.before && !c.after) return `${name} removed`;
  if (!c.before || !c.after) return name;
  const parts: string[] = [];
  if (c.before.mode !== c.after.mode) parts.push(`${modeWord(c.before.mode)} → ${modeWord(c.after.mode)}`);
  const p = paramsLine(c.ruleType, c.before.params ?? {}, c.after.params ?? {});
  if (p) parts.push(p);
  const rb = responseOf({ ruleType: c.ruleType as BaselineType, response: c.before.response });
  const ra = responseOf({ ruleType: c.ruleType as BaselineType, response: c.after.response });
  if (rb !== ra) parts.push(`when enforced, ${RESPONSE_LABEL[ra].toLowerCase()}`);
  if (c.before.alsoNotify !== c.after.alsoNotify) parts.push(c.after.alsoNotify ? 'also alert' : 'no extra alert');
  return `${name} ${parts.join(', ') || 'changed'}`;
}

/** An entry's changes in words: the setup save reads "Baseline set up · 5 rules, all Watch". */
export function entryText(e: BaselineChange): string {
  if (e.changes.length > 1 && e.changes.every((c) => !c.before && c.after)) {
    const modes = new Set(e.changes.map((c) => c.after!.mode));
    const how = modes.size === 1 ? `all ${modeWord([...modes][0])}` : [...modes].map((m) => `${e.changes.filter((c) => c.after!.mode === m).length} ${modeWord(m)}`).join(', ');
    return `Baseline set up · ${e.changes.length} rules, ${how}`;
  }
  return e.changes.map(changeText).join('; ');
}

export interface ChangeLine { id: string; actor: string; text: string; createdAt: string; applied: number | null; of: number }

/**
 * The Changes row and list: each save, newest first, with how many covered
 * fleets have taken it. A save brought each rule it changed to a version; a
 * fleet took it when the engine confirmed that version or a later one. The
 * versions are worked back from the current ones; past a rule's removal they
 * can't be, and the count is left out.
 */
export function changeLines(entries: readonly BaselineChange[], rules: readonly BaselineRule[], statuses: readonly BaselineStatus[], covered: readonly string[]): ChangeLine[] {
  const cur = new Map<string, { id: string; version: number } | null>(rules.map((r) => [r.ruleType, { id: r.id, version: r.version }]));
  const by = new Map(statuses.map((s) => [s.fleetId, s]));
  const sorted = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sorted.map((e) => {
    // What each change brought its rule to; null where that can't be known.
    const targets: Array<{ ruleType: string; id: string; version: number } | { ruleType: string; removed: true } | null> = [];
    for (const c of e.changes) {
      const now = cur.get(c.ruleType);
      if (c.after) {
        targets.push(now ? { ruleType: c.ruleType, id: now.id, version: now.version } : null);
        cur.set(c.ruleType, now && c.before && now.version > 1 ? { id: now.id, version: now.version - 1 } : null);
      } else {
        targets.push({ ruleType: c.ruleType, removed: true });
        // Before a removal the rule had another id and version this page doesn't have.
        cur.set(c.ruleType, null);
      }
    }
    const known = targets.every(Boolean);
    const applied = known
      ? covered.filter((f) => {
          const s = by.get(f);
          if (!s) return false;
          return targets.every((t) => ('removed' in t!
            ? s.status !== 'pending' && !s.rules.some((x) => x.ruleType === t!.ruleType && x.ruleId)
            : s.rules.some((x) => x.orgRuleId === (t as { id: string }).id && x.version >= (t as { version: number }).version && !!x.ruleId && !x.error)));
        }).length
      : null;
    return { id: e.id, actor: e.actor ?? 'An admin', text: entryText(e), createdAt: e.createdAt, applied, of: covered.length };
  });
}

/** An audit entry's details, kept only when shaped as a baseline save writes them. */
export function parseChange(row: { id: string; actor: string | null; createdAt: string; details: unknown }): BaselineChange | null {
  const d = row.details && typeof row.details === 'object' ? (row.details as Record<string, unknown>) : null;
  if (!d || !Array.isArray(d.changes)) return null;
  const snap = (v: unknown): RuleSnap | null => {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (o.mode !== 'off' && o.mode !== 'watch' && o.mode !== 'enforce') return null;
    return { mode: o.mode, response: (typeof o.response === 'string' ? o.response : null) as BaselineResponse | null, alsoNotify: o.alsoNotify === true, params: o.params && typeof o.params === 'object' ? (o.params as Record<string, unknown>) : {} };
  };
  const changes = d.changes.flatMap((c) => {
    if (!c || typeof c !== 'object' || typeof (c as Record<string, unknown>).ruleType !== 'string') return [];
    const o = c as Record<string, unknown>;
    return [{ ruleType: o.ruleType as string, before: snap(o.before), after: snap(o.after) }];
  });
  return changes.length ? { id: row.id, actor: row.actor, createdAt: row.createdAt, changes } : null;
}

// ── The grid ────────────────────────────────────────────────────────

/** The rule types of the org rules the engine holds in this fleet: the grid's Org tags. */
export function orgTypesIn(fleet: SnapshotFleet | undefined, rules: readonly BaselineRule[]): Set<string> {
  if (!fleet?.exists) return new Set();
  const typeOf = new Map(rules.map((r) => [r.id, r.ruleType]));
  return new Set((fleet.orgRules ?? []).map((o) => typeOf.get(o.orgRuleId)).filter((t): t is BaselineType => !!t));
}

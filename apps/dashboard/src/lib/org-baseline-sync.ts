import 'server-only';
import { createHash } from 'node:crypto';

// Org baseline rules (spec Rev 2, §5.3): putting the org's rules on a fleet.
//
// Server-only and NOT a 'use server' module: everything here takes a fleet or
// organization id. The callers decide who may ask: lib/org-baseline-actions.ts
// (owners and admins, their own org), lib/org-baseline-heal.ts (the fleet's
// owner) and the hooks after membership and fleet changes.
//
// One function, syncOrgFleet, sends the engine the fleet's full list of org
// rules and its owner's department's rules (fleetRules; empty when the fleet
// isn't covered) under the org's baseline_gen, read together in one
// REPEATABLE READ snapshot. Department rules go whatever WR_ORG_DEPARTMENTS
// says: the engine takes off any org-managed rule a sync leaves out. The
// engine refuses a lower gen than the one it has, so syncs that arrive out of
// order end on the newest. Same input twice gives the same result, so any of
// them may be repeated.
//
// Behind WR_ORG_BASELINE: off, nothing here reads, writes or sends anything.

import { fleetOwners } from '@/lib/control-auth';
import { recordControlAction } from '@/lib/control-actions';
import { readCred, type CredColumn } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { engineAuthHeaders, PROXY_URL } from '@/lib/whiteroom/client';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { fleetRules, isCovered, keywordSet, ORG_SYNC_ACTION } from '@/lib/org-baseline-params';
import { defaultResponse } from '@/lib/org-rule-responses';
import { bumpOrgGen, coveredAmong, memberDepartmentRules, ORG_RULE_COLUMNS, orgRuleOf, readOrgRules, type OrgRule, type RuleResult } from '@/lib/org-rules-model';
import { getActiveMembership } from '@/lib/org-membership';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

/** Sent with an org sync, set to the fleet's id; the engine takes org_rules_sync only with it. The fleet BFF never sends it. */
const ORG_SYNC_HEADER = 'x-wr-org-sync';
const SECRET_HEADER = 'x-wr-dashboard-secret';
const USER_HEADER = 'x-wr-dashboard-user';

/** Said for a fleet whose owner's stored token is missing or refused. */
export const OWNER_MUST_OPEN = 'Couldn’t add. The fleet’s owner needs to open it once.';
const BUSY = 'WhiteRoom was busy. Retry in a minute.';
const UNREACHABLE = 'Couldn’t reach WhiteRoom. Retry in a minute.';
const REFUSED = 'Couldn’t add. Retry in a minute.';
const GONE = 'This fleet no longer exists.';
const NOT_CONFIRMED = 'WhiteRoom didn’t confirm this rule. Retry.';
const STILL_STALE = 'Couldn’t add: the fleet has newer settings from elsewhere. Retry.';
const STILL_ON = 'A rule that should be gone is still on this fleet. Retry.';

/** A rule in the engine's org_rules_sync body. */
function wireRule(r: OrgRule): Record<string, unknown> {
  return {
    org_rule_id: r.id,
    rule_type: r.ruleType,
    params: r.params,
    mode: r.mode,
    ...(r.response && { response: r.response }),
    also_notify: r.alsoNotify,
  };
}

/** What one sync read in its snapshot, and what it decided. */
export interface SyncPlan {
  fleetId: string;
  /** The org whose number and rules the sync used; null: none (the fleet is in no org and never was, as far as is known). */
  orgId: string | null;
  gen: number;
  covered: boolean;
  /** The full list sent (fleetRules): empty when not covered. */
  rules: OrgRule[];
  /** x-wr-dashboard-user. */
  actor: string | null;
  owner: string | null;
  token: string | null;
}

export interface SyncState {
  fleetId: string;
  owner: string | null;
  /** The owner's active org, if any. */
  ownerOrg: string | null;
  /** The org the sync is for: the owner's, else the one the caller names (the org the fleet left). */
  orgId: string | null;
  gen: number;
  excluded: boolean;
  rules: Array<OrgRule & { actorExists: boolean }>;
  /** The owner's department's rules in this org; none when the owner isn't active in it. */
  deptRules: Array<OrgRule & { actorExists: boolean }>;
  ownerToken: string | null;
  /** The org's last recorded result for this fleet, rule by rule: what changed is judged against it. */
  prevRules: RuleResult[];
  /** The engine's `on` list as last recorded; null: not known. */
  prevOn: string[] | null;
}

/**
 * Covered (spec B4): the owner is an active member of the org the sync is
 * for, the fleet isn't a Sandbox one, and the admin hasn't left it out. Who
 * is named: the account whose change this follows (`by`); else the admin who last
 * saved, unless their account is gone or this is the owner's own self-heal;
 * then the owner. A fleet nobody holds any more
 * goes with the token and actor the caller had (the account that let it go).
 */
export function planSync(s: SyncState, opts: Pick<SyncOptions, 'selfHeal' | 'token' | 'actor' | 'by'> = {}): SyncPlan {
  const covered = isCovered(s.fleetId, !!s.owner && !!s.orgId && s.ownerOrg === s.orgId, s.excluded);
  const rules = covered ? fleetRules(s.rules, s.deptRules) : [];
  const lastSaved = [...s.rules, ...s.deptRules].sort((a, b) => b.changedAt.localeCompare(a.changedAt)).find((r) => r.changedBy && r.actorExists)?.changedBy ?? null;
  // The change's own actor, not whoever last saved a rule (spec O4).
  const actor = s.owner ? (opts.selfHeal ? s.owner : opts.by ?? lastSaved ?? s.owner) : opts.actor ?? null;
  const token = s.owner ? s.ownerToken : opts.token ?? null;
  return { fleetId: s.fleetId, orgId: s.orgId, gen: s.gen, covered, rules: rules.map(stripActor), actor, owner: s.owner, token };
}

const stripActor = ({ actorExists: _a, ...r }: OrgRule & { actorExists?: boolean }): OrgRule => { void _a; return r; };

/** The token the owner's own row holds for this fleet (their provisioned fleet first, then their link). */
async function ownerToken(q: Queryable, userId: string, fleetId: string): Promise<string | null> {
  const { rows } = await q.query(
    `SELECT t."table", t.plain, t.sealed FROM (
       SELECT 'users' AS "table", fleet_token AS plain, fleet_token_enc AS sealed, 0 AS ord FROM users WHERE id = $1 AND fleet_id = $2
       UNION ALL
       SELECT 'user_fleets', fleet_token, fleet_token_enc, 1 FROM user_fleets WHERE user_id = $1 AND fleet_id = $2
     ) t ORDER BY t.ord LIMIT 1`,
    [userId, fleetId],
  );
  const r = rows[0];
  if (!r) return null;
  try {
    return readCred(`${r.table}.fleet_token` as CredColumn, userId, r.plain ?? null, r.sealed ?? null);
  } catch {
    return null;
  }
}

/**
 * Everything a sync decides on, in one REPEATABLE READ snapshot, so it can't
 * send old rules under a new number. The fleet's owner and their org are read
 * here, not taken from the caller: a fleet that moved to another org is synced
 * for that org.
 */
async function readSyncState(fleetId: string, hintOrgId: string | null): Promise<SyncState> {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const owner = (await fleetOwners([fleetId], client)).get(fleetId) ?? null;
    const ownerOrg = owner ? (await getActiveMembership(owner, client))?.orgId ?? null : null;
    let orgId: string | null = ownerOrg ?? hintOrgId;
    if (!orgId) {
      // The org this fleet was last synced for: the one it left.
      orgId = (await client.query(`SELECT org_id FROM org_rule_status WHERE fleet_id = $1 ORDER BY updated_at DESC LIMIT 1`, [fleetId])).rows[0]?.org_id ?? null;
    }
    let gen = 0;
    let excluded = false;
    let rules: SyncState['rules'] = [];
    let deptRules: SyncState['deptRules'] = [];
    const org = orgId
      ? (await client.query(
        `SELECT o.baseline_gen::text AS gen,
                EXISTS (SELECT 1 FROM org_fleet_exclusions e WHERE e.org_id = o.id AND e.fleet_id = $2) AS excluded
           FROM organizations o WHERE o.id = $1`,
        [orgId, fleetId],
      )).rows[0]
      : undefined;
    if (org) {
      gen = Number(org.gen);
      excluded = org.excluded === true;
      const { rows } = await client.query(
        `SELECT ${ORG_RULE_COLUMNS}, (u.id IS NOT NULL) AS actor_exists
           FROM org_rules r LEFT JOIN users u ON u.id = r.changed_by
          WHERE r.org_id = $1 ORDER BY r.rule_type`,
        [orgId],
      );
      rules = rows.map((r) => ({ ...orgRuleOf(r), actorExists: r.actor_exists === true }));
      if (owner && ownerOrg && ownerOrg === orgId) deptRules = await memberDepartmentRules(ownerOrg, owner, client);
    } else {
      // No org at all: a number newer than any given out, with nothing to send but the removal.
      orgId = null;
      gen = Number((await client.query(`SELECT nextval('org_baseline_gen')::text AS gen`)).rows[0].gen);
    }
    const token = owner ? await ownerToken(client, owner, fleetId) : null;
    const prev = orgId
      ? (await client.query(`SELECT rules, on_ids FROM org_rule_status WHERE org_id = $1 AND fleet_id = $2`, [orgId, fleetId])).rows[0]
      : undefined;
    await client.query('COMMIT');
    return {
      fleetId, owner, ownerOrg, orgId, gen, excluded, rules, deptRules, ownerToken: token,
      prevRules: Array.isArray(prev?.rules) ? prev.rules : [], prevOn: idList(prev?.on_ids),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type SyncOutcome =
  /** `on`: the org-managed rule ids the engine says are on the fleet now; null when the reply didn't say. */
  | { outcome: 'applied' | 'partial' | 'failed'; error: string | null; rules: RuleResult[]; on: string[] | null }
  /** A newer gen is already there: superseded, not a failure. Nothing is recorded. */
  | { outcome: 'stale' };

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const idList = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null);

/**
 * What the engine's reply to org_rules_sync means for the fleet. A 200
 * without `on` confirms nothing (department managers MVP §5.5): failed, never
 * applied, so the engine that sends `on` must be live before this dashboard
 * (027's release order). Applied needs every rule sent confirmed and `on`
 * holding no other.
 */
export function outcomeOf(status: number, json: unknown, sent: OrgRule[]): SyncOutcome {
  const body = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  const asSent = (): RuleResult[] => sent.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version }));
  const on = idList(body.on);
  if (status === 200) {
    if (!on) return { outcome: 'failed', error: NOT_CONFIRMED, rules: asSent(), on: null };
    const replied = new Map<string, Record<string, unknown>>();
    if (Array.isArray(body.rules)) {
      for (const r of body.rules) if (r && typeof r === 'object' && str((r as Record<string, unknown>).orgRuleId)) replied.set((r as Record<string, unknown>).orgRuleId as string, r as Record<string, unknown>);
    }
    const rules = sent.map((r): RuleResult => {
      const got = replied.get(r.id);
      const error = got ? str(got.error) ?? (on.includes(r.id) ? undefined : NOT_CONFIRMED) : NOT_CONFIRMED;
      const ruleId = got ? str(got.ruleId) : undefined;
      const engineVersion = got && typeof got.version === 'number' ? got.version : undefined;
      return {
        orgRuleId: r.id, ruleType: r.ruleType, version: r.version,
        ...(ruleId && { ruleId }), ...(engineVersion !== undefined && { engineVersion }), ...(error && { error: error.slice(0, 300) }),
      };
    });
    const stillOn = on.some((id) => !sent.some((r) => r.id === id));
    const firstError = rules.find((r) => r.error)?.error ?? (stillOn ? STILL_ON : null);
    return { outcome: firstError ? 'partial' : 'applied', error: firstError, rules, on };
  }
  if (status === 409 && body.reason === 'stale') return { outcome: 'stale' };
  const error = status === 401 ? OWNER_MUST_OPEN
    : status === 503 ? BUSY
    : status === 404 ? GONE
    : status === 400 && str(body.error) ? (body.error as string).slice(0, 300)
    : REFUSED;
  // A 503 not_stored still says what is on the fleet.
  return { outcome: 'failed', error, rules: asSent(), on };
}

export interface SyncResult {
  fleetId: string;
  orgId: string | null;
  outcome: 'applied' | 'partial' | 'failed' | 'skipped';
  error?: string | null;
  /** Something on the fleet changed: a rule added, changed or taken off. */
  changed?: boolean;
}

/** The org keeps no line for this fleet any more. Best effort. */
async function dropStatus(orgId: string, fleetId: string): Promise<void> {
  await db().query(`DELETE FROM org_rule_status WHERE org_id = $1 AND fleet_id = $2`, [orgId, fleetId])
    .catch((e) => console.error('[org-baseline] status line not removed:', (e as Error).message));
}

/** Records a sync's result, never over one with a higher gen. Best effort. */
async function recordStatus(orgId: string, fleetId: string, gen: number, o: Exclude<SyncOutcome, { outcome: 'stale' }>): Promise<void> {
  try {
    await db().query(
      `INSERT INTO org_rule_status (org_id, fleet_id, gen, status, error, rules, on_ids, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (org_id, fleet_id) DO UPDATE
         SET gen = EXCLUDED.gen, status = EXCLUDED.status, error = EXCLUDED.error, rules = EXCLUDED.rules, on_ids = EXCLUDED.on_ids, updated_at = now()
         WHERE org_rule_status.gen <= EXCLUDED.gen`,
      [orgId, fleetId, gen, o.outcome, o.error, JSON.stringify(o.rules), o.on && JSON.stringify(o.on)],
    );
  } catch (err) {
    console.error('[org-baseline] sync status not recorded:', (err as Error)?.message);
  }
}

/**
 * The rules this sync actually changed on the fleet, judged against the
 * last recorded result: one the engine now holds at another rule or version
 * than before. Every rule sent when nothing was recorded. A removal changed
 * the fleet when rules were on it before.
 */
export function changedRules(prev: readonly RuleResult[], now: readonly RuleResult[]): RuleResult[] {
  const had = new Map(prev.filter((r) => r.ruleId).map((r) => [r.orgRuleId, r]));
  return now.filter((r) => {
    if (!r.ruleId || r.error) return false;
    const was = had.get(r.orgRuleId);
    if (!was || was.ruleId !== r.ruleId) return true;
    return r.engineVersion !== undefined ? was.engineVersion !== r.engineVersion : was.version !== r.version;
  });
}

/**
 * The org rules the engine held after the last recorded sync that this one
 * took off: not in the new result, and not in the engine's `on` (null: not
 * known, so none). Each keeps the fleet rule id it had.
 */
export function removedRules(prev: readonly RuleResult[], now: readonly RuleResult[], on: readonly string[] | null): RuleResult[] {
  if (!on) return [];
  return prev.filter((r) => r.ruleId && !r.error && !now.some((n) => n.orgRuleId === r.orgRuleId) && !on.includes(r.orgRuleId));
}

/**
 * The fleet's history names who made the change (spec §5.2): one row per org
 * rule this sync added, changed or took off, so the rule's entries find their
 * person (and the Controls page knows them as the org's: no Undo); plus one
 * with no rule whenever rules came off, for a removal whose fleet rule isn't
 * known. Nothing when nothing changed.
 */
export function whoBodies(changed: readonly RuleResult[], gone: readonly RuleResult[], removed: boolean): string[] {
  const ids = [...changed, ...gone].map((r) => JSON.stringify({ rule_id: r.ruleId }));
  return removed || gone.length ? [...ids, '{}'] : ids;
}
async function recordWho(actor: string, fleetId: string, bodies: string[]): Promise<void> {
  for (const body of bodies) await recordControlAction(actor, fleetId, ORG_SYNC_ACTION, body, '{}');
}

const SYNC_TIMEOUT_MS = 15_000;

/** Sends the plan to the engine; the outcome, never a throw. */
async function sendSync(plan: SyncPlan, timeoutMs = SYNC_TIMEOUT_MS): Promise<SyncOutcome> {
  const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
  if (!secret) return { outcome: 'failed', error: REFUSED, rules: outcomeRules(plan.rules), on: null };
  // Without the owner's token (or anyone to name) the engine can't open the fleet.
  if (!plan.token || !plan.actor) return { outcome: 'failed', error: OWNER_MUST_OPEN, rules: outcomeRules(plan.rules), on: null };
  try {
    const res = await fetch(`${PROXY_URL}/api/white-room`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...engineAuthHeaders(plan.token),
        [SECRET_HEADER]: secret,
        [USER_HEADER]: plan.actor,
        [ORG_SYNC_HEADER]: plan.fleetId,
      },
      body: JSON.stringify({ action: ORG_SYNC_ACTION, fleet_id: plan.fleetId, gen: plan.gen, rules: plan.rules.map(wireRule) }),
    });
    const json: unknown = await res.json().catch(() => null);
    return outcomeOf(res.status, json, plan.rules);
  } catch {
    return { outcome: 'failed', error: UNREACHABLE, rules: outcomeRules(plan.rules), on: null };
  }
}

const outcomeRules = (rules: OrgRule[]): RuleResult[] => rules.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: r.version }));

export interface SyncOptions {
  /** The owner's own visit to Controls: named as who acted. */
  selfHeal?: boolean;
  /** For a fleet nobody holds any more: the token and account that let it go. */
  token?: string | null;
  actor?: string | null;
  /** The account whose change this follows, named in the fleet's history: who saved, retried, or changed a membership or department. */
  by?: string | null;
  timeoutMs?: number;
  /** Self-heal: the engine's list showed org rules on the fleet, so emptying it is a change. */
  hadOrgRules?: boolean;
}

/**
 * Puts the org's current rules on one fleet (or takes them off), and records
 * the result in org_rule_status. `hintOrgId`: the org asking, or the one the
 * fleet just left; the fleet's owner's own org wins when there is one.
 * Never throws.
 */
export async function syncOrgFleet(hintOrgId: string | null, fleetId: string, opts: SyncOptions = {}): Promise<SyncResult> {
  if (!orgBaselineOn()) return { fleetId, orgId: hintOrgId, outcome: 'skipped' };
  // Sandbox fleets never carry org rules (spec §5.2): nothing to send.
  if (isSandboxFleetId(fleetId)) return { fleetId, orgId: hintOrgId, outcome: 'skipped' };
  let state: SyncState;
  let plan: SyncPlan;
  let o: SyncOutcome;
  try {
    state = await readSyncState(fleetId, hintOrgId);
    plan = planSync(state, opts);
    o = await sendSync(plan, opts.timeoutMs);
    if (o.outcome === 'stale') {
      // The fleet holds a higher gen, from an org it was in before: a new
      // number for this org (the global sequence), once, then the same again.
      if (plan.orgId) await bumpOrgGen(db(), plan.orgId);
      state = await readSyncState(fleetId, hintOrgId);
      plan = planSync(state, opts);
      o = await sendSync(plan, opts.timeoutMs);
      if (o.outcome === 'stale') o = { outcome: 'failed', error: STILL_STALE, rules: outcomeRules(plan.rules), on: null };
    }
  } catch (err) {
    console.error('[org-baseline] sync read failed:', (err as Error)?.message);
    // A fleet a save marked pending gets the error, so it shows as failed with Retry, not waiting forever.
    if (hintOrgId) {
      await db().query(`UPDATE org_rule_status SET status = 'failed', error = $3, updated_at = now() WHERE org_id = $1 AND fleet_id = $2 AND status = 'pending'`, [hintOrgId, fleetId, REFUSED])
        .catch((e) => console.error('[org-baseline] pending line not failed:', (e as Error).message));
    }
    return { fleetId, orgId: hintOrgId, outcome: 'failed', error: REFUSED };
  }
  const ok = o.outcome !== 'failed';
  // The owner left the org: once the rules are off (`on` empty), the org keeps no line for the fleet.
  const left = !state.ownerOrg && !!plan.orgId;
  if (plan.orgId) {
    if (left && o.outcome === 'applied') await dropStatus(plan.orgId, fleetId);
    // A failed sync changed nothing on the fleet: keep what it last confirmed, so only what's really missing shows.
    else await recordStatus(plan.orgId, fleetId, plan.gen, ok ? o : { ...o, rules: state.prevRules.length ? state.prevRules : o.rules, on: o.on ?? state.prevOn });
    // The fleet belongs to another org now: the asking org's old line for it goes.
    if (hintOrgId && hintOrgId !== plan.orgId && ok) {
      await dropStatus(hintOrgId, fleetId);
    }
  }
  const changed = ok ? changedRules(state.prevRules, o.rules) : [];
  // Rules taken off in a save that keeps others (a type removed from the baseline) as well as all of them.
  const gone = ok ? removedRules(state.prevRules, o.rules, o.on) : [];
  const removed = o.outcome === 'applied' && plan.rules.length === 0 && (opts.hadOrgRules === true || state.prevRules.some((r) => r.ruleId && !r.error));
  const bodies = whoBodies(changed, gone, removed);
  if (plan.actor && bodies.length) await recordWho(plan.actor, fleetId, bodies).catch((e) => console.error('[org-baseline] history not recorded:', (e as Error).message));
  return { fleetId, orgId: plan.orgId, outcome: o.outcome, error: o.error, changed: changed.length > 0 || gone.length > 0 || removed };
}

/** Per fleet in a fan-out: one slow fleet can't hold up its batch for long. */
const FAN_OUT_FLEET_MS = 5_000;

/**
 * Syncs many fleets for one org, 10 at a time (spec §5.3). No batch starts
 * after `deadline`: those fleets keep the row they have (pending after a
 * save) for Retry. The caller passes fleets already narrowed (covered,
 * owned, not Sandbox); syncOrgFleet skips a Sandbox one anyway. Never throws.
 */
export async function syncOrgFleets(orgId: string, fleetIds: readonly string[], { deadline = Infinity, timeoutMs = FAN_OUT_FLEET_MS, by }: { deadline?: number; timeoutMs?: number; by?: string | null } = {}): Promise<void> {
  for (let i = 0; i < fleetIds.length; i += 10) {
    if (Date.now() >= deadline) break;
    await Promise.all(fleetIds.slice(i, i + 10).map((f) => syncOrgFleet(orgId, f, { timeoutMs, by })));
  }
}

// -- Hooks: run after the change has committed, never inside its transaction.
//    None of them may make the change they follow fail: errors are caught and
//    the fleet's status says what happened.

/** The fleets this account owns (fleetOwner), not Sandbox ones. */
export async function ownedFleetIds(userId: string, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query(
    `SELECT fleet_id FROM users WHERE id = $1 AND fleet_id IS NOT NULL
     UNION SELECT fleet_id FROM user_fleets WHERE user_id = $1 AND fleet_id IS NOT NULL`,
    [userId],
  );
  const ids = rows.map((r) => r.fleet_id as string).filter((f) => !isSandboxFleetId(f));
  const owners = await fleetOwners(ids, q);
  return ids.filter((f) => owners.get(f) === userId);
}

async function quietly(what: string, fn: () => Promise<unknown>): Promise<void> {
  if (!orgBaselineOn()) return;
  try {
    await fn();
  } catch (err) {
    console.error(`[org-baseline] ${what} hook failed:`, (err as Error)?.message);
  }
}

/**
 * Marks these fleets `pending` at the org's current gen, right after a save
 * commits, before they are synced after the response. A fleet the sync
 * doesn't reach stays pending (Needs attention, Retry). Never over a newer gen.
 */
export async function markPending(orgId: string, fleetIds: readonly string[]): Promise<void> {
  // A Sandbox fleet is never synced, so a pending row for it would never clear.
  fleetIds = fleetIds.filter((f) => !isSandboxFleetId(f));
  if (fleetIds.length === 0) return;
  await db().query(
    `INSERT INTO org_rule_status (org_id, fleet_id, gen, status, error, rules, updated_at)
     SELECT o.id, f, o.baseline_gen, 'pending', NULL, '[]'::jsonb, now() FROM organizations o, unnest($2::text[]) AS f WHERE o.id = $1
     ON CONFLICT (org_id, fleet_id) DO UPDATE SET gen = EXCLUDED.gen, status = 'pending', error = NULL, updated_at = now()
       WHERE org_rule_status.gen <= EXCLUDED.gen`,
    [orgId, [...fleetIds]],
  );
}

/**
 * How long a membership change's own sync may hold its request. A fleet not
 * reached is put right by self-heal on its owner's next Controls visit.
 */
const MEMBERSHIP_SYNC_MS = 20_000;

/**
 * A member joined or left (accepted, added by staff, removed, left): their
 * fleets get the org's rules, or lose them. The membership change already
 * set a new baseline_gen in its own transaction.
 */
export function afterMembershipChange(orgId: string, userId: string, by: string): Promise<void> {
  return quietly('membership', async () => {
    await syncOrgFleets(orgId, await ownedFleetIds(userId), { deadline: Date.now() + MEMBERSHIP_SYNC_MS, by });
  });
}

/** The owner's active org, if any. */
const activeOrgOf = async (userId: string): Promise<string | null> => (await getActiveMembership(userId))?.orgId ?? null;

/** A fleet was linked to an account (or provisioned on it): when its owner is in an org, it gets the org's rules. */
export function afterFleetLinked(fleetId: string | null): Promise<void> {
  return quietly('fleet link', async () => {
    if (!fleetId || isSandboxFleetId(fleetId)) return;
    const owner = (await fleetOwners([fleetId])).get(fleetId);
    const orgId = owner ? await activeOrgOf(owner) : null;
    if (!orgId) return;
    // A new number: this fleet may carry a higher one from an org it was in before.
    await bumpOrgGen(db(), orgId);
    await syncOrgFleet(orgId, fleetId);
  });
}

/**
 * Re-provisioning let a fleet go (users.ts): it passes to its next holder, or
 * to nobody. The former owner's org rules come off, then the next owner's
 * org's go on, in one sync for whoever holds it now. `token`: the fleet's
 * token, read before the change, for a fleet nobody holds any more.
 */
export function afterFleetReleased(fleetId: string, former: { userId: string; orgId: string | null; token: string | null }): Promise<void> {
  return quietly('fleet release', async () => {
    if (isSandboxFleetId(fleetId)) return;
    const owner = (await fleetOwners([fleetId])).get(fleetId);
    const orgId = (owner ? await activeOrgOf(owner) : null) ?? former.orgId;
    if (!orgId) return;
    await bumpOrgGen(db(), orgId);
    await syncOrgFleet(former.orgId ?? orgId, fleetId, { token: former.token, actor: former.userId });
  });
}

/** What the engine's rule list says about one org rule (governance_list, orgRuleId set). */
export interface EngineOrgRule {
  orgRuleId: string;
  mode?: unknown;
  response?: unknown;
  alsoNotify?: unknown;
  params?: unknown;
}

const emptyish = (v: unknown) => v == null || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0);

function same(a: unknown, b: unknown): boolean {
  // No params and empty params are the same thing.
  if (emptyish(a) && emptyish(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return Object.keys(a).every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** What the engine may hold for a rule the org gave no response. Repeated blocks: Pause, or Only alert on a fleet without Pause (Gov v1). */
const engineDefaults = (t: string): readonly string[] => [defaultResponse(t), ...(t === 'block_streak' ? ['notify'] : [])];

/**
 * Whether the engine's org rules match what the org wants on this fleet, by
 * content (spec §5.3): the same org rule ids, and each one's mode, response,
 * also alert and params. A param the engine adds of its own (a default) isn't
 * a difference; one of ours it lacks or holds differently is.
 */
export function engineMatches(engine: readonly EngineOrgRule[], wanted: readonly OrgRule[]): boolean {
  if (engine.length !== wanted.length) return false;
  const byId = new Map(engine.map((r) => [r.orgRuleId, r]));
  return wanted.every((w) => {
    const e = byId.get(w.id);
    if (!e) return false;
    if (e.mode !== w.mode) return false;
    // No response from the org means the engine's default for the rule type (block_streak's depends on the fleet).
    if (w.response ? e.response !== w.response : e.response != null && !engineDefaults(w.ruleType).includes(String(e.response))) return false;
    if ((e.alsoNotify === true) !== w.alsoNotify) return false;
    if (w.ruleType === 'keyword') {
      // Keywords as the engine tells them apart (case, spacing): two lists it holds the same compare equal.
      const { keywords: wk, ...wRest } = w.params;
      const { keywords: ek, ...eRest } = (e.params && typeof e.params === 'object' ? e.params : {}) as Record<string, unknown>;
      return same(keywordSet(wk), keywordSet(ek)) && same(wRest, eRest);
    }
    return same(w.params, e.params);
  });
}

/** How long a self-heal attempt that didn't settle the fleet waits before the same mismatch is tried again. */
const HEAL_RETRY_MS = 15 * 60_000;
const HEAL_MEMO_MAX = 2_000;
/** Mismatches already tried, by fleet: the same one isn't re-synced on every Controls open (per instance). */
const healTried = new Map<string, { sig: string; at: number }>();

/** Test hook: forget the self-heal attempts. */
export function _resetHealMemo(): void {
  healTried.clear();
}

/**
 * The owner opened the fleet's Controls (spec §5.3, self-heal): when the
 * engine's org rules differ from what the org wants there, or the fleet is no
 * longer covered and still carries some, sync it with the owner's own
 * credential. The caller has checked that `userId` owns the fleet. True when
 * a sync changed the fleet. Never throws; bounded by `timeoutMs`.
 */
export async function healOrgFleet(userId: string, fleetId: string, engine: readonly EngineOrgRule[], timeoutMs = 8_000): Promise<boolean> {
  if (!orgBaselineOn() || isSandboxFleetId(fleetId)) return false;
  try {
    const orgId = await activeOrgOf(userId);
    if (!orgId && engine.length === 0) return false;
    let wanted: OrgRule[] = [];
    if (orgId) {
      // The caller checked that userId owns the fleet, and orgId is their active org.
      const [rules, dept, covered] = await Promise.all([readOrgRules(orgId), memberDepartmentRules(orgId, userId), coveredAmong(orgId, [fleetId])]);
      wanted = covered.length ? fleetRules(rules, dept) : [];
    }
    if (engineMatches(engine, wanted)) {
      healTried.delete(fleetId);
      return false;
    }
    // The engine can refuse a rule, and then it never matches: try the same mismatch once per HEAL_RETRY_MS.
    // Keyed on the whole wanted list, department rules too, so a department change is tried at once.
    const sig = createHash('sha256').update(JSON.stringify([orgId, wanted.map((w) => [w.id, w.version]), engine])).digest('base64');
    const last = healTried.get(fleetId);
    if (last && last.sig === sig && Date.now() - last.at < HEAL_RETRY_MS) return false;
    if (healTried.size >= HEAL_MEMO_MAX) healTried.clear();
    healTried.set(fleetId, { sig, at: Date.now() });
    const r = await syncOrgFleet(orgId, fleetId, { selfHeal: true, timeoutMs, hadOrgRules: engine.length > 0 });
    return r.changed === true;
  } catch (err) {
    console.error('[org-baseline] self-heal failed:', (err as Error)?.message);
    return false;
  }
}

import 'server-only';

// Org baseline rules (spec Rev 2, §5.2): the org's rules, the fleets an
// admin leaves out, and each fleet's last sync.
//
// Server-only and NOT a 'use server' module: these take an organization as an
// argument. Writes go through organizations.ts's mutate(), which locks the
// organization and re-reads the caller's role under that lock (owners and
// admins only, decision O2). The callable surface is
// lib/org-baseline-actions.ts.

import { db } from '@/lib/db';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import {
  bumpOrgGen,
  ORG_RULE_COLUMNS,
  ORG_RULE_TYPES,
  orgRuleOf,
  type OrgRule,
  type OrgRuleMode,
  type OrgRuleResponse,
  type OrgRuleType,
} from '@/lib/org-baseline-sync';
import { logOrgAction, mutate, orgFleets, OrgError, type MutationContext } from '@/lib/organizations';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export const SOMEONE_CHANGED = 'Someone changed this. Reload.';

/** One rule as an admin saves it. `version`: the one they saw; null for a rule that's new to them. */
export interface OrgRuleInput {
  ruleType: OrgRuleType;
  version: number | null;
  /** Take the rule off every fleet. */
  remove?: boolean;
  mode: OrgRuleMode;
  response: OrgRuleResponse | null;
  alsoNotify: boolean;
  params: Record<string, unknown>;
}

const MODES: readonly string[] = ['off', 'watch', 'enforce'];
const RESPONSES: readonly string[] = ['notify', 'block', 'pause', 'stop'];
const MAX_LIST = 200;
const MAX_ITEM = 200;

const bad = (what: string): never => { throw new OrgError(what); };

function list(v: unknown, what: string, min: number): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return bad(`${what}: enter a list.`);
  const items = [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
  if (items.length < min) bad(min === 1 ? `${what}: add at least one.` : `${what}: add some.`);
  if (items.length > MAX_LIST) bad(`${what}: at most ${MAX_LIST}.`);
  if (items.some((x) => x.length > MAX_ITEM)) bad(`${what}: each at most ${MAX_ITEM} characters.`);
  return items;
}

function count(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) bad(`${what}: a whole number from ${min} to ${max}.`);
  return v as number;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) bad(`Choose ${what}.`);
  return v as T;
}

/**
 * Only the params each type takes, of the right shape (the engine's shapes,
 * spec §5.1). The engine checks them again and has the last word.
 */
export function orgRuleParams(type: OrgRuleType, raw: unknown): Record<string, unknown> {
  const p = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : bad('Enter the rule’s values.');
  switch (type) {
    // The engine reads an empty allowlist as "allow everything" (model-id.ts): never saved.
    case 'model_allowlist':
      return { allowedModels: list(p.allowedModels, 'Approved models', 1) };
    case 'spend_cap': {
      const cap = p.dailyCap;
      if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0 || cap > 1e12) bad('Spend cap: enter an amount above 0.');
      return { dailyCap: cap, scope: oneOf(p.scope, ['run', 'day'] as const, 'per run or per day'), unit: oneOf(p.unit, ['tokens', 'dollars'] as const, 'tokens or dollars') };
    }
    case 'keyword':
      return {
        keywords: list(p.keywords, 'Keywords', 0),
        ...(p.where !== undefined && { where: oneOf(p.where, ['incoming', 'replies', 'both'] as const, 'where to look') }),
        ...(p.wholeWord !== undefined && { wholeWord: p.wholeWord === true }),
      };
    case 'loop_breaker':
      return { threshold: count(p.threshold, 'Loop breaker', 2, 1000), scope: oneOf(p.scope ?? 'run', ['run', 'day'] as const, 'per run or per day') };
    case 'block_streak':
      return { threshold: count(p.threshold, 'Repeated blocks', 1, 1000) };
  }
}

/** One rule from the browser, checked; throws OrgError with what to fix. */
export function orgRuleInput(raw: unknown): OrgRuleInput {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : bad('Choose a rule.');
  const ruleType = oneOf(r.ruleType, ORG_RULE_TYPES, 'a rule');
  const version = r.version === null || r.version === undefined ? null : count(r.version, 'Version', 1, 2 ** 31 - 1);
  if (r.remove === true) {
    if (version === null) bad(SOMEONE_CHANGED);
    return { ruleType, version, remove: true, mode: 'off', response: null, alsoNotify: false, params: {} };
  }
  return {
    ruleType,
    version,
    mode: oneOf(r.mode, MODES as readonly OrgRuleMode[], 'Off, Watch or Enforce'),
    response: r.response === null || r.response === undefined ? null : oneOf(r.response, RESPONSES as readonly OrgRuleResponse[], 'what it does when enforced'),
    alsoNotify: r.alsoNotify === true,
    params: orgRuleParams(ruleType, r.params),
  };
}

// -- Reads --

export async function readOrgRules(orgId: string, q: Queryable = db()): Promise<OrgRule[]> {
  const { rows } = await q.query(`SELECT ${ORG_RULE_COLUMNS} FROM org_rules r WHERE r.org_id = $1 ORDER BY r.rule_type`, [orgId]);
  return rows.map(orgRuleOf);
}

export async function readOrgExclusions(orgId: string, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query(`SELECT fleet_id FROM org_fleet_exclusions WHERE org_id = $1 ORDER BY fleet_id`, [orgId]);
  return rows.map((r) => r.fleet_id as string);
}

export interface OrgFleetStatus {
  fleetId: string;
  gen: number;
  status: 'applied' | 'partial' | 'failed';
  error: string | null;
  rules: Array<{ orgRuleId: string; ruleType: string; version: number; ruleId?: string; error?: string }>;
  updatedAt: string;
}

export async function readOrgRuleStatus(orgId: string, q: Queryable = db()): Promise<OrgFleetStatus[]> {
  const { rows } = await q.query(
    `SELECT fleet_id, gen::text, status, error, rules, updated_at FROM org_rule_status WHERE org_id = $1 ORDER BY fleet_id`,
    [orgId],
  );
  return rows.map((r) => ({
    fleetId: r.fleet_id, gen: Number(r.gen), status: r.status, error: r.error ?? null,
    rules: Array.isArray(r.rules) ? r.rules : [], updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

/**
 * The fleets the baseline covers (spec B4): the ones the console shows
 * (active members' owned fleets, Org Console D3), never Sandbox fleets, minus
 * the ones an admin left out.
 */
export async function coveredFleetIds(orgId: string): Promise<string[]> {
  const [fleets, excluded] = await Promise.all([orgFleets(orgId, true), readOrgExclusions(orgId)]);
  const out = new Set(excluded);
  return [...new Set(fleets.map((f) => f.fleet_id))].filter((f) => !isSandboxFleetId(f) && !out.has(f));
}

// -- Writes --

const snapshot = (r: Pick<OrgRule, 'mode' | 'response' | 'alsoNotify' | 'params'>) => ({ mode: r.mode, response: r.response, alsoNotify: r.alsoNotify, params: r.params });

/**
 * Saves rules for the caller's org: each one only if its version is still
 * the one the admin saw ("Someone changed this. Reload." otherwise), all or
 * none. Sets a new baseline_gen and writes the org's audit log in the same
 * transaction. The org's first save marks its active non-owner members for
 * the one-time baseline notice (decision O1). The caller syncs fleets after.
 */
export async function saveOrgRules(ctx: MutationContext, raw: unknown): Promise<OrgRule[]> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > ORG_RULE_TYPES.length) throw new OrgError('Choose the rules to save.');
  const inputs = raw.map(orgRuleInput);
  if (new Set(inputs.map((i) => i.ruleType)).size !== inputs.length) throw new OrgError('Each rule once.');

  return mutate(ctx, async (q) => {
    const { rows } = await q.query(`SELECT ${ORG_RULE_COLUMNS} FROM org_rules r WHERE r.org_id = $1 FOR UPDATE`, [ctx.orgId]);
    const existing = new Map(rows.map(orgRuleOf).map((r) => [r.ruleType, r]));
    const firstSave = existing.size === 0;
    const changes: Array<{ ruleType: string; before: unknown; after: unknown }> = [];

    for (const input of inputs) {
      const was = existing.get(input.ruleType);
      if ((was?.version ?? null) !== input.version) throw new OrgError(SOMEONE_CHANGED);
      if (input.remove) {
        await q.query(`DELETE FROM org_rules WHERE org_id = $1 AND rule_type = $2`, [ctx.orgId, input.ruleType]);
        changes.push({ ruleType: input.ruleType, before: snapshot(was!), after: null });
        continue;
      }
      const values = [ctx.orgId, input.ruleType, JSON.stringify(input.params), input.mode, input.response, input.alsoNotify, ctx.actor.id];
      if (was) {
        await q.query(
          `UPDATE org_rules SET params = $3, mode = $4, response = $5, also_notify = $6, changed_by = $7, changed_at = now(), version = version + 1
            WHERE org_id = $1 AND rule_type = $2`,
          values,
        );
      } else {
        await q.query(
          `INSERT INTO org_rules (org_id, rule_type, params, mode, response, also_notify, changed_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          values,
        );
      }
      changes.push({ ruleType: input.ruleType, before: was ? snapshot(was) : null, after: snapshot(input) });
    }

    await bumpOrgGen(q, ctx.orgId);
    await logOrgAction(q, ctx, 'baseline.save', null, { changes });
    if (firstSave && inputs.some((i) => !i.remove)) {
      // A member still to see an older baseline notice from another org gets this org's instead.
      await q.query(
        `INSERT INTO org_console_notice (user_id, org_id, kind)
           SELECT user_id, org_id, 'baseline' FROM organization_members WHERE org_id = $1 AND status = 'active' AND role <> 'owner'
         ON CONFLICT (user_id, kind) DO UPDATE SET org_id = EXCLUDED.org_id, created_at = now()`,
        [ctx.orgId],
      );
    }
    return readOrgRules(ctx.orgId, q);
  });
}

const FLEET_ID_MAX = 200;

/**
 * Sets the fleets the admin leaves out, as a whole list. Only fleets the
 * console shows can be left out; any can be put back. Sets a new
 * baseline_gen and logs it. Returns the fleets whose coverage changed, for
 * the caller to sync.
 */
export async function setOrgExclusions(ctx: MutationContext, raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw) || raw.length > 1000 || raw.some((f) => typeof f !== 'string' || !f || f.length > FLEET_ID_MAX)) {
    throw new OrgError('Choose fleets to leave out.');
  }
  const wanted = new Set(raw as string[]);
  const shown = new Set((await orgFleets(ctx.orgId, true)).map((f) => f.fleet_id));

  return mutate(ctx, async (q) => {
    const current = new Set(await readOrgExclusions(ctx.orgId, q));
    const added = [...wanted].filter((f) => !current.has(f));
    const removed = [...current].filter((f) => !wanted.has(f));
    if (added.some((f) => !shown.has(f))) throw new OrgError('That fleet isn’t in this organization.');
    if (added.length === 0 && removed.length === 0) return [];
    if (added.length) {
      await q.query(
        `INSERT INTO org_fleet_exclusions (org_id, fleet_id, created_by) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING`,
        [ctx.orgId, added, ctx.actor.id],
      );
    }
    if (removed.length) await q.query(`DELETE FROM org_fleet_exclusions WHERE org_id = $1 AND fleet_id = ANY($2::text[])`, [ctx.orgId, removed]);
    await bumpOrgGen(q, ctx.orgId);
    await logOrgAction(q, ctx, 'baseline.exclusions', null, { leftOut: added, putBack: removed });
    return [...added, ...removed];
  });
}

/** Whether Retry may name this fleet: the console shows it, or it has a sync line for this org (one it left that still needs its rules off). */
export async function orgMayRetry(orgId: string, fleetId: string): Promise<boolean> {
  if (typeof fleetId !== 'string' || !fleetId || fleetId.length > FLEET_ID_MAX) return false;
  const { rows } = await db().query(`SELECT 1 FROM org_rule_status WHERE org_id = $1 AND fleet_id = $2`, [orgId, fleetId]);
  if (rows.length) return true;
  return (await orgFleets(orgId, true)).some((f) => f.fleet_id === fleetId);
}

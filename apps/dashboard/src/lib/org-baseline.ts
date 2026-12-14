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
import { orgRuleParams } from '@/lib/org-baseline-params';
import { CHANGES_SHOWN, parseChange, type BaselineChange, type BaselineData, type BaselineStatus } from '@/lib/org-baseline-card-view';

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

const bad = (what: string): never => { throw new OrgError(what); };

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) bad(`Choose ${what}.`);
  return v as T;
}

const checked = (p: Record<string, unknown> | string): Record<string, unknown> => (typeof p === 'string' ? bad(p) : p);

/** One rule from the browser, checked; throws OrgError with what to fix. */
export function orgRuleInput(raw: unknown): OrgRuleInput {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : bad('Choose a rule.');
  const ruleType = oneOf(r.ruleType, ORG_RULE_TYPES, 'a rule');
  const version = r.version === null || r.version === undefined ? null
    : typeof r.version === 'number' && Number.isInteger(r.version) && r.version >= 1 ? r.version : bad(SOMEONE_CHANGED);
  if (r.remove === true) {
    if (version === null) bad(SOMEONE_CHANGED);
    return { ruleType, version, remove: true, mode: 'off', response: null, alsoNotify: false, params: {} };
  }
  return {
    ruleType,
    version,
    mode: oneOf(r.mode, MODES as readonly OrgRuleMode[], 'Off, Watch or Enforce'),
    // Repeated blocks can't block (the calls it counts already are): the engine's own choices for it.
    response: r.response === null || r.response === undefined ? null
      : oneOf(r.response, (ruleType === 'block_streak' ? RESPONSES.filter((x) => x !== 'block') : RESPONSES) as readonly OrgRuleResponse[], 'what it does when enforced'),
    alsoNotify: r.alsoNotify === true,
    params: checked(orgRuleParams(ruleType, r.params)),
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
    // The notice is one-time (O1): only the org's first save ever, not a save after every rule was removed.
    const firstSave = existing.size === 0
      && (await q.query(`SELECT 1 FROM organization_audit_log WHERE org_id = $1 AND action = 'baseline.save' LIMIT 1`, [ctx.orgId])).rows.length === 0;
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

  return mutate(ctx, async (q, members) => {
    // Read under the org lock, so a member leaving now can't slip a fleet past this check.
    const active = new Set(members.filter((m) => m.status === 'active').map((m) => m.user_id));
    const shown = new Set((await orgFleets(ctx.orgId, true)).filter((f) => active.has(f.user_id)).map((f) => f.fleet_id));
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
    // Only fleets still in the org are synced: a departed owner's fleet just loses its stale exclusion row.
    return [...added, ...removed].filter((f) => shown.has(f));
  });
}

/**
 * Whether Retry may name this fleet: one a current member owns (the console
 * shows it, covered or left out). Never a fleet whose owner has left: their
 * token isn't the org's to use; their own visit to Controls clears it.
 */
export async function orgMayRetry(orgId: string, fleetId: string): Promise<boolean> {
  if (typeof fleetId !== 'string' || !fleetId || fleetId.length > FLEET_ID_MAX || isSandboxFleetId(fleetId)) return false;
  return (await orgFleets(orgId, true)).some((f) => f.fleet_id === fleetId);
}


// -- The org console's card (B-P3) --

/** Each of these fleets' last sync for this org (org_rule_status): only the fleets the console shows reach the browser. */
export async function readOrgRuleStatus(orgId: string, fleetIds: readonly string[], q: Queryable = db()): Promise<BaselineStatus[]> {
  if (fleetIds.length === 0) return [];
  const { rows } = await q.query(
    `SELECT fleet_id, status, error, rules, updated_at FROM org_rule_status WHERE org_id = $1 AND fleet_id = ANY($2::text[]) ORDER BY fleet_id`,
    [orgId, [...fleetIds]],
  );
  return rows.map((r) => ({
    fleetId: r.fleet_id as string,
    status: r.status as BaselineStatus['status'],
    error: (r.error as string | null) ?? null,
    rules: Array.isArray(r.rules) ? (r.rules as BaselineStatus['rules']) : [],
    updatedAt: new Date(r.updated_at as string).toISOString(),
  }));
}

/**
 * The org's latest baseline entries (rule saves, fleets left out or put
 * back), newest first, as many as the Changes list shows, each with who made
 * it (their name, else their email).
 */
export async function readBaselineChanges(orgId: string, limit = CHANGES_SHOWN, q: Queryable = db()): Promise<BaselineChange[]> {
  const { rows } = await q.query(
    `SELECT l.id::text AS id, COALESCE(NULLIF(u.name, ''), l.actor_email) AS actor, l.action, l.created_at, l.details
       FROM organization_audit_log l LEFT JOIN users u ON u.id = l.actor_user_id
      WHERE l.org_id = $1 AND l.action IN ('baseline.save', 'baseline.exclusions')
      ORDER BY l.created_at DESC, l.id DESC LIMIT $2`,
    [orgId, limit],
  );
  return rows.map((r) => parseChange({ id: r.id as string, actor: (r.actor as string | null) ?? null, action: r.action as string, createdAt: new Date(r.created_at as string).toISOString(), details: r.details }));
}

/** Everything the Org baseline card reads from the dashboard's own database, for the console's fleets only. */
export async function readBaselineData(orgId: string, fleetIds: readonly string[]): Promise<BaselineData> {
  const shown = new Set(fleetIds);
  const [rules, excluded, statuses, changes] = await Promise.all([readOrgRules(orgId), readOrgExclusions(orgId), readOrgRuleStatus(orgId, fleetIds), readBaselineChanges(orgId)]);
  return { rules, excluded: excluded.filter((f) => shown.has(f)), statuses, changes, readAt: new Date().toISOString() };
}

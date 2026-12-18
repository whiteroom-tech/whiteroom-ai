import 'server-only';

// Fleet reviewers (industry checks build spec Rev 10, N7). A reviewer reads a
// fleet's reviews and their evidence, downloads them, and signs off as
// themselves: REVIEWER_ACTIONS, nothing else. The owner grants and removes
// them. Every use re-checks the grant, the owner and the organization, so a
// member who left, or a grant from a previous owner, stops working at once.
//
// A reviewer holds no credential for the fleet. Their calls reach the engine
// with the owner's stored fleet token, read here on the server, never sent to
// the browser or set as a cookie, and only for REVIEWER_ACTIONS, with the
// dashboard's service secret, the reviewer's own user id and the reviewer
// role, and only the fields each action takes (reviewerBody).
//
// Who owns a fleet is decided as controlAccessError decides it (fleetOwner
// over fleetHolders with the fleet's token), for granting and for checking a
// grant alike.

import { readCred, type CredColumn } from '@/lib/cred-seal';
import { db } from '@/lib/db';
import { fleetHolders, fleetHoldersMany, fleetOwner, type ControlDenial } from '@/lib/control-auth';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

export { REVIEWER_ACTIONS } from '@/lib/owner-actions';

/** Sent with a reviewer's calls, beside the user header, so the engine knows the user isn't the owner. */
export const ROLE_HEADER = 'x-wr-dashboard-role';
export const REVIEWER_ROLE = 'reviewer';

/**
 * The only fields a reviewer's call carries to the engine, per action. A
 * reviewer never sends owner_statement: that is the owner's statement that
 * calls can't go around WhiteRoom. pack_status's ineligible_contacts is added
 * by the dashboard's server (pack-actions.ts), never taken from the browser.
 */
export const REVIEWER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  reviews_list: ['fleet_id'],
  review_get: ['fleet_id', 'review_id'],
  review_signoff: ['fleet_id', 'review_id', 'outcome', 'exceptions'],
  pack_status: ['fleet_id', 'pack_id', 'agent_id'],
  agent_footprint: ['fleet_id', 'agent_id', 'review_id'],
  // ineligible_contacts is added by the BFF (review-contacts.ts), as for a review.
  evidence_get: ['fleet_id', 'framework', 'criterion'],
  evidence_review: ['fleet_id', 'framework', 'criterion', 'control_version', 'facts_digest', 'last_decision_id', 'outcome', 'reason'],
};

/**
 * Fields a reviewer's call must carry. A footprint is a reviewer's to read only
 * for the agent a review is linked to, so the review is named; the engine
 * checks the link. Refused here too, so a call without it never goes out.
 */
const REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  agent_footprint: ['agent_id', 'review_id'],
  evidence_get: ['framework'],
  evidence_review: ['framework', 'criterion', 'control_version', 'facts_digest', 'outcome'],
};

/** The type each forwarded field must have; a reviewer's body with any other is refused whole. */
const FIELD_TYPE: Readonly<Record<string, 'string' | 'array' | 'number'>> = {
  fleet_id: 'string', review_id: 'string', outcome: 'string', exceptions: 'array', pack_id: 'string', agent_id: 'string',
  framework: 'string', criterion: 'string', control_version: 'number', facts_digest: 'string', last_decision_id: 'number', reason: 'string',
};

/**
 * A reviewer's request body rebuilt from its action's fields only; null for
 * any other action, a body that isn't a JSON object, a field of the wrong
 * type, or a required field missing (REQUIRED_FIELDS). What each field may hold beyond its type is the engine's to check.
 */
export function reviewerBody(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const sent = parsed as Record<string, unknown>;
  const fields = typeof sent.action === 'string' && Object.hasOwn(REVIEWER_FIELDS, sent.action) ? REVIEWER_FIELDS[sent.action] : null;
  if (!fields) return null;
  if ((REQUIRED_FIELDS[sent.action as string] ?? []).some((f) => !Object.hasOwn(sent, f) || sent[f] === undefined)) return null;
  const out: Record<string, unknown> = { action: sent.action };
  for (const f of fields) {
    if (!Object.hasOwn(sent, f) || sent[f] === undefined) continue;
    const v = sent[f];
    const type = FIELD_TYPE[f];
    if (type === 'array' ? !Array.isArray(v) : type === 'number' ? !Number.isSafeInteger(v) : typeof v !== 'string') return null;
    out[f] = v;
  }
  return JSON.stringify(out);
}

export interface FleetReviewer {
  userId: string;
  email: string | null;
  name: string | null;
  grantedAt: string;
  /** Still an active member of the owner's organization. One who isn't has no access until they are again. */
  eligible: boolean;
}

/** The SQL for "the user is active in an organization the owner is active in" (isContactAllowed's rule). */
const IN_OWNER_ORG = (owner: string, user: string) => `EXISTS (SELECT 1 FROM organization_members a
  JOIN organization_members b ON b.org_id = a.org_id
 WHERE a.user_id = ${owner} AND a.status = 'active' AND b.user_id = ${user} AND b.status = 'active')`;

/** The fleet's current reviewers the owner granted, each with whether they still count. */
export async function listReviewers(fleetId: string, ownerId: string, q: Queryable = db()): Promise<FleetReviewer[]> {
  const { rows } = await q.query(
    `SELECT r.reviewer_user_id AS "userId", u.email, u.name, r.granted_at AS "grantedAt",
            (r.reviewer_user_id <> $2 AND ${IN_OWNER_ORG('$2', 'r.reviewer_user_id')}) AS eligible
       FROM fleet_reviewers r JOIN users u ON u.id = r.reviewer_user_id
      WHERE r.fleet_id = $1 AND r.granted_by = $2 AND r.revoked_at IS NULL AND r.reviewer_user_id <> r.granted_by
      ORDER BY u.email NULLS LAST, r.reviewer_user_id`,
    [fleetId, ownerId],
  );
  return rows.map((r) => ({
    userId: r.userId, email: r.email ?? null, name: r.name ?? null,
    grantedAt: new Date(r.grantedAt).toISOString(), eligible: r.eligible === true,
  }));
}

/**
 * Grants a reviewer. The caller has checked the owner and the person. A
 * revoked grant, or one left by a previous owner, is renewed on the same row.
 * False: they already were one.
 */
export async function grantReviewer(fleetId: string, reviewerId: string, by: string, q: Queryable = db()): Promise<boolean> {
  const { rows } = await q.query(
    `INSERT INTO fleet_reviewers (fleet_id, reviewer_user_id, granted_by) VALUES ($1, $2, $3)
     ON CONFLICT (fleet_id, reviewer_user_id) DO UPDATE
       SET granted_by = EXCLUDED.granted_by, granted_at = now(), revoked_at = NULL, revoked_by = NULL
       WHERE fleet_reviewers.revoked_at IS NOT NULL OR fleet_reviewers.granted_by <> EXCLUDED.granted_by
     RETURNING 1`,
    [fleetId, reviewerId, by],
  );
  return rows.length > 0;
}

/** Revokes a reviewer, keeping the row. False: they weren't one. */
export async function removeReviewer(fleetId: string, reviewerId: string, by: string, q: Queryable = db()): Promise<boolean> {
  const { rows } = await q.query(
    `UPDATE fleet_reviewers SET revoked_at = now(), revoked_by = $3
      WHERE fleet_id = $1 AND reviewer_user_id = $2 AND revoked_at IS NULL RETURNING 1`,
    [fleetId, reviewerId, by],
  );
  return rows.length > 0;
}

/**
 * Live grants, in one query: not revoked, not the granter themselves, the
 * reviewer still active in the granter's organization, and the granter still
 * holding a row for the fleet; each with that row's token, null when it can't
 * be read (their provisioned fleet first, then their link to it). All of it
 * before the limit. Whether the granter still owns the fleet is
 * checked after, with that token.
 */
async function liveGrants(where: string, params: unknown[], q: Queryable, limit = 1) {
  const { rows } = await q.query(
    `SELECT r.fleet_id AS "fleetId", r.granted_by AS "grantedBy", COALESCE(NULLIF(u.name, ''), u.email, 'the owner') AS "ownerLabel",
            t."table", t.plain, t.sealed, count(*) OVER ()::int AS total
       FROM fleet_reviewers r
       JOIN users u ON u.id = r.granted_by
       LEFT JOIN LATERAL (
         SELECT 'users' AS "table", fleet_token AS plain, fleet_token_enc AS sealed, 0 AS ord FROM users WHERE id = r.granted_by AND fleet_id = r.fleet_id
         UNION ALL
         SELECT 'user_fleets', fleet_token, fleet_token_enc, 1 FROM user_fleets WHERE user_id = r.granted_by AND fleet_id = r.fleet_id
         ORDER BY ord LIMIT 1
       ) t ON true
      WHERE ${where} AND r.revoked_at IS NULL AND r.reviewer_user_id <> r.granted_by
        AND ${IN_OWNER_ORG('r.granted_by', 'r.reviewer_user_id')}
        -- The granter still has a row for this fleet: one who holds it no longer can't own it.
        AND t."table" IS NOT NULL
      ORDER BY r.fleet_id LIMIT ${limit}`,
    params,
  );
  const grants = rows.map((r) => ({
    fleetId: r.fleetId as string, grantedBy: r.grantedBy as string, ownerLabel: r.ownerLabel as string,
    token: readCred(`${r.table}.fleet_token` as CredColumn, r.grantedBy, r.plain, r.sealed),
  }));
  /** `total`: how many live grants there are before the limit. */
  return { grants, total: Number(rows[0]?.total ?? 0) };
}

/** Whether the granter still owns the fleet, by controlAccessError's rule. */
async function stillOwner(fleetId: string, grantedBy: string, token: string, q: Queryable): Promise<boolean> {
  return fleetOwner(await fleetHolders(fleetId, token, q)) === grantedBy;
}

/** Most fleets Settings lists for one reviewer; past it the list says how many there are. */
export const REVIEWED_FLEETS_SHOWN = 50;

export interface ReviewedFleet { fleetId: string; owner: string; ownerMustReopen: boolean }

/**
 * The fleets `userId` reviews now (reviewerAccess's checks), with the owner's
 * display name: at most `limit` grants are read (`listed`) of `total` live
 * ones; some read may then turn out to be from a previous owner and drop. The owner
 * check reads every listed fleet's holders in one query.
 */
export async function reviewedFleets(userId: string, q: Queryable = db(), limit = REVIEWED_FLEETS_SHOWN): Promise<{ fleets: ReviewedFleet[]; listed: number; total: number }> {
  const { grants, total } = await liveGrants('r.reviewer_user_id = $1', [userId], q, limit);
  const withToken = grants.filter((g): g is typeof g & { token: string } => !!g.token);
  const holders = await fleetHoldersMany(withToken.map((g) => ({ fleetId: g.fleetId, token: g.token })), q);
  const fleets = grants.flatMap((g): ReviewedFleet[] => {
    // A row but no readable token: the owner can't be confirmed, but the link says why (the owner must open the fleet again).
    if (!g.token) return [{ fleetId: g.fleetId, owner: g.ownerLabel, ownerMustReopen: true }];
    return fleetOwner(holders.get(g.fleetId) ?? []) === g.grantedBy ? [{ fleetId: g.fleetId, owner: g.ownerLabel, ownerMustReopen: false }] : [];
  });
  // `listed` of `total` live grants were read; past the limit the rest aren't.
  return { fleets, listed: grants.length, total };
}

/**
 * Without the service secret the engine can't be told who the reviewer is, so
 * the owner's token is never used for them: refused before it's read.
 */
export const NO_REVIEWER_SECRET: ControlDenial = { status: 503, error: 'Reviewers can’t open this fleet. Ask the fleet’s owner.' };
export const reviewerSecretSet = (): boolean => !!process.env.WR_DASHBOARD_SERVICE_SECRET;

export const NOT_REVIEWER: ControlDenial = { status: 403, error: 'You aren’t a reviewer of this fleet.' };
/** Said to a reviewer when the owner's stored token is gone or the engine rejects it. Nothing the reviewer retries can fix it. */
export const OWNER_MUST_REOPEN = 'The fleet’s owner needs to open this fleet again before reviewers can read it.';
export type ReviewerDenial = ControlDenial & { ownerMustReopen?: true };
const OWNER_TOKEN_GONE: ReviewerDenial = { status: 503, error: OWNER_MUST_REOPEN, ownerMustReopen: true };
const REVIEWER_LOOKUP_FAILED: ReviewerDenial = { status: 503, error: 'Couldn’t check your access to this fleet. Try again.' };

/** The refusal a reviewer gets when the engine rejects the owner's stored token (its 401): never their own sign-in failing. */
export const OWNER_TOKEN_REJECTED: ReviewerDenial = OWNER_TOKEN_GONE;

/**
 * A reviewer's way to this fleet, checked now in two queries: the live grant,
 * the organization rule and the owner's stored token, then the fleet's
 * holders. Returns the owner and that token, or the refusal. Any failed
 * lookup refuses (503), so the check fails closed.
 */
export async function reviewerAccess(fleetId: string | null, userId: string | null | undefined, q: Queryable = db()): Promise<{ ownerId: string; token: string } | ReviewerDenial> {
  if (!userId || !fleetId) return NOT_REVIEWER;
  try {
    const { grants: [grant] } = await liveGrants('r.fleet_id = $1 AND r.reviewer_user_id = $2', [fleetId, userId], q);
    // No live grant, or the granter no longer holds the fleet at all: not a reviewer.
    if (!grant) return NOT_REVIEWER;
    // The granter's row is there but its token isn't readable: only the owner can fix it.
    if (!grant.token) return OWNER_TOKEN_GONE;
    return (await stillOwner(fleetId, grant.grantedBy, grant.token, q)) ? { ownerId: grant.grantedBy, token: grant.token } : NOT_REVIEWER;
  } catch {
    return REVIEWER_LOOKUP_FAILED;
  }
}

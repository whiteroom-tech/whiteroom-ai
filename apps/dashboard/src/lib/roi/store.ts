import 'server-only';
import { db } from '@/lib/db';
import { checkPlanDoc, MAX_PLANS_PER_USER, workflowOf, type PlanDoc, type Scenario } from './plan';

// roi_plans (migration 028): one owner's business cases. Every read and write names the owner
// from the session in its WHERE clause, so another person's plan id finds nothing (404, never
// 403: an id says nothing about whether it exists). Parameterized queries only.

export interface StoredPlan {
  id: string;
  /**
   * The stored inputs no longer pass today's checks (only a hand edit could do that). Listed so
   * the owner can see and delete it, with no numbers: never shown with made-up results.
   */
  unreadable?: true;
  title: string;
  workflow: string;
  scenarios: Scenario[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** A plan id as this app makes them (a UUID); anything else can't be a plan. */
export function isPlanId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
}

const COLUMNS = `id, title, workflow, scenarios, revision, created_at, updated_at,
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at`;

interface Row {
  id: string; title: string; workflow: string; scenarios: unknown; revision: number;
  created_at: Date; updated_at: Date; cursor_at: string;
}

/** A row back to a plan; one that no longer passes the checks comes back `unreadable`, with no scenarios. */
function toPlan(r: Row): StoredPlan {
  const doc = checkPlanDoc({ schemaVersion: 'roi-plan-v1', title: r.title, scenarios: r.scenarios });
  const base = { id: r.id, workflow: r.workflow, revision: r.revision, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString() };
  if (!doc.ok) {
    // No id or content in the log: business cases stay out of logs (MVP §7).
    console.warn('[roi] a stored business case failed its checks; listed as unreadable');
    return { ...base, title: r.title, scenarios: [], unreadable: true };
  }
  return { ...base, title: doc.value.title, scenarios: doc.value.scenarios };
}

/** A plan that can be opened and recomputed. */
const readable = (p: StoredPlan | null): StoredPlan | null => (p && !p.unreadable ? p : null);

export const LIST_DEFAULT = 20;
export const LIST_MAX = 50;

/** The opaque list cursor: the last row's exact updated_at and id. */
function encodeCursor(at: string, id: string): string {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): { at: string; id: string } | null {
  if (raw.length > 200) return null;
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|(.+)$/.exec(text);
  if (!m || !isPlanId(m[2])) return null;
  return { at: m[1], id: m[2] };
}

/** The owner's plans, newest first, a page at a time. */
export async function listPlans(ownerId: string, opts: { limit?: number; cursor?: { at: string; id: string } | null } = {}): Promise<{ plans: StoredPlan[]; next: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? LIST_DEFAULT, 1), LIST_MAX);
  const c = opts.cursor ?? null;
  const { rows } = await db().query<Row>(
    `SELECT ${COLUMNS} FROM roi_plans
      WHERE owner_user_id = $1 ${c ? 'AND (updated_at, id) < ($3::timestamptz, $4::text)' : ''}
      ORDER BY updated_at DESC, id DESC
      LIMIT $2`,
    c ? [ownerId, limit + 1, c.at, c.id] : [ownerId, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    plans: page.map(toPlan),
    next: rows.length > limit && last ? encodeCursor(last.cursor_at, last.id) : null,
  };
}

export async function getPlan(ownerId: string, id: string): Promise<StoredPlan | null> {
  if (!isPlanId(id)) return null;
  const { rows } = await db().query<Row>(`SELECT ${COLUMNS} FROM roi_plans WHERE id = $1 AND owner_user_id = $2`, [id, ownerId]);
  return rows[0] ? readable(toPlan(rows[0])) : null;
}

export type CreateResult = { kind: 'created'; plan: StoredPlan } | { kind: 'limit' };

/**
 * Adds a plan, unless the owner already has MAX_PLANS_PER_USER. The count and the insert run
 * under a per-owner lock, so two tabs saving at once can't both slip under the limit.
 */
export async function createPlan(ownerId: string, doc: PlanDoc): Promise<CreateResult> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('roi_plans:' || $1))`, [ownerId]);
    const { rows: [c] } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM roi_plans WHERE owner_user_id = $1`, [ownerId]);
    if (c.n >= MAX_PLANS_PER_USER) {
      await client.query('ROLLBACK');
      return { kind: 'limit' };
    }
    const { rows: [row] } = await client.query<Row>(
      `INSERT INTO roi_plans (owner_user_id, title, workflow, scenarios) VALUES ($1, $2, $3, $4::jsonb) RETURNING ${COLUMNS}`,
      [ownerId, doc.title, workflowOf(doc), JSON.stringify(doc.scenarios)],
    );
    await client.query('COMMIT');
    return { kind: 'created', plan: toPlan(row) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type SaveResult = { kind: 'saved'; plan: StoredPlan } | { kind: 'stale'; revision: number } | { kind: 'missing' };

/** Saves over `revision`: one statement, so of two saves from the same revision exactly one wins. */
export async function savePlan(ownerId: string, id: string, revision: number, doc: PlanDoc): Promise<SaveResult> {
  if (!isPlanId(id)) return { kind: 'missing' };
  const { rows } = await db().query<Row>(
    `UPDATE roi_plans SET title = $4, workflow = $5, scenarios = $6::jsonb, revision = revision + 1, updated_at = now()
      WHERE id = $1 AND owner_user_id = $2 AND revision = $3
      RETURNING ${COLUMNS}`,
    [id, ownerId, revision, doc.title, workflowOf(doc), JSON.stringify(doc.scenarios)],
  );
  if (rows[0]) return { kind: 'saved', plan: toPlan(rows[0]) };
  const { rows: [now] } = await db().query<{ revision: number }>(`SELECT revision FROM roi_plans WHERE id = $1 AND owner_user_id = $2`, [id, ownerId]);
  return now ? { kind: 'stale', revision: now.revision } : { kind: 'missing' };
}

export async function deletePlan(ownerId: string, id: string): Promise<boolean> {
  if (!isPlanId(id)) return false;
  const { rowCount } = await db().query(`DELETE FROM roi_plans WHERE id = $1 AND owner_user_id = $2`, [id, ownerId]);
  return (rowCount ?? 0) > 0;
}

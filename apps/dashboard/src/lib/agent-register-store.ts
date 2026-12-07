import 'server-only';

// The agent register's storage and hash (industry checks Phase 4, migration
// 021). Who may read or save is decided by the caller (agent-register-actions
// and the BFF); this file only reads and writes.

import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { areaOf, ratingOf, riskInputsOf, type Area, type RegisterEntry, type RegisterSummaryRow, type RiskInputsRow } from '@/lib/agent-register';

type Queryable = Pick<ReturnType<typeof db>, 'query'>;

/**
 * The canonical form both sides hash: JSON with object keys sorted at every
 * level, arrays in order, no whitespace, strings as JSON.stringify writes
 * them, undefined keys left out. A copy of the engine's stableStringify
 * (db/audit-writer.ts); the dashboard can't import it, so the shared test
 * vectors keep the two in step.
 */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}

/** registerHash(entry) = sha256_hex(canonical(entry)). */
export const registerHash = (entry: RegisterEntry): string => createHash('sha256').update(canonical(entry), 'utf8').digest('hex');

/** Most agents a fleet's register keeps: bounds what a script calling the save could add. */
export const MAX_REGISTER_PER_FLEET = 1000;

export interface StoredRegister {
  entry: RegisterEntry;
  hash: string;
  /** The engine recorded this hash in the audit trail. */
  noted: boolean;
  updatedAt: string;
  updatedBy: string;
}

export async function readRegister(fleetId: string, agentId: string, q: Queryable = db()): Promise<StoredRegister | null> {
  const { rows } = await q.query(
    `SELECT entry, hash, noted_hash AS "notedHash", updated_at AS "updatedAt", updated_by AS "updatedBy"
       FROM agent_register WHERE fleet_id = $1 AND agent_id = $2`,
    [fleetId, agentId],
  );
  const r = rows[0];
  if (!r) return null;
  return { entry: r.entry as RegisterEntry, hash: r.hash, noted: r.notedHash === r.hash, updatedAt: new Date(r.updatedAt).toISOString(), updatedBy: r.updatedBy };
}

/** The stored hash for an agent, or null when it has no entry: what agent_register_noted sends. */
export async function registerHashOf(fleetId: string, agentId: string, q: Queryable = db()): Promise<string | null> {
  const { rows } = await q.query('SELECT hash FROM agent_register WHERE fleet_id = $1 AND agent_id = $2', [fleetId, agentId]);
  return rows[0]?.hash ?? null;
}

/**
 * What pack_export sends: the fleet's register entries the engine has
 * recorded, as stored, sorted by agent id, so each hashes to the hash the
 * engine noted. An entry the engine never recorded (an agent it hasn't seen,
 * or a note that failed) is left out of `entries` and named in `leftOut`, so
 * the owner is told: the engine exports that agent with its "You told us"
 * fields empty, and still refuses one whose older entry it did record
 * (register_changed), so a stale entry is never signed. At most
 * MAX_REGISTER_PER_FLEET rows exist.
 */
export async function fleetRegisterEntries(fleetId: string, q: Queryable = db()): Promise<{ entries: RegisterEntry[]; leftOut: string[] }> {
  const { rows } = await q.query(
    `SELECT agent_id AS "agentId", entry, noted_hash IS NOT DISTINCT FROM hash AS noted
       FROM agent_register WHERE fleet_id = $1 ORDER BY agent_id LIMIT $2`,
    [fleetId, MAX_REGISTER_PER_FLEET],
  );
  return {
    entries: rows.filter((r) => r.noted === true).map((r) => r.entry as RegisterEntry),
    leftOut: rows.filter((r) => r.noted !== true).map((r) => r.agentId as string),
  };
}

/**
 * The fleet register summary (sidebar and Readiness spec Rev 8, section 4.4):
 * each agent's risk rating, whether the engine has recorded the entry, and
 * when it was last saved. Every saved entry, recorded or not (unlike
 * fleetRegisterEntries, which leaves those out). No other register field is
 * read. A stored rating that isn't one of the three reads as not rated.
 */
export async function fleetRegisterSummary(fleetId: string, q: Queryable = db()): Promise<RegisterSummaryRow[]> {
  const { rows } = await q.query(
    `SELECT agent_id AS "agentId", entry->>'riskRating' AS "riskRating", noted_hash IS NOT DISTINCT FROM hash AS noted, updated_at AS "updatedAt"
       FROM agent_register WHERE fleet_id = $1 ORDER BY agent_id LIMIT $2`,
    [fleetId, MAX_REGISTER_PER_FLEET],
  );
  return rows.map((r) => ({
    agentId: r.agentId as string, riskRating: ratingOf(r.riskRating), noted: r.noted === true, updatedAt: new Date(r.updatedAt).toISOString(),
  }));
}

/**
 * The risk inputs for the agents named (Rev 8, section 8.5, read 2): only the
 * four answers the suggested risk reads, for this fleet's entries, recorded
 * or not. An agent with no entry has no row. The caller bounds `agentIds`.
 */
export async function fleetRiskInputs(fleetId: string, agentIds: string[], q: Queryable = db()): Promise<RiskInputsRow[]> {
  if (!agentIds.length) return [];
  const { rows } = await q.query(
    `SELECT agent_id AS "agentId", entry->'decisionRole' AS "decisionRole", entry->'consumerImpact' AS "consumerImpact",
            entry->'financialImpact' AS "financialImpact", entry->'tools' AS tools
       FROM agent_register WHERE fleet_id = $1 AND agent_id = ANY($2::text[]) ORDER BY agent_id`,
    [fleetId, agentIds],
  );
  return rows.map((r) => ({ agentId: r.agentId as string, ...riskInputsOf(r) }));
}

/**
 * Each named agent's operational area (spec compliance-per-agent-regulations
 * §4.2), for the Compliance page's per-agent rules: one query, this fleet's
 * entries only, only the ids asked. Only the area is read. A stored value
 * that isn't one of AREAS reads as no area, and an agent with no area (or no
 * entry) is left out. The caller bounds `agentIds` (the agents in its
 * pack_status reply).
 */
export async function fleetAreas(fleetId: string, agentIds: string[], q: Queryable = db()): Promise<Record<string, Area>> {
  if (!agentIds.length) return {};
  const { rows } = await q.query(
    `SELECT agent_id AS "agentId", entry->>'area' AS area
       FROM agent_register WHERE fleet_id = $1 AND agent_id = ANY($2::text[])`,
    [fleetId, agentIds],
  );
  const out: Record<string, Area> = {};
  for (const r of rows) {
    const area = areaOf(r.area);
    if (area && typeof r.agentId === 'string') out[r.agentId] = area;
  }
  return out;
}

/**
 * Saves an entry the caller has checked (checkEntry) for a fleet the caller
 * owns. False: the fleet is at its cap and this agent has no row yet. The
 * count and the write share a per-fleet lock in one transaction, so saves at
 * the same moment can't overshoot. Every save clears the noted state, even
 * for the same answers: the engine's last hash may be another one (a mark
 * that failed), so only its confirmed reply to the next note sets it again.
 */
export async function writeRegister(fleetId: string, entry: RegisterEntry, by: string): Promise<{ hash: string; updatedAt: string } | false> {
  const hash = registerHash(entry);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`agent-register:${fleetId}`]);
    const { rows } = await client.query(
      'SELECT count(*)::int AS n, coalesce(bool_or(agent_id = $2), false) AS has FROM agent_register WHERE fleet_id = $1', [fleetId, entry.agentId]);
    if (!rows[0]?.has && Number(rows[0]?.n ?? 0) >= MAX_REGISTER_PER_FLEET) {
      await client.query('ROLLBACK');
      return false;
    }
    const saved = await client.query(
      `INSERT INTO agent_register (fleet_id, agent_id, entry, hash, updated_by) VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (fleet_id, agent_id) DO UPDATE
         SET entry = EXCLUDED.entry, hash = EXCLUDED.hash, noted_hash = NULL, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING updated_at AS "updatedAt"`,
      [fleetId, entry.agentId, JSON.stringify(entry), hash, by],
    );
    await client.query('COMMIT');
    return { hash, updatedAt: new Date(saved.rows[0].updatedAt).toISOString() };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** The engine recorded `hash`: marked only while it is still the entry's hash (a newer save stays not noted). */
export async function markRegisterNoted(fleetId: string, agentId: string, hash: string, q: Queryable = db()): Promise<void> {
  await q.query('UPDATE agent_register SET noted_hash = $3 WHERE fleet_id = $1 AND agent_id = $2 AND hash = $3', [fleetId, agentId, hash]);
}

import 'server-only';

// Agent setup storage (migration 023). Who may read or save is decided by the
// caller (agent-setup-actions, and the org console's own checks); this file
// only reads and writes.

import { db } from '@/lib/db';
import type { AgentSetup } from '@/lib/agent-setup';

/** Most agents a fleet's setup keeps: bounds what a script calling the save could add. Same as the register. */
export const MAX_SETUP_PER_FLEET = 1000;

export async function readSetup(fleetId: string, agentId: string): Promise<(AgentSetup & { updatedAt: string }) | null> {
  const { rows } = await db().query(
    `SELECT runs_on AS "runsOn", platform, note, updated_at AS "updatedAt" FROM agent_setup WHERE fleet_id = $1 AND agent_id = $2`,
    [fleetId, agentId],
  );
  const r = rows[0];
  return r ? { runsOn: r.runsOn, platform: r.platform, note: r.note, updatedAt: new Date(r.updatedAt).toISOString() } : null;
}

/**
 * Saves the owner's answer. Both answers empty removes the row, so an agent
 * reads "Not told yet" again. False: the fleet is at its cap and this agent
 * has no row yet. The count and the write share a per-fleet lock in one
 * transaction, as the register's save does.
 */
export async function writeSetup(fleetId: string, agentId: string, setup: AgentSetup, by: string): Promise<{ updatedAt: string | null } | false> {
  if (!setup.runsOn && !setup.platform) {
    await db().query('DELETE FROM agent_setup WHERE fleet_id = $1 AND agent_id = $2', [fleetId, agentId]);
    return { updatedAt: null };
  }
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`agent-setup:${fleetId}`]);
    const { rows } = await client.query(
      'SELECT count(*)::int AS n, coalesce(bool_or(agent_id = $2), false) AS has FROM agent_setup WHERE fleet_id = $1', [fleetId, agentId]);
    if (!rows[0]?.has && Number(rows[0]?.n ?? 0) >= MAX_SETUP_PER_FLEET) {
      await client.query('ROLLBACK');
      return false;
    }
    const saved = await client.query(
      `INSERT INTO agent_setup (fleet_id, agent_id, runs_on, platform, note, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (fleet_id, agent_id) DO UPDATE
         SET runs_on = EXCLUDED.runs_on, platform = EXCLUDED.platform, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING updated_at AS "updatedAt"`,
      [fleetId, agentId, setup.runsOn, setup.platform, setup.note, by],
    );
    await client.query('COMMIT');
    return { updatedAt: new Date(saved.rows[0].updatedAt).toISOString() };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

import 'server-only';

// agent_register_noted through the BFF (industry checks Phase 4): the owner's
// browser asks to note an agent's register entry, and the BFF sends the
// engine the hash stored with it, never one from the browser. Once the engine
// accepts, the row is marked noted, so the panel can say when a save isn't in
// the audit trail yet.

import { AGENT_ID } from '@/lib/agent-contacts';
import { markRegisterNoted, registerHashOf } from '@/lib/agent-register-store';

export const REGISTER_NOTED = 'agent_register_noted';

type Built = { body: string; agentId: string; hash: string };
type Refusal = { status: 400 | 404 | 503; error: string; reason?: string };

/** The body the engine gets: the action, the fleet, the agent and the stored hash, nothing else. */
export async function registerNotedBody(body: string, fleetId: string, read: typeof registerHashOf = registerHashOf): Promise<Built | Refusal> {
  let sent: unknown;
  try {
    sent = JSON.parse(body);
  } catch {
    return { status: 400, error: 'That request isn’t readable.' };
  }
  const agentId = sent && typeof sent === 'object' ? (sent as { agent_id?: unknown }).agent_id : undefined;
  if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) return { status: 400, error: 'That isn’t an agent id.' };
  let hash: string | null;
  try {
    hash = await read(fleetId, agentId);
  } catch {
    return { status: 503, error: 'Couldn’t read the register. Try again.' };
  }
  if (!hash) return { status: 404, error: 'This agent has no register entry yet.', reason: 'no_register' };
  return { body: JSON.stringify({ action: REGISTER_NOTED, fleet_id: fleetId, agent_id: agentId, hash }), agentId, hash };
}

/** After the engine answered 2xx: marks the row noted unless the reply is a refusal. Never throws: the note already happened. */
export async function afterRegisterNoted(fleetId: string, built: { agentId: string; hash: string }, reply: string, mark: typeof markRegisterNoted = markRegisterNoted): Promise<void> {
  try {
    const got = JSON.parse(reply) as { success?: unknown; error?: unknown } | null;
    if (!got || typeof got !== 'object' || got.error || got.success === false) return;
    await mark(fleetId, built.agentId, built.hash);
  } catch { /* not marked; the panel offers to note it again, and the engine ignores a repeat */ }
}

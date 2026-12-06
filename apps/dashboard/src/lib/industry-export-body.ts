import 'server-only';

// pack_export through the BFF (industry checks Phase 4, PR 3). The owner's
// browser names only the pack. The BFF sends the engine every register entry
// the engine has recorded for the fleet, exactly as stored, so each one hashes
// to the hash the engine noted (fleetRegisterEntries). A refusal of one entry
// is named by agent (namedBadEntry). Nothing from the browser goes into the
// entries.

import { fleetRegisterEntries } from '@/lib/agent-register-store';
import { EXPORT_LIMITS, EXPORT_TOO_LARGE } from '@/lib/industry-export';
export { LEFT_OUT_HEADER, leftOutHeader } from '@/lib/industry-export';

export const PACK_EXPORT = 'pack_export';

/** How long the BFF waits for the engine: its own budget is 25 s, and the signing comes after. */
export const PACK_EXPORT_TIMEOUT_MS = 40_000;

/** The engine reads a management request of at most 2 MB (WR_BODY_MAX_BYTES). A bigger one is refused here, with the same reason it would give. */
export const MAX_EXPORT_BODY_BYTES = EXPORT_LIMITS.bytes;

const PACK_ID = /^[a-z0-9_-]{1,40}$/;

/**
 * `agentIds`: the agents whose entries were sent, in the order sent, so a refusal naming an entry by index can name the agent.
 * `leftOut`: agents with an entry the engine hasn't recorded, so it wasn't sent (fleetRegisterEntries).
 */
type Built = { body: string; agentIds: string[]; leftOut: string[] };

type Refusal = { status: 400 | 413 | 503; error: string; reason?: string; detail?: string[] };

/** The body the engine gets: the action, the fleet, the pack and the stored entries, nothing else. */
export async function packExportBody(body: string, fleetId: string, read: typeof fleetRegisterEntries = fleetRegisterEntries): Promise<Built | Refusal> {
  let sent: unknown;
  try {
    sent = JSON.parse(body);
  } catch {
    return { status: 400, error: 'That request isn’t readable.' };
  }
  const packId = sent && typeof sent === 'object' ? (sent as { pack_id?: unknown }).pack_id : undefined;
  if (typeof packId !== 'string' || !PACK_ID.test(packId)) return { status: 400, error: 'Name the industry to export.' };
  let entries;
  let leftOut: string[];
  try {
    ({ entries, leftOut } = await read(fleetId));
  } catch {
    return { status: 503, error: 'Couldn’t read the register. Try again.' };
  }
  const built = JSON.stringify({ action: PACK_EXPORT, fleet_id: fleetId, pack_id: packId, entries });
  if (Buffer.byteLength(built, 'utf8') > MAX_EXPORT_BODY_BYTES) {
    return { status: 413, error: EXPORT_TOO_LARGE, reason: 'export_too_large', detail: ['bytes'] };
  }
  return { body: built, agentIds: entries.map((e) => e.agentId), leftOut };
}

/**
 * The engine names a bad entry by its index ("entries[3]: …", reason
 * bad_entry). The BFF knows which agent that is, so the refusal gains it as
 * `detail: [agentId]` and the page can say which register to open and save
 * again. Anything else comes back exactly as the engine sent it.
 */
export function namedBadEntry(reply: string, agentIds: readonly string[]): string {
  let got: unknown;
  try { got = JSON.parse(reply); } catch { return reply; }
  if (!got || typeof got !== 'object') return reply;
  const r = got as { reason?: unknown; error?: unknown; detail?: unknown };
  if (r.reason !== 'bad_entry' || typeof r.error !== 'string' || r.detail !== undefined) return reply;
  const at = /^entries\[(\d+)\]/.exec(r.error);
  const id = at ? agentIds[Number(at[1])] : undefined;
  return id ? JSON.stringify({ ...r, detail: [id] }) : reply;
}

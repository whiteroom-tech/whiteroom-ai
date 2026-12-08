import 'server-only';
import { auth } from '@/auth';
import { readCred } from '@/lib/cred-seal';
import { db } from '@/lib/db';

// The signed-in account's linked fleets, with their decrypted tokens.
// Server-only (not a server action): the tokens are for the fleet session
// (lib/fleet-session.ts) and never go to the browser.

export interface UserFleet {
  id: string;
  fleet_token: string;
  fleet_id: string | null;
  label: string;
  created_at: string;
}

export async function getUserFleets(): Promise<UserFleet[]> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return [];

  const { rows } = await db().query(
    `SELECT id, fleet_token, fleet_token_enc, fleet_id, label, created_at::text
     FROM user_fleets WHERE user_id = $1 ORDER BY created_at ASC`,
    [userId],
  );
  // A row with no readable token is left out rather than returned without one.
  return rows.flatMap(({ fleet_token_enc, ...row }) => {
    const fleet_token = readCred('user_fleets.fleet_token', userId, row.fleet_token, fleet_token_enc);
    return fleet_token ? [{ ...row, fleet_token }] : [];
  });
}

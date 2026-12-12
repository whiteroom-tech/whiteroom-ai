// Which fleet this browser's session opens, read only, for the org console's
// "Open it" / "Change it" links. Unlike GET /api/fleet/session it never adopts
// a linked fleet into the cookie or drops a rejected one: looking changes
// nothing. The answer is the fleet the app's pages would open.
//
//   GET -> {fleetId}   the cookie's fleet, else the linked fleet the app would adopt
//          401         no fleet
//          502         the engine couldn't say

import { isSandboxFleetId } from '@/lib/fleet-helpers';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { linkedFleet, resolveFleetId } from '@/lib/fleet-session-lookup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const cookieToken = await getFleetAuthCookie();
  if (cookieToken) {
    const resolved = await resolveFleetId(cookieToken);
    if ('fleetId' in resolved && !isSandboxFleetId(resolved.fleetId)) return Response.json({ fleetId: resolved.fleetId });
    if ('error' in resolved && resolved.error.status === 502) return resolved.error;
  }
  return linkedFleet({ adopt: false });
}

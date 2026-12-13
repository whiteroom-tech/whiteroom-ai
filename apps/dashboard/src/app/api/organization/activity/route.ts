// The org Overview's live activity (org overview agent field spec §4.2), for
// the field's pulses. The same checks as the Overview page, read fresh on
// every request: signed in, both flags on, an owner or admin, and only the
// fleets active members own. Nothing about which fleets or what time comes
// from the request.
//
// Each signed-in account gets ACTIVITY_READS_PER_MINUTE of these a minute
// (lib/ip-rate-limit.ts, keyed by account): one tab polls 4 a minute.

import { auth } from '@/auth';
import { takeAccountRequest } from '@/lib/ip-rate-limit';
import { orgConsoleOn, orgOverviewV2On } from '@/lib/org-console';
import { getMyOrganization } from '@/lib/organizations';
import { canManage } from '@/lib/org-roles';
import { ACTIVITY_READS_PER_MINUTE, fetchOrgActivity } from '@/lib/org-activity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const no = (status: number, error: string, headers: Record<string, string> = {}) =>
  Response.json({ error }, { status, headers: { ...NO_STORE, ...headers } });

export async function GET() {
  if (!orgConsoleOn() || !orgOverviewV2On()) return no(404, 'Not found.');
  const userId = (await auth().catch(() => null))?.user?.id;
  if (!userId) return no(401, 'Sign in first.');
  const taken = takeAccountRequest(`org-activity:${userId}`, ACTIVITY_READS_PER_MINUTE);
  if (!taken.ok) return no(429, 'Too many requests.', { 'Retry-After': String(taken.retryAfterSeconds) });

  const mine = await getMyOrganization({ ownedOnly: true, usage: false });
  const role = mine.membership?.role;
  if (!role || !canManage(role) || !mine.org?.fleets) return no(403, 'Only owners and admins see live activity.');

  const reply = await fetchOrgActivity(mine.membership!.orgId, mine.org.fleets.map((f) => f.fleetId));
  if (!reply) return no(503, 'Live activity is unavailable right now.', { 'Retry-After': '15' });
  return Response.json(reply, { headers: NO_STORE });
}

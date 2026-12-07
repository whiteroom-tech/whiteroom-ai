// Overview's compliance mark reads (Rev 8, sections 4.3 and 4.4), over plain
// requests so they never queue behind, or hold up, the page's server
// functions. Each read is the same server function the Compliance checks and
// Data and Risk pages use, called here as it is: the owner, plan, fleet and
// reviewer checks are theirs and nothing is decided in this file. Nothing
// about who the viewer is comes from the request.
//
// Each signed-in account gets READINESS_READS_PER_MINUTE of these a minute, counted on
// its own (the per-address limit's counter, lib/ip-rate-limit.ts, keyed by the
// session's account id). A request with no account isn't counted here: the
// reads refuse it themselves, and proxy.ts limits its address.
//
// ?read=access  whether this is the fleet's owner on a plan that includes it (no data)
// ?read=summary the fleet register summary (owner only)
// ?read=status  the industry status with its sign-off summary, for ?pack=

import { checkDataRiskAccess, loadFleetRegisterSummary } from '@/lib/agent-register-actions';
import { loadPackStatus } from '@/lib/pack-actions';
import { auth } from '@/auth';
import { takeAccountRequest } from '@/lib/ip-rate-limit';
import { READINESS_READS_PER_MINUTE } from '@/lib/home-readiness-reads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
const COULD_NOT_LOAD = 'Couldn’t load. Try again.';

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const fleetId = params.get('fleet_id');
  const read = params.get('read');
  if (!fleetId) return Response.json({ error: 'fleet_id is required.' }, { status: 400, ...NO_STORE });
  // A request that names no read is refused before it is counted: only real reads use up the minute.
  if (read !== 'access' && read !== 'summary' && read !== 'status') return Response.json({ error: 'Unknown read.' }, { status: 400, ...NO_STORE });
  if (read === 'status' && !params.get('pack')) return Response.json({ error: 'pack is required.' }, { status: 400, ...NO_STORE });
  const userId = (await auth().catch(() => null))?.user?.id;
  const taken = userId ? takeAccountRequest(`readiness:${userId}`, READINESS_READS_PER_MINUTE) : null;
  if (taken && !taken.ok) {
    // The shape of a failed read, so Overview shows one and asks again later.
    return Response.json({ ok: false, kind: 'error', error: 'Too many requests. Wait a minute and try again.' },
      { status: 429, headers: { ...NO_STORE.headers, 'Retry-After': String(taken.retryAfterSeconds) } });
  }
  try {
    if (read === 'access') return Response.json(await checkDataRiskAccess(fleetId), NO_STORE);
    if (read === 'summary') return Response.json(await loadFleetRegisterSummary(fleetId), NO_STORE);
    return Response.json(await loadPackStatus(fleetId, params.get('pack') as string, undefined, true), NO_STORE);
  } catch {
    // The reads answer refusals themselves; anything thrown is a failed read, said without its cause.
    return Response.json({ ok: false, kind: 'error', error: COULD_NOT_LOAD }, { status: 503, ...NO_STORE });
  }
}

// Practice tests through the BFF (spec §4 Start, §7 owner routes):
//
//   GET  /api/sandbox/practice?fleet=                 Past tests rows for the fleet's owner
//   GET  /api/sandbox/practice/source-model?fleet=&agent=&origin=sandbox?
//   GET  /api/sandbox/practice/capabilities?fleet=    what the engine offers (quick and deep tests)
//   GET  /api/sandbox/practice/<run>?fleet=           progress
//   GET  /api/sandbox/practice/<run>/report?fleet=    result
//   POST /api/sandbox/practice/start                  {fleet, sample, runs, agent?, model?, scope?, proxyKeyDisplayPrefix?, profile?, longer?, origin?, packId?, agentType?}
//   POST /api/sandbox/practice/<run>/code             {fleet}: Get a new run code
//   POST /api/sandbox/practice/<run>/end              {fleet}: End test
//
// Every request names its fleet and is refused unless the signed-in account
// owns it (practiceOwner); POSTs must also be same-origin. Only the fields
// above are forwarded; the engine validates them strictly.

import { checkSameOrigin } from '@/lib/origin-check';
import { readCapped } from '@/lib/read-capped';
import { PROXY_KEY_PREFIX_RE, RUN_ID_RE } from '@/lib/sandbox/practice/model';
import { practiceEngine, practiceOwner } from '@/lib/sandbox/practice/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ path?: string[] }> };
const MAX_BODY_BYTES = 16 * 1024;
/** A pack or agent type id, as the engine ships them (at most 40 characters). */
const INDUSTRY_ID_RE = /^[a-z0-9_-]{1,40}$/;
const notFound = () => Response.json({ error: 'Not found.' }, { status: 404 });
const invalid = () => Response.json({ error: 'Invalid request.' }, { status: 400 });

export async function GET(req: Request, { params }: Params) {
  const path = (await params).path ?? [];
  const q = new URL(req.url).searchParams;
  const owner = await practiceOwner(q.get('fleet'));
  if ('error' in owner) return owner.error;
  const fleet = encodeURIComponent(owner.fleet);
  if (path.length === 0) return practiceEngine('GET', `runs?fleet=${fleet}`, undefined, owner.userId);
  if (path.length === 1 && path[0] === 'capabilities') return practiceEngine('GET', 'capabilities', undefined, owner.userId);
  if (path.length === 1 && path[0] === 'source-model') {
    const agent = q.get('agent');
    if (!agent || agent.length > 128) return invalid();
    // origin=sandbox: the agent's model as it calls the Sandbox (an engine without it ignores it: no model). Anything else isn't passed on.
    const origin = q.get('origin') === 'sandbox' ? '&origin=sandbox' : '';
    return practiceEngine('GET', `source-model?fleet=${fleet}&agent=${encodeURIComponent(agent)}${origin}`, undefined, owner.userId);
  }
  const [run, sub] = path;
  if (!RUN_ID_RE.test(run) || path.length > 2 || (sub !== undefined && sub !== 'report')) return notFound();
  return practiceEngine('GET', `runs/${run}${sub ? '/report' : ''}?fleet=${fleet}`, undefined, owner.userId);
}

export async function POST(req: Request, { params }: Params) {
  const originError = await checkSameOrigin();
  if (originError) return originError;
  const path = (await params).path ?? [];
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === 'too_large') return Response.json({ error: 'Request too large.' }, { status: 413 });
  if (raw === 'unreadable') return invalid();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return invalid();
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const owner = await practiceOwner(body.fleet);
  if ('error' in owner) return owner.error;

  if (path.length === 1 && path[0] === 'start') {
    const { sample, runs, agent, model, scope, proxyKeyDisplayPrefix, profile, origin, packId, agentType } = body;
    if (typeof sample !== 'boolean' || (runs !== 1 && runs !== 3)) return invalid();
    // How thorough, and whether it's started from the Sandbox: only the values the engine takes.
    if ((profile !== undefined && profile !== 'quick' && profile !== 'deep') || (origin !== undefined && origin !== 'sandbox')) return invalid();
    // The same bounds as the engine's, so nothing bigger is forwarded.
    const name = (v: unknown) => v === undefined || (typeof v === 'string' && v.length >= 1 && v.length <= 128);
    if (!name(agent) || !name(model)) return invalid();
    if (scope !== undefined && (!Array.isArray(scope) || scope.length > 64 || !scope.every((s) => typeof s === 'string' && s.length <= 128))) return invalid();
    // R7: a Fleet key key, by the display prefix Fleet key lists (never the key itself).
    if (proxyKeyDisplayPrefix !== undefined && (typeof proxyKeyDisplayPrefix !== 'string' || !PROXY_KEY_PREFIX_RE.test(proxyKeyDisplayPrefix))) return invalid();
    // The industry test: an industry and one of its agent types, both or neither, as ids. The engine checks them against the packs it ships.
    const industryId = (v: unknown) => typeof v === 'string' && INDUSTRY_ID_RE.test(v);
    if ((packId !== undefined || agentType !== undefined) && !(industryId(packId) && industryId(agentType))) return invalid();
    return practiceEngine('POST', 'start', { fleet: owner.fleet, sample, runs, agent, model, scope, proxyKeyDisplayPrefix, profile, origin, packId, agentType, startedBy: owner.userId }, owner.userId);
  }
  const [run, action] = path;
  if (path.length !== 2 || !RUN_ID_RE.test(run) || (action !== 'code' && action !== 'end')) return notFound();
  return practiceEngine('POST', `runs/${run}/${action}`, { fleet: owner.fleet }, owner.userId);
}

// The BFF choke point for keyless browser calls to the WhiteRoom engine.
//
// The browser no longer holds the fleet token (it lives in the httpOnly
// `wr_fleet_auth` cookie), so client.ts posts engine bodies here and this
// route attaches the server-held token before forwarding. Deliberately a
// TRANSPARENT proxy: the body rides through verbatim and the engine
// authorizes by token — no action allowlist, no body rewriting. The engine's
// status and JSON body come back unchanged, so WhiteRoomApiError/isAuthError
// semantics in client.ts work exactly as they do for direct calls.
//
// One exception to "transparent": the control actions (rule changes, pause /
// resume) are dashboard-only at the engine (R1). For those, this route checks
// the caller is a signed-in user linked to the fleet, then adds the
// dashboard's service secret. Agents never come through here with a user
// session, so they can't change their own controls.
//
// A fleet's reviewer (build spec Rev 10, N7) isn't its owner and holds no
// token for it. For REVIEWER_ACTIONS only, on a fleet they review now, the
// call goes with the owner's stored token (read on the server, never sent
// back), the service secret, the reviewer's own id as the user and the
// reviewer role, so the engine records them as the signer and applies its own
// reviewer allowlist. Only the fields each action takes are forwarded
// (reviewerBody). Nothing in the request picks the token, the user or the
// role. The engine refusing the owner's token is the owner's to fix, so a
// reviewer gets 503 with that said, never a 401 that reads as their own
// sign-in failing.
//
// A review's read and sign-off (review_get, review_signoff) judge the contact
// row on the fleet owner's stored contacts, as pack_status does: this route
// adds them (ineligible_contacts, lib/review-contacts.ts) for the owner and a
// reviewer alike, and drops whatever the browser sent in that field.
//
// Noting an agent's register entry (agent_register_noted, Phase 4) is the
// owner's: this route sends the hash stored with the entry, never the
// browser's, and marks the entry noted once the engine accepts.
//
// A framework's evidence (SOC 2 evidence spec Rev 1.4.1): the owner's five
// actions, and a reviewer's read and decision. Its contact fact is judged on
// the owner's stored contacts, added here as for a review.
//
// The exam export (pack_export, Phase 4) is the owner's too (P4-2): the
// browser names only the pack, and this route sends every register entry the
// engine has recorded for the fleet, as stored, so each hashes to what the
// engine noted. A refused entry is named by agent. The engine may take up to
// 25 s on it, so it gets a longer wait.
//
// Industry checks, reviews and sign-off are on Individual and above (D5): the review reads,
// link and sign-off, and pack_status, are refused below it (403
// plan_required), on the fleet owner's plan for a reviewer too. Creating a
// review from the Sandbox stays free.

import { checkSameOrigin } from '@/lib/origin-check';
import {
  getFleetAuthCookie,
  setFleetAuthCookie,
  tokenFromUserFleets,
} from '@/lib/fleet-session';
import { CONTROL_DENIED, engineAuthHeaders, PROXY_URL } from '@/lib/whiteroom/client';
import { afterControlAccepted } from '@/lib/agent-contacts';
import { CONTROL_SECRET_HEADER, CONTROL_USER_HEADER, controlAccessError, controlActionOf, type ControlDenial, OWNER_ONLY_READS, secretReadOf } from '@/lib/control-auth';
import { NO_REVIEWER_SECRET, OWNER_TOKEN_REJECTED, REVIEWER_ACTIONS, reviewerSecretSet, REVIEWER_ROLE, reviewerAccess, reviewerBody, ROLE_HEADER } from '@/lib/fleet-reviewers';
import { rateLimitHeaders } from '@/lib/rate-limit-headers';
import { recordControlAction } from '@/lib/control-actions';
import { auth } from '@/auth';
import { readCapped } from '@/lib/read-capped';
import { REVIEW_CONTACT_ACTIONS, withReviewContacts } from '@/lib/review-contacts';
import { industryPlanAllows, PLAN_GATED_ACTIONS } from '@/lib/industry-plan';
import { INDUSTRY_PLAN_LINE, INDUSTRY_PLAN_LINE_REVIEWER, PLAN_REQUIRED } from '@/lib/industry-plan-words';
import { afterRegisterNoted, REGISTER_NOTED, registerNotedBody } from '@/lib/agent-register-noted';
import { EVIDENCE_EXPORT } from '@/lib/evidence';
import { LEFT_OUT_HEADER, leftOutHeader, namedBadEntry, PACK_EXPORT, PACK_EXPORT_TIMEOUT_MS, packExportBody } from '@/lib/industry-export-body';

const MAX_BODY_BYTES = 64 * 1024;

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const originError = await checkSameOrigin();
  if (originError) return originError;

  // Read once and passed to every check below: each auth() decodes the cookie
  // and may revalidate it, and this route runs 20–40 times a page. A failed
  // read counts as signed out, which every check below refuses or treats as
  // a fleet cookie alone.
  const session = await auth().catch(() => null);
  const userId = session?.user?.id ?? null;

  // Engine actions are small JSON bodies. A bigger one is refused, and reading
  // stops at the limit: content-length can be absent (chunked) or wrong.
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === 'too_large') return Response.json({ error: 'Request too large.' }, { status: 413 });
  if (raw === 'unreadable') return Response.json({ error: 'The request was cut off.' }, { status: 400 });
  let body = new TextDecoder().decode(raw);
  const control = controlActionOf(body);
  // A reviewer's action can go ahead without a fleet session of their own: they have none for this fleet.
  const reviewable = !!control && REVIEWER_ACTIONS.has(control.action) && !!userId && !!control.fleetId;

  let token = await getFleetAuthCookie(session);
  if (!token) {
    // next-auth session user whose cookie hasn't been minted yet (e.g. first
    // request after sign-in): adopt the preferred linked fleet's token and
    // set the cookie so later calls skip the DB lookup.
    const linked = await tokenFromUserFleets();
    if (linked) {
      token = linked.token;
      await setFleetAuthCookie(token, session);
    }
  }
  if (!token && !reviewable) {
    return Response.json({ error: 'No fleet session.' }, { status: 401 });
  }

  // Set only once the access check has passed, so recording can't be reached around it.
  let allowed: { action: string; fleetId: string } | null = null;
  let actorId: string | null = null;
  let headers: Record<string, string>;
  // The call goes as the fleet's reviewer: the owner's token, a trimmed body, the reviewer role.
  let asReviewer = false;
  // The fleet's owner: the signed-in user, or for a reviewer the one who granted them (their contacts are the fleet's).
  let ownerId: string | null = null;
  // The register entry being noted: marked noted once the engine accepts.
  let noted: { agentId: string; hash: string } | null = null;
  // The agents whose entries an export sent, in order: a refused entry is named by its index.
  let exported: string[] | null = null;
  // Agents whose register the engine hasn't recorded, so the export left them out: told to the page in a header.
  let leftOut: string[] = [];
  if (control) {
    let denied: ControlDenial | null = token ? await controlAccessError(control.fleetId, token, session) : { status: 403, error: 'Open this fleet again.' };
    // Not the owner: a reviewer of this fleet may send exactly REVIEWER_ACTIONS, with the owner's stored token.
    // No service secret: the engine couldn't tell the reviewer from the owner, so the owner's token isn't used.
    if (denied?.status === 403 && reviewable && !reviewerSecretSet()) denied = NO_REVIEWER_SECRET;
    else if (denied?.status === 403 && reviewable) {
      const access = await reviewerAccess(control.fleetId, userId);
      const trimmed = 'token' in access ? reviewerBody(body) : null;
      if ('token' in access && trimmed) {
        token = access.token;
        body = trimmed;
        asReviewer = true;
        ownerId = access.ownerId;
        denied = null;
      } else if (!('token' in access) && access.status === 503) {
        denied = access;
      }
    }
    if (denied || !token) {
      const refusal = denied ?? { status: 403 as const, error: 'Open this fleet again.' };
      const code = refusal.status === 403 ? { code: CONTROL_DENIED } : {};
      return Response.json({ error: refusal.error, ...code }, { status: refusal.status });
    }
    headers = engineAuthHeaders(token);
    if (control.fleetId) allowed = { action: control.action, fleetId: control.fleetId };
    // A review's contact row is judged on the owner's contacts, read here, never the browser's.
    if (!asReviewer) ownerId = userId;
    // Industry checks, reviews and sign-off are on Individual and above (D5): the fleet owner's plan, for a reviewer too.
    if (allowed && ownerId && PLAN_GATED_ACTIONS.has(allowed.action)) {
      const ok = await industryPlanAllows(ownerId);
      if (ok === 'unknown') return Response.json({ error: 'Couldn’t check the plan. Try again.' }, { status: 503 });
      if (!ok) return Response.json({ error: asReviewer ? INDUSTRY_PLAN_LINE_REVIEWER : INDUSTRY_PLAN_LINE, reason: PLAN_REQUIRED }, { status: 403 });
    }
    if (allowed && ownerId && REVIEW_CONTACT_ACTIONS.has(allowed.action)) body = await withReviewContacts(body, allowed.fleetId, ownerId);
    if (control.action === REGISTER_NOTED) {
      // Only ever the owner (it isn't a reviewer action), for the fleet the check passed on, with the stored hash.
      const built = allowed && !asReviewer ? await registerNotedBody(body, allowed.fleetId) : { status: 400 as const, error: 'Name the fleet.' };
      if ('error' in built) return Response.json({ error: built.error, ...(built.reason && { reason: built.reason }) }, { status: built.status, headers: { 'Cache-Control': 'no-store' } });
      body = built.body;
      noted = built;
    }
    if (control.action === PACK_EXPORT) {
      // Only ever the owner (it isn't a reviewer action), for the fleet the check passed on, with the stored entries.
      const built = allowed && !asReviewer ? await packExportBody(body, allowed.fleetId) : { status: 400 as const, error: 'Name the fleet.' };
      if ('error' in built) {
        const { status, ...refusal } = built;
        return Response.json(refusal, { status, headers: { 'Cache-Control': 'no-store' } });
      }
      body = built.body;
      exported = built.agentIds;
      leftOut = built.leftOut;
    }
    // Unset during rollout: the request goes without it, which engines from
    // before R1 accept and engines with R1 refuse (fail closed).
    const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
    // The access check passed, so there is a signed-in user: the engine records
    // them as who acted (a reviewer as themselves, never the owner).
    actorId = userId;
    if (secret) {
      headers[CONTROL_SECRET_HEADER] = secret;
      if (actorId) headers[CONTROL_USER_HEADER] = actorId;
    }
    if (asReviewer) {
      // Counted against the reviewer's own rate-limit budget, not the owner's, as on every other signed-in call.
      Object.assign(headers, rateLimitHeaders(userId), { [ROLE_HEADER]: REVIEWER_ROLE });
    }
  } else {
    if (!token) return Response.json({ error: 'No fleet session.' }, { status: 401 });
    headers = engineAuthHeaders(token);
    // Counted against the signed-in user, not the dashboard's shared IP (engine rate limit). A session with
    // only a fleet cookie isn't named: the cookie is unchecked here, so naming it would let anyone mint buckets.
    Object.assign(headers, rateLimitHeaders(userId));
    // The fleet's owner reads Keywords lists in full and can export the whole
    // audit trail and the signed call log. Anyone else holding the token (a
    // teammate's account, an agent's, a fleet cookie alone) gets Keyword
    // counts, and neither export.
    const read = secretReadOf(body);
    if (read) {
      const denied = await controlAccessError(read.fleetId, token, session);
      if (denied?.status === 503) console.error('[bff] fleet access lookup failed; keyword lists sent hidden, exports refused');
      if (!denied) {
        const secret = process.env.WR_DASHBOARD_SERVICE_SECRET;
        if (secret) headers[CONTROL_SECRET_HEADER] = secret;
      } else if (Object.hasOwn(OWNER_ONLY_READS, read.action)) {
        const refusal = denied.status === 403 ? { error: OWNER_ONLY_READS[read.action], code: CONTROL_DENIED } : { error: denied.error };
        return Response.json(refusal, { status: denied.status });
      }
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${PROXY_URL}/api/white-room`, {
      method: 'POST',
      // The two signed downloads scan the fleet's agents afresh, so they get the longer wait.
      signal: AbortSignal.timeout(allowed?.action === PACK_EXPORT || allowed?.action === EVIDENCE_EXPORT ? PACK_EXPORT_TIMEOUT_MS : 15_000),
      redirect: 'error',
      cache: 'no-store',
      headers,
      body,
    });
  } catch {
    // Network failure, timeout, or unexpected redirect reaching the engine.
    return Response.json(
      { error: 'engine_unreachable', retryable: true },
      { status: 502 },
    );
  }

  // The engine rejected the owner's stored token: the owner must open the fleet again. Not the reviewer's sign-in.
  if (asReviewer && upstream.status === 401) {
    await upstream.body?.cancel().catch(() => {});
    return Response.json({ error: OWNER_TOKEN_REJECTED.error }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  // A control change the engine accepted: keep who made it, so pages can show
  // their name. Control replies are small, so read them whole.
  // Recording is best effort: the change already happened, so a failed lookup
  // or record must never turn it into an error the user would retry.
  if (allowed && upstream.ok) {
    let reply: string;
    try {
      reply = await upstream.text();
    } catch {
      // The engine answered 2xx but its reply was lost, and a 2xx reply can
      // still be a refusal ({ error }). Saying "success" here would be a
      // guess. The page shows that the change may not have been saved and
      // reloads; the client never sends a change again on a 502.
      return Response.json({ error: 'outcome_unknown' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    try {
      if (actorId) await recordControlAction(actorId, allowed.fleetId, allowed.action, body, reply);
    } catch { /* not recorded; the change stands */ }
    // A removed agent's contact goes with it (gap-closing spec A5). Best effort, like the record above.
    await afterControlAccepted(allowed, body, reply);
    if (noted) await afterRegisterNoted(allowed.fleetId, noted, reply);
    return new Response(reply, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store',
        ...(exported && leftOut.length > 0 && { [LEFT_OUT_HEADER]: leftOutHeader(leftOut) }),
      },
    });
  }

  // An export the engine refused for one entry: the refusal names the agent, not only the index.
  if (exported && upstream.status === 400) {
    let reply: string;
    try {
      reply = await upstream.text();
    } catch {
      return Response.json({ error: 'Couldn’t read WhiteRoom’s answer. Try again.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response(namedBadEntry(reply, exported), { status: 400, headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' } });
  }

  // Pass the engine's status and body through unchanged (a 401 here means
  // the ENGINE rejected the token, and the client treats it as an auth error
  // just like a direct call).
  // Retry-After rides along: the client times its retry of a handoff 503 by it.
  const retryAfter = upstream.headers.get('retry-after');
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
      ...(retryAfter && { 'Retry-After': retryAfter }),
    },
  });
}

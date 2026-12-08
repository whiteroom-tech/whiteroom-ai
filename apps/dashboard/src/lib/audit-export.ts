import { exportAuditFullPage, exportAuditSigned, trustedSigningKeys, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { auditEventHash, checkSigned, type SignatureCheck, type TrustedKeys } from '@/lib/export-verify';
import type { AuditExportPage } from '@/lib/whiteroom/types';

/** The engine's refusal of a dashboard-only action without the service secret. */
export const DASHBOARD_ONLY_REASON = 'This action is only available from the WhiteRoom dashboard.';

/** How a page fetch is made; the client's by default, swapped in tests. */
export type FetchExportPage = (fleetId: string, cursor?: { fromSeq: number; toSeq: number }) => Promise<AuditExportPage>;

export interface AuditExportFile {
  blob: Blob;
  /** Events in the file; null for the older, shorter export. */
  events: number | null;
  /** WhiteRoom's signature on the file: checked, or not checkable here. A file whose signature is wrong is never returned. */
  signature: Exclude<SignatureCheck, 'bad'>;
}

const BAD_SIGNATURE = ['The export doesn’t match its signature.', 'it doesn’t match WhiteRoom’s signature'] as const;
/** An exported event's fields (the engine's ExportEvent). A version-2 hash covers all of them; a version-1 hash covers the payload. */
const EVENT_FIELDS = ['seq', 'id', 'type', 'createdAt', 'actor', 'instanceId', 'hashVersion', 'prevHash', 'hash', 'payload'] as const;
const OTHER_FLEET = ['The export is for another fleet.', 'it isn’t this fleet’s history'] as const;

/**
 * The pages came back but don't add up to the history WhiteRoom signed: a
 * problem with the audit trail itself, not with the connection. `plain` says
 * what was wrong in a few words.
 */
export class AuditExportProblem extends Error {
  constructor(message: string, readonly plain: string) {
    super(message);
    this.name = 'AuditExportProblem';
  }
}

/** Busy, rate-limited or briefly unreachable: worth a short wait and another try. */
const RETRYABLE = new Set([429, 502, 503]);
const RETRIES = 3;
const RETRY_WAIT_MS = 5_000;
const WAIT_STEP_MS = 250;

/**
 * The fleet's whole audit history as one signed file, fetched a page at a
 * time. Each page becomes its own Blob as it arrives, so nothing here holds
 * the whole history as objects. The file is
 *   { format, version, fleetId, events: [...], manifest: { …, signature } }
 * with one event per line. An engine without the full export (or a fleet it
 * can't do it for) gets the older signed export instead.
 *
 * Nothing is taken on trust from the pages: each event's hash is worked out
 * again from its content and the event before it, the manifest must be for
 * this fleet and end on the hash worked out here, and its signature is
 * checked against WhiteRoom's key (`keys`), asked for apart from the export.
 */
export async function buildAuditExport(
  fleetId: string,
  onProgress: (done: number, total: number) => void,
  opts: { fetchPage?: FetchExportPage; isCancelled?: () => boolean; wait?: (ms: number) => Promise<void>; keys?: () => Promise<TrustedKeys | null> } = {},
): Promise<AuditExportFile | null> {
  const keys = opts.keys ?? (() => trustedSigningKeys(fleetId));
  const fetchPage = opts.fetchPage ?? ((id, cursor) => exportAuditFullPage(id, cursor));
  const wait = opts.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const cancelled = () => opts.isCancelled?.() === true;
  /** A page, retried while the engine is busy; null once the export is cancelled. */
  const get = async (cursor?: { fromSeq: number; toSeq: number }): Promise<AuditExportPage | null> => {
    for (let attempt = 0; ; attempt++) {
      if (cancelled()) return null;
      try {
        return await fetchPage(fleetId, cursor);
      } catch (e) {
        if (attempt >= RETRIES || !(e instanceof WhiteRoomApiError) || !RETRYABLE.has(e.status ?? 0)) throw e;
        // Waited in short steps, so a cancel stops it straight away.
        for (let left = RETRY_WAIT_MS * (attempt + 1); left > 0; left -= WAIT_STEP_MS) {
          if (cancelled()) return null;
          await wait(Math.min(WAIT_STEP_MS, left));
        }
      }
    }
  };

  let page: AuditExportPage | null;
  try {
    page = await get();
  } catch (e) {
    // An older engine doesn't know the action (400); 409 is a fleet whose
    // history isn't stored yet; this 403 is an engine that wants the
    // dashboard's service secret before this dashboard sends one. All still
    // get the signed export they had; any other refusal is an error.
    if (e instanceof WhiteRoomApiError && (e.status === 409 || (e.status === 403 && e.reason === DASHBOARD_ONLY_REASON) || (e.status === 400 && e.reason === 'Unknown action.'))) {
      const signed = await exportAuditSigned(fleetId);
      if (signed.fleetId !== fleetId) throw new AuditExportProblem(...OTHER_FLEET);
      // Only the older export's own shape: nothing else WhiteRoom signs for this fleet (a manifest, a paging state) passes as one.
      const chainOk = !!signed.chain && typeof signed.chain === 'object';
      if (!Array.isArray(signed.entries) || typeof signed.exportedAt !== 'string' || !chainOk || 'format' in signed || 'kind' in signed) throw new AuditExportProblem(...BAD_SIGNATURE);
      const signature = await checkSigned(signed, await keys());
      if (signature === 'bad') throw new AuditExportProblem(...BAD_SIGNATURE);
      return { blob: new Blob([JSON.stringify(signed, null, 2)], { type: 'application/json' }), events: null, signature };
    }
    throw e;
  }
  if (!page) return null;

  // The head the first page pinned: every later page must be for the same one.
  const pinned = page.toSeq;
  const pinnedFirst = page.firstSeq;
  const total = Math.max(0, page.toSeq - page.firstSeq + 1);
  const parts: BlobPart[] = [`{"format":"whiteroom-audit-export","version":1,"fleetId":${JSON.stringify(fleetId)},"events":[\n`];
  let done = 0;
  // The seq the next event must have: events come one after another, none missing.
  let expect = page.firstSeq;
  // The hash the next event must link back to; the first event's own link is checked against the signed manifest.
  // It can't be worked out here: event 1 links to the fleet's genesis hash, or, for a fleet whose older history
  // was pruned before tracking started, to the last of that history (the engine's legacy_prev_hash).
  let prev: string | null = null;
  let firstPrev: string | null = null;
  for (;;) {
    if (page.fleetId !== fleetId) throw new AuditExportProblem(...OTHER_FLEET);
    for (const e of page.events) {
      if (e.seq !== expect) throw new AuditExportProblem('The export is missing events.', 'some events are missing');
      if (typeof e.prevHash !== 'string' || (prev !== null && e.prevHash !== prev)) throw new AuditExportProblem('An event doesn’t link to the one before it.', 'an event doesn’t follow the one before it');
      if (prev === null) firstPrev = e.prevHash;
      const hash = await auditEventHash(fleetId, e.prevHash, e);
      if (hash === null || hash !== e.hash) throw new AuditExportProblem('An event doesn’t match its hash.', 'an event was changed after it was recorded');
      prev = hash;
      expect++;
    }
    if (page.events.length > 0) {
      // Only the fields the export is known by: nothing unhashed rides along in a checked file.
      parts.push(new Blob([(done > 0 ? ',\n' : '') + page.events.map((e) => JSON.stringify(Object.fromEntries(EVENT_FIELDS.map((k) => [k, e[k]])))).join(',\n')]));
      done += page.events.length;
    }
    onProgress(Math.min(done, total), total);
    if (page.nextFromSeq === null) break;
    if (cancelled()) return null;
    // Each page must move forward within the pinned range, right after its last event, or this would never end.
    if (page.events.length === 0 || page.nextFromSeq !== expect || page.nextFromSeq > page.toSeq) throw new Error('The export stopped moving forward.');
    page = await get({ fromSeq: page.nextFromSeq, toSeq: pinned });
    if (!page) return null;
    if (page.toSeq !== pinned || page.firstSeq !== pinnedFirst) throw new Error('The export changed part-way through.');
  }
  const m = page.manifest;
  if (!m) throw new AuditExportProblem('The export ended without its signature.', 'it doesn’t match WhiteRoom’s signature');
  // What was collected must be exactly what WhiteRoom signed for: the signed
  // head hash is the last event's as worked out here, and each hash covers the one before.
  const headOk = m.headSeq === expect - 1 && (m.headHash ?? null) === prev && (m.firstPrevHash ?? null) === firstPrev;
  if (m.fleetId !== fleetId) throw new AuditExportProblem(...OTHER_FLEET);
  if (m.format !== 'whiteroom-audit-export' || m.firstSeq !== pinnedFirst || m.headSeq !== pinned || m.count !== done || !headOk) {
    throw new AuditExportProblem(...BAD_SIGNATURE);
  }
  const signature = await checkSigned(m, await keys());
  if (signature === 'bad') throw new AuditExportProblem(...BAD_SIGNATURE);
  parts.push(`\n],"manifest":${JSON.stringify(m, null, 2)}}\n`);
  return { blob: new Blob(parts, { type: 'application/json' }), events: done, signature };
}

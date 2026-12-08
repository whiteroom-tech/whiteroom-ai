// Checks a signed export in the browser before it is saved: each event's
// hash, the call log's running digest, and WhiteRoom's Ed25519 signature
// against a key from outside the file (never the one the file names): the
// keys this deployment pins, else the one the engine publishes.
// The hashing and the signed bytes follow the engine's exactly
// (db/audit-writer.ts, performance/call-export.ts and concepts/signing.ts in
// the engine repo). A plain module on Web Crypto, so the tests run it too.

/** `verified`: the signature checks out and was made just now. `bad`: it doesn't. `unchecked`: it couldn't be checked here (no key to check against, a temporary key, a browser without Ed25519, or a signing time that isn't now). */
export type SignatureCheck = 'verified' | 'bad' | 'unchecked';

/** The keys WhiteRoom signs with (base64 DER SPKI). `ephemeral`: the engine is on a temporary key, so nothing it signs can be tied to it later. */
export interface TrustedKeys { keys: string[]; ephemeral: boolean }

/** RFC 8785 canonical JSON: sorted keys, numbers and strings as JSON.stringify writes them. Refuses what JSON can't hold. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('canonicalJson: non-finite number');
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  throw new Error(`canonicalJson: unsupported ${typeof v}`);
}

/** The older sorted-key form: what signatures and version-1 hashes cover. Leaves out undefined. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined)
    .map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

const utf8 = new TextEncoder();
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export async function sha256Hex(s: string): Promise<string> {
  const out = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(s)));
  let hex = '';
  for (const b of out) hex += HEX[b];
  return hex;
}

const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

/**
 * The hash an exported audit event must carry, from the one before it; null
 * when the event can't be hashed (a version this build doesn't know, or a
 * field of the wrong kind).
 */
export async function auditEventHash(fleetId: string, prevHash: string, e: Record<string, unknown>): Promise<string | null> {
  const payload = e.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  try {
    if (e.hashVersion === 2) {
      if (typeof e.id !== 'string' || typeof e.type !== 'string' || typeof e.createdAt !== 'string' || !Number.isSafeInteger(e.seq) || !strOrNull(e.actor) || !strOrNull(e.instanceId)) return null;
      return await sha256Hex(prevHash + canonicalJson({
        hv: 2, id: e.id, fleet_id: fleetId, seq: e.seq, type: e.type,
        created_at: e.createdAt, actor: e.actor, instance_id: e.instanceId, payload,
      }));
    }
    if (e.hashVersion === 1) return await sha256Hex(prevHash + stableStringify(payload));
  } catch {
    return null;
  }
  return null;
}

/** The call log's digest before any call: bound to the fleet, the scope and the cut-off. */
export function callExportSeed(fleetId: string, scope: unknown, until: string): Promise<string> {
  return sha256Hex(`whiteroom-call-export:v1:${canonicalJson({ fleetId, scope, until })}`);
}

/** The digest after one more call. */
export function callExportStep(digest: string, call: unknown): Promise<string> {
  return sha256Hex(digest + canonicalJson(call));
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** The fields the engine adds beside what it signed; `signedAt` is signed too, so it stays. */
const SIGNATURE_FIELDS = new Set(['signature', 'algorithm', 'publicKey', 'ephemeralKey']);

/** What a signed object's signature covers: the object without its signature fields. */
export function signedPayloadOf(signed: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(signed).filter(([k]) => !SIGNATURE_FIELDS.has(k)));
}

/**
 * Checks `sig` over `payload` (which holds signedAt) against the trusted
 * keys. The key named in the file must be one of them: a file that brings
 * its own key proves nothing.
 */
export async function checkSignature(
  payload: Record<string, unknown>,
  sig: { signature?: unknown; publicKey?: unknown; algorithm?: unknown },
  trusted: TrustedKeys | null,
  now = Date.now(),
): Promise<SignatureCheck> {
  if (typeof sig.signature !== 'string' || typeof sig.publicKey !== 'string' || typeof payload.signedAt !== 'string') return 'bad';
  if (sig.algorithm !== undefined && sig.algorithm !== 'ed25519') return 'bad';
  if (!trusted || trusted.ephemeral || trusted.keys.length === 0) return 'unchecked';
  if (!trusted.keys.includes(sig.publicKey)) return 'bad';
  const der = fromBase64(sig.publicKey);
  const signature = fromBase64(sig.signature);
  if (!der || !signature) return 'bad';
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
  } catch (e) {
    // A browser without Ed25519 can't say either way; a key that doesn't parse is bad.
    return e instanceof DOMException && e.name === 'NotSupportedError' ? 'unchecked' : 'bad';
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = utf8.encode(stableStringify(payload));
  } catch {
    return 'bad';
  }
  try {
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, key, signature, bytes))) return 'bad';
  } catch {
    return 'bad';
  }
  // A download is signed as it is made. A genuine file signed at another time
  // (an older one handed back, or this computer's clock is off) isn't called checked.
  const age = Math.abs(now - Date.parse(payload.signedAt));
  return age <= FRESH_MS ? 'verified' : 'unchecked';
}

/** How far a signature's time may be from now: room for a slow last page and a clock that is a little off. */
export const FRESH_MS = 15 * 60_000;

/** A signed manifest (or the older signed export): its own fields are what was signed. */
export function checkSigned(signed: Record<string, unknown>, trusted: TrustedKeys | null, now?: number): Promise<SignatureCheck> {
  return checkSignature(signedPayloadOf(signed), signed, trusted, now);
}

/** What follows "Downloaded …": the signature checked out, or couldn't be checked here. Never said of a file whose signature is wrong: that one isn't saved. */
export const SIGNATURE_LINE: Record<Exclude<SignatureCheck, 'bad'>, string> = {
  verified: 'WhiteRoom’s signature checks out.',
  unchecked: 'Its signature couldn’t be checked here.',
};

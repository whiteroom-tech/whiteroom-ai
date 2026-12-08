// The engine's side of a signed export, for tests: its hashing and signing
// written out again on node:crypto (as db/audit-writer.ts,
// performance/call-export.ts and concepts/signing.ts in the engine repo do
// it), so the dashboard's Web Crypto checks are tested against a second
// implementation and not against themselves. The key is made per test run.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface TestSigner { publicKey: string; sign: (payload: Record<string, unknown>, signedAt?: string) => { signedAt: string; signature: string; algorithm: 'ed25519'; publicKey: string; ephemeralKey: boolean } }

export function newSigner(): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicKeyB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return {
    publicKey: publicKeyB64,
    sign(payload, signedAt = new Date().toISOString()) {
      const signature = sign(null, Buffer.from(canonical({ ...payload, signedAt }), 'utf8'), privateKey).toString('base64');
      return { signedAt, signature, algorithm: 'ed25519', publicKey: publicKeyB64, ephemeralKey: false };
    },
  };
}

export const GENESIS = (fleetId: string) => sha256(`whiteroom-genesis:${fleetId}`);

export type ChainEvent = Record<string, unknown> & { seq: number; id: string; type: string; createdAt: string; actor: string | null; instanceId: string | null; hashVersion: number; prevHash: string; hash: string; payload: Record<string, unknown> };

/** Events `first`..`last` of a fleet's chain, each hashed from the one before (version 2; `v1` names seqs hashed the older way). */
export function chain(fleetId: string, first: number, last: number, v1: ReadonlySet<number> = new Set()): ChainEvent[] {
  const out: ChainEvent[] = [];
  let prev = first === 1 ? GENESIS(fleetId) : sha256(`pruned-before-${first}`);
  for (let seq = first; seq <= last; seq++) {
    const e = { seq, id: `e${seq}`, type: 'task_complete', createdAt: '2026-12-01T00:00:00.000Z', actor: seq % 2 ? 'lead' : null, instanceId: null, payload: { n: seq, note: 'café ✓', nested: { b: 1, a: [1.5, 'x', null] } } };
    const hash = v1.has(seq)
      ? sha256(prev + canonical(e.payload))
      : sha256(prev + canonical({ hv: 2, id: e.id, fleet_id: fleetId, seq, type: e.type, created_at: e.createdAt, actor: e.actor, instance_id: e.instanceId, payload: e.payload }));
    out.push({ ...e, hashVersion: v1.has(seq) ? 1 : 2, prevHash: prev, hash });
    prev = hash;
  }
  return out;
}

export const callSeed = (fleetId: string, scope: unknown, until: string) => sha256(`whiteroom-call-export:v1:${canonical({ fleetId, scope, until })}`);
export const callStep = (digest: string, call: unknown) => sha256(digest + canonical(call));

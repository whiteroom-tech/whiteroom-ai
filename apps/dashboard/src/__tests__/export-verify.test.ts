// S06: a signed export is checked in the browser against a key the page asked
// for on its own. These cover the pieces: the signed bytes, which keys are
// trusted, where the keys come from, and the exam export's own check.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSignature, checkSigned, FRESH_MS, signedPayloadOf } from '@/lib/export-verify';
import { pinnedSigningKeys } from '@/lib/signing-keys';
import { sampleSignedExport } from '@/app/dev/industry/export-samples';
import { newSigner } from './support/export-engine';

const { packExport, trustedSigningKeys } = await import('@/lib/whiteroom/client');

const signer = newSigner();
const trusted = { keys: [signer.publicKey], ephemeral: false };
const NO_PIN = { configured: false, keys: [] };
const body = { format: 'whiteroom-audit-export', fleetId: 'f1', count: 2, nested: { z: 1, a: [true, null, 'é'] }, absent: undefined };
const signed = { ...body, ...signer.sign(body) };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('checkSigned', () => {
  it('passes what the engine signed, whatever order its keys come in', async () => {
    expect(await checkSigned(signed, trusted)).toBe('verified');
    expect(await checkSigned(Object.fromEntries(Object.entries(signed).reverse()), trusted)).toBe('verified');
    // As it arrives: through JSON.
    expect(await checkSigned(JSON.parse(JSON.stringify(signed)), trusted)).toBe('verified');
    expect(signedPayloadOf(signed)).not.toHaveProperty('signature');
    expect(signedPayloadOf(signed)).toHaveProperty('signedAt');
  });

  it('fails any change to what was signed, and a signature that is missing or not one', async () => {
    expect(await checkSigned({ ...signed, count: 3 }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, extra: 1 }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, nested: { z: 1, a: [true, null, 'e'] } }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, signature: '' }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, signature: 'not base64 !!' }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, signature: undefined }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, signedAt: undefined }, trusted)).toBe('bad');
    expect(await checkSigned({ ...signed, algorithm: 'hmac' }, trusted)).toBe('bad');
    // Missing even when there is no key to check against.
    expect(await checkSigned({ ...signed, signature: undefined }, null)).toBe('bad');
  });

  it('never trusts the key the file names: it must be one WhiteRoom signs with', async () => {
    const forger = newSigner();
    expect(await checkSigned({ ...body, ...forger.sign(body) }, trusted)).toBe('bad');
    // The right key named beside someone else's signature.
    expect(await checkSigned({ ...body, ...forger.sign(body), publicKey: signer.publicKey }, trusted)).toBe('bad');
    expect(await checkSigned(signed, { keys: [forger.publicKey, signer.publicKey], ephemeral: false })).toBe('verified');
    expect(await checkSigned(signed, { keys: [forger.publicKey], ephemeral: false })).toBe('bad');
  });

  it('is unchecked when the signature is real but wasn’t made just now', async () => {
    const at = Date.parse(signed.signedAt);
    expect(await checkSigned(signed, trusted, at + FRESH_MS)).toBe('verified');
    expect(await checkSigned(signed, trusted, at + FRESH_MS + 1)).toBe('unchecked');
    expect(await checkSigned(signed, trusted, at - FRESH_MS - 1)).toBe('unchecked');
    // A changed file is bad whenever it is read.
    expect(await checkSigned({ ...signed, count: 3 }, trusted, at + FRESH_MS + 1)).toBe('bad');
    expect(await checkSigned({ ...body, ...signer.sign(body, 'yesterday') }, trusted)).toBe('unchecked');
  });

  it('is unchecked, never verified, without a key, on a temporary key, or in a browser without Ed25519', async () => {
    expect(await checkSigned(signed, null)).toBe('unchecked');
    expect(await checkSigned(signed, { keys: [], ephemeral: false })).toBe('unchecked');
    expect(await checkSigned(signed, { keys: [signer.publicKey], ephemeral: true })).toBe('unchecked');
    const importKey = vi.spyOn(crypto.subtle, 'importKey').mockRejectedValue(new DOMException('Unrecognized name.', 'NotSupportedError'));
    expect(await checkSigned(signed, trusted)).toBe('unchecked');
    importKey.mockRestore();
    // A trusted "key" that isn't one can't pass anything.
    const junk = btoa('not a key at all, just forty-odd bytes of text');
    expect(await checkSignature(signedPayloadOf(signed), { ...signed, publicKey: junk }, { keys: [junk], ephemeral: false })).toBe('bad');
  });
});

describe('where the trusted keys come from', () => {
  it('reads the pinned keys, dropping anything that isn’t a key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(pinnedSigningKeys(undefined)).toEqual({ configured: false, keys: [] });
    expect(pinnedSigningKeys('  ')).toEqual({ configured: false, keys: [] });
    expect(warn).not.toHaveBeenCalled();
    expect(pinnedSigningKeys(`${signer.publicKey}, nope ,${signer.publicKey}`)).toEqual({ configured: true, keys: [signer.publicKey, signer.publicKey] });
    // A pin that is set but unreadable is still a pin: the page won't fall back to the engine's word.
    expect(pinnedSigningKeys('-----BEGIN PUBLIC KEY-----')).toEqual({ configured: true, keys: [] });
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('the route answers with the pin, or null without one', async () => {
    const { GET } = await import('@/app/api/fleet/signing-key/route');
    vi.stubEnv('WR_AUDIT_SIGNING_PUBLIC_KEYS', '');
    expect(await (await GET()).json()).toEqual({ configured: false, keys: [] });
    vi.stubEnv('WR_AUDIT_SIGNING_PUBLIC_KEYS', signer.publicKey);
    const res = await GET();
    expect(await res.json()).toEqual({ configured: true, keys: [signer.publicKey] });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  /** A dashboard whose pin route and engine answer as given. */
  function world(pin: unknown, engine: unknown, exportBody?: string) {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/fleet/signing-key') { asked.push('pin'); return pin instanceof Error ? Promise.reject(pin) : Response.json(pin); }
      const action = (JSON.parse(init!.body as string) as { action: string }).action;
      asked.push(action);
      if (action === 'audit_public_key') return engine instanceof Error ? Promise.reject(engine) : Response.json(engine);
      return new Response(exportBody ?? '{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    return asked;
  }

  it('uses the pin when there is one, and never asks the engine then', async () => {
    const asked = world({ configured: true, keys: ['pinned-key'] }, { algorithm: 'ed25519', publicKey: 'engine-key', ephemeral: false });
    expect(await trustedSigningKeys('f1')).toEqual({ keys: ['pinned-key'], ephemeral: false });
    expect(asked).toEqual(['pin']);
  });

  it('asks the engine for its published key when nothing is pinned, through the dashboard', async () => {
    const asked = world(NO_PIN, { algorithm: 'ed25519', publicKey: 'engine-key', ephemeral: true });
    expect(await trustedSigningKeys('f1')).toEqual({ keys: ['engine-key'], ephemeral: true });
    expect(asked).toEqual(['pin', 'audit_public_key']);
  });

  it('never swaps a pin it couldn’t read for the engine’s word', async () => {
    const engine = { algorithm: 'ed25519', publicKey: 'engine-key', ephemeral: false };
    for (const pin of [new TypeError('offline'), { configured: true, keys: [] }, { configured: true, keys: [1] }, { keys: null }, 'nonsense']) {
      const asked = world(pin, engine);
      expect(await trustedSigningKeys('f1')).toBeNull();
      expect(asked).toEqual(['pin']);
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    expect(await trustedSigningKeys('f1')).toBeNull();
  });

  it('has no keys when neither answers with one', async () => {
    world(NO_PIN, new TypeError('offline'));
    expect(await trustedSigningKeys('f1')).toBeNull();
    world(NO_PIN, { error: 'Unknown action.' });
    expect(await trustedSigningKeys('f1')).toBeNull();
    world(NO_PIN, { algorithm: 'rsa', publicKey: 'k' });
    expect(await trustedSigningKeys('f1')).toBeNull();
  });

  describe('the exam export', () => {
    /** An exam export really signed the engine's way: over { kind, schema, ...export, signedAt }. */
    function examExport(change: (e: Record<string, unknown>) => Record<string, unknown> = (e) => e, by = signer) {
      const exp = { ...sampleSignedExport().export, fleetId: 'f1' } as unknown as Record<string, unknown>;
      const s = by.sign({ kind: 'industry_export', schema: 1, ...exp });
      return JSON.stringify({ export: change(exp), signature: { kind: 'industry_export', schema: 1, ...s } });
    }
    const engineKey = { algorithm: 'ed25519', publicKey: signer.publicKey, ephemeral: false };

    it('is saved as verified when its signature holds against WhiteRoom’s key', async () => {
      const file = examExport();
      world(NO_PIN, engineKey, file);
      expect(await packExport('f1', 'insurance')).toMatchObject({ ok: true, file, signature: 'verified' });
      world({ configured: true, keys: [signer.publicKey] }, new TypeError('not asked'), file);
      expect(await packExport('f1', 'insurance')).toMatchObject({ ok: true, signature: 'verified' });
    });

    it('is refused, and nothing saved, when it was changed or signed by someone else', async () => {
      const refused = { ok: false, reason: 'bad_signature', text: 'The export doesn’t match WhiteRoom’s signature, so it wasn’t saved. Try again.' };
      world(NO_PIN, engineKey, examExport((e) => ({ ...e, draft: !e.draft })));
      expect(await packExport('f1', 'insurance')).toEqual(refused);
      world(NO_PIN, engineKey, examExport((e) => ({ ...e, lowerBound: `${e.lowerBound as string} ` })));
      expect(await packExport('f1', 'insurance')).toEqual(refused);
      world(NO_PIN, engineKey, examExport((e) => e, newSigner()));
      expect(await packExport('f1', 'insurance')).toEqual(refused);
      // Another kind of signed object with an export's shape, its kind named in the signature block: the kind checked is this build's.
      const other = JSON.parse(examExport()) as { export: Record<string, unknown>; signature: Record<string, unknown> };
      const resigned = signer.sign({ kind: 'something_else', schema: 1, ...other.export });
      world(NO_PIN, engineKey, JSON.stringify({ export: other.export, signature: { ...resigned, kind: 'something_else', schema: 1 } }));
      expect(await packExport('f1', 'insurance')).toMatchObject({ ok: false });
      // An export that names its own kind can't stand in for another signed object.
      world(NO_PIN, engineKey, examExport((e) => ({ ...e, kind: 'industry_export' })));
      expect(await packExport('f1', 'insurance')).toEqual(refused);
    });

    it('is refused when it is for another industry than the one asked for', async () => {
      world(NO_PIN, engineKey, examExport());
      expect(await packExport('f1', 'banking')).toMatchObject({ ok: false, reason: 'failed' });
    });

    it('is saved unchecked when there is no key to check against', async () => {
      world(NO_PIN, new TypeError('offline'), examExport());
      expect(await packExport('f1', 'insurance')).toMatchObject({ ok: true, signature: 'unchecked' });
    });
  });
});

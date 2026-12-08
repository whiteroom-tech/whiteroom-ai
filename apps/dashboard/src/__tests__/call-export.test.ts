// The signed call log as the dashboard builds it: pages followed to the end
// by their signed state, one file with every call and the signed manifest,
// retries on a busy engine, and plain refusals.
import { describe, expect, it, vi } from 'vitest';

const { buildCallExport, CallExportRefused, CALL_EXPORT_UNAVAILABLE } = await import('@/lib/call-export');
const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
type Page = import('@/lib/whiteroom/types').CallExportPage;
type Ask = Parameters<import('@/lib/call-export').FetchCallPage>[1];

import { callSeed, callStep, newSigner } from './support/export-engine';
import { viewerTimeZone } from '@/lib/runs';

const call = (n: number) => ({ callId: `c${n}`, agentId: 'lead', outcome: 'complete', attempts: [{ inputTokens: n * 1.5, provider: null }] });
// The fake engine signs with its own key; the dashboard is told that key apart from the export.
const signer = newSigner();
const keys = async () => ({ keys: [signer.publicKey], ephemeral: false });
const build: typeof buildCallExport = (fleet, sc, onProgress, opts) => buildCallExport(fleet, sc, onProgress, { keys, ...opts });
const UNTIL = '2026-12-08T09:55:00.000Z';
const NONE = { agentId: null, shift: null, fromDay: null, toDay: null, tz: null, from: null, to: null };
/** The scope the engine resolves a first ask to. */
function resolved(ask: Ask): Record<string, unknown> {
  if ('runId' in ask) { const cut = ask.runId.lastIndexOf('~'); return { ...NONE, agentId: ask.runId.slice(0, cut), shift: Number(ask.runId.slice(cut + 1)) }; }
  if ('state' in ask) return ask.state.scope as Record<string, unknown>;
  return { ...NONE, agentId: ask.agentId ?? null, fromDay: ask.fromDay, toDay: ask.toDay, tz: viewerTimeZone(), from: `${ask.fromDay}T00:00:00.000Z`, to: '2026-11-08T00:00:00.000Z' };
}

/** A fake engine: `total` calls in pages of `size`, the manifest on the last. */
function engine(total: number, size = 2) {
  const asks: Ask[] = [];
  const fetchPage = vi.fn(async (_fleet: string, ask: Ask): Promise<Page> => {
    asks.push(ask);
    const from = 'state' in ask ? (ask.state.count as number) : 0;
    const upTo = Math.min(total, from + size);
    const calls = Array.from({ length: upTo - from }, (_, i) => call(from + i + 1));
    const sc = resolved(ask);
    let digest = 'state' in ask ? (ask.state.digest as string) : callSeed('f1', sc, UNTIL);
    for (const c of calls) digest = callStep(digest, c);
    if (upTo < total) return { fleetId: 'f1', calls, count: upTo, state: { kind: 'call-export-state', fleetId: 'f1', scope: sc, until: UNTIL, count: upTo, digest, signature: 'state-sig' } };
    const m = { format: 'whiteroom-call-export', version: 1, fleetId: 'f1', scope: sc, from: sc.from, through: UNTIL, until: UNTIL, count: total, digest, auditHead: null };
    return { fleetId: 'f1', calls, count: upTo, state: null, manifest: { ...m, ...signer.sign(m) } };
  });
  return { fetchPage, asks };
}
const scope = { fromDay: '2026-11-01', toDay: '2026-11-07' };

describe('signed call log', () => {
  it('follows every page by its state into one file with all calls in order and the signed manifest', async () => {
    const { fetchPage, asks } = engine(5);
    const progress: number[] = [];
    const file = await build('f1', scope, (d) => progress.push(d), { fetchPage });
    expect(asks).toEqual([scope, { state: expect.objectContaining({ count: 2 }) }, { state: expect.objectContaining({ count: 4 }) }]);
    expect(file!.calls).toBe(5);
    const parsed = JSON.parse(await file!.blob.text());
    expect(parsed).toMatchObject({ format: 'whiteroom-call-export', version: 1, fleetId: 'f1' });
    expect(parsed.calls).toEqual([1, 2, 3, 4, 5].map(call));
    expect(parsed.manifest).toMatchObject({ format: 'whiteroom-call-export', count: 5, publicKey: signer.publicKey });
    expect(file!.signature).toBe('verified');
    expect(progress).toEqual([2, 4, 5]);
  });

  it('saves a signed, empty file when there were no calls', async () => {
    const file = await build('f1', { runId: 'lead~7' }, () => {}, { fetchPage: engine(0).fetchPage });
    expect(JSON.parse(await file!.blob.text())).toMatchObject({ calls: [], manifest: { count: 0, scope: { agentId: 'lead', shift: 7 } } });
  });

  it('waits and tries again when the engine is busy, and stops when cancelled', async () => {
    const { fetchPage } = engine(3);
    fetchPage.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 503', 503));
    const wait = vi.fn(async (_ms: number) => {});
    expect((await build('f1', scope, () => {}, { fetchPage, wait }))!.calls).toBe(3);
    expect(wait).toHaveBeenCalled();
    let pages = 0;
    const stopped = await build('f1', scope, () => { pages++; }, { fetchPage: engine(9).fetchPage, isCancelled: () => pages >= 2 });
    expect(stopped).toBeNull();
  });

  it('refuses plainly: too many calls, not the owner, or an engine without it', async () => {
    const refusal = async (e: Error) => build('f1', scope, () => {}, { fetchPage: vi.fn().mockRejectedValue(e) }).catch((x) => x);
    const tooMany = "That's too many calls for one file. Pick fewer days or one agent.";
    expect(await refusal(new WhiteRoomApiError('HTTP 400', 400, tooMany))).toMatchObject({ name: 'CallExportRefused', plain: tooMany });
    expect(await refusal(new ControlDeniedError('Only this fleet’s owner can download its signed log.'))).toMatchObject({ plain: 'Only this fleet’s owner can download its signed log.' });
    expect(await refusal(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'))).toMatchObject({ plain: CALL_EXPORT_UNAVAILABLE });
    expect(await refusal(new WhiteRoomApiError('HTTP 403', 403, 'This action is only available from the WhiteRoom dashboard.'))).toMatchObject({ plain: CALL_EXPORT_UNAVAILABLE });
    // Anything else is an ordinary failure.
    expect(await refusal(new WhiteRoomApiError('HTTP 400', 400, 'from_day must be YYYY-MM-DD.'))).not.toBeInstanceOf(CallExportRefused);
    expect(await refusal(new WhiteRoomApiError('HTTP 500', 500))).not.toBeInstanceOf(CallExportRefused);
  });

  it('says why when a later page is refused', async () => {
    const { fetchPage } = engine(5);
    const real = fetchPage.getMockImplementation()!;
    fetchPage.mockImplementation(async (f, ask) => {
      if ('state' in ask) throw new ControlDeniedError('Only this fleet’s owner can download its signed log.');
      return real(f, ask);
    });
    await expect(build('f1', scope, () => {}, { fetchPage })).rejects.toMatchObject({ name: 'CallExportRefused', plain: 'Only this fleet’s owner can download its signed log.' });
  });

  it('saves nothing when the pages don’t add up to what was signed', async () => {
    const short = engine(4);
    const real = short.fetchPage.getMockImplementation()!;
    // A page that lost a call on the way.
    short.fetchPage.mockImplementation(async (f, ask) => { const p = await real(f, ask); return 'state' in ask ? { ...p, calls: p.calls.slice(1) } : p; });
    await expect(build('f1', scope, () => {}, { fetchPage: short.fetchPage })).rejects.toThrow(/missing calls/);
    // A last page without its manifest, or signed for another count.
    const bare = engine(1);
    const realBare = bare.fetchPage.getMockImplementation()!;
    bare.fetchPage.mockImplementation(async (f, ask) => ({ ...(await realBare(f, ask)), manifest: undefined }));
    await expect(build('f1', scope, () => {}, { fetchPage: bare.fetchPage })).rejects.toThrow(/signature/);
    const off = engine(1);
    const realOff = off.fetchPage.getMockImplementation()!;
    off.fetchPage.mockImplementation(async (f, ask) => { const p = await realOff(f, ask); return { ...p, manifest: { ...p.manifest!, count: 2 } }; });
    await expect(build('f1', scope, () => {}, { fetchPage: off.fetchPage })).rejects.toThrow(/signature/);
    // A page that brings nothing but says there is more.
    const stuck = vi.fn(async (): Promise<Page> => ({ fleetId: 'f1', calls: [], count: 0, state: { kind: 'call-export-state', scope: resolved(scope), until: UNTIL } }));
    await expect(build('f1', scope, () => {}, { fetchPage: stuck })).rejects.toThrow(/moving forward/);
  });

  // S06: the file is checked against what was asked and what WhiteRoom signed.
  /** A fake engine whose pages are changed on the way. */
  function tampered(total: number, tamper: (p: Page, ask: Ask) => Page) {
    const { fetchPage } = engine(total);
    const real = fetchPage.getMockImplementation()!;
    return vi.fn(async (f: string, ask: Ask) => tamper(await real(f, ask), ask));
  }
  const refused = (fetchPage: import('@/lib/call-export').FetchCallPage, sc: Parameters<typeof build>[1] = scope, k: NonNullable<Parameters<typeof build>[3]>['keys'] = keys) =>
    expect(build('f1', sc, () => {}, { fetchPage, keys: k })).rejects.toThrow('doesn’t match its signature');

  it('refuses a call that was changed, dropped, swapped or put in another order', async () => {
    const calls = (change: (c: Page['calls']) => Page['calls']) => tampered(5, (p, ask) => ('state' in ask && p.state ? { ...p, calls: change(p.calls) } : p));
    await refused(calls((c) => [{ ...c[0], outcome: 'failed' }, c[1]]));
    await refused(calls((c) => [c[1], c[0]]));
    await refused(calls((c) => [c[0], c[0]]));
    await refused(calls((c) => [c[0], { ...c[1], attempts: [{ inputTokens: 1, provider: null }] }]));
  });

  it('refuses another fleet’s log, another scope, or a manifest that was edited or signed by someone else', async () => {
    const manifest = (change: (m: NonNullable<Page['manifest']>) => unknown) => tampered(3, (p) => (p.manifest ? { ...p, manifest: change(p.manifest) as Page['manifest'] } : p));
    await refused(tampered(3, (p) => ({ ...p, fleetId: 'f2' })));
    await refused(manifest((m) => ({ ...m, fleetId: 'f2' })));
    await refused(manifest((m) => ({ ...m, digest: 'a'.repeat(64) })));
    await refused(manifest((m) => ({ ...m, until: '2026-12-08T09:56:00.000Z' })));
    await refused(manifest((m) => ({ ...m, through: '2026-12-09T00:00:00.000Z' })));
    await refused(manifest((m) => ({ ...m, signature: 'AAAA' })));
    const forger = newSigner();
    await refused(manifest((m) => { const { signedAt: _a, signature: _s, algorithm: _g, publicKey: _k, ephemeralKey: _e, ...body } = m; return { ...body, ...forger.sign(body) }; }));
    // A correctly signed log for other days, another agent or another run than the one asked for.
    const other = engine(3).fetchPage;
    const asOther = (as: Ask) => vi.fn(async (f: string, ask: Ask) => other(f, 'state' in ask ? ask : as));
    await refused(asOther({ fromDay: '2026-11-02', toDay: '2026-11-07' }));
    await refused(asOther({ ...scope, agentId: 'other' }));
    await refused(asOther({ runId: 'lead~8' }), { runId: 'lead~7' });
    // The same days in another time zone are other hours.
    await refused(tampered(1, (p) => { const { signedAt: _a, signature: _s, algorithm: _g, publicKey: _k, ephemeralKey: _e, ...m } = p.manifest!; const moved = { ...m, scope: { ...(m.scope as object), tz: 'Pacific/Kiritimati' } }; return { ...p, manifest: { ...moved, ...signer.sign(moved) } as Page['manifest'] }; }));
  });

  it('says so when it has no key to check against; the digest is checked either way', async () => {
    expect((await build('f1', scope, () => {}, { fetchPage: engine(3).fetchPage, keys: async () => null }))!.signature).toBe('unchecked');
    expect((await build('f1', { ...scope, agentId: 'lead' }, () => {}, { fetchPage: engine(3).fetchPage }))!.signature).toBe('verified');
    await refused(tampered(3, (p, ask) => ('state' in ask ? p : { ...p, calls: [{ ...p.calls[0], outcome: 'x' }, p.calls[1]] })), scope, async () => null);
  });
});

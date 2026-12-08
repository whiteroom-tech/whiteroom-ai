// The full signed audit export as the dashboard builds it: pages followed to
// the end, one file with every event and the signed manifest, retries on a
// busy engine, and the older export from an engine without the full one.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ signed: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  exportAuditSigned: client.signed,
}));

const { AuditExportProblem, DASHBOARD_ONLY_REASON, buildAuditExport } = await import('@/lib/audit-export');
import { chain, newSigner } from './support/export-engine';
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
type Page = import('@/lib/whiteroom/types').AuditExportPage;

const HEAD = 1_234;
/** Total time a fake wait was asked to wait. */
const waited = (wait: { mock: { calls: unknown[][] } }) => wait.mock.calls.reduce((t, [ms]) => t + (ms as number), 0);
// The fake engine signs with its own key; the dashboard is told that key apart from the export.
const signer = newSigner();
const keys = async () => ({ keys: [signer.publicKey], ephemeral: false });
const build: typeof buildAuditExport = (fleet, onProgress, opts) => buildAuditExport(fleet, onProgress, { keys, ...opts });
/** Really hashed chains: the whole history, and one whose older events were pruned. A few events use the older hash. */
const CHAINS: Record<number, ReturnType<typeof chain>> = { 1: chain('f1', 1, 1_234, new Set([3, 4, 600])), 100: chain('f1', 100, 1_234) };
const event = (seq: number, first = 1) => CHAINS[first][seq - first];
const signedManifest = (m: Record<string, unknown>) => ({ ...m, ...signer.sign(m) }) as unknown as NonNullable<Page['manifest']>;
const manifestFor = (first: number, to: number) => signedManifest({
  format: 'whiteroom-audit-export', version: 1, fleetId: 'f1', firstSeq: first, firstPrevHash: event(first, first).prevHash,
  headSeq: to, headHash: event(to, first).hash, count: to - first + 1, generatedAt: '2026-12-08T10:00:00.000Z', verifiedThroughSeq: to, verifiedAt: null,
});
/** The older signed export, really signed. */
const olderExport = () => { const p = { fleetId: 'f1', exportedAt: '2026-12-08T10:00:00.000Z', entries: [], chain: { valid: true } }; return { ...p, ...signer.sign(p) }; };

/** A fake engine: pages of `size` from seq 1 to HEAD, the manifest on the last. */
function engine(size = 500, first = 1) {
  const calls: Array<{ fromSeq: number; toSeq: number } | undefined> = [];
  const fetchPage = vi.fn(async (_fleet: string, cursor?: { fromSeq: number; toSeq: number }): Promise<Page> => {
    calls.push(cursor);
    const from = cursor?.fromSeq ?? first;
    const to = cursor?.toSeq ?? HEAD;
    const upTo = Math.min(to, from + size - 1);
    const events = Array.from({ length: upTo - from + 1 }, (_, i) => event(from + i, first));
    return {
      fleetId: 'f1', firstSeq: first, toSeq: to, fromSeq: from, events, nextFromSeq: upTo < to ? upTo + 1 : null,
      ...(upTo >= to && { manifest: manifestFor(first, to) }),
    };
  });
  return { fetchPage, calls };
}

describe('full audit export', () => {
  // Each test owns the older-export mock: counts never carry over.
  beforeEach(() => { client.signed.mockReset(); });

  it('follows every page into one file with all events in order and the signed manifest', async () => {
    const { fetchPage, calls } = engine();
    const progress: Array<[number, number]> = [];
    const file = await build('f1', (d, t) => progress.push([d, t]), { fetchPage });
    expect(calls).toEqual([undefined, { fromSeq: 501, toSeq: HEAD }, { fromSeq: 1001, toSeq: HEAD }]);
    expect(file!.events).toBe(HEAD);
    const parsed = JSON.parse(await file!.blob.text());
    expect(parsed).toMatchObject({ format: 'whiteroom-audit-export', version: 1, fleetId: 'f1' });
    expect(parsed.events.map((e: { seq: number }) => e.seq)).toEqual(Array.from({ length: HEAD }, (_, i) => i + 1));
    expect(parsed.events[1]).toEqual(event(2));
    expect(parsed.manifest).toMatchObject({ headSeq: HEAD, headHash: event(HEAD).hash, count: HEAD, publicKey: signer.publicKey });
    expect(file!.signature).toBe('verified');
    expect(progress).toEqual([[500, HEAD], [1000, HEAD], [HEAD, HEAD]]);
    expect(client.signed).not.toHaveBeenCalled();
  });

  it('waits and tries again when the engine is busy', async () => {
    const { fetchPage } = engine(1_000);
    fetchPage.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 429', 429));
    const wait = vi.fn(async (_ms: number) => {});
    const file = await build('f1', () => {}, { fetchPage, wait });
    expect(waited(wait)).toBe(5_000);
    expect(file!.events).toBe(HEAD);
  });

  it('gives up after a few busy answers, and at once on other errors', async () => {
    const busy = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 502', 502); });
    await expect(build('f1', () => {}, { fetchPage: busy, wait: async () => {} })).rejects.toThrow('HTTP 502');
    expect(busy).toHaveBeenCalledTimes(4);
    const denied = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 401', 401); });
    await expect(build('f1', () => {}, { fetchPage: denied, wait: async () => {} })).rejects.toThrow('HTTP 401');
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('uses the older signed export on an engine without the full one', async () => {
    client.signed.mockResolvedValueOnce(olderExport());
    const old = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'); });
    const file = await build('f1', () => {}, { fetchPage: old });
    expect(file!.events).toBeNull();
    expect(JSON.parse(await file!.blob.text())).toMatchObject({ fleetId: 'f1', publicKey: signer.publicKey });
    expect(file!.signature).toBe('verified');
  });

  it('fails rather than save a file without its signature', async () => {
    const { fetchPage } = engine(5_000);
    const unsigned = vi.fn(async (f: string, c?: { fromSeq: number; toSeq: number }) => ({ ...(await fetchPage(f, c)), manifest: undefined }));
    await expect(build('f1', () => {}, { fetchPage: unsigned })).rejects.toThrow('signature');
  });

  it('stops between pages once cancelled', async () => {
    const { fetchPage } = engine();
    let pages = 0;
    fetchPage.mockImplementation(async (f, c) => { pages++; return (await engine().fetchPage(f, c)); });
    const file = await build('f1', () => {}, { fetchPage, isCancelled: () => pages >= 1 });
    expect(file).toBeNull();
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('uses the older signed export for a fleet whose history isn’t stored yet (409)', async () => {
    client.signed.mockResolvedValueOnce(olderExport());
    const notTracked = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 409', 409, 'History tracking hasn’t started for this fleet yet.'); });
    const file = await build('f1', () => {}, { fetchPage: notTracked });
    expect(file!.events).toBeNull();
    expect(notTracked).toHaveBeenCalledTimes(1);
    expect(client.signed).toHaveBeenCalledTimes(1);
    expect(client.signed).toHaveBeenCalledWith('f1');
  });

  it('uses the older signed export when the engine wants the dashboard’s secret for the full one (403)', async () => {
    client.signed.mockResolvedValueOnce(olderExport());
    const secretOnly = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 403', 403, DASHBOARD_ONLY_REASON); });
    const file = await build('f1', () => {}, { fetchPage: secretOnly });
    expect(file!.events).toBeNull();
    expect(secretOnly).toHaveBeenCalledTimes(1);
    expect(client.signed).toHaveBeenCalledWith('f1');
  });

  it('any other refusal (403) is an error, never a quiet swap to the older export', async () => {
    const denied = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 403', 403, 'Invalid fleet credential.'); });
    await expect(build('f1', () => {}, { fetchPage: denied })).rejects.toThrow('HTTP 403');
    const bare = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 403', 403); });
    await expect(build('f1', () => {}, { fetchPage: bare })).rejects.toThrow('HTTP 403');
    expect(client.signed).not.toHaveBeenCalled();
  });

  it('marks a history that doesn’t add up as a problem with the audit trail, in plain words', async () => {
    const fetchPage = tampered((p) => (p.fromSeq === 501 ? { ...p, events: p.events.filter((e) => e.seq !== 700) } : p));
    const err = await build('f1', () => {}, { fetchPage }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuditExportProblem);
    expect((err as InstanceType<typeof AuditExportProblem>).plain).toBe('some events are missing');
    // A busy engine is not one.
    const busy = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 502', 502); });
    expect(await build('f1', () => {}, { fetchPage: busy, wait: async () => {} }).catch((e: unknown) => e)).not.toBeInstanceOf(AuditExportProblem);
  });

  it('passes on any other refusal instead of falling back', async () => {
    const refused = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 400', 400, 'to_seq is outside this fleet’s stored history.'); });
    await expect(build('f1', () => {}, { fetchPage: refused })).rejects.toThrow('HTTP 400');
    expect(refused).toHaveBeenCalledTimes(1);
    expect(client.signed).not.toHaveBeenCalled();
  });

  it('retries a busy later page and carries on from the same place', async () => {
    const { fetchPage } = engine();
    const real = fetchPage.getMockImplementation()!;
    let failed = false;
    fetchPage.mockImplementation(async (f, c) => {
      if (c?.fromSeq === 501 && !failed) { failed = true; throw new WhiteRoomApiError('HTTP 503', 503); }
      return real(f, c);
    });
    const wait = vi.fn(async (_ms: number) => {});
    const file = await build('f1', () => {}, { fetchPage, wait });
    expect(waited(wait)).toBe(5_000);
    expect(fetchPage.mock.calls.map(([, c]) => c?.fromSeq)).toEqual([undefined, 501, 501, 1001]);
    expect(file!.events).toBe(HEAD);
    expect(JSON.parse(await file!.blob.text()).events).toHaveLength(HEAD);
  });

  it('gives up when a later page stays busy', async () => {
    const { fetchPage } = engine();
    const real = fetchPage.getMockImplementation()!;
    fetchPage.mockImplementation(async (f, c) => {
      if (c) throw new WhiteRoomApiError('HTTP 429', 429);
      return real(f, c);
    });
    await expect(build('f1', () => {}, { fetchPage, wait: async () => {} })).rejects.toThrow('HTTP 429');
    expect(fetchPage).toHaveBeenCalledTimes(1 + 4);
  });

  it('stops with an error when the pages stop moving forward', async () => {
    const stuck = vi.fn(async (): Promise<Page> => ({ fleetId: 'f1', firstSeq: 1, toSeq: HEAD, fromSeq: 1, events: [event(1)], nextFromSeq: 1 }));
    await expect(build('f1', () => {}, { fetchPage: stuck })).rejects.toThrow('stopped moving forward');
    expect(stuck).toHaveBeenCalledTimes(1);
    const beyond = vi.fn(async (): Promise<Page> => ({ fleetId: 'f1', firstSeq: 1, toSeq: 10, fromSeq: 1, events: [event(1)], nextFromSeq: 11 }));
    await expect(build('f1', () => {}, { fetchPage: beyond })).rejects.toThrow('stopped moving forward');
  });

  /** A fake engine whose pages are changed by `tamper` before they're returned. */
  function tampered(tamper: (p: Page) => Page, size = 500) {
    const { fetchPage } = engine(size);
    const real = fetchPage.getMockImplementation()!;
    return vi.fn(async (f: string, c?: { fromSeq: number; toSeq: number }) => tamper(await real(f, c)));
  }

  it('refuses a short page that skips ahead', async () => {
    // The engine says the next page starts at 501, but sent only 499 events.
    const fetchPage = tampered((p) => (p.fromSeq === 1 ? { ...p, events: p.events.slice(0, -1) } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('stopped moving forward');
  });

  it('refuses an empty page that says there is more', async () => {
    const fetchPage = tampered((p) => (p.fromSeq === 501 ? { ...p, events: [] } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('stopped moving forward');
  });

  it('refuses a missing event in the middle of a page', async () => {
    const fetchPage = tampered((p) => (p.fromSeq === 501 ? { ...p, events: p.events.filter((e) => e.seq !== 700) } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('missing events');
  });

  it('refuses a file whose first event isn’t where it should start', async () => {
    const fetchPage = tampered((p) => (p.fromSeq === 1 ? { ...p, events: p.events.slice(1) } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('missing events');
  });

  it('refuses a signature for a different head', async () => {
    const fetchPage = tampered((p) => (p.manifest ? { ...p, manifest: { ...p.manifest, headSeq: HEAD + 1 } } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('doesn’t match its signature');
  });

  it('refuses an "empty" signature for a history whose head is past its start', async () => {
    const fetchPage = vi.fn(async () => ({
      fleetId: 'f1', fromSeq: 1, firstSeq: 1, toSeq: 500, events: [], nextFromSeq: null,
      manifest: signedManifest({ format: 'whiteroom-audit-export', version: 1, fleetId: 'f1', firstSeq: 1, firstPrevHash: null, headSeq: 500, headHash: event(500).hash, count: 0 }),
    }));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('doesn’t match its signature');
  });

  it('refuses a last event whose content isn’t the one signed for', async () => {
    const fetchPage = tampered((p) => (p.manifest ? { ...p, events: p.events.map((e) => (e.seq === HEAD ? { ...e, hash: 'swapped' } : e)) } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('doesn’t match its hash');
  });

  it('refuses a signature for a different count', async () => {
    const fetchPage = tampered((p) => (p.manifest ? { ...p, manifest: { ...p.manifest, count: HEAD - 1 } } : p));
    await expect(build('f1', () => {}, { fetchPage })).rejects.toThrow('doesn’t match its signature');
  });

  it('matches a history that starts after seq 1', async () => {
    const { fetchPage, calls } = engine(500, 100);
    const file = await build('f1', () => {}, { fetchPage });
    expect(calls).toEqual([undefined, { fromSeq: 600, toSeq: HEAD }, { fromSeq: 1100, toSeq: HEAD }]);
    expect(file!.events).toBe(HEAD - 99);
    expect(JSON.parse(await file!.blob.text()).events[0].seq).toBe(100);
  });

  it('stops waiting to retry as soon as it is cancelled', async () => {
    let cancel = false;
    const busy = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 429', 429); });
    const wait = vi.fn(async (_ms: number) => { if (wait.mock.calls.length === 3) cancel = true; });
    const file = await build('f1', () => {}, { fetchPage: busy, wait, isCancelled: () => cancel });
    expect(file).toBeNull();
    expect(busy).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledTimes(3); // well short of the 5 s wait
  });

  it('stops when a later page is for a different head than the first pinned', async () => {
    const { fetchPage } = engine();
    const real = fetchPage.getMockImplementation()!;
    fetchPage.mockImplementation(async (f, c) => {
      const p = await real(f, c);
      return c?.fromSeq === 501 ? { ...p, toSeq: HEAD + 50 } : p;
    });
    const err = await build('f1', () => {}, { fetchPage }).catch((e: unknown) => e);
    expect((err as Error).message).toBe('The export changed part-way through.');
    // A race worth retrying, not a broken trail.
    expect(err).not.toBeInstanceOf(AuditExportProblem);
    // Asked for the pinned head every time, and stopped at the page that changed it.
    expect(fetchPage.mock.calls.map(([, c]) => c)).toEqual([undefined, { fromSeq: 501, toSeq: HEAD }]);
  });

  it('a stuck cursor is worth retrying, not a broken trail', async () => {
    const stuck = vi.fn(async () => ({ fleetId: 'f1', fromSeq: 1, firstSeq: 1, toSeq: 3, events: [event(1)], nextFromSeq: 1, manifest: null }));
    const err = await build('f1', () => {}, { fetchPage: stuck as never }).catch((e: unknown) => e);
    expect((err as Error).message).toBe('The export stopped moving forward.');
    expect(err).not.toBeInstanceOf(AuditExportProblem);
  });

  it('saves an empty signed file for a history with no events', async () => {
    const empty = vi.fn(async () => ({
      fleetId: 'f1', fromSeq: 1, firstSeq: 1, toSeq: 0, events: [], nextFromSeq: null,
      manifest: signedManifest({ format: 'whiteroom-audit-export', version: 1, fleetId: 'f1', firstSeq: 1, firstPrevHash: null, headSeq: 0, headHash: null, count: 0 }),
    }));
    const file = await build('f1', () => {}, { fetchPage: empty as never });
    expect(file!.events).toBe(0);
    expect(JSON.parse(await file!.blob.text())).toMatchObject({ events: [], manifest: { count: 0 } });
  });

  // S06: nothing in the pages is taken on trust.
  const problem = async (fetchPage: import('@/lib/audit-export').FetchExportPage, k: NonNullable<Parameters<typeof build>[2]>['keys'] = keys) => {
    const err = await build('f1', () => {}, { fetchPage, keys: k }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuditExportProblem);
    return (err as InstanceType<typeof AuditExportProblem>).plain;
  };

  it('refuses an event whose content was changed, even by one character', async () => {
    const edit = (seq: number, change: (e: Page['events'][number]) => Page['events'][number]) => tampered((p) => ({ ...p, events: p.events.map((e) => (e.seq === seq ? change(e) : e)) }));
    const changed = 'an event was changed after it was recorded';
    expect(await problem(edit(700, (e) => ({ ...e, payload: { ...(e.payload as object), note: 'cafe ✓' } })))).toBe(changed);
    expect(await problem(edit(2, (e) => ({ ...e, type: 'task_failed' })))).toBe(changed);
    expect(await problem(edit(5, (e) => ({ ...e, actor: 'someone-else' })))).toBe(changed);
    expect(await problem(edit(9, (e) => ({ ...e, createdAt: '2026-12-01T00:00:00.001Z' })))).toBe(changed);
    // An older-hash event too.
    expect(await problem(edit(600, (e) => ({ ...e, payload: { n: 601 } })))).toBe(changed);
    // A hash version this build can't work out is not a pass.
    expect(await problem(edit(8, (e) => ({ ...e, hashVersion: 3 })))).toBe(changed);
  });

  it('refuses an event carrying another event’s hash, or one that doesn’t follow the one before', async () => {
    const copied = tampered((p) => ({ ...p, events: p.events.map((e) => (e.seq === 50 ? { ...e, hash: event(49).hash } : e)) }));
    expect(await problem(copied)).toBe('an event was changed after it was recorded');
    const relinked = tampered((p) => ({ ...p, events: p.events.map((e) => (e.seq === 50 ? { ...e, prevHash: event(48).hash } : e)) }));
    expect(await problem(relinked)).toBe('an event doesn’t follow the one before it');
  });

  it('saves only the fields an event is known by', async () => {
    const extra = tampered((p) => ({ ...p, events: p.events.map((e) => (e.seq === 2 ? { ...e, note: 'not hashed' } : e)) }), 5_000);
    const file = await build('f1', () => {}, { fetchPage: extra });
    const saved = JSON.parse(await file!.blob.text()).events;
    expect(saved[1]).toEqual(event(2));
    expect(saved[1]).not.toHaveProperty('note');
  });

  it('refuses another fleet’s pages or manifest', async () => {
    expect(await problem(tampered((p) => (p.fromSeq === 501 ? { ...p, fleetId: 'f2' } : p)))).toBe('it isn’t this fleet’s history');
    // A whole, correctly signed export of another fleet's chain.
    const other = chain('f2', 1, 3);
    const m = { format: 'whiteroom-audit-export', version: 1, fleetId: 'f2', firstSeq: 1, firstPrevHash: other[0].prevHash, headSeq: 3, headHash: other[2].hash, count: 3 };
    const swapped = vi.fn(async (): Promise<Page> => ({ fleetId: 'f1', firstSeq: 1, toSeq: 3, fromSeq: 1, events: other, nextFromSeq: null, manifest: signedManifest(m) }));
    expect(await problem(swapped)).toBe('an event was changed after it was recorded');
    const relabelled = vi.fn(async (): Promise<Page> => ({ fleetId: 'f1', firstSeq: 1, toSeq: HEAD, fromSeq: 1, events: CHAINS[1], nextFromSeq: null, manifest: signedManifest({ ...m, fleetId: 'f2', headSeq: HEAD, headHash: event(HEAD).hash, count: HEAD }) }));
    expect(await problem(relabelled)).toBe('it isn’t this fleet’s history');
  });

  it('refuses a manifest that was edited, unsigned, or signed with a key that isn’t WhiteRoom’s', async () => {
    const bad = 'it doesn’t match WhiteRoom’s signature';
    const withManifest = (change: (m: NonNullable<Page['manifest']>) => unknown) => tampered((p) => (p.manifest ? { ...p, manifest: change(p.manifest) as Page['manifest'] } : p));
    expect(await problem(withManifest((m) => ({ ...m, generatedAt: '2026-12-09T10:00:00.000Z' })))).toBe(bad);
    expect(await problem(withManifest((m) => ({ ...m, verifiedThroughSeq: 1 })))).toBe(bad);
    expect(await problem(withManifest((m) => ({ ...m, signedAt: '2026-12-08T10:00:00.001Z' })))).toBe(bad);
    expect(await problem(withManifest((m) => ({ ...m, signature: 'AAAA' })))).toBe(bad);
    expect(await problem(withManifest((m) => { const { signature: _s, ...rest } = m; return rest; }))).toBe(bad);
    expect(await problem(withManifest((m) => ({ ...m, firstPrevHash: event(2).hash })))).toBe(bad);
    // Re-signed whole with another key: the file's own key is never the one trusted.
    const forger = newSigner();
    expect(await problem(withManifest((m) => { const { signedAt: _a, signature: _s, algorithm: _g, publicKey: _k, ephemeralKey: _e, ...body } = m; return { ...body, ...forger.sign(body) }; }))).toBe(bad);
    // The older export is held to the same.
    client.signed.mockResolvedValueOnce({ ...olderExport(), entries: [{ type: 'added' }] });
    const old = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'); });
    expect(await problem(old)).toBe(bad);
    client.signed.mockResolvedValueOnce({ ...olderExport(), fleetId: 'f2' });
    expect(await problem(old)).toBe('it isn’t this fleet’s history');
    // Something else WhiteRoom signed for this fleet is not the older export.
    client.signed.mockResolvedValueOnce(manifestFor(1, HEAD));
    expect(await problem(old)).toBe(bad);
    const state = { kind: 'call-export-state', fleetId: 'f1', count: 2 };
    client.signed.mockResolvedValueOnce({ ...state, ...signer.sign(state) });
    expect(await problem(old)).toBe(bad);
  });

  it('accepts a key the deployment trusts beside an older one, and says so when it has no key to check against', async () => {
    const rotated = async () => ({ keys: [newSigner().publicKey, signer.publicKey], ephemeral: false });
    expect((await build('f1', () => {}, { fetchPage: engine(5_000).fetchPage, keys: rotated }))!.signature).toBe('verified');
    // No key to be had, or an engine on a temporary key: the file is saved, never called checked.
    expect((await build('f1', () => {}, { fetchPage: engine(5_000).fetchPage, keys: async () => null }))!.signature).toBe('unchecked');
    expect((await build('f1', () => {}, { fetchPage: engine(5_000).fetchPage, keys: async () => ({ keys: [signer.publicKey], ephemeral: true }) }))!.signature).toBe('unchecked');
    // A genuine file signed at another time (an older one handed back) isn't called checked.
    const stale = tampered((p) => { if (!p.manifest) return p; const { signedAt: _a, signature: _s, algorithm: _g, publicKey: _k, ephemeralKey: _e, ...m } = p.manifest; return { ...p, manifest: { ...m, ...signer.sign(m, new Date(Date.now() - 3_600_000).toISOString()) } as Page['manifest'] }; }, 5_000);
    expect((await build('f1', () => {}, { fetchPage: stale }))!.signature).toBe('unchecked');
    // The hashes are still checked when the signature can't be.
    const edited = tampered((p) => ({ ...p, events: p.events.map((e) => (e.seq === 7 ? { ...e, type: 'x' } : e)) }));
    expect(await problem(edited, async () => null)).toBe('an event was changed after it was recorded');
  });
});

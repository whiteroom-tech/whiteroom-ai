'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlDeniedError, isUnknownAction, packsGet, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { packsLoadOf, type PacksLoad } from '@/lib/packs';

/** One packs_get read's outcome: the reply (null: an older engine), the dashboard refusing a non-owner, or a failure. */
export async function readPacks(fleetId: string, get: typeof packsGet = packsGet): Promise<PacksLoad> {
  try {
    return packsLoadOf(await get(fleetId));
  } catch (e) {
    if (e instanceof ControlDeniedError) return packsLoadOf('denied');
    if (isUnknownAction(e)) return packsLoadOf(null);
    // A signed-out session is the page's to handle; here it hides, as for anyone who isn't the owner.
    if (e instanceof WhiteRoomApiError && e.status === 401) return { kind: 'hidden', unsure: true, signedOut: true };
    return packsLoadOf('failed');
  }
}

/** How long one fleet's packs read is shared before it is read again. */
const SHARED_MS = 60_000;
/** `value` is set once the read settles, so a later mount shows it from its first render. */
const shared = new Map<string, { at: number; load: Promise<PacksLoad>; value?: PacksLoad }>();

/**
 * One packs_get per fleet, shared by the sidebar (useNavCaps) and the
 * Compliance checks page across mounts: the read in flight, then its result for about a
 * minute. A refusal (not the owner) is kept the same minute, so a reviewer's
 * sidebar doesn't ask on every page. A failure or a signed-out read is never
 * kept, so the next mount (or Try again) asks again.
 */
export function sharedPacks(fleetId: string, get: typeof packsGet = packsGet, now = Date.now()): Promise<PacksLoad> {
  const hit = shared.get(fleetId);
  if (hit && now - hit.at < SHARED_MS) return hit.load;
  const entry: { at: number; load: Promise<PacksLoad>; value?: PacksLoad } = { at: now, load: readPacks(fleetId, get) };
  shared.set(fleetId, entry);
  // Kept: a good reply, packs off / an older engine, or a not-the-owner refusal. Never a failure or a signed-out read.
  void entry.load.then((l) => {
    if (shared.get(fleetId) !== entry) return;
    if (l.kind === 'error' || (l.kind === 'hidden' && l.signedOut)) shared.delete(fleetId);
    else entry.value = l;
  });
  return entry.load;
}

/** A fleet's shared result, if one has settled and is still fresh. */
export function peekPacks(fleetId: string, now = Date.now()): PacksLoad | undefined {
  const hit = shared.get(fleetId);
  return hit && now - hit.at < SHARED_MS ? hit.value : undefined;
}

/** A change this page made (pack_set) becomes the shared result for its own fleet. */
export function putPacks(fleetId: string, load: PacksLoad): void {
  shared.set(fleetId, { at: Date.now(), load: Promise.resolve(load), value: load });
}

/** Forgets a fleet's shared read (Try again), or every fleet's (tests). */
export function forgetPacks(fleetId?: string): void {
  if (fleetId === undefined) shared.clear(); else shared.delete(fleetId);
}

/**
 * The fleet's packs, for the sidebar (useNavCaps) and the Compliance checks page.
 * The state carries the fleet it is for: a new fleet reads `loading` from its
 * first render (so nothing of the last fleet's is shown or acted on), and a
 * read or a `set` for a fleet that is no longer current is dropped.
 */
export function usePacks(fleetId: string | null, get: typeof packsGet = packsGet): {
  load: PacksLoad; retry: () => void; set: (fleetId: string, l: PacksLoad) => void;
} {
  const [state, setState] = useState<{ fleetId: string; load: PacksLoad } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  const show = useCallback((forFleet: string, load: PacksLoad) => {
    if (current.current === forFleet) setState({ fleetId: forFleet, load });
  }, []);
  const set = useCallback((forFleet: string, load: PacksLoad) => {
    putPacks(forFleet, load);
    show(forFleet, load);
  }, [show]);
  const read = useCallback((fresh: boolean) => {
    if (!fleetId) return;
    const asked = fleetId;
    if (fresh) forgetPacks(asked);
    // A settled shared result shows at once: no loading flash on a later mount.
    const known = fresh ? undefined : peekPacks(asked);
    setState({ fleetId: asked, load: known ?? { kind: 'loading' } });
    if (known) return;
    void sharedPacks(asked, get).then((l) => show(asked, l));
  }, [fleetId, get, show]);
  useEffect(() => { read(false); }, [read]);
  const load: PacksLoad = state && state.fleetId === fleetId ? state.load : (fleetId && peekPacks(fleetId)) || { kind: 'loading' };
  return { load, retry: useCallback(() => read(true), [read]), set };
}

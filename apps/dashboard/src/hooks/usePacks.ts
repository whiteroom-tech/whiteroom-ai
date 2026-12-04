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
    if (e instanceof WhiteRoomApiError && e.status === 401) return packsLoadOf('denied');
    return packsLoadOf('failed');
  }
}

/**
 * The fleet's packs, for Audit's view switch and the Industry checks view.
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
  const set = useCallback((forFleet: string, load: PacksLoad) => {
    if (current.current === forFleet) setState({ fleetId: forFleet, load });
  }, []);
  const read = useCallback(() => {
    if (!fleetId) return;
    const asked = fleetId;
    setState({ fleetId: asked, load: { kind: 'loading' } });
    void readPacks(asked, get).then((l) => set(asked, l));
  }, [fleetId, get, set]);
  useEffect(() => { read(); }, [read]);
  const load: PacksLoad = state && state.fleetId === fleetId ? state.load : { kind: 'loading' };
  return { load, retry: read, set };
}

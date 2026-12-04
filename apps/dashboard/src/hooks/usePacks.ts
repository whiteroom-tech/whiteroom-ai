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
 * A read that lands after the fleet changed is dropped, and a new fleet
 * starts from `loading`, so the last fleet's packs never show.
 */
export function usePacks(fleetId: string | null, get: typeof packsGet = packsGet): { load: PacksLoad; retry: () => void; set: (l: PacksLoad) => void } {
  const [load, setLoad] = useState<PacksLoad>({ kind: 'loading' });
  const current = useRef(fleetId);
  current.current = fleetId;
  const read = useCallback(() => {
    if (!fleetId) return;
    const asked = fleetId;
    setLoad({ kind: 'loading' });
    void readPacks(asked, get).then((l) => { if (current.current === asked) setLoad(l); });
  }, [fleetId, get]);
  useEffect(() => { read(); }, [read]);
  return { load, retry: read, set: setLoad };
}

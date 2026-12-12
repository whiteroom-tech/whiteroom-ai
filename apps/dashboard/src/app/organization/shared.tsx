'use client';

// What the org console's Overview, Controls and Risk tabs share: the snapshot
// the page read, which fleets they list, the clock, opening something in its
// fleet, the fleet chips and the availability banners.
import { useEffect, useMemo, useState } from 'react';
import { Banner } from '@whiteroom/ui';
import { buildAgents } from '@/lib/org-overview';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgFleetRow } from '@/lib/organizations';
import type { OrgRegisterRow, OrgSetupRow, SnapshotFleet } from '@/lib/org-snapshot';

/** Read by page.tsx for an owner or admin on Overview, Controls or Risk and compliance. */
export interface OrgTabData {
  fleets: SnapshotFleet[];
  unavailable: string[];
  asOf: string | null;
  register: OrgRegisterRow[];
  /** Where agents run, as their owners told us. Unset in older previews and tests: nothing told. */
  setup?: OrgSetupRow[];
  /** `?fleet=`, already checked against the org's fleets. */
  fleet: string | null;
}

export const WINDOW_LABEL: Record<OrgWindow, string> = { 1: 'last 24 hours', 7: 'last 7 days', 30: 'last 30 days' };

/**
 * The fleets the tabs list: the org's fleets the engine answered for, plus
 * those it couldn't (said so), never ones it doesn't know. With the agents
 * and the labels to show them by.
 */
export function useOrgScope(data: OrgTabData, orgFleets: readonly OrgFleetRow[]) {
  return useMemo(() => {
    const down = new Set(data.unavailable);
    const known = new Set(data.fleets.filter((f) => f.exists).map((f) => f.fleetId));
    const fleetIds = orgFleets.map((f) => f.fleetId).filter((id) => known.has(id) || down.has(id));
    const meta = new Map(orgFleets.map((f) => [f.fleetId, f]));
    const byId = new Map(data.fleets.map((f) => [f.fleetId, f]));
    // A fleet goes by its id, as in People and fleets: labels repeat (every
    // member's sign-in fleet is "Provisioned at sign-in"), ids don't.
    const nameOf = (id: string) => id;
    const label = (id: string) => [meta.get(id)?.label, meta.get(id)?.ownerEmail].filter(Boolean).join(' · ');
    const capped = data.fleets.filter((f) => f.exists && f.truncated).map((f) => f.fleetId);
    const all = buildAgents(data.fleets, data.register, data.unavailable, data.setup);
    return { down, fleetIds, meta, byId, nameOf, label, capped, all };
  }, [data, orgFleets]);
}

/** Server and first client render use the snapshot's time, so they match; after mount, the browser's clock and time zone. */
export function useOrgClock(asOf: string | null) {
  const [now, setNow] = useState(() => (asOf ? Date.parse(asOf) : 0));
  const [local, setLocal] = useState(false);
  useEffect(() => { setNow(Date.now()); setLocal(true); }, []);
  return { now, local };
}

/**
 * The fleet this browser has open in the app, which the app's fleet pages
 * show: undefined until known (or when the check fails), null when none is.
 * Read only (/api/fleet/session/peek): no cookie written or dropped, no sign-out, no reload.
 * The console host can't see it and has no /api/fleet, so there it asks
 * nothing (null). Called once by the view, above the keyed tabs.
 */
export function useOpenFleet(consoleMode: boolean): string | null | undefined {
  const [open, setOpen] = useState<string | null | undefined>(consoleMode ? null : undefined);
  useEffect(() => {
    if (consoleMode) return;
    let live = true;
    fetch('/api/fleet/session/peek', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (r) => {
        if (r.status === 401) return null;
        if (!r.ok) return undefined;
        const body = (await r.json()) as { fleetId?: unknown };
        return typeof body.fleetId === 'string' ? body.fleetId : null;
      })
      .catch(() => undefined)
      .then((f) => { if (live) setOpen(f); });
    return () => { live = false; };
  }, [consoleMode]);
  return open;
}

export type Opening = { href: string } | { note: string } | null;

/**
 * Where to open something of a fleet's in the app: a link only to the
 * viewer's own fleet, and only when it's the one open in this browser (the
 * app's pages show the open fleet). The console host can't see which fleet
 * the app has open (storage is per site), so there it says where to open it.
 * Otherwise, who owns it: only a fleet's owner changes it (spec D7).
 */
export function openInFleet(
  ctx: { meta: Map<string, OrgFleetRow>; viewerId: string; consoleMode: boolean; activeFleet: string | null | undefined; nameOf: (id: string) => string },
  fleetId: string,
  path: string,
  verb: 'Open it' | 'Change it',
): Opening {
  const owner = ctx.meta.get(fleetId);
  if (!owner) return null;
  if (owner.ownerUserId !== ctx.viewerId) return { note: `Its owner, ${owner.ownerEmail ?? 'a member'}, changes it in their fleet.` };
  if (ctx.consoleMode) return { note: `It's in your fleet ${ctx.nameOf(fleetId)}. ${verb} in the WhiteRoom app with that fleet selected.` };
  // Not known yet which fleet is open: say nothing rather than the wrong thing.
  if (ctx.activeFleet === undefined) return null;
  if (fleetId !== ctx.activeFleet) return { note: `It's in your fleet ${ctx.nameOf(fleetId)}. Switch to that fleet to ${verb === 'Open it' ? 'open' : 'change'} it.` };
  return { href: path };
}

/**
 * The amber tile that asks for attention and opens what it counts. The
 * accessible name reads the whole tile, then what pressing it does.
 */
export function AlertTile({ label, value, sub, action, onClick }: { label: string; value: string; sub: string; action: string; onClick: () => void }) {
  return (
    <button type="button" className="wr-org-alert" onClick={onClick} aria-label={`${label}: ${value}. ${sub}. ${action}`}>
      <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 'var(--fs-num, 2.375rem)', fontWeight: 600, lineHeight: 1.2, marginTop: 6 }}>{value}</div>
      <div style={{ fontSize: 'var(--fs-sm)', marginTop: 6 }}>{sub}</div>
    </button>
  );
}

/** All fleets + one chip per fleet, with a count or "not available". */
export function FleetChips({ fleetIds, fleet, onFleet, nameOf, down, count, total }: {
  fleetIds: readonly string[];
  fleet: string | null;
  onFleet: (f: string | null) => void;
  nameOf: (id: string) => string;
  down: Set<string>;
  /** Each chip's number; none when the tab has no count that means something per fleet. */
  count?: (id: string) => number;
  total?: number;
}) {
  return (
    <div role="group" aria-label="Fleet" className="wr-org-chips">
      {[null, ...fleetIds].map((f) => (
        <button key={f ?? 'all'} type="button" className="wr-org-chip" aria-pressed={fleet === f} onClick={() => onFleet(f)}>
          {f ? nameOf(f) : 'All fleets'}
          {f && down.has(f) ? <span>not available</span> : count && <span>{f ? count(f) : total}</span>}
        </button>
      ))}
    </div>
  );
}

/** Fleets that couldn't answer, and fleets with more agents than the snapshot lists. */
export function ScopeBanners({ unavailable, capped, nameOf }: { unavailable: number; capped: string[]; nameOf: (id: string) => string }) {
  return (
    <>
      {unavailable > 0 && (
        <Banner variant="warn">
          {unavailable === 1 ? '1 fleet is' : `${unavailable} fleets are`} not available right now, so {unavailable === 1 ? 'it isn’t' : 'they aren’t'} counted here. Reload in a minute.
        </Banner>
      )}
      {capped.length > 0 && (
        <Banner variant="info">
          {capped.map(nameOf).join(', ')} {capped.length === 1 ? 'has' : 'have'} more agents than this page lists: it shows the busiest in each, so totals here are lower than the real ones.
        </Banner>
      )}
    </>
  );
}

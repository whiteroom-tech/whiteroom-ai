'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePacks } from '@/hooks/usePacks';
import { loadFleetRegisterSummary } from '@/lib/agent-register-actions';
import { loadPackStatus } from '@/lib/pack-actions';
import { READINESS_OFF, READINESS_REREAD_MS, READINESS_WAIT_MS, readinessMissing, readinessOf, readinessPack, type Readiness } from '@/lib/home-readiness';
import type { packsGet } from '@/lib/whiteroom/client';

export interface ReadinessReads {
  status: typeof loadPackStatus;
  summary: typeof loadFleetRegisterSummary;
  packsGet?: typeof packsGet;
}
const READS: ReadinessReads = { status: loadPackStatus, summary: loadFleetRegisterSummary };

/** The read's answer, or null when it threw or took longer than `ms`: a slow read is shown as a failed one, never waited on for ever. */
function settled<T>(read: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), ms);
    read.then((v) => { clearTimeout(timer); done(v); }, () => { clearTimeout(timer); done(null); });
  });
}

type Ok = Extract<Readiness, { kind: 'ok' }>;
/** A reread that failed keeps that part's last good values; the other part refreshes. */
const keepLastGood = (prev: Ok | null, next: Ok): Ok => (prev ? {
  ...next,
  checks: next.checks === 'failed' ? prev.checks : next.checks,
  register: next.register === 'failed' ? prev.register : next.register,
} : next);

/**
 * Overview's Readiness line reads (Rev 8, section 4.3), apart from the page's
 * 30-second refresh. Whether there is a line at all comes from the nav's
 * shared packs read (no read added). With a pack on, two fleet-level reads go
 * out once: the register summary, then the industry status with its sign-off
 * summary. They go again only on the header's Refresh (`refreshSignal`), or
 * when an agent shows up that the last read didn't hold, at most once every
 * five minutes. Never on a timer, and never one read per agent.
 *
 * A reply for a fleet or pack that is no longer current is dropped, and a new
 * fleet starts empty, so nothing of the last fleet's shows.
 */
export function useHomeReadiness(fleetId: string | null, agentIds: readonly string[], refreshSignal: number, reads: ReadinessReads = READS): Readiness {
  const { load: packs } = usePacks(fleetId, reads.packsGet);
  const packId = fleetId ? readinessPack(packs) : null;
  const key = fleetId && packId ? `${fleetId}/${packId}` : null;
  // `value` null: a read said the line isn't this viewer's to see (not the owner, the plan, checks off).
  const [state, setState] = useState<{ key: string; value: Ok | null; at: number } | null>(null);
  const current = useRef(key);
  current.current = key;
  const inFlight = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!fleetId || !packId || !key || inFlight.current === key) return;
    inFlight.current = key;
    // The client sends server functions one at a time: the quick database read first, so it never waits on the engine's.
    const summary = settled(reads.summary(fleetId), READINESS_WAIT_MS);
    const status = settled(reads.status(fleetId, packId, undefined, true), READINESS_WAIT_MS);
    const s = await summary;
    // Not the owner, or a plan without it: the line goes at once, without waiting for the slower read.
    if (current.current === key && s && !s.ok && s.kind !== 'error') setState({ key, value: null, at: Date.now() });
    const p = await status;
    if (inFlight.current === key) inFlight.current = null;
    if (current.current !== key) return;
    const next = readinessOf(fleetId, packId, p, s, new Date());
    setState((prev) => ({ key, value: next.kind === 'ok' ? keepLastGood(prev?.key === key ? prev.value : null, next) : null, at: Date.now() }));
  }, [fleetId, packId, key, reads]);

  useEffect(() => { void load(); }, [load]);

  const firstSignal = useRef(refreshSignal);
  useEffect(() => {
    if (refreshSignal !== firstSignal.current) { firstSignal.current = refreshSignal; void load(); }
  }, [refreshSignal, load]);

  const mine = state && state.key === key ? state : null;
  const agentsKey = [...agentIds].sort().join('\n');
  const idsRef = useRef(agentIds);
  idsRef.current = agentIds;
  useEffect(() => {
    if (mine?.value && readinessMissing(idsRef.current, mine.value) && Date.now() - mine.at >= READINESS_REREAD_MS) void load();
    // Only a change in which agents are shown asks again, not each render.
  }, [agentsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!key) return READINESS_OFF;
  if (!mine) return { kind: 'loading' };
  return mine.value ?? READINESS_OFF;
}

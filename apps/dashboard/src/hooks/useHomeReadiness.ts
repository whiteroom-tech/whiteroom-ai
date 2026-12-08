'use client';

import { useEffect, useRef, useState } from 'react';
import { usePacks } from '@/hooks/usePacks';
import { READINESS_READS, type ReadinessReads } from '@/lib/home-readiness-reads';
import {
  READINESS_OFF, READINESS_REREAD_MS, READINESS_SHARED_MS, READINESS_WAIT_MS, readinessMissingIds, readinessOf, readinessPack, type Readiness,
} from '@/lib/home-readiness';
import type { packsGet } from '@/lib/whiteroom/client';
import { storedPackPick } from '@/lib/packs';

/** The read's answer, or null when it threw or took longer than `ms`: a slow read is shown as a failed one, never waited on for ever. */
function settled<T>(start: () => Promise<T>, ms: number): Promise<T | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), ms);
    // Started inside a promise, so a read that throws before it returns one is a failed read too.
    Promise.resolve().then(start).then((v) => { clearTimeout(timer); done(v); }, () => { clearTimeout(timer); done(null); });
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
 * One fleet and pack's reads, shared by every visit to Overview:
 * - `checking`: the owner and plan check is out. Nothing shows yet.
 * - `off`: not the owner's to see (a reviewer, a teammate, a plan without it), or that check failed.
 * - `loading`: the check passed and the first reads are out. A plain dot holds the mark's place.
 * - `ok`: the reads are back, each good or failed.
 */
interface Shared {
  stage: 'checking' | 'off' | 'loading' | 'ok';
  value: Ok | null;
  /** When the last reads came back whole; 0 when there is nothing to keep (a failure is never kept). */
  at: number;
  /** When the last reads came back at all, for the new-agent reread. */
  readAt: number;
  busy: boolean;
  /** A Refresh asked while a read was out: it goes once that read ends. */
  again: boolean;
  /** Dropped (the fleet changed, perhaps mid-read): its run stops at its next step and nothing it brings back is kept or shown. */
  gone: boolean;
  /** The missing agents the last new-agent reread was for: the same ones are never asked for twice. */
  rereadFor: string;
  listeners: Set<() => void>;
}
const shared = new Map<string, Shared>();

/** Forgets every fleet's shared reads (tests). */
export function forgetReadiness(): void { for (const e of shared.values()) e.gone = true; shared.clear(); }

function entry(key: string): Shared {
  let e = shared.get(key);
  if (!e) { e = { stage: 'checking', value: null, at: 0, readAt: 0, busy: false, again: false, gone: false, rereadFor: '', listeners: new Set() }; shared.set(key, e); }
  return e;
}

async function run(e: Shared, fleetId: string, packId: string, reads: ReadinessReads, fresh: boolean): Promise<void> {
  const tell = () => { for (const l of e.listeners) l(); };
  e.busy = true;
  try {
    // First, the one cheap check: this fleet's owner, on a plan that includes it. Until it says yes
    // nothing shows and neither read is sent, so a Free fleet never sees the mark come and go.
    const access = await settled(() => reads.access(fleetId), READINESS_WAIT_MS);
    if (e.gone) return;
    if (!access || !access.ok || access.fleetId !== fleetId) {
      // A refusal is kept for the shared minute. A check that failed is not: it keeps what was showing, and asks again next time.
      const refused = !!access && !access.ok && access.kind !== 'error';
      if (refused || !e.value) { e.stage = 'off'; e.value = null; }
      e.at = refused ? Date.now() : 0;
      tell();
      return;
    }
    if (e.stage !== 'ok') { e.stage = 'loading'; tell(); }
    // Two fleet-level reads, side by side. Each fails on its own.
    const [summary, status] = await Promise.all([settled(() => reads.summary(fleetId), READINESS_WAIT_MS), settled(() => (fresh ? reads.status(fleetId, packId, true) : reads.status(fleetId, packId)), READINESS_WAIT_MS)]);
    if (e.gone) return;
    const next = readinessOf(fleetId, packId, status, summary, new Date());
    if (next.kind !== 'ok') { e.stage = 'off'; e.value = null; e.at = Date.now(); tell(); return; }
    e.value = keepLastGood(e.value, next);
    e.stage = 'ok';
    e.readAt = Date.now();
    // A status taken from the shared read is as old as that read: it is kept no longer than its own minute.
    e.at = next.checks === 'failed' || next.register === 'failed' ? 0 : Math.min(e.readAt, reads.statusAt?.(fleetId, packId) || e.readAt);
    tell();
  } finally {
    e.busy = false;
    if (e.again && !e.gone) { e.again = false; void run(e, fleetId, packId, reads, true); }
  }
}

/** Reads for this fleet and pack unless a shared answer is fresh. `fresh`: read anyway (Refresh, a new agent). */
function ensure(fleetId: string, packId: string, reads: ReadinessReads, fresh: boolean): void {
  // Another fleet's answers go when the fleet changes.
  // One still being read is marked, so its run ends without a second read and its reply is thrown away.
  for (const [k, other] of shared) if (!k.startsWith(`${fleetId}/`)) { other.gone = true; shared.delete(k); }
  const e = entry(`${fleetId}/${packId}`);
  if (e.busy) { if (fresh) e.again = true; return; }
  if (!fresh && e.at && Date.now() - e.at < READINESS_SHARED_MS) return;
  void run(e, fleetId, packId, reads, fresh);
}

/**
 * Overview's compliance mark reads (Rev 8, section 4.3), apart from the page's
 * 30-second refresh. Nothing shows, and nothing is read, until the nav's
 * shared packs read says this owner's fleet has a pack on and one cheap check
 * says the plan includes it. Then two fleet-level reads go out: the register
 * summary and the industry status with its sign-off summary. They go again
 * only on the header's Refresh (`refreshSignal`), or once, five minutes after
 * a read that didn't hold an agent now shown (not while the tab is hidden, and
 * not again for the same agents: the status read leaves some out by design).
 * Never on the page's timer, never one read per agent, and not again within a
 * minute of coming back to the page.
 *
 * The answers are kept per fleet and pack: a reply for a fleet that is no
 * longer current is never shown, and a new fleet starts empty.
 */
export function useHomeReadiness(fleetId: string | null, agentIds: readonly string[], refreshSignal: number, reads: ReadinessReads = READINESS_READS, get?: typeof packsGet): Readiness {
  const { load: packs } = usePacks(fleetId, get);
  const packId = fleetId ? readinessPack(packs, storedPackPick(fleetId)) : null;
  const key = fleetId && packId ? `${fleetId}/${packId}` : null;
  const [, bump] = useState(0);

  useEffect(() => {
    if (!fleetId || !packId) return;
    ensure(fleetId, packId, reads, false);
    const e = entry(`${fleetId}/${packId}`);
    const listener = () => bump((n) => n + 1);
    e.listeners.add(listener);
    listener();
    return () => { e.listeners.delete(listener); };
  }, [fleetId, packId, reads]);

  const firstSignal = useRef(refreshSignal);
  useEffect(() => {
    if (refreshSignal === firstSignal.current) return;
    firstSignal.current = refreshSignal;
    if (fleetId && packId) ensure(fleetId, packId, reads, true);
  }, [refreshSignal, fleetId, packId, reads]);

  const e = key ? shared.get(key) : undefined;
  // Agents the last read didn't hold (new ones): one reread, five minutes after that read, however soon they
  // appeared. Once per distinct set of them, and only while the tab is showing; a hidden tab catches up on return.
  const agentsKey = [...agentIds].sort().join('\n');
  const readAt = e?.readAt ?? 0;
  const missingKey = e?.value ? readinessMissingIds(agentIds, e.value).join('\n') : '';
  const owed = !!missingKey && missingKey !== e?.rereadFor;
  useEffect(() => {
    if (!owed || !readAt || !fleetId || !packId) return;
    const entryNow = entry(`${fleetId}/${packId}`);
    let due = false;
    const reread = () => {
      if (typeof document !== 'undefined' && document.hidden) { due = true; return; }
      due = false;
      entryNow.rereadFor = missingKey;
      ensure(fleetId, packId, reads, true);
    };
    const timer = setTimeout(reread, Math.max(0, READINESS_REREAD_MS - (Date.now() - readAt)));
    const onVisible = () => { if (due && !document.hidden) reread(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [owed, missingKey, readAt, agentsKey, fleetId, packId, reads]);

  if (!e || e.stage === 'checking' || e.stage === 'off') return READINESS_OFF;
  return e.stage === 'ok' && e.value ? e.value : { kind: 'loading' };
}

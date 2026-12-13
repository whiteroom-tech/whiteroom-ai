'use client';
// The org Overview's live feed (org overview agent field spec §4.2): polls
// /api/organization/activity every 15 s while the tab is visible, backs off
// on errors, and plays each reply's new calls as pulses spread over the next
// 15 s, so the field moves steadily. `onPulse` gets each one; it changes the
// DOM itself, so a pulse re-renders nothing.
import { useEffect, useRef, useState } from 'react';
import { nextDelay, POLL_MS, replay, type LiveBucket, type Pulse } from '@/lib/org-live';

export type LiveState = 'off' | 'starting' | 'live' | 'paused';
export interface Live { state: LiveState; lastMinute: number; lastSeen: ReadonlyMap<string, number> }

const OFF: Live = { state: 'off', lastMinute: 0, lastSeen: new Map() };

export function useOrgLive(on: boolean, onPulse: (p: Pulse) => void): Live {
  const [live, setLive] = useState<Live>(on ? { ...OFF, state: 'starting' } : OFF);
  const pulse = useRef(onPulse);
  useEffect(() => { pulse.current = onPulse; }, [onPulse]);

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let seen: number | null = null;
    let failures = 0;
    let poll: ReturnType<typeof setTimeout> | null = null;
    const plays = new Set<ReturnType<typeof setTimeout>>();
    let busy = false;
    let ctl: AbortController | null = null;
    const still = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const play = (pulses: Pulse[]) => {
      if (still() || !pulses.length) return;
      const gap = POLL_MS / pulses.length;
      pulses.forEach((p, i) => {
        const t = setTimeout(() => { plays.delete(t); if (!stopped) pulse.current(p); }, Math.round(i * gap));
        plays.add(t);
      });
    };
    const schedule = () => {
      if (stopped || document.visibilityState !== 'visible') return;
      poll = setTimeout(tick, nextDelay(failures));
    };
    const tick = async () => {
      poll = null;
      busy = true;
      ctl = new AbortController();
      try {
        const res = await fetch('/api/organization/activity', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal });
        // Not allowed (or the feature is off): stop for good, no retry.
        if (res.status === 401 || res.status === 403 || res.status === 404) { stopped = true; setLive(OFF); return; }
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { asOf: string; buckets: LiveBucket[] };
        if (stopped) return;
        const r = replay(body.buckets, body.asOf, seen);
        seen = r.seen;
        failures = 0;
        play(r.pulses);
        setLive((prev) => {
          const lastSeen = new Map(prev.lastSeen);
          for (const [k, t] of r.lastSeen) if (t > (lastSeen.get(k) ?? 0)) lastSeen.set(k, t);
          return { state: 'live', lastMinute: r.lastMinute, lastSeen };
        });
      } catch (err) {
        if (stopped || (err as Error).name === 'AbortError') return;
        failures++;
        setLive((prev) => ({ ...prev, state: 'paused' }));
      } finally {
        busy = false;
      }
      schedule();
    };
    // Hidden: stop asking (and drop what's queued to play). Shown again: ask now.
    const onVisible = () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') { if (!poll && !busy) void tick(); }
      else { if (poll) clearTimeout(poll); poll = null; ctl?.abort(); plays.forEach(clearTimeout); plays.clear(); }
    };
    document.addEventListener('visibilitychange', onVisible);
    if (document.visibilityState === 'visible') void tick();
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (poll) clearTimeout(poll);
      ctl?.abort();
      plays.forEach(clearTimeout);
    };
  }, [on]);

  return on ? live : OFF;
}

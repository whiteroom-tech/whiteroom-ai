'use client';
// The org Overview's live feed (org overview agent field spec §4.2): polls
// /api/organization/activity every 15 s while the tab is visible, backs off
// on errors, and plays each reply's new calls as pulses spread over the next
// 15 s, so the field moves steadily. `onPulse` gets each one; it changes the
// DOM itself, so a pulse re-renders nothing. Only the fleets in view count.
import { useEffect, useRef, useState } from 'react';
import { lastSeenOf, nextDelay, POLL_MS, replay, type LiveReply, type Pulse } from '@/lib/org-live';

export type LiveState = 'off' | 'starting' | 'live' | 'paused';
export interface Live {
  state: LiveState;
  lastMinute: number;
  /** Per agent key, its last call in the last 5 minutes (ms). */
  lastSeen: ReadonlyMap<string, number>;
  /** The last reply's `asOf` (ms): the clock Activity's bands fall by. */
  at: number;
  /** The engine left rows out: the count is at least lastMinute. */
  truncated: boolean;
}

const OFF: Live = { state: 'off', lastMinute: 0, lastSeen: new Map(), at: 0, truncated: false };

export function useOrgLive(on: boolean, inView: (fleetId: string) => boolean, onPulse: (p: Pulse) => void): Live {
  const [live, setLive] = useState<Live>(on ? { ...OFF, state: 'starting' } : OFF);
  const pulse = useRef(onPulse);
  const view = useRef(inView);
  useEffect(() => { pulse.current = onPulse; view.current = inView; }, [onPulse, inView]);

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let seen: number | null = null;
    let failures = 0;
    let last = 0;
    let busy = false;
    let poll: ReturnType<typeof setTimeout> | null = null;
    let ctl: AbortController | null = null;
    const plays = new Set<ReturnType<typeof setTimeout>>();
    const still = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const visible = () => document.visibilityState === 'visible';

    const play = (pulses: Pulse[]) => {
      if (still() || !pulses.length) return;
      const gap = POLL_MS / pulses.length;
      pulses.forEach((p, i) => {
        const t = setTimeout(() => { plays.delete(t); if (!stopped) pulse.current(p); }, Math.round(i * gap));
        plays.add(t);
      });
    };
    const schedule = (wait: number = nextDelay(failures)) => {
      if (stopped || !visible()) return;
      poll = setTimeout(tick, Math.max(0, wait));
    };
    const tick = async () => {
      poll = null;
      busy = true;
      last = Date.now();
      ctl = new AbortController();
      try {
        const res = await fetch('/api/organization/activity', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal });
        // Not allowed (or the feature is off): stop for good, no retry.
        if (res.status === 401 || res.status === 403 || res.status === 404) { stopped = true; setLive(OFF); return; }
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as LiveReply;
        if (stopped) return;
        const r = replay(body.buckets, body.asOf, seen, view.current);
        seen = r.seen;
        failures = 0;
        play(r.pulses);
        const lastSeen = lastSeenOf(body.recent);
        // The server's clock, as lastSeen is: a browser clock that is off can't shift the bands.
        setLive({ state: 'live', lastMinute: r.lastMinute, lastSeen, at: Date.parse(body.asOf), truncated: body.truncated === true });
      } catch (err) {
        if (stopped || (err as Error).name === 'AbortError') return;
        failures++;
        setLive((prev) => (prev.state === 'paused' ? prev : { ...prev, state: 'paused' }));
      } finally {
        busy = false;
      }
      schedule();
    };
    const onVisible = () => {
      if (stopped) return;
      if (visible()) {
        // Back: ask when the next poll (or back-off) is due, not at once, so flicking between tabs doesn't hit the rate limit.
        if (!poll && !busy) schedule(nextDelay(failures) - (Date.now() - last));
        return;
      }
      // Hidden: stop asking, drop what's queued to play, and start over on return: calls from while it was hidden aren't news.
      if (poll) clearTimeout(poll);
      poll = null;
      ctl?.abort();
      plays.forEach(clearTimeout);
      plays.clear();
      seen = null;
    };
    document.addEventListener('visibilitychange', onVisible);
    if (visible()) void tick();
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

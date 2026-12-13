// The org Overview's live pulses, the plain parts (agent field spec §4.2):
// only new settled buckets play, none twice, nothing from before the page
// opened or from long ago, blocked ones red, the last minute counted back from
// the reply's time, only fleets in view, new agents, back-off, and Activity's
// live top band.
import { describe, expect, it } from 'vitest';
import { lastSeenOf, MAX_PULSES, newAgents, nextDelay, replay, type LiveBucket } from '@/lib/org-live';
import { activityOf } from '@/lib/org-field';
import { keyOf } from '@/lib/org-overview';

const T0 = Date.parse('2026-12-13T12:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const b = (agentId: string | null, s: number, calls: number, blocked = 0, fleetId = 'f1'): LiveBucket => ({ fleetId, agentId, at: at(s), calls, blocked });
const A = keyOf('f1', 'a');

describe('replay', () => {
  it('plays nothing on the first reply, and skips even the bucket filling then', () => {
    const first = replay([b('a', 0, 2), b('a', 10, 1)], at(15), null);
    expect(first.pulses).toEqual([]);
    expect(first.seen).toBe(T0 + 10_000);
    // The 10 s bucket had calls from before the page opened: it never plays.
    expect(replay([b('a', 10, 1)], at(30), first.seen).pulses).toEqual([]);
  });

  it('plays a bucket once it has settled 3 s after closing, oldest first, blocked ones red, never twice', () => {
    const seen = replay([], at(5), null).seen; // 0
    // At 22 s the 10 s bucket closed only 2 s ago: it waits.
    const early = replay([b('a', 10, 2, 1), b(null, 10, 1)], at(22), seen);
    expect(early.pulses).toEqual([]);
    const r = replay([b('a', 10, 2, 1), b(null, 10, 1), b('a', 20, 5)], at(24), early.seen);
    expect(r.pulses).toEqual([{ key: A, blocked: true }, { key: A, blocked: false }, { key: keyOf('f1', null), blocked: false }]);
    expect(replay([b('a', 10, 2, 1), b('a', 20, 5)], at(26), r.seen).pulses).toEqual([]);
    expect(replay([b('a', 10, 2, 1), b('a', 20, 5)], at(34), r.seen).pulses).toHaveLength(5);
  });

  it('five calls, polled across several replies, give exactly five pulses', () => {
    let seen = replay([], at(0), null).seen;
    let played = 0;
    const calls = [b('a', 10, 2), b('a', 20, 3)];
    for (const now of [15, 23, 25, 34, 40, 55, 70]) {
      const r = replay(calls.filter((c) => Date.parse(c.at) <= T0 + now * 1000), at(now), seen);
      played += r.pulses.length; seen = r.seen;
    }
    expect(played).toBe(5);
  });

  it('does not play calls from long ago (after a back-off or a hidden tab)', () => {
    const r = replay([b('a', 10, 4), b('a', 60, 1)], at(75), T0);
    expect(r.pulses).toHaveLength(1);
  });

  it('plays at most MAX_PULSES from one reply, and counts the rest in the live line', () => {
    const r = replay([b('a', 10, MAX_PULSES + 50)], at(25), T0);
    expect(r.pulses).toHaveLength(MAX_PULSES);
    expect(r.lastMinute).toBe(MAX_PULSES + 50);
  });

  it('counts the last six settled buckets back from the reply, not from the last call', () => {
    const six = [10, 20, 30, 40, 50, 60].map((s) => b('a', s, 1));
    expect(replay([b('a', 0, 100), ...six, b('a', 70, 9)], at(74), null).lastMinute).toBe(6);
    // Calls stopped a while ago: nothing in the last minute.
    expect(replay(six, at(140), null).lastMinute).toBe(0);
  });

  it('counts and plays only the fleets in view', () => {
    const r = replay([b('a', 10, 2), b('x', 10, 3, 0, 'f2')], at(24), T0, (f) => f === 'f1');
    expect(r.lastMinute).toBe(2);
    expect(r.pulses.map((p) => p.key)).toEqual([A, A]);
  });
});

describe('new agents', () => {
  it('counts feed agents the page does not list, in the fleets in view only', () => {
    const seen = lastSeenOf([
      { fleetId: 'f1', agentId: 'a', last: at(1) }, { fleetId: 'f1', agentId: 'new', last: at(1) }, { fleetId: 'big', agentId: 'x', last: at(1) },
    ]);
    expect(seen.get(A)).toBe(T0 + 1000);
    expect(newAgents(seen, new Set([A]), (f) => f !== 'big')).toBe(1);
  });
});

describe('back-off', () => {
  it('polls every 15 s, and on errors waits 15, 30, then 60 s', () => {
    expect([0, 1, 2, 3, 9].map(nextDelay)).toEqual([15_000, 15_000, 30_000, 60_000, 60_000]);
  });
});

describe('Activity, live', () => {
  const hour = '2026-12-13T11:00:00Z';
  const now = T0 + 20 * 60_000;
  it('the top band is a call in the last 5 minutes, not the hourly data', () => {
    expect(activityOf(hour, now, { lastSeen: now - 4 * 60_000, nowMs: now })).toBe('now');
    // Called this hour (hourly) but not in the last 5 minutes: falls a band.
    expect(activityOf(hour, now, { lastSeen: now - 6 * 60_000, nowMs: now })).toBe('today');
    expect(activityOf(hour, now, { lastSeen: undefined, nowMs: now })).toBe('today');
    // A first call after the page loaded: no hourly data yet.
    expect(activityOf(null, now, { lastSeen: now - 10 * 60_000, nowMs: now })).toBe('today');
    expect(activityOf(null, now, { lastSeen: undefined, nowMs: now })).toBe('none');
    // Not live: unchanged.
    expect(activityOf(hour, now)).toBe('now');
  });
});

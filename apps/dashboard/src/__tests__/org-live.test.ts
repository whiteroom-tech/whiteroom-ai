// The org Overview's live pulses, the plain parts (agent field spec §4.2):
// only new full buckets play, none twice, blocked ones red, the last minute's
// count, new agents, back-off, and Activity's live top band.
import { describe, expect, it } from 'vitest';
import { BUCKET_MS, MAX_PULSES, newAgents, nextDelay, replay, type LiveBucket } from '@/lib/org-live';
import { activityOf } from '@/lib/org-field';
import { keyOf } from '@/lib/org-overview';

const T0 = Date.parse('2026-12-13T12:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const b = (agentId: string | null, s: number, calls: number, blocked = 0, fleetId = 'f1'): LiveBucket => ({ fleetId, agentId, at: at(s), calls, blocked });

describe('replay', () => {
  it('plays nothing on the first reply, but counts the last minute and when each agent was last seen', () => {
    const r = replay([b('a', 0, 2), b('a', 10, 1), b('c', 20, 4)], at(32), null);
    expect(r.pulses).toEqual([]);
    expect(r.seen).toBe(T0 + 20_000);
    expect(r.lastMinute).toBe(7);
    expect(r.lastSeen.get(keyOf('f1', 'a'))).toBe(T0 + 20_000);
  });

  it('plays only full buckets newer than the last played, oldest first, blocked ones red', () => {
    const first = replay([b('a', 0, 1)], at(15), null);
    // The bucket at 20 s is still filling at 25 s: it waits.
    const r = replay([b('a', 0, 1), b('a', 10, 2, 1), b(null, 10, 1), b('a', 20, 5)], at(25), first.seen);
    expect(r.pulses).toEqual([
      { key: keyOf('f1', 'a'), blocked: true }, { key: keyOf('f1', 'a'), blocked: false },
      { key: keyOf('f1', null), blocked: false },
    ]);
    // Next poll: the 20 s bucket is full now and plays once; the 10 s ones don't play again.
    const next = replay([b('a', 10, 2, 1), b(null, 10, 1), b('a', 20, 5)], at(31), r.seen);
    expect(next.pulses).toHaveLength(5);
    expect(replay([b('a', 20, 5)], at(45), next.seen).pulses).toEqual([]);
  });

  it('five calls, polled across several replies, give exactly five pulses', () => {
    let seen = replay([], at(0), null).seen;
    let played = 0;
    const calls = [b('a', 10, 2), b('a', 20, 3)];
    for (const now of [15, 25, 30, 40, 55, 70]) {
      const r = replay(calls.filter((c) => Date.parse(c.at) <= T0 + now * 1000), at(now), seen);
      played += r.pulses.length; seen = r.seen;
    }
    expect(played).toBe(5);
  });

  it('plays at most MAX_PULSES from one reply, and counts the rest in the live line', () => {
    const r = replay([b('a', 10, MAX_PULSES + 50)], at(30), T0);
    expect(r.pulses).toHaveLength(MAX_PULSES);
    expect(r.lastMinute).toBe(MAX_PULSES + 50);
  });

  it('counts the last six full buckets in the live line', () => {
    const r = replay([b('a', 0, 100), ...[10, 20, 30, 40, 50, 60].map((s) => b('a', s, 1)), b('a', 70, 9)], at(75), null);
    expect(r.lastMinute).toBe(6);
  });
});

describe('new agents', () => {
  it('counts feed agents the page does not list, leaving out capped fleets', () => {
    const seen = new Map([[keyOf('f1', 'a'), 1], [keyOf('f1', 'new'), 1], [keyOf('big', 'x'), 1]]);
    expect(newAgents(seen, new Set([keyOf('f1', 'a')]), new Set(['big']))).toBe(1);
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
  it('the top band is a call seen in the last 5 minutes, not the hourly data', () => {
    expect(activityOf(hour, now, { lastSeen: now - 4 * 60_000, nowMs: now })).toBe('now');
    // Called this hour (hourly) but not in the last 5 minutes: falls a band.
    expect(activityOf(hour, now, { lastSeen: now - 6 * 60_000, nowMs: now })).toBe('today');
    expect(activityOf(hour, now, { lastSeen: undefined, nowMs: now })).toBe('today');
    // A first call after the page loaded: no hourly data yet.
    expect(activityOf(null, now, { lastSeen: now - 10 * 60_000, nowMs: now })).toBe('today');
    expect(activityOf(null, now, { lastSeen: undefined, nowMs: now })).toBe('none');
    // Not live: unchanged.
    expect(activityOf(hour, now)).toBe('now');
    expect(BUCKET_MS).toBe(10_000);
  });
});

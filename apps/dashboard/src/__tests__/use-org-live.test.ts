// @vitest-environment happy-dom
// The live feed's hook (agent field spec §4.2): no polling while hidden, a
// hidden tab drops queued pulses and starts over, coming back waits for the
// next poll, reduced motion plays nothing, and unmounting stops everything.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useOrgLive } from '@/app/organization/overview/useOrgLive';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = Date.parse('2026-12-13T12:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const row = (s: number, calls: number) => ({ fleetId: 'f1', agentId: 'a', at: at(s), calls, blocked: 0 });
let visibility: DocumentVisibilityState = 'visible';
let replies: Array<() => Response>;
let fetchMock: ReturnType<typeof vi.fn>;
let aborted = 0;
let pulses: string[];
let reduced = false;
let root: Root | null;
let el: HTMLElement;

function Probe() {
  useOrgLive(true, () => true, (p) => pulses.push(p.key));
  return null;
}
const setVisible = (v: DocumentVisibilityState) => act(() => { visibility = v; document.dispatchEvent(new Event('visibilitychange')); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(T0);
  visibility = 'visible'; aborted = 0; pulses = []; reduced = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q.includes('reduce') }));
  // Each call takes the next reply; one with none waits until aborted.
  replies = [];
  fetchMock = vi.fn((_url: string, init: RequestInit) => {
    const next = replies.shift();
    if (next) return Promise.resolve(next());
    return new Promise((_, reject) => init.signal!.addEventListener('abort', () => { aborted++; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }));
  });
  vi.stubGlobal('fetch', fetchMock);
  el = document.createElement('div');
  root = null;
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals(); vi.useRealTimers();
  delete (document as { visibilityState?: unknown }).visibilityState;
});
const mount = async () => { await act(async () => { root = createRoot(el); root.render(h(Probe)); await vi.advanceTimersByTimeAsync(0); }); };
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
// A baseline reply, then one with a new settled bucket of `calls` at 10 s.
const twoReplies = (calls: number) => {
  replies.push(() => Response.json({ asOf: at(5), buckets: [], recent: [], truncated: false }));
  replies.push(() => Response.json({ asOf: at(24), buckets: [row(10, calls)], recent: [], truncated: false }));
};

describe('useOrgLive', () => {
  it('asks nothing while the tab starts hidden, and asks once it is shown', async () => {
    visibility = 'hidden';
    await mount();
    await wait(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    replies.push(() => Response.json({ asOf: at(5), buckets: [], recent: [], truncated: false }));
    setVisible('visible');
    await wait(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('hiding the tab aborts the request in flight, drops queued pulses and starts over', async () => {
    twoReplies(4);
    await mount();
    await wait(15_001);
    expect(pulses).toHaveLength(1); // the first of 4, spread over 15 s
    setVisible('hidden');
    await wait(60_000);
    expect(pulses).toHaveLength(1);
    // Back: the next reply only re-baselines; the 10 s bucket doesn't play again.
    replies.push(() => Response.json({ asOf: at(90), buckets: [row(10, 4), row(70, 2)], recent: [], truncated: false }));
    setVisible('visible');
    await wait(15_000);
    expect(pulses).toHaveLength(1);
    // A request hanging when the tab hides is aborted.
    setVisible('hidden');
    setVisible('visible');
    await wait(15_000);
    setVisible('hidden');
    expect(aborted).toBe(1);
  });

  it('coming back waits for the next poll, not at once', async () => {
    replies.push(() => Response.json({ asOf: at(5), buckets: [], recent: [], truncated: false }));
    await mount();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await wait(5_000);
    setVisible('hidden');
    setVisible('visible');
    await wait(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    replies.push(() => Response.json({ asOf: at(20), buckets: [], recent: [], truncated: false }));
    await wait(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('plays no pulses with reduced motion', async () => {
    reduced = true;
    twoReplies(3);
    await mount();
    await wait(30_000);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(pulses).toEqual([]);
  });

  it('unmounting stops polling and the pulses still queued', async () => {
    twoReplies(4);
    await mount();
    await wait(15_000);
    const n = pulses.length;
    act(() => root!.unmount()); root = null;
    await wait(120_000);
    expect(pulses).toHaveLength(n);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

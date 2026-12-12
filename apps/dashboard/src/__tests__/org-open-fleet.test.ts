// @vitest-environment happy-dom
// useOpenFleet: which fleet this browser has open, read without side effects.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { useOpenFleet } from '@/app/organization/shared';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let seen: Array<string | null | undefined> = [];
function Probe({ consoleMode }: { consoleMode: boolean }) { seen.push(useOpenFleet(consoleMode)); return null; }
async function run(consoleMode: boolean, reply?: () => Promise<Response>) {
  const fetchMock = vi.fn(reply ?? (async () => Response.json({ fleetId: 'f1' })));
  vi.stubGlobal('fetch', fetchMock);
  seen = [];
  const el = document.createElement('div');
  await act(async () => { root = createRoot(el); root.render(h(Probe, { consoleMode })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return fetchMock;
}
afterEach(() => { act(() => root?.unmount()); root = null; vi.unstubAllGlobals(); });

describe('useOpenFleet', () => {
  it('peeks at the session once (no adopt, no clearing) and gives its fleet, unknown until then', async () => {
    const f = await run(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as unknown[])[0]).toBe('/api/fleet/session?peek=1');
    expect(seen[0]).toBeUndefined();
    expect(seen.at(-1)).toBe('f1');
  });

  it('no session (401) is no fleet open; a failed check stays unknown', async () => {
    await run(false, async () => new Response('{}', { status: 401 }));
    expect(seen.at(-1)).toBeNull();
    await run(false, async () => new Response('{}', { status: 502 }));
    expect(seen.at(-1)).toBeUndefined();
    await run(false, async () => { throw new Error('offline'); });
    expect(seen.at(-1)).toBeUndefined();
  });

  it('asks nothing on the console host', async () => {
    const f = await run(true);
    expect(f).not.toHaveBeenCalled();
    expect(seen.every((v) => v === null)).toBe(true);
  });
});

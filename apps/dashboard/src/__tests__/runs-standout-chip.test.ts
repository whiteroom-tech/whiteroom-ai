// @vitest-environment happy-dom
// "What stood out" as one chip per run (Dashboard UX spec, C4): the chip's
// words are standOut()'s, unchanged; a flag keeps its ⚠ icon, a block its
// shield (and its red), a Watch "would have acted" gets a dot, and a clean run
// stays "—".
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunSummary } from '@/lib/whiteroom/types';
import { standOut } from '@/lib/runs';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'loading' }) }));

const { StandOutCell } = await import('@/components/runs/RunsTable');

const run = (x: Partial<RunSummary> = {}): RunSummary => ({
  runId: 'lead-agent~1', agentId: 'lead-agent', shift: 1, startedAt: '2026-09-01T10:00:00.000Z', endedAt: '2026-09-01T10:05:00.000Z',
  lengthSeconds: 300, calls: 6, failedCalls: 0, blockedCalls: 0, wouldActCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 6, checked: 6 }, flags: [], ...x,
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The cell in a real DOM: its text is read as a person (or a screen reader) would, never parsed out of markup. */
async function cell(r: RunSummary) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(StandOutCell, { run: r })); });
  const out = { text: el.textContent, chips: el.querySelectorAll('.wr-standout').length, texts: el.querySelectorAll('.wr-standout__text').length, paths: [...el.querySelectorAll('svg path')].map((p) => p.getAttribute('d') ?? ''), dots: el.querySelectorAll('.wr-standout > span[aria-hidden="true"]:empty').length };
  await act(async () => root.unmount());
  el.remove();
  return out;
}

const CASES: [string, RunSummary][] = [
  ['flag', run({ flags: [{ signal: 'ended_badly', how: 'failed' }] })],
  ['flag', run({ flags: [{ signal: 'repeating_call', tool: 'fetch_page', calls: 7 }, { signal: 'error_streak', calls: 4 }] })],
  ['blocked', run({ blockedCalls: 3, wouldActCalls: 2 })],
  ['rule', run({ wouldActCalls: 4 })],
  ['failed', run({ failedCalls: 2 })],
  ['coverage', run({ coverage: { calls: 6, checked: 4 } })],
  ['coverage', run({ coverage: { calls: 6, checked: 0 } })],
];
const ALERT = 'M10.3 3.9L1.8 18';
const SHIELD = 'M7 1.5l5 2v3.5';
const CIRCLE = 'M12 22a10 10 0 100-20';

describe('What stood out chip', () => {
  it.each(CASES)('%s: one chip with the same words as before', async (tone, r) => {
    const s = standOut(r);
    expect(s.tone).toBe(tone);
    const out = await cell(r);
    expect(out.chips).toBe(1);
    expect(out.texts).toBe(1);
    expect(out.text).toBe(s.text);
  });
  it('a flag keeps its ⚠ icon', async () => {
    const out = await cell(CASES[0][1]);
    expect(out.text).toBe('Ended on a failed call');
    expect(out.paths).toHaveLength(1);
    expect(out.paths[0].startsWith(ALERT)).toBe(true);
  });
  it('a block keeps its shield and failed calls their icon, as on main; a would-act gets a dot', async () => {
    const blocked = await cell(CASES[2][1]);
    expect(blocked.paths).toHaveLength(1);
    expect(blocked.paths[0].startsWith(SHIELD)).toBe(true);
    expect(blocked.dots).toBe(0);
    const rule = await cell(CASES[3][1]);
    expect(rule.paths).toHaveLength(0);
    expect(rule.dots).toBe(1);
    const failed = await cell(CASES[4][1]);
    expect(failed.paths).toHaveLength(1);
    expect(failed.paths[0].startsWith(CIRCLE)).toBe(true);
    expect((await cell(CASES[5][1])).paths).toHaveLength(0);
  });
  it('a clean run is a dash, with no chip', async () => {
    const out = await cell(run());
    expect(out.text).toBe('—');
    expect(out.chips).toBe(0);
  });
});

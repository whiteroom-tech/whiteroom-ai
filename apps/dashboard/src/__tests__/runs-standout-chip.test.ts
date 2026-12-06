// "What stood out" as one chip per run (Dashboard UX spec, C4): the chip's
// words are standOut()'s, unchanged; a flag keeps its ⚠ icon, a block and a
// Watch "would have acted" get a dot, and a clean run stays "—".
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunSummary } from '@/lib/whiteroom/types';
import { standOut } from '@/lib/runs';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'loading' }) }));

const { StandOutCell } = await import('@/components/runs/RunsTable');

const run = (x: Partial<RunSummary> = {}): RunSummary => ({
  runId: 'lead-agent~1', agentId: 'lead-agent', shift: 1, startedAt: '2026-09-01T10:00:00.000Z', endedAt: '2026-09-01T10:05:00.000Z',
  lengthSeconds: 300, calls: 6, failedCalls: 0, blockedCalls: 0, wouldActCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 6, checked: 6 }, flags: [], ...x,
});
const html = (r: RunSummary) => renderToStaticMarkup(h(StandOutCell, { run: r }));
const text = (out: string) => out.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&');

const CASES: [string, RunSummary][] = [
  ['flag', run({ flags: [{ signal: 'ended_badly', how: 'failed' }] })],
  ['flag', run({ flags: [{ signal: 'repeating_call', tool: 'fetch_page', calls: 7 }, { signal: 'error_streak', calls: 4 }] })],
  ['blocked', run({ blockedCalls: 3, wouldActCalls: 2 })],
  ['rule', run({ wouldActCalls: 4 })],
  ['failed', run({ failedCalls: 2 })],
  ['coverage', run({ coverage: { calls: 6, checked: 4 } })],
  ['coverage', run({ coverage: { calls: 6, checked: 0 } })],
];

describe('What stood out chip', () => {
  it.each(CASES)('%s: one chip with the same words as before', (tone, r) => {
    const s = standOut(r);
    expect(s.tone).toBe(tone);
    const out = html(r);
    expect(out.match(/wr-standout__text/g)).toHaveLength(1);
    expect(text(out)).toBe(s.text);
  });
  it('a flag keeps its ⚠ icon; a block and a would-act get a dot; failed keeps its icon', () => {
    const alert = 'M10.3 3.9L1.8 18';
    expect(html(CASES[0][1])).toContain(alert);
    expect(text(html(CASES[0][1]))).toBe('Ended on a failed call');
    for (const i of [2, 3]) {
      expect(html(CASES[i][1])).not.toContain('<svg');
      expect(html(CASES[i][1])).toMatch(/<span class="[^"]*" aria-hidden="true"><\/span>/);
    }
    expect(html(CASES[4][1])).toContain('<svg');
    expect(html(CASES[4][1])).not.toContain(alert);
    expect(html(CASES[5][1])).not.toContain('<svg');
  });
  it('a clean run is a dash, with no chip', () => {
    const out = html(run());
    expect(text(out)).toBe('—');
    expect(out).not.toContain('wr-standout');
  });
});

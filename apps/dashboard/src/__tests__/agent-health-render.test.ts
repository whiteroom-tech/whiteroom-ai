// @vitest-environment happy-dom
// Agent health's table, rendered: the top line as a banner in each state, each
// agent's checks as one split bar (a dash when it has no result), and the
// header lining up with the rows whether or not the Checks column shows.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HealthByAgent } from '@/components/performance/AgentHealth';
import { HEALTH_READ_FAILED } from '@/lib/agent-health';

const DAYS = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'];
const finding = (recommendationId: string) => ({ recommendationId, findingId: 'pf', findingVersion: 1, detector: 'review_tool_errors', detectorVersion: 1, status: 'open', measures: {}, evidenceCallIds: [] });
const report = (agentId: string, findings: unknown[], clear = 1, notMeasured = 0) => ({
  schema: 'diagnosis.v1', agentId, window: { from: '', to: '', days: 7, calls: 80, watches: 12 }, findings,
  clear: Array.from({ length: clear }, () => ({ detector: 'review_tool_loops', note: null })),
  notMeasured: Array.from({ length: notMeasured }, () => ({ detector: 'review_cache_behavior', reason: 'x' })),
});
const fleet = (reports: unknown[]) => ({ checkedAt: '2026-10-27T10:00:00Z', source: 'background', truncated: false, readyAgents: 1, busiest: null, minCalls: 50, waiting: [], skipped: [], reports });
const run = (agentId: string) => ({ agentId, startedAt: '2026-10-26T12:00:00', flags: [{ signal: 'repeating_call' }] });
const flagged = (runs: unknown[] | null) => ({ runs, loading: false, truncated: false, failed: false, days: DAYS });
function render(p: object): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = renderToStaticMarkup(h(HealthByAgent, { line: null, onOpenRec: () => {}, onSelectAgent: () => {}, ...p } as never));
  return el;
}
const rowsOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.wr-hba__row')];
const row = (el: HTMLElement, agent: string) => rowsOf(el).find((r) => r.querySelector('.wr-hba__agent')?.textContent === agent)!;

describe('Agent health: the Checks column', () => {
  it('draws an agent\'s checks as one bar: passed, problems and needs more data, with the counts in its name', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')], 2, 1)]), flagged: flagged([run('lead')]) });
    const bar = row(el, 'lead').querySelector('.wr-hba__checks .wr-split')!;
    expect(bar.getAttribute('aria-label')).toBe('Health checks for lead: Passed 2 checks (50%), Problem 1 check (25%), Needs more data 1 check (25%)');
    expect(bar.querySelectorAll('.wr-split__part')).toHaveLength(3);
    // The problem itself stays beside it, opening its fix.
    expect(row(el, 'lead').querySelector('.wr-hba__tag')!.textContent).toBe('A tool keeps failing');
  });

  it('the checks bar is not a tab stop: its problems are the buttons beside it, and its name still reads the counts', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')], 2, 1)]), flagged: flagged([run('lead')]) });
    const bar = row(el, 'lead').querySelector('.wr-hba__checks .wr-split')!;
    expect(bar.hasAttribute('tabindex')).toBe(false);
    expect(bar.getAttribute('role')).toBe('group');
    expect(bar.getAttribute('aria-label')).toContain('Passed 2 checks');
    // What Tab stops on in the row: the agent, its problem, the flagged-runs bars and the runs link.
    const stops = [...row(el, 'lead').querySelectorAll<HTMLElement>('a, button, [tabindex="0"]')].map((x) => x.className.split(' ').pop());
    expect(stops).toEqual(['wr-hba__agent', 'wr-hba__tag', 'wr-bars', 'wr-hba__runs']);
  });

  it('shows a dash, not an empty bar, for an agent with no stored result or a result with no checks', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')]), report('zero', [], 0, 0)]), flagged: flagged([run('zero'), run('unchecked')]) });
    for (const agent of ['zero', 'unchecked']) {
      const cell = row(el, agent).querySelector('.wr-hba__checks')!;
      expect(cell.textContent).toBe('—');
      expect(cell.querySelector('.wr-split')).toBeNull();
    }
    expect(row(el, 'lead').querySelector('.wr-hba__checks .wr-split')).not.toBeNull();
  });

  it('header and rows keep the same columns, with the Checks column and without it', () => {
    const withChecks = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')])]), flagged: flagged([run('lead'), run('other')]) });
    const [head, ...body] = rowsOf(withChecks);
    expect([...head.children].map((c) => c.firstChild?.textContent)).toEqual(['Agent', 'Open problems', 'Checks', 'Flagged runs', 'Runs']);
    expect(body.length).toBe(2);
    for (const r of [head, ...body]) {
      expect(r.classList.contains('wr-hba__row--checks')).toBe(true);
      expect(r.children).toHaveLength(5);
    }
    // No health check result (the check is off): flags only, no Checks column on the header or any row.
    const flagsOnly = render({ state: 'unavailable', diagnosis: null, flagged: flagged([run('lead')]) });
    const [head2, ...body2] = rowsOf(flagsOnly);
    expect([...head2.children].map((c) => c.firstChild?.textContent)).toEqual(['Agent', 'Flagged for', 'Flagged runs', 'Runs']);
    for (const r of [head2, ...body2]) {
      expect(r.classList.contains('wr-hba__row--checks')).toBe(false);
      expect(r.classList.contains('wr-hba__row--noproblems')).toBe(true);
      expect(r.children).toHaveLength(4);
    }
    expect(flagsOnly.querySelector('.wr-hba__checks')).toBeNull();
    // Flagged runs not read (an engine without run flags): problems and checks only.
    const noFlags = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')])]), flagged: flagged(null) });
    for (const r of rowsOf(noFlags)) {
      expect(r.className).toContain('wr-hba__row--checks');
      expect(r.className).toContain('wr-hba__row--noflags');
      expect(r.children).toHaveLength(3);
    }
  });
});

describe('Agent health: the top line as a banner', () => {
  const top = (el: HTMLElement) => el.querySelector('.wr-hba__top')!;
  it('amber with the problem count, and the flagged runs beside it', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [finding('a')], 2, 1)]), flagged: flagged([run('lead'), run('other')]) });
    expect(top(el).className).toBe('wr-hba__top wr-hba__top--warn');
    expect(top(el).querySelector('.wr-banner--warn')).not.toBeNull();
    expect(top(el).querySelector('.wr-banner__body strong')!.textContent).toBe('1 problem in 3 checks');
    expect(top(el).querySelector('.wr-banner__actions')!.textContent).toBe('2 runs flagged in the last 7 days');
  });
  it('all clear: the calm banner, both lines, no table', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [], 3)]), flagged: flagged([]) });
    expect(top(el).className).toBe('wr-hba__top wr-hba__top--ok');
    expect(top(el).querySelector('.wr-banner--info')).not.toBeNull();
    expect(top(el).textContent).toBe('No issues in 3 checksNothing unusual in the last 7 days');
    expect(rowsOf(el)).toHaveLength(0);
  });
  it('no problems but flagged runs: amber for the flags', () => {
    const el = render({ state: 'ready', diagnosis: fleet([report('lead', [], 3)]), flagged: flagged([run('lead')]) });
    expect(top(el).className).toBe('wr-hba__top wr-hba__top--warn');
    expect(top(el).querySelector('.wr-banner__body strong')!.textContent).toBe('No issues in 3 checks');
    expect(top(el).querySelector('.wr-banner__actions')!.textContent).toBe('1 run flagged in the last 7 days');
  });
  it('a failed health read is said, never shown as all clear', () => {
    const el = render({ state: 'failed', diagnosis: null, flagged: flagged([]) });
    expect(top(el).className).toBe('wr-hba__top');
    expect(top(el).querySelector('.wr-banner__body strong')!.textContent).toBe(HEALTH_READ_FAILED);
  });
  it('before the first check: the check\'s own line; with flags only, the flags are the line', () => {
    const pending = render({ state: 'unavailable', diagnosis: null, line: { busy: true, error: false }, flagged: flagged([]) });
    expect(top(pending).className).toBe('wr-hba__top');
    expect(top(pending).querySelector('.wr-banner__body strong')!.textContent).toBe('Checking…');
    const flagsOnly = render({ state: 'unavailable', diagnosis: null, flagged: flagged([run('lead')]) });
    expect(top(flagsOnly).className).toBe('wr-hba__top wr-hba__top--warn');
    expect(top(flagsOnly).querySelector('.wr-banner__body')!.textContent).toBe('1 run flagged in the last 7 days');
    expect(top(flagsOnly).querySelector('.wr-banner__actions')).toBeNull();
  });
  it('nothing to say (the check is off and run flags aren\'t read): no card', () => {
    expect(render({ state: 'unavailable', diagnosis: null, flagged: flagged(null) }).innerHTML).toBe('');
  });
});

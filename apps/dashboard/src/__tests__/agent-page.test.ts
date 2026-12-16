// @vitest-environment happy-dom
// The agent page, chart-first (Dashboard UX spec C5): the helpers behind its
// charts, and the parts of the page that are new: the tiles and their Table
// views, the health strip, the rows one click away.
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FleetDiagnosis, RunSummary } from '@/lib/whiteroom/types';
import type { HealthHistoryEvent } from '@/lib/whiteroom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { dayCovered, healthMarks, historyStrip, historyTone, lastDays, latestHistoryDay, neverCalled, runBars, runDaysState, runsOnDay, runsRowSummary, setupSummary } = await import('@/lib/agent-page');
const { AgentWeekCard } = await import('@/components/agent/AgentWeekCard');
const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { AgentIdentityView, identitySummary } = await import('@/components/identity/IdentityMix');
const { HealthStrip } = await import('@/components/agent/HealthStrip');
const { RecentRuns } = await import('@/components/agent/RecentRuns');
const { contactNow } = await import('@/components/identity/AgentContactPanel');
const { localDay } = await import('@/lib/runs');

const NOW = new Date(2026, 11, 6, 15).getTime();
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const run = (shift: number, at: number): RunSummary => ({ runId: `a~${shift}`, agentId: 'a', shift, startedAt: new Date(at).toISOString(), endedAt: new Date(at + 60_000).toISOString(), lengthSeconds: 60, calls: 1, failedCalls: 0, blockedCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 1, checked: 1 }, flags: [] } as RunSummary);

describe('runs per day', () => {
  it('covers the viewer’s last 7 days, zero where the engine listed none', () => {
    const days = lastDays(7, NOW);
    expect(days).toHaveLength(7);
    expect(days[6]).toBe(localDay(NOW));
    const s = runDaysState({ fleetId: 'f', days: [{ day: days[2], runs: 5, flagged: 2 }, { day: days[6], runs: 1, flagged: 0 }] }, NOW);
    expect(s).toMatchObject({ kind: 'ok', flaggedKnown: true });
    if (s.kind !== 'ok') throw new Error('unreachable');
    expect(s.days.map((d) => d.runs)).toEqual([0, 0, 5, 0, 0, 0, 1]);
    const bars = runBars(s.days, true, NOW);
    expect(bars[2]).toMatchObject({ key: days[2], value: 5, foot: 2 });
    // A short weekday under the bar; the hover keeps the whole date.
    expect(bars[6].tick).toMatch(/^[A-Z][a-z]{2}$/);
    expect(bars[6].label).toMatch(/^Today · /);
  });

  it('draws no flagged foot when the engine doesn’t count flags, and says when it has no run_days', () => {
    const old = runDaysState({ fleetId: 'f', days: [{ day: localDay(NOW), runs: 3 }] }, NOW);
    expect(old).toMatchObject({ kind: 'ok', flaggedKnown: false });
    if (old.kind === 'ok') expect(runBars(old.days, false, NOW)[6].foot).toBeUndefined();
    expect(runDaysState({ fleetId: 'f', days: [{ day: localDay(NOW), runs: 3, flagged: 1 }], flaggedUnavailable: true }, NOW)).toMatchObject({ flaggedKnown: false });
    expect(runDaysState({ unsupported: true })).toEqual({ kind: 'unsupported' });
  });

  it('reuses the runs on the page for a day only when they hold all of that day’s runs', () => {
    const today = localDay(NOW);
    const loaded = [run(9, NOW), run(8, NOW - 3_600_000), run(7, NOW - 2 * 86_400_000)];
    expect(runsOnDay(loaded, today).map((r) => r.shift)).toEqual([9, 8]);
    expect(dayCovered(loaded, today, 2)).toBe(true);
    expect(dayCovered(loaded, today, 3)).toBe(false);
  });
});

describe('health marks and history strip', () => {
  const d = {
    checkedAt: new Date(NOW).toISOString(), reports: [{ agentId: 'a',
      findings: [{ detector: 'review_tool_loops', status: 'open' }, { detector: 'review_bad_endings', status: 'snoozed' }],
      clear: [{ detector: 'review_tool_errors', note: null }], notMeasured: [{ detector: 'review_long_context', code: 'x', reason: 'y' }] }],
  } as unknown as FleetDiagnosis;

  it('gives one mark per check, problems first', () => {
    expect(healthMarks(d, 'a').map((m) => [m.name, m.word])).toEqual([
      ['Repeating the same call', 'Problem'], ['A tool keeps failing', 'Passed'], ['More trouble on long tasks', 'Needs more data'], ['Runs ending badly', 'Snoozed'],
    ]);
    expect(healthMarks(d, 'other')).toEqual([]);
    expect(healthMarks(null, 'a')).toEqual([]);
  });

  it('draws the marks as one tab stop, and lists them in Table view', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(HealthStrip, { fleetId: 'f', agentId: 'a', preview: [], line: { tone: 'warn', text: '1 problem: Repeating the same call', checked: '2 hours ago' }, marks: healthMarks(d, 'a'), open: ['review_tool_loops'] })); });
    expect(el.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(el.querySelectorAll('[role="group"] > span[data-result]')).toHaveLength(4);
    expect(el.querySelector('a[href="/performance#agent-health-heading"]')?.textContent).toBe('Details on Performance and Cost →');
    await act(async () => { (el.querySelector('button[aria-label="Table view: Health"]') as HTMLButtonElement).click(); });
    expect([...el.querySelectorAll('[data-check]')].map((r) => r.textContent)).toEqual(['ProblemRepeating the same call', 'PassedA tool keeps failing', 'Needs more dataMore trouble on long tasks', 'SnoozedRuns ending badly']);
    expect(el.textContent).toContain('Checked2 hours ago');
    expect(el.querySelector('a[href="/performance#agent-health-heading"]')).not.toBeNull();
    root.unmount();
  });

  it('marks a day amber when a problem was found, green when one cleared, else neutral', () => {
    const ev = (hoursAgo: number, event: HealthHistoryEvent['event']): HealthHistoryEvent => ({ agentId: 'a', detector: 'review_tool_loops', event, actor: null, at: new Date(NOW - hoursAgo * 3_600_000).toISOString() });
    expect(historyTone([ev(0, 'alert_sent'), ev(0, 'opened')])).toBe('warn');
    expect(historyTone([ev(0, 'marked_fixed')])).toBe('ok');
    expect(historyTone([ev(0, 'snoozed')])).toBe('neutral');
    const cells = historyStrip([ev(1, 'resolved'), ev(49, 'opened'), ev(40 * 24, 'opened')], 30, NOW);
    expect(cells).toHaveLength(30);
    expect(cells.filter((c) => c.tone).map((c) => c.tone)).toEqual(['warn', 'ok']);
    expect(latestHistoryDay(cells)).toBe(localDay(NOW));
    expect(latestHistoryDay(historyStrip([], 30, NOW))).toBeNull();
  });
});

describe('the four tiles', () => {
  const preview = { input: 412_000, saved: 225_800, rules: { blocks: 2, wouldBlocks: 58 }, score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 } };
  const days = lastDays(7);
  const week = { runs: { kind: 'ok' as const, runs: [] }, days: { kind: 'ok' as const, flaggedKnown: true, days: days.map((day, i) => ({ day, runs: [3, 2, 5, 4, 6, 0, 2][i], flagged: i === 4 ? 2 : 0 })) } };

  it('prints one number a tile, with a small chart, and Jobs as a % on the Runs tile (amber at a fifth failed)', () => {
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 36, failure: 14 }, ...week }));
    const t = text(html);
    expect(t).toContain('Input saved 35% Without · with WhiteRoom');
    expect(html).toContain('aria-label="Input in the last 7 days. Input without WhiteRoom, est. 638K. With WhiteRoom 412K, 226K less (35%)."');
    expect(t).toContain('Control activity 2 blocked');
    expect(html).toContain('aria-label="Control activity, last 7 days: Rule acted 2 (3%), Would have acted (Watch) 58 (97%)"');
    expect(t).toContain('Runs 22 runs');
    expect(html.match(/class="wr-bars__col/g)).toHaveLength(7);
    expect(t).toContain('72% of reported jobs succeeded');
    expect(html).toMatch(/data-tone="warn"[^>]*>72%/);
    expect(html).toContain('title="36 of 50 jobs succeeded · last 7 days · reported by your system"');
    // Two input bars and the two scored parts; Cost, not scored, is an empty outline.
    expect((html.match(/role="meter"/g) ?? []).length).toBe(4);
    const ok = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 }, ...week }));
    expect(ok).toMatch(/data-tone="ok"[^>]*>84%/);
    // Nothing reported: no jobs line.
    expect(text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, ...week })))).not.toContain('jobs');
  });

  it('an agent that has never made a call says so in every tile, with no chart and no Table view', () => {
    const none = { runs: { kind: 'ok' as const, runs: [] }, days: { kind: 'ok' as const, flaggedKnown: true, days: days.map((day) => ({ day, runs: 0, flagged: 0 })) } };
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: { input: 0, saved: 0, rules: { blocks: 0, wouldBlocks: 0 } }, ...none, neverCalled: true }));
    expect(text(html)).toBe(' Last 7 days Input saved No calls yet Score No calls yet Control activity No calls yet Runs No calls yet ');
    expect(html).not.toContain('Table view');
    expect(html).not.toContain('wr-chart');
    expect(html).not.toMatch(/\bNew\b/);
  });

  it('an established agent with a quiet week shows the week’s zeros, keeps jobs and Table view, and says no calls in the last 7 days', () => {
    const none = { runs: { kind: 'ok' as const, runs: [] }, days: { kind: 'ok' as const, flaggedKnown: true, days: days.map((day) => ({ day, runs: 0, flagged: 0 })) } };
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: { input: 0, saved: 0, rules: { blocks: 0, wouldBlocks: 0 } }, ...none, jobs: { success: 5, failure: 0 } }));
    expect(text(html)).toBe(' No calls in the last 7 days Input saved 0 Score — Control activity 0 caught Runs 0 runs 100% of reported jobs succeeded ');
    expect(html).not.toContain('No calls yet');
    expect(html).toContain('aria-label="Table view: Runs"');
    expect(html).toContain('aria-label="Table view: Input saved"');
  });

  it('without day counts the Runs tile has no bars: it counts the runs listed, or says the runs couldn’t load; jobs stay', () => {
    const runs = { kind: 'ok' as const, runs: [run(2, NOW), run(1, NOW - 3_600_000)] };
    const old = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 }, runs, days: { kind: 'unsupported' } }));
    expect(text(old)).toContain('Runs 2 newest runs 84% of reported jobs succeeded');
    expect(old).not.toContain('wr-bars');
    const failedDays = text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, runs, days: { kind: 'failed' } })));
    expect(failedDays).toContain('Runs 2 newest runs Couldn’t load runs per day.');
    const failed = text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 }, runs: { kind: 'failed' }, days: { kind: 'failed' } })));
    expect(failed).toContain('Runs Couldn’t load recent runs. Reload to try again. 84% of reported jobs succeeded');
    expect(failed).not.toContain('runs per day');
  });

  it('each Table view lists the figures behind its tile; the score table opens under the tiles from a real button', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const onPickDay = vi.fn();
    await act(async () => { root.render(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 }, ...week, onPickDay })); });
    const button = (re: RegExp) => [...el.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as HTMLButtonElement;
    const how = button(/How is the score/);
    expect(how.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(how.getAttribute('aria-controls')!)?.hidden).toBe(true);
    await act(async () => { how.click(); });
    expect(how.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(how.getAttribute('aria-controls')!)?.hidden).toBe(false);
    // "Last 7 days" once, over the tiles; each Table view says the period too.
    expect(el.querySelector('[data-c5="tiles"]')!.previousElementSibling?.textContent).toBe('Last 7 days');
    // Tab stops in the tiles: a Table view each, the score parts, "How is the score worked out?", the rule caption (one link) and the runs bars.
    // The input bars and the rule bar are hover only: their figures are in their names, captions and Table views.
    const stops = [...el.querySelectorAll<HTMLElement>('[data-c5="tiles"] [tabindex="0"], [data-c5="tiles"] a, [data-c5="tiles"] button')];
    expect(stops).toHaveLength(4 + 1 + 1 + 1 + 1);
    expect(el.querySelectorAll('[data-c5="tiles"] [role="group"][tabindex="0"]')).toHaveLength(2);
    expect([...el.querySelectorAll('[data-c5="tiles"] a')].map((a) => a.textContent)).toEqual(['2 blocked · 58 would have acted']);
    // Picking a day's bar hands the day to the page.
    await act(async () => { (el.querySelectorAll('.wr-bars__col')[4] as HTMLElement).click(); });
    expect(onPickDay).toHaveBeenCalledWith(days[4]);
    const rows = async (name: string) => {
      await act(async () => { (el.querySelector(`button[aria-label="Table view: ${name}"]`) as HTMLButtonElement).click(); });
      const back = el.querySelector(`button[aria-label="Chart view: ${name}"]`) as HTMLButtonElement;
      expect(back.getAttribute('aria-pressed')).toBe('true');
      // The keyboard stays on the button.
      expect(document.activeElement).toBe(back);
      return [...back.closest('section')!.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent));
    };
    expect(await rows('Input saved')).toEqual([['Input without WhiteRoom, est.', '638K'], ['With WhiteRoom', '412K'], ['Saved', '226K less (35%)']]);
    expect(el.querySelector('[data-c5="tiles"] caption')?.textContent).toBe('Input saved, Last 7 days');
    expect(await rows('Score')).toEqual([['Score, out of 10', '8'], ['Clean calls', '10 of 10'], ['Speed', '5.7 of 10'], ['Cost', 'not scored']]);
    expect(await rows('Control activity')).toEqual([['Blocked', '2'], ['Would have acted', '58']]);
    const runRows = await rows('Runs');
    expect(runRows).toHaveLength(9);
    expect(runRows[4][1]).toBe('6 · 2 flagged');
    expect(runRows.slice(7)).toEqual([['Jobs succeeded, reported by your system', '42 of 50 (84%)'], ['Jobs failed', '8']]);
    // Table view keeps the Audit link on the rule figures, and the score's button, still open.
    expect([...el.querySelectorAll('a[href="/runs?agent=a&show=rules"]')].map((a) => a.textContent)).toEqual(['2', '58']);
    expect(button(/How is the score/).getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('= 7.85 → 8');
    root.unmount();
  });
});

describe('one click away', () => {
  const lines = [{ words: 'Own key', calls: 96, percent: 96 }, { words: 'Shared key, name sent by the agent', calls: 4, percent: 4 }];

  it('How it connects is closed, says the main way, and opens to one split bar with each share printed', async () => {
    expect(identitySummary({ kind: 'ok', lines })).toBe('Own key 96% · 1 more');
    expect(identitySummary({ kind: 'ok', lines: lines.slice(0, 1) })).toBe('Own key 96%');
    expect(identitySummary({ kind: 'ok', lines: [] })).toBe('No calls in the last 7 days.');
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(AgentIdentityView, { state: { kind: 'ok', lines } })); });
    const row = el.querySelector('h2 > button') as HTMLButtonElement;
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(row.getAttribute('aria-controls')!)?.hidden).toBe(true);
    await act(async () => { row.click(); });
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.wr-split')?.getAttribute('aria-label')).toBe('How its calls were identified, last 7 days: Own key 96 calls (96%), Shared key, name sent by the agent 4 calls (4%)');
    expect(el.textContent).toContain('Own key 96%');
    // One share everywhere: 16 of 412 calls prints 3% (rounded down, as the list has always said), and the bar says the same.
    const odd = [{ words: 'Own key', calls: 396, percent: 96 }, { words: 'Shared key', calls: 16, percent: 3 }];
    await act(async () => { root.render(h(AgentIdentityView, { state: { kind: 'ok', lines: odd } })); });
    expect(el.querySelector('.wr-split')?.getAttribute('aria-label')).toContain('Shared key 16 calls (3%)');
    expect(el.textContent).toContain('Shared key 3%');
    // Table view and back: the keyboard stays on the button.
    const tv = () => [...el.querySelectorAll('button')].find((b) => /^(Table|Chart) view$/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => { tv().click(); });
    expect(tv().textContent).toBe('Chart view');
    expect(document.activeElement).toBe(tv());
    root.unmount();
  });

  it('Setup says each value, turns amber when Cost isn’t scored for want of a task type, and leaves out what the viewer can’t see', () => {
    const entry = { v: 1 as const, agentId: 'a', status: 'in_use' as const, useCase: '', area: null, consumerImpact: null, financialImpact: null, decisionRole: null, riskRating: 'medium' as const, lastTested: null, evidence: [], tools: [] };
    // "Lead intake · You, the owner · Task type lead intake": a filled-in register adds nothing.
    expect(setupSummary({ name: 'Lead intake', contact: 'You, the owner', taskType: 'lead intake', costNotScored: false, register: { entry, updatedAt: '2026-12-01T00:00:00Z' } })).toEqual([
      { label: '', value: 'Lead intake' }, { label: '', value: 'You, the owner' }, { label: 'Task type', value: 'lead intake' },
    ]);
    expect(setupSummary({ name: null, taskType: null, costNotScored: true, register: { entry: null, updatedAt: null } })).toEqual([
      { label: '', value: 'No name' }, { label: 'Task type', value: 'not set, so Cost is not scored', warn: true }, { label: 'Register', value: 'not filled in', warn: true },
    ]);
    expect(setupSummary({ taskType: '', costNotScored: false, register: 'error' })).toEqual([{ label: 'Task type', value: 'not set', warn: true }, { label: 'Register', value: 'couldn’t load' }]);
    const owner = { userId: 'u1', email: 'o@example.com', name: 'Owner' };
    expect(contactNow({ ok: true, contact: null, candidates: [owner] })).toBe('You, the owner');
    expect(contactNow({ ok: true, contact: { userId: 'u2', email: 'm@example.com', name: 'Mo' }, candidates: [owner] })).toBe('Mo (m@example.com)');
    expect(contactNow({ ok: false, error: 'x' })).toBeUndefined();
  });

  it('Recent runs says the newest run, amber when it had any rule activity', () => {
    const flagged = { ...run(41, NOW), flags: [{ kind: 'repeat_calls', tool: 'search', count: 6 }] } as unknown as RunSummary;
    const watch = { ...run(41, NOW), wouldActCalls: 6 } as RunSummary;
    // A Watch rule that would have acted, or a block, is rule activity too: amber.
    expect(runsRowSummary({ kind: 'ok', runs: [watch, run(40, NOW - 3_600_000)] })).toEqual({ text: expect.stringMatching(/^⚠ Last run #41 · .+ · 6 would have acted$/), warn: true });
    expect(runsRowSummary({ kind: 'ok', runs: [{ ...run(41, NOW), blockedCalls: 2 } as RunSummary] })).toEqual({ text: expect.stringMatching(/^⚠ Last run #41 · .+ · Blocked 2 calls$/), warn: true });
    expect(runsRowSummary({ kind: 'ok', runs: [{ ...run(41, NOW), failedCalls: 2 } as RunSummary] }).warn).toBe(false);
    expect(runsRowSummary({ kind: 'ok', runs: [run(40, NOW)] })).toEqual({ text: expect.stringMatching(/^Last run #40 · [^·]+$/), warn: false });
    const f = runsRowSummary({ kind: 'ok', runs: [flagged] });
    expect(f.warn).toBe(true);
    expect(f.text).toMatch(/^⚠ Last run #41 · /);
    expect(runsRowSummary({ kind: 'ok', runs: [] })).toEqual({ text: 'No runs in the last 7 days', warn: false });
    expect(runsRowSummary({ kind: 'failed' })).toEqual({ text: 'Couldn’t load', warn: false });
    expect(runsRowSummary({ kind: 'unsupported' }).text).toBe('Not available yet');
  });

  it('Recent runs starts open and the other five rows closed for every agent, a new one included; Setup is amber (and closed) when Cost isn’t scored for want of a task type', async () => {
    const mount = async (agent: Record<string, unknown>) => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => { root.render(h(AgentDetail, { fleetId: 'f', agentId: 'lead-agent', from: 'home', preview: { agent: { agentId: 'lead-agent', ...agent } as never, entries: [], rules: [], identity: [], week: { score: { agentId: 'lead-agent', calls: 9, completeRate: 100, costDiligence: null, speedScore: 50, score: 8 } } } })); });
      const row = (name: string) => [...el.querySelectorAll('h2 > button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement;
      return { el, root, row };
    };
    const seen = await mount({ status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } });
    // In this order, each a real button; only Recent runs, the page's main job, open.
    expect([...seen.el.querySelectorAll('h2 > button')].map((b) => [b.querySelector('span:nth-child(2)')?.textContent, b.getAttribute('aria-expanded')])).toEqual([
      ['Recent runs', 'true'], ['Now', 'false'], ['Rules on this agent', 'false'], ['Setup', 'false'], ['How it connects', 'false'], ['Recent activity', 'false'],
    ]);
    expect(seen.row('Rules on this agent').textContent).toContain('No rules are on');
    expect(seen.row('Setup').textContent).toContain('Task type not set, so Cost is not scored');
    expect(seen.row('Setup').closest('section')?.getAttribute('data-tone')).toBe('warn');
    expect(seen.row('Recent activity').textContent).toContain('Nothing yet for this agent.');
    // A row opens and closes from its button, and its body is the panel the button names.
    const runsPanel = () => document.getElementById(seen.row('Recent runs').getAttribute('aria-controls')!)!;
    expect(runsPanel().hidden).toBe(false);
    await act(async () => { seen.row('Recent runs').click(); });
    expect(runsPanel().hidden).toBe(true);
    for (const name of ['Now', 'Rules on this agent', 'Recent activity']) {
      const panel = () => document.getElementById(seen.row(name).getAttribute('aria-controls')!)!;
      expect(panel().hidden).toBe(true);
      await act(async () => { seen.row(name).click(); });
      expect(seen.row(name).getAttribute('aria-expanded')).toBe('true');
      expect(panel().hidden).toBe(false);
      await act(async () => { seen.row(name).click(); });
      expect(panel().hidden).toBe(true);
    }
    // "Set a task type" in the score table opens Setup.
    await act(async () => { ([...seen.el.querySelectorAll('button')].find((b) => b.textContent === 'Set a task type') as HTMLButtonElement).click(); });
    expect(seen.row('Setup').getAttribute('aria-expanded')).toBe('true');
    seen.root.unmount();
    const fresh = await mount({ status: 'idle', govV1: true, currentShift: null });
    expect([...fresh.el.querySelectorAll('h2 > button')].map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    expect(fresh.row('Setup').textContent).toContain('Task type not set');
    expect(fresh.row('Setup').closest('section')?.getAttribute('data-tone')).toBe('warn');
    expect(fresh.row('Now').textContent).toContain('No runs yet.');
    expect(fresh.el.textContent).not.toMatch(/\bNew\b/);
    fresh.root.unmount();
  });

  it('picking a day on the Runs tile opens Recent runs on that day', async () => {
    const days = lastDays(7);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(h(AgentDetail, { fleetId: 'f', agentId: 'a', from: 'home', preview: {
        agent: { agentId: 'a', status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } } as never, entries: [], rules: [],
        week: { input: 10, saved: 10 }, runs: [run(2, Date.now()), run(1, Date.now() - 60_000)],
        runDays: { kind: 'ok', flaggedKnown: true, days: days.map((day, i) => ({ day, runs: i === 6 ? 2 : 0, flagged: 0 })) },
      } }));
    });
    const row = el.querySelector('#agent-runs-button') as HTMLButtonElement;
    // Open on arrival; closed by the viewer, a day's bar opens it again on that day.
    expect(row.getAttribute('aria-expanded')).toBe('true');
    await act(async () => { row.click(); });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { (el.querySelectorAll('[data-c5="tiles"] .wr-bars__col')[6] as HTMLElement).click(); });
    expect(row.getAttribute('aria-expanded')).toBe('true');
    const body = document.getElementById('agent-runs-panel')!;
    expect(body.querySelector('.wr-bars__col.is-selected')).toBe(body.querySelectorAll('.wr-bars__col')[6]);
    expect(el.querySelector('[data-c5="tiles"] .wr-bars__col.is-selected')).not.toBeNull();
    expect(body.textContent).toContain('This day in Audit →');
    expect(body.querySelectorAll('a.wr-agent-run')).toHaveLength(2);
    root.unmount();
  });
});

function RunsHost(props: Omit<Parameters<typeof RecentRuns>[0], 'picked' | 'onPick'>) {
  const [picked, setPicked] = useState<string | null>(null);
  return h(RecentRuns, { ...props, picked, onPick: setPicked });
}

describe('Recent runs, a picked day', () => {
  it('reads the day once, and again when that day’s count changes', async () => {
    const days = lastDays(7);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const loadDay = vi.fn(async (d: string) => [run(3, new Date(`${d}T12:00:00`).getTime()), run(2, new Date(`${d}T11:00:00`).getTime()), run(1, new Date(`${d}T10:00:00`).getTime())]);
    const draw = (n: number) => act(async () => {
      root.render(h(RunsHost, { agentId: 'a', state: { kind: 'ok', runs: [] }, days: { kind: 'ok', flaggedKnown: true, days: days.map((day, i) => ({ day, runs: i === 3 ? n : 1, flagged: 0 })) }, loadDay }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await draw(2);
    expect(loadDay).not.toHaveBeenCalled();
    await act(async () => { (el.querySelectorAll('.wr-bars__col')[3] as HTMLElement).click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(loadDay).toHaveBeenCalledTimes(1);
    expect(loadDay).toHaveBeenCalledWith(days[3]);
    // The same counts again: no new read.
    await draw(2);
    expect(loadDay).toHaveBeenCalledTimes(1);
    // A run was added to that day: read again, the rows staying on screen meanwhile.
    await draw(3);
    expect(loadDay).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('a.wr-agent-run')).toHaveLength(3);
    // The picked day's label is marked for the bold style, and a day with no runs says so.
    expect(el.querySelector('[data-picked]')?.getAttribute('data-picked')).toBe('3');
    root.unmount();
  });

  it('a day with no runs says so, and a failed day read says where to find them', async () => {
    const days = lastDays(7);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(h(RunsHost, { agentId: 'a', state: { kind: 'ok', runs: [] }, days: { kind: 'ok', flaggedKnown: true, days: days.map((day, i) => ({ day, runs: i === 0 ? 0 : 2, flagged: 0 })) }, loadDay: async () => { throw new Error('down'); } }));
    });
    const pick = (i: number) => act(async () => { (el.querySelectorAll('.wr-bars__col')[i] as HTMLElement).click(); for (let k = 0; k < 6; k++) await Promise.resolve(); });
    await pick(0);
    expect(el.textContent).toContain('No runs on this day.');
    await pick(2);
    expect(el.textContent).toContain('Couldn’t load this day’s runs. This day in Audit has them.');
    expect(el.textContent).toContain('⚠ Flagged');
    root.unmount();
  });
});

describe('neverCalled', () => {
  it('is true only for an agent with no lifetime calls and no run number', () => {
    expect(neverCalled({ watchNumber: 0, tasksCompleted: 0, currentShift: null })).toBe(true);
    expect(neverCalled({ lifetime: { tokensUsed: 0, tasksCompleted: 0, minutesWorked: 0 } })).toBe(true);
    // Quiet this week, but it has worked before.
    expect(neverCalled({ lifetime: { tokensUsed: 4_000, tasksCompleted: 3, minutesWorked: 9 } })).toBe(false);
    expect(neverCalled({ watchNumber: 12 })).toBe(false);
    expect(neverCalled({ lastShift: { watchNumber: 3, tasksCompleted: 1, tokensUsed: 10, minutesWorked: 1 } })).toBe(false);
  });
});

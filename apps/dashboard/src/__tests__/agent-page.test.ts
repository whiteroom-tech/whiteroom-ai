// @vitest-environment happy-dom
// The agent page, chart-first (Dashboard UX spec C5): the helpers behind its
// charts, and the parts of the page that are new: Table views, the Jobs bar,
// the rows one click away.
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FleetDiagnosis, RunSummary } from '@/lib/whiteroom/types';
import type { HealthHistoryEvent } from '@/lib/whiteroom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { dayCovered, healthMarks, historyStrip, historyTone, lastDays, latestHistoryDay, latestRunDay, runBars, runDaysState, runsOnDay, setupSummary } = await import('@/lib/agent-page');
const { AgentWeekCard } = await import('@/components/agent/AgentWeekCard');
const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { AgentIdentityView, identitySummary } = await import('@/components/identity/IdentityMix');
const { HealthCheckLine } = await import('@/components/agent/HealthCheckLine');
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
    expect(latestRunDay(s.days)).toBe(days[6]);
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
    expect(latestRunDay([{ day: 'x', runs: 0 }])).toBeNull();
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
    await act(async () => { root.render(h(HealthCheckLine, { line: { tone: 'warn', text: '1 problem: Repeating the same call · checked 2 hours ago' }, marks: healthMarks(d, 'a') })); });
    expect(el.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(el.querySelectorAll('[role="group"] > span[data-result]')).toHaveLength(4);
    expect(el.querySelector('a[href="/performance#agent-health-heading"]')?.textContent).toBe('Details on Performance and Cost →');
    await act(async () => { ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Table view') as HTMLButtonElement).click(); });
    expect([...el.querySelectorAll('tr')].map((r) => r.textContent)).toEqual(['Repeating the same callProblem', 'A tool keeps failingPassed', 'More trouble on long tasksNeeds more data', 'Runs ending badlySnoozed']);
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

describe('Last 7 days, as charts', () => {
  const preview = { input: 412_000, saved: 225_800, rules: { blocks: 2, wouldBlocks: 58 }, score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 } };

  it('draws each figure as a bar with the figure printed, and Jobs with its % (amber at a fifth failed)', () => {
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 36, failure: 14 } }));
    const t = text(html);
    expect(t).toContain('Input without WhiteRoom, est. 638K');
    expect(t).toContain('With WhiteRoom 412K 226K less (35%)');
    expect(t).toContain('Jobs · reported by your system 72% succeeded');
    expect(html).toMatch(/data-tone="warn"[^>]*>72%/);
    expect(html).toContain('aria-label="Jobs, last 7 days, reported by your system: Succeeded 36 (72%), Failed 14 (28%)"');
    expect(html).toContain('aria-label="Rule activity, last 7 days: Rule acted 2 (3%), Would have acted (Watch) 58 (97%)"');
    expect((html.match(/role="meter"/g) ?? []).length).toBe(4);
    const ok = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 } }));
    expect(ok).toMatch(/data-tone="ok"[^>]*>84%/);
    // Nothing reported: no Jobs bar.
    expect(text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview })))).not.toContain('Jobs');
  });

  it('Table view lists every figure the card draws, and the score table opens from a real button', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview, jobs: { success: 42, failure: 8 } })); });
    const button = (re: RegExp) => [...el.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as HTMLButtonElement;
    const how = button(/How is the score/);
    expect(how.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(how.getAttribute('aria-controls')!)?.hidden).toBe(true);
    await act(async () => { how.click(); });
    expect(how.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(how.getAttribute('aria-controls')!)?.hidden).toBe(false);
    await act(async () => { button(/^Table view$/).click(); });
    expect([...el.querySelectorAll('table')[0].querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['Input without WhiteRoom, est.', '638K'], ['Input with WhiteRoom', '412K · 226K less (35%)'],
      ['Jobs succeeded, reported by your system', '42 of 50 (84%)'], ['Jobs failed', '8'],
      ['Rule activity: blocked', '2'], ['Rule activity: would have acted', '58'],
      ['Score, out of 10', '8'], ['Clean calls', '10 of 10'], ['Speed', '5.7 of 10'], ['Cost', 'not scored'],
    ]);
    expect(button(/^Chart view$/).getAttribute('aria-pressed')).toBe('true');
    // The keyboard stays on the button, which moved with the view.
    expect(document.activeElement).toBe(button(/^Chart view$/));
    // Table view keeps the Audit link on the rule figures and the score's row, still open.
    expect([...el.querySelectorAll('a[href="/runs?agent=a&show=rules"]')].map((a) => a.textContent)).toEqual(['2', '58']);
    expect(button(/How is the score/).getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('= 7.85 → 8');
    root.unmount();
  });
});

describe('one click away', () => {
  const lines = [{ words: 'Own key', calls: 96, percent: 96 }, { words: 'Shared key, name sent by the agent', calls: 4, percent: 4 }];

  it('How it connects is closed, says the main way, and opens to one split bar with each share printed', async () => {
    expect(identitySummary({ kind: 'ok', lines })).toBe('Own key 96% · 1 more · last 7 days');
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
    expect(setupSummary({ name: 'Lead intake', contact: 'You, the owner', taskType: 'lead intake', costNotScored: false, register: { entry, updatedAt: '2026-12-01T00:00:00Z' } }, () => 'Dec 1')).toEqual([
      { label: 'Name', value: 'Lead intake' }, { label: 'Contact', value: 'You, the owner' }, { label: 'Task type', value: 'lead intake' }, { label: 'Register', value: 'In use · Medium risk · last saved Dec 1' },
    ]);
    expect(setupSummary({ name: null, taskType: null, costNotScored: true, register: { entry: null, updatedAt: null } })).toEqual([
      { label: 'Name', value: 'not set' }, { label: 'Task type', value: 'not set, so Cost is not scored', warn: true }, { label: 'Register', value: 'not filled in', warn: true },
    ]);
    expect(setupSummary({ taskType: '', costNotScored: false, register: 'error' })).toEqual([{ label: 'Task type', value: 'not set', warn: true }, { label: 'Register', value: 'couldn’t load' }]);
    const owner = { userId: 'u1', email: 'o@example.com', name: 'Owner' };
    expect(contactNow({ ok: true, contact: null, candidates: [owner] })).toBe('You, the owner');
    expect(contactNow({ ok: true, contact: { userId: 'u2', email: 'm@example.com', name: 'Mo' }, candidates: [owner] })).toBe('Mo (m@example.com)');
    expect(contactNow({ ok: false, error: 'x' })).toBeUndefined();
  });

  it('the page keeps Setup closed for every agent, a new one included, amber while Task type is missing; Recent activity is closed', async () => {
    const mount = async (agent: Record<string, unknown>) => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => { root.render(h(AgentDetail, { fleetId: 'f', agentId: 'lead-agent', from: 'home', preview: { agent: { agentId: 'lead-agent', ...agent } as never, entries: [], rules: [], week: { score: { agentId: 'lead-agent', calls: 9, completeRate: 100, costDiligence: null, speedScore: 50, score: 8 } } } })); });
      const row = (name: string) => [...el.querySelectorAll('h2 > button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement;
      return { el, root, row };
    };
    const seen = await mount({ status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } });
    expect(seen.row('Setup').getAttribute('aria-expanded')).toBe('false');
    expect(seen.row('Setup').textContent).toContain('Task type not set, so Cost is not scored');
    expect(seen.row('Setup').closest('section')?.getAttribute('data-tone')).toBe('warn');
    expect(seen.row('Recent activity').getAttribute('aria-expanded')).toBe('false');
    expect(seen.row('Recent activity').textContent).toContain('Nothing yet for this agent.');
    // "Set a task type" in the score table opens Setup.
    await act(async () => { ([...seen.el.querySelectorAll('button')].find((b) => b.textContent === 'Set a task type') as HTMLButtonElement).click(); });
    expect(seen.row('Setup').getAttribute('aria-expanded')).toBe('true');
    seen.root.unmount();
    const fresh = await mount({ status: 'idle', govV1: true, currentShift: null });
    expect(fresh.row('Setup').getAttribute('aria-expanded')).toBe('false');
    expect(fresh.row('Setup').textContent).toContain('Task type not set');
    expect(fresh.row('Setup').closest('section')?.getAttribute('data-tone')).toBe('warn');
    expect(fresh.el.textContent).toContain('No runs yet.');
    expect(fresh.el.textContent).not.toMatch(/\bNew\b/);
    fresh.root.unmount();
  });
});

describe('Recent runs, a picked day', () => {
  it('reads the day once, and again when that day’s count changes', async () => {
    const { RecentRuns } = await import('@/components/agent/RecentRuns');
    const days = lastDays(7);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    const loadDay = vi.fn(async (d: string) => [run(3, new Date(`${d}T12:00:00`).getTime()), run(2, new Date(`${d}T11:00:00`).getTime()), run(1, new Date(`${d}T10:00:00`).getTime())]);
    const draw = (n: number) => act(async () => {
      root.render(h(RecentRuns, { agentId: 'a', state: { kind: 'ok', runs: [] }, days: { kind: 'ok', flaggedKnown: true, days: days.map((day, i) => ({ day, runs: i === 3 ? n : 1, flagged: 0 })) }, loadDay }));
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
    expect(el.querySelector('section')?.getAttribute('data-picked')).toBe('3');
    root.unmount();
  });

  it('a day with no runs says so, and a failed day read says where to find them', async () => {
    const { RecentRuns } = await import('@/components/agent/RecentRuns');
    const days = lastDays(7);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(h(RecentRuns, { agentId: 'a', state: { kind: 'ok', runs: [] }, days: { kind: 'ok', flaggedKnown: true, days: days.map((day, i) => ({ day, runs: i === 0 ? 0 : 2, flagged: 0 })) }, loadDay: async () => { throw new Error('down'); } }));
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

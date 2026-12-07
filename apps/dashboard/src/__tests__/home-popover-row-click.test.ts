// @vitest-environment happy-dom
// Overview's table: a row opens its agent on a click, but not on a click inside the compliance mark's popover.
// The popover is drawn outside the table, yet React hands its clicks to the row all the same.
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push }) }));
vi.mock('next/link', () => ({ default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => h('a', props) }));
vi.mock('@/components/home/AgentActions', () => ({ AgentActions: () => null }));

const { HomeView } = await import('@/components/home/HomeContent');
const { sampleReadiness } = await import('@/app/dev/home/readiness-sample');
type FleetReport = import('@/lib/whiteroom/types').FleetReport;
type AgentInfo = import('@/lib/whiteroom/types').AgentInfo;

const IDS = ['agent-01', 'agent-02'];
const agents: AgentInfo[] = IDS.map((agentId) => ({ agentId, status: 'idle', currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 0, minutesWorked: 0 } }));
const report: FleetReport = {
  fleetId: 'sample-fleet', agentCount: IDS.length, holds: {}, govV1: true, agentDetails: agents,
  status: { working: [], resting: [], idle: IDS, handover_out: [] },
  totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
  energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: '$0', estimatedEnergySaved: '0 kWh', formula: '' },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
};
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

describe('Overview table: the compliance mark’s popover', () => {
  it('a click on the popover’s words stays on the page; a click on the row’s own cell still opens the agent', async () => {
    const shell = document.createElement('div');
    shell.className = 'wr-shell';
    document.body.appendChild(shell);
    const root = createRoot(shell);
    await act(async () => { root.render(h(HomeView, { report, agents, changes: [], today: { calls: 0, costUsd: 0 }, failing: false, view: 'table', onViewChange: () => {}, liveFeed: null, readiness: sampleReadiness(IDS, 'ok') })); });
    const mark = shell.querySelector<HTMLElement>('tbody tr [data-readiness="ok"]')!;
    await act(async () => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    const pop = shell.querySelector<HTMLElement>('[data-readiness-popover]')!;
    expect(pop).not.toBeNull();
    // The popover sits outside the table in the page.
    expect(pop.closest('tr')).toBeNull();

    // Its plain words (not a link): the status line, and the box itself.
    await click(pop.firstElementChild!);
    await click(pop);
    expect(nav.push).not.toHaveBeenCalled();
    expect(shell.querySelector('[data-readiness-popover]')).not.toBeNull();

    // The row itself is unchanged: a click on a plain cell opens the agent.
    await click(mark.closest('tr')!.querySelector('td:nth-child(2)')!);
    expect(nav.push.mock.calls).toEqual([[`/agents/${mark.closest('tr')!.querySelector('.wr-home-table__name')!.textContent}`]]);
    await act(async () => { root.unmount(); });
    shell.remove();
  });
});

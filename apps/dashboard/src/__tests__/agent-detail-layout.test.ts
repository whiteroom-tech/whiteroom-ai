// The agent page put together, as in the mockup (C5, version C): four tiles,
// the health strip, then six closed rows (Recent runs, Now, Rules on this
// agent, Setup with Task type, How it connects, Recent activity), and none of
// the cut panels.
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GovernanceRule } from '@/lib/whiteroom/types';

// The Contact panel's server actions pull in Auth.js, which doesn't load here.
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f' }) }));
const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { weekWindow } = await import('@/lib/home-agents');

const RULE: GovernanceRule = { id: 'r9', fleetId: 'f', changedBy: 'x', changedAt: '2026-10-01T00:00:00Z', version: 1, response: 'block', ruleType: 'call_rate', mode: 'enforce', appliesTo: 'all', params: { maxCalls: 60 } };

describe('agent page layout', () => {
  it('shows the tiles first, then the rows in order, each a closed button that says its value', () => {
    const html = renderToStaticMarkup(h(AgentDetail, {
      fleetId: 'f', agentId: 'lead-agent', from: 'home',
      preview: {
        agent: { agentId: 'lead-agent', status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } },
        entries: [],
        week: { saved: 3_000, rules: { blocks: 1, wouldBlocks: 0 } },
        rules: [RULE],
      },
    }));
    const at = (s: string) => html.indexOf(s);
    expect(at('>Input saved<')).toBeGreaterThan(-1);
    expect(at('>Input saved<')).toBeLessThan(at('>Score<'));
    expect(at('>Score<')).toBeLessThan(at('>Rule activity<'));
    expect(at('>Rule activity<')).toBeLessThan(at('>Runs<'));
    expect(at('>Runs<')).toBeLessThan(at('>Recent runs<'));
    expect(at('>Recent runs<')).toBeLessThan(at('>Now<'));
    expect(at('>Now<')).toBeLessThan(at('>Rules on this agent<'));
    expect(at('>Rules on this agent<')).toBeLessThan(at('>Setup<'));
    // Every row starts closed, for every agent; its body is there, hidden.
    expect(html.match(/<button type="button" id="agent-[a-z]+-button"[^>]*aria-expanded="false"/g)).toHaveLength(5);
    expect(html).not.toMatch(/id="agent-[a-z]+-button"[^>]*aria-expanded="true"/);
    for (const id of ['runs', 'now', 'rules', 'setup', 'activity']) expect(html).toContain(`id="agent-${id}-panel" class="`);
    expect(html).toMatch(/Waiting for work[^<]* · 3 tasks/);
    expect(at('>Setup<')).toBeLessThan(at('>Task type<'));
    expect(at('>Task type<')).toBeLessThan(at('>Recent activity<'));
    expect(html).toContain('>blocked<');
    expect(html).toContain('Last run');
    expect(html).toContain('href="/controls?rule=r9"');
  });

  it('has one Pause button and a ⋯ menu, with "← Overview" above the title', () => {
    const html = renderToStaticMarkup(h(AgentDetail, {
      fleetId: 'f', agentId: 'lead-agent', from: 'home',
      preview: { agent: { agentId: 'lead-agent', status: 'idle', govV1: true }, entries: [], rules: [] },
    }));
    expect(html.indexOf('← Overview')).toBeLessThan(html.indexOf('<h1'));
    expect(html).toContain('>Pause<');
    expect(html).toContain('aria-label="More actions"');
    expect(html).not.toContain('>Resume<');
    expect(html).not.toContain('Start a break');
    expect(html).toContain('Waiting for work');
  });
});

describe('agent page, what it leaves out', () => {
  it('has no Goal, "What it carries forward" or Progress notes panel', () => {
    const html = renderToStaticMarkup(h(AgentDetail, {
      fleetId: 'f', agentId: 'lead-agent', from: 'home',
      preview: { agent: { agentId: 'lead-agent', status: 'working', watchNumber: 2, tasksCompleted: 3 }, entries: [], rules: [RULE] },
    }));
    expect(html).not.toMatch(/>Goal</);
    expect(html).not.toMatch(/carries forward/i);
    expect(html).not.toMatch(/notes/i);
  });
});

describe('agent page, health line', () => {
  it('shows the fleet health check for this agent when there is one', () => {
    const html = renderToStaticMarkup(h(AgentDetail, {
      fleetId: 'f', agentId: 'lead-agent', from: 'home',
      preview: {
        agent: { agentId: 'lead-agent', status: 'idle' }, entries: [], rules: [],
        diagnosis: { checkedAt: new Date().toISOString(), source: 'manual', waiting: [], skipped: [], truncated: false, readyAgents: 1, busiest: null, minCalls: 50,
          reports: [{ schema: 'diagnosis.v1', agentId: 'lead-agent', window: { from: '', to: '', days: 7, calls: 9, watches: 1 }, findings: [], clear: [{ detector: 'review_tool_errors', note: null }], notMeasured: [] }] },
      },
    }));
    expect(html).toContain('Health check');
    expect(html).toContain('1 of 1 passed');
    // One mark for the one check, named for a screen reader.
    expect(html).toContain('Health checks, one mark per check: A tool keeps failing Passed');
  });
});

describe('weekWindow', () => {
  it('starts at local midnight six days ago and counts whole hours back to it', () => {
    const now = new Date(2026, 9, 27, 15, 30).getTime();
    const { start, hours } = weekWindow(now);
    expect(start.getTime()).toBe(new Date(2026, 9, 21, 0, 0).getTime());
    const HOUR = 3_600_000;
    expect(hours).toBe(Math.floor(now / HOUR) + 1 - Math.floor(start.getTime() / HOUR));
    expect(hours).toBeGreaterThanOrEqual(6 * 24 + 15);
  });
});

// @vitest-environment happy-dom
// The agent page put together, as in the mockup (C5, version C): four tiles,
// the health strip, then six closed rows (Recent runs, Now, Rules on this
// agent, Setup with Task type, How it connects, Recent activity), and none of
// the cut panels.
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GovernanceRule } from '@/lib/whiteroom/types';

// The Contact panel's server actions pull in Auth.js, which doesn't load here.
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f' }) }));
const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { weekWindow } = await import('@/lib/home-agents');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RULE: GovernanceRule = { id: 'r9', fleetId: 'f', changedBy: 'x', changedAt: '2026-10-01T00:00:00Z', version: 1, response: 'block', ruleType: 'call_rate', mode: 'enforce', appliesTo: 'all', params: { maxCalls: 60 } };

describe('agent page layout', () => {
  it('shows the tiles first, then all six rows in order, Recent runs open and the rest closed, each a button that says its value', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(h(AgentDetail, {
        fleetId: 'f', agentId: 'lead-agent', from: 'home',
        preview: {
          agent: { agentId: 'lead-agent', status: 'idle', govV1: true, currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 10, minutesWorked: 1 } },
          entries: [],
          week: { saved: 3_000, rules: { blocks: 1, wouldBlocks: 0 } },
          rules: [RULE],
          identity: [{ credential: 'bound_key', nameSource: 'explicit', calls: 9, lastAt: '2026-10-01T00:00:00Z' }],
        },
      }));
    });
    // The tiles, by their accessible names, in order, all before the first row.
    const tiles = [...el.querySelectorAll('[data-c5="tiles"] > section')].map((t) => t.getAttribute('aria-label'));
    expect(tiles).toEqual(['Input saved', 'Score', 'Control activity', 'Runs']);
    const rows = [...el.querySelectorAll<HTMLButtonElement>('button[id^="agent-"][id$="-button"][aria-expanded]')];
    expect(rows.map((b) => b.id)).toEqual(['agent-runs-button', 'agent-now-button', 'agent-rules-button', 'agent-setup-button', 'agent-connects-button', 'agent-activity-button']);
    expect(rows.map((b) => b.querySelector('span:nth-child(2)')?.textContent)).toEqual(['Recent runs', 'Now', 'Rules on this agent', 'Setup', 'How it connects', 'Recent activity']);
    const lastTile = el.querySelector('[data-c5="tiles"]')!;
    for (const b of rows) {
      expect(lastTile.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // Recent runs open on arrival; the rest closed for every agent, the body there but hidden. Each says a value beside the title.
      const runs = b.id === 'agent-runs-button';
      expect(b.getAttribute('aria-expanded')).toBe(runs ? 'true' : 'false');
      expect(document.getElementById(b.getAttribute('aria-controls')!)?.hidden).toBe(!runs);
      expect(b.querySelector('span:nth-child(3)')?.textContent?.trim()).not.toBe('');
    }
    expect(rows[1].textContent).toMatch(/Waiting for work[^·]* · 3 tasks/);
    expect(rows[2].textContent).toContain('1 rule · 1 Enforce · 0 Watch');
    expect(rows[4].textContent).toContain('Own key 100%');
    // Hosting and platform: no panel in a preview that doesn't give one.
    expect(document.getElementById('agent-setup-panel')?.textContent).not.toContain('Hosting and platform');
    // Task type sits in Setup's body.
    expect(document.getElementById('agent-setup-panel')?.textContent).toContain('Task type');
    expect(el.textContent).toContain('blocked');
    expect(el.querySelector('a[href="/controls?rule=r9"]')).not.toBeNull();
    await act(async () => { root.unmount(); });
    el.remove();
  });

  it('puts Hosting and platform in Setup, beside the register, when the owner has it', () => {
    const html = renderToStaticMarkup(h(AgentDetail, {
      fleetId: 'f', agentId: 'lead-agent', from: 'home',
      preview: {
        agent: { agentId: 'lead-agent', status: 'idle', govV1: true }, entries: [], rules: [],
        setup: { ok: true, setup: { runsOn: 'aws', platform: null, note: null }, updatedAt: null }, setupSave: async () => ({ ok: false as const, error: 'preview' }),
      },
    }));
    const setupRow = html.slice(html.indexOf('id="agent-setup-panel"'));
    expect(setupRow).toContain('Hosting and platform');
    expect(setupRow).toContain('data-setup="edit"');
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
    expect(html).toContain('>Passed<');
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

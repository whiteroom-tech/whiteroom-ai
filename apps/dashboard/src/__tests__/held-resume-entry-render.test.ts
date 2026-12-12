// @vitest-environment happy-dom
// Hold for approval, at Resume's two entry points (spec Rev 7.1 §4): the agent
// page header and Home's ⋯ menu. The engine is asked for the kept call only
// where check_watch says it supports it and a call is kept; otherwise Resume
// is the plain one, exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import './support/dialog';

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/agents/claims-intake' }));
const api = vi.hoisted(() => ({ resume: vi.fn(), watch: vi.fn(), get: vi.fn(), approve: vi.fn(), rules: [] as unknown[] }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  // As the real one: every answer notes what it says about support.
  checkWatch: async (...a: unknown[]) => { const r = await api.watch(...a); (await import('@/lib/held-support')).noteHeldSupport(a[1] as string, r); return r; },
  auditLog: async () => ({ entries: [] }),
  listRuns: async () => ({ runs: [] }),
  getDiagnosis: async () => { throw new Error('off'); },
  agentNamesGet: async () => null,
  resumeAgent: api.resume,
  heldReplyGet: api.get,
  heldReplyApprove: api.approve,
}));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: async () => [] }));
vi.mock('@/components/agent/RecentRuns', () => ({ RecentRuns: () => null }));
vi.mock('@/components/agent/AgentWeekCard', () => ({ AgentWeekCard: () => null }));
vi.mock('@/components/agent/JobOutcomes', () => ({ useJobOutcomes: () => null }));
vi.mock('@/components/agent/HealthStrip', () => ({ HealthStrip: () => null }));
vi.mock('@/components/identity/IdentityMix', () => ({ AgentIdentityPanel: () => null }));
// The Rules panel, stood in for: it hands the page the fleet's rules, as the real one does on each read.
vi.mock('@/components/agent/RulesOnAgent', async () => {
  const { useEffect } = await import('react');
  return { RulesOnAgent: ({ onRules }: { onRules?: (r: unknown[]) => void }) => { useEffect(() => { onRules?.(api.rules); }, [onRules]); return null; } };
});
vi.mock('@/components/citadel/PageChrome', async () => {
  const { createElement } = await import('react');
  return { PageHeader: ({ children }: { children?: React.ReactNode }) => createElement('header', null, children), LiveStatus: () => null };
});

const { AgentDetail } = await import('@/components/agent/AgentDetail');
const { AgentActions } = await import('@/components/home/AgentActions');
const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { fmtTime } = await import('@/lib/format');
const { _resetHeldSupport, heldSupport, noteHeldSupport } = await import('@/lib/held-support');

const RULE_PAUSE = { state: 'paused' as const, by: 'rule:r1', reason: 'approve_payment is on the list', at: '2026-12-06T10:00:00Z' };
const KEPT = { heldAt: '2026-12-06T10:00:00Z', expiresAt: new Date(Date.now() + 20 * 3600_000).toISOString(), approved: false };
const HELD = {
  approvalId: 'ap_1', holdVersion: 5, calls: [{ id: 'toolu_1', name: 'approve_payment', arguments: '{"amount":1200}' }], text: '',
  replyDigest: 'd1', heldAt: KEPT.heldAt, expiresAt: KEPT.expiresAt,
};
const OPTION_RULE = { id: 'r1', fleetId: 'f1', ruleType: 'tool_list', mode: 'enforce', response: 'pause', appliesTo: 'all', version: 1, params: { blockedTools: ['approve_payment'], resumeApproves: true } };

let el: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (b: Element | null | undefined) => { expect(b, 'button').toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await flush(); };
const heldDialog = () => [...el.querySelectorAll('dialog')].find((d) => d.getAttribute('aria-labelledby') === 'held-resume-title') as HTMLDialogElement;
const banner = () => [...el.querySelectorAll('.wr-banner')].find((b) => b.textContent?.includes('It refuses every call'))?.textContent ?? '';

beforeEach(() => {
  api.resume.mockReset().mockResolvedValue({ success: true, hold: null }); api.watch.mockReset(); api.get.mockReset(); api.approve.mockReset(); api.rules = []; _resetHeldSupport();
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); });

describe('the agent page header', () => {
  const mount = async (agent: Record<string, unknown>) => {
    api.watch.mockResolvedValue({ status: 'idle', watchNumber: 1, govV1: true, ...agent });
    await act(async () => { root.render(h(AgentDetail, { fleetId: 'f1', authKey: 'k', agentId: 'claims-intake', from: 'home' })); });
    await flush();
  };

  it.each([['absent', {}], ['unsupported', { heldReplies: 'unsupported', holdVersion: null, heldReply: null }]])('support %s: the banner is today’s, to the letter, even when the pausing rule has the option', async (_what, fields) => {
    api.rules = [OPTION_RULE];
    await mount({ hold: RULE_PAUSE, ...fields });
    expect(banner()).toBe(`claims-intake was paused at ${fmtTime(RULE_PAUSE.at)} by a rule. It refuses every call until someone resumes it, even after a restart.`);
    await click(button('Resume'));
    expect(api.get).not.toHaveBeenCalled();
    expect(heldDialog().open).toBe(false);
  });

  it('an engine without support: Resume is the plain one, sent as before, and the banner is unchanged', async () => {
    api.rules = [OPTION_RULE];
    await mount({ hold: RULE_PAUSE });
    expect(banner()).toMatch(/It refuses every call until someone resumes it, even after a restart\.$/);
    await click(button('Resume'));
    expect(api.resume).toHaveBeenCalledTimes(1);
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', 'k', undefined);
    expect(api.get).not.toHaveBeenCalled();
    expect(heldDialog().open).toBe(false);
  });

  it('supported with nothing kept: a plain Resume that names the hold’s version; the banner says the call can’t be approved', async () => {
    api.rules = [OPTION_RULE];
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    expect(banner()).toContain('even after a restart. · this call can’t be approved, so Resume won’t let it through.');
    await click(button('Resume'));
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', 'k', 5);
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a Stop on a supporting fleet: plain Resume with the version, no question, no banner line', async () => {
    await mount({ hold: { state: 'stopped', by: 'u1', reason: null, at: '2026-12-06T10:00:00Z' }, heldReplies: 'supported', holdVersion: 3, heldReply: null });
    expect(banner()).toMatch(/even after a restart\.$/);
    await click(button('Resume'));
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', 'k', 3);
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a call is kept: the banner says until when, Resume opens the dialog, and Approve resumes with a toast', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: HELD, hold: RULE_PAUSE });
    api.approve.mockResolvedValue({ kind: 'approved', pickupBy: 'x' });
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: KEPT });
    expect(banner()).toMatch(/even after a restart\. · holding a call for approval until \d{1,2}:\d{2} [ap]m( tomorrow)?$/);
    await click(button('Resume'));
    expect(api.get).toHaveBeenCalledWith('f1', 'claims-intake', 'k');
    expect(api.resume).not.toHaveBeenCalled();
    expect(heldDialog().open).toBe(true);
    expect(heldDialog().textContent).toContain('Resume claims-intake?');
    await click(button('Approve approve_payment and resume'));
    expect(api.approve).toHaveBeenCalledWith('f1', 'claims-intake', 'ap_1', 'd1', 'k');
    expect(el.querySelector('.wr-toast')?.textContent).toContain('Approved. claims-intake resumed.');
    expect(api.resume).not.toHaveBeenCalled();
    expect(heldDialog().open).toBe(false);
  });

  it('Resume without it sends the plain Resume with the version the call was kept under', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: HELD, hold: RULE_PAUSE });
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: KEPT });
    await click(button('Resume'));
    await click(button('Resume without it'));
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', 'k', 5);
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('someone who isn’t the owner gets the refusal, never the call', async () => {
    api.get.mockRejectedValue(new ControlDeniedError('Only this fleet’s owner can change its controls and settings.'));
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: KEPT });
    await click(button('Resume'));
    expect(el.textContent).toContain('Only this fleet’s owner can change its controls and settings.');
    expect(heldDialog().open).toBe(false);
    expect(button('Approve approve_payment and resume')).toBeUndefined();
    expect(api.resume).not.toHaveBeenCalled();
  });

  it('Try again after a failed Resume names the same hold version, so it can’t lift a Stop placed meanwhile', async () => {
    api.resume.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 500', 500));
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    await click(button('Resume'));
    await click(button('Try again'));
    expect(api.resume.mock.calls).toEqual([['f1', 'claims-intake', 'k', 5], ['f1', 'claims-intake', 'k', 5]]);
  });

  it('a plain Resume the engine refused because the hold changed says so, and nothing is retried', async () => {
    api.resume.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, "The agent's hold changed. Check it again.", 'changed'));
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    await click(button('Resume'));
    expect(el.textContent).toContain('The agent’s hold changed. Check it again.');
    expect(button('Try again')).toBeUndefined();
    expect(api.resume).toHaveBeenCalledTimes(1);
  });

  it('a second Resume, for a hold already lifted (another tab, a teammate), shows no error: the agent is resumed', async () => {
    api.resume.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, "The agent's hold changed. Check it again.", 'changed'));
    await mount({ hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    // Resumed elsewhere since this page last read the agent.
    api.watch.mockResolvedValue({ status: 'idle', watchNumber: 1, govV1: true, hold: null, heldReplies: 'supported', holdVersion: null, heldReply: null });
    const reads = api.watch.mock.calls.length;
    await click(button('Resume'));
    expect(api.resume).toHaveBeenCalledTimes(1);
    expect(el.textContent).not.toContain('The agent’s hold changed');
    expect(el.querySelector('.wr-banner')).toBeNull();
    expect(button('Pause')).toBeTruthy();
    // The page's own status read after the refusal, and no other.
    expect(api.watch.mock.calls.length).toBe(reads + 1);
  });
});

describe('Home’s ⋯ menu', () => {
  const onChanged = vi.fn();
  const mount = async (hold: Record<string, unknown>) => {
    onChanged.mockReset();
    await act(async () => { root.render(h(AgentActions, { agent: { agentId: 'claims-intake', status: 'idle', hold } as never, fleetId: 'f1', onChanged })); });
    await flush();
    await click(el.querySelector('[aria-label="Actions for claims-intake"]'));
  };

  it('a hold no rule made resumes at once, as before: nothing is read first', async () => {
    await mount({ state: 'paused', by: 'user:u1', reason: null, at: '2026-12-06T10:00:00Z' });
    await click(button('Resume'));
    expect(api.watch).not.toHaveBeenCalled();
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', undefined, undefined);
    expect(el.querySelector('[role="status"]')?.textContent).toContain('claims-intake resumed.');
  });

  it.each([
    ['doesn’t report support', () => Promise.resolve({ agentId: 'claims-intake', status: 'idle', hold: RULE_PAUSE }), 'absent'],
    ['says unsupported', () => Promise.resolve({ agentId: 'claims-intake', status: 'idle', hold: RULE_PAUSE, heldReplies: 'unsupported', holdVersion: 5, heldReply: null }), 'unsupported'],
    ['can’t be read', () => Promise.reject(new WhiteRoomApiError('HTTP 500', 500)), undefined],
    ['hasn’t answered yet', () => new Promise(() => {}), undefined],
  ])('a rule’s pause where the engine %s: Resume is sent at once, exactly as before, with no wait and no new error', async (_what, answer, known) => {
    api.watch.mockImplementation(answer);
    await mount(RULE_PAUSE);
    // Asked once, quietly, when the ⋯ appeared; never again at the click.
    expect(api.watch).toHaveBeenCalledTimes(1);
    expect(heldSupport('f1')).toBe(known);
    await click(button('Resume'));
    expect(api.watch).toHaveBeenCalledTimes(1);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.resume).toHaveBeenCalledTimes(1);
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', undefined, undefined);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelector('[role="status"]')?.textContent).toContain('claims-intake resumed.');
    expect(heldDialog().open).toBe(false);
  });

  it('asks about support once per fleet however many rows a rule paused, and not at all for a hold no rule made', async () => {
    let answer: (v: unknown) => void = () => {};
    api.watch.mockImplementation(() => new Promise((r) => { answer = r; }));
    const row = (agentId: string, hold: Record<string, unknown>) => h(AgentActions, { key: agentId, agent: { agentId, status: 'idle', hold } as never, fleetId: 'f1', onChanged });
    const rows = (ids: string[]) => h('div', null, ...ids.map((id) => row(id, RULE_PAUSE)), row('by-hand', { state: 'paused', by: 'user:u1', reason: null, at: '2026-12-06T10:00:00Z' }));
    await act(async () => { root.render(rows(['a1', 'a2', 'a3'])); });
    await flush();
    expect(api.watch).toHaveBeenCalledTimes(1);
    expect(api.watch.mock.calls[0][0]).toBe('a1');
    await act(async () => { answer({ agentId: 'a1', status: 'idle', hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null }); });
    await flush();
    expect(heldSupport('f1')).toBe('supported');
    // A row that appears once the answer is known asks nothing.
    await act(async () => { root.render(rows(['a1', 'a2', 'a3', 'a4'])); });
    await flush();
    expect(api.watch).toHaveBeenCalledTimes(1);
  });

  it('a hold no rule made asks nothing about support', async () => {
    await mount({ state: 'paused', by: 'user:u1', reason: null, at: '2026-12-06T10:00:00Z' });
    expect(api.watch).not.toHaveBeenCalled();
    noteHeldSupport('f1', { heldReplies: 'unsupported' });
  });

  it('a plain Resume the engine refused because the hold changed says so and reloads the page’s agents', async () => {
    api.watch.mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    api.resume.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, "The agent's hold changed. Check it again.", 'changed'));
    await mount(RULE_PAUSE);
    await click(button('Resume'));
    expect(api.resume).toHaveBeenCalledTimes(1);
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', undefined, 5);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('The agent’s hold changed. Check it again.');
    expect(onChanged).toHaveBeenCalledWith();
    expect(el.querySelector('.wr-toast')).toBeNull();
  });

  it('a rule’s pause with nothing kept names the hold’s version', async () => {
    api.watch.mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: null });
    await mount(RULE_PAUSE);
    await click(button('Resume'));
    expect(api.get).not.toHaveBeenCalled();
    expect(api.resume).toHaveBeenCalledWith('f1', 'claims-intake', undefined, 5);
  });

  it('a kept call opens the dialog; Approve says so in the toast and tells the page', async () => {
    api.watch.mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: RULE_PAUSE, heldReplies: 'supported', holdVersion: 5, heldReply: KEPT });
    api.get.mockResolvedValue({ kind: 'ok', held: HELD, hold: RULE_PAUSE });
    api.approve.mockResolvedValue({ kind: 'approved', pickupBy: 'x' });
    await mount(RULE_PAUSE);
    await click(button('Resume'));
    expect(heldDialog().open).toBe(true);
    expect(api.resume).not.toHaveBeenCalled();
    await click(button('Approve approve_payment and resume'));
    expect(el.querySelector('.wr-toast')?.textContent).toContain('Approved. claims-intake resumed.');
    expect(onChanged).toHaveBeenCalledWith({ act: 'resume', hold: null });
    expect(api.resume).not.toHaveBeenCalled();
    // Focus is back on the ⋯ that opened it.
    expect(document.activeElement).toBe(el.querySelector('[aria-label="Actions for claims-intake"]'));
  });

  it('only where support is known: when the agent can’t be read, Resume waits with "Couldn’t check for a held call. Try again."', async () => {
    noteHeldSupport('f1', { heldReplies: 'supported' });
    api.watch.mockRejectedValue(new WhiteRoomApiError('HTTP 500', 500));
    await mount(RULE_PAUSE);
    await click(button('Resume'));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t check for a held call. Try again.');
    expect(api.resume).not.toHaveBeenCalled();
  });
});

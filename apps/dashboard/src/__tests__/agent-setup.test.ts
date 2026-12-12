// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Org console P4: where an agent runs (agent_setup). The owner saves, checked
// on the server; an org admin or member who holds the fleet's token is refused.
// The answers show as Told on the org Overview, and only from agent_setup.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok-f1' as string | null,
  read: vi.fn(),
  write: vi.fn(),
  controlAccessError: vi.fn(async (fleetId: string, token: string, session: { user?: { id?: string } } | null) => {
    if (token !== `tok-${fleetId}`) return { status: 403 as const, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403 as const, error: 'Only this fleet’s owner can change it.' };
    return null;
  }),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
vi.mock('@/lib/control-auth', () => ({ controlAccessError: m.controlAccessError }));
vi.mock('@/lib/agent-setup-store', () => ({ readSetup: m.read, writeSetup: m.write }));

import { loadAgentSetup, saveAgentSetup } from '@/lib/agent-setup-actions';
import { checkSetup, setupLabel } from '@/lib/agent-setup';
import { buildAgents } from '@/lib/org-overview';
import { AgentSetupPanel, SetupPanelView, setupAskable } from '@/components/identity/AgentSetupPanel';
import type { SetupView } from '@/lib/agent-setup-actions';
import type { LiveFleet, OrgSetupRow } from '@/lib/org-snapshot';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  Object.assign(m, { session: { user: { id: 'owner' } }, token: 'tok-f1' });
  m.read.mockReset().mockResolvedValue(null);
  m.write.mockReset().mockResolvedValue({ updatedAt: '2026-12-12T10:00:00.000Z' });
});

describe('checkSetup', () => {
  it('takes known values, keeps a note only with Other, and refuses anything else', () => {
    expect(checkSetup({ runsOn: 'aws', platform: null, note: 'ignored' })).toEqual({ ok: true, setup: { runsOn: 'aws', platform: null, note: null } });
    expect(checkSetup({ runsOn: 'other', platform: 'custom_code', note: '  Snowflake ' })).toEqual({ ok: true, setup: { runsOn: 'other', platform: 'custom_code', note: 'Snowflake' } });
    expect(checkSetup({ runsOn: 'mars' }).ok).toBe(false);
    expect(checkSetup({ platform: 'slack' }).ok).toBe(false);
    expect(checkSetup({ runsOn: 'other', note: 'x'.repeat(121) }).ok).toBe(false);
    expect(checkSetup(null).ok).toBe(false);
    expect(setupLabel('runsOn', { runsOn: 'other', platform: null, note: 'Snowflake' })).toBe('Other: Snowflake');
    expect(setupLabel('platform', { runsOn: null, platform: 'microsoft_365', note: null })).toBe('Microsoft');
  });
});

describe('owner-only save', () => {
  it('the owner saves; the answer is checked before anything is written', async () => {
    expect(await saveAgentSetup('f1', 'a1', { runsOn: 'gcp', platform: 'google' })).toEqual({ ok: true, setup: { runsOn: 'gcp', platform: 'google', note: null }, updatedAt: '2026-12-12T10:00:00.000Z' });
    expect(m.write).toHaveBeenCalledWith('f1', 'a1', { runsOn: 'gcp', platform: 'google', note: null }, 'owner');
    expect((await saveAgentSetup('f1', 'a1', { runsOn: 'mars' })).ok).toBe(false);
    expect(m.write).toHaveBeenCalledTimes(1);
  });

  it('an org admin or member holding the fleet’s token is refused, and so is another fleet or a signed-out user', async () => {
    m.session = { user: { id: 'org-admin' } };
    expect(await saveAgentSetup('f1', 'a1', { runsOn: 'aws' })).toEqual({ ok: false, error: 'Only this fleet’s owner can change it.' });
    expect((await loadAgentSetup('f1', 'a1')).ok).toBe(false);
    m.session = { user: { id: 'owner' } };
    expect((await saveAgentSetup('f2', 'a1', { runsOn: 'aws' })).ok).toBe(false);
    m.session = null;
    expect((await saveAgentSetup('f1', 'a1', { runsOn: 'aws' })).ok).toBe(false);
    expect(m.write).not.toHaveBeenCalled();
  });

  it('an owner check that can’t answer (503) shows an error, not nothing; a failed read or write says so; the cap is named', async () => {
    m.controlAccessError.mockResolvedValueOnce({ status: 503, error: 'Couldn’t check. Try again.' } as never);
    expect(await loadAgentSetup('f1', 'a1')).toEqual({ ok: false, kind: 'error', error: 'Couldn’t check. Try again.' });
    m.read.mockRejectedValueOnce(new Error('down'));
    expect(await loadAgentSetup('f1', 'a1')).toEqual({ ok: false, kind: 'error', error: 'Couldn’t load hosting and platform. Try again.' });
    m.write.mockRejectedValueOnce(new Error('down'));
    expect(await saveAgentSetup('f1', 'a1', { runsOn: 'aws' })).toEqual({ ok: false, error: 'Couldn’t save. Try again.' });
    m.write.mockResolvedValueOnce(false);
    expect(await saveAgentSetup('f1', 'a1', { runsOn: 'aws' })).toEqual({ ok: false, error: 'This fleet has too many agents with a setup saved.' });
  });

  it('clearing both answers returns no setup', async () => {
    m.write.mockResolvedValue({ updatedAt: null });
    expect(await saveAgentSetup('f1', 'a1', { runsOn: null, platform: null })).toEqual({ ok: true, setup: null, updatedAt: null });
  });
});

describe('Told on the org Overview', () => {
  const fleet = (agents: LiveFleet['agents']): LiveFleet => ({ fleetId: 'f1', exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents });
  const bedrock = [{ provider: 'bedrock', model: 'llama', maker: 'Open source', calls: 3, costMicros: 3, servedFrom: 'Your AWS account', servedTag: 'seen' as const }];
  const setup = (agentId: string, s: Partial<OrgSetupRow>): OrgSetupRow => ({ fleetId: 'f1', agentId, runsOn: null, platform: null, note: null, ...s });

  it('a told platform replaces the inferred one; untold stays inferred or Not told yet; unknown values are ignored', () => {
    const agents = buildAgents([fleet([
      { agentId: 'a', lastCallHour: null, models: bedrock },
      { agentId: 'b', lastCallHour: null, models: bedrock },
      { agentId: 'c', lastCallHour: null, models: [] },
    ])], [], [], [setup('a', { runsOn: 'on_prem', platform: 'custom_code' }), setup('c', { runsOn: 'nowhere', platform: 'other', note: 'Snowflake' }), setup('zz', { runsOn: 'aws' })]);
    const by = (id: string) => agents.find((x) => x.agentId === id)!;
    expect([by('a').runsOn, by('a').platform]).toEqual([{ value: 'On-prem', source: 'told' }, { value: 'Custom code', source: 'told' }]);
    expect([by('b').runsOn.source, by('b').platform]).toEqual(['none', { value: 'AWS', source: 'inferred' }]);
    expect([by('c').runsOn.source, by('c').platform]).toEqual(['none', { value: 'Other: Snowflake', source: 'told' }]);
    // A setup row alone adds no agent.
    expect(agents.find((x) => x.agentId === 'zz')).toBeUndefined();
  });
});

describe('the agent page form', () => {
  let root: Root | null = null; let el: HTMLDivElement;
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); });
  afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });
  const render = (node: React.ReactElement) => act(() => { root = createRoot(el); root.render(node); });

  it('shows nothing to anyone but the owner', () => {
    render(h(SetupPanelView, { view: { ok: false, kind: 'hidden', error: 'x' }, fleetId: 'f1', agentId: 'a1', save: vi.fn() }));
    expect(el.innerHTML).toBe('');
  });

  it('the owner picks, sees the Other note field, and saves', async () => {
    const save = vi.fn(async () => ({ ok: true as const, setup: { runsOn: 'other' as const, platform: null, note: 'Snowflake' }, updatedAt: 'x' }));
    render(h(SetupPanelView, { view: { ok: true, setup: null, updatedAt: null }, fleetId: 'f1', agentId: 'a1', save }));
    const [runsOn] = [...el.querySelectorAll('select')] as HTMLSelectElement[];
    expect(el.querySelector('input')).toBeNull();
    act(() => { runsOn.value = 'other'; runsOn.dispatchEvent(new Event('change', { bubbles: true })); });
    const note = el.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note, 'Snowflake');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Save')!).click(); });
    expect(save).toHaveBeenCalledWith('f1', 'a1', { runsOn: 'other', platform: null, note: 'Snowflake' });
    expect(el.textContent).toContain('Saved.');
  });
});

describe('the loading wrapper and when it is asked', () => {
  let root: Root | null = null; let el: HTMLDivElement;
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); });
  afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });

  it('asks only when the register says the viewer may be the owner', () => {
    expect(setupAskable(null)).toBe(false);
    expect(setupAskable({ ok: true, role: 'owner', entry: null, noted: false, updatedAt: null })).toBe(true);
    expect(setupAskable({ ok: true, role: 'reviewer', entry: null, noted: false, updatedAt: null })).toBe(false);
    expect(setupAskable({ ok: false, kind: 'hidden', error: 'x' })).toBe(false);
    // Below the register's plan, or its read failed: still maybe the owner.
    expect(setupAskable({ ok: false, kind: 'plan', error: 'x' })).toBe(true);
    expect(setupAskable({ ok: false, kind: 'error', error: 'x' })).toBe(true);
  });

  it('drops a reply for the agent it has moved away from', async () => {
    let first!: (v: SetupView) => void;
    const load = vi.fn((_f: string, agentId: string) => (agentId === 'a1'
      ? new Promise<SetupView>((r) => { first = r; })
      : Promise.resolve<SetupView>({ ok: true, setup: { runsOn: 'gcp', platform: null, note: null }, updatedAt: null })));
    const deps = { load, save: vi.fn() };
    await act(async () => { root = createRoot(el); root.render(h(AgentSetupPanel, { fleetId: 'f1', agentId: 'a1', deps })); });
    await act(async () => { root!.render(h(AgentSetupPanel, { fleetId: 'f1', agentId: 'a2', deps })); });
    await act(async () => { first({ ok: true, setup: { runsOn: 'aws', platform: null, note: null }, updatedAt: null }); });
    expect((el.querySelector('select') as HTMLSelectElement).value).toBe('gcp');
  });

  it('Save stays off until the answer differs from the one on record', () => {
    act(() => { root = createRoot(el); root.render(h(SetupPanelView, { view: { ok: true, setup: { runsOn: 'aws', platform: null, note: null }, updatedAt: null }, fleetId: 'f1', agentId: 'a1', save: vi.fn() })); });
    const save = () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Save')!;
    const sel = el.querySelector('select') as HTMLSelectElement;
    const pickRun = (v: string) => act(() => { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(save().disabled).toBe(true);
    pickRun('gcp');
    expect(save().disabled).toBe(false);
    pickRun('aws');
    expect(save().disabled).toBe(true);
  });
});

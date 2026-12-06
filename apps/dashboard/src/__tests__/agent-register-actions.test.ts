import { beforeEach, describe, expect, it, vi } from 'vitest';

// The agent register's server actions (industry checks Phase 4): the owner
// reads and saves; a reviewer of the fleet reads only, refused on the server;
// anyone else, or another fleet, is refused; below Individual it's the plan line.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok-f1' as string | null,
  plan: true as boolean | 'unknown',
  stored: null as unknown,
  write: vi.fn(),
  read: vi.fn(),
  summary: vi.fn(),
  inputs: vi.fn(),
  // The owner check as control-auth makes it: "owner" with f1's own token, for f1 only.
  controlAccessError: vi.fn(async (fleetId: string, token: string, session: { user?: { id?: string } } | null) => {
    if (token !== `tok-${fleetId}`) return { status: 403 as const, error: 'Your WhiteRoom account isn’t linked to this fleet.' };
    if (session?.user?.id !== 'owner') return { status: 403 as const, error: 'Only this fleet’s owner can change it.' };
    return null;
  }),
  // "reviewer" reviews f1, owned by "owner".
  reviewerAccess: vi.fn(async (fleetId: string, userId: string) => (userId === 'reviewer' && fleetId === 'f1'
    ? { ownerId: 'owner', token: 'tok-f1' } : { status: 403 as const, error: 'You aren’t a reviewer of this fleet.' })),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
vi.mock('@/lib/control-auth', () => ({ controlAccessError: m.controlAccessError }));
vi.mock('@/lib/fleet-reviewers', () => ({ reviewerAccess: m.reviewerAccess }));
vi.mock('@/lib/industry-plan', () => ({ industryPlanAllows: async () => m.plan }));
vi.mock('@/lib/agent-register-store', () => ({ readRegister: m.read, writeRegister: m.write, fleetRegisterSummary: m.summary, fleetRiskInputs: m.inputs }));

import { checkDataRiskAccess, loadAgentRegister, loadFleetRegisterSummary, loadRiskInputs, saveAgentRegister } from '@/lib/agent-register-actions';
import { BAD_AGENT_ID, emptyEntry } from '@/lib/agent-register';

const entry = { ...emptyEntry('a1'), useCase: 'Drafts quotes.' };
const SUMMARY = [
  { agentId: 'a1', riskRating: 'high', noted: true, updatedAt: '2026-12-05T10:00:00.000Z' },
  // Saved, not recorded by the engine yet: still in the summary.
  { agentId: 'a2', riskRating: null, noted: false, updatedAt: '2026-12-05T11:00:00.000Z' },
];
const INPUTS = [{ agentId: 'a1', decisionRole: 'automates', consumerImpact: true, financialImpact: null, sensitiveTools: ['read_claim'] }];

beforeEach(() => {
  Object.assign(m, { session: { user: { id: 'owner' } }, token: 'tok-f1', plan: true });
  m.write.mockReset().mockResolvedValue({ hash: 'h'.repeat(64), updatedAt: '2026-12-05T09:30:00.000Z' });
  m.read.mockReset().mockResolvedValue({ entry, hash: 'h'.repeat(64), noted: true, updatedAt: '2026-12-05T10:00:00.000Z', updatedBy: 'owner' });
  m.reviewerAccess.mockClear();
  m.summary.mockReset().mockResolvedValue(SUMMARY);
  m.inputs.mockReset().mockResolvedValue(INPUTS);
});

describe('saveAgentRegister', () => {
  it('saves for the owner, checked and normalized, as the owner', async () => {
    expect(await saveAgentRegister('f1', 'a1', { ...entry, useCase: '  Drafts quotes.  ' })).toEqual({ ok: true, entry, updatedAt: '2026-12-05T09:30:00.000Z' });
    expect(m.write).toHaveBeenCalledWith('f1', entry, 'owner');
  });

  it('refuses a reviewer on the server, without asking whether they review the fleet', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    expect(await saveAgentRegister('f1', 'a1', entry)).toMatchObject({ ok: false });
    m.token = 'tok-f1';
    expect(await saveAgentRegister('f1', 'a1', entry)).toEqual({ ok: false, error: 'Only this fleet’s owner can change it.' });
    expect(m.reviewerAccess).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });

  it('refuses another fleet: the owner of f1 can’t save to f2', async () => {
    expect(await saveAgentRegister('f2', 'a1', entry)).toEqual({ ok: false, error: 'Your WhiteRoom account isn’t linked to this fleet.' });
    expect(m.write).not.toHaveBeenCalled();
  });

  it('refuses signed out, a bad agent id, an entry for another agent and a bad field before anything is written', async () => {
    m.session = null;
    expect((await saveAgentRegister('f1', 'a1', entry)).ok).toBe(false);
    m.session = { user: { id: 'owner' } };
    expect(await saveAgentRegister('f1', 'not an id!', entry)).toEqual({ ok: false, error: BAD_AGENT_ID });
    expect(await saveAgentRegister('f1', 'a2', entry)).toEqual({ ok: false, error: 'That register entry is for another agent.' });
    expect(await saveAgentRegister('f1', 'a1', { ...entry, riskRating: 'extreme' })).toEqual({ ok: false, error: 'Pick Low, Medium or High.' });
    expect(m.write).not.toHaveBeenCalled();
  });

  it('is on Individual and above; a plan that can’t be read refuses', async () => {
    m.plan = false;
    expect(await saveAgentRegister('f1', 'a1', entry)).toMatchObject({ ok: false, error: expect.stringMatching(/Individual/) });
    m.plan = 'unknown';
    expect(await saveAgentRegister('f1', 'a1', entry)).toEqual({ ok: false, error: 'Couldn’t save. Try again.' });
    expect(m.write).not.toHaveBeenCalled();
  });

  it('says so when the fleet’s register is full, or the write fails', async () => {
    m.write.mockResolvedValueOnce(false);
    expect(await saveAgentRegister('f1', 'a1', entry)).toEqual({ ok: false, error: 'This fleet’s register is full.' });
    m.write.mockRejectedValueOnce(new Error('db down'));
    expect(await saveAgentRegister('f1', 'a1', entry)).toEqual({ ok: false, error: 'Couldn’t save. Try again.' });
  });
});

describe('the engine’s agent id rule', () => {
  it('saves and reads only ids the engine takes: its characters, 128 at most, no reserved key', async () => {
    for (const id of ['café-bot', 'a b', 'a/b', 'x'.repeat(129), '__proto__', 'constructor', 'prototype', '']) {
      expect(await saveAgentRegister('f1', id, { ...entry, agentId: id })).toEqual({ ok: false, error: BAD_AGENT_ID });
      expect(await loadAgentRegister('f1', id)).toMatchObject({ ok: false, kind: 'hidden', error: BAD_AGENT_ID });
    }
    expect(m.write).not.toHaveBeenCalled();
    expect(m.read).not.toHaveBeenCalled();
    const ok = 'Agent_1-v2.0:prod@eu';
    expect(await saveAgentRegister('f1', ok, { ...entry, agentId: ok })).toMatchObject({ ok: true });
    expect(await saveAgentRegister('f1', 'x'.repeat(128), { ...entry, agentId: 'x'.repeat(128) })).toMatchObject({ ok: true });
  });
});

describe('loadAgentRegister', () => {
  it('gives the owner the entry to edit', async () => {
    expect(await loadAgentRegister('f1', 'a1')).toEqual({ ok: true, role: 'owner', entry, noted: true, updatedAt: '2026-12-05T10:00:00.000Z' });
    expect(m.read).toHaveBeenCalledWith('f1', 'a1');
  });

  it('gives a reviewer of the fleet the entry read-only', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: true, role: 'reviewer', entry });
    // A reviewer with their own fleet's session: the grant decides, not the cookie.
    m.token = 'tok-f9';
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: true, role: 'reviewer' });
  });

  it('hides it from anyone else, and from a reviewer on a fleet they don’t review', async () => {
    m.session = { user: { id: 'teammate' } };
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'reviewer' } };
    expect(await loadAgentRegister('f2', 'a1')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = null;
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(m.read).not.toHaveBeenCalled();
  });

  it('an agent with no entry reads as empty; a failed read says so', async () => {
    m.read.mockResolvedValueOnce(null);
    expect(await loadAgentRegister('f1', 'a1')).toEqual({ ok: true, role: 'owner', entry: null, noted: false, updatedAt: null });
    m.read.mockRejectedValueOnce(new Error('db down'));
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: false, kind: 'error' });
  });

  it('below Individual it’s the plan line, on the owner’s plan for a reviewer too', async () => {
    m.plan = false;
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: false, kind: 'plan' });
    m.session = { user: { id: 'reviewer' } };
    expect(await loadAgentRegister('f1', 'a1')).toMatchObject({ ok: false, kind: 'plan' });
    expect(m.read).not.toHaveBeenCalled();
  });
});

// The two owner-only reads behind Overview's card line and Data and Risk
// (sidebar and Readiness spec Rev 8, sections 4.4, 8.4 and 8.5; section 11,
// "Access and tenancy").
describe.each([
  ['loadFleetRegisterSummary', (fleetId: string) => loadFleetRegisterSummary(fleetId), () => m.summary],
  ['loadRiskInputs', (fleetId: string) => loadRiskInputs(fleetId, ['a1', 'a2']), () => m.inputs],
] as const)('%s: who may read', (_name, load, store) => {
  it('gives a reviewer nothing, said apart from anyone else, and reads nothing for them', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    const got = await load('f1');
    expect(got).toMatchObject({ ok: false, kind: 'reviewer' });
    expect(got).not.toHaveProperty('rows');
    expect(got).not.toHaveProperty('inputs');
    // A reviewer of f1 can't reach another fleet by naming it.
    expect(await load('f2')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(store()).not.toHaveBeenCalled();
  });

  it('refuses a teammate, another fleet, signed out and a missing fleet id', async () => {
    m.session = { user: { id: 'teammate' } };
    expect(await load('f1')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'owner' } };
    expect(await load('f2')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = null;
    expect(await load('f1')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'owner' } };
    expect(await load('')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(await load(undefined as unknown as string)).toMatchObject({ ok: false, kind: 'hidden' });
    expect(store()).not.toHaveBeenCalled();
  });

  it('is behind the plan gate: a Free fleet calling it directly gets the plan line, and an unread plan refuses', async () => {
    m.plan = false;
    expect(await load('f1')).toMatchObject({ ok: false, kind: 'plan', error: expect.stringMatching(/Individual/) });
    m.plan = 'unknown';
    expect(await load('f1')).toMatchObject({ ok: false, kind: 'error' });
    expect(store()).not.toHaveBeenCalled();
  });

  it('says so when the read fails', async () => {
    store().mockRejectedValueOnce(new Error('db down'));
    expect(await load('f1')).toEqual({ ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' });
  });
});

describe('loadFleetRegisterSummary', () => {
  it('gives the owner each agent’s rating, whether it is recorded and when it was saved, for this fleet only', async () => {
    expect(await loadFleetRegisterSummary('f1')).toEqual({ ok: true, fleetId: 'f1', rows: SUMMARY });
    expect(m.summary).toHaveBeenCalledWith('f1');
    // The one store read: never the export's list, which leaves out entries not recorded yet.
    expect(m.read).not.toHaveBeenCalled();
  });

  it('tells a reviewer it is the owner’s', async () => {
    m.session = { user: { id: 'reviewer' } };
    expect(await loadFleetRegisterSummary('f1')).toEqual({ ok: false, kind: 'reviewer', error: 'The register summary is for the fleet’s owner.' });
  });
});

describe('loadRiskInputs', () => {
  it('gives the owner the risk inputs for the agents asked, in one read for this fleet', async () => {
    expect(await loadRiskInputs('f1', ['a1', 'a2', 'a1'])).toEqual({ ok: true, fleetId: 'f1', inputs: INPUTS });
    expect(m.inputs).toHaveBeenCalledTimes(1);
    expect(m.inputs).toHaveBeenCalledWith('f1', ['a1', 'a2']);
  });

  it('tells a reviewer the page is the owner’s, in the spec’s words', async () => {
    m.session = { user: { id: 'reviewer' } };
    expect(await loadRiskInputs('f1', ['a1'])).toEqual({ ok: false, kind: 'reviewer', error: 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.' });
  });

  it('takes one page of agents at most, and only a list of ids', async () => {
    const page = Array.from({ length: 25 }, (_, i) => `a${i}`);
    expect(await loadRiskInputs('f1', page)).toMatchObject({ ok: true });
    for (const bad of [[...page, 'one-more'], 'a1', null, [1, 2], [{ agentId: 'a1' }]]) {
      expect(await loadRiskInputs('f1', bad as unknown as string[])).toMatchObject({ ok: false, kind: 'error' });
    }
    expect(m.inputs).toHaveBeenCalledTimes(1);
  });

  it('never sends the database an id the register can’t hold', async () => {
    await loadRiskInputs('f1', ['a1', 'not an id!', '__proto__', '', 'x'.repeat(129)]);
    expect(m.inputs).toHaveBeenCalledWith('f1', ['a1']);
  });
});

// The check Data and Risk makes before its agent list (Rev 8, sections 8.4 and 8.5), pack on or off.
describe('checkDataRiskAccess', () => {
  it('lets the owner on a paid plan in, for the fleet asked, and reads no register', async () => {
    expect(await checkDataRiskAccess('f1')).toEqual({ ok: true, fleetId: 'f1' });
    expect(m.read).not.toHaveBeenCalled();
    expect(m.summary).not.toHaveBeenCalled();
    expect(m.inputs).not.toHaveBeenCalled();
  });

  it('gives a Free fleet the plan line, and refuses when the plan can’t be read', async () => {
    m.plan = false;
    expect(await checkDataRiskAccess('f1')).toMatchObject({ ok: false, kind: 'plan', error: expect.stringMatching(/Individual/) });
    m.plan = 'unknown';
    expect(await checkDataRiskAccess('f1')).toMatchObject({ ok: false, kind: 'error' });
  });

  it('tells a reviewer the page is the owner’s, even on a Free fleet', async () => {
    m.session = { user: { id: 'reviewer' } };
    m.token = null;
    const line = { ok: false, kind: 'reviewer', error: 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.' };
    expect(await checkDataRiskAccess('f1')).toEqual(line);
    m.plan = false;
    expect(await checkDataRiskAccess('f1')).toEqual(line);
  });

  it('hides it from a teammate holding the fleet’s token, another fleet and signed out', async () => {
    m.session = { user: { id: 'teammate' } };
    expect(await checkDataRiskAccess('f1')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'owner' } };
    expect(await checkDataRiskAccess('f2')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = { user: { id: 'reviewer' } };
    expect(await checkDataRiskAccess('f2')).toMatchObject({ ok: false, kind: 'hidden' });
    m.session = null;
    expect(await checkDataRiskAccess('f1')).toMatchObject({ ok: false, kind: 'hidden' });
    expect(await checkDataRiskAccess('')).toMatchObject({ ok: false, kind: 'hidden' });
  });
});

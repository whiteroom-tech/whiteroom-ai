import { describe, expect, it, vi } from 'vitest';

// Data and Risk's agent list (sidebar and Readiness spec Rev 8, section 8.5):
// from the industry status read when a pack is on; with industry checks off
// or not offered, the registered agents from fleet_report with names from
// agent_names_get.
import { loadRiskAgents, registeredAgents, type RiskAgentReads } from '@/lib/data-risk';
import type { PackStatusView } from '@/lib/pack-actions';

const REPORT = { fleetId: 'f1', status: { working: ['quote-assist'], resting: ['claims-intake'], idle: ['zeta', 'alpha'], handover_out: ['quote-assist'] } };
const NAMES = { 'quote-assist': 'Quote assist', 'claims-intake': 'Claims intake', gone: 'Removed agent' };

const REVIEWER_LINE = 'Data and Risk is for the fleet’s owner. You can see an agent’s footprint in its review.';
const reads = (over: Partial<RiskAgentReads> = {}) => ({
  access: vi.fn(async (fleetId: string): Promise<Awaited<ReturnType<RiskAgentReads['access']>>> => ({ ok: true, fleetId })),
  loadPackStatus: vi.fn(async (): Promise<PackStatusView> => ({ ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.', off: true })),
  fleetReport: vi.fn(async () => REPORT),
  agentNamesGet: vi.fn(async (): Promise<Record<string, string> | null> => NAMES),
  ...over,
});
const statusOk = (extra: Record<string, unknown> = {}) => ({
  ok: true, status: { fleetId: 'f1', agents: { items: [{ agentId: 'seen-on-calls', name: null }, { agentId: 'quote-assist', name: 'Quote assist' }] } },
  contacts: { 'quote-assist': { label: 'Dana Okafor', eligible: true } }, contactsPartial: false, contactsUnread: false, ...extra,
}) as unknown as PackStatusView;

describe('registeredAgents', () => {
  it('lists each registered agent once, by name then id, with its name when it has one', () => {
    expect(registeredAgents(REPORT, NAMES)).toEqual([
      { agentId: 'alpha', name: null }, { agentId: 'claims-intake', name: 'Claims intake' }, { agentId: 'quote-assist', name: 'Quote assist' }, { agentId: 'zeta', name: null },
    ]);
    expect(registeredAgents(REPORT, null).map((a) => a.name)).toEqual([null, null, null, null]);
    // A name is read by the agent's own id, never from the prototype.
    expect(registeredAgents({ status: { working: ['constructor'], resting: [], idle: [] } }, {})).toEqual([{ agentId: 'constructor', name: null }]);
  });
});

describe('loadRiskAgents', () => {
  it('with no pack on, reads the registered agents and their names, and never asks for the industry status', async () => {
    const r = reads();
    expect(await loadRiskAgents('f1', null, r)).toEqual({ kind: 'ok', source: 'registered', fleetId: 'f1', namesRead: true, agents: registeredAgents(REPORT, NAMES) });
    expect(r.loadPackStatus).not.toHaveBeenCalled();
    expect(r.fleetReport).toHaveBeenCalledWith('f1');
    expect(r.agentNamesGet).toHaveBeenCalledWith('f1');
  });

  it('falls back to the registered agents when the status read is refused as off', async () => {
    const r = reads();
    expect(await loadRiskAgents('f1', 'insurance', r)).toMatchObject({ kind: 'ok', source: 'registered' });
    expect(r.loadPackStatus).toHaveBeenCalledWith('f1', 'insurance');
  });

  it('still lists ids when the names read fails or gives nothing', async () => {
    for (const agentNamesGet of [vi.fn(async () => null), vi.fn(async () => { throw new Error('down'); })]) {
      const got = await loadRiskAgents('f1', null, reads({ agentNamesGet }));
      expect(got).toMatchObject({ kind: 'ok', source: 'registered', namesRead: false });
      expect(got.kind === 'ok' && got.agents.map((a) => a.agentId)).toEqual(['alpha', 'claims-intake', 'quote-assist', 'zeta']);
    }
  });

  it('says the read failed, never an empty list, when the report fails, errors or is for another fleet', async () => {
    expect(await loadRiskAgents('f1', null, reads({ fleetReport: vi.fn(async () => { throw new Error('down'); }) }))).toEqual({ kind: 'error' });
    expect(await loadRiskAgents('f1', null, reads({ fleetReport: vi.fn(async () => ({ ...REPORT, error: 'Fleet not found' })) }))).toEqual({ kind: 'error' });
    expect(await loadRiskAgents('f1', null, reads({ fleetReport: vi.fn(async () => ({ ...REPORT, fleetId: 'f2' })) }))).toEqual({ kind: 'error' });
    expect(await loadRiskAgents('f1', null, reads({ fleetReport: vi.fn(async () => ({ fleetId: 'f1' }) as never) }))).toEqual({ kind: 'error' });
    // A reply that names no fleet is not taken as this fleet's.
    expect(await loadRiskAgents('f1', null, reads({ fleetReport: vi.fn(async () => ({ status: REPORT.status }) as never) }))).toEqual({ kind: 'error' });
  });

  it('with a pack on, lists every evaluated agent from the status read, with its contacts, and reads nothing else', async () => {
    const r = reads({ loadPackStatus: vi.fn(async () => statusOk()) });
    expect(await loadRiskAgents('f1', 'insurance', r)).toEqual({
      kind: 'ok', source: 'checks', fleetId: 'f1', agents: [{ agentId: 'seen-on-calls', name: null }, { agentId: 'quote-assist', name: 'Quote assist' }],
      contacts: { 'quote-assist': { label: 'Dana Okafor', eligible: true } }, contactsPartial: false, contactsUnread: false,
    });
    expect(r.fleetReport).not.toHaveBeenCalled();
  });

  it('keeps the plan and a failed read apart, with no agents for either', async () => {
    // The access check said owner: a status read as a reviewer, or for another fleet, is never shown as the owner's.
    expect(await loadRiskAgents('f1', 'insurance', reads({ loadPackStatus: vi.fn(async () => statusOk({ reviewer: true })) }))).toEqual({ kind: 'error' });
    expect(await loadRiskAgents('f1', 'insurance', reads({ loadPackStatus: vi.fn(async () => statusOk({ status: { fleetId: 'f2', agents: { items: [] } } })) }))).toEqual({ kind: 'error' });
    const plan = reads({ loadPackStatus: vi.fn(async (): Promise<PackStatusView> => ({ ok: false, kind: 'plan', error: 'On Individual and above.' })) });
    expect(await loadRiskAgents('f1', 'insurance', plan)).toEqual({ kind: 'plan', error: 'On Individual and above.' });
    expect(plan.fleetReport).not.toHaveBeenCalled();
    // Hidden for any reason but the engine's "off" is not a reason to list agents.
    const hidden = reads({ loadPackStatus: vi.fn(async (): Promise<PackStatusView> => ({ ok: false, kind: 'hidden', error: 'This WhiteRoom version has no compliance checks yet.' })) });
    expect(await loadRiskAgents('f1', 'insurance', hidden)).toEqual({ kind: 'error' });
    expect(hidden.fleetReport).not.toHaveBeenCalled();
    expect(hidden.agentNamesGet).not.toHaveBeenCalled();
    for (const kind of ['error', 'unavailable', 'not_found'] as const) {
      expect(await loadRiskAgents('f1', 'insurance', reads({ loadPackStatus: vi.fn(async (): Promise<PackStatusView> => ({ ok: false, kind, error: 'x' })) }))).toEqual({ kind: 'error' });
    }
    expect(await loadRiskAgents('f1', 'insurance', reads({ loadPackStatus: vi.fn(async () => { throw new Error('down'); }) }))).toEqual({ kind: 'error' });
  });
});

// The page is the owner's, on a plan that includes it (Rev 8, sections 8.4 and 8.5): checked before any read, pack on or off.
describe('loadRiskAgents: who gets a list', () => {
  const refusals = [
    ['a Free fleet', { ok: false, kind: 'plan', error: 'On Individual and above.' }, { kind: 'plan', error: 'On Individual and above.' }],
    ['a reviewer', { ok: false, kind: 'reviewer', error: REVIEWER_LINE }, { kind: 'reviewer', error: REVIEWER_LINE }],
    ['a teammate with the fleet’s token', { ok: false, kind: 'hidden', error: 'Only this fleet’s owner can change it.' }, { kind: 'hidden', error: 'Only this fleet’s owner can change it.' }],
    ['another fleet', { ok: false, kind: 'hidden', error: 'Your WhiteRoom account isn’t linked to this fleet.' }, { kind: 'hidden', error: 'Your WhiteRoom account isn’t linked to this fleet.' }],
    ['signed out', { ok: false, kind: 'hidden', error: 'Sign in with your WhiteRoom account to see the register.' }, { kind: 'hidden', error: 'Sign in with your WhiteRoom account to see the register.' }],
    ['a check that failed', { ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' }, { kind: 'error' }],
  ] as const;

  it.each(refusals)('%s gets its own answer and no read, with the pack off and with it on', async (_who, refusal, expected) => {
    for (const packId of [null, 'insurance']) {
      const r = reads({ access: vi.fn(async () => refusal), loadPackStatus: vi.fn(async () => statusOk()) });
      expect(await loadRiskAgents('f1', packId, r)).toEqual(expected);
      expect(r.access).toHaveBeenCalledWith('f1');
      expect(r.fleetReport).not.toHaveBeenCalled();
      expect(r.agentNamesGet).not.toHaveBeenCalled();
      expect(r.loadPackStatus).not.toHaveBeenCalled();
    }
  });

  it('reads nothing when the check throws or answers for another fleet', async () => {
    for (const access of [vi.fn(async () => { throw new Error('down'); }), vi.fn(async () => ({ ok: true as const, fleetId: 'f2' }))]) {
      for (const packId of [null, 'insurance']) {
        const r = reads({ access });
        expect(await loadRiskAgents('f1', packId, r)).toEqual({ kind: 'error' });
        expect(r.fleetReport).not.toHaveBeenCalled();
        expect(r.agentNamesGet).not.toHaveBeenCalled();
        expect(r.loadPackStatus).not.toHaveBeenCalled();
      }
    }
  });

  it('asks the check first, then reads for the owner', async () => {
    const order: string[] = [];
    const r = reads({
      access: vi.fn(async (fleetId: string) => { order.push('access'); return { ok: true as const, fleetId }; }),
      fleetReport: vi.fn(async () => { order.push('report'); return REPORT; }),
    });
    expect(await loadRiskAgents('f1', null, r)).toMatchObject({ kind: 'ok', source: 'registered' });
    expect(order).toEqual(['access', 'report']);
  });
});


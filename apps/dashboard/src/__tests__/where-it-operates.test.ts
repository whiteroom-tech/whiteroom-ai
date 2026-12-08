// Where an agent operates (regulations by agent spec Rev 1.4, Phase 1b): the
// words and the closed list of places, the readers (a bad value is ignored,
// never "couldn't load"), mixed versions (an older engine shows nothing new),
// the two actions, the Setup panel's reads and saves, the compliance event,
// the pinned action lists' new entries, and the export's refusal and copy.
// Every rule, agent and person here is made up.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/hooks/usePacks', () => ({ usePacks: () => ({ load: { kind: 'hidden' }, retry: () => {}, set: () => {} }) }));

import {
  agentJurisdictionsGet, agentJurisdictionsSet, ControlDeniedError, readAgentWhere, readComplianceEvents, readPackStatus, readWhereSummary, WhiteRoomApiError,
} from '@/lib/whiteroom/client';
import {
  answerWords, appliesTo, dayWords, EVERY_STATE, FILTER_NOT_SET, PLACES, readCodes, sourceApplies, sourceFrom, whereFilterOptions, whereLong, whereMatches, whereRowText, whereShort,
} from '@/lib/where';
import { LOAD_FAILED, packOn, readWhere, saveWhere, STALE_NOTE, UNKNOWN_AGENT, WherePanelView, type WhereLoad } from '@/components/identity/AgentWherePanel';
import { setupSummary } from '@/lib/agent-page';
import { eventText } from '@/lib/compliance-events';
import { exportRefusal, exportSourceName, exportWhereOf, readSignedExport, WHERE_CHANGED_TEXT } from '@/lib/industry-export';
import { examExportHtml } from '@/lib/exam-export-report';
import { REVIEWER_ACTIONS, DASHBOARD_ONLY_ACTIONS } from '@/lib/owner-actions';
import { RECORDED_ACTIONS } from '@/lib/control-actions';
import { sampleSignedExport } from '@/app/dev/industry/export-samples';
import { SAMPLE_PACKS, sampleStatus, sampleView, sampleWhere, withWhere } from '@/app/dev/industry/sample';

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });

describe('the places and their words', () => {
  it('lists the 56 places once each, as US-XX codes', () => {
    expect(PLACES).toHaveLength(56);
    expect(new Set(PLACES.map(([c]) => c)).size).toBe(56);
    expect(PLACES.every(([c, name]) => /^US-[A-Z]{2}$/.test(c) && name.length > 0)).toBe(true);
    for (const c of ['US-DC', 'US-PR', 'US-GU', 'US-VI', 'US-AS', 'US-MP']) expect(PLACES.some(([x]) => x === c)).toBe(true);
  });

  it('reads "US" alone or listed places, sorted; anything else is not a list', () => {
    expect(readCodes(['US'])).toEqual(['US']);
    expect(readCodes(['US-NY', 'US-CO'])).toEqual(['US-CO', 'US-NY']);
    expect(readCodes(PLACES.map(([c]) => c))).toHaveLength(56);
    for (const bad of [[], ['US', 'US-NY'], ['US-NY', 'US-NY'], ['US-ZZ'], ['FR'], ['us-ny'], [7], 'US', null, undefined, [...PLACES.map(([c]) => c), 'US-NY']]) expect(readCodes(bad)).toBeNull();
  });

  it('says them short, long and for Setup’s closed row; never the word jurisdiction', () => {
    expect(whereShort(['US-CO', 'US-NY'])).toBe('CO, NY');
    expect(whereLong(['US-CO', 'US-NY'])).toBe('Colorado, New York');
    expect(whereShort([EVERY_STATE])).toBe('Every US state');
    expect(whereShort(null)).toBe('Not set');
    expect(whereRowText(['US-CO', 'US-NY'])).toBe('CO, NY');
    expect(whereRowText([EVERY_STATE])).toBe('every US state');
    expect(whereRowText(null)).toBe('not set');
    expect(whereShort(PLACES.slice(0, 9).map(([c]) => c))).toBe('AL, AK, AS, AZ, AR, CA and 3 more');
    expect(dayWords('2027-01-01')).toBe('Jan 1, 2027');
  });
});

describe('the engine’s answer for one agent, as shown', () => {
  const where = { codes: ['US-TX'], notHere: ['state_rule'], notYet: [{ source: 'later_rule', from: '2027-01-01' }] };
  it('a source in neither list applies; the others say why in words', () => {
    expect(sourceApplies(where, 'wide_rule')).toEqual({ answer: 'applies' });
    expect(answerWords(sourceApplies(where, 'wide_rule'))).toBeNull();
    expect(answerWords(sourceApplies(where, 'state_rule'))).toBe('not where this agent operates');
    expect(answerWords(sourceApplies(where, 'later_rule'))).toBe('from Jan 1, 2027');
  });
  it('with no answer for the agent, every source applies (nothing is dimmed)', () => {
    expect(sourceApplies(null, 'state_rule')).toEqual({ answer: 'applies' });
    expect(sourceApplies(undefined, 'state_rule')).toEqual({ answer: 'applies' });
  });
  it('a source’s start day shows only while it is after the engine’s day', () => {
    expect(sourceFrom({ name: 'Later Rule', from: '2027-01-01' }, '2026-12-31')).toBe('From Jan 1, 2027');
    expect(sourceFrom({ name: 'Later Rule', from: '2027-01-01' }, '2027-01-01')).toBeNull();
    expect(sourceFrom({ name: 'Later Rule', from: '2027-01-01' }, null)).toBeNull();
    expect(sourceFrom({ name: 'Wide Rule' }, '2026-12-31')).toBeNull();
  });
  it('counts agents from the engine’s summary only', () => {
    const summary = { set: 4, notSet: 2, bySource: { wide_rule: 6, state_rule: 1 } };
    expect(appliesTo(summary, 'wide_rule')).toBe('Applies to 6 of 6 agents');
    expect(appliesTo({ set: 1, notSet: 0, bySource: { wide_rule: 1 } }, 'wide_rule')).toBe('Applies to 1 of 1 agent');
    expect(appliesTo(summary, 'unlisted')).toBeNull();
    expect(appliesTo(null, 'wide_rule')).toBeNull();
  });
});

describe('the filter', () => {
  const items = [
    { where: { codes: ['US-NY'], notHere: [], notYet: [] } }, { where: { codes: ['US-CO', 'US-NY'], notHere: [], notYet: [] } },
    { where: { codes: ['US'], notHere: [], notYet: [] } }, { where: { codes: null, notHere: [], notYet: [] } }, { where: null }, {},
  ];
  it('offers each place an agent names, by name, then Not set; an every-state agent counts under each place', () => {
    expect(whereFilterOptions(items)).toEqual([
      { value: 'US-CO', label: 'Colorado', count: 2 }, { value: 'US-NY', label: 'New York', count: 3 }, { value: FILTER_NOT_SET, label: 'Not set', count: 1 },
    ]);
  });
  it('is not offered when the reply says nothing about where agents operate', () => {
    expect(whereFilterOptions([{ where: null }, {}])).toEqual([]);
  });
  it('lists an agent under its places, every place for an every-state agent, and Not set only when nothing is set', () => {
    expect(whereMatches(items[0].where, 'US-NY')).toBe(true);
    expect(whereMatches(items[0].where, 'US-CO')).toBe(false);
    expect(whereMatches(items[2].where, 'US-CO')).toBe(true);
    expect(whereMatches(items[2].where, FILTER_NOT_SET)).toBe(false);
    expect(whereMatches(items[3].where, FILTER_NOT_SET)).toBe(true);
    expect(whereMatches(items[3].where, 'US-NY')).toBe(false);
    // An agent the reply says nothing about is never listed under a place or under Not set.
    expect(whereMatches(null, FILTER_NOT_SET)).toBe(false);
    expect(whereMatches(undefined, 'US-NY')).toBe(false);
  });
});

/** A pack_status reply as an engine with the feature on sends it: the sample reply plus the spec's 4.1 fields. */
function wire(x: Record<string, unknown> = {}, agentWhere: (id: string, i: number) => unknown = () => ({ codes: ['US-NY'], notHere: ['co_sb26_189'], notYet: [] })) {
  const s = sampleStatus();
  return {
    ...s,
    pack: { ...s.pack, sources: { naic_bulletin: { ...s.pack.sources.naic_bulletin, in: ['US'] }, nydfs_500: { ...s.pack.sources.nydfs_500, in: ['US-NY'] }, co_sb26_189: { ...s.pack.sources.co_sb26_189, in: ['US-CO'], from: '2027-01-01' } } },
    agents: { ...s.agents, items: s.agents.items.map((a, i) => ({ ...a, where: agentWhere(a.agentId, i) })) },
    whereAsOf: '2026-12-06', whereSummary: { set: 6, notSet: 0, bySource: { naic_bulletin: 6, nydfs_500: 6, co_sb26_189: 0 } },
    ...x,
  };
}

describe('readPackStatus: where agents operate', () => {
  it('keeps the day, the summary, each agent’s answer and each source’s reach', () => {
    const r = readPackStatus(wire())!;
    expect(r.whereAsOf).toBe('2026-12-06');
    expect(r.whereSummary).toEqual({ set: 6, notSet: 0, bySource: { naic_bulletin: 6, nydfs_500: 6, co_sb26_189: 0 } });
    expect(r.agents.items.every((a) => a.where?.codes?.[0] === 'US-NY')).toBe(true);
    expect(r.pack.sources.co_sb26_189).toMatchObject({ in: ['US-CO'], from: '2027-01-01' });
  });

  it('an older engine (no new fields): the reply loads and nothing new is kept', () => {
    const r = readPackStatus(sampleStatus())!;
    expect(r).not.toBeNull();
    expect(r.whereAsOf).toBeNull();
    expect(r.whereSummary).toBeNull();
    expect(r.agents.items.every((a) => a.where === null)).toBe(true);
    expect(Object.values(r.pack.sources).some((s) => 'in' in s || 'from' in s)).toBe(false);
  });

  it('without the engine’s day, a place or date is never shown from in/from or a stray where', () => {
    for (const whereAsOf of [undefined, null, '', 'today', '2026-13-40', 20261206]) {
      const r = readPackStatus(wire({ whereAsOf }))!;
      expect(r.whereAsOf).toBeNull();
      expect(r.whereSummary).toBeNull();
      expect(r.agents.items.every((a) => a.where === null)).toBe(true);
      expect(Object.values(r.pack.sources).some((s) => 'in' in s || 'from' in s)).toBe(false);
    }
  });

  it('a bad where is that agent’s alone: ignored, and the reply still loads', () => {
    const bad: unknown[] = [
      'US-NY', { codes: ['US-ZZ'], notHere: [], notYet: [] }, { codes: ['US', 'US-NY'], notHere: [], notYet: [] }, { codes: [], notHere: [], notYet: [] },
      { codes: ['US-NY'], notHere: 'nydfs_500', notYet: [] }, { codes: ['US-NY'], notHere: [], notYet: [{ source: 'co_sb26_189', from: 'next year' }] },
    ];
    const r = readPackStatus(wire({}, (_id, i) => (i === 0 ? { codes: null, notHere: [], notYet: [{ source: 'co_sb26_189', from: '2027-01-01' }] } : bad[i % bad.length])))!;
    expect(r).not.toBeNull();
    expect(r.agents.items[0].where).toEqual({ codes: null, notHere: [], notYet: [{ source: 'co_sb26_189', from: '2027-01-01' }] });
    expect(r.agents.items.slice(1).every((a) => a.where === null)).toBe(true);
    // Rows, counts and statuses are exactly the reply's.
    expect(r.agents.items.map((a) => a.rows)).toEqual(sampleStatus().agents.items.map((a) => a.rows));
    expect(r.checks).toEqual(sampleStatus().checks);
  });

  it('a bad summary or a bad source reach is dropped on its own', () => {
    for (const whereSummary of [undefined, null, 'six', { set: 1 }, { set: 1, notSet: 0, bySource: { naic_bulletin: '6' } }, { set: -1, notSet: 0, bySource: {} }, { set: 1.5, notSet: 0, bySource: {} }]) {
      const r = readPackStatus(wire({ whereSummary }))!;
      expect(r.whereSummary).toBeNull();
      expect(r.whereAsOf).toBe('2026-12-06');
      expect(r.agents.items[0].where).not.toBeNull();
    }
    const s = sampleStatus();
    const r = readPackStatus(wire({ pack: { ...s.pack, sources: { naic_bulletin: { ...s.pack.sources.naic_bulletin, in: 'US', from: 20270101 }, nydfs_500: { ...s.pack.sources.nydfs_500, in: [], from: '2027-02-30' } } } }))!;
    expect(r.pack.sources.naic_bulletin).toEqual(s.pack.sources.naic_bulletin);
    // A reach that isn't a place list ("US" with others, a place twice, one this build doesn't list) is dropped the same way.
    for (const places of [['US', 'US-NY'], ['US-NY', 'US-NY'], ['US-ZZ']]) {
      const odd = readPackStatus(wire({ pack: { ...s.pack, sources: { nydfs_500: { ...s.pack.sources.nydfs_500, in: places } } } }))!;
      expect(odd.pack.sources.nydfs_500).toEqual(s.pack.sources.nydfs_500);
    }
    expect(r.pack.sources.nydfs_500).toEqual(s.pack.sources.nydfs_500);
  });

  it('readAgentWhere and readWhereSummary answer null for anything that isn’t the shape', () => {
    for (const v of [null, undefined, 7, [], {}, { codes: null }, { codes: null, notHere: [], notYet: {} }]) expect(readAgentWhere(v)).toBeNull();
    for (const v of [null, undefined, 7, [], {}]) expect(readWhereSummary(v)).toBeNull();
  });
});

describe('agent_jurisdictions_get', () => {
  it('asks for one agent and reads its places and version', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', agents: [{ agentId: 'a1', codes: ['US-NY', 'US-CO'], version: 3, updatedBy: 'user:sample', updatedAt: '2026-12-05T12:00:00.000Z' }] }));
    await expect(agentJurisdictionsGet('f1', 'a1')).resolves.toEqual({ agentId: 'a1', codes: ['US-CO', 'US-NY'], version: 3 });
    expect(sent()).toEqual({ action: 'agent_jurisdictions_get', fleet_id: 'f1', agent_id: 'a1' });
  });
  it('no entry for the agent is not set, at version 0', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', agents: [] }));
    await expect(agentJurisdictionsGet('f1', 'a1')).resolves.toEqual({ agentId: 'a1', codes: null, version: 0 });
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', agents: [{ agentId: 'other', codes: ['US'], version: 1 }] }));
    await expect(agentJurisdictionsGet('f1', 'a1')).resolves.toEqual({ agentId: 'a1', codes: null, version: 0 });
  });
  it('an entry kept after a clear (codes null) is not set, at its own version', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', agents: [{ agentId: 'a1', codes: null, version: 5 }] }));
    await expect(agentJurisdictionsGet('f1', 'a1')).resolves.toEqual({ agentId: 'a1', codes: null, version: 5 });
  });
  it('a reply it can’t read, or one for another fleet or for none, is a failure, never "not set"', async () => {
    for (const body of [{ agents: 'none' }, { fleetId: 'f2', agents: [] }, { agents: [] }, { agents: [{ agentId: 'a1', codes: ['US'], version: 1 }] }, { fleetId: 'f1', agents: [{ agentId: 'a1', codes: null }] }, { fleetId: 'f1', agents: [{ agentId: 'a1', codes: ['US-ZZ'], version: 1 }] }, { fleetId: 'f1', agents: [{ agentId: 'a1', codes: ['US'], version: '1' }] }, { fleetId: 'f1', agents: [{ agentId: 'a1', codes: [], version: 1 }] }]) {
      fetchMock.mockImplementation(async () => reply(body));
      await expect(agentJurisdictionsGet('f1', 'a1')).rejects.toBeInstanceOf(WhiteRoomApiError);
    }
  });
});

describe('agent_jurisdictions_set', () => {
  it('sends the list with the version it was read at, and null to clear', async () => {
    fetchMock.mockImplementation(async () => reply({ success: true, agentId: 'a1', codes: ['US'], version: 4 }));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 3)).resolves.toEqual({ kind: 'saved', codes: ['US'], version: 4 });
    expect(sent()).toEqual({ action: 'agent_jurisdictions_set', fleet_id: 'f1', agent_id: 'a1', codes: ['US'], base_version: 3 });
    fetchMock.mockImplementation(async () => reply({ success: true, agentId: 'a1', codes: null }));
    await expect(agentJurisdictionsSet('f1', 'a1', null, 4)).resolves.toEqual({ kind: 'saved', codes: null, version: 0 });
    expect(sent(1)).toMatchObject({ codes: null, base_version: 4 });
  });
  it('a stale version comes back with what is stored when the engine sends it, and without when it doesn’t', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'Someone else changed this.', reason: 'stale', codes: ['US-NJ'], version: 7 }, 409));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 3)).resolves.toEqual({ kind: 'stale', stored: { codes: ['US-NJ'], version: 7 } });
    fetchMock.mockImplementation(async () => reply({ error: 'Someone else changed this.', reason: 'stale', codes: null, version: 0 }, 409));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 3)).resolves.toEqual({ kind: 'stale', stored: { codes: null, version: 0 } });
    fetchMock.mockImplementation(async () => reply({ error: 'Someone else changed this.', reason: 'stale' }, 409));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 3)).resolves.toEqual({ kind: 'stale', stored: null });
  });
  it('any other refusal throws with the engine’s code: a closed fleet’s 409, a bad code, an unknown agent', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'This fleet is closed.' }, 409));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 0)).rejects.toMatchObject({ status: 409, reason: 'This fleet is closed.' });
    fetchMock.mockImplementation(async () => reply({ error: 'Not a place.', reason: 'bad_codes' }, 400));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 0)).rejects.toMatchObject({ status: 400, code: 'bad_codes' });
    fetchMock.mockImplementation(async () => reply({ error: 'No such agent.', reason: 'agent_not_found' }, 404));
    await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 0)).rejects.toMatchObject({ status: 404, code: 'agent_not_found' });
  });
  it('a success it can’t read is a failure', async () => {
    for (const body of [{ success: true, codes: ['US-ZZ'], version: 1 }, { success: true, codes: ['US'] }, { success: false, codes: ['US'], version: 1 }, {}]) {
      fetchMock.mockImplementation(async () => reply(body));
      await expect(agentJurisdictionsSet('f1', 'a1', ['US'], 0)).rejects.toBeInstanceOf(WhiteRoomApiError);
    }
  });
});

describe('the Setup panel’s read', () => {
  const failing = (e: unknown) => async () => { throw e; };
  it('hides for an older engine, the feature off, a non-owner or the plan', async () => {
    const hidden = { kind: 'hidden' };
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.')))).toEqual(hidden);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 404', 404, 'Not available.', 'not_available')))).toEqual(hidden);
    expect(await readWhere('f1', 'a1', failing(new ControlDeniedError('Only the fleet’s owner can do this.')))).toEqual(hidden);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 403', 403, 'Plan needed.', 'plan_required')))).toEqual(hidden);
  });
  it('says it couldn’t load for anything else, never "not set"', async () => {
    const error = { kind: 'error' };
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 503', 503)))).toEqual(error);
    // An expired session is not "no pack on": the panel stays and says so.
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 401', 401)))).toEqual(error);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('Network error')))).toEqual(error);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('Unexpected agent_jurisdictions_get reply', 200)))).toEqual(error);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 404', 404, 'Gone.')))).toEqual(error);
    expect(await readWhere('f1', 'a1', failing(new WhiteRoomApiError('HTTP 400', 400, 'fleet_id is wrong')))).toEqual(error);
  });
  it('shows what is stored', async () => {
    expect(await readWhere('f1', 'a1', async () => ({ agentId: 'a1', codes: ['US'], version: 2 }))).toEqual({ kind: 'ok', codes: ['US'], version: 2 });
    expect(await readWhere('f1', 'a1', async () => ({ agentId: 'a1', codes: null, version: 0 }))).toEqual({ kind: 'ok', codes: null, version: 0 });
  });
  it('is only for a fleet with compliance checks on', () => {
    expect(packOn({ kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1' } }, 'f1')).toBe(true);
    expect(packOn({ kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1', on: [] } }, 'f1')).toBe(false);
    // A list read for another fleet never turns the panel on.
    expect(packOn({ kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f2' } }, 'f1')).toBe(false);
    for (const kind of ['loading', 'hidden', 'error'] as const) expect(packOn({ kind }, 'f1')).toBe(false);
  });
});

describe('the Setup panel’s save', () => {
  const current = { kind: 'ok' as const, codes: ['US-NY'], version: 3 };
  const get = vi.fn(async () => ({ agentId: 'a1', codes: ['US-NJ'] as string[] | null, version: 9 }));
  beforeEach(() => get.mockClear());

  it('sends the version it read, and shows what was saved or cleared', async () => {
    const set = vi.fn(async (_f: string, _a: string, codes: string[] | null) => ({ kind: 'saved' as const, codes, version: codes ? 4 : 0 }));
    expect(await saveWhere('f1', 'a1', ['US'], current, { set, get })).toEqual({ load: { kind: 'ok', codes: ['US'], version: 4 }, note: { tone: 'ok', text: 'Saved.' } });
    expect(set).toHaveBeenLastCalledWith('f1', 'a1', ['US'], 3);
    expect(await saveWhere('f1', 'a1', null, current, { set, get })).toEqual({ load: { kind: 'ok', codes: null, version: 0 }, note: { tone: 'ok', text: 'Cleared.' } });
    expect(get).not.toHaveBeenCalled();
  });
  it('refused 409: shows the stored list and says so, from the refusal when it carries one', async () => {
    const got = await saveWhere('f1', 'a1', ['US'], current, { set: async () => ({ kind: 'stale', stored: { codes: ['US-CO'], version: 5 } }), get });
    expect(got).toEqual({ load: { kind: 'ok', codes: ['US-CO'], version: 5 }, note: { tone: 'warn', text: STALE_NOTE } });
    expect(STALE_NOTE).toBe('Someone else changed this. It’s been reloaded.');
    expect(get).not.toHaveBeenCalled();
  });
  it('refused 409 with no list in the refusal: reads it again; if that fails too, it says it couldn’t load', async () => {
    const stale = async () => ({ kind: 'stale' as const, stored: null });
    expect(await saveWhere('f1', 'a1', ['US'], current, { set: stale, get })).toEqual({ load: { kind: 'ok', codes: ['US-NJ'], version: 9 }, note: { tone: 'warn', text: STALE_NOTE } });
    expect(get).toHaveBeenCalledTimes(1);
    expect(await saveWhere('f1', 'a1', ['US'], current, { set: stale, get: async () => { throw new Error('net'); } })).toEqual({ load: { kind: 'error' }, note: null });
  });
  it('an agent the engine doesn’t know: says so and keeps what was there', async () => {
    const got = await saveWhere('f1', 'a1', ['US'], current, { set: async () => { throw new WhiteRoomApiError('HTTP 404', 404, 'No such agent.', 'agent_not_found'); }, get });
    expect(got).toEqual({ load: current, note: { tone: 'bad', text: UNKNOWN_AGENT } });
    expect(UNKNOWN_AGENT).toBe('This agent isn’t known to WhiteRoom yet.');
  });
  it('any other failure keeps what was there: the engine’s reason, else Try again', async () => {
    const refused = await saveWhere('f1', 'a1', ['US'], current, { set: async () => { throw new WhiteRoomApiError('HTTP 409', 409, 'This fleet is closed.'); }, get });
    expect(refused).toEqual({ load: current, note: { tone: 'bad', text: 'This fleet is closed.' } });
    const lost = await saveWhere('f1', 'a1', ['US'], current, { set: async () => { throw new Error('net'); }, get });
    expect(lost).toEqual({ load: current, note: { tone: 'bad', text: 'Couldn’t save. Try again.' } });
  });
});

describe('the Setup panel, drawn', () => {
  const draw = (load: WhereLoad, x: Partial<Parameters<typeof WherePanelView>[0]> = {}) => renderToStaticMarkup(h(WherePanelView, { load, onSave: () => {}, onRetry: () => {}, ...x }));
  it('shows nothing while loading, and nothing when hidden (no pack on, an older engine, not the owner)', () => {
    expect(draw({ kind: 'loading' })).toBe('');
    expect(draw({ kind: 'hidden' })).toBe('');
  });
  it('a failed read says so with a retry, and offers no form', () => {
    const html = draw({ kind: 'error' });
    expect(html).toContain(LOAD_FAILED);
    expect(LOAD_FAILED).toBe('Couldn’t load. Try again.');
    expect(html).toContain('>Try again</button>');
    expect(html).not.toContain('type="radio"');
  });
  it('not set: amber, both choices unpicked, Save off, no Clear, and the "You told us" line', () => {
    const html = draw({ kind: 'ok', codes: null, version: 0 });
    expect(html).toContain('Where it operates');
    expect(html).toMatch(/data-where-now="true"><span style="color:var\(--warn-tx\)">Not set<\/span>/);
    expect(html).toContain('Every US state');
    expect(html).toContain('Some states');
    expect(html).not.toContain('checked=""');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
    expect(html).not.toContain('>Clear</button>');
    expect(html).toContain('You told us. WhiteRoom doesn’t decide which laws apply.');
    expect(html).not.toMatch(/jurisdiction|Operational area/i);
  });
  it('some states: their names as chips, a closed list of the rest to add from, and Clear', () => {
    const html = draw({ kind: 'ok', codes: ['US-CO', 'US-NY'], version: 3 });
    expect(html).toContain('data-where-now="true">Colorado, New York</p>');
    expect(html).toContain('aria-label="Remove Colorado"');
    expect(html).toContain('aria-label="Remove New York"');
    expect(html.match(/<option /g)).toHaveLength(1 + 54);
    expect(html).not.toContain('<option value="US-NY"');
    expect(html).toContain('<option value="US-TX">Texas</option>');
    // A closed list: no free-text field anywhere in the panel.
    expect(html).not.toMatch(/<input(?![^>]*type="radio")/);
    expect(html).toContain('>Clear</button>');
  });
  it('every US state: that choice picked, no picker', () => {
    const html = draw({ kind: 'ok', codes: ['US'], version: 2 });
    expect(html).toContain('data-where-now="true">Every US state</p>');
    expect(html).not.toContain('<select');
    expect(html).toMatch(/<input type="radio"[^>]*checked=""[^>]*\/>Every US state/);
  });
  it('shows a save’s note in words', () => {
    expect(draw({ kind: 'ok', codes: ['US'], version: 2 }, { note: { tone: 'warn', text: STALE_NOTE } })).toMatch(/role="status"[^>]*>Someone else changed this\. It’s been reloaded\./);
    expect(draw({ kind: 'ok', codes: null, version: 0 }, { note: { tone: 'bad', text: UNKNOWN_AGENT } })).toContain(UNKNOWN_AGENT);
  });
});

describe('Setup’s closed row', () => {
  const base = { taskType: 'sample task', costNotScored: false };
  const part = (where: Parameters<typeof setupSummary>[0]['where']) => setupSummary({ ...base, where }).find((p) => p.label === 'Where:');
  it('says the places, every US state, or not set (amber)', () => {
    expect(part(['US-CO', 'US-NY'])).toEqual({ label: 'Where:', value: 'CO, NY' });
    expect(part(['US'])).toEqual({ label: 'Where:', value: 'every US state' });
    expect(part(null)).toEqual({ label: 'Where:', value: 'not set', warn: true });
    expect(part('error')).toEqual({ label: 'Where:', value: 'couldn’t load' });
  });
  it('says nothing when there is no panel, and is otherwise as it was', () => {
    expect(part(undefined)).toBeUndefined();
    expect(setupSummary(base)).toEqual([{ label: 'Task type', value: 'sample task' }]);
  });
});

describe('the action lists', () => {
  it('both actions are the owner’s, through the BFF; neither is a reviewer’s', () => {
    for (const a of ['agent_jurisdictions_get', 'agent_jurisdictions_set']) {
      expect(DASHBOARD_ONLY_ACTIONS.has(a)).toBe(true);
      expect(REVIEWER_ACTIONS.has(a)).toBe(false);
    }
  });
  it('records who set it; the read is not recorded', () => {
    expect(RECORDED_ACTIONS.has('agent_jurisdictions_set')).toBe(true);
    expect(RECORDED_ACTIONS.has('agent_jurisdictions_get')).toBe(false);
  });
});

describe('compliance events: where it operates changed', () => {
  const page = (events: unknown[]) => ({ fleetId: 'f1', events, nextCursor: null, reachedStart: true, hasLegacyEvents: false });
  const ev = (details: unknown) => ({ type: 'agent_jurisdictions_changed', time: '2026-12-05T12:00:00.000001Z', seq: 12, details });
  it('is listed with its agent, the places added and removed, and who', () => {
    const r = readComplianceEvents(page([ev({ agentId: 'a1', added: ['US-NY'], removed: ['US'], by: 'user:u1', extra: 'dropped' })]))!;
    expect(r.events).toEqual([{ type: 'agent_jurisdictions_changed', time: '2026-12-05T12:00:00.000001Z', seq: 12, agentId: 'a1', added: ['US-NY'], removed: ['US'], by: 'user:u1' }]);
    expect(eventText(r.events[0])).toBe('Where it operates changed: added New York; removed Every US state');
  });
  it('reads plainly with nothing added or removed, and with codes this build doesn’t list', () => {
    expect(eventText({ type: 'agent_jurisdictions_changed', time: 't', seq: 1 })).toBe('Where it operates changed');
    expect(eventText({ type: 'agent_jurisdictions_changed', time: 't', seq: 1, added: [], removed: ['US-CO', 'XX-1'] })).toBe('Where it operates changed: removed Colorado, XX-1');
  });
  it('a detail of the wrong kind makes the page unreadable, as for the other types', () => {
    expect(readComplianceEvents(page([ev({ agentId: 'a1', added: 'US-NY', removed: [], by: 'u1' })]))).toBeNull();
  });
  it('a full page of this type is a full page: none is dropped', () => {
    const events = Array.from({ length: 50 }, (_, i) => ({ ...ev({ agentId: `a${i}`, added: ['US'], removed: [], by: 'u1' }), seq: 100 - i }));
    expect(readComplianceEvents(page(events))!.events).toHaveLength(50);
  });
});

describe('the exam export', () => {
  it('a save during the export reads as its own refusal, amber, with nothing to fix in the register', () => {
    const r = exportRefusal(409, { reason: 'where_changed', detail: ['claims-intake'] });
    expect(r).toEqual({ reason: 'where_changed', text: WHERE_CHANGED_TEXT });
    expect(WHERE_CHANGED_TEXT).toBe('Where an agent operates changed while the export ran. Export again.');
    expect(r.text).not.toMatch(/register/i);
    // The register's refusal is unchanged.
    expect(exportRefusal(409, { reason: 'register_changed', detail: ['claims-intake'] })).toMatchObject({ reason: 'register_changed', agents: ['claims-intake'] });
  });

  it('mapping version 1 (flag off, an older engine): reads and prints as before, with no where section', () => {
    const v1 = sampleSignedExport(true);
    expect(readSignedExport(JSON.parse(JSON.stringify(v1)))).not.toBeNull();
    expect(v1.export.agents.every((a) => exportWhereOf(a) === null)).toBe(true);
    const html = examExportHtml(v1);
    expect(html).not.toContain('Where each agent operates');
    expect(html).not.toContain('data-where-agent');
  });

  it('mapping version 2: one card per agent with the "You told us" mark and the regulations that apply, by name', () => {
    const v2 = sampleSignedExport(true, true);
    expect(readSignedExport(JSON.parse(JSON.stringify(v2)))).not.toBeNull();
    const html = examExportHtml(v2);
    expect(html).toContain('<h2>Where each agent operates</h2>');
    expect(html.match(/data-where-agent=/g)).toHaveLength(3);
    const card = (id: string) => html.slice(html.indexOf(`data-where-agent="${id}"`)).split('</div>')[0];
    expect(card('claims-intake')).toContain('Where it operates: Colorado, New York <span class="mark mark-you_told_us">You told us</span>');
    expect(card('claims-intake')).toContain('Regulations that apply: NAIC Model Bulletin: Use of Artificial Intelligence Systems by Insurers; 23 NYCRR Part 500');
    expect(card('claims-intake')).toContain('Not in force yet: Colorado SB 26-189 (from Jan 1, 2027)');
    expect(card('policy-helper')).toContain('Where it operates: Texas');
    expect(card('policy-helper')).toContain('Not where this agent operates: 23 NYCRR Part 500');
    expect(card('triage-bot')).toContain('Not set');
    expect(card('triage-bot')).toContain('Not set: every regulation in the pack is listed for this agent.');
    expect(html).toContain('Mapping version 2');
  });

  it('a where it can’t read is left out for that agent; the export still reads and prints', () => {
    const v2 = sampleSignedExport(true, true);
    const agents = v2.export.agents.map((a, i) => (i === 0 ? { ...a, where: { source: 'you_told_us', codes: ['US-ZZ'] } } : i === 1 ? { ...a, where: 'Texas' } : { ...a, regulations: { applies: 'all' } }));
    const odd = { ...v2, export: { ...v2.export, agents, pack: { ...v2.export.pack, sources: 'none' } } };
    expect(readSignedExport(JSON.parse(JSON.stringify(odd)))).not.toBeNull();
    expect(exportWhereOf(agents[0])).toBeNull();
    expect(exportWhereOf(agents[1])).toBeNull();
    expect(exportWhereOf(agents[2])).toEqual({ codes: null, note: 'Not set: every regulation in the pack is listed for this agent.', regulations: null });
    const html = examExportHtml(odd);
    expect(html.match(/data-where-agent=/g)).toHaveLength(1);
    expect(html).not.toContain('Regulations that apply');
    expect(exportSourceName('none', 'nydfs_500')).toBe('nydfs_500');
    expect(exportSourceName({ nydfs_500: { name: ' Sample Rule ' } }, 'nydfs_500')).toBe('Sample Rule');
  });

  it('escapes what the export carries', () => {
    const v2 = sampleSignedExport(true, true);
    const agents = v2.export.agents.map((a) => ({ ...a, where: { source: 'you_told_us', codes: null, note: '<img src=x onerror=1>' } }));
    const html = examExportHtml({ ...v2, export: { ...v2.export, agents, pack: { ...v2.export.pack, sources: { naic_bulletin: { name: '<script>x</script>' } } } } });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>x</script>');
  });
});

describe('the sample data', () => {
  it('answers each source as the spec’s rule does for the sample pack', () => {
    const on = withWhere(sampleView(), 'on');
    const sources = on.status.pack.sources;
    expect(sampleWhere(null, sources)).toEqual({ codes: null, notHere: [], notYet: [{ source: 'co_sb26_189', from: '2027-01-01' }] });
    expect(sampleWhere(['US-TX'], sources).notHere).toEqual(['nydfs_500']);
    expect(sampleWhere(['US'], sources).notHere).toEqual([]);
    expect(sampleWhere(['US-CO'], sources)).toEqual({ codes: ['US-CO'], notHere: ['nydfs_500'], notYet: [{ source: 'co_sb26_189', from: '2027-01-01' }] });
    expect(on.status.whereSummary).toEqual({ set: 4, notSet: 2, bySource: { naic_bulletin: 6, nydfs_500: 5, co_sb26_189: 0 } });
  });
  it('leaves the reply alone without a mode: an older engine, the feature off, or a failed read', () => {
    const v = sampleView();
    expect(withWhere(v, null)).toBe(v);
    expect(withWhere(v, 'old')).toBe(v);
  });
});

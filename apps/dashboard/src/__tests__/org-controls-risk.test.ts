import { describe, expect, it } from 'vitest';
import { buildAgents, riskStrip, untested90 } from '@/lib/org-overview';
import { AGENT_KEY, caughtBy, cellOf, controlRows, controlTotals, offWhereRegulated, regulatedFleets } from '@/lib/org-controls';
import { regulationRows, riskGrid, riskList, riskTiles, testedText, pickShow } from '@/lib/org-risk';
import type { LiveFleet, OrgRegisterRow, SnapshotControl } from '@/lib/org-snapshot';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const c = (ruleType: string, mode: SnapshotControl['mode'], rules = 1, blocked = 0, flagged = 0, changed = 0): SnapshotControl => ({ ruleType, mode, rules, blocked, flagged, changed });
const fleet = (fleetId: string, extra: Partial<LiveFleet> = {}): LiveFleet =>
  ({ fleetId, exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents: [], ...extra });
const pack = (ids: string[], notApplying: Record<string, string[]> = {}) => ({ packId: 'p', regulations: ids.map((id) => ({ id, name: id.toUpperCase() })), notApplying });
const reg = (fleetId: string, agentId: string, r: Partial<OrgRegisterRow> = {}): OrgRegisterRow =>
  ({ fleetId, agentId, status: 'in_use', riskRating: null, decisionRole: null, lastTestedOn: null, evidenceCount: 0, ...r });

describe('untested90', () => {
  it('counts a missing or unreadable test date as untested', () => {
    const [x] = buildAgents([fleet('f', { agents: [{ agentId: 'x', lastCallHour: null, models: [] }] })], []);
    expect(untested90({ ...x, lastTestedOn: null }, NOW)).toBe(true);
    expect(untested90({ ...x, lastTestedOn: 'not a date' }, NOW)).toBe(true);
    expect(untested90({ ...x, lastTestedOn: '2026-12-01' }, NOW)).toBe(false);
    expect(untested90({ ...x, lastTestedOn: '2026-08-01' }, NOW)).toBe(true);
    expect(testedText('not a date', NOW)).toBe('Never');
    expect(testedText('2026-12-20', NOW)).toBe('Today');
    // An unreadable date sorts with never tested, first, and the order holds.
    const list = riskList([{ ...x, name: 'b', lastTestedOn: '2026-12-01' }, { ...x, name: 'a', lastTestedOn: 'bad' }, { ...x, name: 'c', lastTestedOn: null }], null, 'all', NOW);
    expect(list.map((a) => a.name)).toEqual(['a', 'c', 'b']);
  });
});

describe('controls', () => {
  const A = fleet('a', {
    controls: [c('keyword', 'watch', 2, 0, 5), c('keyword', 'enforce', 1, 7, 1), c('outside_then_send', 'watch', 1, 0, 3), c('trim_results', 'enforce', 1, 0, 0, 40), c('future_rule', 'enforce')],
    agentKey: 'enforce', packs: [pack(['naic'])],
    agents: [{ agentId: 'x', lastCallHour: null, models: [] }],
  });
  const B = fleet('b', { controls: [c('spend_cap', 'enforce', 1, 2), c('loop_breaker', 'off', 0)] });

  it('always shows the core controls, adds others that are on somewhere, and groups by the Controls page headings', () => {
    const rows = controlRows([A, B]);
    expect(rows.map((r) => r.label)).toEqual([
      'Keywords', 'Data sending', 'Data deletion', 'Spend cap', 'Model routing', 'Old tool results', 'One key per agent', 'A rule this version can’t show',
    ]);
    expect(rows.map((r) => r.category)).toEqual(['Data protection', 'Data protection', 'Data protection', 'Reliability', 'Cost', 'Cost', 'Fleet settings', 'Other']);
    // Off everywhere: no row (loop_breaker); unknown types share one row.
    expect(controlRows([B]).map((r) => r.key)).toEqual(['keyword', 'data_sending', 'data_deletion', 'spend_cap', 'model_route']);
  });

  it('orders the optional rows as the fleet’s own Controls page does, not by name', () => {
    const keys = controlRows([fleet('z', { controls: [c('block_streak', 'watch'), c('call_rate', 'enforce')] })]).map((r) => r.key);
    expect(keys.indexOf('call_rate')).toBeLessThan(keys.indexOf('block_streak'));
  });

  it('takes the strongest mode across a row\'s rules and sums their counts', () => {
    const rows = controlRows([A, B]);
    const row = (k: string) => rows.find((r) => r.key === k)!;
    expect(cellOf(A, row('keyword'))).toEqual({ mode: 'enforce', rules: 3, blocked: 7, flagged: 6, changed: 0 });
    expect(cellOf(A, row('data_sending'))).toMatchObject({ mode: 'watch', rules: 1, flagged: 3 });
    expect(cellOf(B, row('keyword'))).toMatchObject({ mode: 'off', rules: 0 });
    // One key per agent: its mode only, never counts.
    expect(cellOf(A, row(AGENT_KEY))).toEqual({ mode: 'enforce', rules: null, blocked: null, flagged: null, changed: null });
    expect(caughtBy([A, B], row('trim_results'))).toEqual({ blocked: 0, flagged: 0, changed: 40 });
  });

  it('totals cells on and what they caught, skipping fleets the engine doesn’t know', () => {
    const rows = controlRows([A, B, fleet('c')]);
    const t = controlTotals([A, B, fleet('c'), { fleetId: 'gone', exists: false }], rows);
    // A: keyword, trim, agent key, other enforced; data sending watching. B: spend cap enforced.
    expect(t).toEqual({ enforced: 5, alerting: 0, watching: 1, blocked: 9, flagged: 9, changed: 40 });
  });

  it('a control whose strongest rule only alerts is Alert only: above Watch, below Enforce, counted apart', () => {
    const F = fleet('f', { controls: [c('keyword', 'alert', 1, 0, 30), c('keyword', 'watch', 1), c('spend_cap', 'alert', 1), c('spend_cap', 'enforce', 1, 2)] });
    const rows = controlRows([F]);
    const row = (k: string) => rows.find((r) => r.key === k)!;
    expect(cellOf(F, row('keyword'))).toMatchObject({ mode: 'alert', rules: 2 });
    expect(cellOf(F, row('spend_cap'))).toMatchObject({ mode: 'enforce', rules: 2 });
    expect(controlTotals([F], rows)).toMatchObject({ enforced: 1, alerting: 1, watching: 0 });
    // On is on: an Alert only control isn't "off where a regulation applies".
    const R = fleet('r', { controls: [c('keyword', 'alert', 1)], packs: [pack(['naic'])], agents: [{ agentId: 'x', lastCallHour: null, models: [] }] });
    const off = offWhereRegulated([R], buildAgents([R], [])).map((o) => o.row.key);
    expect(off).toContain('data_deletion');
    expect(off).not.toContain('keyword');
  });

  it('counts core controls off only in fleets where a regulation applies, the same on Overview and Controls', () => {
    const agents = buildAgents([A, B], []);
    const off = offWhereRegulated([A, B], agents);
    // A has a pack and a regulated agent; B has neither.
    expect(off.map((o) => `${o.fleetId}:${o.row.key}`)).toEqual(['a:spend_cap', 'a:data_deletion', 'a:model_route']);
    expect(riskStrip(agents, [A, B], NOW).controlsOff).toBe(3);
  });

  it('a regulated fleet whose only agents are retired or unnamed has no control off where a regulation applies', () => {
    const R = fleet('r', { packs: [pack(['naic'])], agents: [{ agentId: 'old-bot', lastCallHour: null, models: [] }, { agentId: null, lastCallHour: null, models: [] }] });
    const agents = buildAgents([R], [reg('r', 'old-bot', { status: 'retired' })]);
    // Both agents still carry the pack's regulation; the old rule (any agent with one) would count the fleet.
    expect(agents.every((a) => a.regulations.includes('naic'))).toBe(true);
    expect(regulatedFleets(agents).size).toBe(0);
    expect(offWhereRegulated([R], agents)).toEqual([]);
    expect(riskStrip(agents, [R], NOW).controlsOff).toBe(0);
  });
});

describe('risk and compliance', () => {
  const F = fleet('f', {
    packs: [pack(['naic', 'co'], { low: ['co'] })],
    agents: [{ agentId: null, lastCallHour: '2026-12-12T09:00:00Z', models: [] }],
  });
  const G = fleet('g');
  const register = [
    reg('f', 'high-ok', { riskRating: 'high', lastTestedOn: '2026-12-01', evidenceCount: 1 }),
    reg('f', 'high-old', { riskRating: 'high', lastTestedOn: '2026-08-01', evidenceCount: 1 }),
    reg('f', 'med-noev', { riskRating: 'medium', lastTestedOn: '2026-12-01' }),
    reg('f', 'low', { riskRating: 'low' }),
    reg('f', 'unrated'),
    reg('g', 'g-unrated'),
    reg('f', 'old-bot', { status: 'retired' }),
  ];
  const agents = buildAgents([F, G], register);

  it('counts named, not retired agents only, with gaps by the v1 rule, the same as the Overview strip', () => {
    expect(riskTiles(agents, NOW)).toEqual({ high: 2, highStale: 1, notRated: 2, evidencePct: 100, gaps: 4, gapsRegulated: 3 });
    expect(riskStrip(agents, [F, G], NOW)).toMatchObject({ high: 2, highStale: 1, gaps: 4, regulations: 2 });
    // A retired entry with no calls isn't listed at all; one that still calls stays on the map but out of risk.
    expect(agents.some((a) => a.name === 'old-bot')).toBe(false);
    const calling = buildAgents([fleet('f', { packs: F.packs, agents: [{ agentId: 'old-bot', lastCallHour: null, models: [] }] })], [reg('f', 'old-bot', { status: 'retired' })]);
    expect(calling.map((a) => a.retired)).toEqual([true]);
    expect(riskTiles(calling, NOW).gaps).toBe(0);
    expect(riskList(calling, null, 'all', NOW)).toEqual([]);
    expect(riskTiles([], NOW).evidencePct).toBeNull();
  });

  it('grids agents by fleet and level', () => {
    const g = riskGrid(agents, ['f', 'g']);
    expect(g.get('f')).toEqual({ high: 2, medium: 1, low: 1, none: 1 });
    expect(g.get('g')).toEqual({ high: 0, medium: 0, low: 0, none: 1 });
  });

  it('lists each regulation with its agents, fleets and gaps; not-here drops an agent', () => {
    expect(regulationRows(agents, [F, G], NOW)).toEqual([
      { id: 'naic', name: 'NAIC', agents: 5, fleets: ['f'], gaps: 3 },
      { id: 'co', name: 'CO', agents: 4, fleets: ['f'], gaps: 3 },
    ]);
  });

  it('filters by pick and show, riskiest and longest untested first', () => {
    const names = (l: { name: string }[]) => l.map((a) => a.name);
    expect(names(riskList(agents, null, 'gaps', NOW))).toEqual(['high-old', 'med-noev', 'g-unrated', 'unrated']);
    expect(names(riskList(agents, null, 'high', NOW))).toEqual(['high-old', 'high-ok']);
    expect(names(riskList(agents, { kind: 'cell', fleetId: 'f', level: 'low' }, 'all', NOW))).toEqual(['low']);
    expect(names(riskList(agents, { kind: 'level', level: 'none' }, 'all', NOW))).toEqual(['g-unrated', 'unrated']);
    expect(names(riskList(agents, { kind: 'regulation', id: 'co' }, 'all', NOW))).toEqual(['high-old', 'high-ok', 'med-noev', 'unrated']);
  });

  it('reads ?show= safely and words test dates', () => {
    expect(pickShow('high')).toBe('high');
    expect(pickShow('<script>')).toBe('gaps');
    expect(pickShow(null)).toBe('gaps');
    expect(testedText(null, NOW)).toBe('Never');
    expect(testedText('2026-12-12', NOW)).toBe('Today');
    expect(testedText('2026-12-11', NOW)).toBe('1 day ago');
    expect(testedText('2026-12-01', NOW)).toBe('11 days ago');
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildAgents, buildMap, flowsOf, gapOf, lastCallText, providerOf, riskStrip, tableRows, tiles, NOT_TOLD, MAP_H, OTHER,
} from '@/lib/org-overview';
import type { OrgRegisterRow, SnapshotFleet, SnapshotModel } from '@/lib/org-snapshot';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const m = (provider: string, model: string, calls: number, costMicros: number, maker = 'Anthropic', servedFrom = 'Anthropic API'): SnapshotModel =>
  ({ provider, model, calls, costMicros, maker, servedFrom, servedTag: provider.startsWith('a') && provider !== 'anthropic' ? 'seen' : 'fleet_setting' });
const fleet = (fleetId: string, agents: Array<{ agentId: string | null; models: SnapshotModel[]; lastCallHour?: string | null }>, extra: Partial<Extract<SnapshotFleet, { exists: true }>> = {}): SnapshotFleet =>
  ({ fleetId, exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents: agents.map((a) => ({ lastCallHour: '2026-12-12T09:00:00Z', ...a })), ...extra });
const reg = (fleetId: string, agentId: string, r: Partial<OrgRegisterRow> = {}): OrgRegisterRow =>
  ({ fleetId, agentId, status: 'in_use', riskRating: null, decisionRole: null, lastTestedOn: null, evidenceCount: 0, ...r });

// Acceptance 2: one agent with 2 models, one with 3.
const F1 = fleet('f1', [
  { agentId: 'two', models: [m('anthropic', 'claude-haiku-5-5', 30, 300), m('openai', 'gpt-5.4', 10, 500, 'OpenAI', 'OpenAI API')] },
  { agentId: 'three', models: [m('anthropic', 'claude-sonnet-5-5', 20, 400), m('bedrock-mantle', 'llama-4', 20, 40, 'Open source', 'Your AWS account'), m('azure-openai', 'my-deploy', 10, 100, 'Other', 'Your Azure tenant')] },
  { agentId: null, models: [m('anthropic', 'claude-haiku-5-5', 5, 50)] },
  { agentId: 'idle', models: [], lastCallHour: null },
]);

describe('buildAgents', () => {
  const agents = buildAgents([F1, { fleetId: 'gone', exists: false }], [reg('f1', 'two', { riskRating: 'high' }), reg('f1', 'registered-only'), reg('gone', 'ghost')]);
  const by = (name: string) => agents.find((a) => a.name === name)!;

  it('lists known, idle, unnamed and register-only agents once each (acceptance 7)', () => {
    expect(agents.map((a) => a.name).sort()).toEqual(['Unnamed agent', 'idle', 'registered-only', 'three', 'two']);
    expect(by('idle')).toMatchObject({ calls: 0, models: [], lastCallHour: null });
    expect(by('Unnamed agent')).toMatchObject({ agentId: null, calls: 5 });
    expect(by('registered-only')).toMatchObject({ fleetId: 'f1', calls: 0 });
  });

  it('gives each model its share of the agent\'s calls, summing to 100% (acceptance 2)', () => {
    for (const name of ['two', 'three']) expect(by(name).models.reduce((t, x) => t + x.share, 0)).toBeCloseTo(1);
    expect(by('two').models.map((x) => [x.model, x.share])).toEqual([['claude-haiku-5-5', 0.75], ['gpt-5.4', 0.25]]);
    expect(by('three')).toMatchObject({ calls: 50, costMicros: 540 });
  });

  it('names Azure and Bedrock by the route, others by maker, and infers the platform only from those', () => {
    expect(by('three').models.map((x) => x.provider)).toEqual(['Anthropic', 'AWS Bedrock', 'Azure OpenAI']);
    expect(providerOf('openai', 'Other')).toBe('Other');
    expect(by('two').platform).toEqual({ value: NOT_TOLD, source: 'none' });
    const aws = buildAgents([fleet('f', [{ agentId: 'a', models: [m('bedrock', 'claude-haiku-5-5', 9, 9)] }])], [])[0];
    expect(aws.platform).toEqual({ value: 'AWS', source: 'inferred' });
    // Runs on is Told only (P4): never inferred.
    expect(aws.runsOn).toEqual({ value: NOT_TOLD, source: 'none' });
    const az = buildAgents([fleet('f', [{ agentId: 'a', models: [m('azure-openai', 'my-deploy', 9, 9, 'OpenAI', 'Your Azure tenant')] }])], [])[0];
    expect(az.platform).toEqual({ value: 'Microsoft', source: 'inferred' });
  });

  it('takes only the register\'s risk and test facts', () => {
    expect(by('two')).toMatchObject({ risk: 'high', lastTestedOn: null, evidenceCount: 0 });
    expect(by('three').risk).toBeNull();
  });
});

describe('the map', () => {
  const agents = buildAgents([F1], []);

  it('counts each agent once per column, whatever its number of models (acceptance 2)', () => {
    const map = buildMap(flowsOf(agents, 'agents'), null, new Set());
    const col = (c: string) => map.nodes.filter((n) => n.col === c);
    expect(col('provider').find((n) => n.key === 'Anthropic')!.agents).toBe(3);
    expect(col('runsOn')).toHaveLength(1);
    expect(col('runsOn')[0]).toMatchObject({ key: NOT_TOLD, agents: 3 });
    // In "agents", each agent weighs 1 in all: its models split it by share.
    expect(map.total).toBeCloseTo(3);
    for (const c of ['runsOn', 'platform', 'provider', 'model']) expect(col(c).reduce((t, n) => t + n.v, 0)).toBeCloseTo(3);
  });

  it('stays inside the drawing and marks inferred platforms', () => {
    const map = buildMap(flowsOf(agents, 'calls'), null, new Set());
    for (const n of map.nodes) { expect(n.y).toBeGreaterThanOrEqual(-0.01); expect(n.y + n.h).toBeLessThanOrEqual(MAP_H + 0.01); }
    const aws = map.nodes.find((n) => n.col === 'platform' && n.key === 'AWS');
    expect(aws).toBeUndefined();
    expect(map.nodes.find((n) => n.col === 'platform' && n.key === NOT_TOLD)!.agents).toBe(3);
  });

  it('hatches a platform box by the inferred part of its weight, not its agent count', () => {
    const mixed = buildAgents([fleet('f', [
      { agentId: 'heavy', models: [m('bedrock', 'claude-haiku-5-5', 90, 1)] },
      ...Array.from({ length: 9 }, (_, i) => ({ agentId: `light${i}`, models: [m('anthropic', 'claude-haiku-5-5', 1, 1)] })),
    ])], []);
    const aws = buildMap(flowsOf(mixed, 'calls'), null, new Set()).nodes.find((n) => n.col === 'platform' && n.key === 'AWS')!;
    expect(aws).toMatchObject({ inferred: 1, inferredV: 90, v: 90 });
  });

  it('traces a pick: highlighted ribbons carry only the picked part', () => {
    const map = buildMap(flowsOf(agents, 'calls'), { col: 'provider', key: 'OpenAI' }, new Set());
    const hi = map.links.filter((l) => l.hi);
    expect(hi.length).toBeGreaterThan(0);
    expect(hi.every((l) => l.provider === 'OpenAI')).toBe(true);
    expect(map.nodes.find((n) => n.col === 'provider' && n.key === 'OpenAI')!.picked).toBe(10);
  });

  it('folds past six into Other until opened', () => {
    const many = buildAgents([fleet('f', Array.from({ length: 8 }, (_, i) => ({ agentId: `a${i}`, models: [m('anthropic', `model-${i}`, 10 + i, 1)] })))], []);
    const shut = buildMap(flowsOf(many, 'calls'), null, new Set()).nodes.filter((n) => n.col === 'model');
    expect(shut).toHaveLength(6);
    const other = shut.find((n) => n.key === OTHER)!;
    // The three quietest models fold.
    expect(other.label).toBe('Other 3');
    expect([...other.other!].sort()).toEqual(['model-0', 'model-1', 'model-2']);
    expect(buildMap(flowsOf(many, 'calls'), null, new Set(['model'])).nodes.filter((n) => n.col === 'model')).toHaveLength(8);
  });

  it('keeps a real "Other" provider pickable, apart from the fold bucket', () => {
    const agents = buildAgents([fleet('f', [{ agentId: 'a', models: [m('openai', 'house-model', 5, 1, 'Other', 'Your endpoint')] }])], []);
    const node = buildMap(flowsOf(agents, 'calls'), null, new Set()).nodes.find((n) => n.col === 'provider')!;
    expect(node).toMatchObject({ key: 'Other', label: 'Other', other: null, openable: false });
    const picked = buildMap(flowsOf(agents, 'calls'), { col: 'provider', key: 'Other' }, new Set()).nodes.find((n) => n.col === 'provider')!;
    expect(picked.picked).toBe(5);
  });

  it('draws nothing for an org with no calls', () => {
    expect(buildMap(flowsOf(buildAgents([fleet('f', [{ agentId: 'idle', models: [] }])], []), 'calls'), null, new Set())).toMatchObject({ nodes: [], links: [], total: 0 });
  });
});

describe('tiles and the risk strip', () => {
  it('adds up calls, spend, models and agents not told', () => {
    // Not told: named agents with no platform on record (two, three, idle); unnamed calls never count.
    expect(tiles(buildAgents([F1], []))).toEqual({ agents: 4, multiModel: 2, providers: 4, models: 5, calls: 95, costMicros: 1390, notTold: 3 });
  });

  it('counts high-risk agents, gaps where a regulation applies, and core controls off in regulated fleets', () => {
    const packs = [{ packId: 'insurance', regulations: [{ id: 'naic', name: 'NAIC' }, { id: 'co', name: 'Colorado' }], notApplying: {} }];
    const reg1 = fleet('r', [{ agentId: 'a', models: [m('anthropic', 'x', 1, 1)] }, { agentId: 'b', models: [m('anthropic', 'x', 1, 1)] }, { agentId: 'c', models: [m('anthropic', 'x', 1, 1)] }], {
      packs, controls: [{ ruleType: 'keyword', mode: 'enforce', rules: 1, blocked: 0, flagged: 0, changed: 0 }, { ruleType: 'outside_then_send', mode: 'watch', rules: 1, blocked: 0, flagged: 0, changed: 0 }],
    });
    const plain = fleet('p', [{ agentId: 'd', models: [m('anthropic', 'x', 1, 1)] }]);
    const agents = buildAgents([reg1, plain], [
      reg('r', 'a', { riskRating: 'high', lastTestedOn: '2026-12-01', evidenceCount: 2 }),
      reg('r', 'b', { riskRating: 'high', lastTestedOn: '2026-06-01', evidenceCount: 1 }),
      reg('r', 'c', { riskRating: 'low' }),
      reg('p', 'd', { riskRating: 'high' }),
    ]);
    // Spend limits, data deletion and model routing are off in r; p has no pack.
    // Gaps: b (high, tested in June) and d (high, never tested; a gap wherever it is, as on Risk and compliance).
    expect(riskStrip(agents, [reg1, plain], NOW)).toEqual({ high: 3, highStale: 2, gaps: 2, regulations: 2, controlsOff: 3 });
  });

  it('says what an agent\'s record is missing', () => {
    const a = buildAgents([fleet('f', [])], [reg('f', 'x')])[0];
    expect(gapOf(a, NOW)).toBe('No risk rating');
    expect(gapOf({ ...a, risk: 'medium', lastTestedOn: '2026-12-01' }, NOW)).toBe('No evidence on file');
    expect(gapOf({ ...a, risk: 'low' }, NOW)).toBeNull();
  });
});

describe('the table', () => {
  const agents = buildAgents([F1], [reg('f1', 'three', { riskRating: 'high' })]);
  it('filters by pick, quick filter and search, and sorts', () => {
    expect(tableRows(agents, { col: 'model', key: 'gpt-5.4' }, 'all', '', 'name', 1).map((a) => a.name)).toEqual(['two']);
    expect(tableRows(agents, null, 'multi', '', 'calls', -1).map((a) => a.name)).toEqual(['three', 'two']);
    expect(tableRows(agents, null, 'high', '', 'name', 1).map((a) => a.name)).toEqual(['three']);
    expect(tableRows(agents, null, 'all', 'LLAMA', 'name', 1).map((a) => a.name)).toEqual(['three']);
    expect(tableRows(agents, null, 'all', '', 'spend', -1).map((a) => a.name)).toEqual(['two', 'three', 'Unnamed agent', 'idle']);
  });

  it('says when an agent last called, to the hour', () => {
    expect(lastCallText('2026-12-12T12:00:00Z', NOW + 10 * 60_000)).toBe('this hour');
    expect(lastCallText('2026-12-12T09:00:00Z', NOW)).toBe('3 hr ago');
    expect(lastCallText('2026-12-11T06:00:00Z', NOW)).toBe('yesterday');
    expect(lastCallText('2026-12-10T09:00:00Z', NOW)).toBe('2 days ago');
    expect(lastCallText(null, NOW)).toBe('No calls');
  });
});

describe('scope of what counts', () => {
  it('leaves out register entries of fleets that are unavailable, capped or unknown to the engine', () => {
    const capped = fleet('cap', [{ agentId: 'busy', models: [m('anthropic', 'x', 5, 5)] }], { truncated: true });
    const agents = buildAgents([capped, { fleetId: 'unknown', exists: false }], [reg('cap', 'quiet'), reg('down', 'x'), reg('unknown', 'y')], ['down']);
    expect(agents.map((a) => a.name).sort()).toEqual(['busy']);
  });

  it('counts a regulation only where it applies to the agent (notApplying)', () => {
    const packs = [{ packId: 'insurance', regulations: [{ id: 'naic', name: 'NAIC' }, { id: 'co', name: 'Colorado' }], notApplying: { a: ['co'], b: ['naic', 'co'] } }];
    const f = fleet('r', [{ agentId: 'a', models: [m('anthropic', 'x', 1, 1)] }, { agentId: 'b', models: [m('anthropic', 'x', 1, 1)] }, { agentId: null, models: [m('anthropic', 'x', 1, 1)] }], { packs });
    const agents = buildAgents([f], []);
    const by = (k: string | null) => agents.find((x) => x.agentId === k)!;
    expect(by('a').regulations).toEqual(['naic']);
    expect(by('b').regulations).toEqual([]);
    // a and b are unrated, so both are gaps; the unnamed calls can't be rated and add no regulation.
    expect(riskStrip(agents, [f], NOW)).toMatchObject({ gaps: 2, regulations: 1 });
    expect(riskStrip([by('a')], [f], NOW)).toMatchObject({ gaps: 1, regulations: 1 });
    expect(riskStrip([by('b')], [f], NOW)).toMatchObject({ gaps: 1, regulations: 0, controlsOff: 0 });
  });

  it('shows at most 10 values in an opened column; the rest stay in an Other that points to the table', () => {
    const many = buildAgents([fleet('f', Array.from({ length: 30 }, (_, i) => ({ agentId: `a${i}`, models: [m('anthropic', `model-${i}`, 10 + i, 1)] })))], []);
    const col = buildMap(flowsOf(many, 'calls'), null, new Set(['model'])).nodes.filter((n) => n.col === 'model');
    expect(col).toHaveLength(10);
    const other = col.find((n) => n.key === OTHER)!;
    expect(other).toMatchObject({ label: 'Other 21', openable: false });
    for (const n of col) { expect(n.h).toBeGreaterThan(0); expect(n.labelY).toBeGreaterThanOrEqual(20); expect(n.labelY).toBeLessThanOrEqual(MAP_H - 20); }
  });
});


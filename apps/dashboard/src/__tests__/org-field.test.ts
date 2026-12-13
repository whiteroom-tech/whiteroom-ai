import { describe, expect, it } from 'vitest';
import {
  agentMatches, agentSearch, barPick, barsOf, buildAgents, groupKeyOf, samePick, NO_CALLS, NOT_TOLD, riskGroupOf, riskStrip, tableRows,
  type GroupBy, type OverviewAgent,
} from '@/lib/org-overview';
import { activityOf, BIG, CAP_PER_GROUP, fieldLayout, groupsOf, HEAD, tileSize } from '@/lib/org-field';
import type { OrgRegisterRow, SnapshotFleet, SnapshotModel } from '@/lib/org-snapshot';

const NOW = Date.parse('2026-12-12T12:30:00Z');
const m = (provider: string, model: string, calls: number, costMicros: number, maker = 'Anthropic'): SnapshotModel =>
  ({ provider, model, calls, costMicros, maker, servedFrom: 'x', servedTag: 'fleet_setting' });
const fleet = (fleetId: string, agents: Array<{ agentId: string | null; models: SnapshotModel[]; lastCallHour?: string | null }>): SnapshotFleet =>
  ({ fleetId, exists: true, truncated: false, controls: [], agentKey: 'off', packs: [], agents: agents.map((a) => ({ lastCallHour: '2026-12-12T09:00:00Z', ...a })) });
const reg = (fleetId: string, agentId: string, r: Partial<OrgRegisterRow> = {}): OrgRegisterRow =>
  ({ fleetId, agentId, status: 'in_use', riskRating: 'low', decisionRole: null, lastTestedOn: '2026-12-01', evidenceCount: 1, ...r });

const FLEETS = [
  fleet('f1', [
    { agentId: 'hi', models: [m('anthropic', 'sonnet', 30, 900)] },
    { agentId: 'unrated', models: [m('openai', 'gpt', 10, 100, 'OpenAI')] },
    { agentId: 'gappy', models: [m('bedrock', 'haiku', 5, 50), m('anthropic', 'sonnet', 1, 10)] },
    { agentId: null, models: [m('anthropic', 'haiku', 4, 40)] },
  ]),
  fleet('f2', [
    { agentId: 'ok', models: [m('azure-openai', 'deploy', 8, 80, 'OpenAI')] },
    { agentId: 'old', models: [m('anthropic', 'haiku', 2, 20)] },
    { agentId: 'idle', models: [], lastCallHour: null },
  ]),
];
const REGISTER = [
  reg('f1', 'hi', { riskRating: 'high' }),
  reg('f1', 'unrated', { riskRating: null }),
  reg('f1', 'gappy', { riskRating: 'medium', evidenceCount: 0 }),
  reg('f2', 'ok'),
  reg('f2', 'old', { status: 'retired', riskRating: 'high' }),
  reg('f2', 'idle'),
  reg('f2', 'register-only'),
];
const AGENTS = buildAgents(FLEETS, REGISTER);
const by = (name: string) => AGENTS.find((a) => a.name === name)!;
const GROUPINGS: GroupBy[] = ['fleet', 'runsOn', 'provider', 'risk'];

describe('groups', () => {
  it('puts each agent in exactly one group under every grouping (acceptance 1)', () => {
    for (const g of GROUPINGS) {
      const groups = groupsOf(AGENTS, g, NOW, ['f1', 'f2']);
      const keys = groups.flatMap((x) => x.agents.map((a) => a.key));
      expect(keys.sort()).toEqual(AGENTS.map((a) => a.key).sort());
      expect(groups.reduce((t, x) => t + x.costMicros, 0)).toBe(AGENTS.reduce((t, a) => t + a.costMicros, 0));
    }
  });

  it('keeps risk groups apart: Not rated is not also a gap; unnamed and retired are outside', () => {
    expect(riskGroupOf(by('hi'), NOW)).toBe('high');
    expect(riskGroupOf(by('unrated'), NOW)).toBe('unrated');
    expect(riskGroupOf(by('gappy'), NOW)).toBe('gap');
    expect(riskGroupOf(by('ok'), NOW)).toBe('ok');
    expect(riskGroupOf(by('Unnamed agent'), NOW)).toBe('out');
    expect(riskGroupOf(by('old'), NOW)).toBe('out');
    expect(groupsOf(AGENTS, 'risk', NOW).map((g) => g.key)).toEqual(['high', 'unrated', 'gap', 'ok', 'out']);
  });

  it('matches the risk strip: High risk is its high count; Not rated + gaps is its gap count here', () => {
    const strip = riskStrip(AGENTS, FLEETS, NOW);
    const count = (k: string) => AGENTS.filter((a) => riskGroupOf(a, NOW) === k).length;
    expect(count('high')).toBe(strip.high);
    // hi is high and fully on record, so it adds no gap.
    expect(count('unrated') + count('gap')).toBe(strip.gaps);
  });

  it('groups by main provider, with No calls last for register-only and idle agents', () => {
    const g = groupsOf(AGENTS, 'provider', NOW);
    expect(g.map((x) => x.key)).toEqual(['Anthropic', 'OpenAI', 'Azure OpenAI', 'AWS Bedrock', NO_CALLS]);
    expect(groupKeyOf(by('gappy'), 'provider', NOW)).toBe('AWS Bedrock');
    expect(g.at(-1)!.agents.map((a) => a.name).sort()).toEqual(['idle', 'register-only']);
  });

  it('keeps the org fleet order and puts Not told yet last', () => {
    expect(groupsOf(AGENTS, 'fleet', NOW, ['f2', 'f1']).map((g) => g.key)).toEqual(['f2', 'f1']);
    expect(groupsOf(AGENTS, 'runsOn', NOW).at(-1)!.key).toBe(NOT_TOLD);
  });

  it('orders squares by spend, then name', () => {
    const f1 = groupsOf(AGENTS, 'fleet', NOW, ['f1', 'f2'])[0];
    expect(f1.agents.map((a) => a.name)).toEqual(['hi', 'unrated', 'gappy', 'Unnamed agent']);
  });
});

describe('activityOf', () => {
  it('uses UTC hour buckets: this hour or the last, within a day, older, none', () => {
    expect(activityOf('2026-12-12T12:00:00Z', NOW)).toBe('now');
    expect(activityOf('2026-12-12T11:00:00Z', NOW)).toBe('now');
    expect(activityOf('2026-12-12T10:00:00Z', NOW)).toBe('today');
    expect(activityOf('2026-12-11T13:00:00Z', NOW)).toBe('today');
    expect(activityOf('2026-12-11T12:00:00Z', NOW)).toBe('older');
    expect(activityOf(null, NOW)).toBe('none');
    expect(activityOf('not a date', NOW)).toBe('none');
  });
});

describe('fieldLayout', () => {
  const many = (n: number, fleets = 6): OverviewAgent[] =>
    Array.from({ length: n }, (_, i) => ({ ...by('ok'), key: `k${i}`, name: `a${i}`, fleetId: `f${i % fleets}`, costMicros: n - i }));

  it('places every square once, inside the width, with no overlaps', () => {
    for (const width of [1200, 700, 360]) {
      const groups = groupsOf(many(67), 'fleet', NOW);
      const l = fieldLayout(groups, width);
      const tiles = l.groups.flatMap((g) => g.tiles);
      expect(tiles.length).toBe(67);
      for (const g of l.groups) expect(g.x + g.w).toBeLessThanOrEqual(Math.max(width, 150));
      const seen = new Set(tiles.map((t) => `${t.x},${t.y}`));
      expect(seen.size).toBe(67);
      for (const t of tiles) expect(t.x + l.tile).toBeLessThanOrEqual(Math.max(width, 150));
      // Blocks don't overlap: each group's squares sit below its own label.
      for (const g of l.groups) for (const t of g.tiles) expect(t.y).toBeGreaterThanOrEqual(g.y + HEAD);
    }
  });

  it('steps the square size down past 600 agents or on a phone, and caps groups past 1,500', () => {
    expect(tileSize(600)).toEqual({ tile: 30, gap: 8 });
    expect(tileSize(601).tile).toBe(18);
    expect(tileSize(10, 400).tile).toBe(18);
    expect(tileSize(10, 640).tile).toBe(18);
    const l = fieldLayout(groupsOf(many(2000, 4), 'fleet', NOW), 1200);
    expect(BIG).toBe(1500);
    for (const g of l.groups) {
      expect(g.tiles.length).toBe(CAP_PER_GROUP);
      expect(g.hidden).toBe(500 - CAP_PER_GROUP);
      expect(g.more).not.toBeNull();
    }
  });

  it('lays out 2,000 agents in 40 fleets: every square placed, none past the width', () => {
    const l = fieldLayout(groupsOf(many(2000, 40), 'fleet', NOW), 1200);
    expect(l.groups).toHaveLength(40);
    expect(l.groups.reduce((t, g) => t + g.tiles.length + g.hidden, 0)).toBe(2000);
    for (const g of l.groups) for (const t of g.tiles) expect(t.x + l.tile).toBeLessThanOrEqual(1200);
  });

  it('is empty with no agents', () => {
    expect(fieldLayout([], 900)).toMatchObject({ groups: [], height: 0 });
  });
});

describe('breakdown bars', () => {
  it('keeps a row for a fleet with no calls and one that could not answer', () => {
    const bars = barsOf(AGENTS, 'fleet', 'calls', ['f1', 'f2', 'f3', 'down'], new Set(['down']));
    expect(bars.map((b) => b.key)).toEqual(['f1', 'f2', 'f3', 'down']);
    expect(bars.find((b) => b.key === 'f3')!.v).toBe(0);
    expect(bars.at(-1)!.down).toBe(true);
  });

  it('counts agents with no calls as No calls when sized by Agents, and leaves them out otherwise', () => {
    const agents = barsOf(AGENTS, 'provider', 'agents');
    expect(agents.find((b) => b.key === NO_CALLS)!.agents).toBe(2);
    expect(agents.reduce((t, b) => t + b.v, 0)).toBeCloseTo(AGENTS.length);
    expect(barsOf(AGENTS, 'provider', 'spend').some((b) => b.key === NO_CALLS)).toBe(false);
  });

  it('marks inferred platforms', () => {
    const p = barsOf(AGENTS, 'platform', 'agents');
    expect(p.find((b) => b.inferred > 0)).toBeTruthy();
  });

  it('picks what the table then lists, for every kind of bar', () => {
    for (const k of ['fleet', 'runsOn', 'platform', 'provider', 'model'] as const) {
      for (const b of barsOf(AGENTS, k, 'agents', ['f1', 'f2'])) {
        const pick = barPick(k, b.key);
        const rows = tableRows(AGENTS, pick, 'all', '', 'name', 1, NOW);
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.length).toBeGreaterThanOrEqual(b.agents);
      }
    }
    expect(barPick('model', NO_CALLS)).toEqual({ col: 'group', by: 'provider', key: NO_CALLS });
  });
});

describe('picks and search', () => {
  it('a group pick lists exactly the group in the table', () => {
    for (const g of GROUPINGS) for (const grp of groupsOf(AGENTS, g, NOW)) {
      const pick = { col: 'group' as const, by: g, key: grp.key };
      expect(tableRows(AGENTS, pick, 'all', '', 'name', 1, NOW).map((a) => a.key).sort()).toEqual(grp.agents.map((a) => a.key).sort());
    }
  });

  it('compares picks, group picks by grouping too', () => {
    expect(samePick({ col: 'fleet', key: 'f1' }, { col: 'fleet', key: 'f1' })).toBe(true);
    expect(samePick({ col: 'group', by: 'risk', key: 'high' }, { col: 'group', by: 'provider', key: 'high' })).toBe(false);
    expect(samePick(null, { col: 'fleet', key: 'f1' })).toBe(false);
  });

  it('the High risk quick filter leaves retired agents out, as the field does', () => {
    expect(tableRows(AGENTS, null, 'high', '', 'name', 1, NOW).map((a) => a.name)).toEqual(['hi']);
  });

  it('a fleet pick matches its fleet', () => {
    expect(AGENTS.filter((a) => agentMatches(a, { col: 'fleet', key: 'f2' })).map((a) => a.fleetId)).toEqual(['f2', 'f2', 'f2', 'f2']);
  });

  it('one search for the field and the table (acceptance 16)', () => {
    for (const q of ['sonnet', 'f2', 'azure', 'AWS', 'nothing-like-this', '']) {
      expect(tableRows(AGENTS, null, 'all', q, 'name', 1, NOW).map((a) => a.key).sort()).toEqual(AGENTS.filter((a) => agentSearch(a, q)).map((a) => a.key).sort());
    }
  });
});

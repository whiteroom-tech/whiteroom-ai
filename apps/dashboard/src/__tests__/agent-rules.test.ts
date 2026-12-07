// Compliance checks › the rules for each agent's work (spec
// compliance-per-agent-regulations §4.2, §6): the agent types read from
// pack_status, the area → type lookup, the short line and the review's words,
// and the store's areas read. Every source, type and area mapping here is
// made up: the repo is public, and the real ones are tested in the engine.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readAgentTypes, readPackStatus } from '@/lib/whiteroom/client';
import { agentRulesLine, areaNoRules, noAreaNote, recommendedFor, typeForArea, typeIntro, typeRulesShort, typeRuleText } from '@/lib/packs';
import { fleetAreas } from '@/lib/agent-register-store';
import { SAMPLE_AGENT_TYPES, SAMPLE_TYPE_SOURCES, sampleStatus } from '@/app/dev/industry/sample';

const [intake, pricing] = SAMPLE_AGENT_TYPES;
/** The reply as the engine sends it: without the fields readPackStatus adds. */
const wire = (agentTypes?: unknown) => {
  const { flags: _f, signoffAsOf: _s, signoffComplete: _c, ...st } = sampleStatus();
  const pack = { ...st.pack, sources: { ...st.pack.sources, ...SAMPLE_TYPE_SOURCES }, ...(agentTypes !== undefined && { agentTypes }) };
  return JSON.parse(JSON.stringify({ ...st, pack }));
};

describe('readPackStatus › pack.examExport', () => {
  const withExport = (v: unknown) => { const w = wire(); w.pack.examExport = v; return w; };
  it('false hides the export; true, missing or any other type (an older engine) shows it', () => {
    expect(readPackStatus(withExport(false))!.pack.examExport).toBe(false);
    expect(readPackStatus(withExport(true))!.pack.examExport).toBe(true);
    expect(readPackStatus(wire())!.pack.examExport).toBe(true);
    for (const v of ['false', 0, null, {}]) expect(readPackStatus(withExport(v))!.pack.examExport, JSON.stringify(v)).toBe(true);
  });
});

describe('readPackStatus › pack.agentTypes', () => {
  it('a good list is read as it came, and pack is rebuilt (a new object)', () => {
    const raw = wire(SAMPLE_AGENT_TYPES);
    const got = readPackStatus(raw)!;
    expect(got.pack.agentTypes).toEqual(SAMPLE_AGENT_TYPES);
    expect(got.pack).not.toBe(raw.pack);
    expect(got.pack.agentTypes).not.toBe(raw.pack.agentTypes);
    expect(got.pack.name).toBe('Insurance');
  });

  it('missing (an older engine) reads as [], and the reply still loads', () => {
    const got = readPackStatus(wire())!;
    expect(got).not.toBeNull();
    expect(got.pack.agentTypes).toEqual([]);
  });

  it('anything malformed reads as [], and the reply still loads', () => {
    const bad: unknown[] = [
      'intake', null, {}, [null],
      [{ ...intake, id: 7 }], [{ ...intake, label: null }], [{ ...intake, decision: undefined }],
      [{ ...intake, areas: 'catastrophe' }], [{ ...intake, areas: [1] }], [{ ...intake, recommendedChecks: [null] }],
      [{ ...intake, refs: [{ source: 'sample_act_101' }] }], [{ ...intake, refs: [{ source: 'sample_act_101', cite: 'x', note: 3 }] }], [{ ...intake, refs: null }],
      [intake, { ...pricing, areas: undefined }],
    ];
    for (const b of bad) {
      const got = readPackStatus(wire(b));
      expect(got, JSON.stringify(b)).not.toBeNull();
      expect(got!.pack.agentTypes).toEqual([]);
    }
  });

  it('drops fields it doesn’t read', () => {
    expect(readAgentTypes([{ ...intake, toolHints: ['x'], refs: [{ source: 's', cite: 'c', extra: 1 }] }])).toEqual([{ ...intake, refs: [{ source: 's', cite: 'c' }] }]);
  });
});

describe('typeForArea', () => {
  it('a mapped area gives its type; an unmapped area, null or undefined gives none', () => {
    expect(typeForArea(SAMPLE_AGENT_TYPES, 'catastrophe')).toBe(intake);
    expect(typeForArea(SAMPLE_AGENT_TYPES, 'investment')).toBe(pricing);
    expect(typeForArea(SAMPLE_AGENT_TYPES, 'fraud')).toBeNull();
    expect(typeForArea(SAMPLE_AGENT_TYPES, null)).toBeNull();
    expect(typeForArea(SAMPLE_AGENT_TYPES, undefined)).toBeNull();
    expect(typeForArea(undefined, 'catastrophe')).toBeNull();
  });
});

describe('the words', () => {
  it('the short line keeps the (#…) in the source’s name, and each note', () => {
    expect(typeRulesShort(SAMPLE_TYPE_SOURCES, intake)).toBe('Intake desk · Sample Fair Handling Act (#S101)');
    expect(typeRulesShort(SAMPLE_TYPE_SOURCES, pricing)).toBe('Pricing desk · Sample Trade Practices Act (#S202) · Sample Rate Law (#S303), Sample lines only');
    // A source the reply doesn't name reads as its key; the same source twice is said once.
    expect(typeRulesShort({}, { ...intake, refs: [intake.refs[0], intake.refs[0]] })).toBe('Intake desk · sample_act_101');
  });

  it('the table line: a type, an area with no type, or no line', () => {
    expect(agentRulesLine(SAMPLE_TYPE_SOURCES, SAMPLE_AGENT_TYPES, 'reserves')).toBe(typeRulesShort(SAMPLE_TYPE_SOURCES, pricing));
    expect(agentRulesLine(SAMPLE_TYPE_SOURCES, SAMPLE_AGENT_TYPES, 'fraud')).toBe('Fraud, waste and abuse · No rules for this area in this pack yet');
    expect(agentRulesLine(SAMPLE_TYPE_SOURCES, SAMPLE_AGENT_TYPES, null)).toBeNull();
    expect(agentRulesLine(SAMPLE_TYPE_SOURCES, [], 'fraud')).toBeNull();
    expect(agentRulesLine(SAMPLE_TYPE_SOURCES, undefined, 'catastrophe')).toBeNull();
  });

  it('the review’s lines: source, cite, note and where; the intro; no rules for the area', () => {
    expect(typeRuleText(SAMPLE_TYPE_SOURCES, intake.refs[0])).toBe('Sample Fair Handling Act (#S101): Sample handling practices. Where a sample state has adopted it.');
    expect(typeRuleText(SAMPLE_TYPE_SOURCES, pricing.refs[1])).toBe('Sample Rate Law (#S303): Sample rate standards. Sample lines only. Sample states only.');
    expect(typeIntro('catastrophe', intake)).toBe('From its area in the register: Catastrophe triage. Decisions to watch: a sample hold on a file.');
    expect(areaNoRules('fraud')).toBe('Its area (Fraud, waste and abuse) has no rules in this pack yet.');
    expect(noAreaNote(1)).toBe('1 agent has no area. Set it in each agent’s register to see which rules relate to its work.');
    expect(noAreaNote(3)).toMatch(/^3 agents have no area\./);
    expect(recommendedFor(intake)).toBe('Recommended for Intake desk');
  });

  it('never says a rule applies or is met', () => {
    const all = [typeRulesShort(SAMPLE_TYPE_SOURCES, pricing), typeIntro('reserves', pricing), areaNoRules('fraud'), noAreaNote(2), ...pricing.refs.map((r) => typeRuleText(SAMPLE_TYPE_SOURCES, r))].join(' ');
    expect(all).not.toMatch(/\b(applies|compliant|complies|meets)\b/i);
  });
});

describe('fleetAreas', () => {
  it('one query, this fleet and the ids asked; values not in AREAS read as no area', async () => {
    const query = vi.fn(async () => ({ rows: [{ agentId: 'a1', area: 'catastrophe' }, { agentId: 'a2', area: 'not_an_area' }, { agentId: 'a3', area: null }] }));
    expect(await fleetAreas('f1', ['a1', 'a2', 'a3'], { query } as never)).toEqual({ a1: 'catastrophe' });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/WHERE fleet_id = \$1 AND agent_id = ANY\(\$2::text\[\]\)/);
    expect(sql).toMatch(/entry->>'area'/);
    expect(params).toEqual(['f1', ['a1', 'a2', 'a3']]);
  });

  it('no ids: no query', async () => {
    const query = vi.fn();
    expect(await fleetAreas('f1', [], { query } as never)).toEqual({});
    expect(query).not.toHaveBeenCalled();
  });
});

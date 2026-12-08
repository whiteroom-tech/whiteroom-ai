import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AREA_LABEL, AREAS, BASE_AREAS, checkEntry, offeredAreas, DATA_TYPE_LABELS, DATA_TYPES, dataTypeLabel, emptyEntry, LIMITS, ratingOf, riskInputsOf, SENSITIVE_DATA_TYPES, toolLabelsOf, type RegisterEntry } from '@/lib/agent-register';
import { canonical, registerHash } from '@/lib/agent-register-store';

// The agent register (industry checks Phase 4, specs/industry-phase4-contract.md):
// the strict check every save goes through, and the hash both sides compute.

const TODAY = '2026-12-05';
const check = (e: unknown, agentId = 'claims-intake') => checkEntry(e, agentId, TODAY);
const base = (): RegisterEntry => emptyEntry('claims-intake');
const err = (patch: Record<string, unknown>) => { const r = check({ ...base(), ...patch }); return r.ok ? null : r.error; };

/** The contract's vector A: the minimal entry. */
const VECTOR_A: RegisterEntry = {
  v: 1, agentId: 'claims-intake', status: 'in_use', useCase: '', area: null, consumerImpact: null, financialImpact: null,
  decisionRole: null, riskRating: null, lastTested: null, evidence: [], tools: [],
};
/** The contract's vector B: every field used, with one non-ASCII character in useCase. */
const VECTOR_B: RegisterEntry = {
  v: 1, agentId: 'claims-intake', status: 'in_development',
  useCase: 'Triages new claims before a person reviews them (café test).',
  area: 'claims', consumerImpact: true, financialImpact: false, decisionRole: 'supports', riskRating: 'high',
  lastTested: { on: '2026-11-30', what: 'Triage accuracy on 50 sample claims' },
  evidence: [{ name: 'Model risk policy', where: 'Section 4.2' }, { name: 'Test report', where: 'https://docs.example.com/report' }],
  tools: [
    { tool: 'read_claim', system: 'Claims system', dataTypes: ['d15', 'd19'] },
    { tool: 'send_email', system: 'Email gateway', dataTypes: ['d19'] },
  ],
};

describe('the register’s fixed lists', () => {
  it('has Exhibit A’s 13 areas (then the 5 other packs add) and Exhibit D’s 25 data types, in order', () => {
    expect(BASE_AREAS).toHaveLength(13);
    expect(AREAS).toHaveLength(18);
    expect(AREAS.slice(0, 13)).toEqual([...BASE_AREAS]);
    for (const a of AREAS) expect(AREA_LABEL[a], a).toBeTruthy();
    expect(AREA_LABEL.marketing).toBe('Marketing');
    expect(AREA_LABEL.other).toBe('Other');
    expect(DATA_TYPES).toHaveLength(25);
    expect(DATA_TYPES[0]).toBe('d01');
    expect(DATA_TYPES[24]).toBe('d25');
    expect(DATA_TYPE_LABELS[0]).toBe('Aerial imagery');
    expect(DATA_TYPE_LABELS[15]).toBe('Medical, including biometrics and genetic information');
    expect(DATA_TYPE_LABELS[24]).toBe('Other');
  });
});

describe('checkEntry', () => {
  it('takes both vectors as they are', () => {
    expect(check(VECTOR_A)).toEqual({ ok: true, entry: VECTOR_A });
    expect(check(VECTOR_B)).toEqual({ ok: true, entry: VECTOR_B });
  });

  it('refuses anything not shaped like an entry: extra or missing keys, another version, another agent', () => {
    expect(check(null).ok).toBe(false);
    expect(check([]).ok).toBe(false);
    expect(check({ ...base(), extra: 1 }).ok).toBe(false);
    const { tools: _t, ...missing } = base();
    void _t;
    expect(check(missing).ok).toBe(false);
    expect(err({ v: 2 })).toBeTruthy();
    expect(err({ agentId: 'other-agent' })).toBe('That register entry is for another agent.');
  });

  it('status, area, role and risk come only from their lists; impacts are true, false or null', () => {
    expect(err({ status: 'live' })).toBe('Pick a status.');
    expect(err({ status: null })).toBe('Pick a status.');
    expect(err({ area: 'claim' })).toBeTruthy();
    expect(err({ area: 'reinsurance' })).toBeNull();
    expect(err({ decisionRole: 'decides' })).toBeTruthy();
    expect(err({ riskRating: 'critical' })).toBeTruthy();
    expect(err({ consumerImpact: 'yes' })).toBeTruthy();
    expect(err({ financialImpact: 0 })).toBeTruthy();
    expect(err({ consumerImpact: false, financialImpact: true })).toBeNull();
  });

  it('bounds the use case at 500 after trimming, and keeps lines but no other control characters', () => {
    expect(err({ useCase: 'x'.repeat(LIMITS.useCase) })).toBeNull();
    expect(err({ useCase: `  ${'x'.repeat(LIMITS.useCase)}  ` })).toBeNull();
    expect(err({ useCase: 'x'.repeat(LIMITS.useCase + 1) })).toMatch(/at most 500/);
    expect(err({ useCase: 'one\ntwo' })).toBeNull();
    expect(err({ useCase: 'bell\u0007' })).toBeTruthy();
    expect(err({ useCase: 5 })).toBeTruthy();
    const r = check({ ...base(), useCase: '  padded  ' });
    expect(r.ok && r.entry.useCase).toBe('padded');
  });

  it('last tested: a real date not in the future, and what was tested up to 200', () => {
    expect(err({ lastTested: { on: '2026-12-05', what: 'x'.repeat(LIMITS.testedWhat) } })).toBeNull();
    expect(err({ lastTested: { on: '2026-12-05', what: '' } })).toBeNull();
    expect(err({ lastTested: { on: '2026-12-05', what: 'x'.repeat(LIMITS.testedWhat + 1) } })).toMatch(/at most 200/);
    expect(err({ lastTested: { on: '2026-12-06', what: 'x' } })).toMatch(/not in the future/);
    expect(err({ lastTested: { on: '2026-02-30', what: 'x' } })).toBeTruthy();
    expect(err({ lastTested: { on: '12/05/2026', what: 'x' } })).toBeTruthy();
    expect(err({ lastTested: { on: '', what: 'x' } })).toBeTruthy();
    expect(err({ lastTested: { on: '2026-12-01' } })).toBeTruthy();
    expect(err({ lastTested: { on: '2026-12-01', what: 'x', by: 'y' } })).toBeTruthy();
  });

  it('evidence: up to 10, each with a name (120) and a page or https link (300)', () => {
    const one = { name: 'Policy', where: 'p. 4' };
    expect(err({ evidence: Array(LIMITS.evidence).fill(one) })).toBeNull();
    expect(err({ evidence: Array(LIMITS.evidence + 1).fill(one) })).toMatch(/Up to 10/);
    expect(err({ evidence: [{ name: '', where: 'p. 4' }] })).toBeTruthy();
    expect(err({ evidence: [{ name: 'Policy', where: '  ' }] })).toBeTruthy();
    // A row left blank is dropped, not refused, so it doesn't block the save.
    const blank = check({ ...base(), evidence: [{ name: 'Policy', where: 'p. 4' }, { name: ' ', where: '' }] });
    expect(blank.ok && blank.entry.evidence).toEqual([{ name: 'Policy', where: 'p. 4' }]);
    expect(err({ evidence: [{ name: 'x'.repeat(LIMITS.evidenceName + 1), where: 'p. 4' }] })).toMatch(/at most 120/);
    expect(err({ evidence: [{ name: 'Policy', where: 'x'.repeat(LIMITS.evidenceWhere + 1) }] })).toMatch(/at most 300/);
    expect(err({ evidence: [{ name: 'Policy', where: 'https://docs.example.com/a' }] })).toBeNull();
    expect(err({ evidence: [{ name: 'Policy', where: 'http://docs.example.com/a' }] })).toMatch(/https/);
    expect(err({ evidence: [{ name: 'Policy', where: 'javascript:alert(1)' }] })).toMatch(/https/);
    expect(err({ evidence: [{ name: 'Policy', where: 'data:text/html,x' }] })).toMatch(/https/);
    expect(err({ evidence: [{ name: 'Policy', where: 'Page 4: section 2' }] })).toBeNull();
    expect(err({ evidence: [{ name: 'Policy', where: 'https://docs.example.com/a b' }] })).toMatch(/no spaces/);
    expect(err({ evidence: [{ name: 'Policy', where: 'https://docs.example.com x' }] })).toMatch(/no spaces/);
    expect(err({ evidence: [{ name: 'Policy', where: 'https://' }] })).toMatch(/https/);
    expect(err({ evidence: [{ name: 'Policy', where: 'https://docs.example.com?p=4#s2' }] })).toBeNull();
    expect(err({ evidence: [{ name: 'Policy', where: 'p. 4', page: 4 }] })).toBeTruthy();
    expect(err({ evidence: 'Policy' })).toBeTruthy();
  });

  it('tools: up to 500, a unique name (200), a system (80) and data types from the list, sorted', () => {
    const tool = (i: number) => ({ tool: `tool_${String(i).padStart(3, '0')}`, system: 'S', dataTypes: [] });
    expect(err({ tools: Array.from({ length: LIMITS.tools }, (_, i) => tool(i)) })).toBeNull();
    expect(err({ tools: Array.from({ length: LIMITS.tools + 1 }, (_, i) => tool(i)) })).toMatch(/Up to 500/);
    expect(err({ tools: [{ tool: 'x'.repeat(LIMITS.tool + 1), system: 'S', dataTypes: [] }] })).toMatch(/at most 200/);
    expect(err({ tools: [{ tool: 'a', system: 'x'.repeat(LIMITS.system + 1), dataTypes: [] }] })).toMatch(/at most 80/);
    expect(err({ tools: [{ tool: '', system: 'S', dataTypes: [] }] })).toBeTruthy();
    expect(err({ tools: [{ tool: 'a', system: 'S', dataTypes: ['d26'] }] })).toMatch(/from the list/);
    expect(err({ tools: [{ tool: 'a', system: 'S', dataTypes: ['d1'] }] })).toMatch(/from the list/);
    expect(err({ tools: [{ tool: 'a', system: 'S', dataTypes: ['d01', 'd01'] }] })).toMatch(/twice/);
    expect(err({ tools: [{ tool: 'a', system: 'S', dataTypes: [] }, { tool: ' a ', system: 'T', dataTypes: [] }] })).toMatch(/labeled twice/);
    expect(err({ tools: [{ tool: 'a', system: 'S' }] })).toBeTruthy();
    expect(err({ tools: [{ tool: 'a\u0000', system: 'S', dataTypes: [] }] })).toBeTruthy();
  });

  it('normalizes so the same answers give the same entry: tools sorted, data types sorted, empty rows dropped', () => {
    const r = check({
      ...base(),
      tools: [
        { tool: 'zeta', system: ' Z ', dataTypes: ['d19', 'd02'] },
        { tool: 'alpha', system: '', dataTypes: ['d05'] },
        { tool: 'unlabeled', system: '  ', dataTypes: [] },
      ],
    });
    expect(r.ok && r.entry.tools).toEqual([
      { tool: 'alpha', system: '', dataTypes: ['d05'] },
      { tool: 'zeta', system: 'Z', dataTypes: ['d02', 'd19'] },
    ]);
  });

  it('gives the footprint each tool’s labels by name', () => {
    const labels = toolLabelsOf(VECTOR_B);
    expect(labels.read_claim).toEqual({ system: 'Claims system', dataTypes: ['d15', 'd19'] });
    expect(Object.hasOwn(labels, 'constructor')).toBe(false);
    expect(toolLabelsOf(null)).toEqual({});
  });
});

describe('registerHash', () => {
  it('is sha256 of the canonical form: keys sorted at every level, arrays in order, no whitespace', () => {
    expect(canonical(VECTOR_A)).toBe('{"agentId":"claims-intake","area":null,"consumerImpact":null,"decisionRole":null,"evidence":[],"financialImpact":null,"lastTested":null,"riskRating":null,"status":"in_use","tools":[],"useCase":"","v":1}');
    expect(registerHash(VECTOR_A)).toBe(createHash('sha256').update(canonical(VECTOR_A), 'utf8').digest('hex'));
    expect(registerHash(VECTOR_A)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('matches the engine on both shared vectors (computed with its stableStringify)', () => {
    expect(registerHash(VECTOR_A)).toBe('0449ec562ff6e9bd53aae1197202aec34a4238bbe1fd4192a97ea917c326dbb5');
    expect(registerHash(VECTOR_B)).toBe('8684ef323e885ee78865ec3bd54bc9754cd2dccdd65a212f1219a6984126225c');
    expect(canonical({ b: [{ z: 1, a: 2 }], a: undefined, c: 'é' })).toBe('{"b":[{"a":2,"z":1}],"c":"é"}');
  });

  it('is the same whatever order the keys come in, and changes with any answer or array order', () => {
    const shuffled = Object.fromEntries(Object.entries(VECTOR_B).reverse()) as unknown as RegisterEntry;
    const deep = { ...shuffled, lastTested: { what: VECTOR_B.lastTested!.what, on: VECTOR_B.lastTested!.on }, tools: VECTOR_B.tools.map((t) => ({ dataTypes: t.dataTypes, system: t.system, tool: t.tool })) };
    expect(registerHash(shuffled)).toBe(registerHash(VECTOR_B));
    expect(registerHash(deep)).toBe(registerHash(VECTOR_B));
    expect(registerHash({ ...VECTOR_B, useCase: VECTOR_B.useCase.replace('é', 'e') })).not.toBe(registerHash(VECTOR_B));
    expect(registerHash({ ...VECTOR_B, evidence: [...VECTOR_B.evidence].reverse() })).not.toBe(registerHash(VECTOR_B));
    // Stable across calls and a JSON round trip (the database's jsonb keeps no key order).
    expect(registerHash(JSON.parse(JSON.stringify(VECTOR_B)))).toBe(registerHash(VECTOR_B));
    expect(registerHash(VECTOR_A)).not.toBe(registerHash(VECTOR_B));
  });

  it('writes the non-ASCII character as JSON.stringify does (UTF-8 bytes, not an escape)', () => {
    expect(canonical(VECTOR_B)).toContain('(café test)');
    expect(canonical(VECTOR_B)).not.toContain('\\u00e9');
  });
});

// What the suggested risk reads from an entry (sidebar and Readiness spec Rev 8, section 8.5).
describe('riskInputsOf', () => {
  it('reads role in decisions, both impact answers and the tools labelled medical or personal financial, by id', () => {
    expect(SENSITIVE_DATA_TYPES.map(dataTypeLabel)).toEqual(['Medical, including biometrics and genetic information', 'Personal financial information']);
    const entry: RegisterEntry = {
      ...base(), decisionRole: 'automates', consumerImpact: true, financialImpact: false, riskRating: 'low', useCase: 'Not read.',
      tools: [
        { tool: 'send_email', system: 'Email', dataTypes: ['d19'] }, { tool: 'read_claim', system: 'Claims', dataTypes: ['d15', 'd16'] },
        { tool: 'weather', system: 'Weather', dataTypes: ['d24'] }, { tool: 'unlabelled', system: 'Other', dataTypes: [] },
      ],
    };
    expect(riskInputsOf(entry)).toEqual({ decisionRole: 'automates', consumerImpact: true, financialImpact: false, sensitiveTools: ['read_claim', 'send_email'] });
    // Nothing else from the entry comes through.
    expect(Object.keys(riskInputsOf(entry)).sort()).toEqual(['consumerImpact', 'decisionRole', 'financialImpact', 'sensitiveTools']);
    expect(riskInputsOf(base())).toEqual({ decisionRole: null, consumerImpact: null, financialImpact: null, sensitiveTools: [] });
  });

  it('reads an odd stored value as not answered, and leaves out a tool row it can’t read', () => {
    for (const odd of [null, undefined, 'x', [], 7]) expect(riskInputsOf(odd)).toEqual({ decisionRole: null, consumerImpact: null, financialImpact: null, sensitiveTools: [] });
    expect(riskInputsOf({
      decisionRole: 'decides', consumerImpact: 'yes', financialImpact: 1,
      tools: [null, 'send_email', { tool: 7, dataTypes: ['d16'] }, { tool: '', dataTypes: ['d16'] }, { tool: 'no_types' }, { tool: 'by_words', dataTypes: ['Medical'] }, { tool: 'ok', dataTypes: ['d16', 'd16'] }],
    })).toEqual({ decisionRole: null, consumerImpact: null, financialImpact: null, sensitiveTools: ['ok'] });
    expect(riskInputsOf({ tools: 'send_email' }).sensitiveTools).toEqual([]);
  });

  it('reads a stored rating only when it is one of the three', () => {
    expect(['low', 'medium', 'high', 'High', 'extreme', '', null, undefined, 3].map(ratingOf)).toEqual(['low', 'medium', 'high', null, null, null, null, null, null]);
  });
});

describe('the areas the register offers (investment firms pack spec §6.2)', () => {
  const ins = { id: 'sample_a', registerAreas: null };
  const inv = { id: 'sample_b', registerAreas: ['customer_service', 'advice', 'trading', 'other'] };
  const on = (...ids: string[]) => ids.map((packId) => ({ packId }));
  it('no packs read, or none on: Exhibit A’s 13', () => {
    expect(offeredAreas(null)).toEqual(BASE_AREAS);
    expect(offeredAreas({ available: [ins, inv], on: [] })).toEqual(BASE_AREAS);
  });
  it('one pack sending no list (insurance, or an older engine): the 13', () => {
    expect(offeredAreas({ available: [ins], on: on('sample_a') })).toEqual(BASE_AREAS);
    expect(offeredAreas({ available: [{ id: 'sample_a' }], on: on('sample_a') })).toEqual(BASE_AREAS);
  });
  it('one pack with its own list: only its areas, in the register’s order', () => {
    expect(offeredAreas({ available: [ins, inv], on: on('sample_b') })).toEqual(['customer_service', 'other', 'advice', 'trading']);
  });
  it('both on: the union, each once (all 13 and the new ones it lists)', () => {
    const both = offeredAreas({ available: [ins, inv], on: on('sample_a', 'sample_b') });
    expect(both).toEqual([...BASE_AREAS, 'advice', 'trading']);
    expect(new Set(both).size).toBe(both.length);
  });
  it('an id this build doesn’t know, or a pack on that isn’t offered, adds nothing', () => {
    expect(offeredAreas({ available: [{ id: 'x', registerAreas: ['made_up', 'advice'] }], on: on('x', 'gone') })).toEqual(['advice']);
  });
});

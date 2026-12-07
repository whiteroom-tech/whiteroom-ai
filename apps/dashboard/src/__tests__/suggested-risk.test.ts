import { describe, expect, it } from 'vitest';

// Suggested risk, the Gap and bounded footprint loading (sidebar and
// Readiness spec Rev 8, sections 8.2, 8.3, 8.5 and the "Suggested risk" list
// in section 11). The footprint here is the engine's reply as the dashboard
// reads it: the engine's own tests cover how it fills `guards` and
// `destinationsElsewhere`; these cover what the dashboard makes of them.
import {
  elsewhereLine, FOOTPRINTS_AT_ONCE, footprintLoadPlan, gapOf, gapText, hasGap, keepsFootprintReply, NEEDS_NEWER_SERVER, nextFootprintCalls, nextFootprintLoads,
  ratingIsLower, SUGGESTED_LABEL, suggestedRisk, unguardedTools, type RegisterRead, type SuggestedLevel,
} from '@/lib/suggested-risk';
import { RISK_INPUTS_MAX, type RiskInputs, type RiskRating } from '@/lib/agent-register';
import type { FootprintLoad } from '@/lib/footprint';
import type { AgentFootprint } from '@/lib/whiteroom/types';

type Tool = AgentFootprint['tools'][number];
const SEEN = { firstSeen: '2026-11-06T09:00:00.000Z', lastSeen: '2026-12-05T11:40:00.000Z' };
const tool = (name: string, t: Partial<Tool> = {}): Tool => ({ name, offered: 100, requested: 10, providerRun: false, guards: ['blocked'], tags: [], ...SEEN, ...t });

/** A clean footprint: calls in the window, nothing cut, recording and rules on, one blocked tool, no places, none elsewhere. */
const CLEAN: AgentFootprint = {
  fleetId: 'f1', agentId: 'agent-b', asOf: '2026-12-05T12:00:00.000Z',
  window: { days: 30, calls: 2000, toolsPerCall: 128 },
  calls: { read: 120, limitHit: false, first: SEEN.firstSeen, last: SEEN.lastSeen },
  incomplete: { unknownToolCalls: 0, recordingOff: false }, mayBeIncomplete: false, rulesOn: true,
  models: [{ provider: 'anthropic', requested: 'model-a', answered: 'model-a', calls: 120, ...SEEN }], modelsCut: false,
  tools: [tool('read_claim')], toolsCut: false,
  destinations: [], destinationsCut: false, destinationsElsewhere: 0,
};
const fp = (f: Partial<AgentFootprint> = {}): FootprintLoad => ({ kind: 'ok', footprint: { ...CLEAN, ...f } });
const withoutElsewhere = (): FootprintLoad => {
  const f = { ...CLEAN };
  delete f.destinationsElsewhere;
  return { kind: 'ok', footprint: f };
};

/** A full register entry's answers with nothing that is a sign. */
const ANSWERED: RiskInputs = { decisionRole: 'supports', consumerImpact: false, financialImpact: false, sensitiveTools: [] };
const reg = (r: Partial<RiskInputs> = {}): RegisterRead => ({ kind: 'ok', inputs: { ...ANSWERED, ...r } });
const NO_ENTRY: RegisterRead = { kind: 'ok', inputs: null };
const NO_FOOTPRINTS: FootprintLoad[] = [{ kind: 'error' }, { kind: 'hidden' }];
const NO_CALLS = fp({ calls: { read: 0, limitHit: false, first: null, last: null }, models: [], tools: [] });

describe('suggested risk: warning signs', () => {
  it('is High from the register alone, with no calls and with no footprint', () => {
    const automates = reg({ decisionRole: 'automates', consumerImpact: true });
    for (const footprint of [NO_CALLS, ...NO_FOOTPRINTS]) {
      expect(suggestedRisk(footprint, automates)).toMatchObject({ level: 'high', reason: 'You told us it automates decisions that affect customers or money.' });
    }
    expect(suggestedRisk(NO_CALLS, reg({ decisionRole: 'automates', financialImpact: true })).level).toBe('high');
    // Automating with no impact on customers or money is not this sign; impact without automating is Medium.
    expect(suggestedRisk(fp(), reg({ decisionRole: 'automates' })).level).toBe('no_signs');
    expect(suggestedRisk({ kind: 'error' }, reg({ decisionRole: 'augments', consumerImpact: true }))).toMatchObject({ level: 'medium', reason: 'You told us it affects customers or money.' });
  });

  it('counts a tool as unguarded when its only Block tools rule is in Watch mode (the engine sends no guard for it)', () => {
    // The engine leaves Watch-mode rules out of `guards`; the dashboard doesn't recount rules.
    const r = suggestedRisk(fp({ tools: [tool('read_claim', { guards: [] })] }), reg());
    expect(r).toMatchObject({ level: 'medium', reason: 'read_claim has no rule guarding it.', unguarded: 1 });
    expect(suggestedRisk(fp({ tools: [tool('deny_claim', { guards: [], tags: ['needs_person'], requested: 14 })] }), reg()))
      .toMatchObject({ level: 'high', reason: 'deny_claim needs a person, was asked for 14 times, and no rule blocks it.' });
  });

  it('counts a provider-run tool a Block tools rule can’t stop as unguarded', () => {
    const r = suggestedRisk(fp({ tools: [tool('web_search', { providerRun: true, guards: [] })] }), reg());
    expect(r).toMatchObject({ level: 'medium', reason: 'web_search has no rule guarding it.', unguarded: 1 });
  });

  it('is still High for a "needs a person" tool that is only send-limited: send_limited is not blocked, and a tag is not a guard', () => {
    const r = suggestedRisk(fp({ tools: [tool('deny_claim', { guards: ['send_limited'], tags: ['needs_person'], requested: 1 })] }), reg());
    expect(r).toMatchObject({ level: 'high', reason: 'deny_claim needs a person, was asked for 1 time, and no rule blocks it.' });
    expect(r.signs[0]).toMatchObject({ id: 'needs_person_not_blocked', tool: 'deny_claim' });
    // It has a guard, so it isn't "unguarded".
    expect(r.unguarded).toBe(0);
    // Blocked, or offered but never asked for: no sign.
    expect(suggestedRisk(fp({ tools: [tool('deny_claim', { guards: ['blocked', 'send_limited'], tags: ['needs_person'] })] }), reg()).level).toBe('no_signs');
    expect(suggestedRisk(fp({ tools: [tool('deny_claim', { guards: [], tags: ['needs_person'], requested: 0 })] }), reg()).level).toBe('no_signs');
  });

  it('is Medium for any send to a place off the list, and High when the register labels that tool medical or personal financial', () => {
    const sent = { tools: [tool('send_email', { guards: ['send_limited'] })], destinations: [{ domain: 'partner.example', tool: 'send_email', ...SEEN }] };
    expect(suggestedRisk(fp(sent), reg())).toMatchObject({ level: 'medium', reason: 'A tool was seen asking to send to a place not on the list.' });
    expect(suggestedRisk(fp(sent), NO_ENTRY).level).toBe('medium');
    expect(suggestedRisk(fp(sent), { kind: 'failed' }).level).toBe('medium');
    expect(suggestedRisk(fp(sent), reg({ sensitiveTools: ['send_email'] }))).toMatchObject({
      level: 'high', reason: 'send_email, which you labelled as handling sensitive data, was seen asking to send to a place not on the list.',
    });
    // Matched by the tool's id: another tool's label doesn't count.
    expect(suggestedRisk(fp(sent), reg({ sensitiveTools: ['Send_Email', 'read_claim'] })).level).toBe('medium');
    // The engine keeps a place's tool name cut to 128 characters: a longer labelled name still matches.
    const long = 't'.repeat(150);
    const cut = { tools: [tool(long, { guards: ['send_limited'] })], destinations: [{ domain: 'partner.example', tool: long.slice(0, 128), ...SEEN }] };
    expect(suggestedRisk(fp(cut), reg({ sensitiveTools: [long] })).level).toBe('high');
  });

  it('lets the highest sign win, lists every sign in order, and counts signs when the footprint is cut or may be incomplete', () => {
    const r = suggestedRisk(fp({
      tools: [tool('read_claim', { guards: [] }), tool('deny_claim', { guards: [], tags: ['needs_person'], requested: 3 })],
      destinations: [{ domain: 'partner.example', tool: 'read_claim', ...SEEN }],
      toolsCut: true, mayBeIncomplete: true, incomplete: { unknownToolCalls: 4, recordingOff: false },
    }), reg({ decisionRole: 'automates', consumerImpact: true, sensitiveTools: ['read_claim'] }));
    expect(r.level).toBe('high');
    expect(r.signs.map((s) => s.id)).toEqual(['needs_person_not_blocked', 'automates_decisions', 'sensitive_tool_sent', 'sent_off_list', 'tool_unguarded', 'affects_people']);
    expect(r.reason).toBe(r.signs[0].reason);
    expect(r.unguarded).toBe(2);
    expect(unguardedTools({ ...CLEAN, tools: [tool('b', { guards: [] }), tool('a', { guards: [], requested: 50 }), tool('c', { guards: [], requested: 0 })] })).toEqual(['a', 'b']);
  });

  it('with rules off for the server, calls no tool unguarded: the message is that rules are off', () => {
    // The engine sends no guard for any tool while rules are off, so empty guards say nothing about one tool.
    const off = fp({ rulesOn: false, tools: [tool('read_claim', { guards: [], requested: 860 }), tool('send_email', { guards: [], requested: 92 })] });
    const r = suggestedRisk(off, reg());
    expect(r).toEqual({ level: 'not_enough', reason: 'Rules are off for this WhiteRoom server.', signs: [], unguarded: 0, missing: 'Rules are off for this WhiteRoom server.' });
    expect(unguardedTools((off as Extract<FootprintLoad, { kind: 'ok' }>).footprint)).toEqual([]);
    for (const rating of ['low', 'medium', 'high', null] as const) expect(gapText(gapOf(r, rating))).toBe('Not enough data');
    // A sign that doesn't rest on the guards still counts, with no unguarded count beside it.
    const sent = suggestedRisk(fp({ rulesOn: false, tools: [tool('send_email', { guards: [] })], destinations: [{ domain: 'partner.example', tool: 'send_email', ...SEEN }] }), reg());
    expect(sent).toMatchObject({ level: 'medium', reason: 'A tool was seen asking to send to a place not on the list.', unguarded: 0, missing: 'Rules are off for this WhiteRoom server.' });
    expect(sent.signs.map((s) => s.id)).toEqual(['sent_off_list']);
    expect(gapText(gapOf(sent, 'medium'))).toBe('Not enough data');
    // A "needs a person" tool that was asked for is still High: with rules off, nothing blocks it.
    expect(suggestedRisk(fp({ rulesOn: false, tools: [tool('deny_claim', { guards: [], tags: ['needs_person'], requested: 2 })] }), reg()))
      .toMatchObject({ level: 'high', reason: 'deny_claim needs a person, was asked for 2 times, and no rule blocks it.', unguarded: 0 });
  });

  it('says Checking while the footprint or the register is still loading', () => {
    expect(suggestedRisk({ kind: 'loading' }, reg({ decisionRole: 'automates', consumerImpact: true }))).toEqual({ level: 'checking', reason: null, signs: [], unguarded: 0, missing: null });
    expect(suggestedRisk(fp(), { kind: 'loading' }).level).toBe('checking');
  });
});

describe('suggested risk: with no warning sign', () => {
  it('says "No warning signs seen" only when nothing is missing', () => {
    expect(suggestedRisk(fp(), reg())).toEqual({ level: 'no_signs', reason: null, signs: [], unguarded: 0, missing: null });
  });

  it('never says it for agent B when a place was first seen under agent A, and B’s footprint says so to the owner only', () => {
    const b = { destinationsElsewhere: 2 };
    expect(suggestedRisk(fp(b), reg())).toMatchObject({ level: 'not_enough', reason: '2 places off the list were first seen under another agent.' });
    expect(suggestedRisk(fp({ destinationsElsewhere: 1 }), reg()).reason).toBe('1 place off the list was first seen under another agent.');
    expect(elsewhereLine(b, 'owner')).toBe('2 places off the list were first seen under another agent. This agent’s tools may have sent there too.');
    expect(elsewhereLine({ destinationsElsewhere: 1 }, 'owner')).toBe('1 place off the list was first seen under another agent. This agent’s tools may have sent there too.');
    expect(elsewhereLine(b, 'reviewer')).toBeNull();
    expect(elsewhereLine({ destinationsElsewhere: 0 }, 'owner')).toBeNull();
    expect(elsewhereLine({}, 'owner')).toBeNull();
  });

  it('never says it for an engine without destinationsElsewhere: "Needs a newer WhiteRoom server"', () => {
    expect(suggestedRisk(withoutElsewhere(), reg())).toMatchObject({ level: 'not_enough', reason: NEEDS_NEWER_SERVER });
    expect(NEEDS_NEWER_SERVER).toBe('Needs a newer WhiteRoom server');
    // A sign still counts on an old engine.
    const old = withoutElsewhere() as Extract<FootprintLoad, { kind: 'ok' }>;
    expect(suggestedRisk({ kind: 'ok', footprint: { ...old.footprint, tools: [tool('x', { guards: [] })] } }, reg()).level).toBe('medium');
  });

  it('reads a count of 0 as none: a place under A on a tool B never asked for, or under a rule that doesn’t cover B, doesn’t hold B back', () => {
    // The engine counts neither case (its footprint tests); 0 with everything else in place is "No warning signs seen".
    expect(suggestedRisk(fp({ destinationsElsewhere: 0 }), reg()).level).toBe('no_signs');
  });

  it('never says it when the footprint is cut, may be incomplete, has no calls, or didn’t load', () => {
    const cases: Array<[FootprintLoad, string]> = [
      [NO_CALLS, 'No calls in the last 30 days.'],
      [fp({ calls: { ...CLEAN.calls, limitHit: true } }), 'The footprint was cut short.'],
      [fp({ modelsCut: true }), 'The footprint was cut short.'],
      [fp({ toolsCut: true }), 'The footprint was cut short.'],
      [fp({ destinationsCut: true }), 'The footprint was cut short.'],
      [fp({ mayBeIncomplete: true, incomplete: { unknownToolCalls: 3, recordingOff: false } }), 'The footprint may be incomplete.'],
      [fp({ mayBeIncomplete: true, incomplete: { unknownToolCalls: 0, recordingOff: true } }), 'Call recording is off.'],
      [fp({ rulesOn: false }), 'Rules are off for this WhiteRoom server.'],
      [{ kind: 'error' }, 'The footprint couldn’t be loaded.'],
      [{ kind: 'hidden' }, 'The footprint couldn’t be loaded.'],
    ];
    for (const [footprint, reason] of cases) expect(suggestedRisk(footprint, reg())).toMatchObject({ level: 'not_enough', reason });
  });

  it('needs the register’s role in decisions and both impact answers', () => {
    const cases: Array<[RegisterRead, string]> = [
      [NO_ENTRY, 'No register entry yet.'],
      [{ kind: 'failed' }, 'The register couldn’t be read.'],
      [{ kind: 'not_offered' }, 'This fleet has no register.'],
      [reg({ decisionRole: null }), 'The register doesn’t give its role in decisions.'],
      [reg({ consumerImpact: null }), 'The register doesn’t say whether it affects customers or money.'],
      [reg({ financialImpact: null }), 'The register doesn’t say whether it affects customers or money.'],
    ];
    for (const [register, reason] of cases) expect(suggestedRisk(fp(), register)).toMatchObject({ level: 'not_enough', reason });
  });

  it('gives the first missing item when several are', () => {
    expect(suggestedRisk(fp({ calls: { read: 0, limitHit: false, first: null, last: null }, rulesOn: false, destinationsElsewhere: 3 }), NO_ENTRY).reason).toBe('No calls in the last 30 days.');
    expect(suggestedRisk(fp({ rulesOn: false, destinationsElsewhere: 3 }), NO_ENTRY).reason).toBe('Rules are off for this WhiteRoom server.');
  });
});

describe('the Gap column', () => {
  const LEVELS: SuggestedLevel[] = ['high', 'medium', 'no_signs', 'not_enough', 'checking'];
  const RATINGS: Array<RiskRating | null> = ['low', 'medium', 'high', null];

  it('is "None" only with "No warning signs seen"', () => {
    for (const level of LEVELS) for (const rating of RATINGS) for (const unguarded of [0, 1, 4]) for (const missing of [null, 'The footprint couldn’t be loaded.']) {
      const gap = gapOf({ level, unguarded, missing }, rating);
      expect(gap.kind === 'none').toBe(level === 'no_signs');
      expect(gapText(gap) === 'None').toBe(level === 'no_signs');
    }
  });

  it('says "Your rating is lower" for suggested High over Medium or Low, and Medium over Low; never for the other suggestions or with no rating', () => {
    const lower = LEVELS.flatMap((l) => RATINGS.filter((r) => ratingIsLower(l, r)).map((r) => `${l}>${r}`));
    expect(lower).toEqual(['high>low', 'high>medium', 'medium>low']);
    expect(gapText(gapOf({ level: 'high', unguarded: 2, missing: null }, 'medium'))).toBe('Your rating is lower');
    expect(gapOf({ level: 'high', unguarded: 2, missing: null }, 'medium')).toEqual({ kind: 'rating_lower', unguarded: 2 });
  });

  it('counts unguarded tools when the rating isn’t lower, and says "Not enough data" when evidence is missing', () => {
    expect(gapText(gapOf({ level: 'medium', unguarded: 1, missing: null }, 'medium'))).toBe('1 tool unguarded');
    expect(gapText(gapOf({ level: 'medium', unguarded: 3, missing: null }, null))).toBe('3 tools unguarded');
    expect(gapText(gapOf({ level: 'not_enough', unguarded: 0, missing: 'x' }, 'low'))).toBe('Not enough data');
    expect(gapText(gapOf({ level: 'checking', unguarded: 0, missing: null }, 'low'))).toBeNull();
    // A sign, a rating that isn't lower and no unguarded tool: the spec names no words, and it is never "None".
    expect(gapOf({ level: 'high', unguarded: 0, missing: null }, 'high')).toEqual({ kind: 'unnamed' });
    expect(gapText({ kind: 'unnamed' })).toBeNull();
    expect([gapOf({ level: 'high', unguarded: 0, missing: null }, 'low'), gapOf({ level: 'medium', unguarded: 1, missing: null }, 'high'), gapOf({ level: 'no_signs', unguarded: 0, missing: null }, 'low'), gapOf({ level: 'not_enough', unguarded: 0, missing: 'x' }, null)].map(hasGap))
      .toEqual([true, true, false, false]);
  });

  it('says "Not enough data" for a High or Medium sign from the register alone when the footprint evidence is missing and the rating isn’t lower', () => {
    const automates = reg({ decisionRole: 'automates', consumerImpact: true });
    const affects = reg({ decisionRole: 'augments', financialImpact: true });
    const short: FootprintLoad[] = [{ kind: 'error' }, { kind: 'hidden' }, NO_CALLS, withoutElsewhere(), fp({ toolsCut: true }), fp({ calls: { ...CLEAN.calls, limitHit: true } }),
      fp({ mayBeIncomplete: true }), fp({ rulesOn: false }), fp({ destinationsElsewhere: 1 })];
    for (const footprint of short) {
      const high = suggestedRisk(footprint, automates);
      expect(high).toMatchObject({ level: 'high', unguarded: 0 });
      expect(high.missing).not.toBeNull();
      for (const rating of ['high', null] as const) expect(gapText(gapOf(high, rating))).toBe('Not enough data');
      // A rating below the suggestion is still said: that gap doesn't wait on the footprint.
      expect(gapText(gapOf(high, 'medium'))).toBe('Your rating is lower');
      const medium = suggestedRisk(footprint, affects);
      expect(medium.level).toBe('medium');
      for (const rating of ['medium', 'high', null] as const) expect(gapOf(medium, rating)).toEqual({ kind: 'not_enough' });
    }
    // A footprint sign with the register missing is short of evidence too.
    const sent = fp({ tools: [tool('send_email', { guards: ['send_limited'] })], destinations: [{ domain: 'partner.example', tool: 'send_email', ...SEEN }] });
    expect(gapOf(suggestedRisk(sent, { kind: 'failed' }), 'high')).toEqual({ kind: 'not_enough' });
    // A tool seen unguarded is said even when other evidence is short.
    expect(gapText(gapOf(suggestedRisk(fp({ tools: [tool('x', { guards: [] })], toolsCut: true }), automates), 'high'))).toBe('1 tool unguarded');
  });

  it('keeps `unnamed` for the one case the spec gives no words: all the evidence in, a sign, nothing unguarded, the rating not lower', () => {
    const complete = suggestedRisk(fp(), reg({ decisionRole: 'automates', consumerImpact: true }));
    expect(complete).toMatchObject({ level: 'high', unguarded: 0, missing: null });
    for (const rating of ['high', null] as const) expect(gapOf(complete, rating)).toEqual({ kind: 'unnamed' });
    const medium = suggestedRisk(fp(), reg({ financialImpact: true }));
    expect(medium).toMatchObject({ level: 'medium', missing: null });
    for (const rating of ['medium', 'high', null] as const) expect(gapOf(medium, rating)).toEqual({ kind: 'unnamed' });
    expect(gapText({ kind: 'unnamed' })).toBeNull();
    expect(gapText(gapOf(medium, 'low'))).toBe('Your rating is lower');
  });

  it('works end to end from a footprint and a register', () => {
    const r = suggestedRisk(fp({ tools: [tool('read_claim', { guards: [] })] }), reg());
    expect(gapText(gapOf(r, 'low'))).toBe('Your rating is lower');
    expect(gapText(gapOf(r, 'high'))).toBe('1 tool unguarded');
    expect(gapText(gapOf(suggestedRisk(fp(), reg()), 'low'))).toBe('None');
    expect(gapText(gapOf(suggestedRisk(NO_CALLS, reg()), 'low'))).toBe('Not enough data');
  });
});

describe('the words', () => {
  it('never say Low, Score, Assessed, Compliant or Certified', () => {
    const banned = /\b(low|score|assessed|compliant|certified)\b/i;
    const texts: string[] = [...Object.values(SUGGESTED_LABEL), NEEDS_NEWER_SERVER, elsewhereLine({ destinationsElsewhere: 2 }, 'owner')!];
    const footprints = [fp(), NO_CALLS, withoutElsewhere(), ...NO_FOOTPRINTS, fp({ toolsCut: true }), fp({ mayBeIncomplete: true }), fp({ rulesOn: false }), fp({ destinationsElsewhere: 2 }),
      fp({ incomplete: { unknownToolCalls: 0, recordingOff: true } }),
      fp({ tools: [tool('deny_claim', { guards: [], tags: ['needs_person'] })], destinations: [{ domain: 'partner.example', tool: 'deny_claim', ...SEEN }] })];
    const registers = [reg(), NO_ENTRY, { kind: 'failed' } as const, { kind: 'not_offered' } as const, reg({ decisionRole: null }), reg({ consumerImpact: null }),
      reg({ decisionRole: 'automates', consumerImpact: true, sensitiveTools: ['deny_claim'] })];
    for (const f of footprints) for (const r of registers) {
      const s = suggestedRisk(f, r);
      texts.push(SUGGESTED_LABEL[s.level], ...(s.reason ? [s.reason] : []), ...s.signs.map((x) => x.reason));
      for (const rating of ['low', 'medium', 'high', null] as const) texts.push(gapText(gapOf(s, rating)) ?? '');
    }
    for (const t of texts) expect(t).not.toMatch(banned);
    expect(Object.values(SUGGESTED_LABEL)).toEqual(['High', 'Medium', 'No warning signs seen', 'Not enough to say', 'Checking']);
  });
});

describe('bounded footprint loading', () => {
  const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `agent-${from + i}`);

  it('reads the selected agent first, then the visible rows in order, each once', () => {
    expect(footprintLoadPlan({ selected: 'agent-2', visible: ids(4) })).toEqual({ order: ['agent-2', 'agent-0', 'agent-1', 'agent-3'], atOnce: FOOTPRINTS_AT_ONCE });
    expect(footprintLoadPlan({ selected: null, visible: ids(2) }).order).toEqual(['agent-0', 'agent-1']);
    // A selected agent that isn't on this page is still read, first.
    expect(footprintLoadPlan({ selected: 'elsewhere', visible: ids(2) }).order).toEqual(['elsewhere', 'agent-0', 'agent-1']);
  });

  it('never plans more than one page of rows plus the selected agent, whatever it is handed: no fleet scan', () => {
    const plan = footprintLoadPlan({ selected: 'agent-999', visible: ids(1000) });
    expect(RISK_INPUTS_MAX).toBe(25);
    expect(plan.order).toHaveLength(RISK_INPUTS_MAX + 1);
    expect(plan.order.slice(0, 3)).toEqual(['agent-999', 'agent-0', 'agent-1']);
    expect(plan.order).not.toContain('agent-25');
    expect([2, 3]).toContain(plan.atOnce);
  });

  it('doesn’t read again what already finished, loaded or failed', () => {
    expect(footprintLoadPlan({ selected: 'agent-1', visible: ids(4), settled: ['agent-1', 'agent-3'] }).order).toEqual(['agent-0', 'agent-2']);
    expect(footprintLoadPlan({ selected: null, visible: [] }).order).toEqual([]);
  });

  it('starts at most two reads at a time from one queue, and a new one as each ends', () => {
    const plan = footprintLoadPlan({ selected: 'agent-2', visible: ids(5) });
    expect(nextFootprintLoads(plan, { inFlight: [], settled: [] })).toEqual(['agent-2', 'agent-0']);
    expect(nextFootprintLoads(plan, { inFlight: ['agent-2', 'agent-0'], settled: [] })).toEqual([]);
    expect(nextFootprintLoads(plan, { inFlight: ['agent-0'], settled: ['agent-2'] })).toEqual(['agent-1']);
    expect(nextFootprintLoads(plan, { inFlight: [], settled: ids(5) })).toEqual([]);
    // Run to the end: every agent read once, never more than two in flight.
    const inFlight = new Set<string>();
    const settled = new Set<string>();
    const started: string[] = [];
    for (let step = 0; step < 20; step++) {
      for (const id of nextFootprintLoads(plan, { inFlight, settled })) { inFlight.add(id); started.push(id); }
      expect(inFlight.size).toBeLessThanOrEqual(FOOTPRINTS_AT_ONCE);
      const done = [...inFlight][0];
      if (done === undefined) break;
      inFlight.delete(done);
      settled.add(done);
    }
    expect(started).toEqual(plan.order);
  });

  it('drops queued reads when the page changes, and counts reads still in flight from the old page', () => {
    const page2 = footprintLoadPlan({ selected: null, visible: ids(3, 25) });
    // Two reads from page 1 are still running: nothing new starts until one ends.
    expect(nextFootprintLoads(page2, { inFlight: ['agent-0', 'agent-1'], settled: [] })).toEqual([]);
    expect(nextFootprintLoads(page2, { inFlight: ['agent-1'], settled: ['agent-0'] })).toEqual(['agent-25']);
    // Nothing from page 1's queue is in page 2's plan.
    expect(page2.order).toEqual(['agent-25', 'agent-26', 'agent-27']);
  });

  it('with the call for many agents: the selected agent on its own first, the rest in one call, two calls at a time', () => {
    const plan = footprintLoadPlan({ selected: 'agent-2', visible: ids(5) });
    expect(nextFootprintCalls(plan, { selected: 'agent-2', inFlight: [] }, 25)).toEqual([['agent-2'], ['agent-0', 'agent-1', 'agent-3', 'agent-4']]);
    expect(nextFootprintCalls(plan, { selected: 'agent-2', inFlight: [['agent-2'], ['agent-0', 'agent-1', 'agent-3', 'agent-4']] }, 25)).toEqual([]);
    // The selected agent's read landed: nothing more to ask while the others' call is out.
    const after = footprintLoadPlan({ selected: 'agent-2', visible: ids(5), settled: ['agent-2'] });
    expect(nextFootprintCalls(after, { selected: 'agent-2', inFlight: [['agent-0', 'agent-1', 'agent-3', 'agent-4']] }, 25)).toEqual([]);
    // No agent selected: one call. One agent left (a Try again): a call of one.
    expect(nextFootprintCalls(footprintLoadPlan({ selected: null, visible: ids(3) }), { selected: null, inFlight: [] }, 25)).toEqual([ids(3)]);
    expect(nextFootprintCalls(footprintLoadPlan({ selected: 'agent-0', visible: ids(3), settled: ['agent-0', 'agent-2'] }), { selected: 'agent-0', inFlight: [] }, 25)).toEqual([['agent-1']]);
  });

  it('with the call for many agents: never more than the engine takes in one call', () => {
    // A whole page's cap plus a selected agent off the page: the selected agent alone, the 25 rows in one call.
    const plan = footprintLoadPlan({ selected: 'agent-99', visible: ids(40) });
    const first = nextFootprintCalls(plan, { selected: 'agent-99', inFlight: [] }, 25);
    expect(first).toEqual([['agent-99'], ids(RISK_INPUTS_MAX)]);
    // More waiting than one call takes: 25 now, the rest when a place is free.
    const long = { order: ids(30), atOnce: FOOTPRINTS_AT_ONCE };
    expect(nextFootprintCalls(long, { selected: null, inFlight: [] }, 25)).toEqual([ids(25)]);
    expect(nextFootprintCalls(long, { selected: null, inFlight: [ids(25)] }, 25)).toEqual([ids(5, 25)]);
    expect(nextFootprintCalls(long, { selected: null, inFlight: [ids(25), ids(5, 25)] }, 25)).toEqual([]);
  });

  it('with the call for many agents: an agent selected while its call is out is asked for on its own, once', () => {
    const plan = footprintLoadPlan({ selected: 'agent-3', visible: ids(5) });
    expect(nextFootprintCalls(plan, { selected: 'agent-3', inFlight: [ids(5)] }, 25)).toEqual([['agent-3']]);
    expect(nextFootprintCalls(plan, { selected: 'agent-3', inFlight: [ids(5), ['agent-3']] }, 25)).toEqual([]);
    // Calls still out from the page left take their places: nothing starts until one ends.
    const page2 = footprintLoadPlan({ selected: 'agent-25', visible: ids(3, 25) });
    expect(nextFootprintCalls(page2, { selected: 'agent-25', inFlight: [['agent-0'], ids(4, 1)] }, 25)).toEqual([]);
    expect(nextFootprintCalls(page2, { selected: 'agent-25', inFlight: [ids(4, 1)] }, 25)).toEqual([['agent-25']]);
    expect(nextFootprintCalls(page2, { selected: 'agent-25', inFlight: [['agent-25']] }, 25)).toEqual([['agent-26', 'agent-27']]);
  });

  it('ignores a reply for an old fleet, agent or session', () => {
    const now = { userId: 'u1', fleetId: 'f1', selected: 'agent-9', visible: ['agent-0', 'agent-1'] };
    expect(keepsFootprintReply({ userId: 'u1', fleetId: 'f1', agentId: 'agent-0' }, now)).toBe(true);
    expect(keepsFootprintReply({ userId: 'u1', fleetId: 'f1', agentId: 'agent-9' }, now)).toBe(true);
    expect(keepsFootprintReply({ userId: 'u1', fleetId: 'f2', agentId: 'agent-0' }, now)).toBe(false);
    expect(keepsFootprintReply({ userId: 'u2', fleetId: 'f1', agentId: 'agent-0' }, now)).toBe(false);
    expect(keepsFootprintReply({ userId: 'u1', fleetId: 'f1', agentId: 'agent-7' }, now)).toBe(false);
  });
});

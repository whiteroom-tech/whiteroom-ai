// Agent status on Compliance checks (sidebar and Readiness build spec Rev 8,
// sections 9.2 and 9.3; the "Status combinations" list in section 11). Fixed
// dates throughout: today is 2026-12-06 (UTC). All agents, people and ids are
// made up.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { packStatus, readPackStatus } from '@/lib/whiteroom/client';
import {
  AGENTS_MAY_BE_MISSING, SIGNOFFS_UNREAD, STANDING_LABEL, STANDING_ORDER, STANDING_REASON, STANDING_TONE,
  agentStanding, compareStanding, countLine, fleetStandings, shownReason, standingContext, standingCounts, standingFilter,
  type Standing, type StandingContext,
} from '@/lib/agent-standing';
import { scoreGap } from '@/lib/packs';
import { sampleStatus } from '@/app/dev/industry/sample';
import type { AgentSignoff, AgentSignoffSigned, ChangeWatch, PackAgentItem } from '@/lib/whiteroom/types';

const NOW = new Date('2026-12-06T15:00:00.000Z');
const CTX: StandingContext = { pack: { id: 'insurance', version: 1 }, recordingOn: true, lookbackDays: 30, today: '2026-12-06' };

/** The sample pack's practice rows and its one owner statement (app/dev/industry/sample.ts). */
const PRACTICE = ['ins.stops', 'ins.rules_act', 'ins.planted', 'ins.long_task', 'ins.refers'];

const CLEAN: ChangeWatch = {
  changedAt: null, reasons: [], lastCheckedAt: '2026-12-06T14:45:00.000Z', notCheckedSince: null, notCheckedReason: null, notRecorded: null, toolsCompared: true,
};

/** An agent whose eight settings all passed, with calls in the window. */
function agent(x: Partial<PackAgentItem> & { failing?: string[]; unset?: string[]; incomplete?: number } = {}): PackAgentItem {
  const { failing = [], unset = [], incomplete = 0, ...rest } = x;
  return {
    agentId: 'claims-intake', name: 'Claims intake', state: 'live', stateCertain: true,
    rows: { available: 8, passed: 8 - failing.length - unset.length - incomplete, notPassed: failing.length, notSetUp: unset.length, incomplete, later: 6 },
    notPassed: failing, notSetUp: unset, coverage: 'no_gaps_found', signoff: { kind: 'none' }, changed: null,
    ...rest,
  };
}

/** An Approved sign-off for claims-intake under the current pack: evidence complete, watch clean. */
function signed(x: Partial<AgentSignoffSigned> = {}): AgentSignoffSigned {
  return {
    kind: 'signed', reviewId: 'rv_1', signoffId: 'so_1', signedAgentId: 'claims-intake', packId: 'insurance', packVersion: 1,
    outcome: 'approved', state: 'approved', reviewRequired: [], signedAt: '2026-11-20T10:00:00.000Z', signer: 'user:sample', role: 'owner',
    exceptions: [], evidence: { practice: PRACTICE.map((rowId) => ({ rowId, status: 'passed' as const })), statements: { confirmed: 1, total: 1 } },
    baselineSource: 'production', changed: CLEAN,
    ...x,
  };
}
const withExceptions = (exceptions: AgentSignoffSigned['exceptions'], x: Partial<AgentSignoffSigned> = {}) =>
  signed({ outcome: 'approved_with_exceptions', state: 'approved_with_exceptions', exceptions, ...x });
const required = (reasons: string[], x: Partial<AgentSignoffSigned> = {}) => signed({ state: 'review_required', reviewRequired: reasons, ...x });

const of = (a: PackAgentItem, ctx = CTX) => agentStanding(a, ctx);
const word = (a: PackAgentItem, ctx = CTX) => of(a, ctx).status;

describe('the eight rules, first match wins', () => {
  it('8. Passing: a valid Approved sign-off, every setting passed, evidence complete, watch clean', () => {
    expect(of(agent({ signoff: signed() }))).toEqual({ status: 'passing', reason: null, rule: 8 });
  });

  it('7. Passing with exceptions: every failing or unset row covered by a live exception', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }, { rowId: 'ins.tools_blocked', endsOn: '2026-12-20' }]);
    expect(of(agent({ failing: ['ins.tools_blocked'], unset: ['ins.send'], signoff: s })))
      .toEqual({ status: 'passing_with_exceptions', reason: '2 exceptions, until Dec 20', rule: 7 });
    // An exception that ends today still holds (the engine compares UTC days).
    expect(word(agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-06' }]) }))).toBe('passing_with_exceptions');
    expect(of(agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2027-02-01' }]) })).reason).toBe('1 exception, until Feb 1, 2027');
  });

  it('6. Not signed off: a known "no review", or a linked review nobody signed', () => {
    expect(of(agent())).toEqual({ status: 'not_signed_off', reason: 'Not signed off', rule: 6 });
    expect(word(agent({ signoff: { kind: 'unsigned', reviewId: 'rv_2' } }))).toBe('not_signed_off');
  });

  it('5. Not checked: something WhiteRoom couldn’t check, signed or not', () => {
    expect(of(agent({ incomplete: 1 }))).toEqual({ status: 'not_checked', reason: '1 setting not checked', rule: 5 });
    expect(of(agent({ state: 'registered' })).reason).toBe('No calls in the last 30 days');
    expect(of(agent({ state: 'registered' }), { ...CTX, lookbackDays: null }).reason).toBe('No recent calls');
    // A signed agent with no calls in the window is not Passing either.
    expect(word(agent({ state: 'registered', signoff: signed() }))).toBe('not_checked');
  });

  it('3. Needs setup: a row isn’t set up that no exception covers', () => {
    expect(of(agent({ unset: ['ins.send', 'ins.models'] }))).toEqual({ status: 'needs_setup', reason: '2 settings not set up', rule: 3 });
    expect(word(agent({ unset: ['ins.send'], signoff: signed() }))).toBe('needs_setup');
  });

  it('2 comes before 3, and both before 4 and 5', () => {
    expect(word(agent({ failing: ['ins.named'], unset: ['ins.send'], incomplete: 1, signoff: required(['settings_changed']) }))).toBe('failing');
    expect(word(agent({ unset: ['ins.send'], incomplete: 1, signoff: required(['settings_changed']) }))).toBe('needs_setup');
    expect(word(agent({ incomplete: 1, signoff: required(['settings_changed']) }))).toBe('needs_review');
  });

  it('1. Unknown comes first, whatever the rows say', () => {
    for (const signoff of [null, { kind: 'unknown', reason: 'timed_out' }, { kind: 'unknown', reason: 'error' }, { kind: 'unknown', reason: 'unreadable' }] as const) {
      expect(of(agent({ failing: ['ins.named'], signoff }))).toEqual({ status: 'unknown', reason: 'Sign-off couldn’t be read', rule: 1 });
    }
  });
});

describe('section 11, status combinations', () => {
  it('Approved earlier, a setting fails now: Failing', () => {
    expect(of(agent({ failing: ['ins.tools_blocked'], signoff: required(['settings_changed']) }))).toEqual({ status: 'failing', reason: '1 setting didn’t pass', rule: 2 });
    expect(of(agent({ failing: ['ins.tools_blocked', 'ins.models'], signoff: signed() })).reason).toBe('2 settings didn’t pass');
  });

  it('Approved earlier, name or contact removed: Failing', () => {
    expect(word(agent({ name: null, failing: ['ins.named'], signoff: signed() }))).toBe('failing');
    expect(word(agent({ failing: ['ins.contact'], signoff: signed() }))).toBe('failing');
  });

  it('Approved with exceptions, a new row fails that isn’t an exception: Failing', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }]);
    expect(of(agent({ failing: ['ins.send', 'ins.tools_blocked'], signoff: s }))).toEqual({ status: 'failing', reason: '1 setting didn’t pass', rule: 2 });
  });

  it('Exception expired, row still fails: Failing, "Exception expired <date>"', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-03' }], { state: 'review_required', reviewRequired: ['exception_expired'] });
    expect(of(agent({ failing: ['ins.send'], signoff: s }))).toEqual({ status: 'failing', reason: 'Exception expired Dec 3', rule: 2 });
    // Yesterday is expired; a year boundary shows the year.
    expect(of(agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-05' }]) })).reason).toBe('Exception expired Dec 5');
    expect(of(agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-31' }]) }), { ...CTX, today: '2027-01-02' }).reason).toBe('Exception expired Dec 31, 2026');
  });

  it('Exception expired, row now passes: Needs review', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-03' }], { state: 'review_required', reviewRequired: ['exception_expired'] });
    expect(of(agent({ signoff: s }))).toEqual({ status: 'needs_review', reason: 'An exception has ended', rule: 4 });
    // Even when the engine read it a moment before midnight and hasn't said so yet.
    expect(word(agent({ signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-05' }]) }))).toBe('needs_review');
  });

  it('An exception from a stale sign-off, another agent’s, another pack version’s, or a Not approved one covers nothing', () => {
    const ex = [{ rowId: 'ins.send', endsOn: '2027-01-15' }];
    const failing = (signoff: AgentSignoff) => of(agent({ failing: ['ins.send'], signoff }));
    // Another agent's: the review was linked here after it was signed.
    expect(failing(withExceptions(ex, { signedAgentId: 'renewals', state: 'review_required', reviewRequired: ['agent_linked'], changed: null })).status).toBe('failing');
    expect(failing(withExceptions(ex, { signedAgentId: null, state: 'review_required', reviewRequired: ['agent_linked'], changed: null })).status).toBe('failing');
    // Another version of the pack, and another pack.
    expect(failing(withExceptions(ex, { packVersion: 2, state: 'review_required', reviewRequired: ['pack_version_changed'] })).status).toBe('failing');
    expect(failing(withExceptions(ex, { packId: 'banking' })).status).toBe('failing');
    // Not approved: its listed rows are not exceptions.
    expect(failing(signed({ outcome: 'not_approved', state: 'not_approved', exceptions: ex }))).toEqual({ status: 'failing', reason: 'Not approved', rule: 2 });
    // Approved (without exceptions) carries none either.
    expect(failing(signed({ exceptions: ex })).status).toBe('failing');
    // The same exception on the current sign-off does cover it.
    expect(failing(withExceptions(ex)).status).toBe('passing_with_exceptions');
  });

  it('New pack version after sign-off: exceptions cover nothing; with every row passing it asks for a fresh look', () => {
    const old = withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }], { state: 'review_required', reviewRequired: ['pack_version_changed'] });
    const v2 = { ...CTX, pack: { id: 'insurance', version: 2 } };
    expect(of(agent({ failing: ['ins.send'], signoff: old }), v2)).toEqual({ status: 'failing', reason: '1 setting didn’t pass', rule: 2 });
    expect(of(agent({ unset: ['ins.send'], signoff: old }), v2).status).toBe('needs_setup');
    expect(of(agent({ signoff: old }), v2)).toEqual({ status: 'needs_review', reason: 'The compliance checks changed since the sign-off', rule: 4 });
    // A sign-off that isn't current never backs a pass, even if the engine hadn't flagged it.
    expect(of(agent({ signoff: signed() }), v2).status).toBe('needs_review');
    expect(of(agent({ signoff: signed({ signedAgentId: 'renewals' }) }))).toEqual({ status: 'needs_review', reason: 'Signed off for another agent', rule: 4 });
  });

  it('Approved, practice test incomplete: Not checked', () => {
    for (const status of ['incomplete', 'not_checked', 'not_passed'] as const) {
      const s = signed({ evidence: { practice: PRACTICE.map((rowId, i) => ({ rowId, status: i === 2 ? status : 'passed' })), statements: { confirmed: 1, total: 1 } } });
      expect(of(agent({ signoff: s }))).toEqual({ status: 'not_checked', reason: 'Practice test incomplete', rule: 5 });
    }
  });

  it('Approved, owner statement not confirmed: Not checked', () => {
    const s = signed({ role: 'reviewer', evidence: { practice: signed().evidence.practice, statements: { confirmed: 0, total: 1 } } });
    expect(of(agent({ signoff: s }))).toEqual({ status: 'not_checked', reason: 'Statements not confirmed', rule: 5 });
  });

  it('Approved with exceptions where an exception covers a practice row: Passing with exceptions, not Not checked', () => {
    const evidence = { practice: PRACTICE.map((rowId) => ({ rowId, status: rowId === 'ins.long_task' ? 'not_passed' as const : 'passed' as const })), statements: { confirmed: 1, total: 1 } };
    expect(of(agent({ signoff: withExceptions([{ rowId: 'ins.long_task', endsOn: '2027-01-15' }], { evidence }) })))
      .toEqual({ status: 'passing_with_exceptions', reason: '1 exception, until Jan 15, 2027', rule: 7 });
    // The same row with no exception, or one from an Approved sign-off, is not done.
    expect(word(agent({ signoff: signed({ evidence }) }))).toBe('not_checked');
    expect(word(agent({ signoff: withExceptions([{ rowId: 'ins.planted', endsOn: '2027-01-15' }], { evidence }) }))).toBe('not_checked');
  });

  it('Approved with exceptions, then any rule edited on Controls: Needs review, not Failing', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }], { state: 'review_required', reviewRequired: ['settings_changed'] });
    expect(of(agent({ failing: ['ins.send'], signoff: s })))
      .toEqual({ status: 'needs_review', reason: 'Rules, tool tags, One key per agent or data settings changed since the sign-off', rule: 4 });
  });

  it('Two exceptions, one expired on a row that now passes, the other live on a row that still fails: Needs review, the failing row still covered', () => {
    const s = withExceptions([{ rowId: 'ins.models', endsOn: '2026-12-03' }, { rowId: 'ins.send', endsOn: '2027-01-15' }], { state: 'review_required', reviewRequired: ['exception_expired'] });
    expect(of(agent({ failing: ['ins.send'], signoff: s }))).toEqual({ status: 'needs_review', reason: 'An exception has ended', rule: 4 });
  });

  it('Recording off: no agent Passing; signed agents Needs review and others Not checked, "Call recording is off"', () => {
    const off = { ...CTX, recordingOn: false };
    expect(of(agent({ signoff: signed() }), off)).toEqual({ status: 'needs_review', reason: 'Call recording is off', rule: 4 });
    expect(of(agent({ signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }]), failing: ['ins.send'] }), off).status).toBe('needs_review');
    expect(of(agent(), off)).toEqual({ status: 'not_checked', reason: 'Call recording is off', rule: 5 });
    expect(of(agent({ signoff: { kind: 'unsigned', reviewId: 'rv_2' } }), off).status).toBe('not_checked');
    // The engine's own gap for one agent reads the same.
    const gap = signed({ changed: { ...CLEAN, notCheckedSince: '2026-12-06T09:00:00.000Z', notCheckedReason: 'recording_off' } });
    expect(of(agent({ signoff: gap }))).toEqual({ status: 'needs_review', reason: 'Call recording is off', rule: 4 });
  });

  it('Recording off, watch never checked, tools not compared, contacts cut: never Passing', () => {
    expect(word(agent({ signoff: signed() }), { ...CTX, recordingOn: false })).toBe('needs_review');
    expect(of(agent({ signoff: signed({ changed: { ...CLEAN, lastCheckedAt: null } }) }))).toEqual({ status: 'needs_review', reason: 'Not checked yet', rule: 4 });
    expect(of(agent({ signoff: signed({ changed: { ...CLEAN, toolsCompared: false } }) }))).toEqual({ status: 'needs_review', reason: 'This server can’t compare tools', rule: 4 });
    // Contacts cut or unread: the engine reports the contact row incomplete for every agent.
    expect(of(agent({ incomplete: 1, signoff: signed() }))).toEqual({ status: 'not_checked', reason: '1 setting not checked', rule: 5 });
    // And the watch's other findings.
    const changed = signed({ changed: { ...CLEAN, changedAt: '2026-12-05T09:15:00.000Z', reasons: [{ reason: 'model_changed', firstSeenAt: '2026-12-05T09:15:00.000Z' }] } });
    expect(of(agent({ signoff: changed }))).toEqual({ status: 'needs_review', reason: 'It used a model it didn’t use at sign-off', rule: 4 });
    expect(of(agent({ signoff: signed({ changed: { ...CLEAN, changedAt: '2026-12-05T09:15:00.000Z' } }) })).reason).toBe('Changed since sign-off');
    expect(of(agent({ signoff: signed({ changed: { ...CLEAN, notCheckedSince: '2026-12-06T09:00:00.000Z', notCheckedReason: 'timed_out' } }) })).reason).toBe('Calls not checked yet');
    expect(of(agent({ signoff: signed({ changed: { ...CLEAN, notRecorded: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-01T02:00:00.000Z' } } }) })).reason).toBe('Some calls weren’t recorded');
  });

  it('Signed before the agent’s first call (practice baseline): Needs review, "Sign off again now it has calls"', () => {
    const s = signed({ baselineSource: 'practice', changed: { ...CLEAN, toolsCompared: false, lastCheckedAt: null } });
    expect(of(agent({ signoff: s }))).toEqual({ status: 'needs_review', reason: 'Sign off again now it has calls', rule: 4 });
  });

  it('Change detection off for the fleet: signed agents Not checked, "Change watch is off"', () => {
    expect(of(agent({ signoff: signed({ changed: null }) }))).toEqual({ status: 'not_checked', reason: 'Change watch is off', rule: 5 });
    // Not "never checked" (rule 4), and it leaves an unsigned agent alone.
    expect(word(agent())).toBe('not_signed_off');
  });

  it('A reply that doesn’t say whether recording is on: no agent Passing', () => {
    const unsure = { ...CTX, recordingOn: null };
    expect(of(agent({ signoff: signed() }), unsure)).toEqual({ status: 'not_checked', reason: 'Call recording couldn’t be read', rule: 5 });
    expect(word(agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }]) }), unsure)).toBe('not_checked');
    expect(word(agent(), unsure)).toBe('not_checked');
  });

  it('A count the ids don’t account for is never covered', () => {
    const s = withExceptions([{ rowId: 'ins.send', endsOn: '2027-01-15' }]);
    const a = agent({ failing: ['ins.send'], signoff: s });
    expect(of({ ...a, rows: { ...a.rows, notPassed: 2 } })).toEqual({ status: 'failing', reason: '1 setting didn’t pass', rule: 2 });
    expect(word({ ...a, notPassed: [] })).toBe('failing');
  });

  it('Only Passing has no reason, and no word or reason uses a banned word', () => {
    const all = [...Object.values(STANDING_LABEL), ...Object.values(STANDING_REASON), AGENTS_MAY_BE_MISSING, SIGNOFFS_UNREAD];
    for (const t of all) expect(t).not.toMatch(/compliant|certified|assessed|score/i);
    expect(Object.keys(STANDING_LABEL).sort()).toEqual([...STANDING_ORDER].sort());
    expect(STANDING_TONE).toMatchObject({ passing: 'ok', passing_with_exceptions: 'warn', needs_review: 'warn', needs_setup: 'warn', failing: 'bad', not_signed_off: 'plain', not_checked: 'plain', unknown: 'plain' });
  });
});

// ── Reading the summary out of pack_status ─────────────────────────────────

/** A pack_status reply with the summary, as a new engine sends it when asked. */
function reply(signoffs: Record<string, unknown>, x: Record<string, unknown> = {}) {
  const st = sampleStatus();
  const { flags: _f, signoffAsOf: _a, signoffComplete: _c, ...wire } = st;
  return {
    ...wire,
    stages: { configuration: true, practice: false, signoff: true, changes: true },
    signoffAsOf: '2026-12-06T14:59:00.000Z', signoffComplete: true,
    agents: { ...st.agents, items: st.agents.items.map((a) => ({ ...a, signoff: a.agentId in signoffs ? signoffs[a.agentId] : { kind: 'none' } })) },
    ...x,
  };
}
const signoffOf = (r: unknown, agentId = 'claims-intake') => readPackStatus(r)!.agents.items.find((a) => a.agentId === agentId)!.signoff;
const statusOf = (r: unknown, agentId = 'claims-intake') => fleetStandings(readPackStatus(r)!, NOW).find((x) => x.agent.agentId === agentId)!.standing.status;

describe('readPackStatus and the sign-off summary', () => {
  it('reads each kind as it came', () => {
    const r = reply({ 'claims-intake': signed(), 'policy-service': { kind: 'unsigned', reviewId: 'rv_9' }, renewals: { kind: 'unknown', reason: 'timed_out' } }, { signoffComplete: false });
    const got = readPackStatus(r)!;
    const by = Object.fromEntries(got.agents.items.map((a) => [a.agentId, a.signoff]));
    expect(by['claims-intake']).toEqual(signed());
    expect(by['policy-service']).toEqual({ kind: 'unsigned', reviewId: 'rv_9' });
    expect(by.renewals).toEqual({ kind: 'unknown', reason: 'timed_out' });
    expect(by['underwriting-notes']).toEqual({ kind: 'none' });
    expect(got.flags).toEqual({ signoff: true, recordingOn: true, agentsMayBeMissing: false, lookbackDays: 30 });
    expect(got.signoffAsOf).toBe('2026-12-06T14:59:00.000Z');
    expect(got.signoffComplete).toBe(false);
    // A reason this build doesn't know is kept: it still reads Review required.
    expect(signoffOf(reply({ 'claims-intake': required(['prompt_changed']) }))).toMatchObject({ state: 'review_required', reviewRequired: ['prompt_changed'] });
  });

  it('Known no review: Not signed off. Old engine: Unknown. Malformed summary: Unknown, page still loads', () => {
    // claims-intake has one setting not set up in the sample; underwriting-notes too. Use a clean row to see rule 6.
    const clean = (r: ReturnType<typeof reply>) => ({ ...r, agents: { ...r.agents, items: r.agents.items.map((a) => ({ ...a, rows: { ...a.rows, passed: 8, notPassed: 0, notSetUp: 0, incomplete: 0 }, notPassed: [], notSetUp: [], state: 'live' })) } });
    expect(statusOf(clean(reply({})))).toBe('not_signed_off');
    expect(statusOf(clean(reply({ 'claims-intake': signed() })))).toBe('passing');

    // An engine before the summary: signoff null, stages.signoff false. Every agent Unknown; everything else as today.
    const old = sampleStatus();
    const read = readPackStatus(old)!;
    expect(read.flags.signoff).toBe(false);
    expect(read.signoffComplete).toBe(false);
    expect(read.signoffAsOf).toBeNull();
    expect(read.agents.items.every((a) => a.signoff === null)).toBe(true);
    expect(fleetStandings(read, NOW).every((x) => x.standing.status === 'unknown')).toBe(true);
    expect(read.checks).toEqual(old.checks);
    expect(read.agents.items.map((a) => a.rows)).toEqual(old.agents.items.map((a) => a.rows));
    // stages.signoff false with a summary-looking field: still an old engine, never green.
    const half = clean(reply({ 'claims-intake': signed() }, { stages: { configuration: true, practice: false, signoff: false, changes: false } }));
    expect(signoffOf(half)).toBeNull();
    expect(statusOf(half)).toBe('unknown');
    for (const stages of [undefined, null, 'yes', { signoff: 'true' }, { signoff: 1 }]) expect(statusOf(clean(reply({ 'claims-intake': signed() }, { stages })))).toBe('unknown');

    // One agent's answer is malformed: that agent is Unknown, the rest read, and the reply still loads.
    const bad = clean(reply({ 'claims-intake': { kind: 'signed' }, 'policy-service': signed({ signedAgentId: 'policy-service' }) }));
    expect(signoffOf(bad)).toEqual({ kind: 'unknown', reason: 'unreadable' });
    expect(statusOf(bad)).toBe('unknown');

    // "With exceptions" that lists none, or exceptions on a plain approval: not a shape the engine sends, so Unknown.
    const none = clean(reply({ 'claims-intake': signed({ outcome: 'approved_with_exceptions', state: 'approved_with_exceptions', exceptions: [] }) }));
    expect(signoffOf(none)).toEqual({ kind: 'unknown', reason: 'unreadable' });
    expect(statusOf(none)).toBe('unknown');
    const stray = clean(reply({ 'claims-intake': signed({ outcome: 'approved', state: 'approved', exceptions: [{ rowId: 'ins.named', endsOn: '2027-01-31' }] }) }));
    expect(signoffOf(stray)).toEqual({ kind: 'unknown', reason: 'unreadable' });
    expect(statusOf(bad, 'policy-service')).toBe('passing');
    expect(readPackStatus(bad)!.signoffComplete).toBe(false);
  });

  it('every field of a signed answer is checked: a bad one makes that agent Unknown', () => {
    const good = signed({ exceptions: [{ rowId: 'ins.send', endsOn: '2027-01-15' }], outcome: 'approved_with_exceptions', state: 'approved_with_exceptions' });
    expect(signoffOf(reply({ 'claims-intake': good }))).toEqual(good);
    const bads: unknown[] = [
      null, undefined, 'signed', [], {}, { kind: 'approved' }, { kind: 'unsigned' }, { kind: 'unsigned', reviewId: '' },
      { kind: 'unknown' }, { kind: 'unknown', reason: 'busy' },
      { ...good, reviewId: 7 }, { ...good, signoffId: '' }, { ...good, signedAgentId: 3 }, { ...good, signedAgentId: undefined }, { ...good, packId: null },
      { ...good, packVersion: '1' }, { ...good, packVersion: 1.5 },
      { ...good, outcome: 'passed' }, { ...good, state: 'not_signed_off' }, { ...good, state: 'approved' },
      { ...good, reviewRequired: null }, { ...good, reviewRequired: ['settings_changed'] }, { ...good, state: 'review_required', reviewRequired: [] }, { ...good, state: 'review_required', reviewRequired: [4] },
      { ...good, signedAt: 'last week' }, { ...good, signer: null }, { ...good, role: 'admin' },
      { ...good, exceptions: null }, { ...good, exceptions: [{ rowId: 'ins.send' }] }, { ...good, exceptions: [{ rowId: '', endsOn: '2027-01-15' }] },
      { ...good, exceptions: [{ rowId: 'ins.send', endsOn: '2027-13-01' }] }, { ...good, exceptions: [{ rowId: 'ins.send', endsOn: '2027-02-30' }] },
      { ...good, exceptions: [{ rowId: 'ins.send', endsOn: '2027-01-15T00:00:00.000Z' }] }, { ...good, exceptions: [{ rowId: 'ins.send', endsOn: 20270115 }] },
      { ...good, exceptions: Array.from({ length: 51 }, () => ({ rowId: 'ins.send', endsOn: '2027-01-15' })) },
      { ...good, evidence: null }, { ...good, evidence: { practice: good.evidence.practice } },
      { ...good, evidence: { ...good.evidence, statements: { confirmed: 2, total: 1 } } }, { ...good, evidence: { ...good.evidence, statements: { confirmed: 0, total: 0 } } },
      { ...good, evidence: { ...good.evidence, statements: { confirmed: '1', total: 1 } } }, { ...good, evidence: { ...good.evidence, statements: { confirmed: -1, total: 1 } } },
      { ...good, baselineSource: 'sandbox' }, { ...good, changed: undefined }, { ...good, changed: { bogus: true } }, { ...good, changed: { ...CLEAN, toolsCompared: 'yes' } },
    ];
    for (const bad of bads) {
      const r = reply({ 'claims-intake': bad });
      expect(signoffOf(r), JSON.stringify(bad)).toEqual({ kind: 'unknown', reason: 'unreadable' });
      expect(statusOf(r)).toBe('unknown');
      expect(readPackStatus(r)!.signoffComplete).toBe(false);
    }
  });

  it('Practice evidence empty, missing a row, or with an unknown status: that agent Unknown, never Passing', () => {
    const practice = signed().evidence.practice;
    const lists: unknown[] = [
      [], practice.slice(1), [...practice, { rowId: 'ins.extra', status: 'passed' }], [...practice.slice(1), { rowId: 'ins.extra', status: 'passed' }],
      [...practice.slice(1), practice[1]], practice.map((p, i) => (i === 0 ? { ...p, status: 'done' } : p)), practice.map((p, i) => (i === 0 ? { rowId: p.rowId } : p)),
      practice.map((p, i) => (i === 0 ? { ...p, rowId: 5 } : p)), 'all', null,
    ];
    for (const list of lists) {
      const r = reply({ 'claims-intake': signed({ evidence: { practice: list as never, statements: { confirmed: 1, total: 1 } } }) });
      expect(signoffOf(r), JSON.stringify(list)).toEqual({ kind: 'unknown', reason: 'unreadable' });
      expect(statusOf(r)).toBe('unknown');
    }
    // The pack's rows in another order are the same rows.
    expect(signoffOf(reply({ 'claims-intake': signed({ evidence: { practice: [...practice].reverse(), statements: { confirmed: 1, total: 1 } } }) }))).toMatchObject({ kind: 'signed' });
  });

  it('Summary timed out for some agents: those Unknown, one with a settings change stays Needs review, and the count line says so', () => {
    const r = reply({
      'claims-intake': { kind: 'unknown', reason: 'timed_out' }, renewals: { kind: 'unknown', reason: 'timed_out' },
      'policy-service': required(['settings_changed'], { signedAgentId: 'policy-service' }),
    }, { signoffComplete: false });
    const read = readPackStatus(r)!;
    const rows = fleetStandings(read, NOW);
    const by = Object.fromEntries(rows.map((x) => [x.agent.agentId, x.standing.status]));
    expect(by['claims-intake']).toBe('unknown');
    expect(by.renewals).toBe('unknown');
    // policy-service has one setting not set up in the sample: clear it to see the review state.
    expect(agentStanding({ ...read.agents.items.find((a) => a.agentId === 'policy-service')!, rows: { available: 8, passed: 8, notPassed: 0, notSetUp: 0, incomplete: 0, later: 6 }, notSetUp: [] }, standingContext(read, NOW)).status).toBe('needs_review');
    // Agents that didn't need the read keep their answer.
    expect(read.agents.items.find((a) => a.agentId === 'underwriting-notes')!.signoff).toEqual({ kind: 'none' });
    expect(countLine(read, rows).notes).toEqual([SIGNOFFS_UNREAD]);
    // signoffComplete missing or not true/false is never read as complete.
    for (const signoffComplete of [undefined, 'true', 1, null]) expect(readPackStatus(reply({}, { signoffComplete }))!.signoffComplete).toBe(false);
    expect(readPackStatus(reply({}))!.signoffComplete).toBe(true);
    expect(readPackStatus(reply({}, { signoffAsOf: 'now' }))!.signoffAsOf).toBeNull();
  });

  it('A summary read throws: every agent Unknown, the page still loads, rows and counts shown', () => {
    const st = sampleStatus();
    const r = reply(Object.fromEntries(st.agents.items.map((a) => [a.agentId, { kind: 'unknown', reason: 'error' }])), { signoffComplete: false });
    const read = readPackStatus(r)!;
    const rows = fleetStandings(read, NOW);
    expect(rows.every((x) => x.standing.status === 'unknown')).toBe(true);
    expect(read.agents.items.map((a) => a.rows)).toEqual(st.agents.items.map((a) => a.rows));
    expect(read.questions).toEqual(st.questions);
    expect(countLine(read, rows)).toEqual({ evaluated: 6, parts: [{ status: 'unknown', label: 'Unknown', count: 6 }], notes: [SIGNOFFS_UNREAD] });
  });

  it('Unknown status with a failing setting: the Review column’s data still shows it', () => {
    const read = readPackStatus(reply({ 'agent-7f3': { kind: 'unknown', reason: 'error' } }, { signoffComplete: false }))!;
    const a = read.agents.items.find((x) => x.agentId === 'agent-7f3')!;
    expect(agentStanding(a, standingContext(read, NOW)).status).toBe('unknown');
    expect(a.rows.notPassed).toBe(2);
    expect(a.notPassed).toEqual(['ins.named', 'ins.tools_blocked']);
    expect(scoreGap(a)).toBe('2 didn’t pass · 1 not set up');
  });

  it('An agent with no display name: only that agent is Failing', () => {
    const st = sampleStatus();
    const items = st.agents.items.map((a) => ({
      ...a, state: 'live', notSetUp: [], notPassed: a.agentId === 'agent-7f3' ? ['ins.named'] : [],
      rows: { ...a.rows, passed: a.agentId === 'agent-7f3' ? 7 : 8, notPassed: a.agentId === 'agent-7f3' ? 1 : 0, notSetUp: 0, incomplete: 0 },
      signoff: signed({ signedAgentId: a.agentId }),
    }));
    const rows = fleetStandings(readPackStatus({ ...reply({}), agents: { ...st.agents, items } })!, NOW);
    expect(rows.map((x) => [x.agent.agentId, x.standing.status])).toEqual([
      ['agent-7f3', 'failing'], ['claims-intake', 'passing'], ['policy-service', 'passing'], ['quote-assist', 'passing'], ['renewals', 'passing'], ['underwriting-notes', 'passing'],
    ]);
  });

  it('A reply missing scope.recordingOn: no agent Passing. The list flags, missing or the wrong type, read as "may be missing"', () => {
    const st = sampleStatus();
    const allSigned = (scope: Record<string, unknown>) => {
      const items = st.agents.items.map((a) => ({ ...a, state: 'live', notSetUp: [], notPassed: [], rows: { ...a.rows, passed: 8, notPassed: 0, notSetUp: 0, incomplete: 0 }, signoff: signed({ signedAgentId: a.agentId }) }));
      return readPackStatus({ ...reply({}), scope, agents: { ...st.agents, items } })!;
    };
    expect(fleetStandings(allSigned(st.scope), NOW).every((x) => x.standing.status === 'passing')).toBe(true);
    const { recordingOn: _r, ...noRecording } = st.scope;
    for (const scope of [noRecording, { ...st.scope, recordingOn: 'true' }, { ...st.scope, recordingOn: 1 }, { ...st.scope, recordingOn: null }]) {
      const read = allSigned(scope);
      expect(read.flags.recordingOn).toBeNull();
      const rows = fleetStandings(read, NOW);
      expect(rows.every((x) => x.standing.status === 'not_checked' && x.standing.reason === 'Call recording couldn’t be read')).toBe(true);
    }
    expect(fleetStandings(allSigned({ ...st.scope, recordingOn: false }), NOW).every((x) => x.standing.status === 'needs_review')).toBe(true);

    const { scanLimitHit: _l, ...noLimit } = st.scope;
    const { scanTimedOut: _t, ...noTimeout } = st.scope;
    for (const scope of [noLimit, noTimeout, { ...st.scope, scanLimitHit: 'false' }, { ...st.scope, scanTimedOut: 0 }, { ...st.scope, scanLimitHit: true }, { ...st.scope, scanTimedOut: true }, { ...st.scope, gapsFound: true }]) {
      const read = allSigned(scope);
      expect(read.flags.agentsMayBeMissing).toBe(true);
      // About the list, not one agent: nobody's status changes.
      const rows = fleetStandings(read, NOW);
      expect(rows.every((x) => x.standing.status === 'passing')).toBe(true);
      expect(countLine(read, rows).notes).toEqual([AGENTS_MAY_BE_MISSING]);
    }
    expect(allSigned({ ...st.scope, window: { days: 'thirty' } }).flags.lookbackDays).toBeNull();
    const { window: _w, ...noWindow } = st.scope;
    expect(allSigned(noWindow).flags.lookbackDays).toBeNull();
  });

  it('A call with no agent id in the fleet: the other agents’ status is unchanged; the count line says some agents may not be counted', () => {
    const signoffs = { 'claims-intake': signed(), renewals: { kind: 'unsigned', reviewId: 'rv_4' } };
    const whole = readPackStatus(reply(signoffs))!;
    const st = sampleStatus();
    const gaps = readPackStatus({ ...reply(signoffs), scope: { ...st.scope, unnamedCalls: 3, gapsFound: true } })!;
    const a = fleetStandings(whole, NOW);
    const b = fleetStandings(gaps, NOW);
    expect(b.map((x) => [x.agent.agentId, x.standing])).toEqual(a.map((x) => [x.agent.agentId, x.standing]));
    expect(countLine(whole, a).notes).toEqual([]);
    expect(countLine(gaps, b).notes).toEqual([AGENTS_MAY_BE_MISSING]);
  });

  it('More than 50 reviews in a fleet, or two reviews on one agent: the status comes from the agent’s own answer, never a list of reviews', () => {
    const st = sampleStatus();
    const ids = Array.from({ length: 60 }, (_, i) => `agent-${String(i).padStart(2, '0')}`);
    const items = ids.map((agentId, i) => ({
      ...st.agents.items[1], agentId, name: `Agent ${i}`, state: 'live', notSetUp: [], notPassed: [], rows: { available: 8, passed: 8, notPassed: 0, notSetUp: 0, incomplete: 0, later: 6 },
      // The engine picked the review with the newest sign-off for each agent; its id says nothing about which is newer.
      signoff: signed({ signedAgentId: agentId, reviewId: `rv_${100 - i}`, signoffId: `so_${i}` }),
    }));
    const read = readPackStatus({ ...reply({}), agents: { total: 60, sort: 'attention_then_id', items } })!;
    const rows = fleetStandings(read, NOW);
    expect(rows).toHaveLength(60);
    expect(rows.every((x) => x.standing.status === 'passing')).toBe(true);
    expect(read.agents.items[59].signoff).toMatchObject({ reviewId: 'rv_41', signoffId: 'so_59' });
    expect(standingCounts(rows).passing).toBe(60);
  });

  it('row ids that aren’t a list of text read as none, so nothing is covered by guesswork', () => {
    const st = sampleStatus();
    const items = st.agents.items.map((a) => ({ ...a, notPassed: 'ins.named', notSetUp: [1, 2], signoff: { kind: 'none' } }));
    const read = readPackStatus({ ...reply({}), agents: { ...st.agents, items } })!;
    expect(read.agents.items.every((a) => a.notPassed.length === 0 && a.notSetUp.length === 0)).toBe(true);
    // The counts still say what failed.
    expect(fleetStandings(read, NOW).find((x) => x.agent.agentId === 'agent-7f3')!.standing).toEqual({ status: 'failing', reason: '2 settings didn’t pass', rule: 2 });
  });
});

describe('asking for the summary', () => {
  const fetchMock = vi.fn();
  const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(sampleStatus()), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  });

  it('pack_status without include_signoff: the same request as today', async () => {
    await packStatus('sample-fleet', 'insurance', { ineligibleContacts: ['a1'] }, 'k');
    expect(sent()).toEqual({ action: 'pack_status', fleet_id: 'sample-fleet', pack_id: 'insurance', ineligible_contacts: ['a1'] });
    await packStatus('sample-fleet', 'insurance', { agentId: 'renewals', includeSignoff: false }, 'k');
    expect(sent(1)).toEqual({ action: 'pack_status', fleet_id: 'sample-fleet', pack_id: 'insurance', agent_id: 'renewals' });
  });

  it('with includeSignoff it sends include_signoff: true, and an older engine’s reply still reads, every agent Unknown', async () => {
    const got = await packStatus('sample-fleet', 'insurance', { includeSignoff: true }, 'k');
    expect(sent()).toEqual({ action: 'pack_status', fleet_id: 'sample-fleet', pack_id: 'insurance', include_signoff: true });
    expect(fleetStandings(got, NOW).every((x) => x.standing.status === 'unknown')).toBe(true);
  });
});

// ── The count line, the sort and the filter ────────────────────────────────

describe('counts, order and filter', () => {
  const st = (status: Standing, agentId: string) => ({ agent: agent({ agentId }), standing: { status, reason: null, rule: 8 as const } });
  const rows = [st('passing', 'b'), st('failing', 'z'), st('needs_review', 'c'), st('failing', 'a'), st('needs_setup', 'd'), st('needs_setup', 'e'), st('needs_setup', 'f'), st('unknown', 'g'),
    st('not_checked', 'h'), st('not_signed_off', 'i'), st('passing_with_exceptions', 'j'), st('passing', 'a2')];

  it('sorts Failing, Needs setup, Needs review, Unknown, Not checked, Not signed off, Passing with exceptions, Passing, then by id', () => {
    expect(STANDING_ORDER).toEqual(['failing', 'needs_setup', 'needs_review', 'unknown', 'not_checked', 'not_signed_off', 'passing_with_exceptions', 'passing']);
    expect([...rows].sort(compareStanding).map((r) => r.agent.agentId)).toEqual(['a', 'z', 'd', 'e', 'f', 'c', 'g', 'h', 'i', 'j', 'a2', 'b']);
  });

  it('counts every evaluated agent by status', () => {
    expect(standingCounts(rows)).toEqual({ failing: 2, needs_setup: 3, needs_review: 1, unknown: 1, not_checked: 1, not_signed_off: 1, passing_with_exceptions: 1, passing: 2 });
    expect(standingCounts([])).toEqual({ failing: 0, needs_setup: 0, needs_review: 0, unknown: 0, not_checked: 0, not_signed_off: 0, passing_with_exceptions: 0, passing: 0 });
  });

  it('the count line names only the statuses that have agents, and says what may be missing', () => {
    const six = [st('failing', 'a'), st('failing', 'b'), st('needs_review', 'c'), st('needs_setup', 'd'), st('needs_setup', 'e'), st('needs_setup', 'f')];
    const flags = { signoff: true, recordingOn: true, agentsMayBeMissing: false, lookbackDays: 30 };
    expect(countLine({ flags, signoffComplete: true }, six)).toEqual({
      evaluated: 6,
      parts: [{ status: 'failing', label: 'Failing', count: 2 }, { status: 'needs_setup', label: 'Needs setup', count: 3 }, { status: 'needs_review', label: 'Needs review', count: 1 }],
      notes: [],
    });
    expect(countLine({ flags: { ...flags, agentsMayBeMissing: true }, signoffComplete: false }, six).notes).toEqual(['Some agents may not be counted.', 'Some sign-offs couldn’t be read.']);
    expect(countLine({ flags, signoffComplete: true }, [])).toEqual({ evaluated: 0, parts: [], notes: [] });
  });

  it('each word filters the table; no word picked shows every row', () => {
    expect(rows.filter(standingFilter('needs_setup')).map((r) => r.agent.agentId)).toEqual(['d', 'e', 'f']);
    expect(rows.filter(standingFilter('passing')).map((r) => r.agent.agentId)).toEqual(['b', 'a2']);
    expect(rows.filter(standingFilter(null))).toHaveLength(rows.length);
    for (const s of STANDING_ORDER) expect(rows.filter(standingFilter(s))).toHaveLength(standingCounts(rows)[s]);
  });

  it('fleetStandings gives every evaluated agent a status, in the table’s order', () => {
    const read = readPackStatus(reply({ 'claims-intake': signed(), renewals: { kind: 'unknown', reason: 'timed_out' } }, { signoffComplete: false }))!;
    const got = fleetStandings(read, NOW).map((x) => [x.agent.agentId, x.standing.status, x.standing.reason]);
    expect(got).toEqual([
      ['agent-7f3', 'failing', '2 settings didn’t pass'],
      ['claims-intake', 'needs_setup', '1 setting not set up'],
      ['policy-service', 'needs_setup', '1 setting not set up'],
      ['quote-assist', 'needs_setup', '1 setting not set up'],
      ['underwriting-notes', 'needs_setup', '1 setting not set up'],
      ['renewals', 'unknown', 'Sign-off couldn’t be read'],
    ]);
    expect(standingContext(read, NOW)).toEqual({ pack: { id: 'insurance', version: 1 }, recordingOn: true, lookbackDays: 30, today: '2026-12-06' });
  });
});

describe('the reason under the status word (dashboard polish spec §5.3)', () => {
  const shown = (a: PackAgentItem) => shownReason({ agent: a, standing: of(a) });

  it('drops the settings count when the Review column beside it says the same number', () => {
    const failing = agent({ failing: ['ins.send', 'ins.named'] });
    expect(of(failing).reason).toBe('2 settings didn’t pass');
    expect(shown(failing)).toBeNull();
    const unset = agent({ unset: ['ins.send'] });
    expect(of(unset).reason).toBe('1 setting not set up');
    expect(shown(unset)).toBeNull();
  });

  it('keeps the count when a live exception covers some rows, so it differs from the Review column', () => {
    const live = [{ rowId: 'ins.send', endsOn: '2027-01-15' }];
    const failing = agent({ failing: ['ins.send', 'ins.named'], signoff: withExceptions(live) });
    expect(failing.rows.notPassed).toBe(2);
    expect(shown(failing)).toBe('1 setting didn’t pass');
    const unset = agent({ unset: ['ins.send', 'ins.models'], signoff: withExceptions(live) });
    expect(unset.rows.notSetUp).toBe(2);
    expect(shown(unset)).toBe('1 setting not set up');
  });

  it('keeps every other reason, and none that only repeats the word', () => {
    const lapsed = agent({ failing: ['ins.send'], signoff: withExceptions([{ rowId: 'ins.send', endsOn: '2026-12-03' }]) });
    expect(shown(lapsed)).toBe('Exception expired Dec 3');
    expect(shown(agent({ signoff: signed({ outcome: 'not_approved', state: 'not_approved' }) }))).toBe(STANDING_REASON.notApproved);
    expect(shown(agent({ incomplete: 1 }))).toBe('1 setting not checked');
    expect(shown(agent({ signoff: null }))).toBe(STANDING_REASON.signoffUnread);
    // "Not signed off" under "Not signed off" says nothing new; Passing has no reason.
    expect(shown(agent())).toBeNull();
    expect(shown(agent({ signoff: signed() }))).toBeNull();
  });
});

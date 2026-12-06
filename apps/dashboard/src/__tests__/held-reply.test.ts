// Hold for approval: the words and rules the Resume dialog, the agent page's
// banner, Recent activity and the Controls editor use (spec Rev 7.1 §4, §5.6).
import { describe, expect, it } from 'vitest';
import { afterConflict, approveLabel, asksForHeldCall, changedNote, cleanToolName, heldBannerLine, pausedByRule, untilWords, visibleText } from '@/lib/held-reply';
import { activityRow } from '@/lib/home';
import { canResumeApprove, changeResponse, chooseAction, chooseMode, draftChanges, draftFrom, setResumeApproves } from '@/lib/controls-view';
import type { GovernanceRule } from '@/lib/whiteroom/types';
import { isFolded } from '@whiteroom/ui';

const PAUSE = { state: 'paused' as const, by: 'rule:r1', reason: null, at: '2026-12-06T10:00:00Z' };
const STOP = { state: 'stopped' as const, by: 'u1', reason: null, at: '2026-12-06T10:05:00Z' };
const rule = (over: Partial<GovernanceRule> = {}): GovernanceRule => ({
  id: 'r1', fleetId: 'f1', ruleType: 'tool_list', params: { blockedTools: ['approve_payment'], resumeApproves: true }, mode: 'enforce', response: 'pause',
  appliesTo: 'all', version: 1, ...over,
} as GovernanceRule);

describe('tool names and arguments', () => {
  it('strips control and bidirectional characters from a tool name and says when it did', () => {
    expect(cleanToolName('approve_payment')).toEqual({ text: 'approve_payment', changed: false });
    expect(cleanToolName('approve‮_payment​\u0007')).toEqual({ text: 'approve_payment', changed: true });
  });

  it('writes hidden characters out in arguments, keeping every other character, line breaks and tabs', () => {
    expect(visibleText('{\n\t"to": "<b>acct</b>"\n}')).toBe('{\n\t"to": "<b>acct</b>"\n}');
    expect(visibleText('"a‮b​c\r"')).toBe('"a\\u202eb\\u200bc\\u000d"');
  });

  it('names the tool on the Approve button for one call only', () => {
    expect(approveLabel([{ name: 'approve_payment' }])).toBe('Approve approve_payment and resume');
    expect(approveLabel([{ name: 'a' }, { name: 'b' }])).toBe('Approve and resume');
  });

  it('folds a value over 20 lines, and not one of 20', () => {
    expect(isFolded(Array(20).fill('x').join('\n'))).toBe(false);
    expect(isFolded(Array(21).fill('x').join('\n'))).toBe(true);
  });
});

describe('when Resume asks for the held call', () => {
  const kept = { heldAt: '2026-12-06T10:00:00Z', expiresAt: '2026-12-07T10:00:00Z', approved: false };
  it('asks only where the engine supports it and an unapproved call is kept on a pause', () => {
    expect(asksForHeldCall({ hold: PAUSE, heldReplies: 'supported', heldReply: kept })).toBe(true);
    // An older engine, the gate closed, nothing kept, a Stop, an approved call: plain Resume.
    expect(asksForHeldCall({ hold: PAUSE })).toBe(false);
    expect(asksForHeldCall({ hold: PAUSE, heldReplies: 'unsupported', heldReply: kept })).toBe(false);
    expect(asksForHeldCall({ hold: PAUSE, heldReplies: 'supported', heldReply: null })).toBe(false);
    expect(asksForHeldCall({ hold: STOP, heldReplies: 'supported', heldReply: kept })).toBe(false);
    expect(asksForHeldCall({ hold: PAUSE, heldReplies: 'supported', heldReply: { ...kept, approved: true } })).toBe(false);
  });

  it('knows a rule’s pause from any other hold', () => {
    expect(pausedByRule(PAUSE)).toBe(true);
    expect(pausedByRule({ ...PAUSE, by: 'u1' })).toBe(false);
    expect(pausedByRule({ ...STOP, by: 'rule:r1' })).toBe(false);
    expect(pausedByRule(null)).toBe(false);
  });
});

describe('the agent page banner', () => {
  const now = Date.parse('2026-12-06T15:00:00Z');
  it('says until when a call is held, with the day when it isn’t today', () => {
    const at = new Date(now + 24 * 3600_000).toISOString();
    expect(untilWords(new Date(now + 60_000).toISOString(), now)).not.toMatch(/tomorrow| on /);
    expect(untilWords(at, now)).toMatch(/^\d{1,2}:\d{2} [ap]m tomorrow$/);
    expect(untilWords(new Date(now + 3 * 24 * 3600_000).toISOString(), now)).toMatch(/^\d{1,2}:\d{2} [ap]m on Dec \d+$/);
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'supported', heldReply: { heldAt: '', expiresAt: at, approved: false } }, null, now))
      .toBe(` · holding a call for approval until ${untilWords(at, now)}`);
  });

  it('says the call can’t be approved when the pausing rule has the option and nothing was kept', () => {
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'supported', heldReply: null }, [rule()], now)).toBe(' · this call can’t be approved, so Resume won’t let it through.');
  });

  it('adds nothing for a rule without the option, another rule’s pause, a Stop, or an engine that doesn’t report the feature', () => {
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'supported', heldReply: null }, [rule({ params: { blockedTools: ['x'] } })], now)).toBe('');
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'supported', heldReply: null }, [rule({ id: 'r2' })], now)).toBe('');
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'supported', heldReply: null }, null, now)).toBe('');
    expect(heldBannerLine({ hold: STOP, heldReplies: 'supported', heldReply: null }, [rule()], now)).toBe('');
    expect(heldBannerLine({ hold: PAUSE }, [rule()], now)).toBe('');
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'unsupported', heldReply: null }, [rule()], now)).toBe('');
    // A kept call's times with support off (the gate closed since): still nothing.
    expect(heldBannerLine({ hold: PAUSE, heldReplies: 'unsupported', heldReply: { heldAt: '', expiresAt: new Date(now + 3600_000).toISOString(), approved: false } }, [rule()], now)).toBe('');
  });
});

describe('after a refused approval (the Results table)', () => {
  it('gives each reason its words', () => {
    expect(changedNote('call')).toBe('This call changed. Check it again.');
    expect(changedNote('rules')).toBe('A rule changed since this call was held.');
    expect(changedNote('run')).toBe('The agent’s task changed.');
    expect(changedNote('hold')).toBe('The agent’s hold changed.');
  });

  it('asks "Resume anyway?" while still paused', () => {
    expect(afterConflict('claims-intake', { reason: 'gone', resumed: false }, PAUSE)).toEqual({ kind: 'plain', note: 'The held call is gone. Resume anyway?' });
    expect(afterConflict('claims-intake', { reason: 'changed', why: 'rules', resumed: false }, PAUSE)).toEqual({ kind: 'plain', note: 'A rule changed since this call was held. Resume anyway?' });
    expect(afterConflict('claims-intake', { reason: 'changed', why: 'run', resumed: false }, PAUSE)).toEqual({ kind: 'plain', note: 'The agent’s task changed. Resume anyway?' });
    expect(afterConflict('claims-intake', { reason: 'changed', why: 'hold', resumed: false }, PAUSE)).toEqual({ kind: 'plain', note: 'The agent’s hold changed. Resume anyway?' });
  });

  it('closes when the agent was stopped, resumed or the call already went out', () => {
    expect(afterConflict('claims-intake', { reason: 'gone', resumed: false }, STOP)).toEqual({ kind: 'close', message: 'claims-intake was stopped.' });
    expect(afterConflict('claims-intake', { reason: 'changed', why: 'hold', resumed: false }, STOP)).toEqual({ kind: 'close', message: 'claims-intake was stopped.' });
    expect(afterConflict('claims-intake', { reason: 'gone', disposition: 'used', resumed: false }, null)).toEqual({ kind: 'close', message: 'Already released.' });
    // Not held, and the call wasn't used: someone resumed without it. Never "released".
    expect(afterConflict('claims-intake', { reason: 'gone', disposition: 'dropped', resumed: false }, null)).toEqual({ kind: 'close', message: 'Someone already resumed claims-intake.' });
    expect(afterConflict('claims-intake', { reason: 'already_resumed', resumed: false }, null)).toEqual({ kind: 'close', message: 'Someone already resumed claims-intake.' });
    expect(afterConflict('claims-intake', { reason: 'changed', why: 'after', resumed: true }, null)).toEqual({ kind: 'close', message: 'Resumed; the held call was withdrawn.' });
  });
});

describe('Recent activity', () => {
  const said = (type: string) => activityRow({ type, agentId: 'claims-intake', timestamp: '2026-12-06T10:00:00Z' } as never, Date.now(), { agentShown: true }).text;
  it('labels the held-call events, and never says a reply was released', () => {
    expect(said('held_call_claimed')).toBe('Approved reply claimed');
    expect(said('held_call_withheld')).toBe('Approval withdrawn before delivery');
    expect(said('held_call_unused')).toBe("Approved call wasn't used");
    expect(said('held_call_expired')).toBe('Held call expired');
    expect(said('held_call_dropped')).toBe('Held call dropped');
    for (const t of ['held_call_claimed', 'held_call_withheld', 'held_call_unused', 'held_call_expired', 'held_call_dropped']) expect(said(t)).not.toMatch(/released/i);
  });
});

describe('the Controls option', () => {
  it('is for a Tool list rule on Enforce · Pause the agent only', () => {
    expect(canResumeApprove({ ruleType: 'tool_list', mode: 'enforce', response: 'pause' })).toBe(true);
    expect(canResumeApprove({ ruleType: 'tool_list', mode: 'watch', response: 'pause' })).toBe(false);
    expect(canResumeApprove({ ruleType: 'tool_list', mode: 'enforce', response: 'block' })).toBe(false);
    expect(canResumeApprove({ ruleType: 'tool_list', mode: 'enforce', response: 'stop' })).toBe(false);
    expect(canResumeApprove({ ruleType: 'keyword', mode: 'enforce', response: 'pause' })).toBe(false);
  });

  it('saves resumeApproves: true when ticked and leaves it out when cleared', () => {
    const saved = rule({ params: { blockedTools: ['approve_payment'] } });
    const on = setResumeApproves(draftFrom(saved), true);
    expect(draftChanges(on, saved)).toEqual({ params: { blockedTools: ['approve_payment'], resumeApproves: true } });
    expect(draftChanges(setResumeApproves(on, false), saved)).toBeNull();
    expect(draftChanges(setResumeApproves(draftFrom(rule()), false), rule())).toEqual({ params: { blockedTools: ['approve_payment'] } });
  });

  it('is cleared when the action moves off Pause or the mode off Enforce', () => {
    const d = draftFrom(rule());
    expect(chooseAction(d, 'block').params).toEqual({ blockedTools: ['approve_payment'] });
    expect(changeResponse(d, 'stop').params).toEqual({ blockedTools: ['approve_payment'] });
    expect(chooseMode(d, 'watch', rule()).params).toEqual({ blockedTools: ['approve_payment'] });
    expect(chooseMode(d, 'off', rule()).params).toEqual({ blockedTools: ['approve_payment'] });
    // Staying on Enforce · Pause keeps it; other rule types are untouched.
    expect(chooseAction(d, 'pause').params).toEqual({ blockedTools: ['approve_payment'], resumeApproves: true });
  });
});

// Hold for approval (spec Rev 7.1 §5.2): the client reads the engine's 409
// body (reason, why, disposition, hold) and its 503 as values, since
// failureOf keeps only the error and reason. Shapes are the engine's
// (held-reply-proxy.ts PreviewOk, Conflict, Unavailable, ApproveResult).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlDeniedError, heldReplyApprove, heldReplyGet, holdChanged, isAuthError, resumeAgent, WhiteRoomApiError } from '@/lib/whiteroom/client';

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sentBody = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body as string);

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

const HOLD = { state: 'paused', by: 'rule:r1', reason: 'approve_payment is on the list', at: '2026-12-06T10:00:00.000Z' };
const HELD = {
  approvalId: 'ap_1', holdVersion: 7, calls: [{ id: 'toolu_1', name: 'approve_payment', arguments: '{\n  "amount": 1200\n}' }], text: 'Paying the claim.',
  replyDigest: 'abc', heldAt: '2026-12-06T10:00:00.000Z', expiresAt: '2026-12-07T10:00:00.000Z',
};

describe('heldReplyGet', () => {
  it('returns the kept call and the hold, and sends the action with the fleet and agent', async () => {
    fetchMock.mockResolvedValue(json({ held: HELD, hold: HOLD }));
    expect(await heldReplyGet('f1', 'claims-intake', 'k')).toEqual({ kind: 'ok', held: HELD, hold: HOLD });
    expect(sentBody()).toEqual({ action: 'held_reply_get', fleet_id: 'f1', agent_id: 'claims-intake' });
    // Asked once: a read of decrypted content is never sent again on its own.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns nothing kept with the hold as it is, or with no hold', async () => {
    fetchMock.mockResolvedValue(json({ held: null, hold: HOLD }));
    expect(await heldReplyGet('f1', 'a', 'k')).toEqual({ kind: 'ok', held: null, hold: HOLD });
    fetchMock.mockResolvedValue(json({ held: null, hold: null }));
    expect(await heldReplyGet('f1', 'a', 'k')).toEqual({ kind: 'ok', held: null, hold: null });
  });

  it('reads a 503 as unavailable, with the engine’s words when it sent them', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Couldn’t check for a held call. Try again.', retryable: true }, 503));
    expect(await heldReplyGet('f1', 'a', 'k')).toEqual({ kind: 'unavailable', error: 'Couldn’t check for a held call. Try again.' });
    fetchMock.mockResolvedValue(new Response('<html>Service Unavailable</html>', { status: 503 }));
    expect(await heldReplyGet('f1', 'a', 'k')).toEqual({ kind: 'unavailable', error: null });
  });

  it('throws on any other non-2xx (an older engine’s 400 included) and on a reply it can’t read', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Unknown action.' }, 400));
    await expect(heldReplyGet('f1', 'a', 'k')).rejects.toMatchObject({ status: 400 });
    fetchMock.mockResolvedValue(json({ error: 'boom' }, 500));
    await expect(heldReplyGet('f1', 'a', 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
    for (const bad of [{}, { held: { ...HELD, calls: [] }, hold: HOLD }, { held: { ...HELD, calls: [{ id: 'x', name: 'y' }] }, hold: HOLD }, { held: { ...HELD, holdVersion: '7' }, hold: HOLD }, { held: HELD }]) {
      fetchMock.mockResolvedValue(json(bad));
      await expect(heldReplyGet('f1', 'a', 'k')).rejects.toThrow('Unexpected held_reply_get reply');
    }
  });

  it('tells the owner-only refusal and a rejected sign-in apart', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Only this fleet’s owner can change its controls and settings.', code: 'control_denied' }, 403));
    await expect(heldReplyGet('f1', 'a', 'k')).rejects.toBeInstanceOf(ControlDeniedError);
    fetchMock.mockResolvedValue(json({ error: 'Invalid token.' }, 401));
    expect(isAuthError(await heldReplyGet('f1', 'a', 'k').catch((e) => e))).toBe(true);
  });
});

describe('heldReplyApprove', () => {
  const approve = () => heldReplyApprove('f1', 'claims-intake', 'ap_1', 'abc', 'k');

  it('sends the approval id and the reply digest, and returns approved with the pickup time', async () => {
    fetchMock.mockResolvedValue(json({ success: true, disposition: 'approved', pickupBy: '2026-12-06T10:10:00.000Z' }));
    expect(await approve()).toEqual({ kind: 'approved', pickupBy: '2026-12-06T10:10:00.000Z' });
    expect(sentBody()).toEqual({ action: 'held_reply_approve', fleet_id: 'f1', agent_id: 'claims-intake', approval_id: 'ap_1', reply_digest: 'abc' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the 409 body: reason, why, disposition, hold and resumed', async () => {
    fetchMock.mockResolvedValue(json({ error: 'This call changed. Check it again.', reason: 'changed', why: 'call' }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'changed', why: 'call', resumed: false });
    fetchMock.mockResolvedValue(json({ error: 'A rule changed since this call was held.', reason: 'changed', why: 'rules', hold: HOLD }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'changed', why: 'rules', hold: HOLD, resumed: false });
    fetchMock.mockResolvedValue(json({ error: 'The held call is gone.', reason: 'gone', hold: { ...HOLD, state: 'stopped' }, disposition: 'dropped' }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'gone', disposition: 'dropped', hold: { ...HOLD, state: 'stopped' }, resumed: false });
    fetchMock.mockResolvedValue(json({ error: 'The held call is gone.', reason: 'gone', hold: null, disposition: 'used' }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'gone', disposition: 'used', hold: null, resumed: false });
    fetchMock.mockResolvedValue(json({ error: 'Someone already resumed this agent.', reason: 'already_resumed' }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'already_resumed', resumed: false });
    fetchMock.mockResolvedValue(json({ error: 'Resumed; the held call was withdrawn.', reason: 'changed', why: 'after', resumed: true, hold: null }, 409));
    expect(await approve()).toEqual({ kind: 'conflict', reason: 'changed', why: 'after', hold: null, resumed: true });
  });

  it('throws on a 409 that isn’t one of the engine’s reasons', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Conflict.', reason: 'stale' }, 409));
    await expect(approve()).rejects.toMatchObject({ status: 409 });
  });

  it('reads a 503 as unavailable and the BFF’s lost answer as unknown; never sends the approval again', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Couldn’t approve. Try again.', retryable: true }, 503));
    expect(await approve()).toEqual({ kind: 'unavailable', error: 'Couldn’t approve. Try again.' });
    fetchMock.mockResolvedValue(json({ error: 'Too many recent approvals for this agent. Try again later.', retryable: true }, 503));
    expect(await approve()).toEqual({ kind: 'unavailable', error: 'Too many recent approvals for this agent. Try again later.' });
    fetchMock.mockClear();
    fetchMock.mockResolvedValue(json({ error: 'outcome_unknown' }, 502));
    expect(await approve()).toEqual({ kind: 'unknown' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(json({ error: 'engine_unreachable', retryable: true }, 502));
    await expect(approve()).rejects.toMatchObject({ status: 502 });
  });

  it('throws on an older engine’s 400, so an approval never turns into a plain Resume', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Unknown action: held_reply_approve' }, 400));
    await expect(approve()).rejects.toMatchObject({ status: 400 });
    fetchMock.mockResolvedValue(json({ success: true, hold: null }));
    await expect(approve()).rejects.toThrow('Unexpected held_reply_approve reply');
  });
});

describe('resumeAgent', () => {
  it('sends expected_hold_version only when there is one, and the same body as before otherwise', async () => {
    fetchMock.mockImplementation(async () => json({ success: true, hold: null }));
    await resumeAgent('f1', 'a', 'k');
    expect(sentBody()).toEqual({ action: 'resume_agent', fleet_id: 'f1', agent_id: 'a' });
    await resumeAgent('f1', 'a', 'k', undefined);
    expect(sentBody()).toEqual({ action: 'resume_agent', fleet_id: 'f1', agent_id: 'a' });
    await resumeAgent('f1', 'a', 'k', null);
    expect(sentBody()).toEqual({ action: 'resume_agent', fleet_id: 'f1', agent_id: 'a' });
    await resumeAgent('f1', 'a', 'k', 7);
    expect(sentBody()).toEqual({ action: 'resume_agent', fleet_id: 'f1', agent_id: 'a', expected_hold_version: 7 });
  });

  it('marks the engine’s 409 changed, and nothing else, as a changed hold', async () => {
    fetchMock.mockResolvedValue(json({ error: "The agent's hold changed. Check it again.", reason: 'changed', why: 'hold', hold: HOLD }, 409));
    expect(holdChanged(await resumeAgent('f1', 'a', 'k', 7).catch((e) => e))).toBe(true);
    fetchMock.mockResolvedValue(json({ success: false, error: 'down' }, 503));
    expect(holdChanged(await resumeAgent('f1', 'a', 'k', 7).catch((e) => e))).toBe(false);
  });
});

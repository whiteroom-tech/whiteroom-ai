// @vitest-environment happy-dom
// Hold for approval: the Resume dialog in a DOM, with the engine mocked. One
// test per row of the spec's Results table (Rev 7.1 §4), plus what the dialog
// shows, the fold rule, the keyboard and focus rules, and that nothing of the
// held call is kept in the browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import './support/dialog';

const api = vi.hoisted(() => ({ get: vi.fn(), approve: vi.fn(), watch: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  heldReplyGet: api.get,
  heldReplyApprove: api.approve,
  checkWatch: api.watch,
}));

const { HeldResumeDialog } = await import('@/components/agent/HeldResumeDialog');
const { useHeldResume } = await import('@/components/agent/useHeldResume');
const { ControlDeniedError, WhiteRoomApiError } = await import('@/lib/whiteroom/client');

const PAUSE = { state: 'paused' as const, by: 'rule:r1', reason: null, at: '2026-12-06T10:00:00Z' };
const STOP = { state: 'stopped' as const, by: 'u2', reason: null, at: '2026-12-06T10:05:00Z' };
const held = (over: Record<string, unknown> = {}) => ({
  approvalId: 'ap_1', holdVersion: 7, calls: [{ id: 'toolu_1', name: 'approve_payment', arguments: '{\n  "amount": 1200,\n  "note": "<img src=x onerror=alert(1)>"\n}' }],
  text: 'Paying claim 4471 now.', replyDigest: 'd1', heldAt: '2026-12-06T10:00:00Z', expiresAt: '2026-12-07T10:00:00Z', ...over,
});
const LONG = Array.from({ length: 30 }, (_, i) => `  "line${i}": ${i}`).join(',\n');

const out = { plain: vi.fn(), closed: vi.fn(), failure: vi.fn() };
function Harness({ fleetId = 'f1' }: { fleetId?: string }) {
  const opener = useRef<HTMLButtonElement>(null);
  const r = useHeldResume({
    fleetId, agentId: 'claims-intake', authKey: 'k',
    resumePlain: out.plain, onClosed: out.closed, onFailure: out.failure, returnFocus: () => opener.current?.focus(),
  });
  return h('div', null, h('button', { ref: opener, id: 'opener', onClick: () => r.open(7) }, 'Resume'), h(HeldResumeDialog, r.dialog));
}

let el: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const dialog = () => el.querySelector('dialog') as HTMLDialogElement;
const button = (label: string) => [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const buttons = () => [...dialog().querySelectorAll('.wr-held__actions button')].map((b) => b.textContent);
const click = async (b: Element | undefined | null) => { expect(b, 'button').toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await flush(); };
const status = () => dialog().querySelector('[role="status"]')?.textContent ?? '';
const conflict = (c: Record<string, unknown>) => ({ kind: 'conflict', resumed: false, ...c });
async function start(props: { fleetId?: string } = {}) {
  await act(async () => { root.render(h(Harness, props)); });
  (el.querySelector('#opener') as HTMLButtonElement).focus();
  await click(el.querySelector('#opener'));
}

beforeEach(() => {
  api.get.mockReset(); api.approve.mockReset(); api.watch.mockReset().mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: PAUSE, holdVersion: 9 });
  out.plain.mockReset(); out.closed.mockReset(); out.failure.mockReset();
  localStorage.clear(); sessionStorage.clear();
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); });

describe('what the dialog shows', () => {
  it('says it is checking, then lists every call with its arguments as text, the model’s text folded, and three buttons', async () => {
    let answer: (v: unknown) => void = () => {};
    api.get.mockImplementation(() => new Promise((r) => { answer = r; }));
    await start();
    expect(dialog().open).toBe(true);
    expect(dialog().getAttribute('aria-labelledby')).toBe('held-resume-title');
    expect(dialog().querySelector('#held-resume-title')?.textContent).toBe('Resume claims-intake?');
    expect(dialog().textContent).toContain('Checking for a held call…');
    expect(buttons()).toEqual(['Cancel']);
    expect(button('Cancel')!.disabled).toBe(false);

    await act(async () => { answer({ kind: 'ok', held: held(), hold: PAUSE }); });
    await flush();
    expect(api.get).toHaveBeenCalledWith('f1', 'claims-intake', 'k');
    expect(dialog().textContent).toContain('It wanted to run:');
    const items = [...dialog().querySelectorAll('.wr-held__calls > li')];
    expect(items).toHaveLength(1);
    expect(items[0].querySelector('.wr-held__name')?.textContent).toBe('approve_payment');
    // Arguments are text in a <pre>, as sent: markup in a value is never an element.
    const pre = items[0].querySelector('pre')!;
    expect(pre.textContent).toBe('{\n  "amount": 1200,\n  "note": "<img src=x onerror=alert(1)>"\n}');
    expect(dialog().querySelector('img')).toBeNull();
    const said = dialog().querySelector('details')!;
    expect(said.querySelector('summary')?.textContent).toBe('What the agent said');
    expect(said.open).toBe(false);
    expect(said.querySelector('pre')?.textContent).toBe('Paying claim 4471 now.');
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Approve approve_payment and resume']);
    expect(button('Approve approve_payment and resume')!.disabled).toBe(false);
    expect(status()).toBe('');
  });

  it('shows every call, none folded away, and names no tool on Approve when there are several', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held({ calls: [{ id: 'a', name: 'approve_payment', arguments: '{}' }, { id: 'b', name: 'send_email', arguments: '{"to":"x"}' }], text: '' }), hold: PAUSE });
    await start();
    expect([...dialog().querySelectorAll('.wr-held__name')].map((n) => n.textContent)).toEqual(['approve_payment', 'send_email']);
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Approve and resume']);
    // No model text: nothing to fold.
    expect(dialog().querySelector('details')).toBeNull();
  });

  it('keeps Approve disabled until every folded argument has been opened', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held({ calls: [{ id: 'a', name: 'approve_payment', arguments: `{\n${LONG}\n}` }, { id: 'b', name: 'send_email', arguments: `{\n${LONG}\n}` }, { id: 'c', name: 'log', arguments: '{}' }] }), hold: PAUSE });
    await start();
    const approve = () => button('Approve and resume')!;
    const showAll = () => [...dialog().querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Show all');
    expect(showAll()).toHaveLength(2);
    expect(showAll()[0].getAttribute('aria-label')).toBe('Show all of approve_payment arguments');
    expect(approve().disabled).toBe(true);
    // Said beside the buttons, outside the part that scrolls, so a disabled Approve always has its reason in view.
    const hint = dialog().querySelector('.wr-held__hint')!;
    expect(hint.textContent).toBe('Open every argument to approve.');
    expect(hint.closest('.wr-held__body')).toBeNull();
    expect(hint.nextElementSibling).toBe(dialog().querySelector('.wr-held__actions'));
    expect(dialog().querySelector('pre')!.textContent).not.toContain('"line29"');
    // Resume without it and Cancel never wait on the fold.
    expect(button('Resume without it')!.disabled).toBe(false);
    await click(showAll()[0]);
    expect(dialog().querySelector('pre')!.textContent).toContain('"line29"');
    expect(approve().disabled).toBe(true);
    await click(showAll()[0]);
    expect(showAll()).toHaveLength(0);
    expect(approve().disabled).toBe(false);
    expect(dialog().textContent).not.toContain('Open every argument to approve.');
  });

  it('two calls sharing an id: opening one folded argument never unlocks Approve for the other', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held({ calls: [{ id: 'dup', name: 'approve_payment', arguments: `{\n${LONG}\n}` }, { id: 'dup', name: 'send_email', arguments: `{\n${LONG},\n  "last": 1\n}` }] }), hold: PAUSE });
    await start();
    const showAll = () => [...dialog().querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Show all');
    expect(dialog().querySelectorAll('.wr-held__calls > li')).toHaveLength(2);
    expect(showAll()).toHaveLength(2);
    await click(showAll()[0]);
    expect(showAll()).toHaveLength(1);
    expect(showAll()[0].getAttribute('aria-label')).toBe('Show all of send_email arguments');
    expect(button('Approve and resume')!.disabled).toBe(true);
    await click(showAll()[0]);
    expect(button('Approve and resume')!.disabled).toBe(false);
  });

  it('strips control and bidirectional characters from a tool name and says so beside it; writes them out in arguments', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held({ calls: [{ id: 'a', name: 'approve‮_payment', arguments: '{"to":"a‮b"}' }] }), hold: PAUSE });
    await start();
    const tool = dialog().querySelector('.wr-held__tool')!;
    expect(tool.querySelector('.wr-held__name')?.textContent).toBe('approve_payment');
    expect(tool.textContent).toContain('Hidden characters removed');
    expect(dialog().querySelector('pre')!.textContent).toBe('{"to":"a\\u202eb"}');
    expect(button('Approve approve_payment and resume')).toBeTruthy();
  });
});

describe('keyboard and focus', () => {
  it('starts on Cancel; Enter does nothing until a button is focused on purpose; Escape cancels; focus returns to the opener', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held(), hold: PAUSE });
    await start();
    expect(document.activeElement).toBe(button('Cancel'));
    const enter = () => { const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); document.activeElement!.dispatchEvent(e); return e.defaultPrevented; };
    expect(enter()).toBe(true);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); });
    expect(enter()).toBe(false);
    // Nothing in the dialog is a form: no button is a default.
    expect(dialog().querySelector('form')).toBeNull();
    expect([...dialog().querySelectorAll('button')].every((b) => b.type === 'button')).toBe(true);

    await act(async () => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })); });
    await flush();
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('#opener'));
    expect(out.plain).not.toHaveBeenCalled();
    expect(out.closed).not.toHaveBeenCalled();
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('a reload to a different call starts over on Cancel: a second Enter can’t approve the new call', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held(), hold: PAUSE });
    await start();
    const enter = () => { const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); document.activeElement!.dispatchEvent(e); return e.defaultPrevented; };
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); });
    button('Approve approve_payment and resume')!.focus();
    expect(enter()).toBe(false);
    api.approve.mockResolvedValueOnce(conflict({ reason: 'changed', why: 'call' }));
    api.get.mockResolvedValue({ kind: 'ok', held: held({ approvalId: 'ap_2', replyDigest: 'd2', calls: [{ id: 'toolu_9', name: 'wire_transfer', arguments: '{"amount":90000}' }] }), hold: PAUSE });
    await click(button('Approve approve_payment and resume'));
    expect(button('Approve wire_transfer and resume')).toBeTruthy();
    expect(document.activeElement).toBe(button('Cancel'));
    expect(enter()).toBe(true);
    expect(api.approve).toHaveBeenCalledTimes(1);
  });

  it('disables every button while approving, and Escape does nothing then', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held(), hold: PAUSE });
    let answer: (v: unknown) => void = () => {};
    api.approve.mockImplementation(() => new Promise((r) => { answer = r; }));
    await start();
    await click(button('Approve approve_payment and resume'));
    expect([...dialog().querySelectorAll('.wr-held__actions button')].map((b) => [b.textContent, (b as HTMLButtonElement).disabled]))
      .toEqual([['Cancel', true], ['Resume without it', true], ['Approving…', true]]);
    await act(async () => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(dialog().open).toBe(true);
    await act(async () => { answer({ kind: 'approved', pickupBy: '2026-12-06T10:10:00Z' }); });
    await flush();
    expect(dialog().open).toBe(false);
  });
});

describe('results', () => {
  const ready = async (first: unknown = { kind: 'ok', held: held(), hold: PAUSE }) => {
    api.get.mockResolvedValueOnce(first);
    await start();
  };
  const approve = () => click(button('Approve approve_payment and resume'));

  it('Approve worked: the dialog closes with "Approved. claims-intake resumed."', async () => {
    api.approve.mockResolvedValue({ kind: 'approved', pickupBy: '2026-12-06T10:10:00Z' });
    await ready();
    await approve();
    expect(api.approve).toHaveBeenCalledWith('f1', 'claims-intake', 'ap_1', 'd1', 'k');
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(out.closed).toHaveBeenCalledWith('Approved. claims-intake resumed.', true);
    expect(dialog().open).toBe(false);
    // Closed: nothing of the call is left in the page, and a plain Resume was never sent.
    expect(dialog().textContent).toBe('');
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('the same approval sent from a second window gets the same answer', async () => {
    // The engine reports the approval's current state: approved again.
    api.approve.mockResolvedValue({ kind: 'approved', pickupBy: '2026-12-06T10:10:00Z' });
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('Approved. claims-intake resumed.', true);
  });

  it('the call shown isn’t the current one: reloads and shows the current call with "This call changed. Check it again."', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'changed', why: 'call' }));
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: held({ replyDigest: 'd2', calls: [{ id: 'toolu_2', name: 'approve_payment', arguments: `{\n${LONG}\n}` }] }), hold: PAUSE });
    await approve();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(status()).toBe('This call changed. Check it again.');
    expect(dialog().querySelector('pre')!.textContent).toContain('"line0"');
    // The new call hasn't been opened: Approve waits again, and then carries the new digest.
    expect(button('Approve approve_payment and resume')!.disabled).toBe(true);
    await click(button('Show all'));
    api.approve.mockResolvedValueOnce({ kind: 'approved', pickupBy: 'x' });
    await approve();
    expect(api.approve).toHaveBeenLastCalledWith('f1', 'claims-intake', 'ap_1', 'd2', 'k');
  });

  it.each([
    ['rules', 'A rule changed since this call was held. Resume anyway?'],
    ['run', 'The agent’s task changed. Resume anyway?'],
    ['hold', 'The agent’s hold changed. Resume anyway?'],
  ])('a %s change dropped the call: reloads, never offers it again, and asks "Resume anyway?" while still paused', async (why, words) => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'changed', why, hold: PAUSE }));
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: PAUSE });
    await approve();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(status()).toBe(words);
    expect(buttons()).toEqual(['Cancel', 'Resume']);
    expect(dialog().querySelector('pre')).toBeNull();
    expect(document.activeElement).toBe(button('Cancel'));
    // Resume is the plain one, naming the hold as it is now.
    await click(button('Resume'));
    expect(out.plain).toHaveBeenCalledWith(9);
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(dialog().open).toBe(false);
  });

  it('the hold changed to a Stop: "claims-intake was stopped." and the dialog closes', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'changed', why: 'hold', hold: STOP }));
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: STOP });
    await approve();
    expect(out.closed).toHaveBeenCalledWith('claims-intake was stopped.', false);
    expect(dialog().open).toBe(false);
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('someone else resumed first: "Someone already resumed claims-intake."', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'already_resumed' }));
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('Someone already resumed claims-intake.', false);
    expect(dialog().open).toBe(false);
  });

  it('"Resume anyway?" reads the hold again: a Stop placed meanwhile closes with "claims-intake was stopped." and offers no Resume', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'expired', hold: PAUSE }));
    api.watch.mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: STOP, holdVersion: 10 });
    await ready();
    await approve();
    expect(dialog().open).toBe(false);
    expect(out.closed).toHaveBeenCalledWith('claims-intake was stopped.', false);
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('"Resume anyway?" reads the hold again: no longer held closes with "Someone already resumed claims-intake."', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'expired', hold: PAUSE }));
    api.watch.mockResolvedValue({ agentId: 'claims-intake', status: 'idle', hold: null });
    await ready();
    await approve();
    expect(dialog().open).toBe(false);
    expect(out.closed).toHaveBeenCalledWith('Someone already resumed claims-intake.', false);
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('"Resume anyway?" when the hold can’t be read again: Resume names the version last seen, never none', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'expired', hold: PAUSE }));
    api.watch.mockRejectedValue(new WhiteRoomApiError('HTTP 500', 500));
    await ready();
    await approve();
    expect(status()).toBe('The held call is gone. Resume anyway?');
    await click(button('Resume'));
    expect(out.plain).toHaveBeenCalledTimes(1);
    expect(out.plain).toHaveBeenCalledWith(7);
  });

  it('the first check can’t be answered: Try again, or Resume without it naming the hold the dialog was opened on', async () => {
    api.get.mockResolvedValue({ kind: 'unavailable', error: null });
    await start();
    expect(status()).toBe('Couldn’t check for a held call. Try again.');
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Try again']);
    expect(document.activeElement).toBe(button('Cancel'));
    await click(button('Resume without it'));
    expect(dialog().open).toBe(false);
    expect(out.plain).toHaveBeenCalledTimes(1);
    expect(out.plain).toHaveBeenCalledWith(7);
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('the kept call is gone and the agent is still paused: "The held call is gone. Resume anyway?" with Resume and Cancel', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'expired', hold: PAUSE }));
    await ready();
    await approve();
    expect(status()).toBe('The held call is gone. Resume anyway?');
    expect(buttons()).toEqual(['Cancel', 'Resume']);
    await click(button('Cancel'));
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('gone and stopped: "claims-intake was stopped." and the dialog closes; Stop’s own Resume stays a deliberate act', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'dropped', hold: STOP }));
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('claims-intake was stopped.', false);
    expect(dialog().open).toBe(false);
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('gone and not held, the call used: "Already released." and the dialog closes', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone', disposition: 'used', hold: null }));
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('Already released.', false);
    expect(dialog().open).toBe(false);
  });

  it('gone with no hold named: asks the engine what holds the agent now', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'gone' }));
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: PAUSE });
    await approve();
    expect(status()).toBe('The held call is gone. Resume anyway?');
  });

  it('the engine is briefly down (503): "Couldn’t approve. Try again." after reloading state', async () => {
    api.approve.mockResolvedValueOnce({ kind: 'unavailable', error: null });
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: held(), hold: PAUSE });
    await approve();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(status()).toBe('Couldn’t approve. Try again.');
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Approve approve_payment and resume']);
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('503 and the state can’t be read either: says so with Try again, and offers nothing until it reads', async () => {
    api.approve.mockResolvedValueOnce({ kind: 'unavailable', error: null });
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'unavailable', error: null });
    await approve();
    expect(status()).toBe('Couldn’t approve. Try again.');
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Try again']);
    api.get.mockResolvedValueOnce({ kind: 'ok', held: held(), hold: PAUSE });
    await click(button('Try again'));
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Approve approve_payment and resume']);
    // Reading again never resumes on its own.
    expect(out.plain).not.toHaveBeenCalled();
  });

  it('503, and the reload finds the agent no longer held: "Someone already resumed claims-intake.", never "may not have been saved"', async () => {
    api.approve.mockResolvedValueOnce({ kind: 'unavailable', error: null });
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: null });
    await approve();
    expect(out.closed).toHaveBeenCalledTimes(1);
    expect(out.closed).toHaveBeenCalledWith('Someone already resumed claims-intake.', false);
    expect(dialog().open).toBe(false);
  });

  it('503, and the reload finds a Stop: "claims-intake was stopped."', async () => {
    api.approve.mockResolvedValueOnce({ kind: 'unavailable', error: null });
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: STOP });
    await approve();
    expect(out.closed).toHaveBeenCalledWith('claims-intake was stopped.', false);
  });

  it('no answer to the approval at all, and the agent is no longer held: "The change may not have been saved."', async () => {
    api.approve.mockRejectedValueOnce(new WhiteRoomApiError('Network error'));
    await ready();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: null, hold: null });
    await approve();
    expect(out.closed).toHaveBeenCalledWith('The change may not have been saved.', false);
  });

  it('the reply was lost after the engine accepted (502 outcome_unknown): "The change may not have been saved."', async () => {
    api.approve.mockResolvedValueOnce({ kind: 'unknown' });
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('The change may not have been saved.', false);
    expect(dialog().open).toBe(false);
    expect(api.approve).toHaveBeenCalledTimes(1);
  });

  it('a change landed after the approval committed: "Resumed; the held call was withdrawn."', async () => {
    api.approve.mockResolvedValueOnce(conflict({ reason: 'changed', why: 'after', resumed: true, hold: null }));
    await ready();
    await approve();
    expect(out.closed).toHaveBeenCalledWith('Resumed; the held call was withdrawn.', true);
    expect(dialog().open).toBe(false);
  });

  it('Resume without it is a plain Resume naming the hold the call was kept under; the approval is never sent', async () => {
    await ready();
    await click(button('Resume without it'));
    expect(out.plain).toHaveBeenCalledWith(7);
    expect(api.approve).not.toHaveBeenCalled();
    expect(dialog().open).toBe(false);
  });
});

describe('asking the engine', () => {
  it('nothing kept: Resume happens at once, as today, naming the hold that was seen', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: null, hold: PAUSE });
    await start();
    expect(out.plain).toHaveBeenCalledWith(7);
    expect(dialog().open).toBe(false);
  });

  it.each([
    ['a 503', () => Promise.resolve({ kind: 'unavailable', error: null })],
    ['a 400', () => Promise.reject(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'))],
    ['a network failure', () => Promise.reject(new WhiteRoomApiError('Network error'))],
  ])('%s means Resume waits: "Couldn’t check for a held call. Try again."', async (_what, answer) => {
    api.get.mockImplementationOnce(answer);
    await start();
    expect(status()).toBe('Couldn’t check for a held call. Try again.');
    expect(buttons()).toEqual(['Cancel', 'Resume without it', 'Try again']);
    expect(out.plain).not.toHaveBeenCalled();
    api.get.mockResolvedValueOnce({ kind: 'ok', held: held(), hold: PAUSE });
    await click(button('Try again'));
    expect(button('Approve approve_payment and resume')).toBeTruthy();
  });

  it('someone who isn’t the owner never sees the call or Approve: the refusal goes to the page', async () => {
    const denied = new ControlDeniedError('Only this fleet’s owner can change its controls and settings.');
    api.get.mockRejectedValue(denied);
    await start();
    expect(out.failure).toHaveBeenCalledWith(denied);
    expect(dialog().open).toBe(false);
    expect(dialog().textContent).toBe('');
    expect(out.plain).not.toHaveBeenCalled();
  });
});

describe('nothing is stored in the browser', () => {
  it('keeps the call out of storage, and drops it when the dialog closes or the fleet changes', async () => {
    api.get.mockResolvedValue({ kind: 'ok', held: held(), hold: PAUSE });
    await start();
    expect(dialog().textContent).toContain('"amount": 1200');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    await act(async () => { root.render(h(Harness, { fleetId: 'f2' })); });
    await flush();
    expect(dialog().open).toBe(false);
    expect(el.textContent).not.toContain('1200');

    // A late answer for a dialog that was closed is dropped, not shown.
    let answer: (v: unknown) => void = () => {};
    api.get.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await click(el.querySelector('#opener'));
    await click(button('Cancel'));
    await act(async () => { answer({ kind: 'ok', held: held(), hold: PAUSE }); });
    await flush();
    expect(dialog().open).toBe(false);
    expect(el.textContent).not.toContain('1200');
    expect(out.plain).not.toHaveBeenCalled();
  });
});

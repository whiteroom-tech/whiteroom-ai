// @vitest-environment happy-dom
// The exam export on screen (industry checks Phase 4, PR 3): only the owner
// gets "Download exam export", and only once the checks have loaded (so the
// plan allows it); a reviewer and an account below the plan never see it.
// The signed file is saved exactly as the engine sent it, the Draft line
// shows until counsel has reviewed the mapping, and each refusal reads
// plainly. The client reads the engine's refusals, whatever their status.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  reviewsList: async (fleetId: string) => ({ fleetId, reviews: [], limit: 50 }),
  toolTagsGet: async (fleetId: string) => ({ fleetId, tags: [] }),
  toolsSeen: async () => [],
}));

const { ExamExportPanel, ExamExportView } = await import('@/components/audit/ExamExport');
const { IndustryChecksBody, showExamExport } = await import('@/components/audit/IndustryChecks');
const { packExport, WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { noteRegister } = await import('@/components/identity/AgentRegisterPanel');
const { NOTE_AGENT_NOT_FOUND } = await import('@/lib/agent-register');
const { SAMPLE_PACKS, sampleView } = await import('@/app/dev/industry/sample');
const { EXPORT_STATES, sampleSignedExport } = await import('@/app/dev/industry/export-samples');
const { exportRefusal, leftOutText } = await import('@/lib/industry-export');
type View = import('@/lib/pack-actions').PackStatusView;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = (b: Element | undefined) => act(async () => { (b as HTMLElement).click(); });

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('who sees the export', () => {
  const body = (read: () => Promise<View>) => h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...SAMPLE_PACKS, fleetId: 'f1' } }, onRetry: vi.fn(), onPacks: vi.fn(), read: vi.fn(read) });

  it('the owner, once the checks have loaded', async () => {
    await mount(body(async () => sampleView()));
    await flush();
    expect(button('Download exam export')).toBeTruthy();
    expect(text()).toContain('Exam export');
  });

  it('never a reviewer', async () => {
    await mount(body(async () => ({ ...(sampleView() as Extract<View, { ok: true }>), reviewer: true })));
    await flush();
    expect(text()).toContain('agents evaluated');
    expect(button('Download exam export')).toBeUndefined();
  });

  it('not below the plan, and not when the checks can’t be read', async () => {
    await mount(body(async () => ({ ok: false, kind: 'plan', error: 'Industry checks and sign-off are on the Individual plan and above.' })));
    await flush();
    expect(text()).toContain('Individual plan and above');
    expect(button('Download exam export')).toBeUndefined();
    expect(showExamExport({ ok: false, kind: 'hidden', error: 'x' })).toBe(false);
    expect(showExamExport({ ok: false, kind: 'error', error: 'x' })).toBe(false);
    expect(showExamExport(null)).toBe(false);
    expect(showExamExport(sampleView())).toBe(true);
  });

  it('not for a pack that doesn’t offer it; shown as before when the field is missing', async () => {
    const view = sampleView() as Extract<View, { ok: true }>;
    const withPack = (pack: Record<string, unknown>) => ({ ...view, status: { ...view.status, pack: { ...view.status.pack, ...pack } } }) as View;
    expect(showExamExport(withPack({ examExport: false }))).toBe(false);
    expect(showExamExport(withPack({ examExport: true }))).toBe(true);
    const { examExport: _gone, ...noField } = view.status.pack;
    expect(showExamExport({ ...view, status: { ...view.status, pack: noField } })).toBe(true);
    await mount(body(async () => withPack({ examExport: false })));
    await flush();
    expect(text()).toContain('agents evaluated');
    expect(button('Download exam export')).toBeUndefined();
  });
});

describe('downloading', () => {
  it('saves the signed file unchanged, then offers the readable copy and shows the Draft line', async () => {
    const signed = sampleSignedExport(true);
    const file = `${JSON.stringify(signed)}\n`;
    const run = vi.fn(async () => ({ ok: true as const, file, signed, signature: 'verified' as const, leftOut: null }));
    const save = vi.fn();
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run, save }));
    await click(button('Download exam export'));
    await flush();
    expect(run).toHaveBeenCalledWith('f1', 'insurance');
    const [blob, name] = save.mock.calls[0] as [Blob, string];
    expect(name).toBe('whiteroom-exam-export-sample-fleet-insurance-2026-12-05.json');
    expect(blob.type).toBe('application/json');
    expect(await blob.text()).toBe(file);
    expect(text()).toContain('Draft: the rule mapping hasn’t been reviewed by counsel.');
    expect(text()).toContain('Downloaded. The JSON file is the signed record; the readable copy is for reading or printing.');
    await click(button('Download readable copy'));
    const [html, htmlName] = save.mock.calls[1] as [Blob, string];
    expect(htmlName).toBe('whiteroom-exam-export-sample-fleet-insurance-2026-12-05.html');
    expect(html.type).toBe('text/html');
    expect(await html.text()).toContain('WhiteRoom saw');
  });

  it('names the registers the export left out, in the panel and the readable copy', async () => {
    const signed = sampleSignedExport(true);
    const leftOut = { count: 2, ids: ['policy-helper', 'quote-assist'] };
    const save = vi.fn();
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run: vi.fn(async () => ({ ok: true as const, file: '{}', signed, signature: 'verified' as const, leftOut })), save }));
    await click(button('Download exam export'));
    await flush();
    const words = 'Not in this file: the register for policy-helper, quote-assist. WhiteRoom hasn’t recorded their last save, so their “You told us” answers are blank. Open each one and save again. An agent WhiteRoom hasn’t seen stays blank until it makes a call.';
    expect(el.querySelector('[data-left-out]')?.textContent).toBe(words);
    expect([...el.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/agents/policy-helper?view=review&pack=insurance', '/agents/quote-assist?view=review&pack=insurance']);
    await click(button('Download readable copy'));
    expect(await (save.mock.calls[1][0] as Blob).text()).toContain('data-left-out');
    // One left out, more than named.
    expect(leftOutText({ count: 1, ids: ['a1'] })).toBe('Not in this file: the register for a1. WhiteRoom hasn’t recorded its last save, so its “You told us” answers are blank. Open it and save again. An agent WhiteRoom hasn’t seen stays blank until it makes a call.');
    expect(leftOutText({ count: 30, ids: Array.from({ length: 20 }, (_, i) => `a${i}`) })).toMatch(/^Not in this file: the register for a0, a1, a2, a3, a4 and 25 more\./);
  });

  it('no Draft line once counsel has reviewed the mapping', async () => {
    await mount(h(ExamExportView, { state: EXPORT_STATES.reviewed(), packId: 'insurance', open: true, onToggle: vi.fn(), onDownload: vi.fn(), onReadable: vi.fn() }));
    expect(text()).not.toContain('Draft:');
    expect(el.querySelector('[data-draft]')).toBeNull();
  });

  it('never sticks on Preparing: a failed call or save can be tried again, and so can the readable copy', async () => {
    const signed = sampleSignedExport(true);
    const run = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ ok: true as const, file: '{}', signed, signature: 'verified' as const, leftOut: null });
    const save = vi.fn().mockImplementationOnce(() => { throw new Error('blocked'); });
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run, save }));
    await click(button('Download exam export'));
    await flush();
    expect(text()).toContain('Couldn’t make the export. Try again.');
    await click(button('Download exam export'));
    await flush();
    expect(text()).toContain('Couldn’t make the export. Try again.');
    expect(button('Download exam export')?.disabled).toBe(false);
    await click(button('Download exam export'));
    await flush();
    expect(text()).toContain('Downloaded.');
    save.mockImplementationOnce(() => { throw new Error('blocked'); });
    await click(button('Download readable copy'));
    expect(text()).toContain('Couldn’t save the readable copy. Try again.');
    await click(button('Download readable copy'));
    expect(text()).not.toContain('Couldn’t save the readable copy.');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('a refusal saves nothing and says why', async () => {
    const run = vi.fn(async () => ({ ok: false as const, ...exportRefusal(429, { reason: 'export_busy' }) }));
    const save = vi.fn();
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run, save }));
    await click(button('Download exam export'));
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(text()).toContain('WhiteRoom is making another export. Try again in a minute.');
  });

  it('shows each refusal’s words; a changed register links to each agent', async () => {
    const want: Record<string, string> = {
      changed: 'The register for claims-intake, policy-helper changed since they were saved. Open each agent, save their register again, then download.',
      'too-many': 'The export is too big: it covers at most 500 agents.',
      'too-big': 'The export is too big to sign: at most 2 MB.',
      running: 'WhiteRoom is making another export. Try again in a minute.',
      'timed-out': 'The export took too long. Try again in a minute: it picks up where it stopped.',
      unreadable: 'The register for policy-helper can’t be read. Open it and save it again.',
    };
    for (const [state, words] of Object.entries(want)) {
      await mount(h(ExamExportView, { state: EXPORT_STATES[state](), packId: 'insurance', open: true, onToggle: vi.fn(), onDownload: vi.fn(), onReadable: vi.fn() }));
      expect(text()).toContain(words);
      if (state === 'changed' || state === 'unreadable') {
        const links = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
        expect(links).toEqual(state === 'changed'
          ? ['/agents/claims-intake?view=review&pack=insurance', '/agents/policy-helper?view=review&pack=insurance']
          : ['/agents/policy-helper?view=review&pack=insurance']);
      }
      await act(async () => { root!.unmount(); });
      root = null;
    }
  });
});

describe('packExport (the client)', () => {
  const answer = (status: number, body: string) => vi.fn(async () => new Response(body, { status, headers: { 'content-type': 'application/json' } }));

  it('goes through the BFF naming only the pack, and keeps the reply as it came', async () => {
    const file = JSON.stringify({ ...sampleSignedExport(), export: { ...sampleSignedExport().export, fleetId: 'f1' } }, null, 0);
    const fetchMock = answer(200, file);
    vi.stubGlobal('fetch', fetchMock);
    const got = await packExport('f1', 'insurance');
    expect(got.ok && got.file).toBe(file);
    expect(got.ok && got.leftOut).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(file, { status: 200, headers: { 'content-type': 'application/json', 'x-wr-register-left-out': '1:b3' } })));
    expect(await packExport('f1', 'insurance')).toMatchObject({ ok: true, file, leftOut: { count: 1, ids: ['b3'] } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/fleet/engine');
    expect(JSON.parse(init.body as string)).toEqual({ action: 'pack_export', fleet_id: 'f1', pack_id: 'insurance' });
  });

  it('waits longer than the BFF does, so the BFF’s answer arrives first', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('fetch', answer(429, JSON.stringify({ reason: 'export_busy' })));
    await packExport('f1', 'insurance');
    expect(timeout).toHaveBeenCalledWith(55_000);
    timeout.mockRestore();
  });

  it('a network failure is a plain retry, never thrown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await packExport('f1', 'insurance')).toEqual({ ok: false, reason: 'failed', text: 'Couldn’t make the export. Try again.' });
  });

  it('a reply for another fleet, or one it can’t read, is refused', async () => {
    vi.stubGlobal('fetch', answer(200, JSON.stringify(sampleSignedExport())));
    expect(await packExport('f1', 'insurance')).toMatchObject({ ok: false, reason: 'failed' });
    vi.stubGlobal('fetch', answer(200, '<html>'));
    expect(await packExport('f1', 'insurance')).toMatchObject({ ok: false, reason: 'failed' });
  });

  it('reads each refusal, whatever its status', async () => {
    const cases: Array<[number, Record<string, unknown>, string]> = [
      [409, { reason: 'register_changed', detail: ['a1', 'a2'] }, 'register_changed'],
      [413, { reason: 'export_too_large', detail: ['agents'] }, 'export_too_large'],
      [429, { reason: 'export_busy', error: 'WhiteRoom is making another export. Try again in a minute.' }, 'export_busy'],
      [503, { reason: 'export_timed_out' }, 'export_timed_out'],
      [403, { reason: 'plan_required', error: 'Industry checks and sign-off are on the Individual plan and above.' }, 'plan_required'],
      [403, { error: 'Only this fleet’s owner can change its controls and settings.', code: 'control_denied' }, 'control_denied'],
    ];
    for (const [status, body, reason] of cases) {
      vi.stubGlobal('fetch', answer(status, JSON.stringify(body)));
      const got = await packExport('f1', 'insurance');
      expect(got).toMatchObject({ ok: false, reason });
      if (reason === 'register_changed') expect(got).toMatchObject({ agents: ['a1', 'a2'] });
    }
  });
});

describe('the register’s save: an agent the engine doesn’t know', () => {
  it('says so plainly, with nothing to retry', async () => {
    const note = vi.fn(async () => { throw new WhiteRoomApiError('HTTP 404', 404, 'Agent not found.', 'agent_not_found'); });
    expect(await noteRegister('f1', 'a1', { note })).toEqual({ noted: false, note: { tone: 'warn', text: NOTE_AGENT_NOT_FOUND }, retry: false });
    expect(NOTE_AGENT_NOT_FOUND).toBe('Saved, but not in the audit trail yet: WhiteRoom hasn’t seen this agent. Save again after it makes a call.');
  });
});

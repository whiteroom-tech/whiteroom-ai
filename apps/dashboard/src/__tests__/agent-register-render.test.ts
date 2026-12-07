// @vitest-environment happy-dom
// The agent register on screen (industry checks Phase 4): the owner's form,
// a reviewer's read-only view, nothing for anyone else; a save that an older
// engine can't record; and the tool labels in the footprint and the report,
// marked "You told us", with "Not labeled yet" for a tool with none.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: vi.fn(), saveAgentRegister: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
const api = vi.hoisted(() => ({ agentFootprint: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), agentFootprint: api.agentFootprint }));

const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { AgentRegisterPanel, RegisterPanelView, saveRegister, noteRegister, useAgentRegister } = await import('@/components/identity/AgentRegisterPanel');
const actions = await import('@/lib/agent-register-actions');
const { FootprintSection } = await import('@/components/audit/Footprint');
const { reviewReportHtml } = await import('@/lib/review-report');
const { NOT_LABELED } = await import('@/lib/footprint');
const { emptyEntry, NOT_NOTED, NOTE_FAILED, REGISTER_NOTE, REGISTER_NOTE_REVIEWER, toolLabelsOf, TOLD } = await import('@/lib/agent-register');
const { REVIEW_STATES, SAMPLE_FOOTPRINT, SAMPLE_REGISTER, sampleRegister } = await import('@/app/dev/industry/review-samples');

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const text = () => el.textContent ?? '';
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.clearAllMocks(); });

const panel = (view: Parameters<typeof RegisterPanelView>[0]['view'], extra: Partial<Parameters<typeof RegisterPanelView>[0]> = {}) =>
  h(RegisterPanelView, { view, agentId: 'quote-assist', fleetId: 'f1', ...extra });

describe('the register panel', () => {
  it('shows nothing while loading, for someone who isn’t the owner or a reviewer, or below the plan', async () => {
    for (const view of [null, { ok: false as const, kind: 'hidden' as const, error: 'x' }, { ok: false as const, kind: 'plan' as const, error: 'x' }]) {
      await mount(panel(view));
      expect(text()).toBe('');
      act(() => root?.unmount());
    }
  });

  it('a failed read says so, with Try again', async () => {
    const onRetry = vi.fn();
    await mount(panel({ ok: false, kind: 'error', error: 'x' }, { onRetry }));
    expect(text()).toContain('Couldn’t load the register.');
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click(); });
    expect(onRetry).toHaveBeenCalled();
  });

  it('an empty register: the owner’s form, every field there and blank, marked “You told us”', async () => {
    await mount(panel(sampleRegister('empty')!, { toolNames: ['read_claim', 'send_email'] }));
    expect(el.querySelector('[data-register="edit"]')).not.toBeNull();
    expect(text()).toContain(REGISTER_NOTE);
    expect(text()).toContain(TOLD);
    for (const label of ['Status', 'Use case', 'Operational area', 'Direct consumer impact', 'Material financial impact', 'Role in decisions', 'Inherent risk (your rating)', 'Last tested', 'Evidence', 'Tool labels']) {
      expect(text()).toContain(label);
    }
    expect((el.querySelector('select[aria-label="Status"]') as HTMLSelectElement).value).toBe('in_use');
    expect((el.querySelector('select[aria-label="Operational area"]') as HTMLSelectElement).value).toBe('');
    expect(el.querySelectorAll('select[aria-label="Operational area"] option')).toHaveLength(14);
    // Each tool the footprint saw is offered for labels, with all 25 data types.
    expect([...el.querySelectorAll('[data-tool-label]')].map((x) => x.getAttribute('data-tool-label'))).toEqual(['read_claim', 'send_email']);
    expect(el.querySelectorAll('[data-tool-label="read_claim"] input[type="checkbox"]')).toHaveLength(25);
    // Nothing saved yet: no "not recorded" line.
    expect(text()).not.toContain('Not in the audit trail yet');
  });

  it('a full register: the saved answers in the form, and the tools already labeled', async () => {
    await mount(panel(sampleRegister('full')!));
    expect((el.querySelector('select[aria-label="Operational area"]') as HTMLSelectElement).value).toBe('premium_quotes');
    expect((el.querySelector('textarea') as HTMLTextAreaElement).value).toBe(SAMPLE_REGISTER.useCase);
    expect((el.querySelector('input[aria-label="System for read_claim"]') as HTMLInputElement).value).toBe('Claims system');
    expect(text()).toContain('Loss experience, Personal financial information');
    expect(text()).not.toContain('Not in the audit trail yet');
  });

  it('a saved entry not in the audit trail says so, with a way to record it', async () => {
    await mount(panel(sampleRegister('not-noted')!));
    expect(text()).toContain('Not in the audit trail yet.');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Record in audit trail')).toBe(true);
  });

  it('a reviewer’s view is read-only: the answers, no inputs, no Save', async () => {
    await mount(panel(sampleRegister('reviewer')!));
    expect(el.querySelector('[data-register="read-only"]')).not.toBeNull();
    expect(el.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Save')).toBe(false);
    expect(text()).toContain(REGISTER_NOTE_REVIEWER);
    expect(text()).toContain('Premium quotes and discounts');
    expect(text()).toContain('Augments');
    expect(text()).toContain('Email gateway');
    // An https link is a link; a page reference is text.
    expect(el.querySelector('a[href="https://docs.example.com/quote-assist-test"]')?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(text()).toContain('Section 4.2');
  });

  it('a reviewer with nothing saved yet', async () => {
    await mount(panel({ ok: true, role: 'reviewer', entry: null, noted: false, updatedAt: null }));
    expect(text()).toContain('The owner hasn’t filled this in yet.');
  });
});

describe('saving the register', () => {
  const draft = emptyEntry('a1');
  const saved = { ok: true as const, entry: draft, updatedAt: '2026-12-05T09:30:00.000Z' };

  it('saves, then records it in the audit trail', async () => {
    const deps = { save: vi.fn(async () => saved), note: vi.fn(async () => {}) };
    expect(await saveRegister('f1', 'a1', draft, deps)).toEqual({ entry: draft, updatedAt: '2026-12-05T09:30:00.000Z', noted: true, note: { tone: 'ok', text: 'Saved.' }, retry: false });
    expect(deps.note).toHaveBeenCalledWith('f1', 'a1');
  });

  it('an older engine (Unknown action): the save stands and says it isn’t recorded yet, with nothing to retry', async () => {
    const deps = { save: vi.fn(async () => saved), note: vi.fn(async () => { throw new WhiteRoomApiError('HTTP 400', 400, 'Unknown action: agent_register_noted'); }) };
    expect(await saveRegister('f1', 'a1', draft, deps)).toEqual({ entry: draft, updatedAt: '2026-12-05T09:30:00.000Z', noted: false, note: { tone: 'warn', text: NOT_NOTED }, retry: false });
  });

  it('a failed note: saved, not recorded, with a retry', async () => {
    const deps = { save: vi.fn(async () => saved), note: vi.fn(async () => { throw new WhiteRoomApiError('HTTP 502', 502); }) };
    expect(await saveRegister('f1', 'a1', draft, deps)).toMatchObject({ entry: draft, noted: false, note: { text: NOTE_FAILED }, retry: true });
    expect(await noteRegister('f1', 'a1', { note: async () => {} })).toMatchObject({ noted: true });
  });

  it('every save is sent to the engine, even the same answers again; a refused save shows why and records nothing', async () => {
    // The engine recorded B but marking it failed; the owner goes back to A. The note is still sent:
    // the engine's last hash is B, so it records A, and only its reply marks A noted.
    const deps = { save: vi.fn(async () => saved), note: vi.fn(async () => {}) };
    expect((await saveRegister('f1', 'a1', draft, deps)).noted).toBe(true);
    expect((await saveRegister('f1', 'a1', draft, deps)).noted).toBe(true);
    expect(deps.note).toHaveBeenCalledTimes(2);
    const refused = { save: vi.fn(async () => ({ ok: false as const, error: 'Pick a status.' })), note: vi.fn(async () => {}) };
    expect(await saveRegister('f1', 'a1', draft, refused)).toEqual({ entry: null, updatedAt: null, noted: false, note: { tone: 'bad', text: 'Pick a status.' }, retry: false });
    expect(refused.note).not.toHaveBeenCalled();
  });

  it('the Save button sends the form and shows the result', async () => {
    const deps = { save: vi.fn(async (_f: string, _a: string, e: unknown) => ({ ok: true as const, entry: e as typeof draft, updatedAt: '2026-12-05T09:30:00.000Z' })), note: vi.fn(async () => {}) };
    const onSaved = vi.fn();
    await mount(h(RegisterPanelView, { view: sampleRegister('empty', 'a1')!, agentId: 'a1', fleetId: 'f1', deps, onSaved }));
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Save')!.click(); });
    expect(deps.save).toHaveBeenCalledWith('f1', 'a1', draft);
    expect(text()).toContain('Saved.');
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ ok: true, role: 'owner', entry: draft, noted: true, updatedAt: '2026-12-05T09:30:00.000Z' }));
  });
});

describe('tool labels in the footprint', () => {
  const load = { kind: 'ok' as const, footprint: SAMPLE_FOOTPRINT };

  it('shows the owner’s System and Data marked “You told us”, and “Not labeled yet” for the rest', async () => {
    await mount(h(FootprintSection, { load, labels: toolLabelsOf(SAMPLE_REGISTER) }));
    expect(el.querySelectorAll('[data-told]')).toHaveLength(4);
    expect(text()).toContain('Claims system');
    expect(text()).toContain('Loss experience, Personal financial information');
    expect(text()).toContain(TOLD);
    // Three of the five tools have no label: System and Data each.
    expect(el.querySelectorAll(`[aria-label="${NOT_LABELED}"]`)).toHaveLength(6);
  });

  it('without labels every tool reads “Not labeled yet”', async () => {
    await mount(h(FootprintSection, { load }));
    expect(el.querySelectorAll('[data-told]')).toHaveLength(0);
    expect(el.querySelectorAll(`[aria-label="${NOT_LABELED}"]`)).toHaveLength(SAMPLE_FOOTPRINT.tools.length * 2);
  });

  it('the downloaded report carries them the same way, escaped', () => {
    const labels = toolLabelsOf({ ...SAMPLE_REGISTER, tools: [...SAMPLE_REGISTER.tools, { tool: 'web_search', system: '<b>x</b>', dataTypes: [] }] });
    const html = reviewReportHtml(REVIEW_STATES.approved, {}, new Date('2026-12-05T12:00:00Z'), SAMPLE_FOOTPRINT, labels);
    expect(html).toContain(`Claims system<br><span class="muted">${TOLD}</span>`);
    expect(html).toContain('Loss experience, Personal financial information');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
    // cancel_policy and deny_claim have no label (two cells each); web_search has a system but no data types.
    expect(html.match(new RegExp(NOT_LABELED, 'g'))).toHaveLength(5);
  });
});

describe('useAgentRegister', () => {
  type View = Parameters<typeof RegisterPanelView>[0]['view'];
  let got: ReturnType<typeof useAgentRegister> | null = null;
  function Probe({ agentId, read }: { agentId: string; read: (f: string, a: string) => Promise<NonNullable<View>> }) {
    got = useAgentRegister('f1', agentId, false, read as never);
    return null;
  }
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  it('drops a reply that lands after a switch to another agent', async () => {
    let releaseA: (v: NonNullable<View>) => void = () => {};
    const read = vi.fn((_f: string, a: string) => (a === 'a'
      ? new Promise<NonNullable<View>>((r) => { releaseA = r; })
      : Promise.resolve(sampleRegister('reviewer', 'b')!)));
    await mount(h(Probe, { agentId: 'a', read }));
    await act(async () => { root!.render(h(Probe, { agentId: 'b', read })); });
    await flush();
    expect(got!.view).toMatchObject({ ok: true, entry: { agentId: 'b' } });
    await act(async () => { releaseA(sampleRegister('full', 'a')!); });
    await flush();
    expect(got!.view).toMatchObject({ ok: true, entry: { agentId: 'b' } });
  });

  it('set() shows a saved view without reading again; a failed read is an error view', async () => {
    const read = vi.fn(async () => { throw new Error('down'); });
    await mount(h(Probe, { agentId: 'a', read }));
    await flush();
    expect(got!.view).toMatchObject({ ok: false, kind: 'error' });
    await act(async () => { got!.set(sampleRegister('full', 'a')!); });
    expect(got!.view).toMatchObject({ ok: true, role: 'owner', entry: { agentId: 'a' } });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads nothing when skipped or with no agent', async () => {
    const read = vi.fn(async () => sampleRegister('full')!);
    function Skip() { got = useAgentRegister('f1', null, false, read); return null; }
    await mount(h(Skip));
    await flush();
    expect(read).not.toHaveBeenCalled();
    expect(got!.view).toBeNull();
  });
});

describe('the register on the agent page', () => {
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  it('offers the owner the tools the footprint saw', async () => {
    vi.mocked(actions.loadAgentRegister).mockResolvedValue(sampleRegister('empty')!);
    api.agentFootprint.mockResolvedValue(SAMPLE_FOOTPRINT);
    await mount(h(AgentRegisterPanel, { fleetId: 'f1', agentId: 'quote-assist' }));
    await flush();
    expect(api.agentFootprint).toHaveBeenCalledWith('f1', 'quote-assist', undefined);
    expect([...el.querySelectorAll('[data-tool-label]')].map((x) => x.getAttribute('data-tool-label'))).toEqual(SAMPLE_FOOTPRINT.tools.map((t) => t.name).sort());
    expect(text()).not.toContain('No tools seen yet');
  });

  it('reads no footprint for a reviewer or someone the register is hidden from', async () => {
    for (const view of [sampleRegister('reviewer')!, { ok: false as const, kind: 'hidden' as const, error: 'x' }]) {
      vi.mocked(actions.loadAgentRegister).mockResolvedValue(view);
      await mount(h(AgentRegisterPanel, { fleetId: 'f1', agentId: 'quote-assist' }));
      await flush();
      act(() => root?.unmount());
    }
    expect(api.agentFootprint).not.toHaveBeenCalled();
  });
});

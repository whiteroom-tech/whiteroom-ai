// @vitest-environment happy-dom
// Kinds of data a tool was sent and returned (tool footprint data spec Rev 1.1,
// section 5): the footprint's Data cell shows what WhiteRoom saw where the
// owner gave no data types, "Use as label" is offered only for kinds that
// always mean one register data type (card numbers, vehicle IDs), nothing is
// saved until Save, a reviewer and a review's page never get it, and a read
// without `data` renders exactly as it did before this feature.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const save = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: vi.fn(), saveAgentRegister: save, checkDataRiskAccess: vi.fn(), loadFleetRegisterSummary: vi.fn(), loadRiskInputs: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/data-risk', useSearchParams: () => new URLSearchParams('') }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'checking', fleetId: null, needs: null }), useSharedFleetAuth: () => null }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const client = await import('@/lib/whiteroom/client');
const { readFootprint } = client;
const { FootprintSection } = await import('@/components/audit/Footprint');
const { ReviewBodyView } = await import('@/components/audit/Reviews');
const { AgentReview } = await import('@/components/agent/AgentReview');
const { RegisterPanelView, withPrefill } = await import('@/components/identity/AgentRegisterPanel');
const { DataRiskPage } = await import('@/components/data-risk/DataRiskView');
const { DATA_CUT, DATA_CUT_NONE, DATA_LIMIT, NOT_LABELED, SAW, SEEN_LIMIT, USE_AS_LABEL, withoutSeen } = await import('@/lib/footprint');
const { DATA_TYPES, dataTypeLabel, emptyEntry, KIND_DATA_TYPE, toolLabelsOf, TOLD } = await import('@/lib/agent-register');
const { REVIEW_STATES, SAMPLE_FOOTPRINT, SAMPLE_FOOTPRINT_DATA, SAMPLE_FOOTPRINT_SEEN, SAMPLE_FOOTPRINT_SEEN_DATA, SAMPLE_REGISTER, sampleRegister } = await import('@/app/dev/industry/review-samples');
const { sampleReview } = await import('@/app/dev/industry/sample');
const dataRisk = await import('@/app/dev/data-risk/sample');
type Footprint = import('@/lib/whiteroom/types').AgentFootprint;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const render = (node: React.ReactElement) => act(async () => { root!.render(node); });
const settle = () => act(async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0)); });
const buttons = (label: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent === label);
const dataButtons = () => [...el.querySelectorAll('button[data-data-use]')];
const input = (label: string) => el.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement | null;
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.clearAllMocks(); });

/** quote-assist's sample tools with `data`, one per state of the Data cell (no `seen`). */
const DATA: Footprint = { ...SAMPLE_FOOTPRINT, tools: dataRisk.dataTools(false) };
const dataLoad = { kind: 'ok' as const, footprint: DATA };
const row = (tool: string) => [...el.querySelectorAll('[role="row"]')].find((r) => r.children[0]?.textContent?.startsWith(tool)) as HTMLElement;
const dataCell = (tool: string) => row(tool).children[3] as HTMLElement;
const systemCell = (tool: string) => row(tool).children[2] as HTMLElement;
/** Whether a cell is the quiet dash that reads "Not labeled yet" and nothing else. */
const isDash = (cell: Element) => cell.textContent === '—' && cell.querySelector(`[role="img"][aria-label="${NOT_LABELED}"][title="${NOT_LABELED}"]`) !== null;
/** The data types in a tool's register row, as the summary shows them. */
const dataSummary = (tool: string) => el.querySelector(`[data-tool-label="${tool}"] summary`)!.textContent;

describe('reading `data`', () => {
  const at = '2026-12-05T11:40:00.000Z';
  const good = { kinds: [{ kind: 'card', way: 'back', lastSeen: at }, { kind: 'email', way: 'sent', lastSeen: at }], cut: false, notRead: { sent: 0, back: 2 } };
  const tools = (data: unknown) => SAMPLE_FOOTPRINT.tools.map((t, i) => (i === 0 ? { ...t, data } : t));

  it('keeps one it can show, as sent', () => {
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(good) })!.tools[0].data).toEqual(good);
    const none = { kinds: [], cut: true, notRead: { sent: 4, back: 0 } };
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(none) })!.tools[0].data).toEqual(none);
    // Every kind both ways: 8, the most there can be.
    const all = { kinds: (['key', 'email', 'card', 'vin'] as const).flatMap((kind) => (['sent', 'back'] as const).map((way) => ({ kind, way, lastSeen: at }))), cut: false, notRead: { sent: 0, back: 0 } };
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(all) })!.tools[0].data?.kinds).toHaveLength(8);
  });

  it('drops a malformed one, for that tool only, and still reads the footprint', () => {
    const k = good.kinds[0];
    const bad: unknown[] = [
      null, 'card', 3, [], {}, { kinds: [k], cut: false }, { kinds: [k], notRead: { sent: 0, back: 0 } },
      { kinds: [k], cut: 'no', notRead: { sent: 0, back: 0 } }, { kinds: [k], cut: false, notRead: 0 }, { kinds: [k], cut: false, notRead: { sent: -1, back: 0 } },
      { kinds: [k], cut: false, notRead: { sent: 0 } }, { kinds: [k], cut: false, notRead: { sent: 1.5, back: 0 } }, { kinds: 'card', cut: false, notRead: { sent: 0, back: 0 } },
      // An unknown kind; an unknown way.
      { kinds: [{ ...k, kind: 'phone' }], cut: false, notRead: { sent: 0, back: 0 } }, { kinds: [{ ...k, way: 'both' }], cut: false, notRead: { sent: 0, back: 0 } },
      // Dates that don't read.
      { kinds: [{ ...k, lastSeen: 'yesterday' }], cut: false, notRead: { sent: 0, back: 0 } }, { kinds: [{ ...k, lastSeen: '' }], cut: false, notRead: { sent: 0, back: 0 } },
      { kinds: [{ kind: 'card', way: 'back' }], cut: false, notRead: { sent: 0, back: 0 } }, { kinds: [{ ...k, lastSeen: 1765000000000 }], cut: false, notRead: { sent: 0, back: 0 } },
      // A kind repeated the same way.
      { kinds: [k, { ...k, lastSeen: '2026-12-01T00:00:00.000Z' }], cut: false, notRead: { sent: 0, back: 0 } },
      // More than 8.
      { kinds: Array.from({ length: 9 }, () => k), cut: false, notRead: { sent: 0, back: 0 } },
      { kinds: ['card'], cut: false, notRead: { sent: 0, back: 0 } },
    ];
    for (const data of bad) {
      const read = readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(data) });
      expect(read, JSON.stringify(data)).not.toBeNull();
      expect(read!.tools[0], JSON.stringify(data)).not.toHaveProperty('data');
      expect(read!.tools[0].name).toBe(SAMPLE_FOOTPRINT.tools[0].name);
      expect(read!.tools).toHaveLength(SAMPLE_FOOTPRINT.tools.length);
    }
    // A good one beside a bad one is kept, and a tool's `seen` stays when only its `data` is dropped.
    const place = { places: [{ place: 'crm.example', lastSeen: at }], cut: false, notRead: 0 };
    const mixed = readFootprint({ ...SAMPLE_FOOTPRINT, tools: SAMPLE_FOOTPRINT.tools.map((t, i) => ({ ...t, seen: place, data: i === 0 ? { ...good, cut: 'x' } : good })) })!;
    expect(mixed.tools[0]).not.toHaveProperty('data');
    expect(mixed.tools[0].seen).toEqual(place);
    expect(mixed.tools[1].data).toEqual(good);
  });

  it('without the field the reply is read as it was', () => {
    expect(readFootprint(SAMPLE_FOOTPRINT)).toBe(SAMPLE_FOOTPRINT);
    expect(readFootprint(SAMPLE_FOOTPRINT_SEEN)).toBe(SAMPLE_FOOTPRINT_SEEN);
    expect(readFootprint(SAMPLE_FOOTPRINT_DATA)).toBe(SAMPLE_FOOTPRINT_DATA);
  });

  describe('over the wire', () => {
    const fetchMock = vi.fn();
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
    afterEach(() => vi.unstubAllGlobals());

    it('the owner’s read keeps it; a read that names a review (a reviewer’s) never does', async () => {
      fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT_SEEN_DATA, fleetId: 'f1' }));
      expect((await client.agentFootprint('f1', 'quote-assist')).tools[0].data?.kinds).toHaveLength(2);
      for (const t of (await client.agentFootprint('f1', 'quote-assist', 'rv1')).tools) {
        expect(t).not.toHaveProperty('data');
        expect(t).not.toHaveProperty('seen');
      }
    });
  });
});

describe('the map to register data types', () => {
  it('is exactly card → Personal financial information and VIN → Vehicle data', () => {
    expect(KIND_DATA_TYPE).toEqual({ card: 'd19', vin: 'd22' });
    expect(dataTypeLabel('d19')).toBe('Personal financial information');
    expect(dataTypeLabel('d22')).toBe('Vehicle data, including VIN');
    for (const d of Object.values(KIND_DATA_TYPE)) expect(DATA_TYPES).toContain(d);
  });
});

describe('the Data cell', () => {
  it('the owner’s data types stay as they were, and what WhiteRoom saw isn’t put beside them', async () => {
    await mount(h(FootprintSection, { load: dataLoad, labels: toolLabelsOf({ ...SAMPLE_REGISTER, tools: [{ tool: 'send_email', system: 'Email gateway', dataTypes: ['d19'] }] }), onUseAsLabel: () => {} }));
    const cell = dataCell('send_email');
    expect(cell.textContent).toBe(`Personal financial information${TOLD}`);
    expect(cell.querySelector('[data-told]')).not.toBeNull();
    expect(cell.querySelector('[data-seen-data]')).toBeNull();
    expect(cell.querySelector('button')).toBeNull();
    expect(cell.textContent).not.toContain('vehicle');
  });

  it('a system label alone isn’t a data label: the kinds seen still show', async () => {
    await mount(h(FootprintSection, { load: dataLoad, labels: toolLabelsOf({ ...SAMPLE_REGISTER, tools: [{ tool: 'get_account_summary', system: 'Core banking', dataTypes: [] }] }), onUseAsLabel: () => {} }));
    expect(dataCell('get_account_summary').querySelector('[data-seen-data="one"]')).not.toBeNull();
    expect(dataCell('get_account_summary').querySelector('button')).not.toBeNull();
  });

  it('one kind: the way and the kind in plain words, with no source tag of its own, never “You told us”', async () => {
    await mount(h(FootprintSection, { load: dataLoad }));
    const cell = dataCell('get_account_summary');
    expect(cell.querySelector('[data-seen-data="one"]')).not.toBeNull();
    expect(cell.textContent).toBe('Returned: card numbers');
    expect(cell.textContent).not.toContain(TOLD);
    expect(dataCell('deny_claim').textContent).toBe('Sent: email addresses');
  });

  it('several kinds both ways: one line per way, sent first, kinds most recent first', async () => {
    await mount(h(FootprintSection, { load: dataLoad }));
    const cell = dataCell('lookup_policy');
    expect(cell.querySelector('[data-seen-data="several"]')).not.toBeNull();
    expect([...cell.querySelectorAll('[data-data-way]')].map((l) => [l.getAttribute('data-data-way'), l.textContent])).toEqual([
      ['sent', 'Sent: email addresses, access keys'], ['back', 'Returned: card numbers'],
    ]);
    // “WhiteRoom saw” is said once, in the card’s header.
    expect(cell.textContent).not.toContain(SAW);
    expect(el.querySelector('[data-footprint] h4')!.parentElement!.textContent).toContain(SAW);
  });

  it('a cut list says there may be more; calls not read add nothing to the cell', async () => {
    await mount(h(FootprintSection, { load: dataLoad }));
    expect(dataCell('export_report').querySelector('[data-data-cut]')!.textContent).toBe(DATA_CUT);
    expect(dataCell('export_report').textContent).toBe(`Sent: vehicle IDsReturned: access keys${DATA_CUT}`);
    expect(dataCell('lookup_policy').querySelector('[data-data-cut]')).toBeNull();
    // archive_note has results not read and nothing seen: as any tool with nothing seen.
    expect(isDash(dataCell('archive_note'))).toBe(true);
  });

  it('nothing seen is a dash that reads “Not labeled yet”, with no mark and no button', async () => {
    await mount(h(FootprintSection, { load: dataLoad, onUseAsLabel: () => {} }));
    expect(dataCell('archive_note').querySelector('[data-seen-data="none"]')).not.toBeNull();
    expect(dataCell('archive_note').querySelector('button')).toBeNull();
    expect(dataCell('fetch_page').textContent).toBe(`—${DATA_CUT_NONE}`);
    expect(dataCell('fetch_page').querySelector(`[aria-label="${NOT_LABELED}"]`)).not.toBeNull();
    expect(dataCell('fetch_page').querySelector('button')).toBeNull();
    // A tool with no `data` at all.
    expect(isDash(dataCell('legacy_lookup'))).toBe(true);
    expect(dataCell('legacy_lookup').querySelector('[data-seen-data]')).toBeNull();
  });

  it('the System column is untouched, and the one line is added to what the footprint doesn’t show', async () => {
    await mount(h(FootprintSection, { load: dataLoad }));
    for (const t of DATA.tools) expect(isDash(systemCell(t.name))).toBe(true);
    expect(el.querySelector('[data-data-limit]')!.textContent).toBe(DATA_LIMIT);
    expect(el.querySelector('[data-seen-limit]')).toBeNull();
    // With places too, both lines.
    await render(h(FootprintSection, { load: { kind: 'ok', footprint: { ...DATA, tools: dataRisk.dataTools(true) } } }));
    expect(el.querySelector('[data-seen-limit]')!.textContent).toBe(SEEN_LIMIT);
    expect(el.querySelector('[data-data-limit]')!.textContent).toBe(DATA_LIMIT);
  });

  it('a value WhiteRoom saw and a label the owner gave are never in one cell, and only the owner’s is tagged', async () => {
    await mount(h(FootprintSection, { load: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN_DATA }, labels: toolLabelsOf(SAMPLE_REGISTER), onUseAsLabel: () => {} }));
    for (const r of el.querySelectorAll('[role="row"]')) {
      for (const cell of [r.children[2], r.children[3]]) {
        if (!cell) continue;
        expect(cell.querySelector('[data-told]') !== null && cell.querySelector('[data-seen-system], [data-seen-data]') !== null, cell.textContent ?? '').toBe(false);
        expect(cell.textContent).not.toContain(SAW);
        expect(cell.textContent?.includes(TOLD) ?? false, cell.textContent ?? '').toBe(cell.querySelector('[data-told]') !== null);
      }
    }
  });
});

describe('“Use as label” for data', () => {
  it('no button without the handler', async () => {
    await mount(h(FootprintSection, { load: dataLoad }));
    expect(el.querySelectorAll('[data-seen-data]').length).toBeGreaterThan(0);
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });

  it('with it: only for tools where a kind seen maps (card numbers, vehicle IDs), with the mapped types only', async () => {
    const onUseAsLabel = vi.fn();
    await mount(h(FootprintSection, { load: dataLoad, onUseAsLabel }));
    // lookup_policy (card), get_account_summary (card), send_email (VIN), export_report (VIN). deny_claim has only email addresses.
    expect(dataButtons().map((b) => b.closest('[role="row"]')!.children[0].textContent!.split('Used in')[0])).toEqual(['lookup_policy', 'get_account_summary', 'send_email', 'export_report']);
    expect(dataCell('deny_claim').querySelector('button')).toBeNull();
    await act(async () => { (dataCell('lookup_policy').querySelector('button') as HTMLButtonElement).click(); });
    expect(onUseAsLabel).toHaveBeenLastCalledWith('lookup_policy', { dataTypes: ['d19'] });
    await act(async () => { (dataCell('export_report').querySelector('button') as HTMLButtonElement).click(); });
    expect(onUseAsLabel).toHaveBeenLastCalledWith('export_report', { dataTypes: ['d22'] });
    expect(dataCell('export_report').querySelector('button')!.getAttribute('aria-label')).toBe(`${USE_AS_LABEL}: Vehicle data, including VIN for export_report`);
    // A text button on the value’s last line, not a full button under it (.wr-link keeps the 44px tap area on touch screens).
    for (const b of dataButtons()) {
      expect([b.className, b.getAttribute('type'), b.textContent]).toEqual(['wr-link', 'button', USE_AS_LABEL]);
      expect(b.previousElementSibling!.getAttribute('data-data-way')).toBe([...b.closest('[data-seen-data]')!.querySelectorAll('[data-data-way]')].at(-1)!.getAttribute('data-data-way'));
      expect((b.parentElement as HTMLElement).style.display).toBe('flex');
    }
  });

  it('a review’s page, the owner’s or a reviewer’s, stays as it was: no kinds, no button', async () => {
    const labels = toolLabelsOf(SAMPLE_REGISTER);
    expect(withoutSeen({ kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN_DATA })).toEqual({ kind: 'ok', footprint: SAMPLE_FOOTPRINT });
    for (const role of ['owner', 'reviewer'] as const) {
      const onDownload = vi.fn();
      await mount(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role, labels, footprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT } }));
      const plain = el.querySelector('[data-footprint]')!.outerHTML;
      await render(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role, labels, onDownload, footprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN_DATA } }));
      expect(el.querySelector('[data-footprint]')!.outerHTML).toBe(plain);
      expect(el.querySelector('[data-seen-data]')).toBeNull();
      expect(el.querySelector('[data-data-limit]')).toBeNull();
      expect(el.textContent).not.toContain('card numbers');
      expect(buttons(USE_AS_LABEL)).toHaveLength(0);
      await act(async () => { buttons('Download report')[0].click(); });
      expect(onDownload.mock.calls[0][2]).toEqual({ kind: 'ok', footprint: SAMPLE_FOOTPRINT });
      act(() => root?.unmount()); root = null; el.remove();
    }
  });

  it('an agent’s review: the owner gets it, a reviewer doesn’t, and neither does a page with no register form', async () => {
    const review = (register: ReturnType<typeof sampleRegister>, reviewer = false) => h(AgentReview, {
      fleetId: 'f1', agentId: 'quote-assist', packId: 'insurance', reviewer, preview: sampleReview('quote-assist'),
      previewFootprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_DATA }, previewRegister: register,
    });
    await mount(review(sampleRegister('empty')));
    // cancel_policy (card), read_claim (VIN), web_search (VIN).
    expect(dataButtons()).toHaveLength(3);
    await render(review(sampleRegister('reviewer')));
    expect(dataButtons()).toHaveLength(0);
    await render(review(sampleRegister('empty'), true));
    expect(dataButtons()).toHaveLength(0);
    await render(review(undefined));
    expect(dataButtons()).toHaveLength(0);
  });

  it('on an agent’s review it fills that tool’s data types in the form, focused, and saves nothing', async () => {
    await mount(h(AgentReview, {
      fleetId: 'f1', agentId: 'quote-assist', packId: 'insurance', preview: sampleReview('quote-assist'),
      previewFootprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_DATA }, previewRegister: sampleRegister('empty'),
    }));
    expect(dataSummary('cancel_policy')).toBe('Pick data types');
    await act(async () => { (dataCell('cancel_policy').querySelector('button') as HTMLButtonElement).click(); });
    expect(dataSummary('cancel_policy')).toBe('Personal financial information');
    expect(document.activeElement).toBe(el.querySelector('[data-tool-label="cancel_policy"] summary'));
    expect(input('System for cancel_policy')!.value).toBe('');
    expect(save).not.toHaveBeenCalled();
    // Not the owner's until saved.
    expect(dataCell('cancel_policy').querySelector('[data-seen-data]')).not.toBeNull();
    expect(dataCell('cancel_policy').querySelector('[data-told]')).toBeNull();
  });
});

describe('the register form’s data prefill', () => {
  const panel = (extra: Partial<Parameters<typeof RegisterPanelView>[0]> = {}) =>
    h(RegisterPanelView, { view: sampleRegister('full')!, agentId: 'quote-assist', fleetId: 'f1', toolNames: ['cancel_policy', 'deny_claim', 'read_claim', 'send_email'], ...extra });

  it('fills only empty data types, and keeps every other field of the draft', () => {
    const draft = { ...emptyEntry('a1'), useCase: 'Typed, not saved', tools: [{ tool: 'read_claim', system: 'Claims system', dataTypes: ['d15' as const] }, { tool: 'deny_claim', system: 'Claims core', dataTypes: [] }] };
    const filled = withPrefill(draft, { tool: 'cancel_policy', dataTypes: ['d19'] });
    expect(filled.tools.find((t) => t.tool === 'cancel_policy')).toEqual({ tool: 'cancel_policy', system: '', dataTypes: ['d19'] });
    expect({ ...filled, tools: filled.tools.filter((t) => t.tool !== 'cancel_policy') }).toEqual(draft);
    // A tool with a system and no data types keeps its system.
    expect(withPrefill(draft, { tool: 'deny_claim', dataTypes: ['d22'] }).tools.find((t) => t.tool === 'deny_claim')).toEqual({ tool: 'deny_claim', system: 'Claims core', dataTypes: ['d22'] });
    // Data types already there are the owner's: untouched, nothing added beside them.
    expect(withPrefill(draft, { tool: 'read_claim', dataTypes: ['d19'] })).toBe(draft);
    // Nothing to put in.
    expect(withPrefill(draft, { tool: 'cancel_policy', dataTypes: [] })).toBe(draft);
    expect(withPrefill(draft, { tool: 'cancel_policy' })).toBe(draft);
    expect(withPrefill(draft, { tool: 'cancel_policy', dataTypes: ['d99' as never] })).toBe(draft);
    // Sorted and once each.
    expect(withPrefill(draft, { tool: 'cancel_policy', dataTypes: ['d22', 'd19', 'd22'] }).tools.find((t) => t.tool === 'cancel_policy')!.dataTypes).toEqual(['d19', 'd22']);
  });

  it('goes into the live draft beside unsaved edits, and nothing is saved', async () => {
    const onPrefilled = vi.fn();
    await mount(panel());
    await type(el.querySelector('textarea')!, 'Edited and not saved');
    await type(input('System for cancel_policy')!, 'Typed by the owner');
    await render(panel({ prefill: { tool: 'cancel_policy', dataTypes: ['d19'] }, onPrefilled }));
    expect(dataSummary('cancel_policy')).toBe('Personal financial information');
    expect(onPrefilled).toHaveBeenCalledTimes(1);
    expect(el.querySelector('textarea')!.value).toBe('Edited and not saved');
    expect(input('System for cancel_policy')!.value).toBe('Typed by the owner');
    expect(dataSummary('read_claim')).toBe('Loss experience, Personal financial information');
    expect(save).not.toHaveBeenCalled();
  });

  it('never replaces data types the owner picked or saved, and a refused one focuses nothing', async () => {
    await mount(panel());
    await render(panel({ prefill: { tool: 'send_email', dataTypes: ['d22'] } }));
    expect(dataSummary('send_email')).toBe('Personal financial information');
    expect(document.activeElement).not.toBe(el.querySelector('[data-tool-label="send_email"] summary'));
    expect(save).not.toHaveBeenCalled();
  });

  it('while a save is in flight it waits, then goes in once the save has landed', async () => {
    let land!: (v: unknown) => void;
    const slowSave = vi.fn((_f: string, _a: string, entry: unknown) => new Promise((r) => { land = () => r({ ok: true, entry, updatedAt: '2026-12-06T12:00:00.000Z' }); }));
    const onPrefilled = vi.fn();
    const deps = { save: slowSave as never, note: async () => {} };
    await mount(panel({ deps }));
    await act(async () => { buttons('Save')[0].click(); });
    await render(panel({ deps, prefill: { tool: 'cancel_policy', dataTypes: ['d19'] }, onPrefilled }));
    expect(dataSummary('cancel_policy')).toBe('Pick data types');
    expect(onPrefilled).not.toHaveBeenCalled();
    await act(async () => { land(null); });
    await settle();
    expect(dataSummary('cancel_policy')).toBe('Personal financial information');
    expect(onPrefilled).toHaveBeenCalledTimes(1);
    expect(slowSave).toHaveBeenCalledTimes(1);
  });
});

describe('Data and Risk', () => {
  it('“Use as label” opens the register’s form with that tool’s data types filled, and saves nothing until Save', async () => {
    const sample = dataRisk.sampleReads({ data: true });
    const registerSave = vi.fn(async (_f: string, _a: string, entry: unknown) => ({ ok: true as const, entry: entry as never, updatedAt: '2026-12-06T12:00:00.000Z' }));
    await mount(h(DataRiskPage, {
      fleetId: dataRisk.SAMPLE_FLEET, userId: dataRisk.SAMPLE_USER, packs: dataRisk.samplePacks('owner'), onRetryPacks: () => {}, selectedParam: 'quote-assist', onSelect: () => {},
      reads: sample.reads, readRegister: sample.readRegister, registerDeps: { save: registerSave as never, note: async () => {} },
    }));
    await settle();
    // send_email has the owner's data types: no button there.
    expect(dataCell('send_email').textContent).toBe(`Personal financial information${TOLD}`);
    expect(dataButtons()).toHaveLength(3);
    await act(async () => { (dataCell('get_account_summary').querySelector('button') as HTMLButtonElement).click(); });
    await settle();
    expect(el.querySelector('[data-register-editing]')).not.toBeNull();
    expect(dataSummary('get_account_summary')).toBe('Personal financial information');
    expect(registerSave).not.toHaveBeenCalled();
    await act(async () => { buttons('Save')[0].click(); });
    await settle();
    expect(registerSave).toHaveBeenCalledTimes(1);
    expect(dataCell('get_account_summary').textContent).toBe(`Personal financial information${TOLD}`);
    expect(dataButtons()).toHaveLength(2);
  });

  it('where the register isn’t offered there is no form to open, so no button', async () => {
    const sample = dataRisk.sampleReads({ data: true, state: 'pack-off' });
    await mount(h(DataRiskPage, {
      fleetId: dataRisk.SAMPLE_FLEET, userId: dataRisk.SAMPLE_USER, packs: dataRisk.samplePacks('pack-off'), onRetryPacks: () => {}, selectedParam: 'quote-assist', onSelect: () => {},
      reads: sample.reads, readRegister: sample.readRegister,
    }));
    await settle();
    expect(el.querySelectorAll('[data-seen-data]').length).toBeGreaterThan(0);
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });
});

describe('without `data`', () => {
  // The footprint’s markup without `data`, stored once (regenerated Dec 7 for the System cell and tool-line wording, and again for the tidier Tools table). A read without `data` must give it byte for byte.
  const before = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'footprint-before-data.json'), 'utf8')) as Record<'plain' | 'plainNoLabels' | 'seen', string>;
  const cases = {
    plain: { load: { kind: 'ok' as const, footprint: SAMPLE_FOOTPRINT }, labels: toolLabelsOf(SAMPLE_REGISTER), onUseAsLabel: () => {} },
    plainNoLabels: { load: { kind: 'ok' as const, footprint: SAMPLE_FOOTPRINT } },
    seen: { load: { kind: 'ok' as const, footprint: SAMPLE_FOOTPRINT_SEEN }, labels: toolLabelsOf(SAMPLE_REGISTER), onUseAsLabel: () => {} },
  };
  for (const [name, props] of Object.entries(cases)) {
    it(`renders exactly as before: ${name}`, async () => {
      await mount(h(FootprintSection, props as never));
      expect(el.innerHTML).toBe(before[name as keyof typeof before]);
    });
  }

  it('with `data` the markup does change (the stored copy is not this build’s own)', async () => {
    await mount(h(FootprintSection, { load: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_DATA } }));
    expect(el.innerHTML).not.toBe(before.plainNoLabels);
  });
});

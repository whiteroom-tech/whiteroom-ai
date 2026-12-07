// @vitest-environment happy-dom
// Places a tool was asked to use (tool footprint spec Rev 2.1, sections 3 and
// 5): the footprint's System cell shows what WhiteRoom saw where the owner
// gave no label, the owner can put it in the register's form ("Use as
// label"), nothing is saved until they press Save, a reviewer never gets the
// button, and a read without `seen` renders exactly as before.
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
const { NOT_LABELED, SAW, SEEN_CUT, SEEN_CUT_NONE, SEEN_LIMIT, USE_AS_LABEL } = await import('@/lib/footprint');
const { emptyEntry, toolLabelsOf, TOLD } = await import('@/lib/agent-register');
const { REVIEW_STATES, SAMPLE_FOOTPRINT, SAMPLE_FOOTPRINT_SEEN, SAMPLE_REGISTER, sampleRegister } = await import('@/app/dev/industry/review-samples');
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
const text = () => el.textContent ?? '';
const buttons = (label: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent === label);
const input = (label: string) => el.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement | null;
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.clearAllMocks(); });

/** quote-assist's sample tools, one per state of the System cell. */
const SEEN: Footprint = { ...SAMPLE_FOOTPRINT, tools: dataRisk.SEEN_TOOLS };
const seenLoad = { kind: 'ok' as const, footprint: SEEN };
/** The System cell of one tool's row. */
const systemCell = (tool: string) => {
  const row = [...el.querySelectorAll('[role="row"]')].find((r) => r.children[0]?.textContent?.startsWith(tool));
  return row!.children[2] as HTMLElement;
};

describe('reading `seen`', () => {
  const tools = (seen: unknown) => SAMPLE_FOOTPRINT.tools.map((t, i) => (i === 0 ? { ...t, seen } : t));

  it('keeps one it can show', () => {
    const seen = { places: [{ place: 'crm.example', lastSeen: '2026-12-05T11:40:00.000Z' }], cut: false, notRead: 0 };
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(seen) })!.tools[0].seen).toEqual(seen);
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools({ places: [], cut: true, notRead: 4 }) })!.tools[0].seen).toEqual({ places: [], cut: true, notRead: 4 });
  });

  it('drops a malformed one and still reads the footprint', () => {
    const place = { place: 'crm.example', lastSeen: '2026-12-05T11:40:00.000Z' };
    const bad: unknown[] = [
      null, 'crm.example', 3, [], {}, { places: [place] }, { places: [place], cut: 'no', notRead: 0 }, { places: [place], cut: false, notRead: '0' },
      { places: [place], cut: false, notRead: -1 }, { places: 'crm.example', cut: false, notRead: 0 }, { places: [{ place: 3, lastSeen: 'x' }], cut: false, notRead: 0 },
      { places: [{ place: 'crm.example' }], cut: false, notRead: 0 }, { places: [{ place: ' ', lastSeen: 'x' }], cut: false, notRead: 0 }, { places: ['crm.example'], cut: false, notRead: 0 },
    ];
    for (const seen of bad) {
      const read = readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools(seen) });
      expect(read, JSON.stringify(seen)).not.toBeNull();
      expect(read!.tools[0]).not.toHaveProperty('seen');
      expect(read!.tools[0].name).toBe(SAMPLE_FOOTPRINT.tools[0].name);
      expect(read!.tools).toHaveLength(SAMPLE_FOOTPRINT.tools.length);
    }
    // A good one beside a bad one is kept.
    const mixed = readFootprint({ ...SAMPLE_FOOTPRINT, tools: SAMPLE_FOOTPRINT.tools.map((t, i) => ({ ...t, seen: i === 0 ? 'bad' : { places: [place], cut: false, notRead: 0 } })) })!;
    expect(mixed.tools[0]).not.toHaveProperty('seen');
    expect(mixed.tools[1].seen?.places[0].place).toBe('crm.example');
  });

  it('drops one whose place is too long or carries a hidden character', () => {
    const at = '2026-12-05T11:40:00.000Z';
    const good = { place: 'crm.example', lastSeen: at };
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools({ places: [{ place: 'x'.repeat(80), lastSeen: at }], cut: false, notRead: 0 }) })!.tools[0].seen?.places).toHaveLength(1);
    // Too long; a control character; a zero-width space; a right-to-left override; a BOM; a line separator.
    for (const place of ['x'.repeat(81), 'crm\u0007.example', 'crm\u200b.example', 'elpmaxe\u202e.mrc', '\ufeffcrm.example', 'crm\u2028.example', 'crm\n.example', '']) {
      const read = readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools({ places: [good, { place, lastSeen: at }], cut: false, notRead: 0 }) });
      expect(read, JSON.stringify(place)).not.toBeNull();
      expect(read!.tools[0], JSON.stringify(place)).not.toHaveProperty('seen');
    }
  });

  it('keeps at most 20 places, and a repeated place once (the first)', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ place: `s${i}.example`, lastSeen: `2026-12-05T11:${String(59 - i).padStart(2, '0')}:00.000Z` }));
    const kept = readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools({ places: many, cut: true, notRead: 1 }) })!.tools[0].seen!;
    expect(kept.places).toEqual(many.slice(0, 20));
    expect(kept).toMatchObject({ cut: true, notRead: 1 });
    const repeated = [{ place: 'crm.example', lastSeen: 'first' }, { place: 'docs.example', lastSeen: 'x' }, { place: 'crm.example', lastSeen: 'second' }];
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, tools: tools({ places: repeated, cut: false, notRead: 0 }) })!.tools[0].seen!.places).toEqual(repeated.slice(0, 2));
  });

  it('without the field the reply is read as it was', () => {
    expect(readFootprint(SAMPLE_FOOTPRINT)).toBe(SAMPLE_FOOTPRINT);
    for (const t of readFootprint(SAMPLE_FOOTPRINT)!.tools) expect(t).not.toHaveProperty('seen');
  });

  describe('over the wire', () => {
    const fetchMock = vi.fn();
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
    afterEach(() => vi.unstubAllGlobals());

    it('the owner’s read keeps it; a read that names a review (a reviewer’s) never does', async () => {
      fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT_SEEN, fleetId: 'f1' }));
      expect((await client.agentFootprint('f1', 'quote-assist')).tools[0].seen?.places).toHaveLength(3);
      for (const t of (await client.agentFootprint('f1', 'quote-assist', 'rv1')).tools) expect(t).not.toHaveProperty('seen');
    });
  });
});

describe('the System cell', () => {
  it('the owner’s label stays as it was, and what WhiteRoom saw isn’t put beside it', async () => {
    await mount(h(FootprintSection, { load: seenLoad, labels: toolLabelsOf({ ...SAMPLE_REGISTER, tools: [{ tool: 'send_email', system: 'Email gateway', dataTypes: [] }] }), onUseAsLabel: () => {} }));
    const cell = systemCell('send_email');
    expect(cell.querySelector('[data-told]')).not.toBeNull();
    expect(cell.textContent).toBe(`Email gateway${TOLD}`);
    expect(cell.querySelector('[data-seen-system]')).toBeNull();
    expect(cell.querySelector('button')).toBeNull();
    expect(cell.textContent).not.toContain('mail.example');
  });

  it('one place: the place, marked “WhiteRoom saw”, never “You told us”', async () => {
    await mount(h(FootprintSection, { load: seenLoad }));
    const cell = systemCell('get_account_summary');
    expect(cell.querySelector('[data-seen-system="one"]')).not.toBeNull();
    expect(cell.textContent).toBe(`core-banking.example${SAW}`);
    expect(cell.querySelector('details')).toBeNull();
    expect(cell.textContent).not.toContain(TOLD);
  });

  it('several: the most recent, “+N” for the rest, and the whole list on a tap', async () => {
    await mount(h(FootprintSection, { load: seenLoad }));
    const cell = systemCell('lookup_policy');
    expect(cell.querySelector('[data-seen-system="several"]')).not.toBeNull();
    expect(cell.querySelector('summary')!.textContent).toBe('policy-admin.example +2');
    expect([...cell.querySelectorAll('details li')].map((li) => li.textContent)).toEqual(['crm.example', 'docs.example']);
    // The open list is the whole list: no title repeats it.
    expect(cell.querySelector('details')!.hasAttribute('title')).toBe(false);
    expect(cell.textContent).toContain(SAW);
    expect(cell.textContent).not.toContain(TOLD);
  });

  it('a list that was cut says there may be more', async () => {
    await mount(h(FootprintSection, { load: seenLoad }));
    const cell = systemCell('export_report');
    expect(cell.querySelector('summary')!.textContent).toBe('rates-and-filings-lookup.example +1');
    expect(cell.querySelector('[data-seen-cut]')!.textContent).toBe(SEEN_CUT);
    expect(systemCell('lookup_policy').querySelector('[data-seen-cut]')).toBeNull();
  });

  it('nothing seen reads “Not labeled yet”, with no mark and no button', async () => {
    await mount(h(FootprintSection, { load: seenLoad, onUseAsLabel: () => {} }));
    const none = systemCell('deny_claim');
    expect(none.textContent).toBe(NOT_LABELED);
    expect(none.querySelector('button')).toBeNull();
    // Nothing shown and a cap reached: it says places may be missing.
    const cut = systemCell('fetch_page');
    expect(cut.textContent).toBe(`${NOT_LABELED}${SEEN_CUT_NONE}`);
    expect(cut.querySelector('button')).toBeNull();
    // A tool with no `seen` at all.
    expect(systemCell('legacy_lookup').textContent).toBe(NOT_LABELED);
    expect(systemCell('legacy_lookup').querySelector('[data-seen-system]')).toBeNull();
  });

  it('the Data column is untouched, and the one line is added to what the footprint doesn’t show', async () => {
    await mount(h(FootprintSection, { load: seenLoad }));
    for (const t of SEEN.tools) expect((systemCell(t.name).nextElementSibling as HTMLElement).textContent).toBe(NOT_LABELED);
    expect(el.querySelector('[data-seen-limit]')!.textContent).toBe(SEEN_LIMIT);
  });
});

describe('“Use as label”', () => {
  it('no button without onUseAsLabel', async () => {
    await mount(h(FootprintSection, { load: seenLoad }));
    expect(el.querySelectorAll('[data-seen-system]').length).toBeGreaterThan(0);
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });

  it('with it: one per unlabeled tool with a place, and it names the tool and the most recent place', async () => {
    const onUseAsLabel = vi.fn();
    await mount(h(FootprintSection, { load: seenLoad, onUseAsLabel, labels: toolLabelsOf({ ...SAMPLE_REGISTER, tools: [{ tool: 'send_email', system: 'Email gateway', dataTypes: [] }] }) }));
    // lookup_policy, get_account_summary, export_report.
    expect(buttons(USE_AS_LABEL)).toHaveLength(3);
    await act(async () => { systemCell('lookup_policy').querySelector('button')!.click(); });
    expect(onUseAsLabel).toHaveBeenCalledExactlyOnceWith('lookup_policy', 'policy-admin.example');
  });

  it('a label with only data types still has no system, so the place and the button show', async () => {
    await mount(h(FootprintSection, { load: seenLoad, onUseAsLabel: () => {}, labels: toolLabelsOf({ ...SAMPLE_REGISTER, tools: [{ tool: 'get_account_summary', system: '', dataTypes: ['d19'] }] }) }));
    expect(systemCell('get_account_summary').querySelector('button')!.textContent).toBe(USE_AS_LABEL);
    expect((systemCell('get_account_summary').nextElementSibling as HTMLElement).querySelector('[data-told]')).not.toBeNull();
  });

  it('a review’s page, the owner’s or a reviewer’s, stays as it was: no places, no button, the report’s footprint', async () => {
    const labels = toolLabelsOf(SAMPLE_REGISTER);
    for (const role of ['owner', 'reviewer'] as const) {
      const onDownload = vi.fn();
      await mount(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role, labels, footprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT } }));
      const plain = el.querySelector('[data-footprint]')!.outerHTML;
      await render(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role, labels, onDownload, footprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN } }));
      expect(el.querySelector('[data-footprint]')!.outerHTML).toBe(plain);
      expect(el.querySelector('[data-seen-system]')).toBeNull();
      expect(el.querySelector('[data-seen-limit]')).toBeNull();
      expect(text()).not.toContain('policy-admin.example');
      expect(buttons(USE_AS_LABEL)).toHaveLength(0);
      // The downloaded report is given the same footprint the page shows.
      await act(async () => { buttons('Download report')[0].click(); });
      expect(onDownload.mock.calls[0][2]).toEqual({ kind: 'ok', footprint: SAMPLE_FOOTPRINT });
      act(() => root?.unmount()); root = null; el.remove();
    }
  });

  it('an agent’s review: the owner gets it, a reviewer doesn’t, and neither does a page with no register form', async () => {
    const review = (register: ReturnType<typeof sampleRegister>, reviewer = false) => h(AgentReview, {
      fleetId: 'f1', agentId: 'quote-assist', packId: 'insurance', reviewer, preview: sampleReview('quote-assist'),
      previewFootprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN }, previewRegister: register,
    });
    await mount(review(sampleRegister('empty')));
    expect(buttons(USE_AS_LABEL).length).toBeGreaterThan(0);
    await render(review(sampleRegister('reviewer')));
    expect(el.querySelectorAll('[data-seen-system]').length).toBeGreaterThan(0);
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
    await render(review(sampleRegister('empty'), true));
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
    await render(review(undefined));
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });

  it('on an agent’s review it fills that tool’s system in the form, focused, and saves nothing', async () => {
    await mount(h(AgentReview, {
      fleetId: 'f1', agentId: 'quote-assist', packId: 'insurance', preview: sampleReview('quote-assist'),
      previewFootprint: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN }, previewRegister: sampleRegister('empty'),
    }));
    expect(input('System for cancel_policy')!.value).toBe('');
    await act(async () => { systemCell('cancel_policy').querySelector('button')!.click(); });
    expect(input('System for cancel_policy')!.value).toBe('policy-admin.example');
    expect(document.activeElement).toBe(input('System for cancel_policy'));
    expect(save).not.toHaveBeenCalled();
    // Not the owner's until saved: the footprint still marks it "WhiteRoom saw".
    expect(systemCell('cancel_policy').textContent).toContain(SAW);
    expect(systemCell('cancel_policy').querySelector('[data-told]')).toBeNull();
  });
});

describe('the register form’s prefill', () => {
  const panel = (extra: Partial<Parameters<typeof RegisterPanelView>[0]> = {}) =>
    h(RegisterPanelView, { view: sampleRegister('full')!, agentId: 'quote-assist', fleetId: 'f1', toolNames: ['cancel_policy', 'deny_claim', 'read_claim', 'send_email'], ...extra });

  it('fills only an empty system, and keeps every other field of the draft', () => {
    const draft = { ...emptyEntry('a1'), useCase: 'Typed, not saved', tools: [{ tool: 'read_claim', system: 'Claims system', dataTypes: ['d15' as const] }, { tool: 'deny_claim', system: '', dataTypes: ['d19' as const] }] };
    const filled = withPrefill(draft, { tool: 'cancel_policy', system: 'policy-admin.example' });
    expect(filled.tools.find((t) => t.tool === 'cancel_policy')).toEqual({ tool: 'cancel_policy', system: 'policy-admin.example', dataTypes: [] });
    expect({ ...filled, tools: filled.tools.filter((t) => t.tool !== 'cancel_policy') }).toEqual(draft);
    // A tool with data types and no system keeps its data types.
    expect(withPrefill(draft, { tool: 'deny_claim', system: 'claims-core.example' }).tools.find((t) => t.tool === 'deny_claim')).toEqual({ tool: 'deny_claim', system: 'claims-core.example', dataTypes: ['d19'] });
    // A system already there is the owner's: untouched.
    expect(withPrefill(draft, { tool: 'read_claim', system: 'claims-core.example' })).toBe(draft);
    expect(withPrefill(draft, { tool: 'cancel_policy', system: '  ' })).toBe(draft);
    // Never longer than the form allows.
    expect(withPrefill(draft, { tool: 'cancel_policy', system: 'x'.repeat(200) }).tools.find((t) => t.tool === 'cancel_policy')!.system).toHaveLength(80);
  });

  it('goes into the live draft beside unsaved edits, is focused, and nothing is saved', async () => {
    const onPrefilled = vi.fn();
    await mount(panel());
    await type(el.querySelector('textarea')!, 'Edited and not saved');
    await type(input('System for deny_claim')!, 'Typed by the owner');
    await render(panel({ prefill: { tool: 'cancel_policy', system: 'policy-admin.example' }, onPrefilled }));
    expect(input('System for cancel_policy')!.value).toBe('policy-admin.example');
    expect(document.activeElement).toBe(input('System for cancel_policy'));
    expect(onPrefilled).toHaveBeenCalledTimes(1);
    // Every other unsaved edit and saved label is as it was.
    expect(el.querySelector('textarea')!.value).toBe('Edited and not saved');
    expect(input('System for deny_claim')!.value).toBe('Typed by the owner');
    expect(input('System for read_claim')!.value).toBe('Claims system');
    expect(input('System for send_email')!.value).toBe('Email gateway');
    expect(save).not.toHaveBeenCalled();
  });

  it('never replaces a system the owner typed or saved', async () => {
    await mount(panel());
    await type(input('System for deny_claim')!, 'Typed by the owner');
    await render(panel({ prefill: { tool: 'deny_claim', system: 'claims-core.example' } }));
    expect(input('System for deny_claim')!.value).toBe('Typed by the owner');
    await render(panel({ prefill: { tool: 'read_claim', system: 'claims-core.example' } }));
    expect(input('System for read_claim')!.value).toBe('Claims system');
    expect(save).not.toHaveBeenCalled();
  });

  it('a prefill that is refused focuses nothing, then or later', async () => {
    await mount(panel());
    await render(panel({ prefill: { tool: 'read_claim', system: 'claims-core.example' } }));
    expect(document.activeElement).not.toBe(input('System for read_claim'));
    // A later change to the draft doesn't send focus to that row.
    await type(el.querySelector('textarea')!, 'Something else');
    await type(input('System for deny_claim')!, 'Typed');
    expect(document.activeElement).not.toBe(input('System for read_claim'));
    expect(input('System for read_claim')!.value).toBe('Claims system');
  });

  it('while a save is in flight it isn’t applied, so nothing vanishes when the save lands', async () => {
    let land!: (v: unknown) => void;
    const slowSave = vi.fn((_f: string, _a: string, entry: unknown) => new Promise((r) => { land = () => r({ ok: true, entry, updatedAt: '2026-12-06T12:00:00.000Z' }); }));
    const onPrefilled = vi.fn();
    const deps = { save: slowSave as never, note: async () => {} };
    await mount(panel({ deps }));
    await act(async () => { buttons('Save')[0].click(); });
    expect(slowSave).toHaveBeenCalledTimes(1);
    await render(panel({ deps, prefill: { tool: 'cancel_policy', system: 'policy-admin.example' }, onPrefilled }));
    expect(input('System for cancel_policy')!.value).toBe('');
    expect(onPrefilled).toHaveBeenCalledTimes(1);
    await act(async () => { land(null); });
    await settle();
    expect(input('System for cancel_policy')!.value).toBe('');
    expect(document.activeElement).not.toBe(input('System for cancel_policy'));
    // Once the save has landed, the same button works.
    await render(panel({ deps, prefill: { tool: 'cancel_policy', system: 'policy-admin.example' }, onPrefilled }));
    expect(input('System for cancel_policy')!.value).toBe('policy-admin.example');
    expect(slowSave).toHaveBeenCalledTimes(1);
  });

  it('a reviewer’s read-only register ignores it', async () => {
    await mount(h(RegisterPanelView, { view: sampleRegister('reviewer')!, agentId: 'quote-assist', fleetId: 'f1', prefill: { tool: 'cancel_policy', system: 'policy-admin.example' } }));
    expect(el.querySelector('[data-register="read-only"]')).not.toBeNull();
    expect(text()).not.toContain('policy-admin.example');
  });
});

describe('Data and Risk', () => {
  async function page(opts: Parameters<typeof dataRisk.sampleReads>[0] = {}) {
    const sample = dataRisk.sampleReads(opts);
    const registerSave = vi.fn(async (_f: string, _a: string, entry: unknown) => ({ ok: true as const, entry: entry as never, updatedAt: '2026-12-06T12:00:00.000Z' }));
    await mount(h(DataRiskPage, {
      fleetId: dataRisk.SAMPLE_FLEET, userId: dataRisk.SAMPLE_USER, packs: dataRisk.samplePacks(opts.state ?? 'owner'), onRetryPacks: () => {}, selectedParam: 'quote-assist', onSelect: () => {},
      reads: sample.reads, readRegister: sample.readRegister, registerDeps: { save: registerSave as never, note: async () => {} },
    }));
    await settle();
    return registerSave;
  }

  it('“Use as label” opens the register’s form with that tool’s system filled, and saves nothing until Save', async () => {
    const registerSave = await page({ seen: true });
    expect(el.querySelector('[data-register-editing]')).toBeNull();
    // send_email has the owner's label: no button there.
    expect(systemCell('send_email').textContent).toBe(`Email gateway${TOLD}`);
    expect(buttons(USE_AS_LABEL)).toHaveLength(3);
    await act(async () => { systemCell('lookup_policy').querySelector('button')!.click(); });
    await settle();
    expect(el.querySelector('[data-register-editing]')).not.toBeNull();
    expect(input('System for lookup_policy')!.value).toBe('policy-admin.example');
    expect(input('System for send_email')!.value).toBe('Email gateway');
    expect(input('System for get_account_summary')!.value).toBe('');
    expect(registerSave).not.toHaveBeenCalled();
    expect(systemCell('lookup_policy').textContent).toContain(SAW);

    // A second one goes into the same open form, beside the first.
    await act(async () => { systemCell('get_account_summary').querySelector('button')!.click(); });
    await settle();
    expect(input('System for lookup_policy')!.value).toBe('policy-admin.example');
    expect(input('System for get_account_summary')!.value).toBe('core-banking.example');
    expect(registerSave).not.toHaveBeenCalled();

    // Saved by the owner, it is theirs: "You told us", and the button goes.
    await act(async () => { buttons('Save')[0].click(); });
    await settle();
    expect(registerSave).toHaveBeenCalledTimes(1);
    expect(systemCell('lookup_policy').textContent).toBe(`policy-admin.example${TOLD}`);
    expect(systemCell('lookup_policy').querySelector('button')).toBeNull();
    expect(buttons(USE_AS_LABEL)).toHaveLength(1);
  });

  it('Done, then Edit, opens the form without the place put in again', async () => {
    await page({ seen: true });
    await act(async () => { systemCell('lookup_policy').querySelector('button')!.click(); });
    await settle();
    await act(async () => { buttons('Done')[0].click(); });
    expect(el.querySelector('[data-register-editing]')).toBeNull();
    await act(async () => { buttons('Edit')[0].click(); });
    expect(input('System for lookup_policy')!.value).toBe('');
  });

  it('Edit still opens the form, and Done closes it', async () => {
    await page();
    await act(async () => { buttons('Edit')[0].click(); });
    expect(el.querySelector('[data-register-editing]')).not.toBeNull();
    await act(async () => { buttons('Done')[0].click(); });
    expect(el.querySelector('[data-register-editing]')).toBeNull();
  });

  it('where the register isn’t offered there is no form to open, so no button', async () => {
    await page({ seen: true, state: 'pack-off' });
    expect(el.querySelectorAll('[data-seen-system]').length).toBeGreaterThan(0);
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });
});

describe('without `seen`', () => {
  it('the footprint renders the same with or without the owner’s handler, and with nothing of this feature in it', async () => {
    const load = { kind: 'ok' as const, footprint: SAMPLE_FOOTPRINT };
    const labels = toolLabelsOf(SAMPLE_REGISTER);
    await mount(h(FootprintSection, { load, labels }));
    const plain = el.innerHTML;
    await render(h(FootprintSection, { load, labels, onUseAsLabel: () => {} }));
    expect(el.innerHTML).toBe(plain);
    expect(plain).not.toContain('data-seen');
    expect(plain).not.toContain(USE_AS_LABEL);
    expect(plain).not.toContain(SEEN_LIMIT);
    expect(plain).not.toContain('<details');
    // The System column keeps its width.
    expect(plain).toContain('minmax(96px, .7fr)');
    expect(el.querySelectorAll('[data-footprint] li')).toHaveLength(5);
  });

  it('is the markup a footprint with `seen` stripped gives', async () => {
    await mount(h(FootprintSection, { load: { kind: 'ok', footprint: SAMPLE_FOOTPRINT } }));
    const plain = el.innerHTML;
    const stripped: Footprint = { ...SAMPLE_FOOTPRINT_SEEN, tools: SAMPLE_FOOTPRINT_SEEN.tools.map(({ seen: _seen, ...t }) => t) };
    await render(h(FootprintSection, { load: { kind: 'ok', footprint: stripped }, onUseAsLabel: () => {} }));
    expect(el.innerHTML).toBe(plain);
    await render(h(FootprintSection, { load: { kind: 'ok', footprint: SAMPLE_FOOTPRINT_SEEN } }));
    expect(el.innerHTML).not.toBe(plain);
  });

  it('Data and Risk shows no button and no place', async () => {
    const sample = dataRisk.sampleReads();
    await mount(h(DataRiskPage, {
      fleetId: dataRisk.SAMPLE_FLEET, userId: dataRisk.SAMPLE_USER, packs: dataRisk.samplePacks('owner'), onRetryPacks: () => {}, selectedParam: 'quote-assist', onSelect: () => {},
      reads: sample.reads, readRegister: sample.readRegister,
    }));
    await settle();
    expect(el.querySelector('[data-footprint]')).not.toBeNull();
    expect(el.querySelector('[data-seen-system]')).toBeNull();
    expect(buttons(USE_AS_LABEL)).toHaveLength(0);
  });
});

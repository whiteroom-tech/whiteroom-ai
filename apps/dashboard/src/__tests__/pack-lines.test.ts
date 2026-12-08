// @vitest-environment happy-dom
// Compliance checks › Lines written (insurance pack lines written spec §6):
// reading the lines from pack_status, the owner's line and dialog, the
// reviewer's words only, the regulations note, a type with no rules for the
// lines written, and the readable report's header line. Made-up lines and
// sources only (the repo is public).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));

const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { ReviewBody } = await import('@/components/agent/AgentReview');
const { PackLines, linesToSave, LINES_DIALOG_NOTE } = await import('@/components/audit/PackLines');
const { readLinesWritten, readPackLines, readPackStatus } = await import('@/lib/whiteroom/client');
const { agentRulesLine, linesWrittenText, linesWrittenWords, NONE_FOR_LINES } = await import('@/lib/packs');
const { listedForNote } = await import('@/components/audit/PackRegulations');
const { examExportHtml } = await import('@/lib/exam-export-report');
const { ExamExportPanel } = await import('@/components/audit/ExamExport');
const { packLinesSet } = await import('@/lib/whiteroom/client');
const { sampleSignedExport } = await import('@/app/dev/industry/export-samples');
const { sampleReview, sampleStatus, sampleView, SAMPLE_LINES, SAMPLE_NOW, withAgentRules, withSampleLines, withSampleTypes } = await import('@/app/dev/industry/sample');

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const linesLine = () => el.querySelector('[data-lines-written]');
const button = (name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const boxes = () => [...el.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
const click = (n: Element) => act(async () => { (n as HTMLElement).click(); });
// happy-dom has no showModal: the dialog's contents render either way.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };

describe('reading pack.lines and pack.linesWritten', () => {
  it('reads good lines, and [] for missing or malformed', () => {
    expect(readPackLines(SAMPLE_LINES)).toEqual(SAMPLE_LINES);
    for (const bad of [undefined, null, 'x', [{ id: 1, label: 'A' }], [{ id: 'a' }]]) expect(readPackLines(bad)).toEqual([]);
  });

  it('reads the written ids only when each is one of the lines; anything else is null (not set)', () => {
    expect(readLinesWritten(['line_b'], SAMPLE_LINES)).toEqual(['line_b']);
    for (const bad of [undefined, null, [], ['line_z'], 'line_a', [1]]) expect(readLinesWritten(bad, SAMPLE_LINES)).toBeNull();
  });

  it('an older engine still loads, with no lines', () => {
    const { flags: _f, signoffAsOf: _s, signoffComplete: _c, ...st } = sampleStatus();
    const got = readPackStatus(JSON.parse(JSON.stringify(st)))!;
    expect(got.pack).toMatchObject({ lines: [], linesWritten: null });
    const withLines = readPackStatus(JSON.parse(JSON.stringify({ ...st, pack: { ...st.pack, lines: SAMPLE_LINES, linesWritten: ['line_a'] } })))!;
    expect(withLines.pack).toMatchObject({ lines: SAMPLE_LINES, linesWritten: ['line_a'] });
    const src = Object.keys(st.pack.sources)[0];
    const odd = readPackStatus(JSON.parse(JSON.stringify({ ...st, pack: { ...st.pack, sources: { ...st.pack.sources, [src]: { ...st.pack.sources[src], lines: 'line_a' } } } })))!;
    expect(odd.pack.sources[src].lines).toBeUndefined();
    const good = readPackStatus(JSON.parse(JSON.stringify({ ...st, pack: { ...st.pack, sources: { ...st.pack.sources, [src]: { ...st.pack.sources[src], lines: ['line_a'] } } } })))!;
    expect(good.pack.sources[src].lines).toEqual(['line_a']);
  });
});

describe('the words', () => {
  it('All when not set, else the labels in the pack order', () => {
    expect(linesWrittenText(SAMPLE_LINES, null)).toBe('All');
    expect(linesWrittenText(SAMPLE_LINES, ['line_b', 'line_a'])).toBe('Sample line A, Sample line B');
    expect(linesWrittenWords({ lines: SAMPLE_LINES, linesWritten: null })).toBeNull();
    expect(linesWrittenWords({ lines: SAMPLE_LINES, linesWritten: ['line_b'] })).toBe('Sample line B');
  });

  it('every box ticked saves null, so a line added later shows', () => {
    expect(linesToSave(SAMPLE_LINES, new Set(['line_a', 'line_b']))).toBeNull();
    expect(linesToSave(SAMPLE_LINES, new Set(['line_b']))).toEqual(['line_b']);
  });
});

describe('the Compliance page', () => {
  // The whole page for an older engine is pinned against main's render in agent-rules-baseline.test.ts (sampleView has no lines).
  it('an older engine: no Lines written line', async () => {
    await mount(h(IndustryStatus, { view: sampleView(), now: SAMPLE_NOW, fleetId: 'f1', onLinesSaved: () => {} }));
    expect(linesLine()).toBeNull();
    expect(el.querySelector('[data-listed-for]')).toBeNull();
  });

  it('the owner: All, then Change opens the dialog with every box ticked; Save is off with none ticked', async () => {
    const saved = vi.fn(async () => {});
    const onSaved = vi.fn();
    await mount(h(IndustryStatus, { view: withSampleLines(sampleView(), 'unset'), now: SAMPLE_NOW, fleetId: 'f1', onLinesSaved: onSaved, linesSave: saved }));
    expect(linesLine()!.textContent).toBe('Lines written: AllChange');
    await click(button('Change')!);
    expect(el.textContent).toContain('Lines you write');
    expect(el.textContent).toContain(LINES_DIALOG_NOTE);
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    for (const b of boxes()) await click(b);
    expect(button('Save')!.disabled).toBe(true);
    await click(boxes()[1]);
    await click(button('Save')!);
    await flush();
    expect(saved).toHaveBeenCalledWith(['line_b']);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(el.querySelector('dialog')!.open).toBe(false);
  });

  it('every box ticked sends null', async () => {
    const saved = vi.fn(async () => {});
    await mount(h(IndustryStatus, { view: withSampleLines(sampleView(), 'set'), now: SAMPLE_NOW, fleetId: 'f1', onLinesSaved: () => {}, linesSave: saved }));
    await click(button('Change')!);
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
    await click(boxes()[0]);
    await click(button('Save')!);
    await flush();
    expect(saved).toHaveBeenCalledWith(null);
  });

  it('a failed save is said in the dialog, which stays open', async () => {
    const onSaved = vi.fn();
    await mount(h(IndustryStatus, { view: withSampleLines(sampleView(), 'unset'), now: SAMPLE_NOW, fleetId: 'f1', onLinesSaved: onSaved, linesSave: async () => { throw new Error('x'); } }));
    await click(button('Change')!);
    await click(button('Save')!);
    await flush();
    expect(el.querySelector('[role=alert]')!.textContent).toBe('Couldn’t save the lines. Try again.');
    expect(onSaved).not.toHaveBeenCalled();
    expect(el.querySelector('dialog')!.open).toBe(true);
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('lines set: the words, the regulations note, and the rate law gone from the list', async () => {
    await mount(h(IndustryStatus, { view: withSampleLines(sampleView(), 'set'), now: SAMPLE_NOW, fleetId: 'f1', onLinesSaved: () => {} }));
    expect(linesLine()!.textContent).toBe('Lines written: Sample line BChange');
    expect(el.querySelector('[data-listed-for]')!.textContent).toBe(listedForNote('Sample line B'));
    expect(el.querySelector('[data-regulation="sample_law_303"]')).toBeNull();
    expect(el.querySelector('[data-regulation="sample_act_202"]')).not.toBeNull();
  });

  it('a reviewer: the words only, no Change', async () => {
    const v = withSampleLines(sampleView(), 'set');
    await mount(h(IndustryStatus, { view: { ...v, reviewer: true }, reviewFleet: 'f1', now: SAMPLE_NOW }));
    expect(linesLine()!.textContent).toBe('Lines written: Sample line B');
    expect(button('Change')).toBeUndefined();
  });

  it('a type with no rules for the lines written says so under the agent', async () => {
    await mount(h(IndustryStatus, { view: withSampleLines(withAgentRules(sampleView(), 'on'), 'empty'), now: SAMPLE_NOW }));
    const rows = [...el.querySelectorAll<HTMLElement>('[data-agent-rules]')].map((n) => n.textContent);
    expect(rows).toContain(`Pricing desk · ${NONE_FOR_LINES}`);
  });
});

describe('agentRulesLine and the review', () => {
  it('a type with refs: [] reads as none for the lines written', () => {
    const v = withSampleLines(withSampleTypes(sampleView()), 'empty');
    expect(agentRulesLine(v.status.pack.sources, v.status.pack.agentTypes, 'reserves', true)).toBe(`Pricing desk · ${NONE_FOR_LINES}`);
    // No lines set: a type with no refs is just its label, as before.
    expect(agentRulesLine(v.status.pack.sources, v.status.pack.agentTypes, 'reserves', false)).toBe('Pricing desk');
  });

  it('the review shows the intro and the none line, not an empty list', async () => {
    await mount(h(ReviewBody, { agentId: 'claims-intake', view: withSampleLines(withSampleTypes(sampleReview('claims-intake')), 'empty'), area: 'reserves' } as never));
    expect(el.querySelector('[data-none-for-lines]')!.textContent).toBe(`${NONE_FOR_LINES}.`);
    expect(el.querySelector('[data-agent-rules-block] ul')).toBeNull();
  });

  it('no lines set: a type with no rules shows no none line, as before', async () => {
    const v = withSampleLines(withSampleTypes(sampleReview('claims-intake')), 'empty');
    const unset = { ...v, status: { ...v.status, pack: { ...v.status.pack, linesWritten: null } } };
    await mount(h(ReviewBody, { agentId: 'claims-intake', view: unset, area: 'reserves' } as never));
    expect(el.querySelector('[data-agent-rules-block]')).not.toBeNull();
    expect(el.querySelector('[data-none-for-lines]')).toBeNull();
  });
});

describe('the readable report', () => {
  it('says the lines when set, and nothing otherwise; the signed export is unchanged', () => {
    const signed = sampleSignedExport(true);
    const before = JSON.stringify(signed);
    expect(examExportHtml(signed, null, 'Sample line B')).toContain('<p class="muted" data-lines-written>Lines written: Sample line B</p>');
    expect(examExportHtml(signed)).not.toContain('data-lines-written');
    expect(JSON.stringify(signed)).toBe(before);
  });
});

describe('the readable report, through the panel', () => {
  it('the panel hands the lines to the readable copy', async () => {
    const signed = sampleSignedExport(true);
    const save = vi.fn();
    await mount(h(ExamExportPanel, { fleetId: 'f1', packId: 'insurance', run: vi.fn(async () => ({ ok: true as const, file: '{}', signed, signature: 'verified' as const, leftOut: null })), save, linesWritten: 'Sample line B' }));
    await click(button('Download exam export')!);
    await flush();
    await click(button('Download readable copy')!);
    expect(await (save.mock.calls[1][0] as Blob).text()).toContain('Lines written: Sample line B');
  });
});

describe('packLinesSet', () => {
  const fetchMock = vi.fn();
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset(); });

  it('sends the lines, null included, and reads the saved lines back', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(reply({ success: true, changed: true, lines: null }));
    expect(await packLinesSet('f1', 'insurance', null)).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toMatchObject({ action: 'pack_lines_set', fleet_id: 'f1', pack_id: 'insurance', lines: null });
    fetchMock.mockResolvedValue(reply({ success: true, changed: false, lines: ['line_b'] }));
    expect(await packLinesSet('f1', 'insurance', ['line_b'])).toEqual(['line_b']);
  });

  it('a reply it can’t read is an error', async () => {
    vi.stubGlobal('fetch', fetchMock);
    for (const bad of [{ changed: true, lines: null }, { success: true, lines: 'line_b' }, { success: true }]) {
      fetchMock.mockResolvedValue(reply(bad));
      await expect(packLinesSet('f1', 'insurance', null), JSON.stringify(bad)).rejects.toThrow();
    }
  });
});

describe('PackLines alone', () => {
  it('shows nothing for a pack with no lines', async () => {
    await mount(h(PackLines, { lines: [], written: null }));
    expect(linesLine()).toBeNull();
  });
});

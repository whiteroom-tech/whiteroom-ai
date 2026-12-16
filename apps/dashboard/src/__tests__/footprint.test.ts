// @vitest-environment happy-dom
// The footprint (industry checks Rev 10): one agent's models, tools and
// places as WhiteRoom saw them, on its review under "What does it touch" and
// in the downloaded report. The card says "WhiteRoom saw" once, in its header
// (the report still marks every line); nothing passes or fails; an unlabeled
// System or Data cell is a dash that reads "Not labeled yet"; "may be incomplete" shows
// only when the engine says so; an older engine hides the block; a failed
// read says so with Try again; a reviewer's read names the review.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ reviewGet: vi.fn(), agentFootprint: vi.fn() }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/runs', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), reviewGet: api.reviewGet, agentFootprint: api.agentFootprint, governanceList: async () => ({ agents: [] }), agentNamesGet: async () => ({}) }));

const real = await vi.importActual<typeof import('@/lib/whiteroom/client')>('@/lib/whiteroom/client');
const { WhiteRoomApiError, readFootprint } = real;
const { FootprintSection, footprintLoadOf } = await import('@/components/audit/Footprint');
const { ReviewBodyView, ReviewView } = await import('@/components/audit/Reviews');
const { reviewReportHtml } = await import('@/lib/review-report');
const { reportFootprint, guardText, tagText, incompleteText, modelText, NOT_LABELED, SAW, toolLine } = await import('@/lib/footprint');
const { REVIEW_STATES, SAMPLE_FOOTPRINT, sampleFootprint } = await import('@/app/dev/industry/review-samples');
const { footprintRow } = await import('@/lib/data-risk-view');
const { INDUSTRY_PLAN_LINE, PLAN_REQUIRED } = await import('@/lib/industry-plan-words');
type Footprint = import('@/lib/whiteroom/types').AgentFootprint;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const block = () => el.querySelector('[data-footprint]');
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); vi.clearAllMocks(); });

const ok = (f: Partial<Footprint> = {}) => ({ kind: 'ok' as const, footprint: { ...SAMPLE_FOOTPRINT, ...f } });

describe('the footprint block', () => {
  it('says "WhiteRoom saw" once, in the header, says what guards each tool, and leaves System and Data unlabeled', async () => {
    await mount(h(FootprintSection, { load: ok() }));
    const rows = [...el.querySelectorAll('[role="row"]')].filter((r) => !r.className.includes('row--head'));
    const lines = SAMPLE_FOOTPRINT.models.length + SAMPLE_FOOTPRINT.tools.length + SAMPLE_FOOTPRINT.destinations.length;
    expect(rows).toHaveLength(lines);
    // Once, beside the title: no row repeats it, and with nothing else to say no table has a Source column.
    expect(text().match(new RegExp(SAW, 'g'))).toHaveLength(1);
    expect(el.querySelector('h4')!.parentElement!.textContent).toBe(`Footprint${SAW}`);
    for (const r of rows) expect(r.textContent).not.toContain(SAW);
    const heads = (caption: string) => [...el.querySelectorAll(`[aria-label="${caption}"] [role="columnheader"]`)].map((c) => c.textContent);
    expect(heads('Models')).toEqual(['Provider and model', 'Calls', 'Last seen']);
    expect(heads('Tools')).toEqual(['Tool', 'Guarded by', 'System', 'Data']);
    expect(heads('Places its tools sent to')).toEqual(['Place', 'Tool', 'Last seen']);
    // An empty cell is a quiet dash; the words stay for a screen reader and on hover.
    const dashes = [...el.querySelectorAll(`[aria-label="${NOT_LABELED}"]`)] as HTMLElement[];
    expect(dashes).toHaveLength(SAMPLE_FOOTPRINT.tools.length * 2);
    for (const d of dashes) {
      expect([d.textContent, d.getAttribute('role'), d.title, d.style.color]).toEqual(['—', 'img', NOT_LABELED, 'var(--tx3)']);
    }
    expect(text()).not.toContain(NOT_LABELED);
    // The count is one phrase, and a provider-run tool's note is the part a narrow column moves down.
    expect([...el.querySelectorAll('[data-tool-line]')].map((l) => l.textContent)).toEqual(SAMPLE_FOOTPRINT.tools.map((t) => toolLine(t)));
    expect(el.querySelector('[data-tool-line]')!.textContent).toMatch(/^Used in [\d,]+ of [\d,]+ calls?/);
    for (const part of el.querySelectorAll('[data-tool-line] > span')) expect((part as HTMLElement).style.display).toBe('inline-block');
    // A tag is shown as a tag, never as a guard: nothing at runtime asks a person.
    expect(text()).not.toContain('Needs a person');
    expect(text().match(/Tagged: needs a person/g)).toHaveLength(2);
    expect(text()).toContain('Blocked');
    expect(text()).toContain('Send-limited');
    expect(text()).toContain('Nothing');
    expect(text()).toContain('run by the provider');
    expect(text()).toContain('claims-partner.example');
    expect(text()).toContain('claude-sonnet-5-5');
    expect(text()).toContain('gpt-5-mini → gpt-5-mini-2026-08-07');
    expect(text()).toContain('What the footprint doesn’t show');
    expect(text()).toContain('and 128 tools per call');
    // An inventory: nothing passes or fails, and no outcome words.
    expect(text()).not.toMatch(/passed|failed|didn’t pass|certified|compliant|meets/i);
    expect(text()).not.toContain('May be incomplete');
  });

  it('says it may be incomplete only when the engine says so, and why', async () => {
    await mount(h(FootprintSection, { load: sampleFootprint('incomplete') }));
    expect(text()).toContain('May be incomplete. WhiteRoom couldn’t read the tools in 12 replies.');
    expect(text()).toContain('From the latest 2,000 calls in the last 30 days.');
    expect(incompleteText({ ...SAMPLE_FOOTPRINT, mayBeIncomplete: true, incomplete: { unknownToolCalls: 0, recordingOff: true } })).toBe('May be incomplete. Call recording is off.');
    expect(incompleteText({ ...SAMPLE_FOOTPRINT, incomplete: { unknownToolCalls: 3, recordingOff: false } })).toBeNull();
  });

  it('shows an agent with no calls as empty lists, not as an error', async () => {
    await mount(h(FootprintSection, { load: sampleFootprint('empty') }));
    expect(text()).toContain('No calls through WhiteRoom in the last 30 days.');
    expect(text()).toContain('No models seen.');
    expect(text()).toContain('No tools seen.');
    expect(text()).toContain('No places seen.');
  });

  it('hides itself, shows loading, or says it couldn’t load with Try again', async () => {
    await mount(h(FootprintSection, { load: { kind: 'hidden' } }));
    expect(block()).toBeNull();
    act(() => root?.unmount());
    await mount(h(FootprintSection, { load: { kind: 'loading' } }));
    expect(text()).toContain('Loading the footprint…');
    act(() => root?.unmount());
    const retry = vi.fn();
    await mount(h(FootprintSection, { load: { kind: 'error' }, onRetry: retry }));
    expect(text()).toContain('Couldn’t load the footprint.');
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click(); });
    expect(retry).toHaveBeenCalledOnce();
  });

  it('says when a list was cut or rules are off', async () => {
    await mount(h(FootprintSection, { load: ok({ toolsCut: true, destinationsCut: true, rulesOn: false }) }));
    expect(text()).toContain(`Showing the first ${SAMPLE_FOOTPRINT.tools.length} tools.`);
    expect(text()).toContain('Some places may be missing');
    expect(text()).toContain('Rules are off for this WhiteRoom server');
  });

  it('words guards and models plainly', () => {
    expect(guardText([])).toBe('Nothing');
    expect(guardText(['blocked', 'send_limited'])).toBe('Blocked · Send-limited');
    expect(tagText([])).toBeNull();
    expect(tagText(['needs_person'])).toBe('Tagged: needs a person');
    expect(modelText({ ...SAMPLE_FOOTPRINT.models[0], requested: null, answered: null })).toBe('No model named');
    expect(modelText({ ...SAMPLE_FOOTPRINT.models[0], requested: 'm', answered: 'm' })).toBe('m');
  });
});

describe('as a closed row (Data and Risk)', () => {
  const head = () => el.querySelector('[data-footprint] button.wr-disc') as HTMLButtonElement;
  // The line's text, and the row's note that carries its tone (the shared row's `tone`).
  const note = () => el.querySelector('[data-footprint-line]') as HTMLElement;
  const tone = () => note().closest('.wr-disc__note')!.getAttribute('data-tone');
  const row = (load: Parameters<typeof footprintRow>[0], first = false) => h(FootprintSection, { load, onRetry: retry, row: { ...footprintRow(load), first } });
  const retry = vi.fn();

  it('a failed read: open by itself, first in its card, "Couldn’t load" in red, and Try again inside', async () => {
    await mount(row({ kind: 'error' }, true));
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(head().className).toBe('wr-disc wr-disc--first');
    expect([note().textContent, tone(), note().style.color]).toEqual(['Couldn’t load', 'bad', '']);
    expect(block()!.getAttribute('data-footprint-row')).toBe('open');
    await act(async () => { ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again') as HTMLButtonElement).click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('loading: closed, "Loading…" with no colour; opened, it says the footprint is loading', async () => {
    await mount(row({ kind: 'loading' }));
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(head().className).toBe('wr-disc');
    expect([note().textContent, tone(), note().style.color]).toEqual(['Loading…', null, '']);
    expect(text()).not.toContain('Loading the footprint…');
    await act(async () => { head().click(); });
    expect(text()).toContain('Loading the footprint…');
  });

  it('a calm read: closed, plain; one that needs a look: open, amber', async () => {
    await mount(row(ok({ destinations: [], tools: SAMPLE_FOOTPRINT.tools.map((t) => ({ ...t, guards: ['blocked' as const] })) })));
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect([note().textContent, tone()]).toEqual(['2 models · 5 tools', null]);
    act(() => root!.unmount()); el.remove();
    await mount(row(ok()));
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect([tone(), note().style.color]).toEqual(['warn', '']);
  });

  it('the read landing needing a look opens it; the viewer’s close then holds while nothing new needs it', async () => {
    // Closed by the viewer while loading; the read lands needing a look: that is new, so it opens.
    await mount(row({ kind: 'loading' }));
    await act(async () => { head().click(); });
    await act(async () => { head().click(); });
    expect(head().getAttribute('aria-expanded')).toBe('false');
    await act(async () => { root!.render(row(ok())); });
    expect(head().getAttribute('aria-expanded')).toBe('true');
    // Closed by the viewer now, it stays closed as the same read renders again.
    await act(async () => { head().click(); });
    await act(async () => { root!.render(row(ok())); });
    expect(head().getAttribute('aria-expanded')).toBe('false');
    act(() => root!.unmount()); el.remove();
    // Left alone while loading: the landed read opens it by itself.
    await mount(row({ kind: 'loading' }));
    await act(async () => { root!.render(row(ok())); });
    expect(head().getAttribute('aria-expanded')).toBe('true');
  });

  it('a hidden read draws nothing; without `row` the block is as on a review (its own heading, the limits list open)', async () => {
    await mount(h(FootprintSection, { load: { kind: 'hidden' }, row: { line: 'Not available', attention: false } }));
    expect(block()).toBeNull();
    act(() => root!.unmount()); el.remove();
    await mount(h(FootprintSection, { load: ok() }));
    expect(el.querySelector('[data-footprint] h4')!.textContent).toBe('Footprint');
    expect(el.querySelector('[data-footprint-limits]')).toBeNull();
    expect(text()).toContain('What the footprint doesn’t show');
    expect(el.querySelectorAll('[data-footprint] li').length).toBeGreaterThan(0);
  });
});

describe('where it shows', () => {
  it('sits under "What does it touch" on a review, before the next question', async () => {
    await mount(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role: 'owner', footprint: ok() }));
    const html = el.innerHTML;
    const touches = html.indexOf('What does it touch, and where does its data go?');
    const at = html.indexOf('data-footprint');
    const next = html.indexOf('What can it not do alone?');
    expect(touches).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(touches);
    expect(at).toBeLessThan(next);
  });

  it('reads the linked agent’s footprint; a reviewer’s read names the review; an unlinked review reads none', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES.linked);
    api.agentFootprint.mockResolvedValue(SAMPLE_FOOTPRINT);
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_sample0001', reviewer: true }));
    await flush();
    expect(api.agentFootprint).toHaveBeenCalledWith('f1', 'quote-assist', 'rv_sample0001');
    expect(block()).not.toBeNull();
    act(() => root?.unmount());
    api.agentFootprint.mockClear();

    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_sample0001' }));
    await flush();
    expect(api.agentFootprint).toHaveBeenCalledWith('f1', 'quote-assist', undefined);
    act(() => root?.unmount());
    api.agentFootprint.mockClear();

    api.reviewGet.mockResolvedValue(REVIEW_STATES['not-signed-off']);
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_sample0001' }));
    await flush();
    expect(api.agentFootprint).not.toHaveBeenCalled();
    expect(block()).toBeNull();
  });

  it('hides the block on an engine without the action, and keeps the review', async () => {
    api.reviewGet.mockResolvedValue(REVIEW_STATES.linked);
    api.agentFootprint.mockRejectedValue(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'));
    await mount(h(ReviewView, { fleetId: 'f1', reviewId: 'rv_sample0001' }));
    await flush();
    expect(block()).toBeNull();
    expect(text()).toContain('What does it touch');
  });

  it('downloads the footprint with the report when it has loaded', async () => {
    const onDownload = vi.fn();
    await mount(h(ReviewBodyView, { detail: REVIEW_STATES.linked, role: 'reviewer', footprint: ok(), onDownload }));
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Download report')!.click(); });
    expect(onDownload.mock.calls[0][2]).toEqual(ok());
  });
});

describe('the report', () => {
  it('puts the footprint under "What does it touch", every line marked, and leaves it out when not loaded', () => {
    const html = reviewReportHtml(REVIEW_STATES.linked, {}, new Date('2026-12-05T15:00:00Z'), SAMPLE_FOOTPRINT);
    const at = html.indexOf('<h3>Footprint');
    expect(at).toBeGreaterThan(html.indexOf('What does it touch, and where does its data go?'));
    expect(at).toBeLessThan(html.indexOf('What can it not do alone?'));
    const section = html.slice(at, html.indexOf('What can it not do alone?'));
    const lines = SAMPLE_FOOTPRINT.models.length + SAMPLE_FOOTPRINT.tools.length + SAMPLE_FOOTPRINT.destinations.length;
    expect(section.match(/<td><span class="muted">WhiteRoom saw<\/span><\/td>/g)).toHaveLength(lines);
    expect(section).toContain('claims-partner.example');
    expect(section).toContain('Not labeled yet');
    expect(section).toContain('Tagged: needs a person');
    expect(section).not.toContain('Needs a person');
    // Counts and dates as the page shows them.
    expect(section).toContain('Dec 5, 2026</td>');
    expect(section).toContain('1,180');
    for (const t of SAMPLE_FOOTPRINT.tools) expect(section).toContain(toolLine(t));
    expect(section).toMatch(/Used in [\d,]+ of 1,240 calls/);
    expect(section).not.toContain('Offered in');
    expect(section).not.toContain('Available in');
    expect(section).not.toMatch(/passed|failed|certified|compliant/i);
    expect(reviewReportHtml(REVIEW_STATES.linked, {}, new Date())).not.toContain('<h3>Footprint');
  });

  it('carries the footprint once loaded, says so while it is loading or failed, and nothing when hidden', () => {
    expect(reportFootprint(ok())).toEqual(SAMPLE_FOOTPRINT);
    expect(reportFootprint({ kind: 'loading' })).toBe('unavailable');
    expect(reportFootprint({ kind: 'error' })).toBe('unavailable');
    expect(reportFootprint({ kind: 'hidden' })).toBeNull();
    expect(reportFootprint(undefined)).toBeNull();
  });

  it('carries the page’s caveats: rules off and each cut list', () => {
    const html = reviewReportHtml(REVIEW_STATES.linked, {}, new Date(), { ...SAMPLE_FOOTPRINT, rulesOn: false, modelsCut: true, toolsCut: true, destinationsCut: true });
    expect(html).toContain('Rules are off for this WhiteRoom server');
    expect(html).toContain(`Showing the first ${SAMPLE_FOOTPRINT.models.length} models.`);
    expect(html).toContain(`Showing the first ${SAMPLE_FOOTPRINT.tools.length} tools.`);
    expect(html).toContain('Some places may be missing');
    const plain = reviewReportHtml(REVIEW_STATES.linked, {}, new Date(), SAMPLE_FOOTPRINT);
    expect(plain).not.toContain('Showing the first');
    expect(plain).not.toContain('Rules are off');
  });

  it('says so when the footprint was expected but hadn’t loaded', () => {
    const html = reviewReportHtml(REVIEW_STATES.linked, {}, new Date(), 'unavailable');
    const at = html.indexOf('<h3>Footprint');
    expect(at).toBeGreaterThan(html.indexOf('What does it touch, and where does its data go?'));
    expect(html).toContain('The footprint couldn’t be loaded, so it isn’t in this report.');
  });

  it('escapes what the engine sends', () => {
    const html = reviewReportHtml(REVIEW_STATES.linked, {}, new Date(), { ...SAMPLE_FOOTPRINT, tools: [{ ...SAMPLE_FOOTPRINT.tools[0], name: '<script>x</script>' }] });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('reading it', () => {
  const fetchMock = vi.fn();
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the agent, and the review only when given', async () => {
    fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT, fleetId: 'f1', agentId: 'a1' }));
    await real.agentFootprint('f1', 'a1', 'rv1');
    await real.agentFootprint('f1', 'a1');
    const sent = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(sent[0]).toMatchObject({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1', review_id: 'rv1' });
    expect(sent[1]).not.toHaveProperty('review_id');
  });

  it('refuses a reply it can’t read, or one for another agent', async () => {
    for (const body of [{ ...SAMPLE_FOOTPRINT, window: { days: 30, calls: 2000 } }, { ...SAMPLE_FOOTPRINT, tools: [{ name: 'x' }] }, { ...SAMPLE_FOOTPRINT, tools: [{ ...SAMPLE_FOOTPRINT.tools[0], guards: ['approved'] }] },
      // needs_person is a tag, never a guard.
      { ...SAMPLE_FOOTPRINT, tools: [{ ...SAMPLE_FOOTPRINT.tools[0], guards: ['needs_person'] }] },
      { ...SAMPLE_FOOTPRINT, tools: [{ ...SAMPLE_FOOTPRINT.tools[0], tags: undefined }] }, { ...SAMPLE_FOOTPRINT, calls: null }, { ...SAMPLE_FOOTPRINT, agentId: 'other' }]) {
      fetchMock.mockImplementation(async () => reply({ ...body, fleetId: 'f1' }));
      await expect(real.agentFootprint('f1', 'quote-assist')).rejects.toBeInstanceOf(WhiteRoomApiError);
    }
    expect(readFootprint(SAMPLE_FOOTPRINT)).not.toBeNull();
    expect(readFootprint(null)).toBeNull();
  });

  // destinationsElsewhere (sidebar and Readiness spec Rev 8, section 8.2): the owner's count of places kept under another agent.
  it('reads destinationsElsewhere as a whole count, keeps it absent from an older engine, and refuses anything else', async () => {
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, destinationsElsewhere: 0 })).toMatchObject({ destinationsElsewhere: 0 });
    expect(readFootprint({ ...SAMPLE_FOOTPRINT, destinationsElsewhere: 3 })).toMatchObject({ destinationsElsewhere: 3 });
    // An engine without the field: the footprint still reads, and the count is absent, never 0.
    expect(readFootprint(SAMPLE_FOOTPRINT)).not.toHaveProperty('destinationsElsewhere');
    for (const bad of [-1, 1.5, '2', null, true, [], {}, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(readFootprint({ ...SAMPLE_FOOTPRINT, destinationsElsewhere: bad })).toBeNull();
    }
    fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT, fleetId: 'f1', destinationsElsewhere: '2' }));
    await expect(real.agentFootprint('f1', 'quote-assist')).rejects.toBeInstanceOf(WhiteRoomApiError);
  });

  it('gives the owner the count, and a reviewer’s read none', async () => {
    // The engine leaves the field out for a reviewer.
    fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT, fleetId: 'f1' }));
    expect(await real.agentFootprint('f1', 'quote-assist', 'rv1')).not.toHaveProperty('destinationsElsewhere');
    // Even if a reply to a reviewer's read carried it, it isn't kept.
    fetchMock.mockImplementation(async () => reply({ ...SAMPLE_FOOTPRINT, fleetId: 'f1', destinationsElsewhere: 2 }));
    expect(await real.agentFootprint('f1', 'quote-assist', 'rv1')).not.toHaveProperty('destinationsElsewhere');
    expect(await real.agentFootprint('f1', 'quote-assist')).toMatchObject({ destinationsElsewhere: 2 });
  });

  it('keeps an older engine, a plan or role refusal, and an outage apart', () => {
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 400', 400, 'Unknown action.'))).toEqual({ kind: 'hidden' });
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 403', 403, INDUSTRY_PLAN_LINE, PLAN_REQUIRED))).toEqual({ kind: 'hidden' });
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 404', 404, 'x', 'not_available'))).toEqual({ kind: 'hidden' });
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 404', 404, 'x', 'review_not_found'))).toEqual({ kind: 'hidden' });
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 503', 503, 'x'))).toEqual({ kind: 'error' });
    // A sign-in or access failure that isn't the owner check says it couldn't load, never a silent gap.
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 401', 401, 'x'))).toEqual({ kind: 'error' });
    expect(footprintLoadOf(new WhiteRoomApiError('HTTP 403', 403, 'x'))).toEqual({ kind: 'error' });
    expect(footprintLoadOf(new WhiteRoomApiError('Unexpected agent_footprint reply', 200))).toEqual({ kind: 'error' });
    expect(footprintLoadOf(new TypeError('network'))).toEqual({ kind: 'error' });
  });
});

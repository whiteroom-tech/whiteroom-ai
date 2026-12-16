// @vitest-environment happy-dom
// Health history on screen (Agent Health item 9): Agent detail's list, the
// Agent health report link, and the report download.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import type { HealthHistoryEvent } from '@/lib/whiteroom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  history: vi.fn(),
  download: vi.fn(),
  build: vi.fn((_s: unknown) => new Uint8Array([1])),
  actors: vi.fn(async (_fleetId: string, _since?: string) => [] as unknown[]),
}));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), healthHistory: api.history }));
vi.mock('@/lib/xlsx', async (orig) => ({ ...(await orig<typeof import('@/lib/xlsx')>()), downloadWorkbook: api.download, buildWorkbook: api.build }));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: api.actors }));

const { HealthStrip } = await import('@/components/agent/HealthStrip');
const { downloadHealthReport, TRUNCATED_NOTE } = await import('@/components/performance/HealthReport');
const { ControlDeniedError } = await import('@/lib/whiteroom/client');
const { localDay } = await import('@/lib/runs');
const { AgentHealthHeader } = await import('@/components/performance/AgentHealth');

// Two days ago at noon UTC and the minutes before it: inside the strip's 30 days whenever this runs.
const NOON = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 36 * 3_600_000;
const ev = (i: number, p: Partial<HealthHistoryEvent> = {}): HealthHistoryEvent => ({ agentId: 'a', detector: 'review_tool_loops', event: 'opened', actor: null, at: new Date(NOON - i * 60_000).toISOString(), ...p });
const tableView = (el: Element) => el.querySelector('button[aria-label="Table view: Health"]') as HTMLButtonElement;
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
async function mount(node: ReturnType<typeof h>) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(node); });
  await flush();
  return { el, root, text: () => el.textContent ?? '' };
}
beforeEach(() => { api.history.mockReset(); api.download.mockReset(); api.build.mockClear(); api.actors.mockClear(); document.body.innerHTML = ''; });

describe('Agent detail › Health strip', () => {
  const OK = { tone: 'ok' as const, text: 'Passed', checked: '2 hours ago' };
  const WARN = { tone: 'warn' as const, text: '1 problem: Repeating the same call', checked: '2 hours ago' };

  it('Table view lists the newest ten, says how many more, and names who acted', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'snoozed', actor: 'user:u9' }), ...Array.from({ length: 11 }, (_, i) => ev(i + 1))], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    expect(api.history).toHaveBeenCalledWith('f', expect.objectContaining({ agentId: 'a' }), undefined);
    // The strip: 30 days, one mark for the day with entries. Its sentences wait for a pick or Table view.
    expect(m.el.querySelectorAll('[role="group"] > span[data-tone]')).toHaveLength(1);
    expect(m.el.querySelector('[role="group"]')?.getAttribute('tabindex')).toBe('0');
    expect(m.text()).not.toContain('Snoozed');
    await act(async () => { tableView(m.el).click(); });
    expect(m.el.querySelectorAll('li')).toHaveLength(10);
    // Times read like every other list: "Nov 10, 3:16 pm", not 24-hour.
    expect(m.el.querySelector('li span')?.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} (am|pm)$/);
    expect(m.text()).toContain('Checked2 hours ago');
    expect(m.text()).toContain('Repeating the same call: Snoozed by a teammate');
    expect(m.text()).toContain('2 more in the health report: Download report on Performance and Cost.');
    m.root.unmount();
  });

  it('with more pages than one, says there is more without a count', async () => {
    api.history.mockResolvedValue({ events: Array.from({ length: 12 }, (_, i) => ev(i)), cursor: 'next' });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    await act(async () => { tableView(m.el).click(); });
    expect(m.text()).toContain('More in the health report');
    expect(m.text()).not.toMatch(/\d+ more in/);
    m.root.unmount();
  });

  it('names the person who acted, looked up from the oldest event with one; no lookup when nobody acted', async () => {
    api.actors.mockResolvedValueOnce([{ action: 'x', agentId: null, ruleId: null, userId: 'u1', by: 'R Haque', at: '2026-11-10T11:00:00Z' }]);
    api.history.mockResolvedValue({ events: [ev(0, { event: 'dismissed', actor: 'user:u1' }), ev(5, { event: 'snoozed', actor: 'user:u1' }), ev(9)], cursor: null });
    let m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN }));
    await flush();
    expect(api.actors).toHaveBeenCalledWith('f', ev(5).at);
    expect(m.text()).toContain('Dismissed by R Haque');
    m.root.unmount();
    api.actors.mockClear();
    api.history.mockResolvedValue({ events: [ev(0), ev(1, { event: 'resolved' })], cursor: null });
    m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    expect(api.actors).not.toHaveBeenCalled();
    m.root.unmount();
  });

  it('says there were no problems once a check has looked at the agent; the check alone when history can’t be read', async () => {
    api.history.mockResolvedValue({ events: [], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    expect(m.text()).toBe('Health checkPassedNo problems in the last 30 daysDetails on Performance and Cost →');
    // When it was checked is the result's tooltip (and a line in Table view).
    expect(m.el.querySelector('[title="Checked 2 hours ago"]')?.textContent).toBe('Passed');
    m.root.unmount();
    // An engine without history, or a failed read: the check, with no claim about the 30 days.
    for (const got of [() => Promise.resolve(null), () => Promise.reject(new Error('down'))]) {
      api.history.mockImplementationOnce(got);
      const alone = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
      expect(alone.text()).toBe('Health checkPassedDetails on Performance and Cost →');
      alone.root.unmount();
    }
  });

  it('with a problem open it is an amber panel that prints the problem, the latest entries, when it was checked and the link', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'alert_sent' }), ev(1)], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    const strip = m.el.querySelector('section')!;
    expect(strip.getAttribute('data-tone')).toBe('warn');
    expect(strip.getAttribute('role')).toBe('status');
    expect(m.text()).toContain('1 problem: Repeating the same call');
    expect(m.text()).toContain('Repeating the same call: Alert sent');
    expect(m.text()).toContain('Repeating the same call: Found a problem');
    expect(m.text()).toContain('Checked 2 hours agoDetails on Performance and Cost →');
    // The latest day stays selected: picking it again doesn't take the entries away.
    const mark = m.el.querySelector('[role="group"] > span[data-tone]') as HTMLElement;
    expect(mark.hasAttribute('data-selected')).toBe(true);
    await act(async () => { mark.click(); });
    expect(m.text()).toContain('Repeating the same call: Found a problem');
    m.root.unmount();
  });

  it('never says "No problems" over a problem that is open now: one found before these 30 days is named as open', async () => {
    api.history.mockResolvedValue({ events: [], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    expect(m.text()).not.toContain('No problems');
    expect(m.text()).toBe('Health check1 problem: Repeating the same callOpen now: Repeating the same call. Found more than 30 days ago.Checked 2 hours agoDetails on Performance and Cost →');
    m.root.unmount();
    // Entries about another check only: the open one is still named, above them.
    api.history.mockResolvedValue({ events: [ev(0, { detector: 'review_tool_errors', event: 'resolved' })], cursor: null });
    const mixed = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    expect(mixed.text()).toContain('Open now: Repeating the same call.');
    expect(mixed.text()).toContain('A tool keeps failing: Stopped happening');
    mixed.root.unmount();
    // One with an entry in the window is not repeated.
    api.history.mockResolvedValue({ events: [ev(0)], cursor: null });
    const recent = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    expect(recent.text()).not.toContain('Open now');
    recent.root.unmount();
  });

  it('says how old an open problem is only once all 30 days of history are read', async () => {
    const OPEN_ONLY = 'Health check1 problem: Repeating the same callOpen now: Repeating the same call.Checked 2 hours agoDetails on Performance and Cost →';
    // Still loading: no "Found more than 30 days ago" flash.
    api.history.mockImplementationOnce(() => new Promise(() => {}));
    const loading = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    expect(loading.text()).toBe(OPEN_ONLY);
    loading.root.unmount();
    // The read failed, or this engine has no history.
    for (const got of [() => Promise.reject(new Error('down')), () => Promise.resolve(null)]) {
      api.history.mockImplementationOnce(got);
      const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
      expect(m.text()).toBe(OPEN_ONLY);
      m.root.unmount();
    }
    // More than one page: its entry may be on a later one.
    api.history.mockResolvedValue({ events: [ev(0, { detector: 'review_tool_errors', event: 'resolved' })], cursor: 'next' });
    const more = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: WARN, open: ['review_tool_loops'] }));
    expect(more.text()).toContain('Open now: Repeating the same call.');
    expect(more.text()).not.toContain('Found more than');
    more.root.unmount();
  });

  it('the history strip is one pointer target: a tap between marks picks the nearest marked day', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'resolved' }), ev(3 * 1440, { detector: 'review_tool_errors' })], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    const strip = m.el.querySelector('[aria-label^="Health history"]') as HTMLElement;
    // The strip says what it is, in words beside it.
    expect(m.text()).toContain('Health history, last 30 days');
    const marks = [...strip.querySelectorAll('span[data-tone]')] as HTMLElement[];
    // Lay the two marks out at x 10 and x 100 (happy-dom has no layout).
    marks.forEach((x, i) => { x.getBoundingClientRect = () => ({ left: i ? 98 : 8, width: 4, top: 0, height: 22, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect; });
    await act(async () => { strip.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 80 })); });
    expect(marks[1].hasAttribute('data-selected')).toBe(true);
    expect(m.text()).toContain('Stopped happening');
    m.root.unmount();
  });

  it('Table view is an icon button with a name and a tooltip, and the keyboard stays on it', async () => {
    api.history.mockResolvedValue({ events: [ev(0)], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    expect(tableView(m.el).getAttribute('title')).toBe('Table view');
    await act(async () => { tableView(m.el).click(); });
    const chart = m.el.querySelector('button[aria-label="Chart view: Health"]');
    expect(chart?.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(chart);
    m.root.unmount();
  });

  it('picking a mark shows that day’s entries, and picking it again puts them away', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'resolved' }), ev(3 * 1440, { detector: 'review_tool_errors' })], cursor: null });
    const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: OK }));
    const marks = () => [...m.el.querySelectorAll('[role="group"] > span[data-tone]')] as HTMLElement[];
    expect(marks().map((x) => x.dataset.tone)).toEqual(['warn', 'ok']);
    expect(marks().some((x) => x.hasAttribute('data-selected'))).toBe(false);
    expect(m.text()).not.toContain('Stopped happening');
    await act(async () => { marks()[0].click(); });
    expect(marks()[0].hasAttribute('data-selected')).toBe(true);
    expect(m.text()).toContain('A tool keeps failing: Found a problem');
    expect(m.text()).not.toContain('Stopped happening');
    await act(async () => { marks()[0].click(); });
    expect(m.text()).not.toContain('Found a problem');
    m.root.unmount();
  });

  it('is hidden when no check has looked at the agent and there is no history, on any engine', async () => {
    // Made when read, so the failing one isn't an unhandled rejection meanwhile.
    for (const got of [() => Promise.resolve({ events: [], cursor: null }), () => Promise.resolve(null), () => Promise.reject(new Error('down'))]) {
      api.history.mockImplementationOnce(got);
      const m = await mount(h(HealthStrip, { fleetId: 'f', agentId: 'a', line: null }));
      expect(m.text()).toBe('');
      m.root.unmount();
    }
  });
});

describe('Agent health › Download report', () => {

  it('downloads a workbook named for the viewer’s day, with a note when older entries were left out', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { actor: 'user:u1' })], cursor: 'more' });
    expect(await downloadHealthReport('f', null)).toBeNull();
    expect(api.history).toHaveBeenCalledTimes(10);
    expect(api.actors).toHaveBeenCalledWith('f', expect.any(String));
    expect(api.download).toHaveBeenCalledWith(expect.any(Uint8Array), `whiteroom-health-${localDay(Date.now())}.xlsx`);
    const sheets = api.build.mock.calls[0][0] as Array<{ name: string; rows: unknown[][] }>;
    expect(sheets[1].rows).toHaveLength(11);
    expect(sheets[1].rows.at(-1)).toEqual(['', '', '', TRUNCATED_NOTE, '']);
  });

  it('a complete history has no note', async () => {
    api.history.mockResolvedValue({ events: [ev(0)], cursor: null });
    expect(await downloadHealthReport('f', null)).toBeNull();
    const sheets = api.build.mock.calls[0][0] as Array<{ rows: unknown[][] }>;
    expect(sheets[1].rows.flat()).not.toContain(TRUNCATED_NOTE);
  });

  it('a teammate who isn’t the owner is told so, not asked to try again', async () => {
    api.history.mockRejectedValue(new ControlDeniedError('Only the fleet’s owner can do this.'));
    expect(await downloadHealthReport('f', null)).toBe('Only the fleet’s owner can do this.');
    expect(api.download).not.toHaveBeenCalled();
  });

  it('a failed name lookup still downloads, naming the person as a teammate', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'snoozed', actor: 'user:u1' })], cursor: null });
    // The real lookup, with its request failing.
    const real = await vi.importActual<typeof import('@/lib/control-actors')>('@/lib/control-actors');
    api.actors.mockImplementationOnce((fleetId: string, since?: string) => real.fetchControlActors(fleetId, since));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down'); }));
    expect(await downloadHealthReport('f', null)).toBeNull();
    const sheets = api.build.mock.calls[0][0] as Array<{ rows: unknown[][] }>;
    expect(sheets[1].rows[0][4]).toBe('a teammate');
    vi.unstubAllGlobals();
  });

  it('says so, and downloads nothing, on an engine without history', async () => {
    api.history.mockResolvedValue(null);
    expect(await downloadHealthReport('f', null)).toBe('Health history isn’t available on this WhiteRoom version yet.');
    expect(api.download).not.toHaveBeenCalled();
  });

  it('the link shows Preparing… while it works, then an error if it failed', async () => {
    let finish: (v: string | null) => void = () => {};
    const onReport = vi.fn(() => new Promise<string | null>((r) => { finish = r; }));
    const m = await mount(h(AgentHealthHeader, { line: null, onCheck: () => {}, onReport }));
    const link = () => [...m.el.querySelectorAll('button')].find((b) => /report|Preparing/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => { link().click(); });
    expect(link().textContent).toBe('Preparing…');
    expect(link().disabled).toBe(true);
    await act(async () => { finish('Health history isn’t available on this WhiteRoom version yet.'); });
    await flush();
    expect(link().textContent).toBe('Download report');
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('Health history isn’t available on this WhiteRoom version yet.');
    m.root.unmount();
  });

  it('any other failure is rethrown by the download, and the link says to try again and is usable again', async () => {
    api.history.mockRejectedValue(new Error('engine down'));
    await expect(downloadHealthReport('f', null)).rejects.toThrow('engine down');
    const onReport = vi.fn(() => downloadHealthReport('f', null));
    const m = await mount(h(AgentHealthHeader, { line: null, onCheck: () => {}, onReport }));
    const link = () => [...m.el.querySelectorAll('button')].find((b) => /report|Preparing/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => { link().click(); });
    await flush();
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t make the report. Try again.');
    expect(link().textContent).toBe('Download report');
    expect(link().disabled).toBe(false);
    m.root.unmount();
  });

  it('no link when the page gives no way to make one', async () => {
    const m = await mount(h(AgentHealthHeader, { line: null, onCheck: () => {} }));
    expect(m.text()).not.toContain('Download report');
    m.root.unmount();
  });
});

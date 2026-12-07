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

const { HealthHistory } = await import('@/components/agent/HealthHistory');
const { downloadHealthReport, TRUNCATED_NOTE } = await import('@/components/performance/HealthReport');
const { ControlDeniedError } = await import('@/lib/whiteroom/client');
const { localDay } = await import('@/lib/runs');
const { AgentHealthHeader } = await import('@/components/performance/AgentHealth');

// Two days ago at noon UTC and the minutes before it: inside the strip's 30 days whenever this runs.
const NOON = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 36 * 3_600_000;
const ev = (i: number, p: Partial<HealthHistoryEvent> = {}): HealthHistoryEvent => ({ agentId: 'a', detector: 'review_tool_loops', event: 'opened', actor: null, at: new Date(NOON - i * 60_000).toISOString(), ...p });
const tableView = (el: Element) => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Table view') as HTMLButtonElement;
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

describe('Agent detail › Health history', () => {
  it('Table view lists the newest ten, says how many more, and names who acted', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'snoozed', actor: 'user:u9' }), ...Array.from({ length: 11 }, (_, i) => ev(i + 1))], cursor: null });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    expect(api.history).toHaveBeenCalledWith('f', expect.objectContaining({ agentId: 'a' }), undefined);
    // The strip: 30 days, one mark for the day with entries, and that day's sentences under it.
    expect(m.el.querySelectorAll('[role="group"] > span[data-tone]')).toHaveLength(1);
    expect(m.el.querySelector('[role="group"]')?.getAttribute('tabindex')).toBe('0');
    expect(m.text()).toContain('Repeating the same call: Snoozed by a teammate');
    await act(async () => { tableView(m.el).click(); });
    expect(m.el.querySelectorAll('li')).toHaveLength(10);
    // Times read like every other list: "Nov 10, 3:16 pm", not 24-hour.
    expect(m.el.querySelector('li span')?.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} (am|pm)$/);
    expect(m.text()).toContain('Repeating the same call: Snoozed by a teammate');
    expect(m.text()).toContain('2 more in the health report: Download report on Performance and Cost.');
    m.root.unmount();
  });

  it('with more pages than one, says there is more without a count', async () => {
    api.history.mockResolvedValue({ events: Array.from({ length: 12 }, (_, i) => ev(i)), cursor: 'next' });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    await act(async () => { tableView(m.el).click(); });
    expect(m.text()).toContain('More in the health report');
    expect(m.text()).not.toMatch(/\d+ more in/);
    m.root.unmount();
  });

  it('names the person who acted, looked up from the oldest event with one; no lookup when nobody acted', async () => {
    api.actors.mockResolvedValueOnce([{ action: 'x', agentId: null, ruleId: null, userId: 'u1', by: 'R Haque', at: '2026-11-10T11:00:00Z' }]);
    api.history.mockResolvedValue({ events: [ev(0, { event: 'dismissed', actor: 'user:u1' }), ev(5, { event: 'snoozed', actor: 'user:u1' }), ev(9)], cursor: null });
    let m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    await flush();
    expect(api.actors).toHaveBeenCalledWith('f', ev(5).at);
    expect(m.text()).toContain('Dismissed by R Haque');
    m.root.unmount();
    api.actors.mockClear();
    api.history.mockResolvedValue({ events: [ev(0), ev(1, { event: 'resolved' })], cursor: null });
    m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    expect(api.actors).not.toHaveBeenCalled();
    m.root.unmount();
  });

  it('says there were no problems once a check has looked at the agent, and nothing before', async () => {
    api.history.mockResolvedValue({ events: [], cursor: null });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a', checked: true }));
    expect(m.text()).toBe('Health historyNo problems in the last 30 days');
    m.root.unmount();
    // An engine without history, or a failed read, stays hidden even then.
    for (const got of [() => Promise.resolve(null), () => Promise.reject(new Error('down'))]) {
      api.history.mockImplementationOnce(got);
      const hidden = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a', checked: true }));
      expect(hidden.text()).toBe('');
      hidden.root.unmount();
    }
  });

  it('never says "No problems" over a problem that is open now: one found before these 30 days is named as open', async () => {
    api.history.mockResolvedValue({ events: [], cursor: null });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a', checked: true, open: ['review_tool_loops'] }));
    expect(m.text()).not.toContain('No problems');
    expect(m.text()).toBe('Health historyOpen now: Repeating the same call. Found more than 30 days ago.');
    m.root.unmount();
    // Entries about another check only: the open one is still named, above them.
    api.history.mockResolvedValue({ events: [ev(0, { detector: 'review_tool_errors', event: 'resolved' })], cursor: null });
    const mixed = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a', checked: true, open: ['review_tool_loops'] }));
    expect(mixed.text()).toContain('Open now: Repeating the same call.');
    expect(mixed.text()).toContain('A tool keeps failing: Stopped happening');
    mixed.root.unmount();
    // One with an entry in the window is not repeated.
    api.history.mockResolvedValue({ events: [ev(0)], cursor: null });
    const recent = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a', checked: true, open: ['review_tool_loops'] }));
    expect(recent.text()).not.toContain('Open now');
    recent.root.unmount();
  });

  it('Table view and back keeps the keyboard on the button', async () => {
    api.history.mockResolvedValue({ events: [ev(0)], cursor: null });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    await act(async () => { tableView(m.el).click(); });
    const chart = [...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Chart view');
    expect(document.activeElement).toBe(chart);
    m.root.unmount();
  });

  it('picking a mark shows that day’s entries; the latest marked day shows first', async () => {
    api.history.mockResolvedValue({ events: [ev(0, { event: 'resolved' }), ev(3 * 1440, { detector: 'review_tool_errors' })], cursor: null });
    const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
    const marks = () => [...m.el.querySelectorAll('[role="group"] > span[data-tone]')] as HTMLElement[];
    expect(marks().map((x) => x.dataset.tone)).toEqual(['warn', 'ok']);
    expect(marks()[1].hasAttribute('data-selected')).toBe(true);
    expect(m.text()).toContain('Repeating the same call: Stopped happening');
    expect(m.text()).not.toContain('A tool keeps failing');
    await act(async () => { marks()[0].click(); });
    expect(marks()[0].hasAttribute('data-selected')).toBe(true);
    expect(m.text()).toContain('A tool keeps failing: Found a problem');
    expect(m.text()).not.toContain('Stopped happening');
    m.root.unmount();
  });

  it('is hidden when there is nothing, on an engine without it, and when the read fails', async () => {
    // Made when read, so the failing one isn't an unhandled rejection meanwhile.
    for (const got of [() => Promise.resolve({ events: [], cursor: null }), () => Promise.resolve(null), () => Promise.reject(new Error('down'))]) {
      api.history.mockImplementationOnce(got);
      const m = await mount(h(HealthHistory, { fleetId: 'f', agentId: 'a' }));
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
    expect(await downloadHealthReport('f', null)).toBe('Health history isn’t available on this engine yet.');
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
    await act(async () => { finish('Health history isn’t available on this engine yet.'); });
    await flush();
    expect(link().textContent).toBe('Download report');
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('Health history isn’t available on this engine yet.');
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
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('The report couldn’t be made. Try again.');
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

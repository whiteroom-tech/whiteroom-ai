// @vitest-environment happy-dom
// Picking a day on the Runs tile (Dashboard UX spec C5): the Recent runs row
// scrolls into view only when its heading or first runs are out of sight
// (page body, sticky menu, phone tabs), and the keyboard moves to its button.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-setup-actions', () => ({ loadAgentSetup: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentSetup: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/agent-contact-actions', () => ({ agentContactView: async () => ({ ok: false, error: 'test' }), setAgentContact: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { revealRuns, runsInView, AgentDetail } = await import('@/components/agent/AgentDetail');
const { lastDays, runDaysState } = await import('@/lib/agent-page');

const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
const at = (el: Element, top: number, bottom: number) => { el.getBoundingClientRect = () => rect(top, bottom); };

/**
 * The page as the row sees it: a scrolling body (500px tall from y 100, like the desktop page body) or the window,
 * an optional sticky menu and phone tab bar, and the row with its heading button and first run at the given y.
 */
function page({ body = true, menu, tabs, head, run }: { body?: boolean; menu?: number; tabs?: number; head: number; run: number }) {
  // One page at a time: the last one's style stub goes first.
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  const style = new Map<Element, Partial<CSSStyleDeclaration>>();
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  if (body) {
    style.set(scroller, { overflowY: 'auto' });
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 500 });
    at(scroller, 100, 600);
  }
  if (menu != null) {
    const m = document.createElement('div');
    m.className = 'citadel-mobile-menu';
    style.set(m, { position: 'sticky' });
    at(m, 0, menu);
    document.body.appendChild(m);
  }
  if (tabs != null) {
    const t = document.createElement('nav');
    t.className = 'wr-tabbar';
    style.set(t, { display: 'grid' });
    at(t, tabs, tabs + 58);
    document.body.appendChild(t);
  }
  const row = document.createElement('section');
  const button = document.createElement('button');
  const first = document.createElement('a');
  first.className = 'wr-agent-run';
  row.append(button, first);
  scroller.appendChild(row);
  at(button, head, head + 56);
  at(first, run, run + 50);
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => ({ ...real(el), overflowY: 'visible', position: 'static', display: 'block', ...style.get(el) }) as CSSStyleDeclaration);
  const scroll = vi.fn();
  row.scrollIntoView = scroll;
  return { button, row, scroll };
}

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('runsInView', () => {
  it('is true when the heading and the first run sit inside the scrolling page body', () => {
    const { button, row } = page({ head: 150, run: 400 });
    expect(runsInView(button, row)).toBe(true);
  });

  it('is false when the heading is above the body or the first run is below it', () => {
    let p = page({ head: 80, run: 300 });
    expect(runsInView(p.button, p.row)).toBe(false);
    p = page({ head: 300, run: 580 });
    expect(runsInView(p.button, p.row)).toBe(false);
  });

  it('on a phone, counts the sticky menu at the top and the bottom tabs as out of sight', () => {
    // The window scrolls; the menu covers 0–56 and the tabs start at 785.
    expect(runsInView(...two(page({ body: false, menu: 56, tabs: 785, head: 60, run: 700 })))).toBe(true);
    expect(runsInView(...two(page({ body: false, menu: 56, tabs: 785, head: 40, run: 700 })))).toBe(false);
    expect(runsInView(...two(page({ body: false, menu: 56, tabs: 785, head: 60, run: 760 })))).toBe(false);
  });
});

const two = (p: { button: HTMLElement; row: HTMLElement }): [HTMLElement, HTMLElement] => [p.button, p.row];

describe('revealRuns', () => {
  it('does not scroll when the row is already in view, and moves the keyboard to its button', () => {
    const { button, scroll } = page({ head: 150, run: 400 });
    revealRuns(button);
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('scrolls the row to the top of the view when it is out of sight, smoothly unless motion is reduced', () => {
    let p = page({ head: 300, run: 580 });
    window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
    revealRuns(p.button);
    expect(p.scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(document.activeElement).toBe(p.button);
    p = page({ body: false, menu: 56, tabs: 785, head: 900, run: 1200 });
    window.matchMedia = vi.fn((q: string) => ({ matches: q.includes('reduce') }) as MediaQueryList);
    revealRuns(p.button);
    expect(p.scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    expect(document.activeElement).toBe(p.button);
  });

  it('does nothing without the row', () => {
    expect(() => revealRuns(null)).not.toThrow();
  });
});

describe('picking a day on the Runs tile', () => {
  it('opens Recent runs on that day and moves the keyboard to its button; closing it clears the pick', async () => {
    const days = lastDays();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(h(AgentDetail, {
        fleetId: 'f', agentId: 'a', from: 'home',
        preview: {
          agent: { agentId: 'a', status: 'working', watchNumber: 3, lifetime: { tokensUsed: 10, tasksCompleted: 1, minutesWorked: 1 } },
          entries: [], rules: [], runs: [],
          week: { input: 100, saved: 50, rules: { blocks: 0, wouldBlocks: 0 } },
          // Nothing is read: no health history, jobs or day's runs fetch.
          healthHistory: [], jobs: null, diagnosis: null, loadDay: async () => [],
          runDays: runDaysState({ fleetId: 'f', days: [{ day: days[4], runs: 2, flagged: 0 }] }),
        },
      }));
    });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await act(async () => { (el.querySelectorAll('[data-c5="tiles"] .wr-bars__col')[4] as HTMLElement).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    const button = document.getElementById('agent-runs-button')!;
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(button);
    expect(el.querySelector('[data-c5="tiles"] .wr-bars__col.is-selected')).not.toBeNull();
    await act(async () => { button.click(); });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[data-c5="tiles"] .wr-bars__col.is-selected')).toBeNull();
    await act(async () => { root.unmount(); });
  });
});

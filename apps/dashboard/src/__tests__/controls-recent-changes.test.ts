// @vitest-environment happy-dom
// Controls › Recent changes (polish spec 5.1): changes next to each other to
// the same rule id fold behind "N earlier changes to {rule}". Opening shows
// every one, each with its own Undo, which acts on that entry alone. Made-up
// rules and entries.
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { RecentChanges } from '@/app/(citadel)/controls/_components/RecentChanges';
import type { Undo } from '@/lib/rule-history';
import type { GovernanceHistoryEntry } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (id: string, ruleId: string, ruleType: string, description: string, minutesAgo: number) =>
  ({ id, ruleId, ruleType, description, by: 'user:u1', time: new Date(Date.parse('2026-12-01T12:00:00Z') - minutesAgo * 60_000).toISOString() }) as GovernanceHistoryEntry;
/** An undo that names its own entry, so a click can be traced to it. */
const undoFor = (e: GovernanceHistoryEntry): Undo => ({ kind: 'update', ruleId: e.ruleId, changes: { mode: 'watch' } });

async function mount(entries: GovernanceHistoryEntry[], undoable: (e: GovernanceHistoryEntry) => boolean = () => true) {
  const onUndo = vi.fn();
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(RecentChanges, { entries, actors: [], undoOf: (e) => (undoable(e) ? undoFor(e) : null), onUndo, busy: false })); });
  const click = async (b: Element | undefined) => { expect(b, 'button').toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); };
  const buttons = () => [...el.querySelectorAll('button')];
  const more = () => buttons().filter((b) => b.hasAttribute('aria-controls'));
  const undos = () => buttons().filter((b) => !b.hasAttribute('aria-controls'));
  const times = () => el.querySelectorAll('time').length;
  return { el, root, onUndo, click, more, undos, times };
}

describe('Recent changes', () => {
  const ENTRIES = [
    entry('h6', 'cap-a', 'spend_cap', 'Settings updated', 1),
    entry('h5', 'cap-a', 'spend_cap', 'Settings updated', 2),
    entry('h4', 'cap-a', 'spend_cap', 'Off → Watch', 3),
    entry('h3', 'loop-a', 'loop_breaker', 'Watch → Enforce', 4),
    entry('h2', 'cap-a', 'spend_cap', 'Watch → Off', 5),
    entry('h1', 'cap-b', 'spend_cap', 'Settings updated', 6),
    entry('h0', 'cap-b', 'spend_cap', 'Watch → Enforce', 7),
  ];

  it('folds changes to the same rule only when they are next to each other, and by rule id, not rule type', async () => {
    const m = await mount(ENTRIES);
    expect(m.el.textContent).toContain('Recent changes');
    // cap-a's three in a row fold; its older change, after loop-a's, is its own line; cap-b (the same kind of rule) is its own group.
    expect(m.more().map((b) => b.textContent)).toEqual(['2 earlier changes to Spend cap', '1 earlier change to Spend cap']);
    expect(m.more().map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    // Closed: the newest of each group and the single lines. The folded ones aren't mounted.
    expect(m.times()).toBe(4);
    for (const b of m.more()) {
      const body = m.el.querySelector(`#${b.getAttribute('aria-controls')}`) as HTMLElement;
      expect(body.hidden).toBe(true);
      expect(body.textContent).toBe('');
    }
    m.root.unmount();
  });

  it('opening a group shows every earlier change; closing hides them again; groups open on their own', async () => {
    const m = await mount(ENTRIES);
    const [first, second] = m.more();
    await m.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('true');
    expect(second.getAttribute('aria-expanded')).toBe('false');
    const body = m.el.querySelector(`#${first.getAttribute('aria-controls')}`) as HTMLElement;
    expect(body.hidden).toBe(false);
    expect(body.querySelectorAll('time')).toHaveLength(2);
    expect(m.times()).toBe(6);
    await m.click(second);
    expect(m.times()).toBe(7);
    await m.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    expect(m.times()).toBe(5);
    m.root.unmount();
  });

  it('each entry keeps its own Undo, which acts on that entry alone; there is no Undo for a group', async () => {
    const m = await mount(ENTRIES);
    // Closed: one Undo per line in view.
    expect(m.undos()).toHaveLength(4);
    await m.click(m.more()[0]);
    expect(m.undos()).toHaveLength(6);
    const body = m.el.querySelector(`#${m.more()[0].getAttribute('aria-controls')}`)!;
    const inside = [...body.querySelectorAll('button')];
    expect(inside).toHaveLength(2);
    await m.click(inside[1]);
    expect(m.onUndo).toHaveBeenCalledTimes(1);
    expect(m.onUndo).toHaveBeenCalledWith(undoFor(ENTRIES[2]), 'h4');
    // The newest entry's Undo is its own too.
    await m.click(m.undos()[0]);
    expect(m.onUndo).toHaveBeenLastCalledWith(undoFor(ENTRIES[0]), 'h6');
    m.root.unmount();
  });

  it('an earlier change that can’t be undone has no Undo, and the others keep theirs', async () => {
    const m = await mount(ENTRIES.slice(0, 3), (e) => e.id !== 'h5');
    await m.click(m.more()[0]);
    expect(m.times()).toBe(3);
    expect(m.undos()).toHaveLength(2);
    m.root.unmount();
  });

  it('nothing next to each other: no group, every change its own line', async () => {
    const m = await mount([ENTRIES[3], ENTRIES[4], ENTRIES[5]]);
    expect(m.more()).toHaveLength(0);
    expect(m.times()).toBe(3);
    m.root.unmount();
  });
});

// @vitest-environment happy-dom
// The closed row shared by the agent page and Overview's live feed: by default a closed body stays
// mounted (its reads and typing are kept); `keepMounted` false draws it only while open.
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Disclosure } from '@/components/agent/Disclosure';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: ReturnType<typeof createRoot>; el: HTMLElement }[] = [];
afterEach(() => { for (const { root, el } of mounted.splice(0)) { act(() => root.unmount()); el.remove(); } });

function Row(props: { keepMounted?: boolean; buttonTitle?: string }) {
  const [open, setOpen] = useState(false);
  return h(Disclosure, { id: 'sample', title: 'Sample row', summary: '3 things', open, onToggle: () => setOpen((v) => !v), ...props, children: h('input', { 'aria-label': 'Note', defaultValue: '' }) });
}
function mount(props: { keepMounted?: boolean; buttonTitle?: string } = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  act(() => root.render(h(Row, props)));
  return { el, button: () => el.querySelector<HTMLButtonElement>('#sample-button')!, panel: () => el.querySelector<HTMLElement>('#sample-panel')! };
}

describe('Disclosure', () => {
  it('by default keeps a closed body mounted and hidden, so what was typed in it survives closing', () => {
    const { button, panel } = mount();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(button().getAttribute('aria-controls')).toBe('sample-panel');
    expect(button().hasAttribute('title')).toBe(false);
    expect(panel().hidden).toBe(true);
    const input = panel().querySelector('input')!;
    expect(input).not.toBeNull();
    act(() => button().click());
    expect(panel().hidden).toBe(false);
    input.value = 'kept';
    act(() => button().click());
    expect(panel().hidden).toBe(true);
    // The same node, with its value.
    expect(panel().querySelector('input')).toBe(input);
    expect(panel().querySelector('input')!.value).toBe('kept');
  });

  it('keepMounted false: nothing is drawn while closed, and closing drops the body', () => {
    const { button, panel } = mount({ keepMounted: false, buttonTitle: 'Opens the sample.' });
    expect(button().getAttribute('title')).toBe('Opens the sample.');
    expect(panel().children).toHaveLength(0);
    act(() => button().click());
    expect(panel().querySelector('input')).not.toBeNull();
    act(() => button().click());
    expect(panel().children).toHaveLength(0);
  });
});

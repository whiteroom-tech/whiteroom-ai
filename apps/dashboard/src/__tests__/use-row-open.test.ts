// @vitest-environment happy-dom
// useRowOpen, the one open rule for the collapsed view's rows: attention opens a row, never shuts it.
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useRowOpen, type Attention } from '@/hooks/useRowOpen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;
function Row({ attention, anchors = [] }: { attention: Attention; anchors?: string[] }) {
  const [open, toggle, set] = useRowOpen(anchors, attention);
  return h('div', null,
    h('button', { id: 'row', 'aria-expanded': open, onClick: toggle }, 'Row'),
    h('button', { id: 'shut', onClick: () => set(false) }, 'Done'));
}
async function render(attention: Attention, anchors?: string[]) {
  if (!root) { el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); }
  await act(async () => { root!.render(h(Row, { attention, anchors })); });
}
const expanded = () => el.querySelector('#row')!.getAttribute('aria-expanded');
const press = (id: string) => act(async () => { (el.querySelector(`#${id}`) as HTMLButtonElement).click(); });
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); window.location.hash = ''; });

describe('useRowOpen', () => {
  it('open from the first paint when attention is already there (the server’s markup too)', () => {
    expect(renderToString(h(Row, { attention: true }))).toContain('aria-expanded="true"');
    expect(renderToString(h(Row, { attention: false }))).toContain('aria-expanded="false"');
  });

  it('stays open when the attention clears (acting inside it), and a close by hand holds until something new', async () => {
    await render(true);
    expect(expanded()).toBe('true');
    // The action inside cleared the trigger: never shut under the pointer.
    await render(false);
    expect(expanded()).toBe('true');
    await press('row');
    expect(expanded()).toBe('false');
    await render(false);
    expect(expanded()).toBe('false');
    // Something new needs it: opens again.
    await render(true);
    expect(expanded()).toBe('true');
    await press('row');
    await render(true);
    expect(expanded()).toBe('false');
  });

  it('a failure note as the cause: a second failure (cleared before the retry) opens it again', async () => {
    await render('Couldn’t save.');
    await press('row');
    expect(expanded()).toBe('false');
    await render(null);
    await render('Couldn’t save.');
    expect(expanded()).toBe('true');
  });

  it('no anchors: an empty hash never opens it; its setter shuts it outright', async () => {
    window.location.hash = '';
    await render(false, []);
    expect(expanded()).toBe('false');
    await press('row');
    await press('shut');
    expect(expanded()).toBe('false');
  });

  it('a #id it names opens it on arrival', async () => {
    window.location.hash = '#mine';
    await render(false, ['mine']);
    expect(expanded()).toBe('true');
  });
});

// @vitest-environment happy-dom
// Fleet key's own key (audit S01): the page holds only a mask. The key is
// read from the server when Reveal is chosen, and dropped again on Hide.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import './support/dialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const KEY = 'sk-wr-' + '0'.repeat(40);
const api = vi.hoisted(() => ({ reveal: vi.fn() }));

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('@/lib/owner-credentials', () => ({ rotateApiKey: vi.fn(), replaceProxyUrls: vi.fn() }));
vi.mock('@/lib/byok', () => ({ setByok: vi.fn(async () => {}) }));
vi.mock('@/app/fleet-key/actions', () => ({ revealFleetKey: api.reveal, openFleetKey: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { Onboarding } = await import('@/app/fleet-key/onboarding');

async function mount(isNew = false) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  // previewKeys: the provider key lists read nothing.
  await act(async () => { createRoot(el).render(h(Onboarding, { name: 'Test', email: 'test@example.invalid', keyMask: 'sk-wr-…0000', fleetId: 'f', isNew, previewKeys: [] })); });
  const card = () => el;
  const button = (label: string) => [...card().querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { button(label)!.click(); }); };
  return { el, card, button, click };
}

beforeEach(() => { api.reveal.mockReset(); document.body.innerHTML = ''; });

describe('Fleet key: the key is read only on Reveal', () => {
  it('shows the mask and asks the server for nothing until Reveal, for a new account too', async () => {
    for (const isNew of [false, true]) {
      const m = await mount(isNew);
      expect(m.el.textContent).toContain('sk-wr-…0000');
      expect(m.el.innerHTML).not.toContain(KEY);
      expect(api.reveal).not.toHaveBeenCalled();
      expect(m.button('Reveal')).toBeTruthy();
      document.body.innerHTML = '';
    }
  });

  it('Reveal reads and shows the key; Hide drops it', async () => {
    api.reveal.mockResolvedValue(KEY);
    const m = await mount();
    await m.click('Reveal');
    expect(api.reveal).toHaveBeenCalledTimes(1);
    expect(m.el.querySelector('.wr-key-field')?.textContent).toBe(KEY);
    await m.click('Hide');
    expect(m.el.innerHTML).not.toContain(KEY);
    expect(m.el.querySelector('.wr-key-field')?.textContent).toBe('sk-wr-…0000');
  });

  it('a key that can’t be read says so and stays hidden', async () => {
    api.reveal.mockResolvedValue(null);
    const m = await mount();
    await m.click('Reveal');
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t load your fleet key. Try again in a minute.');
    expect(m.button('Reveal')).toBeTruthy();
    api.reveal.mockRejectedValue(new Error('network'));
    await m.click('Reveal');
    expect(m.el.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t load your fleet key. Try again in a minute.');
  });
});

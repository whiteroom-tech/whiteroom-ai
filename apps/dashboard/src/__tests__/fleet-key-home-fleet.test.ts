// @vitest-environment happy-dom
// The Fleet key page: it shows what the server's open answered (the fleet,
// the cleared line, the wait over the sign-up cap, an error) and never holds
// the key or the token. Which fleet is made, and when: fleet-key-open.test.ts.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { id: 'u1', email: 'free.user@example.com', name: 'Free' } } }) }));
// The server's answer (open.ts, tested in fleet-key-open.test.ts): never a key or a token.
vi.mock('@/app/fleet-key/actions', () => ({ openFleetKey: m.open, revealFleetKey: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ initAnalytics: vi.fn(), analytics: { identify: vi.fn(), capture: vi.fn() } }));
vi.mock('@/components/ThemedShell', () => ({ ThemedShell: ({ children }: { children: unknown }) => h('div', null, children as never) }));
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: unknown }) => h('div', null, children as never) }));
// One-time lines (the cleared line, "You're live") come in through Onboarding's notice slot.
vi.mock('@/app/fleet-key/onboarding', () => ({ Onboarding: (p: { fleetId: string; isNew: boolean; notice?: unknown }) => { seen.props = p; return h('div', null, p.notice as never, `ONBOARDING ${p.fleetId}${p.isNew ? ' new' : ''}`); } }));
// The plan state (banner, caveat) reads the signed-in account: none here.
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
const seen: { props: Record<string, unknown> | null } = { props: null };
const { default: FleetKeyPage } = await import('@/app/fleet-key/page');

let root: Root;
let el: HTMLDivElement;
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
async function mount() {
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
  await act(async () => root.render(h(FleetKeyPage))); await flush();
}
const ready = (over: Record<string, unknown> = {}) => ({ kind: 'ready', fleetId: 'home-abc', isNew: false, keyMask: 'sk-wr-…0000', homeCleared: false, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seen.props = null;
});
afterEach(async () => { if (root) await act(async () => root.unmount()); document.body.innerHTML = ''; });

it('shows the fleet the server set up, and hands the page no key or token', async () => {
  m.open.mockResolvedValue(ready({ isNew: true }));
  await mount();
  expect(el.textContent).toBe('ONBOARDING home-abc new');
  expect(Object.keys(seen.props ?? {}).sort()).toEqual(['caveat', 'email', 'fleetId', 'isNew', 'keyMask', 'name', 'notice']);
  expect(seen.props?.keyMask).toBe('sk-wr-…0000');
});

it('a replaced retired home fleet shows the cleared line', async () => {
  m.open.mockResolvedValue(ready({ homeCleared: true }));
  await mount();
  expect(el.querySelector('.wr-plan-banner')?.textContent).toBe('Your Sandbox was cleared after 30 days unused. This is a new one.');
  expect(el.textContent).toContain('ONBOARDING home-abc');
});

it('the cleared line survives a reload, only for the fleet that replaced the retired one, and shows once', async () => {
  localStorage.setItem('wr_sandbox_cleared', 'home-abc');
  m.open.mockResolvedValue(ready());
  await mount();
  expect(el.querySelector('.wr-plan-banner')?.textContent).toBe('Your Sandbox was cleared after 30 days unused. This is a new one.');
  expect(localStorage.getItem('wr_sandbox_cleared')).toBeNull();
  await act(async () => root.unmount()); document.body.innerHTML = '';
  localStorage.setItem('wr_sandbox_cleared', 'home-other');
  await mount();
  expect(el.querySelector('.wr-plan-banner')).toBeNull();
  expect(localStorage.getItem('wr_sandbox_cleared')).toBeNull();
});

it('an error from the server is shown with Retry, and no fleet page', async () => {
  m.open.mockResolvedValue({ kind: 'error', error: 'Could not load your fleet. Please reload and try again.' });
  await mount();
  expect(el.textContent).toContain('Could not load your fleet. Please reload and try again.');
  expect(el.textContent).toContain('Retry');
  expect(seen.props).toBeNull();
});

it('a failed call to the server shows the load error', async () => {
  m.open.mockRejectedValue(new Error('network'));
  await mount();
  expect(el.textContent).toContain('Could not load your fleet. Please reload and try again.');
});

it('over the sign-up cap: says when the Sandbox opens', async () => {
  m.open.mockResolvedValue({ kind: 'over_cap', opensAt: new Date(Date.now() + 3_600_000).toISOString() });
  await mount();
  expect(el.textContent).toMatch(/Your account is ready\. We'll open your Sandbox/);
  expect(seen.props).toBeNull();
});

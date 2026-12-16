// @vitest-environment happy-dom
// Fleet key reads key_usage only when it will show it: with provider keys.
// With none (onboarding), nothing is asked. A failed read offers Retry.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProviderKey } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import './support/dialog';

const KEY: ProviderKey = { wrKey: 'sk-wr-placeholder...', provider: 'anthropic', keyHint: '5678', createdAt: '2026-11-01T00:00:00Z' };
const api = vi.hoisted(() => ({ keys: [] as unknown[], usage: vi.fn(), names: vi.fn(async (): Promise<Record<string, string> | null> => null) }));

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('@/lib/owner-credentials', () => ({ rotateApiKey: vi.fn(), replaceProxyUrls: vi.fn() }));
vi.mock('@/lib/byok', () => ({ setByok: vi.fn(async () => {}) }));
vi.mock('@/lib/proxy-keys', () => ({ revealableProxyKeys: async () => [], rememberProxyKey: vi.fn(), dropProxyKey: vi.fn(), revealProxyKey: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  listProviderKeys: async () => ({ success: true, keys: api.keys }),
  gatewayKeysGet: async () => ({ keys: [], max: 2 }),
  getBedrockRoleStatus: async () => ({ success: true, configured: false }),
  keyUsage: api.usage,
  agentNamesGet: api.names,
}));

const { Onboarding } = await import('@/app/fleet-key/onboarding');
const { useKeyUsage } = await import('@/app/fleet-key/key-usage');

async function mount() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(Onboarding, { name: 'Test', email: 'test@example.invalid', keyMask: 'sk-wr-…lder', fleetId: 'f', isNew: false })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { el, root };
}

beforeEach(() => { api.keys = []; api.usage.mockReset(); api.names.mockReset(); api.names.mockResolvedValue(null); document.body.innerHTML = ''; });

describe('Fleet key: when key_usage is read', () => {
  it('no provider keys (onboarding): nothing is asked and nothing new shows', async () => {
    const { el, root } = await mount();
    expect(api.usage).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain('Keys and agents');
    await act(async () => { root.unmount(); });
  });

  it('with keys: asked once, and what it reads is shown', async () => {
    api.keys = [KEY];
    api.usage.mockResolvedValue({ truncated: false, rows: [] });
    const { el, root } = await mount();
    expect(api.usage).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('No calls in 7 days.');
    await act(async () => { root.unmount(); });
  });

  it('an engine without it: asked once, the page as before', async () => {
    api.keys = [KEY];
    api.usage.mockResolvedValue(null);
    const { el, root } = await mount();
    expect(api.usage).toHaveBeenCalledTimes(1);
    expect(el.textContent).not.toContain('Keys and agents');
    expect(el.querySelector('[aria-label="Loading key usage"]')).toBeNull();
    await act(async () => { root.unmount(); });
  });

  it('a failed read: Retry asks again and shows what comes back', async () => {
    api.keys = [KEY];
    api.usage.mockResolvedValueOnce('error').mockResolvedValueOnce({ truncated: false, rows: [] });
    const { el, root } = await mount();
    expect(el.textContent).toContain('Couldn’t load key usage.');
    const retry = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => { retry.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain('No calls in 7 days.');
    await act(async () => { root.unmount(); });
  });

  it('a read dropped on the way (keys gone, then back) is asked again, and its answer shown', async () => {
    const pending: ((v: unknown) => void)[] = [];
    api.usage.mockImplementation(() => new Promise((r) => { pending.push(r); }));
    const seen: { usage: unknown }[] = [];
    function Probe({ enabled }: { enabled: boolean }) { seen.push(useKeyUsage('f', enabled)); return null; }
    const el = document.createElement('div');
    const root = createRoot(el);
    const empty = { truncated: false, rows: [] };
    await act(async () => { root.render(h(Probe, { enabled: true })); });
    expect(api.usage).toHaveBeenCalledTimes(1);
    // Keys gone while the read is on its way, then back: the first answer is dropped, the read asked again.
    await act(async () => { root.render(h(Probe, { enabled: false })); });
    await act(async () => { pending[0](empty); });
    expect(seen.at(-1)!.usage).toBeUndefined();
    await act(async () => { root.render(h(Probe, { enabled: true })); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    await act(async () => { pending[1](empty); });
    expect(seen.at(-1)!.usage).toEqual(empty);
    // Answered: keys coming and going again don't ask a third time.
    await act(async () => { root.render(h(Probe, { enabled: false })); });
    await act(async () => { root.render(h(Probe, { enabled: true })); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)!.usage).toEqual(empty);
    await act(async () => { root.unmount(); });
  });
});

describe('useKeyUsage: refusals and agent names', () => {
  const row = (agentId: string | null) => ({ keyPrefix: 'sk-wr-placeholder', credential: 'bound_key', agentId, calls: 3, lastAt: '2026-12-15T10:00:00Z' });
  const usageOf = (...rows: ReturnType<typeof row>[]) => ({ truncated: false, rows });

  async function probe() {
    const seen: ReturnType<typeof useKeyUsage>[] = [];
    function Probe() { seen.push(useKeyUsage('f', true)); return null; }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(h(Probe)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return { last: () => seen.at(-1)!, root };
  }

  it('a sign-in that ran out (401): nothing new shows, and a later Retry recovers', async () => {
    const ok = usageOf(row('a'));
    api.usage.mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 })).mockResolvedValueOnce(ok);
    const { last, root } = await probe();
    expect(last().usage).toBeNull();
    expect(last().retrying).toBe(false);
    await act(async () => { last().retry(); await new Promise((r) => setTimeout(r, 0)); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    expect(last().usage).toEqual(ok);
    expect(last().retrying).toBe(false);
    await act(async () => { root.unmount(); });
  });

  it('a read that throws without a status (network down): nothing new shows, and a later Retry recovers', async () => {
    const ok = usageOf(row('a'));
    api.usage.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(ok);
    const { last, root } = await probe();
    expect(last().usage).toBeNull();
    expect(last().retrying).toBe(false);
    await act(async () => { last().retry(); await new Promise((r) => setTimeout(r, 0)); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    expect(last().usage).toEqual(ok);
    await act(async () => { root.unmount(); });
  });

  it('asks for names only when a call has an agent name', async () => {
    api.usage.mockResolvedValue(usageOf(row(null)));
    const { root } = await probe();
    expect(api.names).not.toHaveBeenCalled();
    await act(async () => { root.unmount(); });
    api.usage.mockResolvedValue(usageOf());
    const again = await probe();
    expect(api.names).not.toHaveBeenCalled();
    await act(async () => { again.root.unmount(); });
  });

  it('shows display names for ids, and raw ids when the names lookup fails', async () => {
    api.keys = [KEY];
    api.usage.mockResolvedValue(usageOf(row('claims-intake'), row(null)));
    api.names.mockResolvedValue({ 'claims-intake': 'Claims intake' });
    const named = await mount();
    expect(api.names).toHaveBeenCalledTimes(1);
    expect(named.el.textContent).toContain('Claims intake 3');
    expect(named.el.textContent).toContain('Unnamed agent 3');
    await act(async () => { named.root.unmount(); });

    document.body.innerHTML = '';
    api.names.mockRejectedValue(new Error('names down'));
    const raw = await mount();
    expect(raw.el.textContent).toContain('claims-intake 3');
    expect(raw.el.textContent).not.toContain('Claims intake');
    await act(async () => { raw.root.unmount(); });
  });

  it('a names lookup dropped on the way is asked again, and its names shown when they land', async () => {
    const first = usageOf(row('claims-intake'));
    const second = usageOf(row('claims-intake'));
    const pending: ((v: Record<string, string> | null) => void)[] = [];
    api.names.mockImplementation(() => new Promise((r) => { pending.push(r); }));
    api.usage.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const { last, root } = await probe();
    expect(api.names).toHaveBeenCalledTimes(1);
    // A Retry lands a new answer while the first lookup is on its way: the first lookup's names are dropped.
    await act(async () => { last().retry(); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { pending[0]({ 'claims-intake': 'Stale name' }); });
    expect(last().names).toBeNull();
    expect(api.names).toHaveBeenCalledTimes(2);
    await act(async () => { pending[1]({ 'claims-intake': 'Claims intake' }); });
    expect(last().names).toEqual({ 'claims-intake': 'Claims intake' });
    // Landed: nothing asked again.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(api.names).toHaveBeenCalledTimes(2);
    await act(async () => { root.unmount(); });
  });

  it('keys gone while a Retry is on its way: asked again when they’re back, and Retry doesn’t stay busy', async () => {
    const ok = usageOf(row('a'));
    const pending: ((v: unknown) => void)[] = [];
    api.usage.mockResolvedValueOnce('error').mockImplementation(() => new Promise((r) => { pending.push(r); }));
    const seen: ReturnType<typeof useKeyUsage>[] = [];
    function Probe({ enabled }: { enabled: boolean }) { seen.push(useKeyUsage('f', enabled)); return null; }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(h(Probe, { enabled: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(seen.at(-1)!.usage).toBe('error');
    await act(async () => { seen.at(-1)!.retry(); });
    expect(api.usage).toHaveBeenCalledTimes(2);
    await act(async () => { root.render(h(Probe, { enabled: false })); });
    await act(async () => { pending[0](ok); });
    expect(seen.at(-1)!.retrying).toBe(true);
    await act(async () => { root.render(h(Probe, { enabled: true })); });
    expect(api.usage).toHaveBeenCalledTimes(3);
    await act(async () => { pending[1](ok); });
    expect(seen.at(-1)!.usage).toEqual(ok);
    expect(seen.at(-1)!.retrying).toBe(false);
    await act(async () => { root.unmount(); });
  });
});

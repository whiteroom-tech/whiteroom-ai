// Fleet key's "which agent uses which key": the engine's key_usage read
// (tolerant parsing), the per-key rollup and the cards, rendered with sample
// data as /dev/fleet-key shows them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bareKeyPrefix, keyRollups, keyUsageTotals, newestFirst, parseKeyUsage, sharedKeyAgents, type KeyUsage, type KeyUsageRow } from '@/lib/key-usage';
import { KeyUsageTiles, KeysAndAgentsCard, SharedKeyAgentsCard, keyLabel, sharedNote, usedByLine } from '@/app/fleet-key/key-usage';
import { PREVIEW_KEY_USAGE } from '@/app/dev/fleet-key/usage-states';
import { DASHBOARD_ONLY_ACTIONS } from '@/lib/owner-actions';
import type { ProviderKey } from '@/lib/whiteroom/types';

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('@/lib/owner-credentials', () => ({ rotateApiKey: vi.fn(), replaceProxyUrls: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
const { Onboarding } = await import('@/app/fleet-key/onboarding');

const NOW = Date.parse('2026-12-15T12:00:00Z');
const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const KEYS: ProviderKey[] = [
  { wrKey: 'sk-wr-aaaa1111...', provider: 'anthropic', keyHint: '4f2c', createdAt: '2026-09-21T10:00:00Z' },
  { wrKey: 'sk-wr-bbbb2222...', provider: 'openai', keyHint: 'b7e1', createdAt: '2026-12-14T10:00:00Z' },
  { wrKey: 'sk-wr-cccc3333...', provider: 'anthropic', keyHint: '91aa', createdAt: '2026-10-28T10:00:00Z', agentId: 'claims-triage' },
];
const row = (r: Partial<KeyUsageRow>): KeyUsageRow => ({ keyPrefix: 'sk-wr-aaaa1111', credential: 'bound_key', agentId: 'claims-intake', calls: 1, lastAt: at(1), ...r });
const usage = (rows: KeyUsageRow[], truncated = false): KeyUsage => ({ from: at(168), to: at(0), rows, truncated });
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('parseKeyUsage', () => {
  it('reads the engine’s reply', () => {
    const u = parseKeyUsage({ fleetId: 'f1', days: 7, from: 'a', to: 'b', truncated: false, rows: [{ keyPrefix: 'sk-wr-aaaa1111', credential: 'fleet_key', agentId: 'x', calls: 3, lastAt: '2026-12-15T10:00:00Z' }] });
    expect(u).toEqual({ from: 'a', to: 'b', truncated: false, rows: [{ keyPrefix: 'sk-wr-aaaa1111', credential: 'fleet_key', agentId: 'x', calls: 3, lastAt: '2026-12-15T10:00:00Z' }] });
  });

  it('shows an unknown credential as other, keeps a null agent, and drops malformed rows', () => {
    const u = parseKeyUsage({ rows: [
      { keyPrefix: 'sk-wr-a...', credential: 'quantum_key', agentId: 'x', calls: 2, lastAt: 'not a time' },
      { keyPrefix: null, credential: 'none', agentId: null, calls: 4, lastAt: null },
      { keyPrefix: 5, credential: 'none', agentId: 'x', calls: 1 },
      { keyPrefix: null, credential: 'none', agentId: 7, calls: 1 },
      { keyPrefix: null, credential: 'none', agentId: 'x', calls: -1 },
      { keyPrefix: null, credential: 'none', agentId: 'x', calls: 'many' },
      { keyPrefix: null, credential: 'none', agentId: 'x', calls: 0 },
      null, 'row',
    ] })!;
    expect(u.rows).toEqual([
      { keyPrefix: 'sk-wr-a', credential: 'other', agentId: 'x', calls: 2, lastAt: null },
      { keyPrefix: null, credential: 'none', agentId: null, calls: 4, lastAt: null },
    ]);
    expect(u.truncated).toBe(false);
  });

  it('is null for an engine without key_usage or one that says it’s unavailable', () => {
    expect(parseKeyUsage({ error: 'Unknown action.' })).toBeNull();
    expect(parseKeyUsage({ unavailable: true, rows: [] })).toBeNull();
    expect(parseKeyUsage(null)).toBeNull();
    expect(parseKeyUsage('nope')).toBeNull();
  });

  it('strips list_keys’ trailing dots for matching', () => {
    expect(bareKeyPrefix('sk-wr-1a2b...')).toBe('sk-wr-1a2b');
  });
});

describe('keyUsage (client)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const reply = (status: number, body: unknown) => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fn);
    return fn;
  };

  it('is dashboard-only: the BFF adds the service credential for the owner', () => {
    expect(DASHBOARD_ONLY_ACTIONS.has('key_usage')).toBe(true);
  });

  it('asks for 7 days, and an older engine’s refusal or a 403 leaves the page as it was', async () => {
    const { keyUsage } = await import('@/lib/whiteroom/client');
    const fetch = reply(200, { rows: [] });
    expect(await keyUsage({ fleetId: 'f1' })).toEqual({ from: null, to: null, rows: [], truncated: false });
    const sent = JSON.parse(fetch.mock.calls[0][1]?.body as string);
    expect(sent).toMatchObject({ action: 'key_usage', fleet_id: 'f1', days: 7 });
    reply(400, { error: 'Unknown action.' });
    expect(await keyUsage({ fleetId: 'f1' })).toBeNull();
    reply(403, { error: 'This action is only available from the WhiteRoom dashboard.' });
    expect(await keyUsage({ fleetId: 'f1' })).toBeNull();
  });

  it('a sign-in that ran out (401) is thrown, as on the page’s other reads, never shown as a failed read', async () => {
    const { keyUsage } = await import('@/lib/whiteroom/client');
    reply(401, { error: 'Unauthorized' });
    await expect(keyUsage({ fleetId: 'f1' })).rejects.toMatchObject({ status: 401 });
  });

  it('a 503 is a failed read, said in the card', async () => {
    const { keyUsage } = await import('@/lib/whiteroom/client');
    reply(503, { error: 'Key usage couldn’t be read. Try again in a minute.' });
    expect(await keyUsage({ fleetId: 'f1' })).toBe('error');
  });

  it('only an unknown action or a refusal means not available; a busy or timed-out engine is a failed read', async () => {
    const { keyUsage } = await import('@/lib/whiteroom/client');
    const cases: [number, unknown, 'error' | null][] = [
      [400, { error: 'Unknown action.' }, null],
      [403, { error: 'This action is only available from the WhiteRoom dashboard.' }, null],
      [429, { error: 'Too many requests.' }, 'error'],
      [408, { error: 'Request timeout.' }, 'error'],
      [400, { error: 'days must be a whole number from 1 to 30.' }, 'error'],
      [500, { error: 'boom' }, 'error'],
    ];
    for (const [status, body, want] of cases) {
      reply(status, body);
      expect(await keyUsage({ fleetId: 'f1' }), `${status} ${JSON.stringify(body)}`).toBe(want);
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    expect(await keyUsage({ fleetId: 'f1' })).toBe('error');
  });
});

describe('rollup', () => {
  it('sorts keys newest created first, an unreadable date last', () => {
    expect(newestFirst([...KEYS, { ...KEYS[0], createdAt: 'x' }]).map((k) => k.keyHint)).toEqual(['b7e1', '91aa', '4f2c', '4f2c']);
  });

  it('rolls calls up per key: who used it, last used, unused keys, removed keys last', () => {
    const rolls = keyRollups(KEYS, usage([
      row({ calls: 412, lastAt: at(1) }),
      row({ agentId: 'triage', calls: 3, lastAt: at(3) }),
      row({ keyPrefix: 'sk-wr-cccc3333', agentId: 'claims-triage', calls: 9 }),
      row({ keyPrefix: 'sk-wr-dead0000', calls: 5 }),
      row({ keyPrefix: null, credential: 'fleet_key', agentId: 'policy-qa', calls: 50 }),
    ]));
    expect(rolls.map(keyLabel)).toEqual(['OpenAI …b7e1', 'Anthropic …91aa', 'Anthropic …4f2c', 'Removed key sk-wr-dead0000…']);
    const [openai, tied, any, gone] = rolls;
    expect(openai.unused).toBe(true);
    expect(usedByLine(openai, null)).toBe('None');
    expect(any.usedBy).toEqual([{ agentId: 'claims-intake', calls: 412 }, { agentId: 'triage', calls: 3 }]);
    expect(usedByLine(any, { 'claims-intake': 'Claims intake' })).toBe('Claims intake 412 · triage 3');
    expect(any.lastAt).toBe(at(1));
    expect(tied.boundTo).toBe('claims-triage');
    expect(tied.otherAgents).toEqual([]);
    expect(gone.key).toBeNull();
    expect(gone.calls).toBe(5);
  });

  it('flags a tied key whose calls came under another agent’s name', () => {
    const [, tied] = keyRollups(KEYS, usage([
      row({ keyPrefix: 'sk-wr-cccc3333', agentId: 'claims-triage', calls: 9 }),
      row({ keyPrefix: 'sk-wr-cccc3333', credential: 'signed_name', agentId: 'fraud-check', calls: 2 }),
    ]));
    expect(tied.otherAgents).toEqual(['fraud-check']);
  });

  it('a call with no name found on a tied key is listed, not flagged', () => {
    const [, tied] = keyRollups(KEYS, usage([
      row({ keyPrefix: 'sk-wr-cccc3333', agentId: 'claims-triage', calls: 9 }),
      row({ keyPrefix: 'sk-wr-cccc3333', agentId: null, calls: 1 }),
    ]));
    expect(tied.otherAgents).toEqual([]);
    expect(usedByLine(tied, null)).toBe('claims-triage 9 · Unnamed agent 1');
    const t = text(renderToStaticMarkup(h(KeysAndAgentsCard, { keys: KEYS, names: null, now: NOW, usage: usage([row({ keyPrefix: 'sk-wr-cccc3333', agentId: null, calls: 1 })]) })));
    expect(t).not.toContain('Used by other agents');
  });

  it('matches a key only on its exact prefix: a shorter or odd one is a removed key', () => {
    const rolls = keyRollups(KEYS, usage([
      row({ keyPrefix: 'sk-wr-aaaa', calls: 2 }),
      row({ keyPrefix: 'sk-wr-aaaa1111x', calls: 3 }),
    ]));
    expect(rolls.find((r) => r.key?.keyHint === '4f2c')!.unused).toBe(true);
    expect(rolls.filter((r) => !r.key).map(keyLabel)).toEqual(['Removed key sk-wr-aaaa1111x…', 'Removed key sk-wr-aaaa…']);
  });

  it('lists agents calling without their own key, and the totals', () => {
    const u = usage([
      row({ calls: 400, lastAt: at(1) }),
      row({ keyPrefix: null, credential: 'fleet_key', agentId: 'policy-qa', calls: 50, lastAt: at(2) }),
      row({ keyPrefix: null, credential: 'none', agentId: 'policy-qa', calls: 4, lastAt: at(9) }),
      row({ keyPrefix: null, credential: 'session', agentId: null, calls: 2, lastAt: at(0.5) }),
      row({ keyPrefix: 'sk-wr-cccc3333', credential: 'signed_name', agentId: 'signed', calls: 3 }),
    ]);
    expect(sharedKeyAgents(u)).toEqual([
      { agentId: 'policy-qa', calls: 54, lastAt: at(2), credentials: ['fleet_key', 'none'] },
      { agentId: null, calls: 2, lastAt: at(0.5), credentials: ['session'] },
    ]);
    expect(keyUsageTotals(u)).toEqual({ agentsCalling: 4, onSharedKey: 2, sharedCalls: 56, lastAt: at(0.5), calls: 459 });
    expect(sharedNote(sharedKeyAgents(u))).toBe('2 agents · 56 calls in 7 days');
    expect(sharedNote([])).toBe('None in 7 days');
  });
});

describe('cards', () => {

  it('tiles: keys, agents calling, on a shared key (amber), last call', () => {
    const html = renderToStaticMarkup(h(KeyUsageTiles, { keys: KEYS, now: NOW, usage: usage([row({ calls: 3, lastAt: at(2) }), row({ keyPrefix: null, credential: 'fleet_key', agentId: 'qa', calls: 1, lastAt: at(5) })]) }));
    const t = text(html);
    expect(t).toContain('Keys 3 1 tied to one agent');
    expect(t).toContain('Agents calling 2 in 7 days');
    expect(t).toContain('On a shared key 1 without their own key');
    expect(t).toContain('2 hours ago');
    expect(t).toMatch(/Last call \d{1,2}:\d{2} [ap]m 2 hours ago/);
    expect(html).toMatch(/class="[^"]*warn[^"]*">1</);
    const calm = renderToStaticMarkup(h(KeyUsageTiles, { keys: KEYS, now: NOW, usage: usage([row({})]) }));
    expect(text(calm)).toContain('On a shared key 0 Every agent has its own key');
    expect(calm).not.toMatch(/class="[^"]*warn[^"]*">0</);
  });

  it('Keys and agents: each key with created date, tied to, used by, last used and its flags', () => {
    const t = text(renderToStaticMarkup(h(KeysAndAgentsCard, { keys: KEYS, names: { 'claims-triage': 'Claims triage' }, now: NOW, usage: usage([
      row({ calls: 412 }),
      row({ keyPrefix: 'sk-wr-cccc3333', credential: 'signed_name', agentId: 'fraud-check', calls: 7 }),
      row({ keyPrefix: 'sk-wr-dead0000', calls: 5 }),
    ]) })));
    expect(t).toContain('Keys and agents');
    expect(t).toContain('OpenAI …b7e1 Created Dec 14 Not used in 7 days Any agent None');
    expect(t).toContain('Anthropic …91aa Created Oct 28 Used by other agents Claims triage fraud-check 7');
    expect(t).toContain('Anthropic …4f2c Created Sep 21 Any agent claims-intake 412 1 hour ago');
    expect(t).toContain('Removed key sk-wr-dead0000… — claims-intake 5');
    expect(t.indexOf('…b7e1')).toBeLessThan(t.indexOf('…91aa'));
    expect(t.indexOf('…4f2c')).toBeLessThan(t.indexOf('Removed key'));
    expect(t).not.toContain('Showing the busiest');
  });

  it('rows cut (truncated): said under the table, and no key is called unused', () => {
    const t = text(renderToStaticMarkup(h(KeysAndAgentsCard, { keys: KEYS, names: null, now: NOW, usage: usage([row({ calls: 412 })], true) })));
    expect(t).toContain('Showing the busiest 500.');
    expect(t).not.toContain('Not used in 7 days');
  });

  it('tiles: no calls say so, not that every agent has its own key', () => {
    const t = text(renderToStaticMarkup(h(KeyUsageTiles, { keys: KEYS, now: NOW, usage: usage([]) })));
    expect(t).toContain('On a shared key — No calls in 7 days');
    expect(t).toContain('Agents calling 0 in 7 days');
    expect(t).toContain('Last call None in 7 days');
    expect(t).not.toContain('Every agent');
  });

  it('tiles: rows cut give lower bounds and never claim every agent', () => {
    const some = text(renderToStaticMarkup(h(KeyUsageTiles, { keys: KEYS, now: NOW, usage: usage([
      row({ calls: 9 }), row({ keyPrefix: null, credential: 'fleet_key', agentId: 'qa', calls: 2 }),
    ], true) })));
    expect(some).toContain('Agents calling 2+ in 7 days');
    expect(some).toContain('On a shared key 1+ without their own key');
    expect(some).toContain('among the busiest 500');
    const none = text(renderToStaticMarkup(h(KeyUsageTiles, { keys: KEYS, now: NOW, usage: usage([row({ calls: 9 })], true) })));
    expect(none).toContain('On a shared key 0+ among the busiest 500');
    expect(none).not.toContain('Every agent');
  });

  it('the closed row with rows cut: lower bounds, and no claim about every agent', () => {
    const cut = usage([row({ keyPrefix: null, credential: 'fleet_key', agentId: 'qa', calls: 2 })], true);
    expect(sharedNote(sharedKeyAgents(cut), true)).toBe('1+ agents · 2+ calls in 7 days');
    expect(sharedNote([], true)).toBe('None among the busiest 500');
    const t = text(renderToStaticMarkup(h(SharedKeyAgentsCard, { names: null, now: NOW, usage: usage([row({})], true) })));
    expect(t).toContain('None among the busiest 500.');
    expect(t).not.toContain('Every agent');
  });

  it('Keys and agents: no calls, and a failed read said in the card only', () => {
    expect(text(renderToStaticMarkup(h(KeysAndAgentsCard, { keys: KEYS, names: null, usage: usage([]) })))).toContain('No calls in the last 7 days.');
    const error = renderToStaticMarkup(h(KeysAndAgentsCard, { keys: KEYS, names: null, usage: 'error', onRetry: () => {} }));
    expect(text(error)).toContain('Couldn’t load key usage.');
    expect(error).toMatch(/<button[^>]*>Retry<\/button>/);
  });

  it('Agents without their own key: a closed row that opens and warns when there are any, with how each called and the Controls link', () => {
    const html = renderToStaticMarkup(h(SharedKeyAgentsCard, { names: null, now: NOW, usage: usage([
      row({ keyPrefix: null, credential: 'fleet_key', agentId: 'policy-qa', calls: 54, lastAt: at(2) }),
      row({ keyPrefix: null, credential: 'none', agentId: null, calls: 3, lastAt: at(30) }),
    ]) }));
    const t = text(html);
    // Something needs attention: the row opens itself.
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-tone="warn"');
    const calm = renderToStaticMarkup(h(SharedKeyAgentsCard, { names: null, now: NOW, usage: usage([row({})]) }));
    expect(calm).toContain('aria-expanded="false"');
    expect(text(calm)).toContain('None in 7 days');
    expect(t).toContain('Agents without their own key 2 agents · 57 calls in 7 days');
    expect(t).toContain('policy-qa Shared key 54 2 hours ago');
    expect(t).toContain('Unnamed agent Provider key 3 1 day ago');
    expect(html).toContain('href="/controls#ctl-set-key"');
  });
});

describe('the page', () => {
  const page = (preview?: (typeof PREVIEW_KEY_USAGE)[string], keys: ProviderKey[] = KEYS) =>
    renderToStaticMarkup(h(Onboarding, { name: 'N', email: 'n@example.com', keyMask: 'sk-wr-…7f3a', fleetId: 'f1', isNew: false, previewKeys: keys, previewUsage: preview }));
  const order = (html: string, ids: string[]) => ids.map((id) => html.indexOf(id));

  it('an engine without key_usage leaves the page as today', () => {
    for (const html of [page(undefined), page(PREVIEW_KEY_USAGE.none)]) {
      expect(html).not.toContain('Keys and agents');
      expect(html).not.toContain('Agents without their own key');
      expect(html).not.toContain('Agents calling');
      expect(html).toContain('Point your agent at WhiteRoom');
      expect(html).toContain('Your WhiteRoom fleet key');
      expect(html).toContain('Gateway signing keys');
    }
  });

  it('no keys: onboarding as is, whatever the usage', () => {
    const html = page(PREVIEW_KEY_USAGE.shared, []);
    expect(html).not.toContain('Keys and agents');
    expect(html).not.toContain('Agents calling');
  });

  it('cards in order: tiles, Point your agent, Keys and agents, Agents without their own key, fleet key, gateway keys', () => {
    const html = page(PREVIEW_KEY_USAGE.shared);
    const at = order(html, ['Agents calling', 'id="point"', 'id="keys-agents"', 'id="shared-key-agents"', 'id="fleet-key-title"', 'id="gateway-keys"']);
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('quiet: tiles and "No calls", no closed row; error: the card says so, nothing else new', () => {
    const quiet = page(PREVIEW_KEY_USAGE.quiet);
    expect(quiet).toContain('No calls in the last 7 days.');
    expect(quiet).not.toContain('Agents without their own key');
    const error = page(PREVIEW_KEY_USAGE.error);
    expect(error).toContain('Couldn’t load key usage.');
    expect(error).toMatch(/<button[^>]*>Retry<\/button>/);
    expect(error).not.toContain('Agents calling');
    expect(error).not.toContain('Agents without their own key');
  });

  it('loading: holds the tiles’ place above Point your agent, nothing else new yet', () => {
    const html = page(PREVIEW_KEY_USAGE.loading);
    expect(html).toContain('aria-label="Loading key usage"');
    expect(html.indexOf('Loading key usage')).toBeLessThan(html.indexOf('id="point"'));
    expect(html).not.toContain('Keys and agents');
  });

  it('lists provider keys newest created first with their created date', () => {
    const html = page(undefined);
    expect(html.indexOf('key ending b7e1')).toBeLessThan(html.indexOf('key ending 91aa'));
    expect(html.indexOf('key ending 91aa')).toBeLessThan(html.indexOf('key ending 4f2c'));
    expect(html).toContain('Created Dec 14');
  });
});

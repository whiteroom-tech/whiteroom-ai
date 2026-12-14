import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The org baseline's model read (engine /internal/org-models), with the same
// secret as the org snapshot, and the snapshot's new org rule fields kept.

vi.mock('@/lib/db', () => ({ db: () => ({ query: vi.fn() }) }));
const { fetchOrgModels, fetchOrgSnapshot } = await import('@/lib/org-snapshot');

let f: ReturnType<typeof vi.fn>;
const reply = (body: unknown, status = 200) => { f = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })); vi.stubGlobal('fetch', f); };

beforeEach(() => { process.env.WR_ENTITLEMENT_SYNC_SECRET = 'sync-secret-placeholder'; });
afterEach(() => { vi.unstubAllGlobals(); delete process.env.WR_ENTITLEMENT_SYNC_SECRET; });

describe('fetchOrgModels', () => {
  it('asks with the sync secret and keeps only fleets asked for', async () => {
    reply({ fleets: [{ fleetId: 'f1', models: ['model-a', 7, ''] }, { fleetId: 'f-not-asked', models: ['x'] }] });
    const out = await fetchOrgModels(['f1', 'f2']);
    expect([...out!]).toEqual([['f1', ['model-a']]]);
    const [url, init] = f.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toMatch(/\/internal\/org-models$/);
    expect(init.headers['x-wr-sync-secret']).toBe('sync-secret-placeholder');
    expect(JSON.parse(String(init.body))).toEqual({ fleetIds: ['f1', 'f2'] });
  });

  it('null when the engine refuses or there is no secret; nothing asked for no fleets', async () => {
    reply({}, 500);
    expect(await fetchOrgModels(['f1'])).toBeNull();
    expect(await fetchOrgModels([])).toEqual(new Map());
    delete process.env.WR_ENTITLEMENT_SYNC_SECRET;
    expect(await fetchOrgModels(['f1'])).toBeNull();
  });
});

describe('org snapshot', () => {
  it('keeps orgRules and model tokens', async () => {
    const fleet = {
      fleetId: 'f-snap', exists: true, agents: [{ agentId: 'a', lastCallHour: null, models: [{ provider: 'p', model: 'm', maker: 'x', servedFrom: 'p', servedTag: 'seen', calls: 1, costMicros: 2, tokens: 300 }] }],
      truncated: false, controls: [], agentKey: 'off', packs: [],
      orgRules: [{ orgRuleId: 'or-1', ruleId: 'r-1', mode: 'watch', version: 2, blocked: 0, flagged: 4 }],
    };
    reply({ asOf: '2026-12-13T00:00:00Z', fleets: [fleet] });
    const snap = await fetchOrgSnapshot(['f-snap'], 7);
    expect(snap.fleets.get('f-snap')).toEqual(fleet);
  });
});

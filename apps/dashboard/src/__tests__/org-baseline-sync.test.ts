import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Org baseline rules (spec Rev 2, §5.3). The pure decisions (planSync,
// outcomeOf, changedRules, removedRules, whoBodies, engineMatches) directly;
// then syncOrgFleet, its hooks and the self-heal against an in-memory
// stand-in for the tables they read, routed by SQL shape, and a stubbed
// engine, for the flow between the reads, the engine's reply and what is
// recorded. The SQL itself (the gen guard on org_rule_status, the snapshot
// reads) is tested against Postgres in org-baseline.db.test.ts.
// Placeholder ids and tokens only.

const query = vi.hoisted(() => vi.fn());
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/db', () => ({ db: () => ({ query, connect: async () => ({ query, release: vi.fn() }) }) }));

interface State {
  /** fleet → its holders (provisioned first wins, like fleetOwner). */
  holders: Record<string, Array<{ userId: string; provisioned: boolean; since: number }>>;
  members: Array<{ user_id: string; org_id: string }>;
  orgs: Record<string, { gen: number; excluded: string[]; rules: Array<Record<string, unknown>> }>;
  /** `org:user` → the rules of that member's department. */
  dept: Record<string, Array<Record<string, unknown>>>;
  users: string[];
  tokens: Record<string, string>;
  status: Array<{ org_id: string; fleet_id: string; gen: number; status: string; error: string | null; rules: unknown; on?: unknown }>;
  controlActions: Array<{ fleet_id: string; action: string; rule_id: string | null; user_id: string }>;
  statements: string[];
  seq: number;
  failAll?: boolean;
  /** Reads fail, writes work. */
  failReads?: boolean;
}
let state: State;

const rows = (r: Array<Record<string, unknown>>) => ({ rows: r, rowCount: r.length });

function rule(type: string, over: Record<string, unknown> = {}) {
  return {
    id: `or-${type}`, rule_type: type, params: type === 'model_allowlist' ? { allowedModels: ['model-a'] } : { threshold: 5, scope: 'run' },
    mode: 'watch', response: null, also_notify: false, version: 1, changed_by: 'u-admin', changed_at: '2026-12-01T00:00:00Z', ...over,
  };
}

async function fake(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  state.statements.push(s);
  if (state.failAll) throw new Error('db down');
  if (state.failReads && s.startsWith('SELECT')) throw new Error('read failed');
  if (s.startsWith("UPDATE org_rule_status SET status = 'failed'")) {
    const [o, f, e] = params as string[];
    for (const x of state.status) if (x.org_id === o && x.fleet_id === f && x.status === 'pending') Object.assign(x, { status: 'failed', error: e });
    return rows([]);
  }
  const p = params as string[];
  if (/^(BEGIN|COMMIT|ROLLBACK)/.test(s)) return rows([]);
  if (s.startsWith('SELECT fleet_id AS "fleetId", id AS "userId", true AS provisioned')) {
    const ids = params[0] as string[];
    return rows(ids.flatMap((f) => (state.holders[f] ?? []).map((h) => ({ fleetId: f, ...h }))));
  }
  if (s.startsWith('SELECT m.org_id, o.name, m.role FROM organization_members m')) {
    return rows(state.members.filter((m) => m.user_id === p[0]).map((m) => ({ org_id: m.org_id, name: 'Org', role: 'member' })));
  }
  if (s.startsWith('SELECT org_id FROM org_rule_status WHERE fleet_id = $1')) {
    return rows(state.status.filter((x) => x.fleet_id === p[0]).slice(-1).map((x) => ({ org_id: x.org_id })));
  }
  if (s.startsWith('SELECT rules, on_ids FROM org_rule_status WHERE org_id = $1 AND fleet_id = $2')) {
    return rows(state.status.filter((x) => x.org_id === p[0] && x.fleet_id === p[1]).map((x) => ({ rules: x.rules, on_ids: x.on ?? null })));
  }
  if (s.includes('FROM org_department_members m JOIN department_rules r')) {
    return rows((state.dept[`${p[0]}:${p[1]}`] ?? []).map((r) => ({ ...r, actor_exists: state.users.includes(r.changed_by as string) })));
  }
  if (s.startsWith('SELECT o.baseline_gen::text AS gen')) {
    const o = state.orgs[p[0]];
    return rows(o ? [{ gen: String(o.gen), excluded: o.excluded.includes(p[1]) }] : []);
  }
  if (s.includes('FROM org_rules r LEFT JOIN users u')) {
    return rows((state.orgs[p[0]]?.rules ?? []).map((r) => ({ ...r, actor_exists: state.users.includes(r.changed_by as string) })));
  }
  if (s.includes('FROM org_rules r WHERE r.org_id = $1')) return rows(state.orgs[p[0]]?.rules ?? []);
  if (s.startsWith('SELECT fleet_id FROM org_fleet_exclusions WHERE org_id = $1 AND fleet_id = ANY')) {
    return rows((state.orgs[p[0]]?.excluded ?? []).filter((f) => (params[1] as string[]).includes(f)).map((fleet_id) => ({ fleet_id })));
  }
  if (s.startsWith("SELECT nextval('org_baseline_gen')")) return rows([{ gen: String(++state.seq) }]);
  if (s.startsWith("UPDATE organizations SET baseline_gen = nextval('org_baseline_gen')")) {
    if (state.orgs[p[0]]) state.orgs[p[0]].gen = ++state.seq;
    return rows([]);
  }
  if (s.startsWith('SELECT t."table", t.plain, t.sealed')) {
    const t = state.tokens[`${p[0]}:${p[1]}`];
    return rows(t ? [{ table: 'users', plain: t, sealed: null }] : []);
  }
  // An upsert; its gen guard is SQL, tested against Postgres.
  if (s.startsWith('INSERT INTO org_rule_status')) {
    const [org_id, fleet_id, gen, status, error, rulesJson, onJson] = params as [string, string, number, string, string | null, string, string | null];
    const at = state.status.findIndex((x) => x.org_id === org_id && x.fleet_id === fleet_id);
    const row = { org_id, fleet_id, gen, status, error, rules: JSON.parse(rulesJson), on: onJson === null ? null : JSON.parse(onJson) };
    if (at < 0) state.status.push(row);
    else state.status[at] = row;
    return rows([]);
  }
  if (s.startsWith('DELETE FROM org_rule_status')) {
    state.status = state.status.filter((x) => !(x.org_id === p[0] && x.fleet_id === p[1]));
    return rows([]);
  }
  if (s.startsWith('INSERT INTO control_actions')) {
    state.controlActions.push({ fleet_id: p[0], action: p[1], rule_id: p[3] ?? null, user_id: p[4] });
    return rows([]);
  }
  if (s.startsWith('DELETE FROM control_actions')) return rows([]);
  if (s.startsWith('SELECT fleet_id FROM users WHERE id = $1 AND fleet_id IS NOT NULL')) {
    return rows(Object.entries(state.holders).filter(([, hs]) => hs.some((h) => h.userId === p[0])).map(([f]) => ({ fleet_id: f })));
  }
  throw new Error(`fake db: unrouted statement: ${s.slice(0, 120)}`);
}

const sync = await import('@/lib/org-baseline-sync');
type SyncState = import('@/lib/org-baseline-sync').SyncState;

type Reply = { status: number; body: unknown };
let replies: Reply[];
const engineReply = async (..._args: unknown[]) => {
  void _args;
  const r = replies.shift() ?? { status: 200, body: { success: true, rules: [], on: [] } };
  return new Response(JSON.stringify(r.body), { status: r.status });
};
const fetchMock = vi.fn(engineReply);
const sent = () => fetchMock.mock.calls.map(([, init]) => {
  const i = init as RequestInit;
  return { headers: i.headers as Record<string, string>, body: JSON.parse(String(i.body)) };
});
/** The engine's 200 for whatever was sent: each rule added, as rule id `r-<orgRuleId>`. */
const okFor = (ids: string[], version = 1): Reply => ({ status: 200, body: { success: true, rules: ids.map((id) => ({ orgRuleId: id, ruleType: 'x', ruleId: `r-${id}`, version })), on: ids } });
const BOTH = ['or-model_allowlist', 'or-loop_breaker'];

beforeEach(() => {
  sync._resetHealMemo();
  process.env.WR_ORG_BASELINE = 'on';
  process.env.WR_DASHBOARD_SERVICE_SECRET = 'test-secret-placeholder';
  state = {
    holders: {
      'fleet-m': [{ userId: 'u-member', provisioned: true, since: 0 }],
      'fleet-o': [{ userId: 'u-outsider', provisioned: true, since: 0 }],
      'sandbox-m': [{ userId: 'u-member', provisioned: false, since: 1 }],
    },
    members: [{ user_id: 'u-member', org_id: 'org-a' }, { user_id: 'u-admin', org_id: 'org-a' }, { user_id: 'u-other', org_id: 'org-b' }],
    orgs: {
      'org-a': { gen: 7, excluded: [], rules: [rule('model_allowlist'), rule('loop_breaker', { changed_by: 'u-admin2', changed_at: '2026-11-01T00:00:00Z' })] },
      'org-b': { gen: 3, excluded: [], rules: [rule('block_streak', { id: 'or-b', changed_by: 'u-other' })] },
    },
    dept: {},
    users: ['u-member', 'u-admin', 'u-other', 'u-outsider'],
    tokens: { 'u-member:fleet-m': 'wr_member_token_placeholder', 'u-outsider:fleet-o': 'wr_outsider_token_placeholder', 'u-other:fleet-m': 'wr_other_token_placeholder' },
    status: [],
    controlActions: [],
    statements: [],
    seq: 100,
  };
  query.mockReset().mockImplementation(fake);
  replies = [];
  fetchMock.mockReset().mockImplementation(engineReply);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.WR_ORG_BASELINE;
});

describe('planSync', () => {
  const r = (id: string, over: Record<string, unknown> = {}) => ({
    id, ruleType: 'spend_cap' as const, params: {}, mode: 'watch' as const, response: null, alsoNotify: false, version: 1,
    changedBy: 'u-admin', changedAt: '2026-12-01T00:00:00.000Z', actorExists: true, ...over,
  });
  const st = (over: Partial<SyncState> = {}): SyncState => ({
    fleetId: 'fleet-m', owner: 'u-member', ownerOrg: 'org-a', orgId: 'org-a', gen: 7, excluded: false,
    rules: [r('or-1')], deptRules: [], ownerToken: 'wr_member_token_placeholder', prevRules: [], prevOn: null, ...over,
  });

  it('covered: the owner is active in the sync’s org, the fleet isn’t Sandbox and isn’t left out; otherwise the empty list', () => {
    expect(sync.planSync(st())).toMatchObject({ covered: true, rules: [{ id: 'or-1' }], gen: 7, orgId: 'org-a' });
    // The rules go out without the actor flag.
    expect(sync.planSync(st()).rules[0]).not.toHaveProperty('actorExists');
    for (const over of [{ excluded: true }, { ownerOrg: 'org-b' }, { ownerOrg: null }, { owner: null, ownerOrg: null }, { fleetId: 'sandbox-m' }, { orgId: null }]) {
      expect(sync.planSync(st(over))).toMatchObject({ covered: false, rules: [] });
    }
  });

  it('who is named: whoever made a membership change; else the newest saver whose account exists; else the owner; self-heal the owner', () => {
    const rules = [r('or-1', { changedBy: 'u-old', changedAt: '2026-11-01T00:00:00.000Z' }), r('or-2', { changedBy: 'u-gone', actorExists: false })];
    expect(sync.planSync(st({ rules })).actor).toBe('u-old');
    expect(sync.planSync(st({ rules: [r('or-1', { actorExists: false })] })).actor).toBe('u-member');
    expect(sync.planSync(st({ rules: [r('or-1', { changedBy: null })] })).actor).toBe('u-member');
    expect(sync.planSync(st(), { by: 'u-remover' }).actor).toBe('u-remover');
    expect(sync.planSync(st(), { selfHeal: true, by: 'u-remover' }).actor).toBe('u-member');
    // A removed member's fleet: still the org's last saver.
    expect(sync.planSync(st({ ownerOrg: null })).actor).toBe('u-admin');
  });

  it('a fleet nobody holds: the token and account the caller had; a held fleet always the owner’s token', () => {
    const nobody = st({ owner: null, ownerOrg: null, ownerToken: null });
    expect(sync.planSync(nobody, { token: 'wr_old_token_placeholder', actor: 'u-member' })).toMatchObject({ token: 'wr_old_token_placeholder', actor: 'u-member', owner: null });
    expect(sync.planSync(nobody)).toMatchObject({ token: null, actor: null });
    expect(sync.planSync(st(), { token: 'wr_old_token_placeholder', actor: 'u-x' })).toMatchObject({ token: 'wr_member_token_placeholder', actor: 'u-admin' });
  });
});

describe('outcomeOf', () => {
  const sentRules = [{ id: 'or-1', ruleType: 'spend_cap', version: 2 }, { id: 'or-2', ruleType: 'keyword', version: 1 }] as never;

  it('200: applied when the engine confirmed every rule sent, partial (in its words) when not', () => {
    expect(sync.outcomeOf(200, { rules: [{ orgRuleId: 'or-1', ruleId: 'r1', version: 3 }, { orgRuleId: 'or-2', ruleId: 'r2' }], on: ['or-1', 'or-2'] }, sentRules)).toEqual({
      outcome: 'applied', error: null, on: ['or-1', 'or-2'],
      rules: [{ orgRuleId: 'or-1', ruleType: 'spend_cap', version: 2, ruleId: 'r1', engineVersion: 3 }, { orgRuleId: 'or-2', ruleType: 'keyword', version: 1, ruleId: 'r2' }],
    });
    const full = sync.outcomeOf(200, { rules: [{ orgRuleId: 'or-1', ruleId: 'r1' }, { orgRuleId: 'or-2', error: 'x'.repeat(400) }], on: ['or-1'] }, sentRules);
    expect(full).toMatchObject({ outcome: 'partial', error: 'x'.repeat(300) });
    // A rule the reply doesn't name wasn't confirmed.
    expect(sync.outcomeOf(200, { rules: [], on: [] }, sentRules)).toMatchObject({ outcome: 'partial', error: 'WhiteRoom didn’t confirm this rule. Retry.' });
    expect(sync.outcomeOf(200, { on: [] }, [])).toEqual({ outcome: 'applied', error: null, rules: [], on: [] });
  });

  it('409 stale is superseded, not failed; any other refusal fails every rule sent, with what to do', () => {
    expect(sync.outcomeOf(409, { reason: 'stale' }, sentRules)).toEqual({ outcome: 'stale' });
    for (const [status, body, words] of [
      [503, { reason: 'not_stored' }, 'WhiteRoom was busy. Retry in a minute.'],
      [401, { error: 'Invalid token' }, sync.OWNER_MUST_OPEN],
      [403, { error: 'forbidden' }, 'Couldn’t add. Retry in a minute.'],
      [409, { reason: 'other' }, 'Couldn’t add. Retry in a minute.'],
      [404, { error: 'not found' }, 'This fleet no longer exists.'],
      [400, { error: 'Approved models: add at least one.' }, 'Approved models: add at least one.'],
      [400, {}, 'Couldn’t add. Retry in a minute.'],
    ] as const) {
      expect(sync.outcomeOf(status, body, sentRules)).toEqual({
        outcome: 'failed', error: words, on: null,
        rules: [{ orgRuleId: 'or-1', ruleType: 'spend_cap', version: 2 }, { orgRuleId: 'or-2', ruleType: 'keyword', version: 1 }],
      });
    }
  });
});

describe('changedRules', () => {
  const r = (orgRuleId: string, ruleId?: string, more: Record<string, unknown> = {}) => ({ orgRuleId, ruleType: 'spend_cap', version: 1, ...(ruleId && { ruleId }), ...more });

  it('a rule the engine now holds at another rule id or version than last recorded; every confirmed rule when nothing was', () => {
    expect(sync.changedRules([], [r('a', 'r1'), r('b'), r('c', 'r3', { error: 'full' })])).toEqual([r('a', 'r1')]);
    expect(sync.changedRules([r('a', 'r1', { engineVersion: 1 })], [r('a', 'r1', { engineVersion: 1 })])).toEqual([]);
    expect(sync.changedRules([r('a', 'r1', { engineVersion: 1 })], [r('a', 'r1', { engineVersion: 2 })])).toHaveLength(1);
    expect(sync.changedRules([r('a', 'r1')], [r('a', 'r2')])).toHaveLength(1);
    // No engine version: the org rule's version decides.
    expect(sync.changedRules([r('a', 'r1')], [r('a', 'r1')])).toEqual([]);
    expect(sync.changedRules([r('a', 'r1')], [r('a', 'r1', { version: 2 })])).toHaveLength(1);
    // A rule recorded without a fleet rule id counts as new.
    expect(sync.changedRules([r('a', undefined, { error: 'x' })], [r('a', 'r1')])).toHaveLength(1);
  });
});

describe('syncOrgFleet: what is sent', () => {
  it('a covered fleet gets the full list, with the owner’s token, the secret, the admin who last saved, and x-wr-org-sync = the fleet id', async () => {
    replies = [okFor(['or-model_allowlist', 'or-loop_breaker'])];
    const r = await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(r).toMatchObject({ outcome: 'applied', orgId: 'org-a' });
    const [call] = sent();
    expect(call.headers).toMatchObject({
      Authorization: 'Bearer wr_member_token_placeholder',
      'x-wr-dashboard-secret': 'test-secret-placeholder',
      'x-wr-dashboard-user': 'u-admin',
      'x-wr-org-sync': 'fleet-m',
    });
    expect(call.body).toEqual({
      action: 'org_rules_sync', fleet_id: 'fleet-m', gen: 7,
      rules: [
        { org_rule_id: 'or-model_allowlist', rule_type: 'model_allowlist', params: { allowedModels: ['model-a'] }, mode: 'watch', also_notify: false },
        { org_rule_id: 'or-loop_breaker', rule_type: 'loop_breaker', params: { threshold: 5, scope: 'run' }, mode: 'watch', also_notify: false },
      ],
    });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/white-room$/);
  });

  it('reads in one REPEATABLE READ transaction and sends only after it commits', async () => {
    await sync.syncOrgFleet('org-a', 'fleet-m');
    const begin = state.statements.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const commit = state.statements.indexOf('COMMIT');
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(commit).toBeGreaterThan(begin);
    // Every read of the sync's inputs is inside it.
    for (const read of ['SELECT o.baseline_gen', 'FROM org_rules r LEFT JOIN users u', 'SELECT t."table"']) {
      const at = state.statements.findIndex((s) => s.includes(read));
      expect(at).toBeGreaterThan(begin);
      expect(at).toBeLessThan(commit);
    }
  });

  it('the admin who last saved is gone: the fleet’s owner is named (accounts read with the rules)', async () => {
    state.users = state.users.filter((u) => u !== 'u-admin');
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(sent()[0].headers['x-wr-dashboard-user']).toBe('u-member');
  });

  it('an excluded fleet gets the empty list (exclusion read with the gen)', async () => {
    state.orgs['org-a'].excluded = ['fleet-m'];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(sent()[0].body).toMatchObject({ gen: 7, rules: [] });
  });

  it('a removed member’s fleet gets the empty list, under the org it left', async () => {
    state.members = state.members.filter((m) => m.user_id !== 'u-member');
    const r = await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(r).toMatchObject({ orgId: 'org-a' });
    expect(sent()[0].body).toMatchObject({ fleet_id: 'fleet-m', gen: 7, rules: [] });
    // Still the org's last saving admin: the fleet's history says the org took them off.
    expect(sent()[0].headers['x-wr-dashboard-user']).toBe('u-admin');
    // Off, so the org keeps no line for an ex-member's fleet (nothing for its admins to retry).
    expect(state.status).toEqual([]);
  });

  it('a removed member’s fleet whose removal failed keeps a failed line (the owner’s visit clears it)', async () => {
    state.members = state.members.filter((m) => m.user_id !== 'u-member');
    replies = [{ status: 503, body: {} }];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(state.status).toMatchObject([{ org_id: 'org-a', fleet_id: 'fleet-m', status: 'failed' }]);
  });

  it('a fleet whose owner is in another org is synced for that org, never emptied by the old one', async () => {
    state.holders['fleet-m'] = [{ userId: 'u-other', provisioned: true, since: 0 }];
    state.status.push({ org_id: 'org-a', fleet_id: 'fleet-m', gen: 7, status: 'failed', error: 'x', rules: [] });
    const r = await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(r).toMatchObject({ orgId: 'org-b' });
    expect(sent()[0].body).toMatchObject({ gen: 3, rules: [{ org_rule_id: 'or-b' }] });
    // org-a's old line for it goes; org-b's is written.
    expect(state.status.map((x) => x.org_id)).toEqual(['org-b']);
  });

  it('Sandbox fleets are never synced', async () => {
    expect(await sync.syncOrgFleet('org-a', 'sandbox-m')).toMatchObject({ outcome: 'skipped' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('flag off: nothing is read, sent or recorded', async () => {
    delete process.env.WR_ORG_BASELINE;
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'skipped' });
    await sync.afterMembershipChange('org-a', 'u-member', 'u-member');
    await sync.afterFleetLinked('fleet-m');
    await sync.afterFleetReleased('fleet-m', { userId: 'u-member', orgId: 'org-a', token: 't' });
    expect(await sync.healOrgFleet('u-member', 'fleet-m', [])).toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('syncOrgFleet: what is recorded', () => {
  it('200: applied, each rule with its engine rule id; the fleet’s history names the admin', async () => {
    replies = [okFor(['or-model_allowlist', 'or-loop_breaker'])];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(state.status).toEqual([{
      org_id: 'org-a', fleet_id: 'fleet-m', gen: 7, status: 'applied', error: null, on: ['or-model_allowlist', 'or-loop_breaker'],
      rules: [
        { orgRuleId: 'or-model_allowlist', ruleType: 'model_allowlist', version: 1, ruleId: 'r-or-model_allowlist', engineVersion: 1 },
        { orgRuleId: 'or-loop_breaker', ruleType: 'loop_breaker', version: 1, ruleId: 'r-or-loop_breaker', engineVersion: 1 },
      ],
    }]);
    expect(state.controlActions).toEqual([
      { fleet_id: 'fleet-m', action: 'org_rules_sync', rule_id: 'r-or-model_allowlist', user_id: 'u-admin' },
      { fleet_id: 'fleet-m', action: 'org_rules_sync', rule_id: 'r-or-loop_breaker', user_id: 'u-admin' },
    ]);
  });

  it('the history gets a row only for a rule the sync changed, not on every sync', async () => {
    replies = [okFor(BOTH), okFor(BOTH)];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    const again = await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(again.changed).toBe(false);
    expect(state.controlActions).toHaveLength(2);
    // The engine changed one rule (its version moved): one row, for that rule.
    replies = [{ status: 200, body: { success: true, on: BOTH, rules: [
      { orgRuleId: 'or-model_allowlist', ruleId: 'r-or-model_allowlist', version: 2 },
      { orgRuleId: 'or-loop_breaker', ruleId: 'r-or-loop_breaker', version: 1 },
    ] } }];
    expect((await sync.syncOrgFleet('org-a', 'fleet-m')).changed).toBe(true);
    expect(state.controlActions.slice(2).map((a) => a.rule_id)).toEqual(['r-or-model_allowlist']);
  });

  it('a removal names each rule taken off, plus one row with no rule, only when rules were on the fleet', async () => {
    replies = [okFor(BOTH)];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    state.orgs['org-a'].excluded = ['fleet-m'];
    expect((await sync.syncOrgFleet('org-a', 'fleet-m')).changed).toBe(true);
    expect(state.controlActions.slice(2).map((a) => a.rule_id)).toEqual(['r-or-model_allowlist', 'r-or-loop_breaker', null]);
    expect(state.controlActions.at(-1)).toEqual({ fleet_id: 'fleet-m', action: 'org_rules_sync', rule_id: null, user_id: 'u-admin' });
    expect((await sync.syncOrgFleet('org-a', 'fleet-m')).changed).toBe(false);
    expect(state.controlActions).toHaveLength(5);
  });

  it('a save that takes one rule off and keeps another names the one taken off (B-P4 review: Undo never copies it)', async () => {
    replies = [okFor(BOTH), okFor(['or-loop_breaker'])];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    state.orgs['org-a'].rules = state.orgs['org-a'].rules.filter((r) => r.rule_type !== 'model_allowlist');
    expect((await sync.syncOrgFleet('org-a', 'fleet-m')).changed).toBe(true);
    expect(state.controlActions.slice(2).map((a) => a.rule_id)).toEqual(['r-or-model_allowlist', null]);
  });

  it('whoBodies and removedRules', () => {
    const r = (orgRuleId: string, ruleId?: string, error?: string) => ({ orgRuleId, ruleType: 'spend_cap', version: 1, ...(ruleId && { ruleId }), ...(error && { error }) });
    expect(sync.removedRules([r('a', 'r1'), r('b', 'r2'), r('c', undefined, 'full')], [r('b', 'r2')], ['b'])).toEqual([r('a', 'r1')]);
    expect(sync.whoBodies([r('b', 'r2')], [], false)).toEqual(['{"rule_id":"r2"}']);
    expect(sync.whoBodies([r('b', 'r2')], [r('a', 'r1')], false)).toEqual(['{"rule_id":"r2"}', '{"rule_id":"r1"}', '{}']);
    expect(sync.whoBodies([], [], true)).toEqual(['{}']);
    expect(sync.whoBodies([], [], false)).toEqual([]);
  });

  it('200 with a per-rule refusal: partial, in the engine’s words', async () => {
    replies = [{ status: 200, body: { success: true, gen: 7, on: ['or-model_allowlist'], rules: [
      { orgRuleId: 'or-model_allowlist', ruleType: 'model_allowlist', ruleId: 'r1' },
      { orgRuleId: 'or-loop_breaker', ruleType: 'loop_breaker', error: 'You can have up to 50 rules for all agents.' },
    ] } }];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'partial', error: 'You can have up to 50 rules for all agents.' });
    expect(state.status[0]).toMatchObject({ status: 'partial', error: 'You can have up to 50 rules for all agents.' });
    expect((state.status[0].rules as Array<{ error?: string }>)[1].error).toBe('You can have up to 50 rules for all agents.');
  });

  it('409 stale (a higher gen from another org): a new number for this org, once, then sent again', async () => {
    replies = [{ status: 409, body: { reason: 'stale', gen: 500 } }, okFor(BOTH)];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'applied' });
    expect(sent().map((c) => c.body.gen)).toEqual([7, 101]);
    expect(state.status[0]).toMatchObject({ gen: 101, status: 'applied' });
  });

  it('still stale after that: recorded as failed, not retried again', async () => {
    replies = [{ status: 409, body: { reason: 'stale' } }, { status: 409, body: { reason: 'stale' } }];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(state.status[0]).toMatchObject({ gen: 101, status: 'failed' });
  });

  it('a refusal: failed, with what to do (outcomeOf), recorded, and nothing in the history', async () => {
    replies = [{ status: 503, body: { reason: 'not_stored' } }];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed', error: 'WhiteRoom was busy. Retry in a minute.' });
    expect(state.status[0]).toMatchObject({ status: 'failed', error: 'WhiteRoom was busy. Retry in a minute.', gen: 7 });
    expect(state.controlActions).toEqual([]);
  });

  it('no stored token: failed with the owner’s step, and nothing sent', async () => {
    delete state.tokens['u-member:fleet-m'];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed', error: sync.OWNER_MUST_OPEN });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.status[0]).toMatchObject({ status: 'failed', error: sync.OWNER_MUST_OPEN });
  });

  it('the engine unreachable: failed, never thrown', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'));
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed', error: 'Couldn’t reach WhiteRoom. Retry in a minute.' });
  });

  it('a read that fails: a pending fleet shows as failed (with Retry), not waiting forever', async () => {
    state.status.push({ org_id: 'org-a', fleet_id: 'fleet-m', gen: 9, status: 'pending', error: null, rules: [] });
    state.failReads = true;
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed' });
    expect(state.status[0]).toMatchObject({ status: 'failed' });
    expect(state.status[0].error).toBeTruthy();
  });

  it('the database down: failed, never thrown', async () => {
    state.failAll = true;
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed' });
  });
});

describe('fan-out and hooks', () => {
  it('syncs at most 10 fleets at once', async () => {
    const ids = Array.from({ length: 23 }, (_, i) => `fleet-${i}`);
    for (const id of ids) { state.holders[id] = [{ userId: 'u-member', provisioned: false, since: 1 }]; state.tokens[`u-member:${id}`] = 'wr_member_token_placeholder'; }
    let inFlight = 0;
    let most = 0;
    fetchMock.mockImplementation(async () => {
      inFlight++; most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(JSON.stringify(okFor(['or-model_allowlist', 'or-loop_breaker']).body), { status: 200 });
    });
    await sync.syncOrgFleets('org-a', ids);
    expect(fetchMock).toHaveBeenCalledTimes(23);
    expect(state.status.filter((x) => x.status === 'applied')).toHaveLength(23);
    expect(most).toBe(10);
    // Each fleet gets the fan-out's own short timeout.
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  it('past the deadline no batch starts: those fleets are left as they are (pending)', async () => {
    const ids = Array.from({ length: 15 }, (_, i) => `fleet-d${i}`);
    for (const id of ids) { state.holders[id] = [{ userId: 'u-member', provisioned: false, since: 1 }]; state.tokens[`u-member:${id}`] = 'wr_member_token_placeholder'; }
    await sync.syncOrgFleets('org-a', ids, { deadline: Date.now() - 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('a member leaving: their owned fleets are emptied (not Sandbox, not fleets someone else owns)', async () => {
    state.holders['fleet-o'].push({ userId: 'u-member', provisioned: false, since: 5 });
    state.members = state.members.filter((m) => m.user_id !== 'u-member');
    await sync.afterMembershipChange('org-a', 'u-member', 'u-member');
    expect(sent().map((c) => [c.body.fleet_id, c.body.rules.length])).toEqual([['fleet-m', 0]]);
  });

  it('a member removed by an admin: the fleet’s history names that admin, not whoever last saved', async () => {
    state.members = state.members.filter((m) => m.user_id !== 'u-member');
    await sync.afterMembershipChange('org-a', 'u-member', 'u-remover');
    expect(sent()[0].headers['x-wr-dashboard-user']).toBe('u-remover');
  });

  it('a failed sync keeps what the fleet last confirmed, so only the really missing rule shows', async () => {
    const held = [{ orgRuleId: 'or-model_allowlist', ruleType: 'model_allowlist', version: 1, ruleId: 'r1', engineVersion: 1 }];
    state.status.push({ org_id: 'org-a', fleet_id: 'fleet-m', gen: 6, status: 'applied', error: null, rules: held });
    replies = [{ status: 401, body: { error: 'Invalid token' } }];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(state.status[0]).toMatchObject({ status: 'failed', gen: 7, rules: held });
  });

  it('hooks never throw into the action they follow', async () => {
    state.failAll = true;
    await expect(sync.afterMembershipChange('org-a', 'u-member', 'u-member')).resolves.toBeUndefined();
    await expect(sync.afterFleetLinked('fleet-m')).resolves.toBeUndefined();
    await expect(sync.afterFleetReleased('fleet-m', { userId: 'u-member', orgId: 'org-a', token: 't' })).resolves.toBeUndefined();
  });

  it('a fleet linked by a member: a new gen first, then the rules', async () => {
    await sync.afterFleetLinked('fleet-m');
    expect(state.orgs['org-a'].gen).toBe(101);
    expect(sent()[0].body).toMatchObject({ gen: 101, rules: [{}, {}] });
  });

  it('a fleet let go that nobody holds: emptied with the token read before the change, naming who let it go', async () => {
    state.holders['fleet-m'] = [];
    await sync.afterFleetReleased('fleet-m', { userId: 'u-member', orgId: 'org-a', token: 'wr_old_token_placeholder' });
    const [call] = sent();
    expect(call.headers).toMatchObject({ Authorization: 'Bearer wr_old_token_placeholder', 'x-wr-dashboard-user': 'u-member', 'x-wr-org-sync': 'fleet-m' });
    expect(call.body).toMatchObject({ gen: 101, rules: [] });
  });

  it('a fleet let go to a holder in another org: that org’s rules, under a new number, with the new owner’s token', async () => {
    state.holders['fleet-m'] = [{ userId: 'u-other', provisioned: false, since: 3 }];
    await sync.afterFleetReleased('fleet-m', { userId: 'u-member', orgId: 'org-a', token: 'wr_old_token_placeholder' });
    const [call] = sent();
    expect(call.headers.Authorization).toBe('Bearer wr_other_token_placeholder');
    expect(call.body).toMatchObject({ gen: 101, rules: [{ org_rule_id: 'or-b' }] });
  });
});

describe('self-heal', () => {
  const engineHas = (over: Record<string, unknown> = {}) => [
    { orgRuleId: 'or-model_allowlist', mode: 'watch', alsoNotify: false, params: { allowedModels: ['model-a'] }, ...over },
    // The engine adds params of its own (ignoreTools): not a difference.
    { orgRuleId: 'or-loop_breaker', mode: 'watch', params: { threshold: 5, scope: 'run', ignoreTools: [] } },
  ];

  it('the same content: no sync', async () => {
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a Sandbox fleet: never synced, whatever the engine holds', async () => {
    expect(await sync.healOrgFleet('u-member', 'sandbox-m', engineHas({ mode: 'enforce' }))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a mode', { mode: 'enforce' }],
    ['params', { params: { allowedModels: ['model-b'] } }],
    ['also alert', { alsoNotify: true }],
  ])('a different %s: synced with the owner named', async (_what, over) => {
    replies = [okFor(['or-model_allowlist', 'or-loop_breaker'])];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas(over))).toBe(true);
    expect(sent()[0].headers['x-wr-dashboard-user']).toBe('u-member');
  });

  it('a rule missing: synced', async () => {
    replies = [okFor(BOTH)];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas().slice(0, 1))).toBe(true);
  });

  it('no longer in an org but still carrying org rules: emptied, under the org last synced, and its line goes', async () => {
    state.members = state.members.filter((m) => m.user_id !== 'u-member');
    state.status.push({ org_id: 'org-a', fleet_id: 'fleet-m', gen: 7, status: 'failed', error: 'x', rules: [{ orgRuleId: 'or-model_allowlist', ruleType: 'model_allowlist', version: 1, ruleId: 'r1' }] });
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas())).toBe(true);
    expect(sent()[0].body).toMatchObject({ gen: 7, rules: [] });
    expect(state.status).toEqual([]);
  });

  it('a sync that changed nothing on the fleet: no reload', async () => {
    state.status.push({ org_id: 'org-a', fleet_id: 'fleet-m', gen: 7, status: 'applied', error: null, rules: [
      { orgRuleId: 'or-model_allowlist', ruleType: 'model_allowlist', version: 1, ruleId: 'r-or-model_allowlist', engineVersion: 1 },
      { orgRuleId: 'or-loop_breaker', ruleType: 'loop_breaker', version: 1, ruleId: 'r-or-loop_breaker', engineVersion: 1 },
    ] });
    replies = [okFor(BOTH)];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas({ mode: 'enforce' }))).toBe(false);
  });

  it('keywords the engine holds the same (case, spacing) aren’t a difference: no endless syncs', async () => {
    state.orgs['org-a'].rules = [rule('keyword', { params: { keywords: ['Claim  Number', 'ssn'], where: 'incoming', wholeWord: true } })];
    const engine = [{ orgRuleId: 'or-keyword', mode: 'watch', params: { keywords: ['ssn', 'claim number'], where: 'incoming', wholeWord: true } }];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engine)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const other = [{ ...engine[0], params: { ...engine[0].params, keywords: ['ssn'] } }];
    replies = [okFor(['or-keyword'])];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', other)).toBe(true);
  });

  it('a response the org didn’t set: the engine’s default matches, Pause or Stop left behind doesn’t', async () => {
    const want = (ruleType: string) => [{ id: 'or-x', ruleType, params: { threshold: 3 }, mode: 'watch', response: null, alsoNotify: false, version: 1 }] as never;
    const eng = (response: string) => [{ orgRuleId: 'or-x', mode: 'watch', response, params: { threshold: 3 } }] as never;
    expect(sync.engineMatches(eng('block'), want('loop_breaker'))).toBe(true);
    expect(sync.engineMatches(eng('pause'), want('loop_breaker'))).toBe(false);
    expect(sync.engineMatches(eng('pause'), want('block_streak'))).toBe(true);
    expect(sync.engineMatches(eng('notify'), want('block_streak'))).toBe(true);
    expect(sync.engineMatches(eng('stop'), want('block_streak'))).toBe(false);
  });

  it('no params and empty params are the same: no endless syncs', async () => {
    const wanted = [{ id: 'or-x', ruleType: 'block_streak', params: {}, mode: 'watch', response: null, alsoNotify: false, version: 1 }];
    expect(sync.engineMatches([{ orgRuleId: 'or-x', mode: 'watch' }] as never, wanted as never)).toBe(true);
    expect(sync.engineMatches([{ orgRuleId: 'or-x', mode: 'watch', params: {} }] as never, wanted as never)).toBe(true);
    expect(sync.engineMatches([{ orgRuleId: 'or-x', mode: 'watch', params: { threshold: 3 } }] as never, [{ ...wanted[0], params: { threshold: 4 } }] as never)).toBe(false);
  });

  it('in no org and no org rules: nothing read beyond the membership', async () => {
    state.members = [];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', [])).toBe(false);
    expect(state.statements).toHaveLength(1);
  });

  it('a mismatch the engine keeps (a refused rule): synced once, not again on the next open', async () => {
    replies = [okFor(BOTH)];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas().slice(0, 1))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas().slice(0, 1))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A different mismatch is tried at once.
    replies = [okFor(BOTH)];
    await sync.healOrgFleet('u-member', 'fleet-m', engineHas({ mode: 'enforce' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('excluded and carrying org rules: emptied', async () => {
    state.orgs['org-a'].excluded = ['fleet-m'];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', engineHas())).toBe(true);
    expect(sent()[0].body.rules).toEqual([]);
  });
});

describe('departments and `on` (department managers MVP §5.3, §5.5)', () => {
  const claimsCap = rule('spend_cap', { id: 'dr-cap', params: { dailyCap: 5, scope: 'day', unit: 'dollars' }, changed_by: 'u-manager', changed_at: '2026-12-02T00:00:00Z' });
  const ALL = [...BOTH, 'dr-cap'];
  beforeEach(() => {
    delete process.env.WR_ORG_DEPARTMENTS;
    state.dept['org-a:u-member'] = [claimsCap];
  });

  it('planSync: the org’s rules, then the department’s; none when not covered', () => {
    const r = (id: string, mode = 'watch') => ({ id, ruleType: 'spend_cap' as const, params: {}, mode: mode as 'watch', response: null, alsoNotify: false, version: 1, changedBy: 'u-admin', changedAt: '2026-12-01T00:00:00.000Z', actorExists: true });
    const s: SyncState = { fleetId: 'fleet-m', owner: 'u-member', ownerOrg: 'org-a', orgId: 'org-a', gen: 7, excluded: false, rules: [r('or-1')], deptRules: [r('dr-1'), r('dr-off', 'off')], ownerToken: 't', prevRules: [], prevOn: null };
    expect(sync.planSync(s).rules.map((x) => x.id)).toEqual(['or-1', 'dr-1']);
    expect(sync.planSync({ ...s, excluded: true }).rules).toEqual([]);
  });

  it('flag off: a sync, a Retry and a self-heal each keep the department’s rules on the fleet', async () => {
    replies = [okFor(ALL), okFor(ALL)];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    await sync.syncOrgFleet('org-a', 'fleet-m', { by: 'u-admin' });
    expect(sent().map((c) => c.body.rules.map((x: { org_rule_id: string }) => x.org_rule_id))).toEqual([ALL, ALL]);
    // The department's rule is read in the same snapshot as the org's.
    const begin = state.statements.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const read = state.statements.findIndex((x) => x.includes('FROM org_department_members m JOIN department_rules r'));
    expect(read).toBeGreaterThan(begin);
    expect(read).toBeLessThan(state.statements.indexOf('COMMIT'));
    expect(state.status[0]).toMatchObject({ status: 'applied', on: ALL });
    // Self-heal: the engine holding org and department rules matches; one without the department's is put right.
    const has = [
      { orgRuleId: 'or-model_allowlist', mode: 'watch', params: { allowedModels: ['model-a'] } },
      { orgRuleId: 'or-loop_breaker', mode: 'watch', params: { threshold: 5, scope: 'run' } },
      { orgRuleId: 'dr-cap', mode: 'watch', params: { dailyCap: 5, scope: 'day', unit: 'dollars' } },
    ];
    expect(await sync.healOrgFleet('u-member', 'fleet-m', has)).toBe(false);
    replies = [okFor(ALL)];
    await sync.healOrgFleet('u-member', 'fleet-m', has.slice(0, 2));
    expect(sent().at(-1)!.body.rules.map((x: { org_rule_id: string }) => x.org_rule_id)).toEqual(ALL);
  });

  it('a 200 without `on` confirms nothing: failed, the last confirmed state kept, nothing in the history', async () => {
    expect(sync.outcomeOf(200, { rules: [] }, [])).toEqual({ outcome: 'failed', error: 'WhiteRoom didn’t confirm this rule. Retry.', rules: [], on: null });
    replies = [okFor(ALL)];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    const held = state.status[0].rules;
    replies = [{ status: 200, body: { success: true, rules: (okFor(ALL).body as { rules: unknown[] }).rules } }];
    expect(await sync.syncOrgFleet('org-a', 'fleet-m')).toMatchObject({ outcome: 'failed', changed: false });
    expect(state.status[0]).toMatchObject({ status: 'failed', rules: held, on: ALL });
    expect(state.controlActions).toHaveLength(3);
  });

  it('`on` still holding a rule that should be gone: partial, recorded with it, never counted removed', async () => {
    expect(sync.outcomeOf(200, { rules: [], on: ['still_installed_rule'] }, [])).toEqual({
      outcome: 'partial', error: 'A rule that should be gone is still on this fleet. Retry.', rules: [], on: ['still_installed_rule'],
    });
    replies = [okFor(ALL)];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    state.orgs['org-a'].excluded = ['fleet-m'];
    replies = [{ status: 200, body: { success: true, rules: [], on: ['dr-cap'] } }];
    await sync.syncOrgFleet('org-a', 'fleet-m');
    expect(state.status[0]).toMatchObject({ status: 'partial', on: ['dr-cap'] });
    // The two that came off are named (and the row with no rule); the one still on isn't.
    expect(state.controlActions.slice(3).map((a) => a.rule_id)).toEqual(['r-or-model_allowlist', 'r-or-loop_breaker', null]);
  });

  it('a 503 not_stored keeps the engine’s `on`', async () => {
    expect(sync.outcomeOf(503, { reason: 'not_stored', on: ['or-1'] }, [])).toMatchObject({ outcome: 'failed', on: ['or-1'] });
  });

  it('the self-heal memo keys on the whole wanted list: a department change is tried at once', async () => {
    const has = [
      { orgRuleId: 'or-model_allowlist', mode: 'watch', params: { allowedModels: ['model-a'] } },
      { orgRuleId: 'or-loop_breaker', mode: 'watch', params: { threshold: 5, scope: 'run' } },
    ];
    replies = [{ status: 200, body: { success: true, rules: [], on: [] } }];
    await sync.healOrgFleet('u-member', 'fleet-m', has);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await sync.healOrgFleet('u-member', 'fleet-m', has);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    state.dept['org-a:u-member'] = [{ ...claimsCap, version: 2 }];
    await sync.healOrgFleet('u-member', 'fleet-m', has);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

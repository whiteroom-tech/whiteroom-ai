import { beforeEach, describe, expect, it, vi } from 'vitest';

// Org baseline rules (spec Rev 2, §5.2): saving rules with the version guard,
// the gen bump and audit in the same transaction, the first-save notices,
// exclusions, the actions' role and flag checks, and the self-heal action.
// The organization lock (mutate) is stood in for: it is tested in
// organizations.test.ts. Placeholder ids only.

const m = vi.hoisted(() => ({
  log: [] as string[],
  rules: [] as Array<Record<string, unknown>>,
  exclusions: [] as string[],
  notices: [] as Array<{ user_id: string; kind: string }>,
  audit: [] as Array<{ action: string; details: unknown }>,
  shown: ['fleet-1', 'fleet-2', 'sandbox-3'],
  session: { user: { id: 'u-admin' } } as { user: { id: string } } | null,
  role: 'admin' as string | null,
  owner: 'u-admin' as string | null,
  fanOut: vi.fn(async (_org: string, ids: readonly string[]) => ({ fleets: ids.length, applied: ids.length, partial: 0, failed: 0 })),
  syncOne: vi.fn(async (org: string, fleetId: string) => ({ fleetId, orgId: org, outcome: 'applied' as const })),
  heal: vi.fn(async () => true),
  statusRows: [] as string[],
}));

vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/admin', () => ({ NotAdminError: class extends Error {}, requireAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/entitlements', () => ({ fleetCountSql: () => '0', resolvePlan: vi.fn() }));
vi.mock('@/lib/control-auth', () => ({ fleetOwners: async (ids: string[]) => new Map(m.owner ? ids.map((id) => [id, m.owner!]) : []) }));

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ db: () => ({ query, connect: async () => ({ query, release: vi.fn() }) }) }));

vi.mock('@/lib/org-baseline-sync', async (orig) => {
  const real = await orig<typeof import('@/lib/org-baseline-sync')>();
  return {
    ...real,
    bumpOrgGen: vi.fn(async () => { m.log.push('bump'); }),
    syncOrgFleets: m.fanOut,
    syncOrgFleet: m.syncOne,
    healOrgFleet: m.heal,
  };
});

vi.mock('@/lib/organizations', async (orig) => {
  const real = await orig<typeof import('@/lib/organizations')>();
  return {
    ...real,
    currentActor: async () => {
      if (!m.session) throw new real.OrgAccessError();
      return { id: m.session.user.id, email: null };
    },
    getActiveMembership: async () => (m.role ? { orgId: 'org-a', orgName: 'Acme', role: m.role } : null),
    orgFleets: async () => m.shown.map((f) => ({ user_id: 'u-x', email: null, fleet_id: f, label: null })),
    // The organization lock: a transaction around the write, as organizations.ts runs it.
    mutate: async (_ctx: unknown, fn: (q: unknown, members: unknown[], role: string) => Promise<unknown>) => {
      m.log.push('BEGIN');
      try {
        const out = await fn({ query }, [], 'admin');
        m.log.push('COMMIT');
        return out;
      } catch (e) {
        m.log.push('ROLLBACK');
        throw e;
      }
    },
    logOrgAction: async (_q: unknown, _ctx: unknown, action: string, _t: unknown, details: unknown) => { m.log.push(`audit:${action}`); m.audit.push({ action, details }); },
  };
});

async function fake(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  const p = params as unknown[];
  if (s.includes('FROM org_rules r WHERE r.org_id = $1')) return { rows: m.rules.map((r) => ({ ...r })) };
  if (s.startsWith('DELETE FROM org_rules')) { m.rules = m.rules.filter((r) => r.rule_type !== p[1]); m.log.push('delete'); return { rows: [] }; }
  if (s.startsWith('UPDATE org_rules SET')) {
    const r = m.rules.find((x) => x.rule_type === p[1])!;
    Object.assign(r, { params: JSON.parse(p[2] as string), mode: p[3], response: p[4], also_notify: p[5], changed_by: p[6], version: (r.version as number) + 1 });
    m.log.push('update');
    return { rows: [] };
  }
  if (s.startsWith('INSERT INTO org_rules')) {
    m.rules.push({ id: `or-${p[1]}`, rule_type: p[1], params: JSON.parse(p[2] as string), mode: p[3], response: p[4], also_notify: p[5], version: 1, changed_by: p[6], changed_at: '2026-12-13T00:00:00Z' });
    m.log.push('insert');
    return { rows: [] };
  }
  if (s.startsWith('INSERT INTO org_console_notice')) { m.notices.push({ user_id: 'u-member', kind: 'baseline' }); m.log.push('notices'); return { rows: [] }; }
  if (s.startsWith('SELECT fleet_id FROM org_fleet_exclusions')) return { rows: m.exclusions.map((f) => ({ fleet_id: f })) };
  if (s.startsWith('INSERT INTO org_fleet_exclusions')) { m.exclusions.push(...(p[1] as string[])); return { rows: [] }; }
  if (s.startsWith('DELETE FROM org_fleet_exclusions')) { m.exclusions = m.exclusions.filter((f) => !(p[1] as string[]).includes(f)); return { rows: [] }; }
  if (s.startsWith('SELECT 1 FROM org_rule_status')) return { rows: m.statusRows.includes(p[1] as string) ? [{}] : [] };
  throw new Error(`fake db: unrouted statement: ${s.slice(0, 120)}`);
}

const { orgRuleInput, saveOrgRules, setOrgExclusions, coveredFleetIds, SOMEONE_CHANGED } = await import('@/lib/org-baseline');
const actions = await import('@/lib/org-baseline-actions');
const { checkOrgRules } = await import('@/lib/org-baseline-heal');
const ctx = { actor: { id: 'u-admin', email: null }, orgId: 'org-a', as: 'org' as const };

const allowlist = (over: Record<string, unknown> = {}) => ({ ruleType: 'model_allowlist', version: null, mode: 'watch', params: { allowedModels: ['model-a'] }, ...over });

beforeEach(() => {
  process.env.WR_ORG_BASELINE = 'on';
  Object.assign(m, { log: [], rules: [], exclusions: [], notices: [], audit: [], session: { user: { id: 'u-admin' } }, role: 'admin', owner: 'u-admin', statusRows: [] });
  m.fanOut.mockClear(); m.syncOne.mockClear(); m.heal.mockClear();
  query.mockReset().mockImplementation(fake);
});

describe('rule input', () => {
  it('keeps only each type’s params', () => {
    expect(orgRuleInput({ ruleType: 'spend_cap', version: 2, mode: 'enforce', response: 'pause', alsoNotify: true, params: { dailyCap: 30, scope: 'day', unit: 'dollars', extra: 1 } }))
      .toEqual({ ruleType: 'spend_cap', version: 2, mode: 'enforce', response: 'pause', alsoNotify: true, params: { dailyCap: 30, scope: 'day', unit: 'dollars' } });
    expect(orgRuleInput({ ruleType: 'keyword', mode: 'watch', params: { keywords: [' a ', 'a', 'b'], where: 'both' } }).params).toEqual({ keywords: ['a', 'b'], where: 'both' });
  });

  it.each([
    ['an empty allowlist (the engine reads it as allow everything)', allowlist({ params: { allowedModels: [] } }), 'Approved models: add at least one.'],
    ['a type outside the five', { ruleType: 'tool_list', mode: 'watch', params: {} }, 'Choose a rule.'],
    ['a bad mode', allowlist({ mode: 'on' }), 'Choose Off, Watch or Enforce.'],
    ['a bad response', allowlist({ response: 'explode' }), 'Choose what it does when enforced.'],
    ['a zero cap', { ruleType: 'spend_cap', mode: 'watch', params: { dailyCap: 0, scope: 'day', unit: 'dollars' } }, 'Spend cap: enter an amount above 0.'],
    ['a loop count of 1', { ruleType: 'loop_breaker', mode: 'watch', params: { threshold: 1 } }, 'Loop breaker: a whole number from 2 to 1000.'],
  ])('refuses %s', (_what, raw, words) => {
    expect(() => orgRuleInput(raw)).toThrow(words);
  });
});

describe('saving rules', () => {
  it('the first save: inserted at version 1, a new gen and the audit in the same transaction, then the members’ notice', async () => {
    const saved = await saveOrgRules(ctx, [allowlist(), { ruleType: 'block_streak', version: null, mode: 'watch', params: { threshold: 3 } }]);
    expect(saved.map((r) => [r.ruleType, r.version, r.changedBy])).toEqual([['model_allowlist', 1, 'u-admin'], ['block_streak', 1, 'u-admin']]);
    expect(m.log).toEqual(['BEGIN', 'insert', 'insert', 'bump', 'audit:baseline.save', 'notices', 'COMMIT']);
    expect(m.audit[0].details).toEqual({ changes: [
      { ruleType: 'model_allowlist', before: null, after: { mode: 'watch', response: null, alsoNotify: false, params: { allowedModels: ['model-a'] } } },
      { ruleType: 'block_streak', before: null, after: { mode: 'watch', response: null, alsoNotify: false, params: { threshold: 3 } } },
    ] });
  });

  it('a later save with the version seen: updated, no notice again', async () => {
    await saveOrgRules(ctx, [allowlist()]);
    m.log = [];
    const [r] = await saveOrgRules(ctx, [allowlist({ version: 1, mode: 'enforce' })]);
    expect(r).toMatchObject({ version: 2, mode: 'enforce' });
    expect(m.log).toEqual(['BEGIN', 'update', 'bump', 'audit:baseline.save', 'COMMIT']);
  });

  it('two admins at once: the second is told to reload, and nothing of theirs is written', async () => {
    await saveOrgRules(ctx, [allowlist()]);
    await saveOrgRules(ctx, [allowlist({ version: 1, mode: 'enforce' })]);
    m.log = [];
    await expect(saveOrgRules(ctx, [allowlist({ version: 1, mode: 'off' })])).rejects.toThrow(SOMEONE_CHANGED);
    // A rule new to them that someone else just added: the same.
    await expect(saveOrgRules(ctx, [allowlist({ version: null })])).rejects.toThrow(SOMEONE_CHANGED);
    expect(m.log).toEqual(['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK']);
    expect(m.rules[0]).toMatchObject({ mode: 'enforce', version: 2 });
  });

  it('removing a rule needs its version too', async () => {
    await saveOrgRules(ctx, [allowlist()]);
    await expect(saveOrgRules(ctx, [{ ruleType: 'model_allowlist', remove: true, version: 1 }])).resolves.toEqual([]);
    expect(m.audit.at(-1)!.details).toMatchObject({ changes: [{ ruleType: 'model_allowlist', after: null }] });
  });

  it('each type once', async () => {
    await expect(saveOrgRules(ctx, [allowlist(), allowlist()])).rejects.toThrow('Each rule once.');
  });
});

describe('exclusions', () => {
  it('only fleets the console shows can be left out; the changed ones come back for syncing', async () => {
    await expect(setOrgExclusions(ctx, ['fleet-elsewhere'])).rejects.toThrow('That fleet isn’t in this organization.');
    expect(await setOrgExclusions(ctx, ['fleet-1'])).toEqual(['fleet-1']);
    expect(m.log).toContain('bump');
    expect(await setOrgExclusions(ctx, ['fleet-1'])).toEqual([]);
    expect(await setOrgExclusions(ctx, ['fleet-2'])).toEqual(['fleet-2', 'fleet-1']);
    expect(m.audit.at(-1)).toEqual({ action: 'baseline.exclusions', details: { leftOut: ['fleet-2'], putBack: ['fleet-1'] } });
  });

  it('covered = the console’s fleets, minus Sandbox and the ones left out', async () => {
    m.exclusions = ['fleet-2'];
    expect(await coveredFleetIds('org-a')).toEqual(['fleet-1']);
  });
});

describe('actions', () => {
  it('flag off: refused, nothing written or sent', async () => {
    delete process.env.WR_ORG_BASELINE;
    expect(await actions.saveOrgBaseline([allowlist()])).toEqual({ ok: false, error: 'Org rules aren’t available yet.' });
    expect(await actions.retryOrgBaselineFleet('fleet-1')).toMatchObject({ ok: false });
    expect(query).not.toHaveBeenCalled();
    expect(m.fanOut).not.toHaveBeenCalled();
  });

  it('a member (not owner or admin), or nobody: not allowed', async () => {
    m.role = 'member';
    expect(await actions.saveOrgBaseline([allowlist()])).toEqual({ ok: false, error: 'Not allowed.' });
    m.role = null;
    expect(await actions.setOrgBaselineExclusions([])).toEqual({ ok: false, error: 'Not allowed.' });
    m.session = null;
    expect(await actions.retryOrgBaselineFleet('fleet-1')).toEqual({ ok: false, error: 'Not allowed.' });
    expect(query).not.toHaveBeenCalled();
  });

  it('save: after the commit, every covered fleet is synced', async () => {
    m.exclusions = ['fleet-2'];
    const r = await actions.saveOrgBaseline([allowlist()]);
    expect(r).toMatchObject({ ok: true, sync: { fleets: 1, applied: 1 } });
    expect(m.fanOut).toHaveBeenCalledWith('org-a', ['fleet-1']);
    expect(m.log.indexOf('COMMIT')).toBeGreaterThan(-1);
  });

  it('a stale save reports the reload line', async () => {
    await actions.saveOrgBaseline([allowlist()]);
    expect(await actions.saveOrgBaseline([allowlist()])).toEqual({ ok: false, error: SOMEONE_CHANGED });
  });

  it('exclusions: the changed fleets are synced (the one left out gets its rules taken off)', async () => {
    expect(await actions.setOrgBaselineExclusions(['fleet-2'])).toMatchObject({ ok: true });
    expect(m.fanOut).toHaveBeenCalledWith('org-a', ['fleet-2']);
  });

  it('retry: only a fleet of this org', async () => {
    expect(await actions.retryOrgBaselineFleet('fleet-elsewhere')).toEqual({ ok: false, error: 'That fleet isn’t in this organization.' });
    expect(await actions.retryOrgBaselineFleet('fleet-1')).toEqual({ ok: true, outcome: 'applied', error: null });
    m.statusRows = ['fleet-gone'];
    expect(await actions.retryOrgBaselineFleet('fleet-gone')).toMatchObject({ ok: true });
    expect(m.syncOne.mock.calls.map((c) => c[1])).toEqual(['fleet-1', 'fleet-gone']);
  });
});

describe('self-heal action', () => {
  const rules = [{ orgRuleId: 'or-1', mode: 'watch', params: {} }];

  it('the fleet’s owner: compared and healed', async () => {
    expect(await checkOrgRules('fleet-1', rules)).toBe(true);
    expect(m.heal).toHaveBeenCalledWith('u-admin', 'fleet-1', [{ orgRuleId: 'or-1', mode: 'watch', response: undefined, alsoNotify: undefined, params: {} }]);
  });

  it('not the owner, signed out, flag off, or a malformed list: nothing', async () => {
    m.owner = 'u-someone-else';
    expect(await checkOrgRules('fleet-1', rules)).toBe(false);
    m.owner = 'u-admin';
    expect(await checkOrgRules('fleet-1', [{ nope: 1 }])).toBe(false);
    expect(await checkOrgRules('fleet-1', 'x')).toBe(false);
    m.session = null;
    expect(await checkOrgRules('fleet-1', rules)).toBe(false);
    m.session = { user: { id: 'u-admin' } };
    delete process.env.WR_ORG_BASELINE;
    expect(await checkOrgRules('fleet-1', rules)).toBe(false);
    expect(m.heal).not.toHaveBeenCalled();
  });
});

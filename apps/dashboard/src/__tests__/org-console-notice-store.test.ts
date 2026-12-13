import { beforeEach, describe, expect, it, vi } from 'vitest';

// The notice store with migration 025's kind column: once the column is
// there, a console read or Got it touches console rows only, whatever
// WR_ORG_BASELINE says, so turning the flag off can't show or delete a
// baseline notice in its place. The column is looked up once.

const m = vi.hoisted(() => ({ hasKind: true, calls: [] as Array<{ sql: string; params: unknown[] }> }));
vi.mock('@/lib/db', () => ({
  db: () => ({
    query: async (sql: string, params: unknown[] = []) => {
      m.calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (sql.includes('information_schema.columns')) return { rows: m.hasKind ? [{}] : [] };
      return { rows: [] };
    },
  }),
}));

const store = await import('@/lib/org-console-notice-store');
const reads = () => m.calls.filter((c) => !c.sql.includes('information_schema'));
const lookups = () => m.calls.filter((c) => c.sql.includes('information_schema')).length;

beforeEach(async () => {
  m.calls = [];
  m.hasKind = true;
  await store.forgetKindColumn();
});

describe('notice kinds', () => {
  it.each([['on'], [undefined]])('with the column (flag %s): console reads and Got it name kind console', async (flag) => {
    if (flag) process.env.WR_ORG_BASELINE = flag; else delete process.env.WR_ORG_BASELINE;
    await store.noticeFor('u1');
    await store.dismissNotice('u1');
    await store.noticeFor('u1', 'baseline');
    expect(reads().map((c) => [c.sql.endsWith('AND n.kind = $2'), c.params])).toEqual([
      [true, ['u1', 'console']], [true, ['u1', 'console']], [true, ['u1', 'baseline']],
    ]);
    // Looked up once, then kept.
    expect(lookups()).toBe(1);
    delete process.env.WR_ORG_BASELINE;
  });

  it('before 025: console rows as before, and no baseline notice at all', async () => {
    m.hasKind = false;
    await store.noticeFor('u1');
    await store.dismissNotice('u1');
    expect(await store.noticeFor('u1', 'baseline')).toBeNull();
    await store.dismissNotice('u1', 'baseline');
    expect(reads().map((c) => [c.sql.includes('kind'), c.params])).toEqual([[false, ['u1']], [false, ['u1']]]);
    // A missing column is asked again at most once a minute.
    expect(lookups()).toBe(1);
  });
});

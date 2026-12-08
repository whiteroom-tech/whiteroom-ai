// setByok (lib/byok.ts): the signed-in account's provider-key flag. It acts
// only for the session's own user and stores a boolean, whatever is sent.
import { beforeEach, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ user: null as { id: string } | null }));
const query = vi.hoisted(() => vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [] })));
vi.mock('@/auth', () => ({ auth: async () => (session.user ? { user: session.user } : null) }));
vi.mock('@/lib/db', () => ({ db: () => ({ query }) }));

const { setByok } = await import('@/lib/byok');

beforeEach(() => { query.mockClear(); session.user = { id: 'u1' }; });

it('signed out: refuses and writes nothing', async () => {
  session.user = null;
  await expect(setByok(true)).rejects.toThrow('Not authenticated');
  expect(query).not.toHaveBeenCalled();
});

it('writes the flag on the signed-in account’s own row', async () => {
  await setByok(true);
  await setByok(false);
  expect(query.mock.calls.map(([, params]) => params)).toEqual([['u1', true], ['u1', false]]);
  expect(query.mock.calls[0][0]).toMatch(/UPDATE users SET byok = \$2[^;]*WHERE id = \$1/);
});

it('anything but true is stored as false', async () => {
  await setByok('yes' as unknown as boolean);
  expect(query.mock.calls[0][1]).toEqual(['u1', false]);
});

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

// Agent contact actions (gap-closing spec A5): the owner check runs on every
// call, and only the owner or their organization's members can be set.
const m = vi.hoisted(() => ({
  session: { user: { id: 'owner' } } as { user: { id: string } } | null,
  token: 'tok' as string | null,
  denied: null as { status: number; error: string } | null,
  allowed: true,
  stored: 'mate' as string | null,
  write: vi.fn(),
  clear: vi.fn(),
  fleet: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/auth', () => ({ auth: async () => m.session }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: async () => m.token }));
vi.mock('@/lib/control-auth', () => ({ controlAccessError: async () => m.denied }));
vi.mock('@/lib/agent-contacts', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent-contacts')>()),
  isContactAllowed: async () => m.allowed,
  writeContact: m.write,
  clearStaleContact: m.clear,
  contactCandidates: async () => [{ userId: 'owner', email: null, name: null }, { userId: 'mate', email: null, name: null }],
  storedContact: async () => m.stored,
  fleetContacts: m.fleet,
}));

import { agentContactView, fleetOwnersView, setAgentContact } from '@/lib/agent-contact-actions';
import { MAX_SENT_CONTACTS } from '@/lib/packs';
import { ownerText } from '@/lib/home-owners';
import { flightUnsafePath } from './flight-plain';

beforeEach(() => {
  Object.assign(m, { session: { user: { id: 'owner' } }, token: 'tok', denied: null, allowed: true, stored: 'mate' });
  m.write.mockReset().mockResolvedValue(true);
  m.clear.mockReset();
  m.fleet.mockReset().mockResolvedValue([{ agentId: 'a1', label: 'Dana Okafor', eligible: true }]);
});

describe('agent contact actions', () => {
  it('save for the owner, storing the owner as no contact', async () => {
    expect(await setAgentContact('f1', 'a1', 'mate')).toEqual({ ok: true });
    expect(m.write).toHaveBeenLastCalledWith('f1', 'a1', 'mate', 'owner');
    await setAgentContact('f1', 'a1', 'owner');
    expect(m.write).toHaveBeenLastCalledWith('f1', 'a1', null, 'owner');
  });

  it('refuse anyone but the owner, signed out, or an unlinked fleet', async () => {
    m.denied = { status: 403, error: 'Only this fleet’s owner can change it.' };
    expect(await setAgentContact('f1', 'a1', 'mate')).toEqual({ ok: false, error: 'Only this fleet’s owner can change it.' });
    expect(await agentContactView('f1', 'a1')).toEqual({ ok: false, error: 'Only this fleet’s owner can change it.' });
    m.denied = null;
    m.session = null;
    expect((await setAgentContact('f1', 'a1', 'mate')).ok).toBe(false);
    m.session = { user: { id: 'owner' } };
    m.token = null;
    expect((await setAgentContact('f1', 'a1', 'mate')).ok).toBe(false);
    expect(m.write).not.toHaveBeenCalled();
  });

  it('says so when the fleet keeps as many contacts as it can', async () => {
    m.write.mockResolvedValueOnce(false);
    expect(await setAgentContact('f1', 'a1', 'mate')).toEqual({ ok: false, error: 'This fleet has as many contacts as it can keep. Clear one first.' });
  });

  it('refuse a person outside the owner’s organization, and a bad agent id', async () => {
    m.allowed = false;
    expect(await setAgentContact('f1', 'a1', 'stranger')).toEqual({ ok: false, error: 'A contact must be you or a member of your organization.' });
    expect((await setAgentContact('f1', 'not an id!', 'mate')).ok).toBe(false);
    expect(m.write).not.toHaveBeenCalled();
  });

  it('show the stored contact to the owner', async () => {
    expect(await agentContactView('f1', 'a1')).toMatchObject({ ok: true, contact: { userId: 'mate' } });
    expect(m.write).not.toHaveBeenCalled();
  });

  it('clear a stored contact who is no longer allowed when the owner looks', async () => {
    m.stored = 'left-the-org';
    expect(await agentContactView('f1', 'a1')).toMatchObject({ ok: true, contact: null });
    // Only that contact: one set since (another tab) stays.
    expect(m.clear).toHaveBeenCalledWith('f1', 'a1', 'left-the-org');
    expect(m.write).not.toHaveBeenCalled();
  });

  it('Overview’s owners: the owner gets each contact; anyone else, and a failed read, get nothing', async () => {
    expect(await fleetOwnersView('f1')).toEqual({ ok: true, owners: { a1: { label: 'Dana Okafor', eligible: true } }, partial: false });
    expect(m.fleet).toHaveBeenLastCalledWith('f1', 'owner');
    m.fleet.mockClear();
    m.denied = { status: 403, error: 'Only this fleet’s owner can change it.' };
    expect(await fleetOwnersView('f1')).toEqual({ ok: false });
    m.denied = null; m.session = null;
    expect(await fleetOwnersView('f1')).toEqual({ ok: false });
    m.session = { user: { id: 'owner' } }; m.token = null;
    expect(await fleetOwnersView('f1')).toEqual({ ok: false });
    // Nothing is read for anyone but the owner.
    expect(m.fleet).not.toHaveBeenCalled();
    m.token = 'tok';
    m.fleet.mockRejectedValue(new Error('db down'));
    expect(await fleetOwnersView('f1')).toEqual({ ok: false });
  });

  it('Overview’s owners: the reply is plain enough for a server action to send (no null-prototype objects)', async () => {
    m.fleet.mockResolvedValue([{ agentId: 'a1', label: 'Dana Okafor', eligible: true }, { agentId: '__proto__', label: 'Sam Lee', eligible: false }]);
    const v = await fleetOwnersView('f1');
    expect(flightUnsafePath(v)).toBeNull();
    expect(v.ok && Object.getPrototypeOf(v.owners)).toBe(Object.prototype);
    // On the server an odd id is just a key: it doesn't change the object's prototype (the client's decoding drops it).
    if (!v.ok) throw new Error('expected ok');
    expect(ownerText(v, '__proto__')).toBe('Owner: Sam Lee, no longer eligible');
    expect(ownerText(v, 'toString')).toBe('Owner: you');
    // The guard itself: what the old code sent is refused.
    expect(flightUnsafePath({ ok: true, owners: Object.create(null) })).toBe('$.owners');
  });

  it('the guard agrees with React’s own server serializer (the staging reply was `"owners":"$1"` then `1:E{…}`)', () => {
    // React's Flight server only loads under the react-server condition, so it runs in a child node.
    const script = `
      const S = require(${JSON.stringify(require.resolve('next/dist/compiled/react-server-dom-webpack/server.node.js'))});
      const { PassThrough } = require('stream');
      const send = (v) => new Promise((done) => { const out = new PassThrough(); let s = ''; out.on('data', (d) => (s += d)); out.on('end', () => done(s)); S.renderToPipeableStream(v, {}, { onError: () => {} }).pipe(out); });
      const bare = Object.create(null); bare.a1 = { label: 'X', eligible: true };
      Promise.all([send({ ok: true, owners: bare }), send({ ok: true, owners: Object.fromEntries([['a1', { label: 'X', eligible: true }]]) })])
        .then(([before, after]) => process.stdout.write(JSON.stringify({ before: before.includes(':E{'), after: after.includes(':E{') })));`;
    const out = execFileSync(process.execPath, ['--conditions=react-server', '-e', script], { env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual({ before: true, after: false });
  });

  it('Overview’s owners: a list past the cap is cut and says so', async () => {
    m.fleet.mockResolvedValue(Array.from({ length: MAX_SENT_CONTACTS + 1 }, (_, i) => ({ agentId: `a${i}`, label: 'X', eligible: true })));
    const v = await fleetOwnersView('f1');
    expect(v.ok && v.partial).toBe(true);
    expect(v.ok && Object.keys(v.owners)).toHaveLength(MAX_SENT_CONTACTS);
  });
});

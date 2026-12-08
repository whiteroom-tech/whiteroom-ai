import { beforeEach, describe, expect, it, vi } from 'vitest';

// Industry checks client (build spec Rev 9): each action checks the reply's
// shape, and three outcomes stay apart. An engine without packs hides the
// view; a failed or unreadable reply is "couldn't load", never "no packs";
// a good reply shows the view.
import { packsGet, packSet, packStatus, toolTagsGet, toolTagsSet, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { readPacks } from '@/hooks/usePacks';
import { sampleStatus, SAMPLE_PACKS } from '@/app/dev/industry/sample';

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sent = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });

const get = (fleetId: string) => packsGet(fleetId, 'k');

describe('the three load results', () => {
  it('an engine without packs hides the view', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'Unknown action.' }, 400));
    await expect(packsGet('f1', 'k')).resolves.toBeNull();
    expect(await readPacks('f1', get)).toEqual({ kind: 'hidden' });
  });

  it('packs off for the fleet (none available) hides the view', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', available: [], on: [], tags: [] }));
    expect(await readPacks('f1', get)).toEqual({ kind: 'hidden' });
  });

  it('a failed reply is "couldn’t load", not an older engine', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'Database not available.' }, 503));
    expect(await readPacks('f1', get)).toEqual({ kind: 'error' });
    fetchMock.mockImplementation(async () => reply({ error: 'pack_id is wrong' }, 400));
    expect(await readPacks('f1', get)).toEqual({ kind: 'error' });
  });

  it('an unreadable reply is "couldn’t load", never an empty list', async () => {
    for (const body of [{ available: 'insurance' }, { available: [{ id: 1 }], on: [], tags: [] }, { available: [], on: null, tags: [] }]) {
      fetchMock.mockImplementation(async () => reply(body));
      await expect(packsGet('f1', 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
      expect(await readPacks('f1', get)).toEqual({ kind: 'error' });
    }
    fetchMock.mockImplementation(async () => new Response('<html>oops</html>', { status: 200 }));
    expect(await readPacks('f1', get)).toEqual({ kind: 'error' });
  });

  it('a good reply shows the view', async () => {
    fetchMock.mockImplementation(async () => reply(SAMPLE_PACKS));
    // registerAreas: null when the engine sends none (an older engine).
    expect(await readPacks('f1', get)).toEqual({ kind: 'ok', data: { ...SAMPLE_PACKS, available: SAMPLE_PACKS.available.map((p) => ({ registerAreas: null, ...p })), fleetId: 'f1' } });
    expect(sent()).toEqual({ action: 'packs_get', fleet_id: 'f1' });
  });

  it('register areas: a list of ids is kept; anything else reads as none', async () => {
    const pack = (registerAreas: unknown) => ({ ...SAMPLE_PACKS, available: [{ id: 'sample_b', version: 1, name: 'Sample B', registerAreas }] });
    for (const [sent, want] of [[['advice', 'other'], ['advice', 'other']], [null, null], ['advice', null], [[1], null]] as const) {
      fetchMock.mockImplementation(async () => reply(pack(sent)));
      expect((await packsGet('f1', 'k'))!.available[0].registerAreas, JSON.stringify(sent)).toEqual(want);
    }
  });

  it('a viewer who is not the owner is refused by the dashboard: the view hides', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'Only this fleet’s owner can change its controls and settings.', code: 'control_denied' }, 403));
    expect(await readPacks('f1', get)).toEqual({ kind: 'hidden', unsure: true });
  });
});

describe('pack_status reply shape', () => {
  it('reads a good reply as it came, and throws on one it cannot read', async () => {
    fetchMock.mockImplementation(async () => reply(sampleStatus()));
    const got = await packStatus('sample-fleet', 'insurance', { ineligibleContacts: ['a1'] }, 'k');
    expect(got.agents.items.map((a) => a.agentId)).toEqual(sampleStatus().agents.items.map((a) => a.agentId));
    expect(sent()).toEqual({ action: 'pack_status', fleet_id: 'sample-fleet', pack_id: 'insurance', ineligible_contacts: ['a1'] });
    fetchMock.mockImplementation(async () => reply({ ...sampleStatus(), checks: [{ id: 'x', status: 'great' }] }));
    await expect(packStatus('sample-fleet', 'insurance', {}, 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
    fetchMock.mockImplementation(async () => reply({ ...sampleStatus(), agents: { total: 1 } }));
    await expect(packStatus('sample-fleet', 'insurance', {}, 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
  });
});

describe('tool tags', () => {
  const long = `mcp__claims__${'x'.repeat(128 - 13)}`;

  it('sends the whole list with its version, and keeps a 128-character name', async () => {
    expect(long).toHaveLength(128);
    fetchMock.mockImplementation(async () => reply({ success: true, tag: 'needs_person', tools: [long], version: 4 }));
    await expect(toolTagsSet('f1', 'needs_person', [long], 3, 'k')).resolves.toEqual({ kind: 'saved', tag: 'needs_person', tools: [long], version: 4 });
    expect(sent()).toEqual({ action: 'tool_tags_set', fleet_id: 'f1', tag: 'needs_person', tools: [long], base_version: 3 });
  });

  it('a stale version comes back as someone else’s list, not an error', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'Someone else changed this list. Reload it and try again.', reason: 'stale', tools: ['deny_claim'], version: 7 }, 409));
    await expect(toolTagsSet('f1', 'needs_person', ['cancel_policy'], 3, 'k')).resolves.toMatchObject({ kind: 'stale', tools: ['deny_claim'], version: 7 });
    // A closed fleet's 409 is a refusal, not a stale list.
    fetchMock.mockImplementation(async () => reply({ error: 'This fleet is closed.' }, 409));
    await expect(toolTagsSet('f1', 'needs_person', ['x'], 0, 'k')).rejects.toMatchObject({ status: 409, reason: 'This fleet is closed.' });
  });

  it('keeps the engine’s reason code apart from its words', async () => {
    fetchMock.mockImplementation(async () => reply({ error: 'This pack isn’t turned on for this fleet.', reason: 'pack_off' }, 409));
    await expect(packStatus('f1', 'insurance', {}, 'k')).rejects.toMatchObject({ status: 409, code: 'pack_off' });
  });

  it('reads the lists, and refuses an unreadable one', async () => {
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', tags: [{ tag: 'needs_person', tools: ['deny_claim'], version: 2, updatedBy: 'user:u1', updatedAt: '2026-12-01T00:00:00Z' }] }));
    expect((await toolTagsGet('f1', 'k')).tags[0].tools).toEqual(['deny_claim']);
    fetchMock.mockImplementation(async () => reply({ fleetId: 'f1', tags: [{ tag: 'needs_person', tools: 'deny_claim' }] }));
    await expect(toolTagsGet('f1', 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
  });

  it('turns a pack on and reads back which are on', async () => {
    fetchMock.mockImplementation(async () => reply({ success: true, on: SAMPLE_PACKS.on }));
    await expect(packSet('f1', 'insurance', true, 'k')).resolves.toEqual(SAMPLE_PACKS.on);
    // Every field PackOn declares is checked: one missing is an unreadable reply.
    for (const drop of ['turnedOnAt', 'turnedOnBy', 'packVersion']) {
      const on = SAMPLE_PACKS.on.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== drop)));
      fetchMock.mockImplementation(async () => reply({ success: true, on }));
      await expect(packSet('f1', 'insurance', true, 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
      fetchMock.mockImplementation(async () => reply({ ...SAMPLE_PACKS, on }));
      await expect(packsGet('f1', 'k')).rejects.toBeInstanceOf(WhiteRoomApiError);
    }
    expect(sent()).toEqual({ action: 'pack_set', fleet_id: 'f1', pack_id: 'insurance', on: true });
  });
});

// @vitest-environment happy-dom
// Compliance checks › SOC 2 (spec Rev 1.4.1), rendered: what the owner and a
// reviewer each see and can do, the Pack chooser mounting only the chosen
// body, and the one-click download for the auditor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { newSigner } from './support/export-engine';
import { sampleDetail, sampleEvidence, samplePacket } from './support/evidence-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  evidenceGet: vi.fn(), evidenceReview: vi.fn(), evidenceControlSave: vi.fn(), evidenceScopeSave: vi.fn(), evidenceExport: vi.fn(),
  reviewsList: vi.fn(), packStatus: vi.fn(), replace: vi.fn(),
}));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), ...api }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async (_f: string, ids: string[]) => Object.fromEntries(ids.map((id) => [id, id === 'owner' ? 'Sam Lee' : 'Priya Nair'])) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: api.packStatus }));
vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: api.replace }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/sandbox/industry/recommend', () => ({ INDUSTRY_CATALOG: { packs: [{ id: 'insurance', name: 'Insurance' }] } }));

const { EvidencePanel, DownloadForAuditor } = await import('@/components/audit/Evidence');
const { IndustryChecksBody, ReviewerIndustryView } = await import('@/components/audit/IndustryChecks');
const { storedFrameworkPick, storedPackPick, savePackPick } = await import('@/lib/packs');
const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');

const SOC2 = { id: 'soc2', name: 'SOC 2' };
let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
  await flush();
}
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const text = () => el.textContent ?? '';
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = async (b: Element | undefined) => { expect(b, 'the button to click').toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await flush(); };
const type = (field: Element | null, value: string) => act(async () => {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
  field!.dispatchEvent(new Event('input', { bubbles: true }));
});
const dialogButton = (label: string) => [...document.querySelectorAll('dialog button')].find((b) => b.textContent === label) as HTMLButtonElement;
const row = (id: string) => el.querySelector(`[id="request-${id}"]`) as HTMLButtonElement | null;

beforeEach(() => {
  localStorage.clear();
  for (const f of Object.values(api)) f.mockReset();
  api.evidenceGet.mockImplementation(async (_f: string, _fw: string, criterion?: string) => (criterion ? { ...sampleEvidence(), request: sampleDetail(criterion) } : sampleEvidence()));
  api.evidenceReview.mockResolvedValue(undefined);
});
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

describe('the owner', () => {
  it('sees the tiles, the scope and the requests that need attention, with the download', async () => {
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    expect(text()).toContain('Reviewed by your reviewer1 of 5');
    expect(text()).toContain('Needs attention4');
    expect(text()).toContain('1 gap · 1 incomplete · 1 stale · 1 awaiting review');
    expect(text()).toContain('Agents in scope2');
    expect(text()).toContain('1 left out, with a reason');
    expect(text()).toContain('CoverageIncomplete');
    expect(text()).toContain('Activity: 14 calls weren’t recorded');
    expect(text()).toContain('Prepared by management. Not a CPA opinion.');
    expect(text()).toContain('Target date Dec 31, 2026 · Settings read Dec 18, 3:04 PM UTC · Agents last scanned Dec 18, 3:00 PM UTC');
    expect(el.querySelector('[data-activity-note]')?.textContent).toBe('In the last 30 days, 14 calls weren’t recorded.');
    // Needs attention by default: the reviewed row isn't listed; the owner's own request is, under its own heading.
    expect(row('CC6.3')).not.toBeNull();
    expect(row('CC1.1')).toBeNull();
    expect(text()).toContain('Your own requests 1 awaiting review · counted on their own');
    expect(button('Download for your auditor')).toBeTruthy();
    expect(button('Edit scope')).toBeTruthy();
    expect(text()).not.toMatch(/compliant/i);
    // The filter counts what the tiles count: the catalog's requests.
    expect(button('Needs attention (4)')).toBeTruthy();
    await click(button('All (5)'));
    expect(row('CC1.1')).not.toBeNull();
  });

  it('opens a request: what WhiteRoom saw and can’t see, the control, the records and the review, with no Accept', async () => {
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, criterion: 'CC6.3' }));
    expect(api.evidenceGet).toHaveBeenCalledWith('f1', 'soc2', 'CC6.3');
    const body = el.querySelector('[data-request-detail="CC6.3"]')!;
    // One fact: its result and name, then who fails it, the fix and what it can't show, each on its own line.
    const fact = body.querySelector('[data-fact="tagged_tools_blocked"]')!;
    expect([...fact.children].map((c) => c.textContent)[0]).toBe('Not passedTagged tools are covered by a Block tools rule');
    expect([...fact.children].map((c) => c.textContent).slice(1)).toEqual([
      'send_payout isn’t blocked.', '1 agent: claims-assistant', 'To fix: Add the tools to a Block tools rule.',
      'Limits: WhiteRoom withholds the model’s reply. It can’t show whether a payout happened.',
    ]);
    expect(body.textContent).toContain('Every tool that can move money is tagged and blocked.');
    expect(body.textContent).toContain('Written by Sam Lee');
    expect(body.textContent).toContain('Permissions report · REC-1041 · Dec 9, 2026');
    expect(body.querySelector('a')).toBeNull();
    expect(button('Edit', body)).toBeTruthy();
    expect(button('Accept', body)).toBeUndefined();
    expect(button('Return', body)).toBeUndefined();
  });

  it('lists the catalog under its sections, each with its own count, and marks the rows WhiteRoom has facts for', async () => {
    // As the engine sends them: in the catalog's order.
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.requests.sort((a, b) => Number(a.own) - Number(b.own) || a.id.localeCompare(b.id)); v.requests.splice(1, 0, { ...v.requests[0], id: 'CC1.2', title: 'Oversight', state: 'incomplete', reasons: [{ code: 'no_control' }], controlVersion: 0 }); }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('All (5)'));
    const sections = [...el.querySelectorAll('[data-section]')];
    expect(sections.map((s) => s.querySelector('h3')!.textContent)).toEqual(['CC1 Control environment 1 of 2 reviewed', 'CC2 Communication and information 0 of 1 reviewed', 'CC3 Risk assessment 0 of 1 reviewed', 'CC6 Access 0 of 1 reviewed', 'CC7 System operations 0 of 1 reviewed']);
    expect([...sections[0].querySelectorAll('[id^="request-"]')].map((b) => b.id)).toEqual(['request-CC1.1', 'request-CC1.2']);
    // A closed row: its state, why, who owns it, and a mark when WhiteRoom has facts for it.
    expect(row('CC1.2')!.textContent).toBe('›CC1.2 OversightIncomplete · No control written yet · Suggested owner: Security');
    expect(row('CC6.3')!.textContent).toContain('Owner: Dana Lee · Due Dec 22, 2026');
    expect(row('CC6.3')!.textContent).toMatch(/2026 1 WhiteRoom fact$/);
    // A section's rows sit one heading level under it.
    expect(row('CC1.2')!.parentElement!.tagName).toBe('H4');
    // The filter for them, counted like the others.
    await click(button('WhiteRoom facts (2)'));
    expect([...el.querySelectorAll('[data-section] [id^="request-"]')].map((b) => b.id)).toEqual(['request-CC2.1', 'request-CC6.3']);
    // The owner's own request never carries its engine mark.
    await click(button('All (5)'));
    expect(row('own:VND-1')!.textContent).toContain('VND-1 Vendor review is current');
  });

  it('before it is on: two sentences with the catalog’s numbers, and Set scope', async () => {
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.scope = null; v.requests = []; v.facts = []; v.agents.new = v.agents.expected.map((a) => a.id); }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    expect(text()).toContain('WhiteRoom has facts for 7 of the 33 Security criteria. The other 26 need your own records.');
    expect(button('Download for your auditor')).toBeUndefined();
    await click(button('Set scope'));
    expect(text()).toContain('1. Service and date');
    expect(button('Save draft')).toBeTruthy();
    // First set-up: no agent is marked New, since all of them would be.
    await click(button('Next'));
    expect(text()).toContain('claims-assistant');
    expect(text()).not.toContain('New');
  });

  it('saves a scope with what was typed, the revision it was edited from and the agents left out', async () => {
    api.evidenceScopeSave.mockResolvedValue({ changed: true, rev: 4 });
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    expect(text()).toContain('Saving a change sends every reviewed request back to your reviewer.');
    await click(button('Save'));
    expect(api.evidenceScopeSave).toHaveBeenCalledTimes(1);
    const [fleet, fw, input] = api.evidenceScopeSave.mock.calls[0];
    expect([fleet, fw]).toEqual(['f1', 'soc2']);
    expect(input).toMatchObject({ baseRev: 3, agentsHash: 'a'.repeat(64), status: 'on', out: [{ id: 'claims-sandbox-bot', reason: 'Test agent, no production tools' }] });
    expect(input.body).toEqual(sampleEvidence().scope!.body);
  });

  it('saves a control with what was typed on the version shown, then closes the form and reads again', async () => {
    api.evidenceControlSave.mockResolvedValue(undefined);
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, criterion: 'CC6.3' }));
    const body = () => el.querySelector('[data-request-detail="CC6.3"]')!;
    await click(button('Edit', body()));
    const reads = api.evidenceGet.mock.calls.length;
    await click(button('Save', body()));
    expect(api.evidenceControlSave).toHaveBeenCalledWith('f1', 'soc2', 'CC6.3', 1, sampleDetail('CC6.3').control!.body);
    expect(button('Save', body())).toBeUndefined();
    expect(button('Edit', body())).toBeTruthy();
    // One read: the request's reply holds the page's new numbers too.
    expect(api.evidenceGet.mock.calls.slice(reads)).toEqual([['f1', 'soc2', 'CC6.3']]);
  });

  it('only the newest read lands: a row’s slow read after a save never puts an older page back', async () => {
    api.evidenceControlSave.mockResolvedValue(undefined);
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, criterion: 'CC6.3' }));
    await click(button('Edit', el.querySelector('[data-request-detail="CC6.3"]')!));
    // The row's read after the save is slow.
    let land!: (v: ReturnType<typeof sampleEvidence>) => void;
    api.evidenceGet.mockImplementationOnce(() => new Promise((ok) => { land = ok; }));
    await click(button('Save', el.querySelector('[data-request-detail="CC6.3"]')!));
    // Meanwhile a refused download reads the page again, and that newer read says 3 of 5.
    api.evidenceExport.mockResolvedValue({ ok: false, reason: 'changed', text: 'Something was saved while the download was being made. Download again.' });
    api.evidenceGet.mockResolvedValueOnce(sampleEvidence((v) => { v.counts = { ...v.counts, reviewed: 3 }; }));
    await click(button('Download for your auditor'));
    await click(button('Download'));
    expect(text()).toContain('Reviewed by your reviewer3 of 5');
    // The slow read lands last with the older numbers: the page keeps the newer ones.
    await act(async () => { land({ ...sampleEvidence(), request: sampleDetail('CC6.3') }); });
    await flush();
    expect(text()).toContain('Reviewed by your reviewer3 of 5');
  });

  it('reads the page on its own when the row’s read after a save fails, and keeps what shows if that fails too', async () => {
    api.evidenceControlSave.mockResolvedValue(undefined);
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, criterion: 'CC6.3' }));
    await click(button('Edit', el.querySelector('[data-request-detail="CC6.3"]')!));
    const reads = api.evidenceGet.mock.calls.length;
    // The row's read fails, then the page's own read fails too.
    api.evidenceGet.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'));
    await click(button('Save', el.querySelector('[data-request-detail="CC6.3"]')!));
    expect(api.evidenceGet.mock.calls.slice(reads)).toEqual([['f1', 'soc2', 'CC6.3'], ['f1', 'soc2']]);
    // The row says it couldn't load; the tiles and the list stay.
    expect(text()).toContain('Couldn’t load this request.');
    expect(text()).not.toContain('Couldn’t load SOC 2 evidence');
    expect(text()).toContain('Reviewed by your reviewer1 of 5');
    expect(row('CC6.3')).not.toBeNull();
  });

  it('never saves over someone else’s control: a stale save offers Reload, not Save', async () => {
    api.evidenceControlSave.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, 'Someone else changed this.', 'stale_version'));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, criterion: 'CC6.3' }));
    const body = () => el.querySelector('[data-request-detail="CC6.3"]')!;
    await click(button('Edit', body()));
    await click(button('Save', body()));
    expect(body().querySelector('[role="alert"]')?.textContent).toBe('Someone else changed this control. Reload to see it; what you typed here won’t be kept.');
    expect(button('Save', body())).toBeUndefined();
    await click(button('Reload', body()));
    expect(api.evidenceControlSave).toHaveBeenCalledTimes(1);
    expect(button('Edit', body())).toBeTruthy();
  });

  it('won’t save a draft that leaves an agent out with no reason', async () => {
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    await click(button('Next'));
    const box = el.querySelector('input[aria-label="document-intake in scope"]') as HTMLInputElement;
    await click(box);
    expect(el.querySelector('[data-scope-problem]')?.textContent).toBe('Give a reason for the agent left out without one. It is at the top of the list.');
    expect(button('Save')?.disabled).toBe(true);
  });

  it('closes the scope form on someone else’s save instead of saving over it', async () => {
    api.evidenceScopeSave.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, 'The scope changed.', 'stale_rev'));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    await click(button('Save'));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Someone else changed the scope. Reload to see it; what you typed here won’t be kept.');
    const reads = api.evidenceGet.mock.calls.length;
    await click(button('Reload'));
    expect(api.evidenceScopeSave).toHaveBeenCalledTimes(1);
    expect(button('Edit scope')).toBeTruthy();
    expect(api.evidenceGet.mock.calls.length).toBe(reads + 1);
  });

  it('reads the agents again when a new one appeared, keeps what was typed, and saves on the new list', async () => {
    api.evidenceScopeSave.mockRejectedValueOnce(new WhiteRoomApiError('HTTP 409', 409, 'A new agent appeared. Decide on it, then save.', 'agents_changed')).mockResolvedValue(undefined);
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    const name = () => el.querySelector('input[maxlength="100"]') as HTMLInputElement;
    await type(name(), 'Northstar claims and payouts');
    await click(button('Save'));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('A new agent appeared. Decide on it, then save.');
    // The reload fails once: the form and what was typed stay.
    api.evidenceGet.mockRejectedValueOnce(new Error('down'));
    await click(button('Reload'));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t reload. Try again.');
    expect(name().value).toBe('Northstar claims and payouts');
    // Another owner saved the scope meanwhile: the reload brings revision 4.
    api.evidenceGet.mockResolvedValueOnce(sampleEvidence((v) => { v.agents.hash = 'b'.repeat(64); v.scope!.rev = 4; }));
    await click(button('Reload'));
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(name().value).toBe('Northstar claims and payouts');
    await click(button('Save'));
    // The save still names the revision the form was opened on (the engine refuses that as stale), never the reloaded one.
    expect(api.evidenceScopeSave.mock.calls[1][2]).toMatchObject({ baseRev: 3, agentsHash: 'b'.repeat(64), body: { systemName: 'Northstar claims and payouts' } });
  });

  it('a long agent list: finds agents, leaves all shown out under one reason, and holds the save to the engine’s limits', async () => {
    api.evidenceScopeSave.mockResolvedValue(undefined);
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `${i < 250 ? 'claims' : 'legacy'}-agent-${String(i).padStart(3, '0')}`, name: null }));
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.agents.expected = many; v.agents.in = many; v.scope!.agentsIn = many.map((a) => a.id); v.scope!.agentsOut = []; v.limits = { agentsIn: 260, agentsOut: 2000, outReason: 100 }; }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    // The scope's card names the first 30 and counts the rest.
    await click([...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Agents300 in scope')));
    expect(text()).toContain('claims-agent-029 and 270 more');
    // Asked, it names them all: a reviewer has no other place to read the list.
    await click(button('Show all 300 agents'));
    expect(text()).toContain('legacy-agent-299');
    expect(text()).not.toContain(' more');
    await click(button('Edit scope'));
    await click(button('2. Agents'));
    // Drawn 200 at a time, with the engine's limit said.
    expect(el.querySelectorAll('ul[aria-label="Agents"] > li')).toHaveLength(200);
    expect(text()).toContain('Showing the first 200 of 300. Find agents to see the others.');
    expect(text()).toContain('300 in scope · 0 left out · at most 260 in scope');
    expect(el.querySelector('[data-scope-problem]')?.textContent).toBe('A scope holds at most 260 agents. Leave 40 out.');
    expect(button('Save')!.disabled).toBe(true);
    // Find the 50 legacy agents and leave them all out with one reason.
    await type(el.querySelector('input[aria-label="Find agents"]'), 'legacy');
    expect(el.querySelectorAll('ul[aria-label="Agents"] > li')).toHaveLength(50);
    expect(button('Leave out 50 shown')!.disabled).toBe(true);
    await type(el.querySelector('input[aria-label="One reason for all shown"]'), 'Retired with the old claims system');
    await click(button('Leave out 50 shown'));
    expect(text()).toContain('250 in scope · 50 left out · at most 260 in scope');
    expect(el.querySelector('[data-scope-problem]')).toBeNull();
    await click(button('Save'));
    const sent = api.evidenceScopeSave.mock.calls[0][2];
    expect(sent.grouped).toBe(true);
    expect(sent.out).toHaveLength(50);
    expect(sent.out[0]).toEqual({ id: 'legacy-agent-250', reason: 'Retired with the old claims system' });
  });

  it('puts all shown back in scope, on an earlier engine’s limits', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `agent-${String(i).padStart(2, '0')}`, name: null }));
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.agents.expected = many; v.agents.in = many.slice(10); v.scope!.agentsIn = many.slice(10).map((a) => a.id); v.scope!.agentsOut = many.slice(0, 10).map((a) => ({ id: a.id, reason: 'Test agent' })); }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    await click(button('2. Agents'));
    // An engine from before it said its limits: the ones it had.
    expect(text()).toContain('20 in scope · 10 left out · at most 500 in scope');
    await click(button('Left out', el.querySelector('[data-agent-tools]')!));
    expect(el.querySelectorAll('ul[aria-label="Agents"] > li')).toHaveLength(10);
    await click(button('Put 10 back'));
    expect(text()).toContain('30 in scope · 0 left out');
    expect(text()).toContain('No agent matches.');
    // One click took ten typed reasons: Undo brings them back.
    await click(button('Undo'));
    expect(text()).toContain('20 in scope · 10 left out');
    expect((el.querySelector('input[aria-label="Why agent-00 is left out"]') as HTMLInputElement).value).toBe('Test agent');
    expect(button('Undo')).toBeUndefined();
  });

  it('keeps an agent left out with no reason at the top, whatever is shown, and the shared reason reaches it', async () => {
    api.evidenceScopeSave.mockResolvedValue(undefined);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `agent-${String(i).padStart(2, '0')}`, name: null }));
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.agents.expected = many; v.agents.in = many.slice(1); v.scope!.agentsIn = many.slice(1).map((a) => a.id); v.scope!.agentsOut = [{ id: 'agent-00', reason: 'Typed by hand' }]; }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    await click(button('Edit scope'));
    await click(button('2. Agents'));
    const rows = () => [...el.querySelectorAll('ul[aria-label="Agents"] > li')].map((li) => li.querySelector('input[type="checkbox"]')!.getAttribute('aria-label'));
    // Showing only agents in scope, one is unticked: it stays, first, with its reason box.
    await click(button('In scope', el.querySelector('[data-agent-tools]')!));
    await act(async () => { (el.querySelector('input[aria-label="agent-17 in scope"]') as HTMLInputElement).click(); });
    expect(rows()[0]).toBe('agent-17 in scope');
    expect(el.querySelector('input[aria-label="Why agent-17 is left out"]')).not.toBeNull();
    // A search that doesn't match it keeps it too, and the message says where it is.
    await type(el.querySelector('input[aria-label="Find agents"]'), 'agent-2');
    expect(rows()).toEqual(['agent-17 in scope', ...Array.from({ length: 10 }, (_, i) => `agent-2${i} in scope`)]);
    expect(el.querySelector('[data-scope-problem]')?.textContent).toBe('Give a reason for the agent left out without one. It is at the top of the list.');
    expect(button('Save')!.disabled).toBe(true);
    expect(button('Turn off')!.disabled).toBe(true);
    // The shared reason fills it and the ten found, and leaves the reason typed by hand alone.
    await type(el.querySelector('input[aria-label="One reason for all shown"]'), 'Retired');
    await click(button('Leave out 11 shown'));
    expect(button('Undo')).toBeDefined();
    // Another unticked by hand keeps its row, first, while its reason is typed, though the list shows agents in scope that match "agent-2".
    await type(el.querySelector('input[aria-label="Find agents"]'), 'agent-0');
    await act(async () => { (el.querySelector('input[aria-label="agent-05 in scope"]') as HTMLInputElement).click(); });
    await type(el.querySelector('input[aria-label="Why agent-05 is left out"]'), 'S');
    expect(rows().slice(0, 2)).toEqual(['agent-05 in scope', 'agent-17 in scope']);
    await type(el.querySelector('input[aria-label="Why agent-05 is left out"]'), 'Sandbox only');
    expect(el.querySelector('input[aria-label="Why agent-05 is left out"]')).not.toBeNull();
    // A change by hand ends Undo: it would have taken that change back too.
    expect(button('Undo')).toBeUndefined();
    await click(button('Save'));
    const out = api.evidenceScopeSave.mock.calls[0][2].out as Array<{ id: string; reason: string }>;
    expect(out.find((a) => a.id === 'agent-17')).toEqual({ id: 'agent-17', reason: 'Retired' });
    expect(out.find((a) => a.id === 'agent-05')).toEqual({ id: 'agent-05', reason: 'Sandbox only' });
    expect(out.find((a) => a.id === 'agent-00')).toEqual({ id: 'agent-00', reason: 'Typed by hand' });
    expect(out).toHaveLength(13);
  });

  it('says a new agent needs a decision', async () => {
    api.evidenceGet.mockResolvedValue(sampleEvidence((v) => { v.agents.new = ['new-bot']; }));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    expect(el.querySelector('[data-new-agents]')?.textContent).toContain('1 new agent needs a decision: put it in scope or leave it out.');
  });

  it('couldn’t load: a banner with Try again and no numbers; a refusal shows its words', async () => {
    api.evidenceGet.mockRejectedValueOnce(new Error('down'));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    expect(text()).toBe('Couldn’t load SOC 2 evidence.Try again');
    await click(button('Try again'));
    expect(text()).toContain('Needs attention4');
    act(() => root?.unmount());
    api.evidenceGet.mockRejectedValue(new WhiteRoomApiError('HTTP 403', 403, 'Compliance checks and sign-off are on the Individual plan and above.', 'plan_required'));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2 }));
    expect(el.querySelector('[data-plan-line]')?.textContent).toContain('Individual plan and above.');
    expect(text()).toContain('Choose a plan');
  });
});

describe('a reviewer', () => {
  it('sees the same rows read-only, and accepts one as it was shown', async () => {
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true }));
    expect(text()).toContain('Awaiting your review2');
    expect(text()).toContain('Not ready yet2');
    expect(button('Download for your auditor')).toBeUndefined();
    expect(button('Edit scope')).toBeUndefined();
    // Awaiting your review by default: the stale and the waiting rows, and the owner's own.
    expect(row('CC6.3')).toBeNull();
    await click(row('CC2.1')!);
    const body = el.querySelector('[data-request-detail="CC2.1"]')!;
    expect(button('Edit', body)).toBeUndefined();
    await click(button('Accept', body));
    expect(document.body.textContent).toContain('You are accepting the control and the evidence as shown now.');
    await click([...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Accept'));
    expect(api.evidenceReview).toHaveBeenCalledWith('f1', 'soc2', expect.objectContaining({ id: 'CC2.1', controlVersion: 1, factsDigest: 'd'.repeat(64), lastDecisionId: null }), 'accepted', undefined);
  });

  it('is offered Accept only on a request awaiting a decision', async () => {
    api.evidenceGet.mockImplementation(async (_f: string, _fw: string, criterion?: string) => (criterion ? { ...sampleEvidence(), request: sampleDetail(criterion, { state: 'not_applicable' }) } : sampleEvidence()));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true, criterion: 'CC2.1' }));
    expect(el.querySelector('[data-request-detail="CC2.1"]')).not.toBeNull();
    expect(button('Accept', el.querySelector('[data-request-detail="CC2.1"]')!)).toBeUndefined();
  });

  it('can return a request that isn’t ready, with a reason, but not accept it', async () => {
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true, criterion: 'CC6.3' }));
    const body = el.querySelector('[data-request-detail="CC6.3"]')!;
    expect(button('Accept', body)).toBeUndefined();
    await click(button('Return', body));
    expect(dialogButton('Return').disabled).toBe(true);
    await type(document.querySelector('dialog textarea'), '  Attach the permissions report.  ');
    await click(dialogButton('Return'));
    expect(api.evidenceReview).toHaveBeenCalledWith('f1', 'soc2', expect.objectContaining({ id: 'CC6.3', controlVersion: 1 }), 'returned', 'Attach the permissions report.');
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('is told when someone else decided first, and nothing is sent twice', async () => {
    api.evidenceReview.mockRejectedValue(new WhiteRoomApiError('HTTP 409', 409, 'This changed since you opened it. Reload and try again.', 'changed'));
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true, criterion: 'CC2.1' }));
    await click(button('Accept', el.querySelector('[data-request-detail="CC2.1"]')!));
    await click([...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Accept'));
    expect(document.querySelector('dialog [role="alert"]')?.textContent).toBe('This changed since you opened it. Reload and try again.');
    expect([...document.querySelectorAll('dialog button')].map((b) => b.textContent)).toEqual(['Close']);
  });

  it('is shown a reply handed in once only: a later mount reads again', async () => {
    const initial = sampleEvidence();
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true, initial }));
    expect(api.evidenceGet).not.toHaveBeenCalled();
    act(() => root?.unmount());
    await mount(h(EvidencePanel, { fleetId: 'f1', framework: SOC2, reviewer: true, initial }));
    expect(api.evidenceGet).toHaveBeenCalledTimes(1);
  });

  it('is offered SOC 2 when the fleet answers for it, beside the industry packs that are on', async () => {
    api.packStatus.mockResolvedValue({ ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' });
    await mount(h(ReviewerIndustryView, { fleetId: 'f1', asked: null }));
    // No industry pack is on: SOC 2 shows, read once (the probe's reply is the view's).
    expect(text()).toContain('Awaiting your review2');
    expect(api.evidenceGet).toHaveBeenCalledTimes(1);
    expect(api.reviewsList).not.toHaveBeenCalled();
  });
});

describe('the Pack chooser', () => {
  const data = { fleetId: 'f1', available: [{ id: 'insurance', version: 1, name: 'Insurance', registerAreas: null }], on: [], tags: [], frameworks: [SOC2] };
  const body = (askedPack: string | null = null) => h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data }, askedPack, onRetry: () => {}, onPacks: () => {} });

  it('says Pack, lists SOC 2 after the industry packs, and mounts only the chosen body', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: [], limit: 50 });
    savePackPick('f1', 'insurance');
    await mount(body());
    // Regulation packs and frameworks each have their own named group.
    const groups = [...el.querySelectorAll('[role="group"], [role="radiogroup"]')].slice(0, 2);
    expect(groups.map((g) => [g.getAttribute('aria-label'), ...[...g.querySelectorAll('button')].map((b) => b.textContent)])).toEqual([['Regulations', 'Insurance'], ['Frameworks', 'SOC 2']]);
    const group = groups[1];
    // An industry pack is chosen: no evidence call.
    expect(api.evidenceGet).not.toHaveBeenCalled();
    api.reviewsList.mockClear();
    await click(button('SOC 2', group));
    expect(api.evidenceGet).toHaveBeenCalledWith('f1', 'soc2');
    expect(text()).toContain('Needs attention4');
    // SOC 2 chosen: no pack_status or reviews call, and the industry pick Home follows is as it was.
    expect(api.packStatus).not.toHaveBeenCalled();
    expect(api.reviewsList).not.toHaveBeenCalled();
    expect(storedPackPick('f1')).toBe('insurance');
    expect(storedFrameworkPick('f1')).toBe('soc2');
    await click(button('Insurance', el.querySelector('[role="group"], [role="radiogroup"]')!));
    expect(storedFrameworkPick('f1')).toBeNull();
    expect(text()).toContain('Turn on Insurance checks');
  });

  it('follows the address, and offers no chooser entry for a fleet with no framework', async () => {
    api.reviewsList.mockResolvedValue({ fleetId: 'f1', reviews: [], limit: 50 });
    await mount(body('soc2'));
    expect(text()).toContain('Needs attention4');
    act(() => root?.unmount());
    await mount(h(IndustryChecksBody, { fleetId: 'f1', load: { kind: 'ok', data: { ...data, frameworks: [] } }, askedPack: 'soc2', onRetry: () => {}, onPacks: () => {} }));
    expect(text()).not.toContain('SOC 2');
    expect(text()).toContain('Turn on Insurance checks');
  });
});

describe('download for your auditor', () => {
  const signer = newSigner();
  it('asks before an incomplete download, says why, then saves the signed file and the report', async () => {
    const { file, signed } = samplePacket(signer);
    const run = vi.fn(async () => ({ ok: true as const, file, signed, signature: 'verified' as const }));
    const saved: Array<{ name: string; type: string; text: string }> = [];
    const save = vi.fn((blob: Blob, name: string) => { void blob.text().then((t) => saved.push({ name, type: blob.type, text: t })); });
    await mount(h(DownloadForAuditor, { fleetId: 'f1', view: sampleEvidence(), onChanged: () => {}, run, save }));
    await click(button('Download for your auditor'));
    expect(run).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Download an incomplete packet?');
    expect(document.body.textContent).toContain('5 of 6 requests aren’t reviewed.');
    expect(document.body.textContent).toContain('Activity: 14 calls weren’t recorded.');
    await click([...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Download'));
    await flush();
    expect(run).toHaveBeenCalledWith('f1', 'soc2', 3);
    expect(saved.map((s) => [s.name.replace(/\d{4}-\d{2}-\d{2}/, 'DAY'), s.type])).toEqual([['whiteroom-soc2-evidence-f1-DAY.json', 'application/json'], ['whiteroom-soc2-evidence-f1-DAY.html', 'text/html']]);
    // The signed file is saved exactly as it came.
    expect(saved[0].text).toBe(file);
    expect(text()).toContain('WhiteRoom’s signature checks out.');
    expect(text()).toContain('Incomplete:');
    expect(button('Save signed file')).toBeTruthy();
  });

  it('says so when the report can’t be saved, and Save report tries again', async () => {
    const { file, signed } = samplePacket(signer);
    const run = vi.fn(async () => ({ ok: true as const, file, signed, signature: 'verified' as const }));
    // The browser lets the signed file through and refuses the report, twice.
    let refuse = 2;
    const save = vi.fn((blob: Blob) => { if (blob.type === 'text/html' && refuse-- > 0) throw new Error('blocked'); });
    const complete = sampleEvidence((v) => { v.counts = { gap: 0, incomplete: 0, stale: 0, awaiting_review: 0, reviewed: 5, total: 5 }; v.ownCounts = { gap: 0, incomplete: 0, stale: 0, awaiting_review: 0, reviewed: 1, total: 1 }; v.coverage.activity = { status: 'no_gaps_found', why: [] }; });
    await mount(h(DownloadForAuditor, { fleetId: 'f1', view: complete, onChanged: () => {}, run, save }));
    await click(button('Download for your auditor'));
    const failed = 'The report couldn’t be saved. Use Save report.';
    expect(text()).toContain(failed);
    await click(button('Save report'));
    expect(text()).toContain(failed);
    await click(button('Save report'));
    expect(text()).not.toContain(failed);
    expect(save.mock.calls.filter(([b]) => (b as Blob).type === 'text/html')).toHaveLength(3);
  });

  it('saves nothing when the download is refused, and reads the page again when something changed', async () => {
    const run = vi.fn(async () => ({ ok: false as const, reason: 'changed', text: 'Something was saved while the download was being made. Download again.' }));
    const save = vi.fn();
    const onChanged = vi.fn();
    const complete = sampleEvidence((v) => { v.counts = { gap: 0, incomplete: 0, stale: 0, awaiting_review: 0, reviewed: 5, total: 5 }; v.ownCounts = { ...v.counts, reviewed: 1, total: 1 }; v.coverage.activity = { status: 'no_gaps_found', why: [] }; });
    await mount(h(DownloadForAuditor, { fleetId: 'f1', view: complete, onChanged, run, save }));
    // Complete: no question first.
    await click(button('Download for your auditor'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Something was saved while the download was being made. Download again.');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});

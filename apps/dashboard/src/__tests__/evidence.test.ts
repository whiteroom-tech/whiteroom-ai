// SOC 2 evidence (spec Rev 1.4.1), the dashboard's own pieces: reading the
// engine's reply, the words about it, which body the Pack chooser picks, the
// packet's signature check in the browser, and the auditor's readable report.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityNote, bySection, countsLine, groupedOut, limitsOf, coverageLines, incompleteWhy, needsAttention, packetFileName, packetRefusal, readEvidence, readSignedPacket, reasonText, requestIdWords, whyLine } from '@/lib/evidence';
import { evidenceReportHtml } from '@/lib/evidence-report';
import { pickFramework, pickPack } from '@/lib/packs';
import type { PacksGetResult } from '@/lib/whiteroom/types';
import { newSigner } from './support/export-engine';
import { sampleDetail, sampleEvidence, samplePacket } from './support/evidence-sample';

const { evidenceControlSave, evidenceExport, evidenceGet, evidenceReview, evidenceScopeSave, packsGet } = await import('@/lib/whiteroom/client');

const signer = newSigner();
afterEach(() => { vi.unstubAllGlobals(); });

/** The BFF and the pinned-key route, as the browser client reaches them. `sent` collects each engine body. */
function world(reply: string | object, status = 200, sent: Array<Record<string, unknown>> = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url).includes('signing-key')) return Response.json({ configured: true, keys: [signer.publicKey] });
    sent.push(JSON.parse(init?.body ?? '{}'));
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } });
  }));
  return sent;
}

describe('reading evidence_get', () => {
  it('takes the engine’s reply for the fleet asked, and nothing else', () => {
    const v = sampleEvidence();
    expect(readEvidence(JSON.parse(JSON.stringify(v)), 'f1')).toEqual(v);
    expect(readEvidence(v, 'f2')).toBeNull();
    expect(readEvidence({ ...v, counts: { total: 5 } }, 'f1')).toBeNull();
    expect(readEvidence({ ...v, requests: [{ id: 'CC1.1', state: 'passed' }] }, 'f1')).toBeNull();
    expect(readEvidence(null, 'f1')).toBeNull();
  });

  it('asks through the BFF, and refuses a reply for another request than the one asked', async () => {
    const sent = world(sampleEvidence());
    expect((await evidenceGet('f1', 'soc2')).counts.total).toBe(5);
    expect(sent[0]).toEqual({ action: 'evidence_get', fleet_id: 'f1', framework: 'soc2' });
    await expect(evidenceGet('f1', 'soc2', 'CC6.3')).rejects.toThrow(/Unexpected evidence_get reply/);
    // One request in full: read only when its control and decisions are whole, since the row draws from them.
    const whole = sampleDetail('CC1.1');
    world({ ...sampleEvidence(), request: whole });
    expect((await evidenceGet('f1', 'soc2', 'CC1.1')).request).toEqual(whole);
    for (const broken of [{ control: { ...whole.control!, body: { description: 'x' } } }, { decisions: [{ id: 4, outcome: 'accepted' }] }, { decisions: [{ ...whole.decisions[0], outcome: 'passed' }] }]) {
      world({ ...sampleEvidence(), request: { ...whole, ...broken } });
      await expect(evidenceGet('f1', 'soc2', 'CC1.1')).rejects.toThrow(/Unexpected evidence_get reply/);
    }
  });

  it('sends a review with the numbers it was shown, and no last decision when there is none', async () => {
    const sent = world({ success: true });
    await evidenceReview('f1', 'soc2', { id: 'CC2.1', controlVersion: 2, factsDigest: 'd'.repeat(64), lastDecisionId: null }, 'returned', 'Attach the report.');
    expect(sent[0]).toEqual({ action: 'evidence_review', fleet_id: 'f1', framework: 'soc2', criterion: 'CC2.1', control_version: 2, facts_digest: 'd'.repeat(64), outcome: 'returned', reason: 'Attach the report.' });
    await evidenceReview('f1', 'soc2', { id: 'CC2.1', controlVersion: 2, factsDigest: 'd'.repeat(64), lastDecisionId: 7 }, 'accepted');
    expect(sent[1]).toMatchObject({ last_decision_id: 7, outcome: 'accepted' });
    expect(sent[1]).not.toHaveProperty('reason');
  });
});

describe('the owner’s saves', () => {
  it('sends a scope in the engine’s field names, with the revision and agent list it was edited from', async () => {
    const v = sampleEvidence();
    const sent = world({ success: true, changed: true, rev: 4, digest: 'e'.repeat(64) });
    await evidenceScopeSave('f1', 'soc2', { baseRev: 3, agentsHash: v.agents.hash, body: v.scope!.body, out: v.scope!.agentsOut, status: 'on' });
    const b = v.scope!.body;
    expect(sent[0]).toEqual({
      action: 'evidence_scope_save', fleet_id: 'f1', framework: 'soc2', base_rev: 3, agents_hash: v.agents.hash, status: 'on', out: v.scope!.agentsOut,
      scope: { system_name: b.systemName, service: b.service, target_date: b.targetDate, providers: b.providers, own_requests: b.ownRequests, review_days: null, not_applicable: [] },
    });
    // The same scope again: saved nothing, and no error.
    world({ success: true, changed: false, rev: 3, digest: 'e'.repeat(64) });
    await expect(evidenceScopeSave('f1', 'soc2', { baseRev: 3, agentsHash: v.agents.hash, body: b, out: [], status: 'on' })).resolves.toBeUndefined();
    world({ success: true });
    await expect(evidenceScopeSave('f1', 'soc2', { baseRev: 3, agentsHash: v.agents.hash, body: b, out: [], status: 'on' })).rejects.toThrow(/Unexpected evidence_scope_save reply/);
  });

  it('sends a control in the engine’s field names, on the version it was edited from', async () => {
    const body = { description: 'Tools that move money are blocked.', frequency: 'Monthly', owner: 'Dana Lee', dueDate: '2026-12-22', reliesOn: ['tagged_tools_blocked'], refs: [{ label: 'Permissions report', id: 'REC-1041', date: '2026-12-09' }] };
    const sent = world({ success: true, criterion: 'CC6.3', version: 2 });
    await evidenceControlSave('f1', 'soc2', 'CC6.3', 1, body);
    expect(sent[0]).toEqual({ action: 'evidence_control_save', fleet_id: 'f1', framework: 'soc2', criterion: 'CC6.3', base_version: 1, description: body.description, frequency: 'Monthly', owner: 'Dana Lee', due_date: '2026-12-22', relies_on: ['tagged_tools_blocked'], refs: body.refs });
    world({ success: true });
    await expect(evidenceControlSave('f1', 'soc2', 'CC6.3', 1, body)).rejects.toThrow(/Unexpected evidence_control_save reply/);
  });
});

describe('a large fleet', () => {
  it('reads the engine’s limits, and an earlier engine’s as they were', () => {
    expect(limitsOf(sampleEvidence())).toEqual({ agentsIn: 500, agentsOut: 1500, outReason: 100 });
    const v = readEvidence({ ...sampleEvidence(), limits: { agentsIn: 2000, agentsOut: 2000, outReason: 100 } }, 'f1')!;
    expect(limitsOf(v).agentsIn).toBe(2000);
    expect(readEvidence({ ...sampleEvidence(), limits: { agentsIn: 'many' } }, 'f1')).toBeNull();
    // A limit of nothing would leave no reason typeable.
    expect(readEvidence({ ...sampleEvidence(), limits: { agentsIn: 2000, agentsOut: 2000, outReason: 0 } }, 'f1')).toBeNull();
  });

  it('sends agents that share a reason as one entry, only to an engine that takes it', async () => {
    expect(groupedOut([{ id: 'a', reason: 'Retired' }, { id: 'b', reason: 'Test agent' }, { id: 'c', reason: 'Retired' }])).toEqual([{ ids: ['a', 'c'], reason: 'Retired' }, { id: 'b', reason: 'Test agent' }]);
    const v = sampleEvidence();
    const out = Array.from({ length: 1500 }, (_, i) => ({ id: `claims-agent-${i}`, reason: 'Retired with the old claims system' }));
    const sent = world({ success: true, changed: true, rev: 4 });
    await evidenceScopeSave('f1', 'soc2', { baseRev: 3, agentsHash: v.agents.hash, body: v.scope!.body, out, status: 'on', grouped: true });
    expect(sent[0].out).toEqual([{ ids: out.map((a) => a.id), reason: 'Retired with the old claims system' }]);
    // 1,500 agents left out for one reason fit the server route's 64 KB limit; one entry each would not.
    expect(JSON.stringify(sent[0]).length).toBeLessThan(64 * 1024);
    expect(JSON.stringify(out).length).toBeGreaterThan(64 * 1024);
    await evidenceScopeSave('f1', 'soc2', { baseRev: 3, agentsHash: v.agents.hash, body: v.scope!.body, out: out.slice(0, 2), status: 'on' });
    expect(sent[1].out).toEqual(out.slice(0, 2));
  });
});

describe('the words', () => {
  it('puts rows under their sections by the id’s first part, named where it knows the name', () => {
    const rows = ['CC1.1', 'CC1.2', 'CC6.1', 'own:VND-1'].map((id) => ({ id }));
    expect(bySection('soc2', rows).map((x) => [x.id, x.name, x.rows.length])).toEqual([['CC1', 'Control environment', 2], ['CC6', 'Access', 1], ['own:VND-1', null, 1]]);
    // A framework it has no names for still groups, by the id part alone.
    expect(bySection('other', rows)[0]).toMatchObject({ id: 'CC1', name: null });
    expect(requestIdWords('own:VND-1')).toBe('VND-1');
    expect(requestIdWords('CC1.1')).toBe('CC1.1');
  });

  const v = sampleEvidence();
  it('counts by state in order, and never folds coverage into them', () => {
    expect(countsLine(v.counts)).toBe('1 gap · 1 incomplete · 1 stale · 1 awaiting review · 1 reviewed');
    expect(needsAttention(v.counts)).toBe(4);
    expect(coverageLines(v.coverage)).toEqual({ known: 'Known agents: reconciled', activity: 'Activity: 14 calls weren’t recorded', complete: false });
    expect(activityNote(v.coverage)).toBe('In the last 30 days, 14 calls weren’t recorded.');
    expect(activityNote({ ...v.coverage, callsNotRecorded: 0, activity: { status: 'no_gaps_found', why: [] } })).toBeNull();
    // A cut scan says WhiteRoom couldn't check for new agents.
    expect(activityNote({ ...v.coverage, scanLimitHit: true, knownAgents: { status: 'not_reconciled', why: ['scan_cut_short'] } })).toContain('WhiteRoom couldn’t check for new agents.');
    expect(coverageLines({ ...v.coverage, knownAgents: { status: 'not_reconciled', why: ['new_agents'] } }).known).toBe('Known agents: not reconciled (a new agent needs a decision)');
  });

  it('says why a row is in its state, for the owner and for a reviewer', () => {
    const [gap, incomplete, stale, waiting] = v.requests;
    expect(whyLine(gap, v.facts, false)).toBe('1 agent · Tagged tools are covered by a Block tools rule: not passed');
    expect(whyLine(incomplete, v.facts, false)).toBe('No control written yet');
    expect(whyLine(stale, v.facts, false)).toBe('Changed since it was reviewed');
    expect(whyLine(waiting, v.facts, false)).toBe('Waiting for your reviewer');
    expect(whyLine(waiting, v.facts, true)).toBe('Ready for you');
    expect(reasonText({ code: 'returned', text: 'Attach the report.' }, v.facts)).toBe('Returned: Attach the report.');
  });
});

describe('the Pack chooser’s pick', () => {
  const data: PacksGetResult = { fleetId: 'f1', available: [{ id: 'insurance', version: 1, name: 'Insurance', registerAreas: null }, { id: 'investment', version: 1, name: 'Investment firms', registerAreas: null }], on: [], tags: [], frameworks: [{ id: 'soc2', name: 'SOC 2' }] };
  it('shows a framework when the address or the remembered pick names one it is offered', () => {
    expect(pickFramework(data, 'soc2')).toEqual({ id: 'soc2', name: 'SOC 2' });
    expect(pickFramework(data, null, 'soc2')?.id).toBe('soc2');
    // The address wins over the remembered pick.
    expect(pickFramework(data, 'investment', 'soc2')).toBeNull();
    expect(pickFramework(data, null)).toBeNull();
    // An address naming nothing offered falls back to the remembered pick.
    expect(pickFramework(data, 'gone', 'soc2')?.id).toBe('soc2');
  });

  it('falls back to the industry pack when the fleet no longer offers the remembered framework', () => {
    const none = { ...data, frameworks: [] };
    expect(pickFramework(none, null, 'soc2')).toBeNull();
    expect(pickFramework(none, 'soc2', 'soc2')).toBeNull();
    expect(pickPack(none, null, 'investment')).toBe('insurance');
  });

  it('reads the frameworks packs_get lists, and none from an engine without them', async () => {
    const reply = { available: data.available, on: [], tags: [] };
    world({ ...reply, frameworks: [{ id: 'soc2', name: 'SOC 2' }, { id: 7 }] });
    expect((await packsGet('f1'))?.frameworks).toEqual([{ id: 'soc2', name: 'SOC 2' }]);
    world(reply);
    expect(await packsGet('f1')).not.toHaveProperty('frameworks');
  });

});

describe('the packet in the browser', () => {
  it('is saved as verified when its signature holds against WhiteRoom’s key', async () => {
    const { file, signed } = samplePacket(signer);
    const sent = world(file);
    const got = await evidenceExport('f1', 'soc2', 3);
    expect(got).toMatchObject({ ok: true, file, signature: 'verified' });
    expect(sent[0]).toEqual({ action: 'evidence_export', fleet_id: 'f1', framework: 'soc2', scope_rev: 3 });
    expect(packetFileName(signed, 'json')).toMatch(/^whiteroom-soc2-evidence-f1-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it('is refused, and nothing saved, when one value changed, someone else signed it, or it was signed as another kind', async () => {
    const refused = { ok: false, reason: 'bad_signature', text: 'The file doesn’t match WhiteRoom’s signature, so it wasn’t saved. Try again.' };
    world(samplePacket(signer, (e) => ({ ...e, statements: ['Reviewed by a CPA.'] })).file);
    expect(await evidenceExport('f1', 'soc2', 3)).toEqual(refused);
    world(samplePacket(newSigner()).file);
    expect(await evidenceExport('f1', 'soc2', 3)).toEqual(refused);
    // A packet that names its own kind can't stand in for another signed object.
    world(samplePacket(signer, (e) => ({ ...e, kind: 'evidence_packet' })).file);
    expect(await evidenceExport('f1', 'soc2', 3)).toEqual(refused);
    // Signed under the industry export's kind: not a packet at all.
    world(samplePacket(signer, (e) => e, 'industry_export').file);
    expect(await evidenceExport('f1', 'soc2', 3)).toMatchObject({ ok: false, reason: 'failed' });
    // For another fleet, or another scope revision, than the one asked.
    world(samplePacket(signer).file);
    expect(await evidenceExport('f2', 'soc2', 3)).toMatchObject({ ok: false, reason: 'failed' });
    expect(await evidenceExport('f1', 'soc2', 4)).toMatchObject({ ok: false, reason: 'failed' });
  });

  it('says why a download was refused', async () => {
    world({ error: 'The packet is too large to download.', reason: 'export_too_large', detail: ['agents'] }, 413);
    expect(await evidenceExport('f1', 'soc2', 3)).toEqual({ ok: false, reason: 'export_too_large', text: 'The scope holds more agents than a download can, so it can’t be downloaded. Leave some out.' });
    world({ error: 'This changed since you opened it. Reload and try again.', reason: 'changed' }, 409);
    expect(await evidenceExport('f1', 'soc2', 3)).toMatchObject({ ok: false, reason: 'changed', text: 'Something was saved while the download was being made. Download again.' });
    world({ error: 'Another download is running. Try again in a minute.', reason: 'export_busy' }, 429);
    expect(await evidenceExport('f1', 'soc2', 3)).toMatchObject({ ok: false, reason: 'export_busy', text: 'Another download is running. Try again in a minute.' });
    expect(packetRefusal(502, null)).toEqual({ reason: 'failed', text: 'Couldn’t make the download. Try again.' });
  });

  it('reads only a packet of this format', () => {
    const { signed } = samplePacket(signer);
    expect(readSignedPacket(signed)).not.toBeNull();
    expect(readSignedPacket({ ...signed, export: { ...signed.export, format: 'evidence-packet/v2' } })).toBeNull();
    expect(readSignedPacket({ export: signed.export })).toBeNull();
  });
});

describe('the auditor’s report', () => {
  const { signed } = samplePacket(signer);
  const html = evidenceReportHtml(signed);

  it('shows every request, the three times, and Incomplete with why', () => {
    for (const r of [...signed.export.requests, ...signed.export.ownRequests]) expect(html).toContain(`data-request="${r.id}"`);
    expect(html).toContain('data-complete="false"');
    expect(html).toContain('<strong>Incomplete</strong>');
    expect(incompleteWhy(signed.export)).toEqual(['4 of 5 requests aren’t reviewed: 1 gap, 1 incomplete, 1 stale, 1 awaiting review.', 'Your own request isn’t reviewed.', 'Activity: 14 calls weren’t recorded.']);
    for (const w of incompleteWhy(signed.export)) expect(html).toContain(w);
    for (const label of ['Settings read', 'Agents last scanned', 'Made', 'Target date']) expect(html).toContain(`<th>${label}</th>`);
    expect(html).toContain('The JSON file is the signed record.');
    expect(html).toContain(signed.signature.publicKey);
    expect(html).toContain('claims-sandbox-bot');
    expect(html).toContain('Test agent, no production tools');
  });

  it('holds no script and no link, and escapes what the owner typed', () => {
    const typed = samplePacket(signer, (e) => ({ ...e, statements: ['<script>alert(1)</script>', '<a href="https://example.com">x</a>'] })).signed;
    const out = evidenceReportHtml(typed);
    expect(out).not.toMatch(/<script|<a[\s>]|<link|<img|<iframe|<form/i);
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain("default-src 'none'");
  });

  it('says Complete only when the packet does', () => {
    const done = JSON.parse(JSON.stringify(signed)) as typeof signed;
    done.export.manifest.complete = true;
    expect(evidenceReportHtml(done)).toContain('data-complete="true"');
    expect(evidenceReportHtml(done)).not.toContain('data-why');
  });
});

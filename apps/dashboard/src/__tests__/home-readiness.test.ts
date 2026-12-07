// Overview's compliance mark (sidebar and Readiness build spec Rev 8, sections
// 4.3 and 4.4; UX spec D5): what each read's outcome puts on the mark. Plain
// functions, no reads. All agents, people and ids are made up.
import { describe, expect, it } from 'vitest';
import { AGENT_UNREAD, CHECKS_UNREAD, READINESS_OFF, dataRiskHref, readinessMissingIds, readinessOf, readinessPack, readinessParts, type Readiness } from '@/lib/home-readiness';
import { READY_STATES, sampleReadiness } from '@/app/dev/home/readiness-sample';
import { SAMPLE_PACKS, sampleStatus } from '@/app/dev/industry/sample';
import { STANDING_ORDER } from '@/lib/agent-standing';
import type { RegisterSummaryView } from '@/lib/agent-register-actions';
import type { PackStatusView } from '@/lib/pack-actions';

const NOW = new Date('2026-12-06T15:00:00.000Z');
const FLEET = 'sample-fleet';
const IDS = Array.from({ length: 10 }, (_, i) => `agent-${i + 1}`);

const ok = (r: Readiness) => { if (r.kind !== 'ok') throw new Error(`expected ok, got ${r.kind}`); return r; };
const statusView = (x: Partial<Extract<PackStatusView, { ok: true }>> = {}): PackStatusView => ({
  ok: true, status: sampleStatus(), contacts: { 'claims-intake': { label: 'Dana Okafor', eligible: true } }, contactsPartial: false, contactsUnread: false, ...x,
});
const summaryView = (fleetId = FLEET): RegisterSummaryView => ({ ok: true, fleetId, rows: [{ agentId: 'claims-intake', riskRating: 'high', noted: false, updatedAt: '2026-12-01T10:00:00.000Z' }] });

describe('whether there is a mark at all', () => {
  it('only with a pack that is on, from the owner’s packs read', () => {
    expect(readinessPack({ kind: 'ok', data: SAMPLE_PACKS })).toBe('insurance');
    // Offered but off, not offered, the read still out, failed, or refused to someone who isn't the owner.
    expect(readinessPack({ kind: 'ok', data: { ...SAMPLE_PACKS, on: [] } })).toBeNull();
    expect(readinessPack({ kind: 'ok', data: { ...SAMPLE_PACKS, on: [{ ...SAMPLE_PACKS.on[0], packId: 'gone' }] } })).toBeNull();
    expect(readinessPack({ kind: 'loading' })).toBeNull();
    expect(readinessPack({ kind: 'error' })).toBeNull();
    expect(readinessPack({ kind: 'hidden' })).toBeNull();
    expect(readinessPack({ kind: 'hidden', unsure: true })).toBeNull();
  });

  it('a reviewer, a Free plan, a hidden view and a refused register read each turn the mark off', () => {
    expect(readinessOf(FLEET, 'insurance', statusView({ reviewer: true }), summaryView(), NOW)).toBe(READINESS_OFF);
    expect(readinessOf(FLEET, 'insurance', { ok: false, kind: 'plan', error: 'x' }, summaryView(), NOW)).toBe(READINESS_OFF);
    expect(readinessOf(FLEET, 'insurance', { ok: false, kind: 'hidden', error: 'x', off: true }, summaryView(), NOW)).toBe(READINESS_OFF);
    for (const kind of ['reviewer', 'hidden', 'plan'] as const) {
      expect(readinessOf(FLEET, 'insurance', statusView(), { ok: false, kind, error: 'x' }, NOW)).toBe(READINESS_OFF);
    }
  });
});

describe('each read fails on its own', () => {
  it('both back: the contact, the rating and the status', () => {
    const r = ok(readinessOf(FLEET, 'insurance', statusView(), summaryView(), NOW));
    const p = readinessParts('claims-intake', r);
    expect(p.owner).toEqual({ text: 'Dana Okafor', tone: 'plain' });
    expect(p.risk).toBe('High');
    expect(p.reviewHref).toBe('/agents/claims-intake?view=review&pack=insurance');
  });

  it('a failed, thrown or timed-out status read: Owner "Not checked", status Unknown with no link, Your risk still shown', () => {
    for (const status of [null, { ok: false, kind: 'error', error: 'x' }, { ok: false, kind: 'unavailable', error: 'x' }] as const) {
      const p = readinessParts('claims-intake', ok(readinessOf(FLEET, 'insurance', status, summaryView(), NOW)));
      expect(p.owner).toEqual({ text: 'Not checked', tone: 'muted' });
      expect(p.status.status).toBe('unknown');
      expect(p.reviewHref).toBeNull();
      expect(p.risk).toBe('High');
    }
  });

  it('a failed register read hides Your risk and nothing else', () => {
    for (const summary of [null, { ok: false, kind: 'error', error: 'x' }] as const) {
      const p = readinessParts('claims-intake', ok(readinessOf(FLEET, 'insurance', statusView(), summary, NOW)));
      expect(p.risk).toBeNull();
      expect(p.owner.text).toBe('Dana Okafor');
      expect(p.reviewHref).not.toBeNull();
    }
  });

  it('a reply naming another fleet, or another pack, is never shown', () => {
    const other = statusView({ status: sampleStatus({ fleetId: 'other-fleet' }) });
    const r = ok(readinessOf(FLEET, 'insurance', other, summaryView('other-fleet'), NOW));
    expect(r.checks).toBe('failed');
    expect(r.register).toBe('failed');
    const pack = sampleStatus();
    expect(ok(readinessOf(FLEET, 'insurance', statusView({ status: { ...pack, pack: { ...pack.pack, id: 'banking' } } }), summaryView(), NOW)).checks).toBe('failed');
  });
});

describe('the words (Rev 8, section 4.3)', () => {
  it('Owner: "You, the owner" only when the contacts were read and there is none; "Not checked" when they were cut or unread', () => {
    const none = ok(readinessOf(FLEET, 'insurance', statusView({ contacts: {} }), summaryView(), NOW));
    expect(readinessParts('claims-intake', none).owner).toEqual({ text: 'You, the owner', tone: 'plain' });
    for (const cut of [{ contactsPartial: true }, { contactsUnread: true }]) {
      const r = ok(readinessOf(FLEET, 'insurance', statusView({ contacts: {}, ...cut }), summaryView(), NOW));
      expect(readinessParts('claims-intake', r).owner).toEqual({ text: 'Not checked', tone: 'muted' });
    }
    const gone = ok(readinessOf(FLEET, 'insurance', statusView({ contacts: { 'claims-intake': { label: 'Dana Okafor', eligible: false } } }), summaryView(), NOW));
    expect(readinessParts('claims-intake', gone).owner).toEqual({ text: 'Dana Okafor', note: ', no longer eligible', tone: 'warn' });
    // A contact key that is an object's own built-in name is not a contact.
    expect(readinessParts('constructor', none).owner.text).toBe('You, the owner');
  });

  it('Your risk: the owner’s rating, or "Not rated" with no entry or no rating', () => {
    const summary: RegisterSummaryView = { ok: true, fleetId: FLEET, rows: [
      { agentId: 'a', riskRating: 'low', noted: true, updatedAt: '' }, { agentId: 'b', riskRating: 'medium', noted: false, updatedAt: '' }, { agentId: 'c', riskRating: null, noted: false, updatedAt: '' },
    ] };
    const r = ok(readinessOf(FLEET, 'insurance', statusView(), summary, NOW));
    expect(['a', 'b', 'c', 'no-entry'].map((id) => readinessParts(id, r).risk)).toEqual(['Low', 'Medium', 'Not rated', 'Not rated']);
  });

  it('Compliance checks: the same word as the Compliance checks table, and Unknown from an older engine', () => {
    const r = ok(sampleReadiness(IDS, 'ok'));
    expect(IDS.slice(0, 8).map((id) => readinessParts(id, r).status.status)).toEqual([...STANDING_ORDER]);
    const old = ok(sampleReadiness(IDS, 'old'));
    expect(new Set(IDS.map((id) => readinessParts(id, old).status.status))).toEqual(new Set(['unknown']));
    // The older engine's rows still open their review.
    expect(readinessParts(IDS[0], old).reviewHref).toBe('/agents/agent-1?view=review&pack=insurance');
  });

  it('an agent the status read doesn’t hold is Unknown with no review link, and asks for a reread', () => {
    const r = ok(sampleReadiness(IDS, 'new-agent'));
    const p = readinessParts('agent-10', r);
    expect(p.status.status).toBe('unknown');
    expect(p.reviewHref).toBeNull();
    expect(readinessMissingIds(IDS, r)).toHaveLength(1);
    expect(readinessMissingIds(IDS.slice(0, 9), r)).toEqual([]);
    // Nothing to reread for while the status read is failed, loading or off.
    expect(readinessMissingIds(IDS, sampleReadiness(IDS, 'checks-failed'))).toEqual([]);
    expect(readinessMissingIds(IDS, { kind: 'loading' })).toEqual([]);
  });

  it('the preview’s states: no mark for off, Free and a reviewer', () => {
    expect(READY_STATES.filter((s) => sampleReadiness(IDS, s).kind === 'off')).toEqual(['off', 'free', 'reviewer']);
    expect(sampleReadiness(IDS, 'loading').kind).toBe('loading');
  });
});

describe('why a status reads as it does (the popover’s reason)', () => {
  it('is the status’s own reason when it was read', () => {
    const r = ok(sampleReadiness(IDS, 'ok'));
    expect(readinessParts('agent-1', r).why).toBe('1 setting didn’t pass');
  });

  it('says the read failed, or that this agent isn’t in it yet', () => {
    expect(readinessParts('agent-1', ok(sampleReadiness(IDS, 'checks-failed'))).why).toBe(CHECKS_UNREAD);
    expect(readinessParts('agent-10', ok(sampleReadiness(IDS, 'new-agent'))).why).toBe(AGENT_UNREAD);
    expect(readinessParts('agent-10', ok(sampleReadiness(IDS, 'new-agent'))).status.status).toBe('unknown');
  });
});

describe('the Data and Risk link', () => {
  it('opens that page on the agent', () => {
    expect(dataRiskHref('claims-intake')).toBe('/data-risk?agent=claims-intake');
    expect(dataRiskHref('a b')).toBe('/data-risk?agent=a%20b');
  });
});

describe('1,000 agents', () => {
  it('is one pass over each read, looked up by id', () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `agent-${i}`);
    const r = ok(sampleReadiness(ids, 'ok'));
    expect(r.checks !== 'failed' && r.checks.standings.size).toBe(1000);
    expect(readinessParts('agent-999', r).status.status).toBe(STANDING_ORDER[999 % 8]);
  });
});

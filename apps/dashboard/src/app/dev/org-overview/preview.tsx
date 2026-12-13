'use client';

import { OverviewTab } from '@/app/organization/overview/OverviewTab';
import type { OrgTabData } from '@/app/organization/shared';
import { ControlsTab } from '@/app/organization/controls/ControlsTab';
import { RiskTab } from '@/app/organization/risk/RiskTab';
import type { OrgFleetRow } from '@/lib/organizations';
import type { SnapshotControl, SnapshotFleet, SnapshotModel } from '@/lib/org-snapshot';

const m = (provider: string, model: string, calls: number, maker: string, servedFrom: string, servedTag: SnapshotModel['servedTag'] = 'fleet_setting'): SnapshotModel =>
  ({ provider, model, calls, costMicros: calls * 4200, maker, servedFrom, servedTag });
const A = (n: number) => m('anthropic', 'claude-sonnet-5-5', n, 'Anthropic', 'Anthropic API');
const H = (n: number) => m('anthropic', 'claude-haiku-5-5', n, 'Anthropic', 'Anthropic API');
const O = (n: number) => m('openai', 'gpt-5.4', n, 'OpenAI', 'OpenAI API');
const Z = (n: number) => m('azure-openai', 'claims-gpt', n, 'OpenAI', 'Your Azure tenant', 'seen');
const B = (n: number) => m('bedrock', 'claude-haiku-5-5', n, 'Anthropic', 'Your AWS account', 'seen');
const L = (n: number) => m('bedrock-mantle', 'llama-4-scout', n, 'Open source', 'Your AWS account', 'seen');
// Fixed times, so the server and browser renders of the sample match.
const AS_OF = '2026-12-12T12:00:00Z';
const hour = (h: number) => new Date(Date.parse(AS_OF) - h * 3_600_000).toISOString().slice(0, 13) + ':00:00Z';
const c = (ruleType: string, mode: SnapshotControl['mode'], rules: number, blocked = 0, flagged = 0, changed = 0): SnapshotControl => ({ ruleType, mode, rules, blocked, flagged, changed });
const CONTROLS: Record<string, SnapshotControl[]> = {
  'fleet-claims': [c('keyword', 'enforce', 2, 31, 6), c('send_limit', 'watch', 1, 0, 14), c('spend_cap', 'enforce', 1, 4), c('tool_list', 'enforce', 1, 9, 0)],
  'fleet-advice': [c('keyword', 'watch', 3, 0, 22), c('model_route', 'enforce', 1, 0, 0, 380), c('data_deletion', 'enforce', 1, 2, 0)],
  'fleet-ops': [c('spend_cap', 'watch', 1, 0, 3), c('trim_results', 'enforce', 1, 0, 0, 1200)],
};
const PACKS: Record<string, Extract<SnapshotFleet, { exists: true }>['packs']> = {
  'fleet-claims': [{ packId: 'insurance', regulations: [{ id: 'naic', name: 'NAIC AI model bulletin' }, { id: 'co', name: 'Colorado SB21-169' }], notApplying: { letters: ['co'] } }],
  'fleet-advice': [{ packId: 'investment', regulations: [{ id: 'sp', name: 'SEC Regulation S-P' }, { id: 'finra', name: 'FINRA Rule 2210' }], notApplying: {} }],
};
const fleet = (fleetId: string, agents: Array<[string | null, SnapshotModel[], number | null]>): SnapshotFleet => ({
  fleetId, exists: true, truncated: false, agentKey: fleetId === 'fleet-claims' ? 'enforce' : 'off',
  controls: CONTROLS[fleetId] ?? [],
  packs: PACKS[fleetId] ?? [],
  agents: agents.map(([agentId, models, h]) => ({ agentId, models, lastCallHour: h === null ? null : hour(h) })),
});

const DATA: OrgTabData = {
  asOf: AS_OF, unavailable: ['fleet-legacy'], fleet: null,
  fleets: [
    fleet('fleet-claims', [['claims-intake', [A(820), H(400)], 1], ['fraud-screen', [Z(610), O(90)], 2], ['adjuster-notes', [H(300)], 5], ['letters', [B(210)], 30], [null, [H(40)], 3]]),
    fleet('fleet-advice', [['ria-chat', [A(1500), O(300), L(120)], 0], ['portfolio-qa', [O(700)], 4], ['kyc-check', [L(260)], 9], ['idle-helper', [], null]]),
    fleet('fleet-ops', [['ticket-router', [H(2200)], 0], ['summariser', [B(540), H(60)], 2]]),
  ],
  register: [
    { fleetId: 'fleet-claims', agentId: 'claims-intake', status: 'in_use', riskRating: 'high', decisionRole: 'automates', lastTestedOn: '2026-11-30', evidenceCount: 2 },
    { fleetId: 'fleet-claims', agentId: 'fraud-screen', status: 'in_use', riskRating: 'high', decisionRole: 'augments', lastTestedOn: null, evidenceCount: 0 },
    { fleetId: 'fleet-claims', agentId: 'adjuster-notes', status: 'in_use', riskRating: 'low', decisionRole: 'supports', lastTestedOn: '2026-10-02', evidenceCount: 0 },
    { fleetId: 'fleet-claims', agentId: 'letters', status: 'in_use', riskRating: 'medium', decisionRole: 'supports', lastTestedOn: '2026-11-20', evidenceCount: 1 },
    { fleetId: 'fleet-advice', agentId: 'ria-chat', status: 'in_use', riskRating: 'medium', decisionRole: 'augments', lastTestedOn: '2026-07-01', evidenceCount: 1 },
    { fleetId: 'fleet-advice', agentId: 'portfolio-qa', status: 'in_use', riskRating: 'high', decisionRole: 'augments', lastTestedOn: '2026-12-05', evidenceCount: 3 },
    { fleetId: 'fleet-ops', agentId: 'ticket-router', status: 'in_use', riskRating: 'low', decisionRole: 'automates', lastTestedOn: null, evidenceCount: 0 },
  ],
};
const row = (fleetId: string, label: string, ownerUserId: string, ownerEmail: string): OrgFleetRow => ({ fleetId, label, ownerUserId, ownerEmail, exists: true });
const FLEETS = [row('fleet-claims', 'Claims', 'u1', 'you@acme.test'), row('fleet-advice', 'Advice', 'u2', 'ana@acme.test'), row('fleet-ops', 'Operations', 'u3', 'bo@acme.test'), row('fleet-legacy', 'Legacy', 'u3', 'bo@acme.test')];
const now = AS_OF;

/**
 * A larger made-up org for the agent field (`?n=67` or `?n=2000`): every
 * provider, multi-provider agents, unnamed calls, retired and register-only
 * agents, all risk ratings, and calls spread over the window. Seeded, so
 * every render is the same.
 */
function bigOrg(n: number): { data: OrgTabData; fleets: OrgFleetRow[] } {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const NAMES = ['claims-ops', 'service-desk', 'it-platform', 'wealth-advice', 'underwriting', 'finance-ops', 'fraud', 'hr-help', 'legal-review', 'marketing'];
  const WORDS = ['intake', 'triage', 'summary', 'router', 'check', 'notes', 'letters', 'qa', 'search', 'draft', 'review', 'match', 'compare', 'lookup', 'agent'];
  const MAKERS = [A, H, O, Z, B, L];
  const fleetN = n > 600 ? 40 : 6;
  const ids = Array.from({ length: fleetN }, (_, i) => (i < NAMES.length ? NAMES[i] : `fleet-${i + 1}`));
  const agents: Record<string, Array<[string | null, SnapshotModel[], number | null]>> = Object.fromEntries(ids.map((f) => [f, []]));
  const register: OrgTabData['register'] = [];
  for (let i = 0; i < n; i++) {
    const f = ids[Math.floor(rnd() * fleetN)];
    const name = `${WORDS[Math.floor(rnd() * WORDS.length)]}-${WORDS[Math.floor(rnd() * WORDS.length)]}-${i}`;
    const r = rnd();
    const mk = Math.floor(rnd() * 6);
    // A second model from another maker, so no agent lists one model twice (the engine groups by model).
    const models = r < 0.06 ? [] : [MAKERS[mk](Math.floor(50 + rnd() * 4000)), ...(rnd() < 0.2 ? [MAKERS[(mk + 1 + Math.floor(rnd() * 5)) % 6](Math.floor(10 + rnd() * 600))] : [])];
    const h = models.length === 0 ? null : rnd() < 0.5 ? Math.floor(rnd() * 2) : Math.floor(rnd() * 160);
    agents[f].push([i % 23 === 0 ? null : name, models, h]);
    if (i % 23 === 0) continue;
    const k = rnd();
    register.push({ fleetId: f, agentId: name, status: rnd() < 0.04 ? 'retired' : 'in_use', riskRating: k < 0.08 ? 'high' : k < 0.38 ? 'medium' : k < 0.78 ? 'low' : null,
      decisionRole: 'supports', lastTestedOn: rnd() < 0.5 ? '2026-11-30' : '2026-05-01', evidenceCount: rnd() < 0.8 ? 1 : 0 });
  }
  return {
    // Relative to the current hour, so Colour by Activity shows recent calls in the browser.
    data: { asOf: new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString(), unavailable: [], fleet: null, register,
      fleets: ids.map((f) => ({ ...(fleet(f, []) as Extract<SnapshotFleet, { exists: true }>), agents: agents[f].map(([agentId, models, h]) => ({ agentId, models, lastCallHour: h === null ? null : new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - h * 3_600_000).toISOString() })) })) },
    fleets: ids.map((f, i) => row(f, f.replace(/-/g, ' '), i === 0 ? 'u1' : `u${i + 1}`, `owner${i + 1}@acme.test`)),
  };
}

export function OrgOverviewPreview({ theme, tab = 'overview', v2 = true, n = 0 }: { theme?: 'light' | 'dark'; tab?: 'overview' | 'controls' | 'risk'; v2?: boolean; n?: number }) {
  const big = n > 0 ? bigOrg(n) : null;
  return (
    <div className="wr-shell" data-theme={theme} style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--tx)' }}>
    <div style={{ maxWidth: 1440, margin: '0 auto', padding: '24px 24px 80px', background: 'var(--bg)', minHeight: '100vh' }}>
      {tab === 'overview' && (
        <OverviewTab data={big?.data ?? DATA} orgFleets={big?.fleets ?? FLEETS} members={3} windowDays={7} viewerId="u1" consoleMode={false} activeFleet={null} v2={v2}
          audit={[{ id: '1', actorEmail: 'you@acme.test', action: 'member.invite', targetEmail: 'bo@acme.test', details: null, createdAt: now }]} />
      )}
      {tab === 'controls' && <ControlsTab data={DATA} orgFleets={FLEETS} windowDays={7} viewerId="u1" consoleMode={false} activeFleet={null} />}
      {tab === 'risk' && <RiskTab data={DATA} orgFleets={FLEETS} windowDays={7} />}
    </div>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banner, Panel, Toast } from '@whiteroom/ui';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/citadel/PageChrome';
import { ActivityRows } from '@/components/home/ActivityRows';
import { HeldResumeDialog, type HeldBusy, type HeldPhase } from '@/components/agent/HeldResumeDialog';
import { RESUME_APPROVES_HINT } from '@/app/(citadel)/controls/_components/RuleEditor';
import { afterConflict, changedNote, heldBannerLine } from '@/lib/held-reply';
import { fmtTime } from '@/lib/format';
import { latestActivity } from '@/lib/home';
import type { AgentHold, AuditEntry, GovernanceRule, HeldCall, HeldReply } from '@/lib/whiteroom/types';

// /dev/held-call: Hold for approval, every state (spec Rev 7.1 §4), with
// sample data and no engine. ?state=<id> opens that dialog state or toast, so
// each can be opened and screenshotted on its own; the banner lines, activity
// labels and the Controls option's words are always on the page beneath.

const AGENT = 'claims-intake';
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const PAUSE: AgentHold = { state: 'paused', by: 'rule:h1', reason: 'approve_payment is on the list', at: iso(12) };
const STOP: AgentHold = { state: 'stopped', by: 'dashboard', reason: null, at: iso(2) };
const PAY: HeldCall = { id: 'toolu_01', name: 'approve_payment', arguments: JSON.stringify({ claim_id: 'CLM-4471', amount: 1200, currency: 'USD', payee: 'Meridian Auto Body', memo: 'Windshield replacement, invoice 88213' }, null, 2) };
const LONG: HeldCall = { id: 'toolu_02', name: 'approve_payment', arguments: JSON.stringify({ claim_id: 'CLM-4471', lines: Array.from({ length: 12 }, (_, i) => ({ item: `Part ${i + 1}`, amount: 40 + i * 5 })) }, null, 2) };
const held = (calls: HeldCall[], text = 'The estimate matches the invoice, so I’m paying claim CLM-4471 now.'): HeldReply => ({
  approvalId: 'ap_preview', holdVersion: 7, calls, text, replyDigest: `d${calls.length}`, heldAt: iso(12), expiresAt: new Date(Date.now() + 23.8 * 3600_000).toISOString(),
});
const ONE = held([PAY]);
const THREE = held([PAY, { id: 'toolu_03', name: 'send_email', arguments: JSON.stringify({ to: 'claims@meridian.example', subject: 'Payment approved' }, null, 2) }, { id: 'toolu_04', name: 'update_claim', arguments: '{"claim_id":"CLM-4471","status":"paid"}' }]);
const FOLDED = held([LONG]);
const conflict = (reason: 'gone' | 'changed' | 'already_resumed', extra: { why?: string; disposition?: string; resumed?: boolean } = {}) => ({ reason, resumed: false, ...extra });
const plain = (c: ReturnType<typeof conflict>): HeldPhase => { const a = afterConflict(AGENT, c, PAUSE); return { kind: 'plain', note: a.kind === 'plain' ? a.note : '' }; };
const closed = (c: ReturnType<typeof conflict>, hold: AgentHold | null) => { const a = afterConflict(AGENT, c, hold); return a.kind === 'close' ? a.message : ''; };

interface State {
  label: string;
  phase?: HeldPhase;
  busy?: HeldBusy;
  /** A message that closes the dialog: shown as the page's toast. */
  toast?: string;
  /** Once shown: open every folded argument, or the model's text. */
  then?: 'show-all' | 'said';
}
const STATES: Record<string, State> = {
  loading: { label: 'Checking for a held call', phase: { kind: 'loading' }, busy: 'check' },
  'one-call': { label: 'One call', phase: { kind: 'review', held: ONE, note: null } },
  'three-calls': { label: 'Three calls', phase: { kind: 'review', held: THREE, note: null } },
  folded: { label: 'An argument over 20 lines, folded: Approve disabled', phase: { kind: 'review', held: FOLDED, note: null } },
  'folded-open': { label: 'The same after Show all', phase: { kind: 'review', held: FOLDED, note: null }, then: 'show-all' },
  said: { label: 'What the agent said, opened', phase: { kind: 'review', held: ONE, note: null }, then: 'said' },
  'hidden-name': { label: 'A tool name with hidden characters', phase: { kind: 'review', held: held([{ ...PAY, name: 'approve‮_payment', arguments: '{"payee":"Meridian‮ Auto Body"}' }], ''), note: null } },
  'busy-approve': { label: 'Busy: approving', phase: { kind: 'review', held: ONE, note: null }, busy: 'approve' },
  'busy-resume': { label: 'Busy: resuming without it', phase: { kind: 'review', held: ONE, note: null }, busy: 'resume' },
  approved: { label: 'Approve worked', toast: `Approved. ${AGENT} resumed.` },
  'changed-call': { label: '409 changed, why call', phase: { kind: 'review', held: FOLDED, note: changedNote('call') } },
  'changed-rules': { label: '409 changed, why rules, still paused', phase: plain(conflict('changed', { why: 'rules' })) },
  'changed-run': { label: '409 changed, why run, still paused', phase: plain(conflict('changed', { why: 'run' })) },
  'changed-hold': { label: '409 changed, why hold, still paused', phase: plain(conflict('changed', { why: 'hold' })) },
  'already-resumed': { label: '409 already_resumed', toast: closed(conflict('already_resumed'), null) },
  'gone-paused': { label: '409 gone, still paused', phase: plain(conflict('gone')) },
  stopped: { label: '409 gone, stopped', toast: closed(conflict('gone'), STOP) },
  'already-released': { label: '409 gone, not held, the call used', toast: closed(conflict('gone', { disposition: 'used' }), null) },
  withdrawn: { label: '409 changed after the approval committed', toast: closed(conflict('changed', { why: 'after', resumed: true }), null) },
  unavailable: { label: '503 on Approve', phase: { kind: 'review', held: ONE, note: 'Couldn’t approve. Try again.' } },
  'check-failed': { label: 'Couldn’t ask the engine', phase: { kind: 'failed', note: 'Couldn’t check for a held call. Try again.' } },
  'outcome-unknown': { label: '502 outcome_unknown', toast: 'The change may not have been saved.' },
};

const RULE = { id: 'h1', fleetId: 'acme-claims-prod', ruleType: 'tool_list', mode: 'enforce', response: 'pause', appliesTo: 'all', version: 1, params: { blockedTools: ['approve_payment'], resumeApproves: true } } as unknown as GovernanceRule;
const BANNERS = [
  { id: 'banner-kept', label: 'A call is kept', agent: { hold: PAUSE, heldReplies: 'supported' as const, heldReply: { heldAt: iso(12), expiresAt: ONE.expiresAt, approved: false } } },
  { id: 'banner-not-kept', label: 'The rule has the option, nothing was kept', agent: { hold: PAUSE, heldReplies: 'supported' as const, heldReply: null } },
  { id: 'banner-unsupported', label: 'The engine doesn’t report support: today’s banner', agent: { hold: PAUSE } },
];
const EVENTS: AuditEntry[] = ['held_call_claimed', 'held_call_withheld', 'held_call_unused', 'held_call_expired', 'held_call_dropped']
  .map((type, i) => ({ id: `e${i}`, type, timestamp: iso(i * 7 + 1), agentId: AGENT }));

const cap = { fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;

export function HeldCallPreview() {
  // Read after mount, so the server's page and the browser's first render agree.
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { setId(new URLSearchParams(window.location.search).get('state')); }, []);
  const state = id ? STATES[id] : undefined;
  const [toastOpen, setToastOpen] = useState(true);
  useEffect(() => {
    if (!state?.then) return;
    const t = setTimeout(() => {
      if (state.then === 'show-all') document.querySelectorAll<HTMLButtonElement>('dialog[open] .wr-folded button').forEach((b) => b.click());
      else document.querySelector<HTMLDetailsElement>('dialog[open] details')?.setAttribute('open', '');
    }, 50);
    return () => clearTimeout(t);
  }, [state]);
  const close = () => { window.location.search = ''; };

  return (
    <AppShell>
      <PageHeader title="Held call preview" />
      <div style={{ flex: 1, overflow: 'auto', minHeight: 0, display: 'grid', gap: 20, alignContent: 'start', padding: '16px 16px 32px' }}>
        <section id="states" style={{ display: 'grid', gap: 6 }}>
          <div style={cap}>Dialog states and results. Each opens on its own: /dev/held-call?state=&lt;id&gt;</div>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 2 }}>
            {Object.entries(STATES).map(([key, s]) => (
              <li key={key}><a className="wr-link" href={`?state=${key}`} aria-current={key === id || undefined}>{key}</a> <span style={cap}>{s.label}</span></li>
            ))}
          </ul>
        </section>

        {BANNERS.map((b) => (
          <section key={b.id} id={b.id} data-state={b.id} style={{ display: 'grid', gap: 6 }}>
            <div style={cap}>Agent page banner · {b.label}</div>
            <Banner variant="warn" icon="pause">
              {AGENT} was paused at {fmtTime(PAUSE.at)} by a rule. It refuses every call until someone resumes it, even after a restart.{heldBannerLine(b.agent, [RULE])}
            </Banner>
          </section>
        ))}

        <section id="activity" data-state="activity" style={{ display: 'grid', gap: 6 }}>
          <div style={cap}>Recent activity on the agent page</div>
          <Panel title="Recent activity" bodyPadding={0}>
            <ActivityRows rows={latestActivity(EVENTS, 8, Date.now(), { agentShown: true })} empty="Nothing yet for this agent." />
          </Panel>
        </section>

        <section id="controls-option" data-state="controls-option" style={{ display: 'grid', gap: 6 }}>
          <div style={cap}>Controls · the option’s ⓘ text. The checkbox itself, in the rule editor: <Link className="wr-link" href="/dev/controls?state=held">/dev/controls?state=held</Link> (open the approve_payment rule).</div>
          <p id="controls-hint" style={{ margin: 0, maxWidth: 520 }}>{RESUME_APPROVES_HINT}</p>
        </section>
      </div>

      <HeldResumeDialog agentId={AGENT} phase={state?.phase ?? null} busy={state?.busy ?? null} onApprove={() => {}} onResume={() => {}} onRetry={() => {}} onCancel={close} />
      {state?.toast && toastOpen && <Toast message={state.toast} ms={600_000} onClose={() => setToastOpen(false)} />}
    </AppShell>
  );
}

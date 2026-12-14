'use client';

import { AppShell } from '@/components/AppShell';
import { FleetAuthProvider } from '@/hooks/useFleetAuth';
import ControlsPage from '@/app/(citadel)/controls/page';
import type { GovernanceRule } from '@/lib/whiteroom/types';
import { newMarker } from '@/lib/controls-view';
import { OrgBaselineSourceCtx, type OrgBaselineSource, type OrgBaselineView } from '@/lib/org-baseline-source';
import { OrgBaselineNoticeFor } from '@/lib/org-notice-context';

// The engine and session, stood in for in the browser (installed before the
// page's first request). Shaped like the demo fleet in the mockup: one rule
// blocking, two overlapping spend caps, two identical loop breakers, an
// allowlist missing a model one agent uses, a Keywords rule (with a marker) for one agent,
// and a Tool list with nothing picked. ?state=empty (no rules), ?state=fail
// (the rules can't be read) and ?state=loading show the other states;
// ?state=unknown adds a rule of a type this build doesn't know.
// Where tools can send data (send_limit): ?state=send adds one in Watch with
// a Seen list (reserved and cleaned rows among them) and one in Enforce with
// an empty list and a tool that sends no domain; ?state=send-cap fills Seen
// to its 500 cap; ?state=send-hidden is a reader without the dashboard's
// secret (domainCount, no Seen list); ?state=send-old is an engine that
// doesn't take send_limit (Add a rule leaves it out).
// Outside content, then send data (outside_then_send): ?state=flow adds one in
// Watch for all agents, one alerting in Enforce for support-triage, and one
// with no send tools (Not set up); ?state=flow-old is an engine that doesn't
// take outside_then_send (Add a rule leaves it out).
// Data deletion (data_deletion): ?state=deletion adds one in Watch for all
// agents, one blocking in Enforce for ops-scheduler, and one with no tools
// (Not set up); ?state=deletion-old is an engine that doesn't take it.
// Procedure rules (step_order, arg_limit): ?state=procedure adds a Require a
// step first in Watch, a Limit a tool's values max in Enforce, a one_of list
// and one with no tool (Not set up); ?state=procedure-hidden is a reader
// without the dashboard's secret (valueCount); ?state=procedure-old is an
// engine that doesn't take them (Add a rule leaves them out).
// Hold for approval: ?state=held adds a Tool list rule on Enforce · Pause the
// agent with "Resume can approve the held call" ticked, on an engine that
// reports support (the checkbox shows only then).
// Repeated blocks (block_streak) and Old tool results (trim_results) are always
// there: one pausing in Watch, one trimming in Enforce for market-researcher.
// Fleet settings (polish spec 5.1): One key per agent is in Watch and not ready
// for Enforce; ?key=off | ready | enforce | clean (every call on its own key) |
// unrecorded | nocounts | signature | many (the list cut short) | old (an engine
// without readiness) | none (outside the rule: no row) show its other states,
// and ?key=refuse makes Mark retired fail. Model routing is Off with a plan;
// ?route=mixed puts two routing rules in different modes, ?route=watch one in
// Watch with an agent still to add, ?route=noplan sends no plan and ?route=none
// is an engine without routing. ?state=long adds rules with long lists, and
// Recent changes always has three changes in a row to one rule.
// Org baseline rules (spec §3.3): ?org=on adds the five rules an organization
// (Northwind Mutual) sets, locked, with its one-time notice; the fleet's own
// $80 cap sits beside the org's $60 one (?org=lower: its own is $40), and
// ?org=off is the flag off with the same rules: still locked, nothing asked, no org named.
const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const state = query?.get('state') ?? null;
const keyState = query?.get('key') ?? null;
const routeState = query?.get('route') ?? null;
const orgState = query?.get('org') ?? null;
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const base = { fleetId: 'acme-claims-prod', changedBy: 'preview', changedAt: day(2) };
let version = 1;
let rules: GovernanceRule[] = state === 'empty' ? [] : [
  { ...base, id: 'r1', version: 1, ruleType: 'loop_breaker', mode: 'enforce', response: 'block', appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } },
  { ...base, id: 'r4', version: 1, ruleType: 'spend_cap', mode: 'watch', response: 'block', appliesTo: 'all', params: { dailyCap: 190, scope: 'day', unit: 'dollars' } },
  { ...base, id: 'r3', version: 1, ruleType: 'spend_cap', mode: 'watch', response: 'block', appliesTo: 'all', params: { dailyCap: 200, scope: 'day', unit: 'dollars' } },
  { ...base, id: 'r8', version: 1, ruleType: 'spend_cap', mode: 'watch', response: 'block', appliesTo: 'all', params: { dailyCap: 50000, scope: 'run', unit: 'tokens' } },
  { ...base, id: 'r2', version: 1, ruleType: 'model_allowlist', mode: 'watch', response: 'block', appliesTo: 'all', params: { allowedModels: ['claude-haiku-4-5'] } },
  { ...base, id: 'r9', version: 1, ruleType: 'loop_breaker', mode: 'watch', response: 'block', appliesTo: 'all', params: { threshold: 5, scope: 'run', ignoreTools: [] } },
  { ...base, id: 'r10', version: 1, ruleType: 'loop_breaker', mode: 'watch', response: 'block', appliesTo: 'all', params: { threshold: 5, scope: 'run', ignoreTools: [] } },
  { ...base, id: 'r5', version: 1, ruleType: 'keyword', mode: 'watch', response: 'block', appliesTo: ['lead-agent'], params: { keywords: ['password', newMarker()], where: 'incoming', wholeWord: true } },
  { ...base, id: 'r6', version: 1, ruleType: 'call_rate', mode: 'off', response: 'block', appliesTo: ['lead-agent'], params: { maxCalls: 60 } },
  { ...base, id: 'r7', version: 1, ruleType: 'tool_list', mode: 'off', response: 'block', appliesTo: 'all', params: { blockedTools: [] } },
  { ...base, id: 'b1', version: 1, ruleType: 'block_streak', mode: 'watch', response: 'pause', appliesTo: 'all', params: { threshold: 3 } },
  { ...base, id: 't1', version: 1, ruleType: 'trim_results', mode: 'enforce', response: 'notify', appliesTo: ['market-researcher'], params: { keepRecent: 5, minTokens: 50_000 } },
  ...(state?.startsWith('send') ? sendRules() : []),
  ...(state === 'flow' ? flowRules() : []),
  ...(state === 'deletion' ? deletionRules() : []),
  ...(state?.startsWith('procedure') && state !== 'procedure-old' ? procedureRules() : []),
  // Hold for approval: a Tool list rule on Enforce · Pause the agent, on a fleet whose engine supports keeping the held call.
  ...(state === 'held' ? [{ ...base, id: 'h1', version: 1, ruleType: 'tool_list', mode: 'enforce', response: 'pause', appliesTo: 'all', params: { blockedTools: ['approve_payment'], resumeApproves: true } } as GovernanceRule] : []),
  ...(state === 'long' ? longRules() : []),
  ...(routeState === 'mixed' || routeState === 'watch' ? routeRules() : []),
  ...(orgState ? orgRules() : []),
  ...(state === 'unknown' ? [{ ...base, id: 'r12', version: 1, ruleType: 'made_up_type', mode: 'enforce', response: 'block', appliesTo: 'all', params: {} } as unknown as GovernanceRule] : []),
];
function orgRules(): GovernanceRule[] {
  const org = { ...base, changedBy: 'user:admin1', changedAt: day(0) };
  return [
    { ...org, id: 'o1', orgRuleId: 'or-allow', version: 1, ruleType: 'model_allowlist', mode: 'watch', response: 'block', appliesTo: 'all', params: { allowedModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'gpt-5-mini', 'gpt-4.1', 'prod-gpt4o', 'llama-3.3-70b'] } },
    { ...org, id: 'o2', orgRuleId: 'or-cap', version: 2, ruleType: 'spend_cap', mode: 'enforce', response: 'block', appliesTo: 'all', params: { dailyCap: 60, scope: 'day', unit: 'dollars' } },
    { ...org, id: 'o3', orgRuleId: 'or-kw', version: 1, ruleType: 'keyword', mode: 'watch', response: 'block', alsoNotify: true, appliesTo: 'all', params: { keywords: ['Project Falcon', 'Harbor deal', 'wrmk3fa9c1e07d2b84aa'], where: 'incoming', wholeWord: true } },
    { ...org, id: 'o4', orgRuleId: 'or-loop', version: 1, ruleType: 'loop_breaker', mode: 'watch', response: 'block', appliesTo: 'all', params: { threshold: 5, scope: 'run', ignoreTools: [] } },
    { ...org, id: 'o5', orgRuleId: 'or-streak', version: 1, ruleType: 'block_streak', mode: 'watch', response: 'pause', appliesTo: 'all', params: { threshold: 3 } },
    { ...base, id: 'c1', version: 1, ruleType: 'spend_cap', mode: 'enforce', response: 'block', appliesTo: 'all', params: { dailyCap: orgState === 'lower' ? 40 : 80, scope: 'day', unit: 'dollars' } },
  ];
}
function longRules(): GovernanceRule[] {
  return [
    { ...base, id: 'l1', version: 1, ruleType: 'model_allowlist', mode: 'enforce', response: 'block', appliesTo: ['code-reviewer'], params: { allowedModels: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-sonnet-4-6', 'claude-opus-4-5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano'] } },
    { ...base, id: 'l2', version: 1, ruleType: 'tool_list', mode: 'watch', response: 'block', appliesTo: 'all', params: { blockedTools: ['delete_attachment', 'delete_claim', 'drop_table', 'purge_archive', 'remove_customer', 'truncate_log', 'wipe_cache', 'erase_backup'] } },
    { ...base, id: 'l3', version: 1, ruleType: 'tool_list', mode: 'watch', response: 'block', appliesTo: 'all', params: { blockedTools: ['delete_every_record_in_the_archive_store_without_asking_first'] } },
  ];
}
function routeRules(): GovernanceRule[] {
  const route = (id: string, mode: GovernanceRule['mode'], agents: string[]) => ({ ...base, id, version: 1, ruleType: 'model_route', mode, response: 'notify', appliesTo: agents, params: { ladder: ['claude-sonnet-4-6', 'claude-haiku-4-5'], carefulTools: [] } }) as GovernanceRule;
  return routeState === 'mixed' ? [route('m1', 'watch', ['lead-agent']), route('m2', 'enforce', ['support-triage'])] : [route('m1', 'watch', ['lead-agent'])];
}
function sendRules(): GovernanceRule[] {
  const hidden = state === 'send-hidden';
  return [
    { ...base, id: 's1', version: 1, ruleType: 'send_limit', mode: 'watch', response: 'notify', appliesTo: 'all',
      params: hidden ? { tools: ['send_email', 'http_request'], domains: [], domainCount: 3 } : { tools: ['send_email', 'http_request'], domains: ['acme.com'] } },
    ...(hidden ? [] : [{ ...base, id: 's2', version: 1, ruleType: 'send_limit', mode: 'enforce', response: 'block', appliesTo: ['support-triage'],
      params: { tools: ['post_message', 'send_email'], domains: [] } } as GovernanceRule]),
  ];
}
function flowRules(): GovernanceRule[] {
  return [
    { ...base, id: 'f1', version: 1, ruleType: 'outside_then_send', mode: 'watch', response: 'notify', appliesTo: 'all',
      params: { readTools: ['web_fetch', 'read_inbox'], sendTools: ['send_email', 'post_message', 'http_request'] } },
    { ...base, id: 'f2', version: 1, ruleType: 'outside_then_send', mode: 'enforce', response: 'notify', appliesTo: ['support-triage'],
      params: { readTools: ['read_inbox'], sendTools: ['send_email'] } },
    { ...base, id: 'f3', version: 1, ruleType: 'outside_then_send', mode: 'watch', response: 'notify', appliesTo: ['ops-scheduler'],
      params: { readTools: ['web_fetch'], sendTools: [] } },
  ];
}
function deletionRules(): GovernanceRule[] {
  return [
    { ...base, id: 'd1', version: 1, ruleType: 'data_deletion', mode: 'watch', response: 'block', appliesTo: 'all', params: { commandTools: ['run_sql'] } },
    { ...base, id: 'd2', version: 1, ruleType: 'data_deletion', mode: 'enforce', response: 'block', appliesTo: ['ops-scheduler'], params: { commandTools: ['bash', 'psql_exec'] } },
    { ...base, id: 'd3', version: 1, ruleType: 'data_deletion', mode: 'watch', response: 'block', appliesTo: ['code-reviewer'], params: { commandTools: [] } },
  ];
}
function procedureRules(): GovernanceRule[] {
  const hidden = state === 'procedure-hidden';
  return [
    { ...base, id: 'p1', version: 1, ruleType: 'step_order', mode: 'watch', response: 'block', appliesTo: 'all', params: { tools: ['approve_payment'], after: ['verify_identity'] } },
    { ...base, id: 'p2', version: 1, ruleType: 'arg_limit', mode: 'enforce', response: 'block', appliesTo: ['invoice-reconciler'], params: { tool: 'issue_refund', field: 'amount', check: 'max', value: 500 } },
    { ...base, id: 'p3', version: 1, ruleType: 'arg_limit', mode: 'watch', response: 'notify', appliesTo: 'all',
      params: hidden ? { tool: 'set_region', field: 'region', check: 'one_of', value: [], valueCount: 3 } : { tool: 'set_region', field: 'region', check: 'one_of', value: ['us-east', 'us-west', 'eu-central'] } },
    { ...base, id: 'p4', version: 1, ruleType: 'arg_limit', mode: 'watch', response: 'block', appliesTo: ['code-reviewer'], params: { tool: '', field: '', check: 'max', value: 0 } },
  ];
}
const SEEN: Record<string, { tool: string; domain: string; agentId: string; firstSeen: string; canAdd?: boolean }[]> = {
  s1: state === 'send-cap'
    ? Array.from({ length: 500 }, (_, i) => ({ tool: 'http_request', domain: `vendor-${String(i + 1).padStart(3, '0')}.com`, agentId: 'support-triage', firstSeen: day(1 + (i % 9)) }))
    : [
      { tool: 'send_email', domain: 'gmail.com', agentId: 'support-triage', firstSeen: day(3) },
      { tool: 'http_request', domain: 'sendgrid.net', agentId: 'support-triage', firstSeen: day(5) },
      { tool: 'http_request', domain: '(unreadable)', agentId: 'ops-scheduler', firstSeen: day(4) },
      { tool: 'send_email', domain: 'mail-[removed].example', agentId: 'support-triage', firstSeen: day(2), canAdd: false },
    ],
  s2: [{ tool: 'post_message', domain: '(none)', agentId: 'support-triage', firstSeen: day(1) }],
};
const RULE_TYPES = ['spend_cap', 'loop_breaker', 'model_allowlist', 'tool_list', 'call_rate', 'keyword', ...(state === 'send-old' ? [] : ['send_limit']), ...(state === 'flow-old' ? [] : ['outside_then_send']), 'block_streak', 'trim_results', 'model_route', ...(state === 'deletion-old' ? [] : ['data_deletion']), ...(state === 'procedure-old' ? [] : ['step_order', 'arg_limit'])];
const AGENTS = ['code-reviewer', 'contract-summarizer', 'invoice-reconciler', 'lead-agent', 'market-researcher', 'ops-scheduler', 'support-triage'];
const capSnap = (dailyCap: number, mode = 'watch') => ({ mode, response: 'block', alsoNotify: false, appliesTo: 'all', params: { dailyCap, scope: 'day', unit: 'dollars' } });
const orgHistory = orgState ? [
  { id: 'oh2', ruleId: 'o2', ruleType: 'spend_cap', description: 'Watch → Enforce', by: 'user:admin1', time: new Date(Date.now() - 5 * 60_000).toISOString(),
    before: { ...capSnap(60), appliesTo: 'all' }, after: { ...capSnap(60, 'enforce'), appliesTo: 'all' } },
  ...['o1', 'o2', 'o3', 'o4', 'o5'].map((id, i) => ({ id: `oa${i}`, ruleId: id, ruleType: ['model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak'][i], description: `Added ${['Model allowlist', 'Spend cap', 'Keywords', 'Loop breaker', 'Repeated blocks'][i]} rule set by the organization`, by: 'user:admin1', time: new Date(Date.now() - (8 + i) * 60_000).toISOString(), before: null, after: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: {} } })),
] : [];
const history = state === 'empty' ? [] : [
  ...orgHistory,
  // Three changes in a row to one rule: Recent changes shows the newest, then "2 earlier changes to Spend cap".
  { id: 'h8', ruleId: 'r4', ruleType: 'spend_cap', description: 'Settings updated', by: 'user:u1', time: new Date(Date.now() - 10 * 60_000).toISOString(), before: capSnap(180), after: capSnap(190) },
  { id: 'h7', ruleId: 'r4', ruleType: 'spend_cap', description: 'Settings updated', by: 'user:u1', time: new Date(Date.now() - 20 * 60_000).toISOString(), before: capSnap(150), after: capSnap(180) },
  { id: 'h6', ruleId: 'r4', ruleType: 'spend_cap', description: 'Off → Watch', by: 'user:u1', time: new Date(Date.now() - 30 * 60_000).toISOString(), before: capSnap(150, 'off'), after: capSnap(150) },
  { id: 'h5', ruleId: 'r10', ruleType: 'loop_breaker', description: 'Added new Loop breaker rule', by: 'user:u1', time: new Date(Date.now() - 40 * 60_000).toISOString() },
  { id: 'h1', ruleId: 'r1', ruleType: 'loop_breaker', description: 'Off → Enforce', by: 'user:u1', time: day(1),
    before: { mode: 'off', response: 'block', alsoNotify: false, appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } },
    after: { mode: 'enforce', response: 'block', alsoNotify: false, appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } } },
  { id: 'h2', ruleId: 'r3', ruleType: 'spend_cap', description: 'Settings updated', by: 'user:u1', time: day(2),
    before: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { dailyCap: 250, scope: 'day', unit: 'dollars' } },
    after: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { dailyCap: 200, scope: 'day', unit: 'dollars' } } },
  { id: 'h4', ruleId: 'r11', ruleType: 'spend_cap', description: 'Removed Spend cap rule', by: 'user:u1', time: day(3),
    before: { mode: 'enforce', response: 'block', alsoNotify: false, appliesTo: ['code-reviewer'], params: { dailyCap: 20, scope: 'day', unit: 'dollars' } }, after: null },
  { id: 'h3', ruleId: 'r5', ruleType: 'keyword', description: 'Added new Keywords rule', by: 'user:u1', time: day(3) },
];
const counts = (n: Partial<Record<'blocked' | 'paused' | 'stopped' | 'toldYou' | 'wouldAct' | 'trimmed', number>>) => ({ blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0, ...n });

// What Model routing can do for the sample fleet, as the engine's routePlan.
const ROUTE_PLAN = {
  pairs: [{ requested: 'claude-sonnet-4-6', target: 'claude-haiku-4-5', agents: ['lead-agent', 'code-reviewer', 'contract-summarizer'] }, { requested: 'gpt-5.4', target: 'gpt-5.4-mini', agents: ['invoice-reconciler'] }],
  noCheaper: [{ agentId: 'market-researcher', model: 'claude-haiku-4-5' }, { agentId: 'support-triage', model: 'claude-haiku-4-5' }], paired: [], idle: ['ops-scheduler'],
};
// One key per agent: its mode and counts, and what keeps Enforce closed. Changed in memory by the switch and by Mark retired.
let keyMode: 'off' | 'watch' | 'enforce' = keyState === 'off' ? 'off' : keyState === 'enforce' ? 'enforce' : 'watch';
let notSeen = ['ops-scheduler', 'contract-summarizer'];
let retired = [{ agentId: 'old-importer', retiredAt: day(20), retiredBy: 'dashboard' }];
function keyRule(): unknown {
  if (keyState === 'none') return { applies: false, mode: 'off', since: null, summary: null };
  const unbound = (agentId: string, calls: number, credential: string) => ({ agentId, boundCalls: 0, unboundCalls: calls, unboundCredentials: [credential], lastUnboundAt: day(1) });
  const agents = keyState === 'clean' ? [] : keyState === 'many'
    ? Array.from({ length: 8 }, (_, i) => unbound(`batch-worker-${i + 1}`, 90 - i * 9, 'fleet_key'))
    : [unbound('lead-agent', 179, 'fleet_key'), unbound('support-triage', 111, 'fleet_key'), unbound('code-reviewer', 92, 'none')];
  const calls = agents.reduce((n, a) => n + a.unboundCalls, 0);
  const summary = keyState === 'nocounts' ? null : {
    from: day(7), to: day(0), recorded: keyState !== 'unrecorded', unboundCalls: calls,
    byCredential: { fleet_key: agents.filter((a) => a.unboundCredentials[0] === 'fleet_key').reduce((n, a) => n + a.unboundCalls, 0), none: keyState === 'clean' || keyState === 'many' ? 0 : 92, session: 0, not_recorded: 0, ...(keyState === 'signature' && { signature_invalid: 5 }) },
    ...(keyState === 'signature' && { signatureIssues: { clock: 3, mismatch: 2 } }),
    agents, truncated: keyState === 'many',
  };
  return { applies: true, mode: keyMode, since: keyMode === 'off' ? null : day(5), summary };
}
function keyReadiness(): unknown {
  if (keyState === 'old') throw new Error('Unknown action');
  const ready = keyState === 'ready' || keyState === 'clean';
  return { ready, mode: keyMode, from: day(7), to: day(0), observationDays: 7, agents: [], retired, truncated: false, token: 'preview',
    blockers: ready ? [] : [...(keyMode === 'off' ? [{ kind: 'not_watching' }] : [{ kind: 'watch_too_short', readyAt: new Date(Date.now() + 2 * 86_400_000).toISOString() }]), { kind: 'unbound_calls', calls: 382 }, { kind: 'agents_not_seen', agentIds: notSeen }] };
}

function engine(body: Record<string, unknown>): unknown {
  switch (body.action) {
    case 'governance_list': if (state === 'fail') throw new Error('down'); return { fleetId: base.fleetId, rules, history, agents: AGENTS, govV1: true, ruleTypes: routeState === 'none' ? RULE_TYPES.filter((t) => t !== 'model_route') : RULE_TYPES, routeEnforce: true, ...(routeState !== 'noplan' && routeState !== 'none' && { routePlan: ROUTE_PLAN }), ...(state === 'held' && { heldReplies: 'supported' }) };
    case 'agent_key_rule_get': return keyRule();
    case 'agent_names_get': return { names: { 'lead-agent': 'Lead agent', 'support-triage': 'Support triage' } };
    case 'agent_key_readiness': return keyReadiness();
    case 'agent_key_rule_set': keyMode = body.mode as typeof keyMode; return { success: true };
    case 'agent_retire': {
      if (keyState === 'refuse') throw new Error('refused');
      const id = String(body.agent_id);
      if (body.retired) { notSeen = notSeen.filter((a) => a !== id); retired = [...retired, { agentId: id, retiredAt: day(0), retiredBy: 'dashboard' }]; }
      else retired = retired.filter((a) => a.agentId !== id);
      return { success: true };
    }
    case 'governance_create_rule': {
      const type = body.rule_type as GovernanceRule['ruleType'];
      const defaults: Record<string, GovernanceRule['params']> = {
        spend_cap: { dailyCap: 50, scope: 'day', unit: 'dollars' }, loop_breaker: { threshold: 100, scope: 'run', ignoreTools: [] },
        model_allowlist: { allowedModels: [] }, tool_list: { blockedTools: [] }, call_rate: { maxCalls: 60 }, keyword: { keywords: [], where: 'incoming', wholeWord: true },
        send_limit: { tools: [], domains: [] }, outside_then_send: { readTools: [], sendTools: [] },
        block_streak: { threshold: 3 }, trim_results: { keepRecent: 5, minTokens: 50_000 }, data_deletion: { commandTools: [] },
        model_route: { ladder: [] }, step_order: { tools: [], after: [] }, arg_limit: { tool: '', field: '', check: 'max', value: 0 },
      };
      const rule = { ...base, changedAt: new Date().toISOString(), id: `n${++version}`, version: 1, ruleType: type, mode: 'watch', response: (body.response as GovernanceRule['response']) ?? (type === 'outside_then_send' ? 'notify' : 'block'), appliesTo: (body.applies_to as GovernanceRule['appliesTo']) ?? 'all', params: (body.params as GovernanceRule['params']) ?? defaults[type] } as GovernanceRule;
      rules = [...rules, rule];
      return { rule };
    }
    case 'governance_update_rule': {
      const prev = rules.find((r) => r.id === body.rule_id)!;
      const next = { ...prev, version: prev.version + 1, changedAt: new Date().toISOString(),
        ...(body.mode !== undefined && { mode: body.mode }), ...(body.response !== undefined && { response: body.response }),
        ...(body.also_notify !== undefined && { alsoNotify: body.also_notify }), ...(body.params !== undefined && { params: body.params }),
        ...(body.applies_to !== undefined && { appliesTo: body.applies_to }) } as GovernanceRule;
      rules = rules.map((r) => (r.id === prev.id ? next : r));
      return { rule: next };
    }
    case 'governance_delete_rule': rules = rules.filter((r) => r.id !== body.rule_id); return { success: true };
    // The fleet's own tools for the pickers; with ?state=empty the read fails, as on an older engine.
    case 'send_seen_list': if (state === 'send-hidden') throw new Error('Only this fleet’s owner can read this.');
      return { ruleId: body.rule_id, rows: SEEN[String(body.rule_id)] ?? [], full: state === 'send-cap' && body.rule_id === 's1' };
    case 'tools_seen': if (state === 'empty') throw new Error('Unknown action'); return { tools: ['search_claims', 'update_claim', 'delete_attachment', 'send_email', 'read_file', ...(state?.startsWith('deletion') ? ['run_sql', 'bash', 'psql_exec', 'db_query', 'shell_exec', 'terminal', 'cmd_runner', 'exec_command'] : []), ...(state?.startsWith('send') || state?.startsWith('flow') ? ['post_message', 'http_request'] : []), ...(state?.startsWith('flow') ? ['web_fetch', 'read_inbox'] : [])] };
    case 'rule_would_act': return { fleetId: base.fleetId, ruleId: body.rule_id, byAgent: body.rule_id === 'r2' ? { 'code-reviewer': 44 } : {}, unversioned: false, since: day(4) };
    // Sample counts: the allowlist caught 60 calls from code-reviewer; one loop breaker caught 12 from lead-agent.
    case 'rule_actions': return { fleetId: base.fleetId, totals: counts({ wouldAct: 72, trimmed: 38 }), byAgent: { 'code-reviewer': counts({ wouldAct: 60 }), 'lead-agent': counts({ wouldAct: 12 }), 'market-researcher': counts({ trimmed: 38 }) },
      byRule: { model_allowlist: counts({ wouldAct: 60 }), loop_breaker: counts({ wouldAct: 12 }), trim_results: counts({ trimmed: 38 }) }, byRuleId: { r2: counts({ wouldAct: 60 }), r9: counts({ wouldAct: 12 }), t1: counts({ trimmed: 38 }) } };
    case 'performance_agent': return { fleetId: base.fleetId, agentId: body.agent_id, hourly: [{ hour: day(10), calls: 60, costMicros: 31_000_000 }], totals: { calls: body.agent_id === 'code-reviewer' ? 44 : 120, costMicros: 31_000_000, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, errorRate: 0, avgLatencyMs: null } };
    case 'audit_integrity': return { fleetId: base.fleetId, mode: 'sequenced', headSeq: 2045, verifiedThroughSeq: 2045, verifiedAt: new Date().toISOString(), prunedBeforeTracking: true, legacyEvents: 0, gaps: { count: 0, recent: [] }, anchoring: { enabled: false } };
    case 'verify_audit': return { valid: true, eventsVerified: 2045, message: 'ok' };
    case 'alerts_get': return { fleetId: base.fleetId, slack: { ending: 'mnop' }, teams: null };
    case 'performance_index': return { summary: { models: [{ model: 'claude-haiku-4-5', calls: 400 }, { model: 'claude-sonnet-4-5', calls: 60 }] } };
    case 'performance_fleet_hourly': return { hourly: [] };
    default: return {};
  }
}

if (typeof window !== 'undefined' && !(window as { __controlsPreview?: boolean }).__controlsPreview) {
  (window as { __controlsPreview?: boolean }).__controlsPreview = true;
  const real = window.fetch.bind(window);
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/fleet/session')) return json({ fleetId: base.fleetId });
    if (url.includes('/api/fleet/control-actions')) return json({ actions: [{ userId: 'u1', by: 'R Haque', action: 'rule', ruleId: null, agentId: null, at: day(0) },
      ...(orgState ? ['o1', 'o2', 'o3', 'o4', 'o5'].map((ruleId) => ({ userId: 'admin1', by: 'Priya Shah', action: 'org_rules_sync', ruleId, agentId: null, at: day(0) })) : [])] });
    if (url.includes('/api/fleet/engine')) {
      await new Promise((r) => setTimeout(r, state === 'loading' ? 600_000 : 150));
      try { return json(engine(JSON.parse(String(init?.body ?? '{}')))); } catch { return json({ error: 'down' }, 500); }
    }
    return real(input, init);
  };
}

// The org baseline's server reads, stood in: on with ?org=on or ?org=lower, the flag off with ?org=off.
let noticeShown = true;
const ORG_SOURCE: OrgBaselineSource = {
  view: async (): Promise<OrgBaselineView> => (orgState && orgState !== 'off' ? { on: true, orgName: 'Northwind Mutual', labels: { admin1: 'Priya Shah (org admin)' } } : { on: false, orgName: null, labels: {} }),
  readNotice: async () => (orgState && orgState !== 'off' && noticeShown ? { orgName: 'Northwind Mutual', rules: 5 } : 'none'),
  dismissNotice: async () => { noticeShown = false; return true; },
};

export function ControlsPreview() {
  return (
    <OrgBaselineSourceCtx.Provider value={ORG_SOURCE}>
      <OrgBaselineNoticeFor.Provider value={orgState && orgState !== 'off' ? 'preview-user' : null}>
        <FleetAuthProvider><AppShell><ControlsPage /></AppShell></FleetAuthProvider>
      </OrgBaselineNoticeFor.Provider>
    </OrgBaselineSourceCtx.Provider>
  );
}

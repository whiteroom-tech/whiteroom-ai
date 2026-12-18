// The engine actions that are the fleet owner's in the dashboard (owner check
// in control-auth.ts, which adds the dashboard's service credential). Shared
// by the BFF's check and the browser, which sends these through the BFF.
//
// Two layers, on purpose:
// - DASHBOARD_ONLY_ACTIONS, a key for one agent and a key on the engine's
//   cloud identity: the engine itself refuses these to a bare fleet key.
// - Removing an ordinary provider key: owner-only here, among the people
//   signed in to the dashboard. The engine still takes it from the fleet's
//   own credential, which is how the CLI and scripts manage keys (decided
//   Dec 8, 2026: the direct path stays). So this is a dashboard rule about
//   teammates, not a guarantee about every holder of the fleet's credential.
// No server-only imports here.

/**
 * Engine actions that change what an agent may do (rules) or whether it works
 * (pause / resume). The engine accepts them only with the dashboard's service
 * secret (Governance Loop spec Rev 9, R1), so a fleet key on its own — which
 * every agent holds — can't remove an agent's controls or wake it up.
 *
 * Keep in step with DASHBOARD_ONLY_ACTIONS in the engine's routes/white-room.ts.
 */
export const DASHBOARD_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  'governance_create_rule', 'governance_update_rule', 'governance_delete_rule',
  'pause_agent', 'resume_agent', 'stop_agent',
  // Removing an agent is an owner's call too.
  'deregister_agent',
  'alerts_get', 'alerts_set_slack', 'alerts_set_teams', 'alerts_test', 'alerts_set_health',
  // Snooze, dismiss and mark fixed, for every recommendation (one action
  // serves them all), and health history: the owner's (Agent Health D6). A
  // teammate or an agent holding the fleet key is refused; Performance shows
  // the refusal's own words.
  'performance_feedback', 'health_history',
  'fleet_data_settings_get', 'fleet_data_settings_set',
  'goal_get', 'goal_set_owner', 'agent_new_run',
  'compression_mode_set', 'compression_preview',
  // Credentials (P0 #1): a rebind revokes everyone else's access and a
  // Bedrock mapping lets an AWS account spend as the fleet, so only its owner.
  'rebind_fleet_key', 'rotate_proxy_keys', 'store_bedrock_role', 'delete_bedrock_role',
  // An agent's budget is its owner's to set, not the agent's.
  'agent_budget_set',
  // A gateway signing key decides which agent names count as signed (signed
  // agent names): only the owner adds or revokes one.
  'gateway_key_add', 'gateway_key_revoke',
  // A sandbox test's tool policy: the agent under test mustn't switch it off.
  'create_policy', 'set_policy_mode',
  // Purge zeroes every agent's spend, loop and rate counters (security fixes S6).
  'purge_fleet',
  // The tool names the fleet's agents call, for the Controls pickers: the owner's to read.
  'tools_seen',
  // Where a Where tools can send data rule's tools sent, for its Seen list (DLP spec 5.5): the owner's too.
  'send_seen_list',
  // Renaming an agent, switching "One key per agent" and marking an agent retired: the owner's (gap-closing spec 0.1).
  'agent_rename', 'agent_key_rule_set', 'agent_retire', 'replay_start',
  // Industry checks (build spec Rev 9): an agent holding the fleet key mustn't
  // untag a tool, turn a pack off, or read the detailed status.
  'packs_get', 'pack_set', 'pack_lines_set', 'tool_tags_get', 'tool_tags_set', 'pack_status',
  // Reviews and sign-off (build spec Rev 10, Phase 2): the owner's, and the
  // fleet's reviewers' for the reads and sign-off (REVIEWER_ACTIONS).
  'reviews_list', 'review_get', 'review_signoff', 'review_create', 'review_link',
  // One agent's footprint names the places its tools sent to: the owner's, and a reviewer's for a linked review's agent.
  'agent_footprint',
  // The same for a page of agents in one call (Data and Risk): the owner's only. Not a reviewer action.
  'agent_footprints',
  // The agent register's hash, recorded in the audit trail on each save (Phase 4): the owner's.
  'agent_register_noted',
  // The signed exam export (Phase 4, P4-2): the owner's only. A reviewer reads the register instead.
  'pack_export',
  // Compliance events on Audit trail (Rev 8, section 6): the owner's only. Not a reviewer action.
  'compliance_events',
  // Hold for approval: reading the call a rule's Pause kept, and approving it, are the owner's only. Not reviewer actions.
  'held_reply_get', 'held_reply_approve',
  // Job roles (job roles spec 3.2): making, renaming and deleting one, and moving an agent between them, change which rules cover it.
  'role_create', 'role_update', 'role_delete', 'role_assign',
  // Where an agent operates (regulations by agent spec, section 4): the owner's to read and set. Not reviewer actions.
  'agent_jurisdictions_get', 'agent_jurisdictions_set',
  // Which agent called on which provider key (Fleet key's Keys and agents): the owner's to read. Not a reviewer action.
  'key_usage',
  // Evidence for a framework (SOC 2 evidence spec Rev 1.4.1): the owner's, and a reviewer's for the read and the decision (REVIEWER_ACTIONS).
  'evidence_get', 'evidence_scope_save', 'evidence_control_save', 'evidence_review', 'evidence_export',
]);

/**
 * The dashboard-only actions a fleet's reviewer may also send (N7): read the
 * reviews, the industry checks and a reviewed agent's footprint (the engine
 * wants the id of a review linked to that agent), sign off as themselves, and read a
 * framework's evidence and accept or return a request in it. Nothing that
 * changes a rule, tag, key, review, scope or control. The BFF and the server actions allow a
 * reviewer these and nothing else, for the fleets they review.
 */
export const REVIEWER_ACTIONS: ReadonlySet<string> = new Set(['reviews_list', 'review_get', 'review_signoff', 'pack_status', 'agent_footprint', 'evidence_get', 'evidence_review']);

/**
 * Providers whose proxy keys run on the engine's own cloud identity: a leaked
 * one spends on that identity, so minting one (store_key) is an owner's
 * control action too. Keep in step with the engine's CLOUD_IDENTITY_PROVIDERS.
 */
export const CLOUD_IDENTITY_PROVIDERS: ReadonlySet<string> = new Set(['foundry-entra', 'bedrock-sigv4']);

/**
 * The action, when a request body is the owner's to send from the dashboard,
 * else null: a dashboard-only action, a key on the engine's cloud identity, a
 * key for one agent, or removing a key.
 */
export function ownerActionOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { action, provider, bound_agent } = body as { action?: unknown; provider?: unknown; bound_agent?: unknown };
  if (typeof action !== 'string') return null;
  // Matched loosely (case, spaces), so a variant spelling can't skip the owner check.
  const cloudKey = action === 'store_key' && typeof provider === 'string' && CLOUD_IDENTITY_PROVIDERS.has(provider.trim().toLowerCase());
  // A key for one agent is that agent's identity ("One key per agent"): the owner's to make.
  // Any bound_agent at all, so an odd value can't skip the check (the engine refuses those anyway).
  const agentKey = action === 'store_key' && bound_agent !== undefined;
  // Removing a key can cut an agent off: in the dashboard it's the owner's, like rotating keys.
  // The engine asks for the dashboard only when the key is one agent's; an ordinary key it
  // also removes for the fleet's own credential (the CLI path, see the top of this file).
  return DASHBOARD_ONLY_ACTIONS.has(action) || cloudKey || agentKey || action === 'delete_key' ? action : null;
}

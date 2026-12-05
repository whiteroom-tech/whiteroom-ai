-- Agent register (industry checks Phase 4, specs/industry-phase4-contract.md):
-- what the fleet's owner tells us about an agent (status, use case, area,
-- impact, role in decisions, risk, last test, evidence, and each tool's system
-- and data types). Shown as "You told us"; WhiteRoom doesn't check it.
--
-- One row per (fleet, agent). `entry` is the contract's RegisterEntry, checked
-- in full by the dashboard (lib/agent-register.ts) before it's written.
-- `hash` is sha256 of its canonical form, the hash sent to the engine
-- (agent_register_noted), which records it in the audit trail; the text never
-- leaves this database. `noted_hash` is the last hash the engine accepted, so
-- the panel can say when a save isn't in the audit trail yet.
--
-- Saved by the owner only; read by the owner and the fleet's reviewers.
-- Kept when an agent is removed: an inventory lists retired agents too.
--
-- Idempotent: safe to re-run, same as 001-020.
CREATE TABLE IF NOT EXISTS agent_register (
  fleet_id    text NOT NULL,
  agent_id    text NOT NULL,
  entry       jsonb NOT NULL,
  hash        text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  noted_hash  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL,
  PRIMARY KEY (fleet_id, agent_id),
  CHECK (jsonb_typeof(entry) = 'object' AND entry->>'agentId' = agent_id)
);

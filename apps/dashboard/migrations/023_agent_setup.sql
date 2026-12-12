-- Agent setup (org console P4, spec Rev 2 section 5.3): where an agent runs
-- and the platform it is orchestrated from, as the fleet's owner tells us.
-- Shown as "Told" on the org console's Overview.
--
-- Kept apart from agent_register on purpose: the register entry is hashed
-- and exported with a fixed set of keys, and this is neither. Never hashed,
-- never exported, never sent to the engine.
--
-- Saved by the fleet's owner only (lib/agent-setup-actions.ts); read by that
-- owner and by the owners and admins of an org the owner belongs to.
--
-- Idempotent: safe to re-run, same as 001-022. No foreign keys: it locks no
-- existing table.
CREATE TABLE IF NOT EXISTS agent_setup (
  fleet_id    text NOT NULL,
  agent_id    text NOT NULL,
  runs_on     text CHECK (runs_on IN ('private_cloud', 'public_cloud', 'aws', 'azure', 'gcp', 'on_prem', 'other')),
  platform    text CHECK (platform IN ('aws', 'microsoft_365', 'google', 'custom_code', 'other')),
  note        text CHECK (char_length(note) <= 120),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL,
  PRIMARY KEY (fleet_id, agent_id)
);

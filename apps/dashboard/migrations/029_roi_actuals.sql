-- Monthly actuals for business cases (Agent ROI MVP spec Rev 2.0, §6, §8).
--
-- The fleet link on roi_plans: the fleet and agents a business case tracks,
-- and its Expected scenario frozen as the forecast at link time (a later edit
-- to the plan doesn't move it; linking again sets a new one). All null until
-- the owner links a fleet.
--
-- roi_months: one row per recorded calendar month. The agent model cost is
-- copied in when the month is saved (fleet history can be as short as 30
-- days, so a business case never depends on the engine keeping old calls);
-- cost_partial says what that cost leaves out (unpriced or dropped calls,
-- hours older than the fleet's history), null when complete. accepted and
-- spend_reduction_cents are null when not entered: unknown, never zero.
-- Deleting a plan, or the account (users -> roi_plans), takes its months.
--
-- Read and written only with WR_ROI_ACTUALS on (and WR_ROI_PLANNER).
--
-- Additive and idempotent: safe to re-run.
SET lock_timeout = '5s';

ALTER TABLE roi_plans ADD COLUMN IF NOT EXISTS fleet_id  text;
ALTER TABLE roi_plans ADD COLUMN IF NOT EXISTS agent_ids text[];
ALTER TABLE roi_plans ADD COLUMN IF NOT EXISTS forecast  jsonb;
ALTER TABLE roi_plans ADD COLUMN IF NOT EXISTS linked_at timestamptz;

CREATE TABLE IF NOT EXISTS roi_months (
  plan_id               text NOT NULL REFERENCES roi_plans (id) ON DELETE CASCADE,
  month                 date NOT NULL CHECK (extract(day FROM month) = 1),
  agent_cost_micros     bigint NOT NULL CHECK (agent_cost_micros >= 0),
  cost_partial          jsonb,
  cases                 integer NOT NULL CHECK (cases >= 0),
  accepted              integer CHECK (accepted >= 0 AND accepted <= cases),
  human_seconds         bigint NOT NULL CHECK (human_seconds >= 0),
  other_cost_cents      bigint NOT NULL CHECK (other_cost_cents >= 0),
  spend_reduction_cents bigint,
  recorded_by           text NOT NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_id, month)
);

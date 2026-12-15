-- Business cases (Agent ROI MVP spec Rev 2.0, §5, §8): a person's private ROI
-- plans, saved from the calculator or made in the app. Private to the owner:
-- no org or department sharing. An account's deletion takes its plans with it
-- (ON DELETE CASCADE from users, lib/account-closing.ts).
--
-- `scenarios` is roi-plan-v1 (Rev 1.1 §6.3 minus the parked fields): one to
-- three scenarios, each the calculator's eight-key estimate plus a nullable
-- spending reduction, paired acceptance rates and notes. The server checks it
-- strictly and recomputes every result; no result is stored. `revision` counts
-- saves: a save names the revision it started from and a stale one gets 409.
--
-- Read and written only with WR_ROI_PLANNER on. The fleet link (fleet_id,
-- agent_ids, forecast, linked_at) and roi_months come with monthly actuals,
-- in a later migration.
--
-- Additive and idempotent: safe to re-run.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS roi_plans (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  owner_user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  workflow      text NOT NULL CHECK (workflow IN ('claims', 'client_service', 'support', 'custom')),
  scenarios     jsonb NOT NULL CHECK (jsonb_typeof(scenarios) = 'array' AND jsonb_array_length(scenarios) BETWEEN 1 AND 3),
  revision      integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- The list: newest first, per owner; id breaks ties for the cursor.
CREATE INDEX IF NOT EXISTS roi_plans_owner_updated_idx ON roi_plans (owner_user_id, updated_at DESC, id DESC);

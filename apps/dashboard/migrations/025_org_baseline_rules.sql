-- Org baseline rules (org baseline rules spec Rev 2, §5.2). An org owner or
-- admin sets up to five rules once; every fleet the org console shows gets
-- them (lib/org-baseline.ts, lib/org-baseline-sync.ts). Everything here is
-- read and written only with WR_ORG_BASELINE on.
--
-- Needs 024 (org_console_notice). Apply after the dashboard that knows these
-- tables is deployed with the flag off, and before the flag goes on.
--
-- Idempotent: safe to re-run.
-- The foreign keys lock organizations briefly: give up rather than queue
-- behind live traffic.
SET lock_timeout = '5s';

-- 1. The org's rules: one per type. params is the engine's own params shape
--    for that type. changed_by is not a foreign key (like the audit logs): an
--    admin's account going must not take the rule with it; the sync then
--    names the fleet's owner instead.
CREATE TABLE IF NOT EXISTS org_rules (
  id          text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org_id      text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  rule_type   text NOT NULL CHECK (rule_type IN ('model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak')),
  params      jsonb NOT NULL,
  mode        text NOT NULL CHECK (mode IN ('off', 'watch', 'enforce')),
  response    text CHECK (response IN ('notify', 'block', 'pause', 'stop')),
  also_notify boolean NOT NULL DEFAULT false,
  -- Two admins saving at once: the second is told to reload.
  version     integer NOT NULL DEFAULT 1,
  changed_by  text,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, rule_type)
);

-- 2. The number every sync carries. Taken from one global sequence, never
--    counted per org, so a fleet that moves to another org never sees a lower
--    number than the one it has. Set again by every rule save, exclusion and
--    membership change, in the same transaction.
CREATE SEQUENCE IF NOT EXISTS org_baseline_gen;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS baseline_gen bigint NOT NULL DEFAULT 0;

-- 3. Fleets an admin leaves out of the baseline.
CREATE TABLE IF NOT EXISTS org_fleet_exclusions (
  org_id     text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  fleet_id   text NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, fleet_id)
);

-- 4. The last sync of each fleet: what the engine said, rule by rule
--    (rules: [{ orgRuleId, ruleType, version, ruleId?, engineVersion?, error? }]),
--    for the Fully applied and Needs attention tiles and Retry. 'pending': a
--    save marked it and its sync hasn't answered yet. A sync never
--    overwrites one with a higher gen. A fleet whose owner left the org has
--    no row once its rules are off.
CREATE TABLE IF NOT EXISTS org_rule_status (
  org_id     text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  fleet_id   text NOT NULL,
  gen        bigint NOT NULL,
  status     text NOT NULL CHECK (status IN ('pending', 'applied', 'partial', 'failed')),
  error      text,
  rules      jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, fleet_id)
);
CREATE INDEX IF NOT EXISTS org_rule_status_fleet_idx ON org_rule_status (fleet_id);

-- 5. A second one-time notice. 'console' rows are 024's; 'baseline' rows are
--    added for the org's active non-owner members when it first saves a
--    baseline (decision O1).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'org_console_notice' AND column_name = 'kind'
  ) THEN
    ALTER TABLE org_console_notice
      ADD COLUMN kind text NOT NULL DEFAULT 'console' CHECK (kind IN ('console', 'baseline'));
    ALTER TABLE org_console_notice DROP CONSTRAINT org_console_notice_pkey;
    ALTER TABLE org_console_notice ADD PRIMARY KEY (user_id, kind);
  END IF;
END $$;

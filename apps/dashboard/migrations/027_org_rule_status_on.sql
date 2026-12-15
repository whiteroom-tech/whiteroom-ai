-- Department managers MVP (spec Rev 1.1, §5.5): each fleet's status line keeps
-- the engine's `on` list, the org-managed rule ids on the fleet after its last
-- sync. A fleet is Fully applied only when every rule it should hold is
-- confirmed and `on` holds no other; a rule that should be gone but is still
-- on shows as Removal failed. NULL: written before this, or no reply has said
-- yet; the dashboard reads such a row as before until a sync fills it. No
-- backfill: an older dashboard writing the row would leave a filled list stale.
--
-- Needs 025 and 026. Release order: the engine that sends `on` in its
-- org_rules_sync reply live first (a reply without it counts as not
-- confirmed); apply 026 and 027; then deploy the dashboard that reads them;
-- turn WR_ORG_DEPARTMENTS on after. Older dashboards never name the column,
-- so they keep working.
--
-- Idempotent: safe to re-run.
SET lock_timeout = '5s';

ALTER TABLE org_rule_status ADD COLUMN IF NOT EXISTS on_ids jsonb;

-- Department managers MVP (spec Rev 1.1, §5.5): each fleet's status line keeps
-- the engine's `on` list, the org-managed rule ids on the fleet after its last
-- sync. A fleet is Fully applied only when every rule it should hold is
-- confirmed and `on` holds no other; a rule that should be gone but is still
-- on shows as Removal failed. NULL: not known (no reply has said yet).
--
-- Needs 025. Apply before the dashboard that reads it is deployed: older
-- dashboards never name the column, so they keep working.
--
-- Idempotent: safe to re-run. The backfill only fills rows with no list yet,
-- from the rules each row already counts as confirmed, so the card reads
-- every existing fleet as it did before.
SET lock_timeout = '5s';

ALTER TABLE org_rule_status ADD COLUMN IF NOT EXISTS on_ids jsonb;

UPDATE org_rule_status s
   SET on_ids = COALESCE(
     (SELECT jsonb_agg(r->>'orgRuleId') FROM jsonb_array_elements(s.rules) r
       WHERE r ? 'orgRuleId' AND r ? 'ruleId' AND NOT r ? 'error'),
     '[]'::jsonb)
 WHERE s.on_ids IS NULL AND jsonb_typeof(s.rules) = 'array';

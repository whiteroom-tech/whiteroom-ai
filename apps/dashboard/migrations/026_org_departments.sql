-- Department managers (department managers MVP spec Rev 1.1, §5.2). An org
-- owner or admin groups the org's active members into departments and marks
-- managers; a manager sets department rules that sit beside the org's rules on
-- the department's fleets (lib/org-departments.ts). Read and written only with
-- WR_ORG_DEPARTMENTS on, except that every sync includes department rules
-- that exist, whatever the flag, so turning it off never strips them.
--
-- Needs 024 and 025. Apply it (with 027) before WR_ORG_DEPARTMENTS goes on,
-- and before deploying a dashboard whose org baseline sync reads these tables:
-- from department rules on, every sync and the card read them, whatever the flag.
--
-- Idempotent: safe to re-run. Ids are text, like org_rules.id (025).
SET lock_timeout = '5s';

-- 1. Departments. Names are unique in an org whatever their case.
--    UNIQUE (org_id, id) lets the tables below name a department and its org
--    together, so a row can never point at another org's department.
CREATE TABLE IF NOT EXISTS org_departments (
  id         text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org_id     text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS org_departments_name_idx ON org_departments (org_id, lower(name));

-- 2. Who is in which department: one per member. A member leaving the org, or
--    the department being deleted, takes the row with it. Only active members
--    are placed (checked in the action, under the org's member-row locks).
CREATE TABLE IF NOT EXISTS org_department_members (
  org_id        text NOT NULL,
  user_id       text NOT NULL,
  department_id text NOT NULL,
  is_manager    boolean NOT NULL DEFAULT false,
  added_by      text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id),
  FOREIGN KEY (org_id, department_id) REFERENCES org_departments (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES organization_members (org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS org_department_members_dept_idx ON org_department_members (department_id);

-- 3. A department's rules: the org baseline's five kinds, one of each per
--    department, the same shape as org_rules. Each sits beside the org's rule
--    on the department's fleets; the stricter one acts. Ids are sent to the
--    engine as org_rule_id (1-64 letters, digits, - or _), which a uuid fits.
CREATE TABLE IF NOT EXISTS department_rules (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org_id        text NOT NULL,
  department_id text NOT NULL,
  rule_type     text NOT NULL CHECK (rule_type IN ('model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak')),
  params        jsonb NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('off', 'watch', 'enforce')),
  response      text CHECK (response IN ('notify', 'block', 'pause', 'stop')),
  also_notify   boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1,
  changed_by    text,
  changed_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (department_id, rule_type),
  FOREIGN KEY (org_id, department_id) REFERENCES org_departments (org_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS department_rules_org_idx ON department_rules (org_id);

-- 4. A third one-time notice: "Dana Lee manages Claims, your department".
DO $$
DECLARE c text;
BEGIN
  SELECT con.conname INTO c FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
   WHERE rel.relname = 'org_console_notice' AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%kind%'
     AND pg_get_constraintdef(con.oid) NOT LIKE '%department%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE org_console_notice DROP CONSTRAINT %I', c);
    ALTER TABLE org_console_notice ADD CONSTRAINT org_console_notice_kind_check CHECK (kind IN ('console', 'baseline', 'department'));
  END IF;
END $$;

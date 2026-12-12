-- Org console one-time notice (spec Rev 2, decision O1): members who were
-- already in an organization when the console arrived are told once, on
-- their next visit, what the org's owners and admins can now see, with the
-- way to leave. Members who join later accept the new invite wording instead,
-- so they never get a row.
--
-- One row per member still to be told. The row goes when the member presses
-- Got it (lib/org-console-notice.ts), or when they're no longer an active
-- member of that org.
--
-- Apply this just before WR_ORG_CONSOLE is turned on in each region: it marks
-- the members active at that moment. Owners aren't marked: they run the org.
--
-- Idempotent: marks members only when it creates the table, so running it
-- again never marks anyone twice.
-- Creating the table locks users and organizations briefly (its foreign keys):
-- give up rather than queue behind live traffic and hold up sign-ins.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('org_console_notice') IS NULL THEN
    CREATE TABLE org_console_notice (
      user_id    text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      org_id     text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO org_console_notice (user_id, org_id)
      SELECT user_id, org_id FROM organization_members WHERE status = 'active' AND role <> 'owner';
  END IF;
END $$;

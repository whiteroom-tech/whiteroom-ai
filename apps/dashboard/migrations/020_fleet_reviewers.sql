-- Fleet reviewers (industry checks build spec Rev 10, N7): a person the
-- fleet's owner lets read the fleet's reviews and their evidence, download
-- them, and sign off as themselves. A reviewer changes no rule, tag or key.
-- Granted and removed by the owner only. The reviewer must be an active
-- member of the owner's organization, the same rule as agent contacts
-- (019): checked when granted and again on every use, so a member who left
-- loses access at once. A grant also lapses if the fleet changes owner
-- (granted_by is no longer the owner).
--
-- Removing a reviewer keeps the row: revoked_at and revoked_by are set, and
-- a grant counts only while revoked_at is null. Granting the same person
-- again clears the revocation on that row (granted_by and granted_at are
-- the new grant's); the control-actions log keeps each change.
--
-- Also adds control_actions.subject_user_id: the person a change was about
-- (the reviewer added or removed), when that isn't an agent or a rule.
--
-- Idempotent: safe to re-run, same as 001-019.
CREATE TABLE IF NOT EXISTS fleet_reviewers (
  fleet_id          text NOT NULL,
  reviewer_user_id  text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  granted_by        text NOT NULL,
  granted_at        timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  revoked_by        text,
  PRIMARY KEY (fleet_id, reviewer_user_id)
);

-- A reviewer's own fleets (Settings › Reviewers lists them), and deleting a
-- user (the foreign key above) without scanning the table.
CREATE INDEX IF NOT EXISTS fleet_reviewers_reviewer_idx ON fleet_reviewers (reviewer_user_id);

ALTER TABLE control_actions ADD COLUMN IF NOT EXISTS subject_user_id text;

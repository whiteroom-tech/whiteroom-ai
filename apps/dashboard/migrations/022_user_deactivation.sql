-- Admin deactivation: an account staff have locked out of the dashboard.
--
-- Set from the admin site (lib/admin-actions.ts deactivateUser). While set,
-- the account can't sign in and its sessions are refused at their next
-- check (auth.ts). Fleets, keys and data are untouched. Cleared by
-- reactivateUser.
--
-- Additive only: one nullable column with no default.
--
-- Apply BEFORE the code that reads it: the session check reads this column,
-- and a failed read signs everyone out. Staging DB before merging (merges
-- auto-deploy to staging), then US prod and EU before their deploys.
--
-- Idempotent: safe to re-run, same as 001-021.

-- Fail fast rather than queue behind live traffic on users (which would
-- block every sign-in while waiting); on a timeout, run it again.
SET lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_at timestamptz;

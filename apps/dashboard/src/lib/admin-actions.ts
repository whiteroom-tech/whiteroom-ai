'use server';

// The callable surface of the admin panel. Everything here IS an HTTP endpoint
// once compiled, reachable by anyone who can guess the action id — so every
// entry starts with requireAdmin(), which reads the role from the database
// rather than trusting the session's copy of it.
//
// The read helpers stay in lib/admin.ts, which is server-only for exactly this
// reason.

import { db } from '@/lib/db';
import { logAdminAction, NotAdminError, requireAdmin } from '@/lib/admin';
import {
  BILLABLE_STRIPE_STATUSES,
  deleteAccountRows,
  endedToDeletion,
  findDeletionBlocker,
  getClosing,
  lapseToDeletion,
  sendClosingEmail,
  startClosing,
  type DeletionBlocker,
} from '@/lib/account-closing';
import { isClosingOpen, type Closing } from '@/lib/closing-shared';
import { enqueueEntitlementSync, fleetCountSql, syncEntitlementsToEngine } from '@/lib/entitlements';
import { isOverridePlanId } from '@/lib/plans';
import { forgetSessionCheck } from '@/lib/session-check';

export type AdminResult = { ok: true } | { ok: false; error: string };

function refused(err: unknown): { ok: false; error: string } {
  // Deliberately identical to any other failure. Telling a non-admin that the
  // endpoint exists and merely refused them is more than they need to know.
  if (err instanceof NotAdminError) return { ok: false, error: 'Not allowed.' };
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

/**
 * Comps a plan, or clears the comp.
 *
 * Writes plan_override, never `plan` — the latter is Stripe's to own and the
 * next customer.subscription.updated would overwrite anything set by hand.
 * effectivePlan() reads the override first, so this outranks the subscription
 * in both directions: it can grant a tier to someone who has never paid, and
 * hold someone down while they still have an active one.
 */
export async function setPlanOverride(userId: string, plan: string | null): Promise<AdminResult> {
  try {
    const actor = await requireAdmin();

    if (plan !== null && !isOverridePlanId(plan)) {
      return { ok: false, error: `'${plan}' is not a plan that can be comped.` };
    }

    const client = await db().connect();
    try {
      await client.query('BEGIN');

      const { rows } = await client.query(`SELECT email FROM users WHERE id = $1`, [userId]);
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return { ok: false, error: 'No such user.' };
      }
      const targetEmail: string | null = rows[0].email;

      const { rows: before } = await client.query(
        `SELECT plan_override FROM subscriptions WHERE user_id = $1 FOR UPDATE`,
        [userId],
      );

      await client.query(
        `INSERT INTO subscriptions (user_id, stripe_customer_id, plan_override, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (user_id) DO UPDATE SET plan_override = EXCLUDED.plan_override, updated_at = now()`,
        [userId, `pending_${userId}`, plan],
      );

      await logAdminAction({
        actor,
        action: plan ? 'plan_override.set' : 'plan_override.clear',
        targetUserId: userId,
        targetEmail,
        details: { from: before[0]?.plan_override ?? null, to: plan },
      }, client);

      await enqueueEntitlementSync(client, userId, plan ? 'plan_override_set' : 'plan_override_clear');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    return { ok: true };
  } catch (err) {
    return refused(err);
  }
}

/**
 * Re-pushes a user's entitlements to the engine.
 *
 * The push is best-effort by design (a failed sync must never turn a
 * successful payment into a retried webhook), which means it can silently miss
 * — during an engine deploy, say. This is the manual retry for when a customer
 * reports limits that don't match what they're paying for.
 */
export async function resyncEntitlements(userId: string): Promise<AdminResult> {
  try {
    const actor = await requireAdmin();

    const { rows } = await db().query(`SELECT email FROM users WHERE id = $1`, [userId]);
    if (rows.length === 0) return { ok: false, error: 'No such user.' };

    await syncEntitlementsToEngine(userId);
    await logAdminAction({
      actor,
      action: 'entitlements.resync',
      targetUserId: userId,
      targetEmail: rows[0].email,
    });

    return { ok: true };
  } catch (err) {
    return refused(err);
  }
}

// -- Access: deactivate, reactivate, delete --

const NOT_SELF = "You can't do this to your own account.";

/**
 * Locks an account out of the dashboard: no new sign-ins, and every session
 * is refused at its next check (within SESSION_REVALIDATE_SECONDS, auth.ts).
 * Fleets, keys and data are untouched, so agents keep running.
 */
export async function deactivateUser(userId: string): Promise<AdminResult> {
  try {
    const actor = await requireAdmin();
    if (actor.id === userId) return { ok: false, error: NOT_SELF };

    const client = await db().connect();
    try {
      await client.query('BEGIN');
      // A running deletion promises the owner they can cancel it in Settings,
      // which a deactivated account can't reach. Same rule as deleteUser.
      const running = await getClosing(userId, client, { lock: true });
      if (running?.reason === 'deleted' && isClosingOpen(running)) {
        await client.query('ROLLBACK');
        return { ok: false, error: 'A deletion is running for this account. Deactivating would stop them cancelling it in Settings.' };
      }
      const { rows } = await client.query(
        `UPDATE users SET deactivated_at = now(), sessions_valid_after = now(), updated_at = now()
         WHERE id = $1 AND deactivated_at IS NULL
         RETURNING email`,
        [userId],
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        const exists = await db().query(`SELECT 1 FROM users WHERE id = $1`, [userId]);
        return { ok: false, error: exists.rows.length ? 'Already deactivated.' : 'No such user.' };
      }
      await logAdminAction({ actor, action: 'user.deactivate', targetUserId: userId, targetEmail: rows[0].email }, client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    forgetSessionCheck(userId);
    return { ok: true };
  } catch (err) {
    return refused(err);
  }
}

/** Lets a deactivated account sign in again. Sessions ended by deactivating stay ended. */
export async function reactivateUser(userId: string): Promise<AdminResult> {
  try {
    const actor = await requireAdmin();
    if (actor.id === userId) return { ok: false, error: NOT_SELF };

    const client = await db().connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE users SET deactivated_at = NULL, updated_at = now()
         WHERE id = $1 AND deactivated_at IS NOT NULL
         RETURNING email`,
        [userId],
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return { ok: false, error: 'This account is not deactivated.' };
      }
      await logAdminAction({ actor, action: 'user.reactivate', targetUserId: userId, targetEmail: rows[0].email }, client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    forgetSessionCheck(userId);
    return { ok: true };
  } catch (err) {
    return refused(err);
  }
}

export type DeleteUserResult =
  | { ok: true; mode: 'removed' | 'scheduled' | 'already_scheduled' }
  | { ok: false; error: string };

function blockerForStaff(b: DeletionBlocker): string {
  if (b.kind === 'subscription') return 'This user has an active Stripe subscription. Cancel it in Stripe first.';
  return `This user is the only owner of ${b.orgName ?? 'an organization'}, which has other members. Make someone else an owner first.`;
}

/**
 * Deletes an account from the admin site. `confirm` must be the account's
 * email (or its id when it has no email), typed by the admin.
 *
 * An account with no fleets is removed at once: nothing in the engine
 * depends on it. Any other account starts the same 14-day deletion as
 * Settings → Delete account (lib/account.ts deleteAccount): the owner is
 * emailed and can cancel; at the end the engine closes its fleets and the
 * billing sync removes the account. Either way it is refused while the
 * account has a live Stripe subscription or is the only owner of an
 * organization with other members.
 *
 * Takes its locks in the same order as deleteAccount and
 * finishDeletedAccounts (user row, then subscription and organizations).
 */
export async function deleteUser(userId: string, confirm: string): Promise<DeleteUserResult> {
  try {
    const actor = await requireAdmin();
    if (actor.id === userId) return { ok: false, error: NOT_SELF };

    let mode: 'removed' | 'scheduled' | 'already_scheduled' = 'already_scheduled';
    let changed: Closing | null = null;
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT u.email, u.deactivated_at, ${fleetCountSql('u')} AS fleet_count FROM users u WHERE u.id = $1 FOR UPDATE`,
        [userId],
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return { ok: false, error: 'No such user.' };
      }
      const email: string | null = rows[0].email ?? null;
      const expected = (email ?? userId).toLowerCase();
      if (confirm.trim().toLowerCase() !== expected) {
        await client.query('ROLLBACK');
        return { ok: false, error: `Type ${email ? 'the email address' : 'the user ID'} exactly to confirm.` };
      }

      const blocker = await findDeletionBlocker(client, userId, true);
      if (blocker) {
        await client.query('ROLLBACK');
        return { ok: false, error: blockerForStaff(blocker) };
      }

      // Removed at once only with no fleets and no Stripe subscription that
      // could still bill: finishDeletedAccounts waits on the same statuses.
      const { rows: billing } = await client.query(
        `SELECT 1 FROM subscriptions WHERE user_id = $1 AND stripe_subscription_id IS NOT NULL AND status = ANY($2)`,
        [userId, BILLABLE_STRIPE_STATUSES],
      );
      if ((rows[0].fleet_count ?? 0) === 0 && billing.length === 0) {
        await logAdminAction({ actor, action: 'user.delete', targetUserId: userId, targetEmail: email, details: { mode: 'removed' } }, client);
        await deleteAccountRows(client, userId);
        mode = 'removed';
      } else if (rows[0].deactivated_at != null) {
        // The 14-day window promises the owner they can export or cancel in
        // Settings, which a deactivated account can't reach.
        await client.query('ROLLBACK');
        return { ok: false, error: 'Reactivate this user first: the 14-day deletion lets them export or cancel in Settings.' };
      } else {
        const current = await getClosing(userId, client);
        if (!current) changed = await startClosing(client, userId, 'deleted');
        else if (!isClosingOpen(current)) changed = await endedToDeletion(client, userId);
        else if (current.reason === 'lapsed') changed = await lapseToDeletion(client, userId);
        if (changed) {
          mode = 'scheduled';
          await enqueueEntitlementSync(client, userId, 'account_closing');
          await logAdminAction({
            actor, action: 'user.delete', targetUserId: userId, targetEmail: email,
            details: { mode: 'scheduled', closesAt: changed.closesAt, deleteAfter: changed.deleteAfter ?? changed.closesAt },
          }, client);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (mode === 'removed') forgetSessionCheck(userId);
    if (changed) {
      await syncEntitlementsToEngine(userId);
      await sendClosingEmail(userId, changed);
    }
    return { ok: true, mode };
  } catch (err) {
    return refused(err);
  }
}

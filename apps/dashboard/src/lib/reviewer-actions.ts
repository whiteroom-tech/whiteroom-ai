'use server';

// Settings › Reviewers (industry checks build spec Rev 10, N7). The fleet's
// owner grants and removes reviewers; the owner check runs on every call. A
// reviewer must be an active member of the owner's organization. Each grant
// and removal is kept in the control-actions log. Any signed-in account can
// list the fleets it reviews.

import { auth } from '@/auth';
import { controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { contactCandidates, isContactAllowed, type ContactPerson } from '@/lib/agent-contacts';
import { grantReviewer, listReviewers, removeReviewer, reviewedFleets, type FleetReviewer } from '@/lib/fleet-reviewers';
import { recordControlAction } from '@/lib/control-actions';

/** `failed`: the owner's read failed, so the card says so; `denied`: not the owner, so the card hides its owner part. */
export type ReviewersView =
  | { ok: true; reviewers: FleetReviewer[]; candidates: ContactPerson[] }
  | { ok: false; kind: 'denied' | 'failed'; error: string };

export type ReviewedFleets =
  /** `listed` of `total` grants were read: fewer when the list was cut at its limit. */
  | { ok: true; fleets: Array<{ fleetId: string; owner: string; ownerMustReopen: boolean }>; listed: number; total: number }
  | { ok: false; error: string };

export type ReviewerChange = { ok: true } | { ok: false; error: string };

async function ownerOf(fleetId: unknown): Promise<{ userId: string; fleetId: string } | { error: string; failed?: true }> {
  if (typeof fleetId !== 'string' || !fleetId) return { error: 'Open this fleet again.' };
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { error: 'Sign in with your WhiteRoom account to manage reviewers.' };
  const token = await getFleetAuthCookie(session);
  if (!token) return { error: 'Open this fleet again to manage reviewers.' };
  const denied = await controlAccessError(fleetId, token, session);
  if (denied) return denied.status === 503 ? { error: denied.error, failed: true } : { error: denied.error };
  return { userId, fleetId };
}

/** The fleet's reviewers, and the organization members who could be one. Owner only. */
export async function reviewersView(fleetId: string): Promise<ReviewersView> {
  const o = await ownerOf(fleetId);
  if ('error' in o) return { ok: false, kind: o.failed ? 'failed' : 'denied', error: o.error };
  try {
    const [reviewers, people] = await Promise.all([listReviewers(o.fleetId, o.userId), contactCandidates(o.userId)]);
    const granted = new Set(reviewers.map((r) => r.userId));
    // The owner already sees everything, so isn't offered.
    return { ok: true, reviewers, candidates: people.filter((p) => p.userId !== o.userId && !granted.has(p.userId)) };
  } catch {
    return { ok: false, kind: 'failed', error: 'Couldn’t load the reviewers. Try again.' };
  }
}

/** Makes an organization member a reviewer of this fleet. Owner only. */
export async function addReviewer(fleetId: string, reviewerId: string): Promise<ReviewerChange> {
  if (typeof reviewerId !== 'string' || !reviewerId) return { ok: false, error: 'Pick a person.' };
  const o = await ownerOf(fleetId);
  if ('error' in o) return { ok: false, error: o.error };
  if (reviewerId === o.userId) return { ok: false, error: 'You’re this fleet’s owner already.' };
  try {
    if (!(await isContactAllowed(o.userId, reviewerId))) return { ok: false, error: 'A reviewer must be a member of your organization.' };
    if (await grantReviewer(o.fleetId, reviewerId, o.userId)) await recordControlAction(o.userId, o.fleetId, 'reviewer_add', '{}', '{}', reviewerId);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Couldn’t save. Try again.' };
  }
}

/** Removes a reviewer from this fleet. Owner only. */
export async function dropReviewer(fleetId: string, reviewerId: string): Promise<ReviewerChange> {
  if (typeof reviewerId !== 'string' || !reviewerId) return { ok: false, error: 'Pick a person.' };
  const o = await ownerOf(fleetId);
  if ('error' in o) return { ok: false, error: o.error };
  try {
    if (await removeReviewer(o.fleetId, reviewerId, o.userId)) await recordControlAction(o.userId, o.fleetId, 'reviewer_remove', '{}', '{}', reviewerId);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Couldn’t save. Try again.' };
  }
}

/** The fleets the signed-in account reviews now. None when signed out; a failed read says so. */
export async function fleetsIReview(): Promise<ReviewedFleets> {
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return { ok: true, fleets: [], listed: 0, total: 0 };
  try {
    return { ok: true, ...(await reviewedFleets(userId)) };
  } catch {
    return { ok: false, error: 'Couldn’t load the fleets you review.' };
  }
}

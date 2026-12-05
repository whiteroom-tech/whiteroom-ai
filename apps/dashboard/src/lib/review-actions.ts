'use server';

// Reviews (industry checks build spec Rev 10): who signed. The engine keeps a
// sign-off's signer as the dashboard user id it was given; the review page
// names them. Only the fleet's owner or one of its reviewers may ask, and
// only names of people who could have signed are returned: the owner and the
// people ever granted reviewer on this fleet. Anyone else stays unnamed.

import { auth } from '@/auth';
import { db } from '@/lib/db';
import { controlAccessError } from '@/lib/control-auth';
import { getFleetAuthCookie } from '@/lib/fleet-session';
import { reviewerAccess } from '@/lib/fleet-reviewers';
import { industryPlanAllows } from '@/lib/industry-plan';

const MAX_IDS = 50;

/** Display names by user id ("You" for the viewer), for the sign-offs on a review of `fleetId`. Empty when the viewer can't read its reviews. */
export async function reviewSignerNames(fleetId: string, ids: string[]): Promise<Record<string, string>> {
  if (typeof fleetId !== 'string' || !fleetId || !Array.isArray(ids)) return {};
  const asked = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 128))].slice(0, MAX_IDS);
  if (!asked.length) return {};
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return {};
  try {
    const token = await getFleetAuthCookie(session);
    let ownerId: string | null = null;
    if (token && !(await controlAccessError(fleetId, token, session))) ownerId = userId;
    else {
      const access = await reviewerAccess(fleetId, userId);
      if ('token' in access) ownerId = access.ownerId;
    }
    if (!ownerId) return {};
    // Behind the Teams gate, like the reviews themselves (D5).
    if ((await industryPlanAllows(ownerId)) !== true) return {};
    // The owner and the fleet's current reviewers by name; someone whose grant was removed is "A former reviewer".
    // A person with no name shows by email to the owner only; a reviewer sees "Unnamed".
    const { rows } = await db().query(
      `SELECT u.id::text AS id, COALESCE(NULLIF(u.name, ''), CASE WHEN $4 THEN u.email END, 'Unnamed') AS label,
              (u.id <> $3 AND NOT EXISTS (SELECT 1 FROM fleet_reviewers r WHERE r.fleet_id = $1 AND r.reviewer_user_id = u.id AND r.revoked_at IS NULL)) AS former
         FROM users u
        WHERE u.id::text = ANY($2::text[])
          AND (u.id = $3 OR EXISTS (SELECT 1 FROM fleet_reviewers r WHERE r.fleet_id = $1 AND r.reviewer_user_id = u.id))`,
      [fleetId, asked, ownerId, ownerId === userId],
    );
    return Object.fromEntries(rows.map((r: { id: string; label: string; former: boolean }) => [r.id, r.id === userId ? 'You' : r.former ? 'A former reviewer' : r.label]));
  } catch {
    return {};
  }
}

/**
 * How many email-change requests one account may make per 10 minutes, the
 * same number as sign-in links (magic-link-limit.ts). Each request sends up
 * to two emails, so without it a signed-in account could flood any inbox.
 *
 * Counts live in this process, like the per-address limit (ip-rate-limit.ts):
 * with several instances each counts on its own. Cancelling a request
 * doesn't give the try back; a request whose email couldn't be sent does.
 */
export const EMAIL_CHANGES_PER_WINDOW = 3;
const WINDOW_MS = 10 * 60_000;
/** Accounts tracked at once. A full table drops the one that asked longest ago. */
export const MAX_TRACKED = 5_000;

// Least recently asked first: every request re-inserts its account.
const asked = new Map<string, number[]>();

/** Counts one request from the account; false (and not counted) once it is at the limit. */
export function takeEmailChange(userId: string, now = Date.now()): boolean {
  const recent = (asked.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  asked.delete(userId);
  const ok = recent.length < EMAIL_CHANGES_PER_WINDOW;
  if (ok) recent.push(now);
  if (recent.length > 0) {
    while (asked.size >= MAX_TRACKED) asked.delete(asked.keys().next().value as string);
    asked.set(userId, recent);
  }
  return ok;
}

/** Gives back the account's latest try: its email couldn't be sent, so nothing went out. */
export function returnEmailChange(userId: string): void {
  const recent = asked.get(userId);
  if (!recent) return;
  recent.pop();
  if (recent.length === 0) asked.delete(userId);
}

/** For tests. */
export function resetEmailChangeLimit(): void {
  asked.clear();
}

// Hold for approval: whether a fleet's engine reports the feature, as last
// seen this page session. In memory only, and only the engine's one word of
// support: never anything of a held call. No imports, so the client can note
// it without a cycle.

export type HeldSupport = 'supported' | 'unsupported' | 'absent';

const seen = new Map<string, HeldSupport>();

/**
 * Notes what an engine answer (check_watch, governance_list) says. The field
 * present always counts; its absence only when nothing was known yet and the
 * answer isn't an error, so one odd reply can't hide a fleet's support.
 */
export function noteHeldSupport(fleetId: string, answer: unknown): void {
  if (!fleetId || !answer || typeof answer !== 'object') return;
  const { heldReplies, error } = answer as { heldReplies?: unknown; error?: unknown };
  if (heldReplies === 'supported' || heldReplies === 'unsupported') seen.set(fleetId, heldReplies);
  else if (!error && !seen.has(fleetId)) seen.set(fleetId, 'absent');
}

/** What the fleet's engine said; undefined when it hasn't been asked yet. */
export function heldSupport(fleetId: string): HeldSupport | undefined {
  return seen.get(fleetId);
}

/** Tests: nothing known. */
export function _resetHeldSupport(): void {
  seen.clear();
}

// Compliance events on Audit › Audit trail (Rev 8, section 6): the words and
// each row's line. History only; current status is on Compliance checks.
// A plain module: no server-only imports.

import type { ComplianceEvent } from '@/lib/whiteroom/types';
import { changeReasonText, OUTCOME_LABEL, signerText } from '@/lib/reviews';
import { EVERY_STATE, EVERY_STATE_WORDS, placeName } from '@/lib/where';

export const EVENTS_TITLE = 'Compliance events';
export const EVENTS_HISTORY = 'This is history. Current status is on';
export const EVENTS_START = 'You’ve reached the start of the trail.';
export const EVENTS_LEGACY = 'Some older events were archived and aren’t listed here.';
export const EVENTS_OLD_ENGINE = 'This list needs a newer WhiteRoom server.';
export const EVENTS_EMPTY = 'No compliance events yet.';
export const EVENTS_ERROR = 'Couldn’t load compliance events.';
/** A change to where an agent operates. */
export const WHERE_CHANGED = 'Where it operates changed';

/** A row's key: seq is unique in a fleet's trail; the time and type keep it unique if an engine ever repeats one. */
export const eventKey = (e: ComplianceEvent) => `${e.seq}\u0000${e.time}\u0000${e.type}`;

/** Adds a page to the rows already shown, leaving out any row already there. */
export function appendEvents(rows: ComplianceEvent[], page: ComplianceEvent[]): ComplianceEvent[] {
  const seen = new Set(rows.map(eventKey));
  const out = [...rows];
  for (const e of page) {
    const k = eventKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

/** The user ids a page names, for the signer-name read (the "user:" prefix the engine may add is dropped). */
export const byIdsOf = (events: ComplianceEvent[]) => [...new Set(events.flatMap((e) => (e.by ? [e.by.replace(/^user:/, '')] : [])))];

/** What happened, in plain words. `names`: signer names by user id. */
export function eventText(e: ComplianceEvent, names: Record<string, string> = {}): string {
  switch (e.type) {
    case 'agent_signed_off': {
      const outcome = e.outcome && Object.hasOwn(OUTCOME_LABEL, e.outcome) ? OUTCOME_LABEL[e.outcome as keyof typeof OUTCOME_LABEL] : null;
      const by = e.by ? signerText(e.by, e.role === 'reviewer' ? 'reviewer' : 'owner', names) : null;
      return `Signed off${outcome ? `: ${outcome}` : ''}${by ? `, by ${by}` : ''}`;
    }
    case 'review_change_found': {
      const reasons = [...new Set((e.reasons ?? []).map(changeReasonText))];
      return reasons.length ? `Changed since sign-off: ${reasons.join(' ')}` : 'Changed since sign-off';
    }
    case 'agent_register_changed':
      return 'Register entry recorded';
    case 'agent_jurisdictions_changed': {
      const list = (codes: string[] | undefined) => (codes ?? []).map((c) => (c === EVERY_STATE ? EVERY_STATE_WORDS : placeName(c))).join(', ');
      const parts = [e.added?.length ? `added ${list(e.added)}` : '', e.removed?.length ? `removed ${list(e.removed)}` : ''].filter(Boolean);
      return parts.length ? `${WHERE_CHANGED}: ${parts.join('; ')}` : WHERE_CHANGED;
    }
  }
}

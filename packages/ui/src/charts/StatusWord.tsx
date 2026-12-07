import { StatusPill, type PillTone } from '../primitives/StatusPill';

/** The agent statuses on Compliance checks (Rev 8 §9.4). */
export type ComplianceStatus =
  | 'passing' | 'passing_with_exceptions' | 'needs_review' | 'needs_setup'
  | 'failing' | 'not_signed_off' | 'not_checked' | 'unknown';

/** Each status's word and tone; plain statuses are 'muted' (a ring dot). */
export const COMPLIANCE_STATUS: Record<ComplianceStatus, { word: string; tone: PillTone }> = {
  passing: { word: 'Passing', tone: 'ok' },
  passing_with_exceptions: { word: 'Passing with exceptions', tone: 'warn' },
  needs_review: { word: 'Needs review', tone: 'warn' },
  needs_setup: { word: 'Needs setup', tone: 'warn' },
  failing: { word: 'Failing', tone: 'bad' },
  not_signed_off: { word: 'Not signed off', tone: 'muted' },
  not_checked: { word: 'Not checked', tone: 'muted' },
  unknown: { word: 'Unknown', tone: 'muted' },
};

/**
 * A dot plus a word for an agent's compliance status, with an optional
 * one-line reason under it. Never colour alone: the word always shows, as
 * plain text, and the dot carries the colour. An
 * unrecognised status reads "Unknown".
 */
export function StatusWord({ status, reason }: { status: ComplianceStatus; reason?: string }) {
  const s = COMPLIANCE_STATUS[status] ?? COMPLIANCE_STATUS.unknown;
  return (
    <span className="wr-status-word">
      <StatusPill label={s.word} tone={s.tone} quiet />
      {reason && <span className="wr-status-word__reason">{reason}</span>}
    </span>
  );
}

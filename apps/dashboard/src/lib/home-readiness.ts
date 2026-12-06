// Overview's Readiness line (sidebar and Readiness build spec Rev 8, sections
// 4.3 and 4.4; UX spec D5): each agent's owner, the owner's own risk rating
// and its Compliance checks status, on its card and in three table columns.
//
// Two fleet-level reads feed it, whatever the fleet's size: the industry
// status read with the sign-off summary, and the fleet register summary. They
// are Overview's own, apart from its 30-second refresh: read when the page
// opens and on Refresh, never on the timer. Each fails on its own, and neither
// touches how an agent is running. A plain module: no reads of its own.

import { agentStanding, standingContext, type AgentStanding } from '@/lib/agent-standing';
import { RISK_LABEL, type RiskRating } from '@/lib/agent-register';
import { reviewHref, type PacksLoad } from '@/lib/packs';
import { ROUTES } from '@/lib/routes';
import type { RegisterSummaryView } from '@/lib/agent-register-actions';
import type { PackStatusView } from '@/lib/pack-actions';

/** How long a read may take before the line stops waiting for it and shows what a failed read shows. */
export const READINESS_WAIT_MS = 30_000;
/** A reread for an agent the last read didn't hold (a new agent) comes this long after that read, no sooner. */
export const READINESS_REREAD_MS = 5 * 60_000;
/** How long one fleet's reads are shared across visits to Overview before they are read again. */
export const READINESS_SHARED_MS = 60_000;

type Contact = { label: string; eligible: boolean };

/** The industry status read, for the line. `failed`: it threw, timed out, was refused as an error, or named another fleet. */
export type ReadinessChecks =
  | 'failed'
  | { packId: string; standings: ReadonlyMap<string, AgentStanding>; contacts: Readonly<Record<string, Contact>>; contactsCut: boolean };

/** The fleet register summary, for the line: each agent's rating (null: an entry with none). `failed`: Your risk is hidden. */
export type ReadinessRegister = 'failed' | ReadonlyMap<string, RiskRating | null>;

/**
 * What Overview knows for the line:
 * - `off`: no line and no columns. Industry checks aren't on or aren't offered, the viewer isn't the
 *   fleet's owner (a reviewer, a teammate, a fleet-key session), or the plan doesn't include them.
 * - `loading`: this is the owner's fleet with a pack on, on a plan that includes it, and the first reads are
 *   out. The line is there at its final height; the cards don't wait.
 * - `ok`: both reads came back, each either good or failed.
 */
export type Readiness =
  | { kind: 'off' }
  | { kind: 'loading' }
  | { kind: 'ok'; fleetId: string; checks: ReadinessChecks; register: ReadinessRegister };

export const READINESS_OFF: Readiness = { kind: 'off' };

/**
 * The industry pack that is on for the fleet, from the nav's shared packs
 * read (owner only): null while it's out, when it failed, when the viewer
 * isn't the owner, and when no pack is on. A pack that is offered but off
 * gives no line.
 */
export function readinessPack(load: PacksLoad): string | null {
  if (load.kind !== 'ok') return null;
  return load.data.on.find((o) => load.data.available.some((p) => p.id === o.packId))?.packId ?? null;
}

/**
 * The two reads as the line uses them. `null` for a read that threw or ran
 * out of time. A reply for another fleet is never used. A refusal that says
 * the viewer isn't the owner, the plan doesn't cover it or the checks are off
 * turns the whole line off, whichever read said it.
 */
export function readinessOf(fleetId: string, packId: string, status: PackStatusView | null, summary: RegisterSummaryView | null, now: Date): Readiness {
  // Not the owner's to see, or not on: said by either read.
  if (status && !status.ok && (status.kind === 'plan' || status.kind === 'hidden')) return READINESS_OFF;
  if (status && status.ok && status.reviewer) return READINESS_OFF;
  if (summary && !summary.ok && summary.kind !== 'error') return READINESS_OFF;

  let checks: ReadinessChecks = 'failed';
  if (status?.ok && status.status.fleetId === fleetId && status.status.pack.id === packId) {
    const ctx = standingContext(status.status, now);
    checks = {
      packId,
      standings: new Map(status.status.agents.items.map((a) => [a.agentId, agentStanding(a, ctx)])),
      contacts: status.contacts,
      contactsCut: status.contactsPartial || status.contactsUnread,
    };
  }
  let register: ReadinessRegister = 'failed';
  if (summary?.ok && summary.fleetId === fleetId) register = new Map(summary.rows.map((r) => [r.agentId, r.riskRating]));
  return { kind: 'ok', fleetId, checks, register };
}

export interface ReadinessParts {
  /**
   * Owner: the contact's name; "Not checked" when the read was cut or failed; "You, the owner" only when it was
   * read and there is none. `note`: why a named contact is amber (", no longer eligible"); it is never cut away.
   * `named`: a person's name, the only owner text that may be shortened to fit.
   */
  owner: { text: string; note?: string; named: boolean; tone: 'plain' | 'muted' | 'warn' };
  /** Your risk: the owner's own rating, or "Not rated". null: the register read failed, so the part is hidden. */
  risk: { text: string; rating: RiskRating | null } | null;
  /** Compliance checks: the status word, with its one-line reason for the hover. "Unknown" when it can't be worked out. */
  status: AgentStanding;
  /** The agent's review page; null when the status read doesn't hold the agent (no review page to open). */
  reviewHref: string | null;
}

/** After an owner who no longer counts as the agent's contact. */
export const NO_LONGER_ELIGIBLE = ', no longer eligible';

const UNREAD: AgentStanding = { status: 'unknown', reason: null, rule: 1 };

/** One agent's three values. Only for `ok`: a loading line shows no values. */
export function readinessParts(agentId: string, r: Extract<Readiness, { kind: 'ok' }>): ReadinessParts {
  const { checks, register } = r;
  const contact = checks === 'failed' || !Object.hasOwn(checks.contacts, agentId) ? undefined : checks.contacts[agentId];
  const owner: ReadinessParts['owner'] = contact
    ? (contact.eligible ? { text: contact.label, named: true, tone: 'plain' } : { text: contact.label, note: NO_LONGER_ELIGIBLE, named: true, tone: 'warn' })
    : checks === 'failed' || checks.contactsCut ? { text: 'Not checked', named: false, tone: 'muted' } : { text: 'You, the owner', named: false, tone: 'plain' };
  const rating = register === 'failed' ? null : register.get(agentId) ?? null;
  const standing = checks === 'failed' ? undefined : checks.standings.get(agentId);
  return {
    owner,
    risk: register === 'failed' ? null : { text: rating ? RISK_LABEL[rating] : 'Not rated', rating },
    status: standing ?? UNREAD,
    reviewHref: standing && checks !== 'failed' ? reviewHref(agentId, checks.packId) : null,
  };
}

/** The agents shown whose status the last read doesn't hold (a new agent, say), sorted. None when that read failed. */
export function readinessMissingIds(agentIds: readonly string[], r: Readiness): string[] {
  if (r.kind !== 'ok' || r.checks === 'failed') return [];
  const { standings } = r.checks;
  return [...new Set(agentIds.filter((id) => !standings.has(id)))].sort();
}

/** Whether the last read holds none of these agents' statuses for at least one of them. */
export function readinessMissing(agentIds: readonly string[], r: Readiness): boolean {
  return readinessMissingIds(agentIds, r).length > 0;
}

/**
 * An agent on Data and Risk, where Owner and Your risk link (and where a
 * shortened owner name reads in full). null without that page's route: the
 * two parts are then plain text, never a dead link.
 */
export function dataRiskHref(agentId: string, routes: Readonly<Record<string, string>> = ROUTES): string | null {
  const base = routes.dataRisk;
  return typeof base === 'string' && base ? `${base}?agent=${encodeURIComponent(agentId)}` : null;
}

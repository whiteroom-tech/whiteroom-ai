// Compliance checks (build spec Rev 9; on screen as Compliance checks since
// Rev 8 step 3, code names unchanged): the words and grouping the page and
// the agent review use. The engine's reply is shown as it is: the
// contact row, the totals and the sort are the engine's, never worked out a
// second time here. A plain module: no server-only imports.

import { ROUTES } from '@/lib/routes';
import type {
  PackAgentItem, PackCheckResult, PackCheckStatus, PackEvidence, PackQuestionResult, PackRef, PackSource, PacksGetResult, PackStatusResult,
} from '@/lib/whiteroom/types';

/** Most stored contacts the dashboard sends to the engine; the engine accepts up to 2,500 agent ids. */
export const MAX_SENT_CONTACTS = 2500;

/** The six statuses, as the screen says them. */
export const STATUS_LABEL: Record<PackCheckStatus, string> = {
  passed: 'Passed',
  not_passed: 'Didn’t pass',
  not_set_up: 'Not set up',
  incomplete: 'Incomplete',
  not_checked: 'Not checked yet',
  you_confirm: 'You confirm',
};

/** Each status's tone on the theme's tokens. */
export const STATUS_TONE: Record<PackCheckStatus, 'ok' | 'bad' | 'warn' | 'muted'> = {
  passed: 'ok', not_passed: 'bad', not_set_up: 'warn', incomplete: 'warn', not_checked: 'muted', you_confirm: 'muted',
};

/** Where a row's answer comes from. A setting is never worded as tested behaviour. */
export const EVIDENCE_LABEL: Record<PackEvidence, string> = {
  configuration: 'Setting',
  practice: 'Practice test',
  owner_statement: 'Your statement',
  record: 'Record',
};

/** A practice row that ran and didn't pass: the pack's "run the test" line no longer fits. */
export const PRACTICE_FAILED_FIX = 'See what to fix in the practice test, then run it again.';

/** A row's "what to do" line: the pack's, except for a practice row that ran and didn't pass. */
export function rowFix(r: { evidence: PackEvidence; status: string; fix: string | null }): string | null {
  return r.evidence === 'practice' && r.status === 'not_passed' ? PRACTICE_FAILED_FIX : r.fix;
}

/** The tag the Phase 1 editor sets. */
export const NEEDS_PERSON = 'needs_person';

/** A pack id the engine doesn't ship: no retry can help. */
export const UNAVAILABLE = 'This industry isn’t available.';

/** The one line under the agent table. */
export const PASSED_ROW_NOTE = 'A passed row does not mean a rule is met.';

/** How many agents the table shows a page. */
export const AGENTS_PER_PAGE = 25;

/**
 * What a load of the packs list came to, kept apart:
 * - `hidden`: an engine without packs, packs off for this fleet, or a viewer who isn't the owner. The view hides.
 * - `error`: a failed or unreadable reply. The view stays and says it couldn't load, with a retry.
 * - `ok`: at least one pack the engine ships for this fleet.
 */
export type PacksLoad =
  | { kind: 'loading' }
  /** `unsure`: hidden for this viewer now (signed out, not the owner), not because the fleet has no packs; never kept. */
  | { kind: 'hidden'; unsure?: true }
  | { kind: 'error' }
  | { kind: 'ok'; data: PacksGetResult };

/** The load result for a packs_get reply (null: an older engine) or a thrown error. `denied`: the dashboard refused a non-owner. */
export function packsLoadOf(reply: PacksGetResult | null | 'denied' | 'failed'): PacksLoad {
  if (reply === 'failed') return { kind: 'error' };
  if (reply === 'denied') return { kind: 'hidden', unsure: true };
  if (reply === null || reply.available.length === 0) return { kind: 'hidden' };
  return { kind: 'ok', data: reply };
}

/** The pack to show: the asked one if the engine ships it, else the first one on, else the first shipped. */
export function pickPack(data: PacksGetResult, asked: string | null): string {
  if (asked && data.available.some((p) => p.id === asked)) return asked;
  return data.on.find((o) => data.available.some((p) => p.id === o.packId))?.packId ?? data.available[0].id;
}

/** A source's short name: the part before a colon or bracket ("NAIC Model Bulletin: Use of…" reads "NAIC Model Bulletin"). */
export function sourceShort(sources: Record<string, PackSource>, key: string): string {
  const name = sources[key]?.name ?? key;
  return name.split(/[:(]/)[0].trim() || name;
}

/** One reference in full, for a review row: "23 NYCRR Part 500 500.7(a) access privileges". */
export function refText(sources: Record<string, PackSource>, ref: PackRef): string {
  return `${sourceShort(sources, ref.source)} ${ref.cite}`;
}

/** A cite's sections: "§3 3.1 and 3.4 testing" reads { lead: "§3", sections: ["3.1", "3.4"] }; words after them are left out. */
function citeSections(cite: string): { lead: string | null; sections: string[] } {
  const out: string[] = [];
  for (const w of cite.split(/\s+/)) {
    if (w === 'and' && out.length) continue;
    if (/[\d§]/.test(w)) out.push(w); else break;
  }
  const lead = out[0]?.startsWith('§') ? out.shift()! : null;
  return { lead, sections: out };
}

/**
 * A question tile's references in short form: each source once, by name,
 * with its sections deduplicated. "NAIC Model Bulletin: §3 3.1, 3.4 ·
 * 23 NYCRR Part 500: 500.7(a)". A cite under the same leading section as an
 * earlier one adds only its own sections.
 */
export function refsShort(sources: Record<string, PackSource>, refs: PackRef[]): string {
  const by = new Map<string, { lead: string | null; sections: string[] }>();
  for (const r of refs) {
    const got = by.get(r.source) ?? { lead: null, sections: [] };
    const c = citeSections(r.cite);
    got.lead ??= c.lead;
    // A different leading section keeps its own prefix.
    const own = c.lead && c.lead !== got.lead ? c.sections.map((x) => `${c.lead} ${x}`) : c.sections;
    for (const x of own) if (!got.sections.includes(x)) got.sections.push(x);
    by.set(r.source, got);
  }
  return [...by].map(([src, g]) => {
    const name = sourceShort(sources, src);
    if (!g.sections.length) return name;
    return `${name}: ${g.lead ? `${g.lead} ` : ''}${g.sections.join(', ')}`;
  }).join(' · ');
}

export interface QuestionGroup {
  question: PackQuestionResult;
  checks: PackCheckResult[];
}

/** The rows under each of the pack's questions, in the pack's order. Rows with no question (record rows) are left out. */
export function groupByQuestion(status: Pick<PackStatusResult, 'questions' | 'checks'>): QuestionGroup[] {
  return status.questions.map((question) => ({ question, checks: status.checks.filter((c) => c.question === question.id) }));
}

/** A question tile's gap in words: the first row under it that didn't pass, with how many agents it leaves out. */
export function questionGap(group: QuestionGroup): string {
  const open = group.checks.filter((c) => c.evidence === 'configuration' && c.status !== 'passed');
  if (group.question.agents === null) return 'Its rows come from the Sandbox industry test, in each agent’s review.';
  if (open.length === 0) return 'Every setting under it passed.';
  const first = open[0];
  const missing = first.agents ? first.agents.notPassed.length + first.agents.more : 0;
  const why = first.reason ?? `${first.label}: ${STATUS_LABEL[first.status].toLowerCase()}.`;
  const agents = missing > 0 ? ` ${missing === 1 ? '1 agent' : `${missing} agents`} left out.` : '';
  const more = open.length > 1 ? ` ${open.length - 1} more ${open.length === 2 ? 'row' : 'rows'}.` : '';
  return `${why}${agents}${more}`;
}

/** "6 of 8 settings": the engine's count of passed rows over the rows this phase answers. A count, never an approval. */
export function scoreLine(a: PackAgentItem): string {
  return `${a.rows.passed} of ${a.rows.available} ${a.rows.available === 1 ? 'setting' : 'settings'}`;
}

/** The score's gap in words, from the engine's counts: "1 didn’t pass · 1 not set up". Empty when every row passed. */
export function scoreGap(a: PackAgentItem): string {
  const parts: string[] = [];
  if (a.rows.notPassed) parts.push(`${a.rows.notPassed} didn’t pass`);
  if (a.rows.notSetUp) parts.push(`${a.rows.notSetUp} not set up`);
  if (a.rows.incomplete) parts.push(`${a.rows.incomplete} incomplete`);
  return parts.join(' · ');
}

/**
 * A short name per question, for the one-line strip of question counts above
 * the agent table. A question with none (another industry's) shows its full label.
 */
export const QUESTION_SHORT: Record<string, string> = {
  owner: 'Owner',
  touches: 'Touches',
  alone: 'Can’t act alone',
  stopped: 'Can be stopped',
};

export function questionShort(q: Pick<PackQuestionResult, 'id' | 'label'>): string {
  return Object.hasOwn(QUESTION_SHORT, q.id) ? QUESTION_SHORT[q.id] : q.label;
}

/** A question's tile on Compliance checks: the strip's counts link to it. */
export const questionTileId = (questionId: string) => `q-${questionId}`;

/** "Not live yet": registered, no production call seen, and only while WhiteRoom found no gap in what it saw. */
export function notLiveYet(a: PackAgentItem): boolean {
  return a.state === 'registered' && a.stateCertain;
}

/** One page of the agent list, in the engine's order. `page` is clamped to the pages there are. */
export function agentPage<T = PackAgentItem>(items: T[], page: number, per = AGENTS_PER_PAGE): { rows: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { rows: items.slice(p * per, p * per + per), page: p, pages };
}

/** `&fleet=…` for a reviewer's addresses: the fleet they review, which isn't their fleet session's. */
const reviewFleetParam = (fleet?: string) => (fleet ? `&fleet=${encodeURIComponent(fleet)}` : '');

/** The address of one agent's review. `fleet`: a reviewer's, for the fleet they review. */
export function reviewHref(agentId: string, packId: string, fleet?: string): string {
  return `/agents/${encodeURIComponent(agentId)}?view=review&pack=${encodeURIComponent(packId)}${reviewFleetParam(fleet)}`;
}

/**
 * The address of Compliance checks: the one builder every link to the page
 * goes through. `pack`: the industry shown; `fleet`: a reviewer's, for the
 * fleet they review; `review`: one review's page. Empty values are left out.
 */
export function complianceHref({ pack, fleet, review }: { pack?: string | null; fleet?: string | null; review?: string | null } = {}): string {
  const sp = new URLSearchParams();
  if (review) sp.set('review', review);
  if (fleet) sp.set('fleet', fleet);
  if (pack) sp.set('pack', pack);
  const qs = sp.toString();
  return qs ? `${ROUTES.compliance}?${qs}` : ROUTES.compliance;
}

/** Compliance checks for a fleet the viewer reviews (Rev 10, N7), optionally on one pack. */
export function reviewerIndustryHref(fleet: string, packId?: string): string {
  return complianceHref({ fleet, pack: packId });
}

/**
 * The engine's own words on screen, with the page's name as the dashboard
 * says it. Applied to every engine refusal (client.ts failureOf).
 */
export function complianceWords(text: string): string {
  return text.replace(/Industry checks/g, 'Compliance checks').replace(/industry checks/g, 'compliance checks');
}

/**
 * The fleet a page is asked to show read-only: the address's `fleet`, when it
 * isn't the fleet session's own. Only a candidate: the page shows that
 * fleet's data only when the server confirms the viewer reviews it
 * (loadPackStatus), and otherwise shows the server's words (not a reviewer,
 * or one of the viewer's own fleets: sign in to it).
 */
export function reviewFleetOf(asked: string | null, sessionFleet: string | null): string | null {
  return asked && asked !== sessionFleet ? asked : null;
}

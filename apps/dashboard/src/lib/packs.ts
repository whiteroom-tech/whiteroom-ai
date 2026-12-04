// Industry checks (build spec Rev 9): the words and grouping the Audit view
// and the agent review use. The engine's reply is shown as it is: the
// contact row, the totals and the sort are the engine's, never worked out a
// second time here. A plain module: no server-only imports.

import type {
  PackAgentItem, PackCheckResult, PackCheckStatus, PackEvidence, PackQuestionResult, PackRef, PackSource, PacksGetResult, PackStatusResult,
} from '@/lib/whiteroom/types';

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

/** The tag the Phase 1 editor sets. */
export const NEEDS_PERSON = 'needs_person';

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
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ok'; data: PacksGetResult };

/** The load result for a packs_get reply (null: an older engine) or a thrown error. `denied`: the dashboard refused a non-owner. */
export function packsLoadOf(reply: PacksGetResult | null | 'denied' | 'failed'): PacksLoad {
  if (reply === 'failed') return { kind: 'error' };
  if (reply === null || reply === 'denied' || reply.available.length === 0) return { kind: 'hidden' };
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

/** A cite's section only ("§3 3.5 non-public information" reads "§3 3.5"); empty when it has none. */
function citeShort(cite: string): string {
  const out: string[] = [];
  for (const w of cite.split(/\s+/)) {
    if (/[\d§]/.test(w) || (out.length && w === 'and')) out.push(w); else break;
  }
  if (out[out.length - 1] === 'and') out.pop();
  return out.join(' ');
}

/** A question tile's references in short form: each source once, its sections after it. */
export function refsShort(sources: Record<string, PackSource>, refs: PackRef[]): string {
  const by = new Map<string, string[]>();
  for (const r of refs) {
    const cites = by.get(r.source) ?? [];
    let c = citeShort(r.cite);
    // "§3 3.5" after "§3 3.1" reads "3.5": the shared part once.
    const lead = cites[0]?.split(' ')[0];
    if (lead && c.startsWith(`${lead} `) && /§/.test(lead)) c = c.slice(lead.length + 1);
    if (c && !cites.includes(c)) cites.push(c);
    by.set(r.source, cites);
  }
  return [...by].map(([src, cites]) => [sourceShort(sources, src), ...cites].join(' ')).join(' · ');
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
  if (group.question.agents === null) return 'Its rows come from the practice test, in a later phase.';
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

/** "Not live yet": registered, no production call seen, and only while WhiteRoom found no gap in what it saw. */
export function notLiveYet(a: PackAgentItem): boolean {
  return a.state === 'registered' && a.stateCertain;
}

/** One page of the agent list, in the engine's order. `page` is clamped to the pages there are. */
export function agentPage(items: PackAgentItem[], page: number, per = AGENTS_PER_PAGE): { rows: PackAgentItem[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { rows: items.slice(p * per, p * per + per), page: p, pages };
}

/** The address of one agent's review. */
export function reviewHref(agentId: string, packId: string): string {
  return `/agents/${encodeURIComponent(agentId)}?view=review&pack=${encodeURIComponent(packId)}`;
}

/** The address of the Industry checks view. */
export const INDUSTRY_HREF = '/runs?view=industry';

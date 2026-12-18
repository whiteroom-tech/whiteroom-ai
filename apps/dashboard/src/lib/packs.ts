// Compliance checks (build spec Rev 9; on screen as Compliance checks since
// Rev 8 step 3, code names unchanged): the words and grouping the page and
// the agent review use. The engine's reply is shown as it is: the
// contact row, the totals and the sort are the engine's, never worked out a
// second time here. A plain module: no server-only imports.

import { ROUTES } from '@/lib/routes';
import { safeGet, safeRemove, safeSet } from '@/lib/safe-storage';
import { AREA_LABEL, type Area } from '@/lib/agent-register';
import type {
  CounselReviewedOn, PackAgentItem, PackAgentType, PackCheckResult, PackCheckStatus, PackEvidence, PackLine, PackLinesTitle, PackQuestionResult, SignoffCoverage, PackRef, PackSource, PacksGetResult, PackStatusResult,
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

/** Where a person's last pack pick for one fleet is kept in this browser. Never read for another fleet. */
const packPickKey = (fleetId: string) => `wr_pack_pick:${fleetId}`;
/** The pack last picked for this fleet in this browser, or null. Only a candidate: each reader checks it against packs_get. */
export const storedPackPick = (fleetId: string): string | null => safeGet(packPickKey(fleetId));
/** Keeps a pick on Compliance checks for this fleet, for Home and Data & Risk to follow. */
export const savePackPick = (fleetId: string, packId: string): void => safeSet(packPickKey(fleetId), packId);

const frameworkPickKey = (fleetId: string) => `wr_framework_pick:${fleetId}`;
/**
 * The evidence framework (SOC 2) Compliance checks shows instead of an
 * industry pack, or null. `asked` (the address, or a click) wins: a framework
 * the fleet is offered shows, and an industry pack means none. With nothing
 * asked, the framework last picked for this fleet in this browser, while it is
 * still offered. Kept under its own key, apart from the pack pick Home and
 * Data & Risk follow, and never passed to pickPack.
 */
export function pickFramework(data: PacksGetResult, asked: string | null, stored: string | null = null): { id: string; name: string } | null {
  const list = data.frameworks ?? [];
  if (asked) return list.find((f) => f.id === asked) ?? (offered(data, asked) ? null : list.find((f) => f.id === stored) ?? null);
  return list.find((f) => f.id === stored) ?? null;
}
export const storedFrameworkPick = (fleetId: string): string | null => safeGet(frameworkPickKey(fleetId));
/** Keeps a framework pick for this fleet; null (an industry pack was picked) clears it. */
export const saveFrameworkPick = (fleetId: string, id: string | null): void => (id === null ? safeRemove(frameworkPickKey(fleetId)) : safeSet(frameworkPickKey(fleetId), id));

const offered = (data: PacksGetResult, id: string | null): id is string => !!id && data.available.some((p) => p.id === id);
const isOn = (data: PacksGetResult, id: string | null): id is string => offered(data, id) && data.on.some((o) => o.packId === id);

/**
 * The pack Compliance checks shows: the asked one if the engine offers it for
 * the fleet, even when it is off (a click in the chooser, or the address: that
 * is how the owner reaches its switch); else the stored pick while it is on;
 * else the first one on, else the first offered.
 */
export function pickPack(data: PacksGetResult, asked: string | null, stored: string | null = null): string {
  if (offered(data, asked)) return asked;
  return packOnPick(data, stored) ?? data.available[0].id;
}

/**
 * The pack Home and Data & Risk read from: the stored pick if it is on and
 * offered, else the first one on. Null: none is on. A pick turned off, rolled
 * back or absent from an older engine's reply falls through.
 */
export function packOnPick(data: PacksGetResult, stored: string | null): string | null {
  if (isOn(data, stored)) return stored;
  return data.on.find((o) => offered(data, o.packId))?.packId ?? null;
}

/**
 * A source's short name. A name ending in a short title in brackets reads as
 * that title when the name is an act ("Regulation (XX) 1/2000 (Sample Act)" reads
 * "Sample Act"; "Some Bulletin (Draft)" stays "Some Bulletin"); a
 * bracket with a digit in it is a number, not a title ("(No. 9)"), and is cut.
 * Otherwise the part before a colon or bracket ("NAIC Model Bulletin: Use of…"
 * reads "NAIC Model Bulletin").
 */
export function sourceShort(sources: Record<string, PackSource>, key: string): string {
  const name = sources[key]?.name ?? key;
  // Only a numbered act named "Regulation …" or "Directive …" with no colon ("Regulation (XX) 1/2000
  // (Sample Act)"): a qualifier such as "(Draft)" on any other name is not its title, nor is a
  // description after a lettered one ("Regulation X-Y (what it covers)" reads "Regulation X-Y").
  const title = /^(?:Regulation|Directive)\b[^:()]*(?:\([^()]*\)[^:()]*)?\d[^:()]*\(([^()\d]+)\)\s*$/.exec(name)?.[1].trim();
  if (title) return title;
  return name.split(/[:(]/)[0].trim() || name;
}

/** One reference in full, for a review row: "23 NYCRR Part 500 500.7(a) access privileges". */
export function refText(sources: Record<string, PackSource>, ref: PackRef): string {
  return `${sourceShort(sources, ref.source)} ${ref.cite}`;
}

/**
 * A cite's sections: "§3 3.1 and 3.4 testing" reads { lead: "§3", sections: ["3.1", "3.4"] }; words after them are left out.
 * A cite with a number that doesn't start with one ("Art. 1(2)", "paras 1.10 and 1.20") doesn't parse: it is kept whole.
 * A cite with no number ("review on request") has no sections.
 */
function citeSections(cite: string): { lead: string | null; sections: string[]; whole: string | null } {
  const out: string[] = [];
  for (const w of cite.split(/\s+/)) {
    if (w === 'and' && out.length) continue;
    // A section's own trailing punctuation ("248.30(a): safeguards") isn't part of it.
    if (/[\d§]/.test(w)) out.push(w.replace(/[:;,]+$/, '')); else break;
  }
  if (!out.length) return { lead: null, sections: [], whole: /\d/.test(cite) ? cite.trim() : null };
  const lead = out[0]?.startsWith('§') ? out.shift()! : null;
  return { lead, sections: out, whole: null };
}

/**
 * A question tile's references in short form: each source once, by name,
 * with its sections deduplicated. "NAIC Model Bulletin: §3 3.1, 3.4 ·
 * 23 NYCRR Part 500: 500.7(a)". A cite under the same leading section as an
 * earlier one adds only its own sections.
 */
export function refsShort(sources: Record<string, PackSource>, refs: PackRef[]): string {
  const by = new Map<string, { lead: string | null; sections: string[]; whole: string[] }>();
  for (const r of refs) {
    const got = by.get(r.source) ?? { lead: null, sections: [], whole: [] };
    const c = citeSections(r.cite);
    // A cite that doesn't parse is shown whole, after the parsed sections, never under their lead.
    if (c.whole) { if (!got.whole.includes(c.whole)) got.whole.push(c.whole); by.set(r.source, got); continue; }
    got.lead ??= c.lead;
    // A different leading section keeps its own prefix.
    const own = c.lead && c.lead !== got.lead ? c.sections.map((x) => `${c.lead} ${x}`) : c.sections;
    for (const x of own) if (!got.sections.includes(x)) got.sections.push(x);
    by.set(r.source, got);
  }
  return [...by].map(([src, g]) => {
    const name = sourceShort(sources, src);
    const parsed = g.sections.length ? `${g.lead ? `${g.lead} ` : ''}${g.sections.join(', ')}` : null;
    const all = [parsed, ...g.whole].filter(Boolean);
    return all.length ? `${name}: ${all.join(', ')}` : name;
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

/** Said on the tile of a question no row can answer yet: its rows come from the practice test. */
export const QUESTION_FROM_TEST = 'Its rows come from the Sandbox industry test, in each agent’s review.';
/** Said instead when every row under the question is the owner's statement. */
export const QUESTION_FROM_OWNER = 'The owner confirms these at sign-off, in each agent’s review.';

/** The tile's note for a question no row can answer yet, by its rows' evidence. */
export function questionPendingNote(checks: readonly Pick<PackCheckResult, 'evidence'>[]): string {
  return checks.length > 0 && checks.every((c) => c.evidence === 'owner_statement') ? QUESTION_FROM_OWNER : QUESTION_FROM_TEST;
}

/** The pack's name inside a sentence: lower-cased ("insurance"), unless that would change more than its first letter ("Insurance (EU)" stays). */
export function packNameInText(name: string): string {
  return name.slice(1) === name.slice(1).toLowerCase() ? name.toLowerCase() : name;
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

/** A question's tile on Compliance checks: a regulation's citing rows link to it. */
export const questionTileId = (questionId: string) => `q-${questionId}`;

/**
 * A link to a question's tile or a row's heading: after the browser jumps to it, focus moves
 * there too (a tile has tabIndex -1), so a keyboard or screen reader user lands where the page
 * scrolled to, not back at the link. A closed row opens itself from the link (useRowOpen).
 */
export function focusLinkTarget(e: { currentTarget: HTMLAnchorElement }): void {
  const id = e.currentTarget.hash.slice(1);
  if (!id || typeof document === 'undefined') return;
  requestAnimationFrame(() => {
    document.getElementById(decodeURIComponent(id))?.focus({ preventScroll: true });
  });
}

// -- Protection gaps (dashboard polish spec §5.3.1) --

/** The header button of the Tools that need a person row: a gap's link lands on it. */
export const TOOLS_ROW_ID = 'tools-person';

export interface ProtectionGap {
  check: PackCheckResult;
  /** "2 of 6 evaluated agents" only when the engine sent the agents; otherwise the row's status in words. */
  state: string;
  tone: (typeof STATUS_TONE)[PackCheckStatus];
  /** Agents the engine counted as not passing; null when it sent no count that can be shown. */
  agents: number | null;
}

/**
 * Every row that did not pass, once: fleet settings first, then agent rows,
 * the counted ones first by how many agents. A fleet row, a row that isn't set
 * up or wasn't checked, and a practice or statement row never show a count:
 * the engine sends none that means "agents affected" for them.
 */
export function protectionGaps(checks: readonly PackCheckResult[]): { fleet: ProtectionGap[]; agent: ProtectionGap[] } {
  const gaps = checks.filter((c) => c.status !== 'passed').map((check): ProtectionGap => {
    const n = check.scope === 'agent' && check.evidence === 'configuration' && check.status === 'not_passed' && check.agents
      ? check.agents.notPassed.length + check.agents.more : 0;
    // A practice or statement row keeps its own status word and is never coloured as a failure: its answer is in each agent's review.
    const soft = check.evidence === 'practice' || check.evidence === 'owner_statement';
    return {
      check,
      state: n > 0 ? `${n.toLocaleString('en-US')} of ${check.agents!.total.toLocaleString('en-US')} evaluated ${check.agents!.total === 1 ? 'agent' : 'agents'}`
        // Never "Didn't pass" for the fleet: each agent has its own answer.
        : soft && check.status === 'not_passed' ? 'See each agent’s review' : STATUS_LABEL[check.status],
      tone: soft ? 'muted' : STATUS_TONE[check.status],
      agents: n > 0 ? n : null,
    };
  });
  return {
    fleet: gaps.filter((g) => g.check.scope === 'fleet'),
    // The sort is stable: rows with no count keep the pack's order, after the counted ones.
    agent: gaps.filter((g) => g.check.scope === 'agent').sort((a, b) => (b.agents ?? 0) - (a.agents ?? 0)),
  };
}

/** Where each known setting is changed, when no rule is named. A row not listed here gets no link. */
const GAP_PAGE: Record<string, 'controls' | 'tools' | 'agent'> = {
  own_key_enforced: 'controls', model_allowlist_enforced: 'controls', send_limit_enforced: 'controls', data_deletion_enforced: 'controls', tagged_tools_blocked: 'controls',
  tools_tagged: 'tools', agent_named: 'agent', agent_contact: 'agent',
};

/**
 * A gap's link, only when it leads to where the gap is fixed: the rule the
 * engine named, else the page that holds the setting. A setting kept on each
 * agent links only when one agent is named. Opening it changes nothing.
 */
export function gapLink(check: Pick<PackCheckResult, 'check' | 'rules' | 'agents' | 'status'>): { href: string; label: string } | null {
  if (check.rules.length) return { href: `${ROUTES.controls}?rule=${encodeURIComponent(check.rules[0].id)}`, label: 'Open the rule' };
  const page = Object.hasOwn(GAP_PAGE, check.check) ? GAP_PAGE[check.check] : null;
  if (page === 'controls') return { href: ROUTES.controls, label: 'Open Controls' };
  if (page === 'tools') return { href: `#${TOOLS_ROW_ID}-button`, label: 'See the tools' };
  // Only a row that didn't pass lists the agents it means.
  const named = check.status === 'not_passed' && check.agents && check.agents.more === 0 && check.agents.notPassed.length === 1 ? check.agents.notPassed[0] : null;
  return page === 'agent' && named ? { href: `/agents/${encodeURIComponent(named)}`, label: `Open ${named}` } : null;
}

/**
 * One agent's settings that didn't pass or aren't set up, in the reply's order, for the row's drill-down.
 * An id the reply's checks don't carry is left out: the agent's review still lists every row.
 */
export function agentGaps(a: Pick<PackAgentItem, 'notPassed' | 'notSetUp'>, checks: readonly PackCheckResult[]): Array<{ check: PackCheckResult; status: 'not_passed' | 'not_set_up' }> {
  const failed = new Set(a.notPassed);
  const unset = new Set(a.notSetUp);
  return checks.flatMap((check) => {
    const status = failed.has(check.id) ? 'not_passed' as const : unset.has(check.id) ? 'not_set_up' as const : null;
    return status ? [{ check, status }] : [];
  });
}

/** Where one agent's gap is fixed: the gap's own link, or this agent's page for a row fixed there. */
export function agentGapLink(check: Pick<PackCheckResult, 'check' | 'rules' | 'agents' | 'status'>, agentId: string): { href: string; label: string } | null {
  if (!check.rules.length && Object.hasOwn(GAP_PAGE, check.check) && GAP_PAGE[check.check] === 'agent') return { href: `/agents/${encodeURIComponent(agentId)}`, label: 'Open the agent' };
  return gapLink(check);
}

/** "Not live yet": registered, no production call seen, and only while WhiteRoom found no gap in what it saw. */
export function notLiveYet(a: PackAgentItem): boolean {
  return a.state === 'registered' && a.stateCertain;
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
export function complianceHref({ pack, fleet, review, criterion }: { pack?: string | null; fleet?: string | null; review?: string | null; criterion?: string | null } = {}): string {
  const sp = new URLSearchParams();
  if (review) sp.set('review', review);
  if (fleet) sp.set('fleet', fleet);
  if (pack) sp.set('pack', pack);
  if (criterion) sp.set('criterion', criterion);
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

// -- The rules for each agent's work (spec compliance-per-agent-regulations §4.2) --
//
// The owner's register area picks one of the pack's agent types, whose rules
// "relate to" the agent's work. Never worded as applying, or as met. The
// types, their rules and the area mapping come from the engine's pack_status
// reply only: this public repo carries none of them.

/** The usual words for a pack's lines, when it sends none of its own (insurance, and an older engine). */
export const LINES_WORDS: PackLinesTitle = { short: 'Lines written', dialog: 'Lines you write' };
/** The pack's words for its lines: its own `linesTitle`, else the usual ones. */
export const linesWords = (title: PackLinesTitle | null | undefined): PackLinesTitle => title ?? LINES_WORDS;
/** "None for the lines you write", or with the pack's own words: "None for how your firm is registered". */
export function noneForLines(title: PackLinesTitle | null | undefined): string {
  return title ? `None for ${title.dialog.charAt(0).toLowerCase()}${title.dialog.slice(1)}` : NONE_FOR_LINES;
}

/** Said when an area maps to no type in the pack. */
export const NO_RULES_FOR_AREA = 'No rules for this area in this pack yet';
/** A type whose rules all belong to lines the fleet doesn't write (lines written spec §6). */
export const NONE_FOR_LINES = 'None for the lines you write';

/** The pack's type for a register area, or null: no area, or an area no type lists. */
export function typeForArea(agentTypes: readonly PackAgentType[] | undefined, area: Area | null | undefined): PackAgentType | null {
  if (!area || !agentTypes) return null;
  return agentTypes.find((t) => t.areas.includes(area)) ?? null;
}

/** A ref's source as named in full: the "(#…)" in the name stays (sourceShort would cut it). */
const sourceFull = (sources: Record<string, PackSource>, key: string) => sources[key]?.name ?? key;

/**
 * The agents table's short line for a type: its label, then each ref's full
 * source name with its note. "Claims · Sample Act (#n)", or for two refs
 * "Pricing · Sample Act (#n) · Sample Law (#n), Sample lines only". Each
 * source and note once.
 */
export function typeRulesShort(sources: Record<string, PackSource>, type: PackAgentType, linesSet = false, title?: PackLinesTitle | null): string {
  // No refs says "none for the lines you write" only when the fleet has set its lines; else it's just the label, as before.
  if (type.refs.length === 0) return linesSet ? `${type.label} · ${noneForLines(title)}` : type.label;
  const parts = [...new Set(type.refs.map((r) => `${sourceFull(sources, r.source)}${r.note ? `, ${r.note}` : ''}`))];
  return [type.label, ...parts].join(' · ');
}

/** The line under an agent's id on the Compliance page, or null for no line (no area, or a reply with no types). */
export function agentRulesLine(sources: Record<string, PackSource>, agentTypes: readonly PackAgentType[] | undefined, area: Area | null | undefined, linesSet = false, title?: PackLinesTitle | null): string | null {
  if (!area || !agentTypes?.length) return null;
  const type = typeForArea(agentTypes, area);
  return type ? typeRulesShort(sources, type, linesSet, title) : `${AREA_LABEL[area]} · ${NO_RULES_FOR_AREA}`;
}

/** A sentence's end: one full stop, unless it already ends in one. */
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** One rule in full, for the review: "Sample Act (#n): Sample cite. Its note. Where it is." */
export function typeRuleText(sources: Record<string, PackSource>, ref: PackRef): string {
  const where = sources[ref.source]?.where;
  return [`${sourceFull(sources, ref.source)}: ${sentence(ref.cite)}`, ref.note && sentence(ref.note), where && sentence(where)].filter(Boolean).join(' ');
}

/** The review's line above the rules: "From its area in the register: <area>. Decisions to watch: <decision>." */
export function typeIntro(area: Area, type: PackAgentType): string {
  return `From its area in the register: ${AREA_LABEL[area]}. Decisions to watch: ${sentence(type.decision)}`;
}

/** The review's line for an area no type lists. */
export const areaNoRules = (area: Area) => `Its area (${AREA_LABEL[area]}) has no rules in this pack yet.`;

/** The pack bar's words for the lines the fleet writes: "All" when not set, else their labels in the pack's order. */
export function linesWrittenText(lines: readonly PackLine[], written: readonly string[] | null | undefined): string {
  if (!written) return 'All';
  return lines.filter((l) => written.includes(l.id)).map((l) => l.label).join(', ') || 'All';
}

/** The lines the fleet set, as words; null when none are set (the report header and the regulations note then say nothing). */
export function linesWrittenWords(pack: { lines?: readonly PackLine[]; linesWritten?: readonly string[] | null }): string | null {
  return pack.linesWritten ? linesWrittenText(pack.lines ?? [], pack.linesWritten) : null;
}

/** The owner's prompt on the review when the agent has no area; it links to the register on the page. */
export const SET_AREA_PROMPT = { link: 'Set its area in the register', rest: ' to see which rules relate to its work.' };

/** The owner's note above the agents table: "3 agents have no area. …" */
export function noAreaNote(n: number): string {
  return `${n === 1 ? '1 agent has' : `${n.toLocaleString('en-US')} agents have`} no area. Set it in each agent’s register to see which rules relate to its work.`;
}

/** The review's tag beside the evidence label on a row recommended for the agent's type. */
export const recommendedFor = (type: PackAgentType) => `Recommended for ${type.label}`;

// -- Draft label and sign-off coverage (investment firms pack spec S14, S15) --

/** Shown wherever a pack's rows are, while counsel hasn't reviewed its rule mapping. */
export const DRAFT_LABEL = 'Draft: the rule mapping hasn’t been reviewed by counsel.';
/** Only a null from the engine is a draft; an older engine sends nothing, and nothing is said either way. */
export const isDraft = (counsel: CounselReviewedOn): boolean => counsel === null;

/** "At sign-off: 12 of 17 rows passed · 2 incomplete · 3 not checked": the sign-off's own saved rows, never today's. */
export function coverageText(c: SignoffCoverage): string {
  const parts = [`At sign-off: ${c.passed} of ${c.total} ${c.total === 1 ? 'row' : 'rows'} passed`];
  if (c.incomplete) parts.push(`${c.incomplete} incomplete`);
  if (c.notChecked) parts.push(`${c.notChecked} not checked`);
  return parts.join(' · ');
}

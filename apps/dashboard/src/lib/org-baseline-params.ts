// Org baseline rules: each rule type's params, checked and shaped exactly as
// the engine checks and stores them (engine concepts/governance.ts
// validateParams, cleanList, validKeywordParams), so what the org saves is
// what the engine holds and the self-heal can compare the two. The engine
// still checks again and has the last word. Returns the params, or the
// refusal in plain words. Also the rule types, their responses and which
// fleets are covered: pure, so the console, the sync and the fleet page share
// one answer.

import { responseChoices } from '@/lib/controls-view';
import { isSandboxFleetId } from '@/lib/fleet-helpers';
import type { GovernanceResponse } from '@/lib/whiteroom/types';

/** The rule types an org can set (spec §1). One list for the console, the sync and the fleet page. */
export const ORG_RULE_TYPES = ['model_allowlist', 'spend_cap', 'keyword', 'loop_breaker', 'block_streak'] as const;
export type OrgRuleType = (typeof ORG_RULE_TYPES)[number];

export const isOrgRuleType = (t: string): t is OrgRuleType => (ORG_RULE_TYPES as readonly string[]).includes(t);

/** The "When enforced" choices: the same as the fleet's Controls page offers, so an org rule never holds one a fleet rule can't. */
export const allowedResponses = (t: OrgRuleType): GovernanceResponse[] => responseChoices(true, t);

/**
 * The response a rule acts with when it has none (the engine's DEFAULT_RESPONSE):
 * Block, or for a type that can't block (Repeated blocks) its first choice, Pause.
 */
export function defaultResponse(t: string): GovernanceResponse {
  if (!isOrgRuleType(t)) return 'block';
  const allowed = allowedResponses(t);
  return allowed.includes('block') ? 'block' : allowed[0];
}

/**
 * Covered (spec B4): the org's rules go on a fleet when its owner is an
 * active member of the org, it isn't a Sandbox fleet (they never carry org
 * rules), and no admin left it out.
 */
export function isCovered(fleetId: string, ownerActiveInOrg: boolean, excluded: boolean): boolean {
  return ownerActiveInOrg && !excluded && !isSandboxFleetId(fleetId);
}

/** A fleet id as the browser may send one: a string up to 200 characters. */
export const validFleetId = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 200;

/** The dashboard's control_actions record of an org sync, and the engine action it sends. */
export const ORG_SYNC_ACTION = 'org_rules_sync';

/** The engine's limits (governance.ts). */
const MAX_LIST = 100;
const MAX_TAG = 128;
const MAX_KEYWORDS = 50;
const MAX_KEYWORD_CHARS = 50;
const MAX_CAP = 1e12;
const MAX_DOLLAR_CAP = 1e9;

/** Invisible format characters (Unicode Cf): normalized away, as the engine does. */
const FORMAT = /\p{Cf}/gu;
const NON_ASCII = /[^\x00-\x7f]/;

/**
 * The engine's normalizeText (content-scan.ts), used to tell keywords apart:
 * lower case, NFKC for non-ASCII, no invisible format characters, runs of
 * whitespace as one space. (The engine keeps a rare character NFKC would
 * grow past twice its length as typed; that edge doesn't change which
 * keywords count as the same here.)
 */
export function normalizeText(s: string): string {
  const t = NON_ASCII.test(s) ? s.normalize('NFKC').replace(FORMAT, '') : s;
  return t.toLowerCase().replace(/\s{2,}|(?! )\s/g, ' ');
}

/**
 * Key formats the engine refuses as keywords ("That looks like a key or
 * password…", sanitize.ts CREDENTIALS, Bearer and named secrets), sized to
 * a 50-character keyword.
 */
const CREDENTIALS: readonly RegExp[] = [
  /\bsk-(?:ant-[a-z0-9]{2,10}-|proj-|wr-)?[A-Za-z0-9_-]{16,}/,
  /\bwr(?:x|_acct)?_[A-Za-z0-9-]{16,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/,
  /\bhf_[A-Za-z0-9]{30,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bBearer\s{1,4}[A-Za-z0-9._~+/=-]{12,}/i,
  /["']?(?:password|passwd|pwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key|(?:access|refresh|auth|session|id|bearer)[_-]?token)["']?\s{0,3}[:=]\s{0,3}\S/i,
];
export const KEYWORD_SECRET = 'That looks like a key or password. Keywords are stored as plain text, so they can’t hold secrets.';

/** The engine's cleanList: strings, trimmed, 1–128 characters, at most 100, first of each kept. */
function cleanList(v: unknown, what: string): string[] | string {
  if (!Array.isArray(v)) return `${what}: enter a list.`;
  if (v.length > MAX_LIST) return `${what}: at most ${MAX_LIST}.`;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') return `${what}: enter a list.`;
    const t = x.trim();
    if (!t || t.length > MAX_TAG) return `${what}: each 1 to ${MAX_TAG} characters.`;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function keywordParams(p: Record<string, unknown>): Record<string, unknown> | string {
  if (p.where !== undefined && p.where !== 'incoming' && p.where !== 'replies' && p.where !== 'both') return 'Choose where to look.';
  if (p.wholeWord !== undefined && typeof p.wholeWord !== 'boolean') return 'Choose whole words or not.';
  const raw = p.keywords ?? [];
  if (!Array.isArray(raw)) return 'Keywords: enter a list.';
  if (raw.length > MAX_KEYWORDS) return `Keywords: at most ${MAX_KEYWORDS}.`;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== 'string') return 'Keywords: enter a list.';
    const k = x.trim();
    if (!k || k.length > MAX_KEYWORD_CHARS) return `Keywords: each 1 to ${MAX_KEYWORD_CHARS} characters.`;
    if (CREDENTIALS.some((re) => re.test(k))) return KEYWORD_SECRET;
    const n = normalizeText(k).trim();
    if (!n || n.length > MAX_KEYWORD_CHARS) return `Keywords: each 1 to ${MAX_KEYWORD_CHARS} characters.`;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(k);
  }
  // The engine's defaults, filled in so the saved params are the stored ones.
  return { keywords: out, where: p.where ?? 'incoming', wholeWord: p.wholeWord ?? true };
}

const wholeIn = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** The params as the engine stores them, or what to fix. */
export function orgRuleParams(type: OrgRuleType, raw: unknown): Record<string, unknown> | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Enter the rule’s values.';
  const p = raw as Record<string, unknown>;
  const scopeOk = (s: unknown) => s === 'run' || s === 'day';
  switch (type) {
    case 'model_allowlist': {
      const models = cleanList(p.allowedModels ?? [], 'Approved models');
      if (typeof models === 'string') return models;
      // The engine reads an empty allowlist as "allow everything" (model-id.ts): never saved.
      if (models.length === 0) return 'Approved models: add at least one.';
      return { allowedModels: models };
    }
    case 'spend_cap': {
      const cap = p.dailyCap;
      if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0 || cap > MAX_CAP) return 'Spend cap: enter an amount above 0.';
      if (!scopeOk(p.scope)) return 'Spend cap: choose per run or per day.';
      if (p.unit !== 'tokens' && p.unit !== 'dollars') return 'Spend cap: choose tokens or dollars.';
      if (p.unit === 'dollars' && cap > MAX_DOLLAR_CAP) return 'Spend cap: at most $1,000,000,000.';
      return { dailyCap: cap, scope: p.scope, unit: p.unit };
    }
    case 'keyword':
      return keywordParams(p);
    case 'loop_breaker': {
      if (!wholeIn(p.threshold, 1, 10_000)) return 'Loop breaker: a whole number from 1 to 10000.';
      if (!scopeOk(p.scope)) return 'Loop breaker: choose per run or per day.';
      const ignore = cleanList(p.ignoreTools ?? [], 'Tools to ignore');
      if (typeof ignore === 'string') return ignore;
      return { threshold: p.threshold, scope: p.scope, ignoreTools: ignore };
    }
    case 'block_streak':
      // From 2: one blocked call isn't a streak.
      return wholeIn(p.threshold, 2, 100) ? { threshold: p.threshold } : 'Repeated blocks: a whole number from 2 to 100.';
  }
}

/** A keyword list as a set of normalized keywords: two lists the engine would hold the same compare equal. */
export function keywordSet(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === 'string').map((k) => normalizeText(k).trim()))].sort() : [];
}
